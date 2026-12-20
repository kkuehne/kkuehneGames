import * as THREE from 'three';
import { normalizeTeamId, teamCss, type TeamId } from '@arena/shared/teams/TeamConfig';

export interface NameplateOptions {
  width?: number;
  height?: number;
  offsetY?: number;
}

/**
 * Nameplate3D - scharfes Namensschild als Sprite ueber der Figur.
 *
 * Zeichnet auf ein Canvas mit doppelter Aufloesung (scharf auch nah dran) und
 * hebt das [BOT]-Tag farblich vom Spielernamen ab. Sitzt oberhalb des
 * HealthBar3D.
 */
export class Nameplate3D {
  public readonly sprite: THREE.Sprite;

  private readonly canvas: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D;
  private readonly texture: THREE.CanvasTexture;

  private playerName = '';
  private isBot = false;
  private team: TeamId = 'none';
  private visible = true;

  private static readonly BOT_COLOR = '#fb923c';
  private static readonly HUMAN_COLOR = '#e8eefc';

  constructor(options: NameplateOptions = {}) {
    const width = options.width ?? 2.6;
    const height = options.height ?? 0.65;

    this.canvas = document.createElement('canvas');
    this.canvas.width = 512;
    this.canvas.height = 128;

    const context = this.canvas.getContext('2d');
    if (!context) throw new Error('Nameplate3D: 2D-Kontext nicht verfuegbar');
    this.context = context;

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;

    this.sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: this.texture, transparent: true, depthWrite: false })
    );
    this.sprite.scale.set(width, height, 1);
    this.sprite.position.y = options.offsetY ?? 3.25;
  }

  public setName(name: string, isBot = false): void {
    if (this.playerName === name && this.isBot === isBot) return;
    this.playerName = name;
    this.isBot = isBot;
    this.paint();
  }

  /**
   * Teamfarbe des Namensschilds.
   *
   * Im Teammodus steht der Name in Blau oder Rot, damit man auf einen Blick
   * sieht, wer Freund und wer Gegner ist. `none` bleibt neutral.
   */
  public setTeam(team: TeamId): void {
    const next = normalizeTeamId(team);
    if (next === this.team) return;
    this.team = next;
    this.paint();
  }

  public setVisible(visible: boolean): void {
    this.visible = visible;
    this.sprite.visible = visible;
  }

  public get isVisible(): boolean {
    return this.visible;
  }

  public dispose(): void {
    this.texture.dispose();
    this.sprite.material.dispose();
    this.sprite.removeFromParent();
  }

  private paint(): void {
    const { context, canvas } = this;
    const width = canvas.width;
    const height = canvas.height;

    context.clearRect(0, 0, width, height);

    const size = 54;
    context.font = `bold ${size}px "Segoe UI", system-ui, sans-serif`;
    context.textAlign = 'left';
    context.textBaseline = 'middle';

    // [BOT]-Praefix vom Namen trennen
    const match = /^(\[BOT\])\s*(.*)$/i.exec(this.playerName);
    const tag = match?.[1] ?? '';
    const rest = match ? (match[2] ?? '') : this.playerName;

    const tagText = tag ? `${tag} ` : '';
    const tagWidth = tag ? context.measureText(tagText).width : 0;
    const restWidth = context.measureText(rest).width;
    const totalWidth = tagWidth + restWidth;

    const startX = (width - totalWidth) / 2;
    const centerY = height / 2;

    // dunkler Hintergrund fuer Lesbarkeit - im Teammodus leicht eingefaerbt
    context.fillStyle =
      this.team === 'none' ? 'rgba(6, 12, 22, 0.55)' : withAlpha(teamCss(this.team), 0.32);
    const padding = 16;
    context.beginPath();
    context.roundRect(startX - padding, centerY - size * 0.75, totalWidth + padding * 2, size * 1.5, 12);
    context.fill();

    if (tag) {
      context.fillStyle = Nameplate3D.BOT_COLOR;
      context.fillText(tagText, startX, centerY);

      // Trennlinie unter dem Tag
      context.strokeStyle = Nameplate3D.BOT_COLOR;
      context.lineWidth = 3;
      context.beginPath();
      context.moveTo(startX, centerY + size * 0.55);
      context.lineTo(startX + tagWidth - 8, centerY + size * 0.55);
      context.stroke();
    }

    context.fillStyle = this.team === 'none' ? Nameplate3D.HUMAN_COLOR : teamCss(this.team);
    context.fillText(rest, startX + tagWidth, centerY);

    this.texture.needsUpdate = true;
  }
}

/** '#3b82f6' + Alpha als rgba()-String (fuer den Schild-Hintergrund). */
function withAlpha(css: string, alpha: number): string {
  const match = /^#([0-9a-f]{6})$/i.exec(css.trim());
  if (!match) return `rgba(6, 12, 22, ${alpha})`;

  const value = Number.parseInt(match[1]!, 16);
  const r = (value >> 16) & 0xff;
  const g = (value >> 8) & 0xff;
  const b = value & 0xff;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
