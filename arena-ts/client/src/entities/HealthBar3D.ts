import * as THREE from 'three';

import { PLAYER } from '@arena/shared/config/GameConfig';

export interface HealthBar3DOptions {
  /** Breite in Weltenheiten */
  width?: number;
  /** Hoehe in Weltenheiten */
  height?: number;
  /** Abstand ueber dem Ursprung der Figur */
  offsetY?: number;
  /** Startwert, sonst maxValue */
  initialValue?: number;
}

/**
 * HealthBar3D - wiederverwendbarer Lebensbalken als Sprite im 3D-Raum.
 *
 * Zeichnet auf ein Canvas und haengt es als Textur an einen Sprite. So bleibt der
 * Balken immer zur Kamera gedreht und kostet kein eigenes Geometrie-Update.
 */
export class HealthBar3D {
  public readonly sprite: THREE.Sprite;

  private readonly canvas: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D;
  private readonly texture: THREE.CanvasTexture;
  private readonly maxValue: number;

  private currentValue: number;
  private lastPainted: number | null = null;

  constructor(maxValue: number = PLAYER.maxHp, options: HealthBar3DOptions = {}) {
    const width = options.width ?? 1.9;
    const height = options.height ?? 0.4;

    this.maxValue = Math.max(1, maxValue);
    this.currentValue = options.initialValue ?? this.maxValue;

    this.canvas = document.createElement('canvas');
    this.canvas.width = 192;
    this.canvas.height = 40;

    const context = this.canvas.getContext('2d');
    if (!context) throw new Error('HealthBar3D: 2D-Kontext nicht verfuegbar');
    this.context = context;

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;

    const material = new THREE.SpriteMaterial({
      map: this.texture,
      transparent: true,
      depthWrite: false,
      depthTest: false,
    });

    this.sprite = new THREE.Sprite(material);
    this.sprite.scale.set(width, height, 1);
    this.sprite.position.y = options.offsetY ?? 2.7;

    this.setValue(this.currentValue, true);
  }

  public setValue(value: number, force = false): void {
    const clamped = Math.max(0, Math.min(this.maxValue, Math.round(value)));
    this.currentValue = clamped;

    if (!force && this.lastPainted === clamped) return;
    this.lastPainted = clamped;

    this.paint(clamped);
  }

  public setVisible(visible: boolean): void {
    this.sprite.visible = visible;
  }

  public get value(): number {
    return this.currentValue;
  }

  public dispose(): void {
    this.texture.dispose();
    this.sprite.material.dispose();
    this.sprite.removeFromParent();
  }

  private paint(value: number): void {
    const { context, canvas } = this;
    const width = canvas.width;
    const height = canvas.height;
    const ratio = value / this.maxValue;

    context.clearRect(0, 0, width, height);

    // Hintergrund
    context.fillStyle = 'rgba(6, 12, 22, 0.85)';
    context.fillRect(0, 6, width, height - 12);

    // Fuellung
    context.fillStyle = HealthBar3D.colorFor(ratio);
    context.fillRect(3, 9, (width - 6) * ratio, height - 18);

    // Rahmen
    context.strokeStyle = 'rgba(200, 225, 255, 0.6)';
    context.lineWidth = 2;
    context.strokeRect(1, 7, width - 2, height - 14);

    this.texture.needsUpdate = true;
  }

  /** Farbe nach Lebensanteil: gruen, gelb, rot. */
  public static colorFor(ratio: number): string {
    if (ratio > 0.6) return '#4ade80';
    if (ratio > 0.3) return '#facc15';
    return '#f87171';
  }
}
