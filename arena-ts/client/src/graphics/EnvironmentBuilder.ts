import * as THREE from 'three';

import { Sky } from 'three/examples/jsm/objects/Sky.js';

/**
 * EnvironmentBuilder - Himmel, Umgebungslicht und Distanznebel.
 *
 * Zwei Dinge passieren hier:
 *
 * 1. `THREE.Sky` wird in einer eigenen Szene aufgebaut und mit dem
 *    `PMREMGenerator` zu einer Environment-Map gebacken. Damit spiegeln Metall,
 *    Gold und Waffen die echte Himmelsfarbe - ohne HDRI-Datei.
 * 2. Der sichtbare Hintergrund ist ein prozeduraler Himmelsverlauf (Canvas,
 *    Equirectangular). Er bleibt bewusst unter der Bloom-Schwelle, damit der
 *    Bloom fuer Tracer, Explosionen und Loot-Ringe reserviert ist und nicht der
 *    ganze Himmel milchig aufleuchtet.
 *
 * Die Sonnenrichtung wird zurueckgegeben, damit das Richtungslicht der Arena
 * genau dort Schatten wirft, wo die Sonne am Himmel steht.
 */

export interface EnvironmentSettings {
  /** Sonnenhoehe ueber dem Horizont in Grad */
  elevation: number;
  /** Sonnenrichtung in Grad (0 = Norden, 90 = Osten) */
  azimuth: number;
  turbidity: number;
  rayleigh: number;
  mieCoefficient: number;
  mieDirectionalG: number;
  /** Staerke der Environment-Map auf Materialien */
  environmentIntensity: number;
  /** Horizontfarbe (Nebel und Himmelsverlauf) */
  horizonColor: number;
  /** Zenitfarbe des Himmelsverlaufs */
  zenithColor: number;
  fogNear: number;
  fogFar: number;
}

export const DEFAULT_ENVIRONMENT: EnvironmentSettings = {
  // Spaetnachmittag: lange Schatten, warmes Licht, Bloom faellt auf
  elevation: 26,
  azimuth: 140,
  turbidity: 6.5,
  rayleigh: 1.7,
  mieCoefficient: 0.007,
  mieDirectionalG: 0.78,
  environmentIntensity: 0.5,
  horizonColor: 0x8fa8c0,
  zenithColor: 0x1d3557,
  fogNear: 68,
  fogFar: 205,
};

export interface EnvironmentResult {
  /** Normierte Richtung von der Arena zur Sonne */
  sunDirection: THREE.Vector3;
  /** Gebackene Environment-Map (scene.environment) */
  environment: THREE.Texture;
}

export class EnvironmentBuilder {
  private renderTarget: THREE.WebGLRenderTarget | null = null;
  private readonly textures: THREE.Texture[] = [];

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly settings: EnvironmentSettings = DEFAULT_ENVIRONMENT
  ) {}

  public build(): EnvironmentResult {
    const sunDirection = this.sunDirection();

    // --- 1. Reflectance-Map aus dem echten Himmel -------------------------
    const sky = new Sky();
    sky.scale.setScalar(450_000);

    const uniforms = sky.material.uniforms;
    uniforms.turbidity!.value = this.settings.turbidity;
    uniforms.rayleigh!.value = this.settings.rayleigh;
    uniforms.mieCoefficient!.value = this.settings.mieCoefficient;
    uniforms.mieDirectionalG!.value = this.settings.mieDirectionalG;
    uniforms.sunPosition!.value.copy(sunDirection);

    const skyScene = new THREE.Scene();
    skyScene.add(sky);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    pmrem.compileEquirectangularShader();
    this.renderTarget?.dispose();
    this.renderTarget = pmrem.fromScene(skyScene, 0.04);
    pmrem.dispose();

    skyScene.remove(sky);
    sky.geometry.dispose();
    (sky.material as THREE.Material).dispose();

    this.scene.environment = this.renderTarget.texture;
    this.scene.environmentIntensity = this.settings.environmentIntensity;

    // --- 2. Sichtbarer Himmel als Verlauf ---------------------------------
    this.scene.background = this.backgroundTexture(sunDirection);

    // --- 3. Distanznebel --------------------------------------------------
    this.scene.fog = new THREE.Fog(this.settings.horizonColor, this.settings.fogNear, this.settings.fogFar);

    return { sunDirection, environment: this.renderTarget.texture };
  }

  /** Sonnenrichtung aus Hoehe und Azimut. */
  public sunDirection(): THREE.Vector3 {
    const phi = THREE.MathUtils.degToRad(90 - this.settings.elevation);
    const theta = THREE.MathUtils.degToRad(this.settings.azimuth);
    return new THREE.Vector3().setFromSphericalCoords(1, phi, theta);
  }

  /**
   * Himmelsverlauf als Equirectangular-Textur: Zenit dunkelblau, Horizont
   * warm, darunter dunkler Boden. Die Sonne wird als weicher Kern eingezeichnet
   * - sie darf als einziges Element in den Bloom hineinragen.
   */
  private backgroundTexture(sunDirection: THREE.Vector3): THREE.Texture {
    const width = 1024;
    const height = 512;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas-2D-Kontext nicht verfuegbar');

    const horizon = new THREE.Color(this.settings.horizonColor);
    const zenith = new THREE.Color(this.settings.zenithColor);
    const ground = new THREE.Color(0x151b24);

    const gradient = ctx.createLinearGradient(0, 0, 0, height);
    gradient.addColorStop(0, `#${zenith.getHexString()}`);
    gradient.addColorStop(0.4, `#${horizon.clone().lerp(zenith, 0.55).getHexString()}`);
    gradient.addColorStop(0.5, `#${horizon.getHexString()}`);
    gradient.addColorStop(0.56, `#${horizon.clone().lerp(ground, 0.45).getHexString()}`);
    gradient.addColorStop(1, `#${ground.getHexString()}`);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);

    // Sonne: Position aus derselben Kugel, die auch die Sky-Uniforms nutzt
    const sunX = ((Math.atan2(sunDirection.z, sunDirection.x) / (Math.PI * 2)) + 0.5) * width;
    const sunY = (1 - (Math.asin(sunDirection.y) / Math.PI + 0.5)) * height;

    for (const [radius, alpha] of [
      [220, 0.16],
      [90, 0.3],
      [26, 0.95],
    ] as const) {
      const glow = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, radius);
      glow.addColorStop(0, `rgba(255, 244, 214, ${alpha})`);
      glow.addColorStop(0.55, `rgba(255, 214, 150, ${alpha * 0.4})`);
      glow.addColorStop(1, 'rgba(255, 200, 130, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(sunX, sunY, radius, 0, Math.PI * 2);
      ctx.fill();
    }

    // Feiner Schleier in Horizontnaehe (Dunst ueber der Arena)
    const haze = ctx.createLinearGradient(0, height * 0.42, 0, height * 0.55);
    haze.addColorStop(0, 'rgba(230, 236, 244, 0)');
    haze.addColorStop(0.6, 'rgba(230, 236, 244, 0.18)');
    haze.addColorStop(1, 'rgba(230, 236, 244, 0)');
    ctx.fillStyle = haze;
    ctx.fillRect(0, height * 0.42, width, height * 0.13);

    const texture = new THREE.CanvasTexture(canvas);
    texture.mapping = THREE.EquirectangularReflectionMapping;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;

    this.textures.push(texture);
    return texture;
  }

  public dispose(): void {
    this.renderTarget?.dispose();
    this.renderTarget = null;
    for (const texture of this.textures) texture.dispose();
    this.textures.length = 0;
  }
}
