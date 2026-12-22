import * as THREE from 'three';

import {
  ACCENT_COLORS,
  SKINS,
  type SkinConfig,
} from '@arena/shared/customization/SkinConfig';

import { CharacterRig } from '../../entities/CharacterRig.ts';
import { RigBatch } from '../../entities/RigBatch.ts';

/** Hoehe der Podest-Oberkante - die Figur steht genau darauf. */
const PEDESTAL_TOP = 0.16;

/** Drehgeschwindigkeit der Figur (Bogenmass pro Sekunde). */
const SPIN_SPEED = 0.42;

/**
 * LobbyStage - die drehbare 3D-Figur im Startmenue.
 *
 * Eine eigene, kleine Szene mit eigenem Renderer auf dem Canvas im mittleren
 * Dashboard-Feld: Podest, drei Lichter, die `CharacterRig` des gewaehlten
 * Looks. Sie dreht sich langsam, damit man Skin, Akzent und Rucksack von allen
 * Seiten sieht.
 *
 * Warum eigener Renderer: die Spielszene hat ihre eigene Kamera, ihr eigenes
 * Postprocessing und ihre eigene Welt. Ein zweiter Kontext mit ~5 Draw-Calls
 * ist billiger als Umbauten an der Hauptpipeline - und er laesst sich
 * gnadenlos anhalten.
 *
 * **Im Match ist die Buehne aus**: `stop()` beendet die Frame-Schleife, sobald
 * das Startmenue zugeht. Nur solange es offen ist, rechnet sie.
 */
export class LobbyStage {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly batch: RigBatch;
  private readonly pedestal = new THREE.Group();
  private readonly ringMaterial: THREE.MeshStandardMaterial;
  private readonly accentLight: THREE.PointLight;
  private readonly clock = new THREE.Clock();

  private rig: CharacterRig | null = null;
  private config: SkinConfig | null = null;
  private frame = 0;
  private running = false;

  public constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;

    this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 24);
    this.camera.position.set(0, 1.5, 4.05);
    this.camera.lookAt(0, 0.98, 0);

    this.scene.add(new THREE.HemisphereLight(0x9fc3ff, 0x0d1420, 1.15));

    const key = new THREE.DirectionalLight(0xffffff, 2.1);
    key.position.set(2.6, 3.6, 2.4);
    this.scene.add(key);

    const fill = new THREE.DirectionalLight(0x7fb4e8, 0.85);
    fill.position.set(-2.8, 1.9, -2.2);
    this.scene.add(fill);

    // Akzentlicht von unten/hinten: faerbt den Saum in der Akzentfarbe
    this.accentLight = new THREE.PointLight(0x38bdf8, 6, 7, 2);
    this.accentLight.position.set(0.5, 0.7, -1.5);
    this.scene.add(this.accentLight);

    this.ringMaterial = new THREE.MeshStandardMaterial({
      color: 0x0f1826,
      emissive: 0x38bdf8,
      emissiveIntensity: 1.2,
      metalness: 0.6,
      roughness: 0.35,
    });

    this.buildPedestal();
    // Figur-Teile laufen ueber den Batch (fuenf Draw-Calls fuer die ganze Figur)
    this.batch = new RigBatch(this.scene);

    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => this.resize()).observe(this.canvas);
    }
  }

  /** Podest: dunkler Sockel, leuchtender Rand, weicher Lichtkegel darunter. */
  private buildPedestal(): void {
    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(1.06, 1.14, PEDESTAL_TOP, 48),
      new THREE.MeshStandardMaterial({ color: 0x1b2536, metalness: 0.55, roughness: 0.42 })
    );
    base.position.y = PEDESTAL_TOP / 2;

    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.03, 0.018, 8, 72), this.ringMaterial);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = PEDESTAL_TOP;

    // Lichtschein am Boden: additive Scheibe, damit das Podest "steht"
    const glow = new THREE.Mesh(
      new THREE.CircleGeometry(1.32, 48),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(0x2f9bd8).multiplyScalar(0.9),
        transparent: true,
        opacity: 0.18,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    glow.rotation.x = -Math.PI / 2;
    glow.position.y = 0.002;

    this.pedestal.add(base, ring, glow);
    this.scene.add(this.pedestal);
  }

  /** Look setzen: Figur neu bauen und Akzentlicht nachziehen. */
  public setLook(config: SkinConfig): void {
    const accent = ACCENT_COLORS[config.accentColor];
    this.accentLight.color.set(accent.hex);
    this.ringMaterial.emissive.set(accent.hex);

    if (this.config && sameLook(this.config, config)) return;
    this.config = { ...config };

    this.rig?.dispose();
    this.rig = new CharacterRig(config, 0xffffff, this.batch);
    this.rig.group.position.y = PEDESTAL_TOP;
    this.rig.group.rotation.y = 0.5;
    this.rig.setColor(0x9fc3ff);
    this.scene.add(this.rig.group);

    // Ohne Animation: Grundpose einmal schreiben, damit sofort etwas steht
    this.batch.writeMatrices();
  }

  /** Frame-Schleife starten (Startmenue offen). */
  public start(): void {
    if (this.running) return;
    this.running = true;
    this.clock.getDelta();
    this.resize();
    this.frame = requestAnimationFrame(this.tick);
  }

  /** Frame-Schleife anhalten (Startmenue zu / Match laeuft). */
  public stop(): void {
    if (!this.running) return;
    this.running = false;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  public dispose(): void {
    this.stop();
    this.rig?.dispose();
    this.rig = null;
    this.batch.dispose();
    this.scene.clear();
    this.renderer.dispose();
  }

  private readonly tick = (): void => {
    if (!this.running) return;
    this.frame = requestAnimationFrame(this.tick);

    const delta = Math.min(this.clock.getDelta(), 0.05);
    if (this.rig) {
      this.rig.group.rotation.y += delta * SPIN_SPEED;
      // Ganz leichtes Atmen, damit die Figur nicht wie ein Standbild wirkt
      this.rig.body.position.y = Math.sin(this.clock.elapsedTime * 1.4) * 0.012;
      this.batch.writeMatrices();
    }

    this.renderer.render(this.scene, this.camera);
  };

  /** Canvas-Groesse uebernehmen (CSS bestimmt das Layout, wir die Pixel). */
  private resize(): void {
    const width = Math.max(1, this.canvas.clientWidth);
    const height = Math.max(1, this.canvas.clientHeight);
    const ratio = Math.min(window.devicePixelRatio, 2);

    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    // Sehr schmal: einen Schritt zurueck, damit Podest und Kopf ganz passen
    this.camera.position.z = this.camera.aspect < 0.7 ? 4.6 : 4.05;
    this.camera.updateProjectionMatrix();
  }
}

/** Gleicher Look? Dann muss die Figur nicht neu gebaut werden. */
function sameLook(a: SkinConfig, b: SkinConfig): boolean {
  return a.skinId === b.skinId && a.accentColor === b.accentColor && a.backpackId === b.backpackId;
}

/** Skin-Name fuer die Bildunterschrift (die Buehne selbst kennt kein DOM). */
export function stageCaption(config: SkinConfig): string {
  return SKINS[config.skinId].name;
}
