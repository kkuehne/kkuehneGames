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

    const pixelRatio = Math.min(window.devicePixelRatio, 2);
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(window.innerWidth, window.innerHeight);

    // ACES kommt aus dem OutputPass; die Zwischenziele bleiben linear.
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = this.options.exposure;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    // Weiche Schatten - die Kanten der Bauwerke sollen nicht kacheln
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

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
      size.clone(),
      this.options.bloomStrength,
      this.options.bloomRadius,
      this.options.bloomThreshold
    );
    this.composer.addPass(this.bloom);

    this.output = new OutputPass();
    this.composer.addPass(this.output);

    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost);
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
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(width, height);
    this.composer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.composer.setSize(width, height);
    this.bloom.resolution.set(width, height);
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
