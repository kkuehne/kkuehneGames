import {
  PLAYER,
} from '@arena/shared/config/GameConfig';
import {
  HealthBar3D,
} from '../../entities/HealthBar3D.ts';
import { requireElement } from './dom.ts';
import type { BuffState } from './HudTypes.ts';

/**
 * StatusBarsWidget - Teil des HUD (aus Hud.ts ausgelagert, gleiche Logik).
 */
export class StatusBarsWidget {
  private readonly healthPanel: HTMLElement;
  private readonly healthNumber: HTMLElement;
  private readonly healthFill: HTMLElement;
  private readonly hitFlash: HTMLElement;
  private readonly shieldBar: HTMLElement;
  private readonly shieldFill: HTMLElement;
  private readonly shieldValue: HTMLElement;
  private readonly armorPips: HTMLElement;
  private readonly armorValue: HTMLElement;
  private readonly armorPipElements: HTMLElement[] = [];
  private readonly enduranceBar: HTMLElement;
  private readonly enduranceFill: HTMLElement;
  private readonly enduranceValue: HTMLElement;
  private readonly buffRow: HTMLElement;
  private readonly stealthBadge: HTMLElement;
  private readonly mountBadge: HTMLElement;
  private lastHealth = -1;
  private lastShield = -1;
  private lastEndurance = -1;
  private lastBuffsSignature = '';
  private lastStealth = false;
  private lastMounted = false;

  constructor() {
    this.healthPanel = requireElement('healthPanel');
    this.healthNumber = requireElement('healthNumber');
    this.healthFill = requireElement('healthFill');
    this.hitFlash = requireElement('hitflash');
    this.shieldBar = requireElement('shieldBar');
    this.shieldFill = requireElement('shieldFill');
    this.shieldValue = requireElement('shieldValue');
    this.armorPips = requireElement('armorPips');
    this.armorValue = requireElement('armorValue');
    this.enduranceBar = requireElement('enduranceBar');
    this.enduranceFill = requireElement('enduranceFill');
    this.enduranceValue = requireElement('enduranceValue');
    this.buffRow = requireElement('buffRow');
    this.stealthBadge = requireElement('stealthBadge');
    this.mountBadge = requireElement('mountBadge');

    // Fuenf Ruestungs-Segmente: jedes steht fuer 20 Schildpunkte
    for (let index = 0; index < 5; index += 1) {
      const pip = document.createElement('i');
      this.armorPips.append(pip);
      this.armorPipElements.push(pip);
    }
  }

  public setHealth(hp: number, maxHp: number = PLAYER.maxHp): void {
    const value = Math.max(0, Math.round(hp));
    if (value === this.lastHealth) return;
    this.lastHealth = value;

    const ratio = Math.max(0, Math.min(1, value / maxHp));
    const color = HealthBar3D.colorFor(ratio);

    this.healthNumber.textContent = String(value);
    this.healthNumber.style.color = color;
    this.healthNumber.style.textShadow = `0 0 18px ${color}99`;
    this.healthFill.style.width = `${ratio * 100}%`;
    this.healthFill.style.background = `linear-gradient(90deg, ${color}aa, ${color})`;
  }

  public flashDamage(): void {
    this.hitFlash.classList.add('show');
    window.setTimeout(() => this.hitFlash.classList.remove('show'), 90);

    this.healthPanel.classList.add('hurt');
    window.setTimeout(() => this.healthPanel.classList.remove('hurt'), 240);
  }

  /** Blauer Schildbalken ueber den Lebenspunkten. */
  public setShield(shield: number, maxShield = 100): void {
    const value = Math.max(0, Math.round(shield));
    if (value === this.lastShield) return;
    this.lastShield = value;

    const ratio = Math.max(0, Math.min(1, value / Math.max(1, maxShield)));
    this.shieldBar.classList.toggle('hidden', value <= 0);
    this.shieldValue.classList.toggle('hidden', value <= 0);
    this.shieldFill.style.width = `${Math.round(ratio * 100)}%`;
    this.shieldValue.textContent = String(value);

    // Ruestungs-Pips: fuenf Segmente zu je 20 Punkten
    const filled = Math.min(5, Math.ceil(ratio * 5 - 1e-6));
    this.armorPipElements.forEach((pip, index) => {
      pip.classList.toggle('on', index < filled);
    });
    this.armorValue.textContent = String(value);
  }

  /**
   * Ausdauer-Balken direkt unter den Lebenspunkten.
   *
   * Farbe: gruen bis 60 %, gelb bis 30 %, darunter rot - und unter 15 % wird
   * der Balken zusaetzlich pulsierend markiert (Sprint gesperrt).
   */
  public setEndurance(endurance: number): void {
    const value = Math.max(0, Math.min(100, Math.round(endurance)));
    if (value === this.lastEndurance) return;
    this.lastEndurance = value;

    const ratio = value / 100;
    const color = ratio > 0.6 ? '#a3e635' : ratio > 0.3 ? '#facc15' : '#f87171';
    this.enduranceFill.style.width = `${value}%`;
    this.enduranceFill.style.background = `linear-gradient(90deg, ${color}aa, ${color})`;
    this.enduranceValue.textContent = String(value);
    this.enduranceValue.style.color = color;
    this.enduranceBar.classList.toggle('low', value < 15);
  }

  /** Aktive Buff-Badges ueber den Status-Balken (leer = Zeile ausgeblendet). */
  public setBuffs(info: BuffState): void {
    const signature = `${info.buildBuff ? 1 : 0}${info.gliding ? 1 : 0}${info.teamGlider ? 1 : 0}${info.medic ? 1 : 0}`;
    if (signature === this.lastBuffsSignature) return;
    this.lastBuffsSignature = signature;

    const badges: Array<{ label: string; color: string }> = [];
    if (info.buildBuff) badges.push({ label: 'Baupaket', color: '#86efac' });
    if (info.medic) badges.push({ label: 'Heilung', color: '#7dff9a' });
    if (info.gliding) badges.push({ label: 'Gleitschirm', color: '#c4a2ff' });
    if (info.teamGlider) badges.push({ label: 'Team 11 m', color: '#7dd3fc' });

    this.buffRow.classList.toggle('hidden', badges.length === 0);
    if (badges.length === 0) {
      this.buffRow.replaceChildren();
      return;
    }

    this.buffRow.replaceChildren(
      ...badges.map((badge) => {
        const chip = document.createElement('span');
        chip.className = 'buff-badge';
        chip.style.setProperty('--buff-color', badge.color);
        chip.textContent = badge.label;
        return chip;
      })
    );
  }

  /**
   * Status-Badge "Im hohen Gras getarnt".
   *
   * Erscheint nur fuer den getarnten Spieler selbst - er sieht, dass Gegner
   * sein Namensschild gerade nicht lesen koennen. Nach einem Schuss
   * verschwindet es fuer zwei Sekunden (`TALL_GRASS.concealDelayMs`).
   */
  public setStealth(active: boolean): void {
    if (active === this.lastStealth) return;
    this.lastStealth = active;
    this.stealthBadge.classList.toggle('hidden', !active);
  }

  /** Zweibein-Status: erscheint nur, solange die Waffe wirklich aufliegt. */
  public setWeaponMounted(mounted: boolean): void {
    if (mounted === this.lastMounted) return;
    this.lastMounted = mounted;
    this.mountBadge.classList.toggle('hidden', !mounted);
  }
}
