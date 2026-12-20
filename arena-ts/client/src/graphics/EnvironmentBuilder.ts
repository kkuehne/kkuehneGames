import * as THREE from 'three';

import { Sky } from 'three/examples/jsm/objects/Sky.js';

/** Kleiner deterministischer Zufall fuer die Wolkenverteilung. */
function mulberry32(seed: number): () => number {
  let state = seed;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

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
  // Strahlender Sommertag: hohe Sonne, tiefblauer Zenit, helle Kante
  elevation: 48,
  azimuth: 135,
  turbidity: 3.2,
  rayleigh: 1.15,
  mieCoefficient: 0.0035,
  mieDirectionalG: 0.8,
  environmentIntensity: 0.62,
  horizonColor: 0xa9dcff,
  zenithColor: 0x1f6fe0,
  fogNear: 150,
  fogFar: 700,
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
  private clouds: THREE.InstancedMesh | null = null;
  private cloudGeometry: THREE.BufferGeometry | null = null;
  private cloudMaterial: THREE.Material | null = null;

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

    // --- 4. Grosse, stilisierte Sommerwolken ------------------------------
    this.buildClouds();

    return { sunDirection, environment: this.renderTarget.texture };
  }

  /** Wolken langsam ueber den Himmel ziehen lassen. */
  public update(delta: number, camera?: THREE.Camera): void {
    if (!this.clouds) return;

    // Die Wolken reisen mit der Kamera: sie sind "unendlich weit weg" und
    // liegen damit immer innerhalb der Sichtweite (`camera.far`, 240 m).
    // Ohne das wuerde die naechste Nebelgrenze die halbe Wolkendecke
    // abschneiden, sobald man sich vom Kartenmittelpunkt entfernt.
    if (camera) this.clouds.position.set(camera.position.x, 0, camera.position.z);

    this.clouds.rotation.y += delta * 0.0035;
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

  /**
   * Stilisierte Cumulus-Wolken aus wenigen Kugeln.
   *
   * Kein Shading-Risiko: `MeshBasicMaterial` mit leichter Blautoenung bleibt
   * unter der Bloom-Schwelle, ist aber hell genug fuer einen Sommertag.
   * Alle Puffs stecken in **einem** InstancedMesh - ein Draw-Call.
   */
  private buildClouds(): void {
    const random = mulberry32(0xc10d5);
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const color = new THREE.Color();

    const clusters = 20;
    const transforms: { x: number; y: number; z: number; sx: number; sy: number; sz: number; tone: number }[] = [];

    for (let cluster = 0; cluster < clusters; cluster += 1) {
      const angle = random() * Math.PI * 2;
      // 70..160 m um die Kamera, 80..135 m hoch: auch die aeussersten Puffs
      // bleiben innerhalb der 240-m-Sichtgrenze.
      const radius = 70 + random() * 90;
      const cx = Math.cos(angle) * radius;
      const cz = Math.sin(angle) * radius;
      const cy = 80 + random() * 55;
      const size = 10 + random() * 16;

      const puffs = 5 + Math.floor(random() * 4);
      for (let puff = 0; puff < puffs; puff += 1) {
        const spread = size * 0.95;
        transforms.push({
          x: cx + (random() - 0.5) * spread * 1.7,
          y: cy + (random() - 0.5) * size * 0.34,
          z: cz + (random() - 0.5) * spread,
          sx: size * (0.7 + random() * 0.7),
          sy: size * (0.38 + random() * 0.26),
          sz: size * (0.7 + random() * 0.6),
          tone: 0.9 + random() * 0.1,
        });
      }
    }

    const puffs = transforms.length;
    const geometry = new THREE.SphereGeometry(1, 8, 6);
    const material = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      fog: false,
      toneMapped: true,
    });
    const mesh = new THREE.InstancedMesh(geometry, material, puffs);
    mesh.name = 'summer-clouds';
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    // Wolken sind weit weg; die Kugel-Bounding-Sphere muss die Gruppe tragen.
    mesh.frustumCulled = false;

    transforms.forEach((puff, index) => {
      position.set(puff.x, puff.y, puff.z);
      quaternion.identity();
      scale.set(puff.sx, puff.sy, puff.sz);
      matrix.compose(position, quaternion, scale);
      mesh.setMatrixAt(index, matrix);
      color.setRGB(0.76 * puff.tone, 0.84 * puff.tone, 0.92 * puff.tone);
      mesh.setColorAt(index, color);
    });

    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

    this.cloudGeometry = geometry;
    this.cloudMaterial = material;
    this.clouds = mesh;
    this.scene.add(mesh);
  }

  public dispose(): void {
    if (this.clouds) this.scene.remove(this.clouds);
    this.clouds = null;
    this.cloudGeometry?.dispose();
    this.cloudGeometry = null;
    this.cloudMaterial?.dispose();
    this.cloudMaterial = null;

    this.renderTarget?.dispose();
    this.renderTarget = null;
    for (const texture of this.textures) texture.dispose();
    this.textures.length = 0;
  }
}
