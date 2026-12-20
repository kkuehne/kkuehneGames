import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

/**
 * RenderPipeline - Renderer plus Nachbearbeitung.
 *
 * ```
 * Szene ──RenderPass──► HDR-Ziel ──UnrealBloomPass──► OutputPass ──► Bildschirm
 * ```
 *
 * Der Bloom ist bewusst dezent: Tracer, Muendungsfeuer, Explosionen, Loot-
 * Ringe, Visiere und die goldenen Kanten duerfen gluehen, der Rest der Arena
 * nicht. Der `OutputPass` macht am Ende ACES-Filmic-Tonemapping und die
 * sRGB-Konvertierung - deshalb steht `renderer.toneMapping` auf ACES, aber die
 * Zwischenziele bleiben linear und in halber Float-Genauigkeit.
 */

export interface RenderPipelineOptions {
  /** Grundhelligkeit (Belichtung) */
  exposure: number;
  /** Staerke des Blooms (0 = aus) */
  bloomStrength: number;
  /** Radius der Glow-Ausbreitung */
  bloomRadius: number;
  /** Ab dieser Helligkeit glueht etwas (LDR 1 = weiss) */
  bloomThreshold: number;
}

export const DEFAULT_PIPELINE: RenderPipelineOptions = {
  exposure: 1.0,
  // Deutlich sichtbar, aber nicht milchig: nur echte Lichter und HDR-Farben
  // (Tracer, Muendungsfeuer, Explosionen, Loot-Ringe, Goldkanten) gluehen.
  bloomStrength: 0.55,
  bloomRadius: 0.62,
  bloomThreshold: 0.85,
};

/**
 * Obergrenze der Geraete-Pixel.
 *
 * Ein 4K-Notebook mit `devicePixelRatio` 2 rendert sonst die vierfache
 * Pixelmenge eines 1080p-Schirms - fuer ein Stilspiel mit prozeduralen
 * Texturen verschenkte GPU-Zeit. 1.5 ist der Kompromiss, bei dem Kanten noch
 * sauber aussehen.
 */
export const MAX_PIXEL_RATIO = 1.5;

/**
 * Der Bloom laeuft auf halber Fenstergroesse.
 *
 * Ein Glow hat keine Details: die Unschaerfe wird ohnehin mehrfach
 * heruntergerechnet. Halbe Aufloesung spart drei Viertel der Pixel in jedem
 * der fuenf Bloom-Durchgaenge - sichtbar aendert sich fast nichts.
 */
export const BLOOM_SCALE = 0.5;

export class RenderPipeline {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly composer: EffectComposer;
  private readonly bloom: UnrealBloomPass;
  private readonly output: OutputPass;
  private readonly renderPass: RenderPass;

  public constructor(
    container: HTMLElement = document.body,
    private readonly options: RenderPipelineOptions = DEFAULT_PIPELINE
  ) {
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      stencil: false,
    });

    const pixelRatio = Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO);
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(window.innerWidth, window.innerHeight);

    // ACES kommt aus dem OutputPass; die Zwischenziele bleiben linear.
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = this.options.exposure;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    // Weiche Schatten - die Kanten der Bauwerke sollen nicht kacheln.
    // Die Schattenkarte wird **nicht** jeden Frame neu gezeichnet: Welt und
    // Bauwerke sind statisch, ein Standbild reicht. `refreshShadows()` fordert
    // ein neues Standbild an (Kartenstart, Bauteil gebaut/zerstoert, Chunk
    // geladen). Das spart einen kompletten Renderdurchgang pro Frame.
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;

    container.appendChild(this.renderer.domElement);

    const size = new THREE.Vector2(window.innerWidth, window.innerHeight);
    this.composer = new EffectComposer(
      this.renderer,
      new THREE.WebGLRenderTarget(size.x * pixelRatio, size.y * pixelRatio, {
        type: THREE.HalfFloatType,
        samples: 4,
      })
    );
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(size.x, size.y);

    this.renderPass = new RenderPass(new THREE.Scene(), new THREE.PerspectiveCamera());
    this.composer.addPass(this.renderPass);

    this.bloom = new UnrealBloomPass(
      new THREE.Vector2(size.x * BLOOM_SCALE, size.y * BLOOM_SCALE),
      this.options.bloomStrength,
      this.options.bloomRadius,
      this.options.bloomThreshold
    );
    this.composer.addPass(this.bloom);

    this.output = new OutputPass();
    this.composer.addPass(this.output);

    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost);

    // Draw-Calls ueber alle Durchgaenge sammeln (RenderPass + Bloom + Output).
    // Ohne das zaehlt `renderer.info` nur den letzten Fullscreen-Pass und
    // zeigt immer "1".
    this.renderer.info.autoReset = false;
  }

  public get domElement(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  /** Zeichnet die Szene mit der Kamera durch die Nachbearbeitung. */
  public render(scene: THREE.Scene, camera: THREE.Camera): void {
    this.renderPass.scene = scene;
    this.renderPass.camera = camera;
    this.composer.render();
  }

  public resize(width: number, height: number): void {
    const pixelRatio = Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO);
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height);
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
    this.bloom.setSize(width * BLOOM_SCALE, height * BLOOM_SCALE);
  }

  /**
   * Ein neues Standbild der Schattenkarte anfordern.
   *
   * Aufrufen, wenn sich etwas verschoben hat, das Schatten wirft: neuer
   * Kartenaufbau, gebautes oder zerstoertes Bauteil, nachgeladener Chunk.
   * Mehrfache Aufrufe in einem Frame kosten nichts - das Flag wird beim
   * naechsten `render()` einmal abgearbeitet.
   */
  public refreshShadows(): void {
    this.renderer.shadowMap.needsUpdate = true;
  }

  /** Setzt die Draw-Call-Zaehlung fuer einen neuen Frame zurueck. */
  public beginFrame(): void {
    this.renderer.info.reset();
  }

  /** Draw-Calls des letzten Frames (fuer die FPS-Anzeige). */
  public get drawCalls(): number {
    return this.renderer.info.render.calls;
  }

  /** Belichtung zur Laufzeit (z. B. fuer einen Blitz-Effekt). */
  public setExposure(value: number): void {
    this.renderer.toneMappingExposure = value;
  }

  public get exposure(): number {
    return this.renderer.toneMappingExposure;
  }

  public setBloom(strength: number): void {
    this.bloom.strength = strength;
  }

  public dispose(): void {
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
    this.composer.dispose();
    this.bloom.dispose();
    this.output.dispose();
    this.renderer.dispose();
  }

  private handleContextLost = (event: Event): void => {
    // Verhindert, dass der Browser den Kontext endgueltig verwirft
    event.preventDefault();
    console.warn('WebGL-Kontext verloren - Treiber hat die Verbindung gekappt');
  };
}
