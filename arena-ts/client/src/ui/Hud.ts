import {
  PLAYER,
} from '@arena/shared/config/GameConfig';
import type {
  Player,
} from '@arena/shared/schema/GameState';
import {
  type GameModeId,
} from '@arena/shared/teams/TeamConfig';
import {
  type BuildPieceType,
} from '@arena/shared/building/BuildingConfig';
import { requireElement } from './hud/dom.ts';
import { StatusBarsWidget } from './hud/StatusBarsWidget.ts';
import { InventoryBarWidget } from './hud/InventoryBarWidget.ts';
import { TopMatchWidget } from './hud/TopMatchWidget.ts';
import { ControlRowWidget } from './hud/ControlRowWidget.ts';
import { HelpPanelWidget } from './hud/HelpPanelWidget.ts';
import { WorldInfoWidget } from './hud/WorldInfoWidget.ts';

import type { BuffState, DebugState, WeaponSlotInfo } from './hud/HudTypes.ts';
import type { ControlState } from './hud/ControlRowWidget.ts';
export type { BuffState, DebugState, WeaponSlotInfo } from './hud/HudTypes.ts';
export type { ControlState } from './hud/ControlRowWidget.ts';

/**
 * Hud - Koordinator fuer alles, was als DOM ueber der 3D-Szene liegt.
 *
 * Kennt keine Three.js-Objekte, nur Zahlen und Namen. Die Anzeige selbst
 * steckt in ui/hud/: StatusBarsWidget (HP, Schild, Ruestung, Ausdauer),
 * InventoryBarWidget (Waffen, Bau-Slots, Rucksack, Spezialangriff),
 * TopMatchWidget (Scoreboard, Kill-Feed, Debug-Schalter, FPS),
 * ControlRowWidget (die eine Tasten-Zeile unten), HelpPanelWidget ([H]) und
 * WorldInfoWidget (Welt, Verbindung, Bauteil oben links).
 */
export class Hud {
  private readonly overlay: HTMLElement;
  private readonly overlayText: HTMLElement;
  private readonly overlayHint: HTMLElement;
  private readonly deathOverlay: HTMLElement;
  private readonly respawnCountdown: HTMLElement;
  private readonly interactHint: HTMLElement;
  private readonly pickupToast: HTMLElement;
  private pickupTimer = 0;
  private interactVisible = false;
  private readonly hitmarker: HTMLElement;
  private hitmarkerTimer = 0;

  /**
   * Aktuelles Bauteil der Bau-Vorschau - steht jetzt oben links unter
   * FPS / DC (siehe WorldInfoWidget).
   *
   * `active` leuchtet die Zeile auf, solange gebaut wird. Geschrieben wird nur,
   * wenn sich Teil oder Zustand wirklich geaendert haben - die Methode laeuft
   * pro Frame.
   */
  public setBuildHint(pieceName: string, active = false): void {
    this.worldInfo.setBuildPiece(pieceName, active);
  }

  /**
   * Die eine Tasten-Zeile unten hervorheben (Sprint, Liegen, Bauen, Turbo).
   * Alles andere ist fest und steht in der Hilfe hinter [H].
   */
  public setControlState(state: ControlState): void {
    this.controlRow.setState(state);
  }

  /** [H]: Hilfe auf- oder zuklappen. */
  public toggleHelp(): void {
    this.controlRow.setHelpOpen(this.helpPanel.toggle());
  }

  /** Hilfe schliessen (z. B. beim Verlassen des Raums). */
  public closeHelp(): void {
    if (!this.helpPanel.isOpen) return;
    this.helpPanel.setOpen(false);
    this.controlRow.setHelpOpen(false);
  }
  /** Hinweis "[E] Loot-Kiste öffnen" ein-/ausblenden. */
  public setInteractHint(text: string | null, key = 'E'): void {
    const visible = text !== null;
    if (!visible && !this.interactVisible) return;
    this.interactVisible = visible;

    this.interactHint.classList.toggle('hidden', !visible);
    if (text) {
      const label = this.interactHint.querySelector('span');
      if (label) label.textContent = text;
      // Taste im Kaestchen: "E" fuer Truhen/Tausch, "G" fuer "Waffe ablegen"
      const keycap = this.interactHint.querySelector('kbd');
      if (keycap) keycap.textContent = key;
    }
  }
  /** Kurze Benachrichtigung beim Aufheben ("+50 Schild"). */
  public showPickup(text: string, color = '#9ca3af'): void {
    this.pickupToast.textContent = text;
    this.pickupToast.style.color = color;
    this.pickupToast.style.borderColor = color;
    this.pickupToast.classList.remove('hidden');

    // Reflow erzwingen, damit die Einblendung bei schneller Folge neu startet
    void this.pickupToast.offsetWidth;
    this.pickupToast.classList.add('show');

    window.clearTimeout(this.pickupTimer);
    this.pickupTimer = window.setTimeout(() => {
      this.pickupToast.classList.remove('show');
    }, 1400);
  }
  /**
   * Trefferbestaetigung am Fadenkreuz: 150 ms ein Kreuz,
   * bei einer Elimination rot und etwas groesser.
   */
  public showHitmarker(kill = false): void {
    this.hitmarker.classList.toggle('kill', kill);

    // Kurz entfernen, damit die Einblendung auch bei Dauerfeuer neu startet
    this.hitmarker.classList.remove('show');
    void this.hitmarker.offsetWidth;
    this.hitmarker.classList.add('show');

    window.clearTimeout(this.hitmarkerTimer);
    this.hitmarkerTimer = window.setTimeout(() => {
      this.hitmarker.classList.remove('show');
    }, 150);
  }
  public setStatus(text: string): void {
    this.worldInfo.setStatus(text);
  }
  public setConnected(connected: boolean): void {
    this.worldInfo.setConnected(connected);
  }
  public showOverlay(text: string, hint: string): void {
    this.overlayText.textContent = text;
    this.overlayHint.textContent = hint;
    this.overlay.classList.remove('hidden');
  }
  public hideOverlay(): void {
    this.overlay.classList.add('hidden');
  }
  public onOverlayClick(handler: () => void): void {
    this.overlay.addEventListener('click', handler);
  }
  public showDeath(secondsLeft: number): void {
    this.deathOverlay.classList.remove('hidden');
    this.respawnCountdown.textContent = `Respawn in ${Math.max(1, Math.ceil(secondsLeft))}…`;
  }
  public hideDeath(): void {
    this.deathOverlay.classList.add('hidden');
  }

  constructor() {
    this.overlay = requireElement('overlay');
    this.overlayText = requireElement('overlayText');
    this.overlayHint = requireElement('overlayHint');
    this.deathOverlay = requireElement('deathOverlay');
    this.respawnCountdown = requireElement('respawnCountdown');
    this.interactHint = requireElement('interactHint');
    this.pickupToast = requireElement('pickupToast');
    this.hitmarker = requireElement('hitmarker');
  }

  private readonly statusBars = new StatusBarsWidget();
  private readonly inventory = new InventoryBarWidget();
  private readonly topMatch = new TopMatchWidget();
  private readonly worldInfo = new WorldInfoWidget();
  private readonly controlRow = new ControlRowWidget(() => this.toggleHelp());
  private readonly helpPanel = new HelpPanelWidget();

  /** Delegiert an StatusBarsWidget. */
  public setHealth(hp: number, maxHp: number = PLAYER.maxHp): void {
    this.statusBars.setHealth(hp, maxHp);
  }

  /** Delegiert an StatusBarsWidget. */
  public flashDamage(): void {
    this.statusBars.flashDamage();
  }

  /** Delegiert an StatusBarsWidget. */
  public setShield(shield: number, maxShield = 100): void {
    this.statusBars.setShield(shield, maxShield);
  }

  /** Delegiert an StatusBarsWidget. */
  public setEndurance(endurance: number): void {
    this.statusBars.setEndurance(endurance);
  }

  /** Delegiert an StatusBarsWidget. */
  public setBuffs(info: BuffState): void {
    this.statusBars.setBuffs(info);
  }

  /** Delegiert an StatusBarsWidget. */
  public setStealth(active: boolean): void {
    this.statusBars.setStealth(active);
  }

  /** Delegiert an StatusBarsWidget. */
  public setWeaponMounted(mounted: boolean): void {
    this.statusBars.setWeaponMounted(mounted);
  }

  /** Delegiert an InventoryBarWidget. */
  public setWeapon(info: {
    name: string;
    ammo: number;
    reserveAmmo: number;
    magazineSize: number;
    infiniteAmmo: boolean;
    isReloading: boolean;
    reloadEndsAt: number;
    reloadDurationMs: number;
  }): void {
    this.inventory.setWeapon(info);
  }

  /** Delegiert an InventoryBarWidget. */
  public showNoAmmo(): void {
    this.inventory.showNoAmmo();
  }

  /** Delegiert an InventoryBarWidget. */
  public setWeaponSlots(info: WeaponSlotInfo): void {
    this.inventory.setWeaponSlots(info);
  }

  /** Delegiert an InventoryBarWidget. */
  public setBuildSlots(active: BuildPieceType | null): void {
    this.inventory.setBuildSlots(active);
  }

  /** Delegiert an InventoryBarWidget. */
  public setBackpack(info: {
    name: string;
    color: string;
    passive: string;
    hasAbility: boolean;
    cooldownRemainingMs: number;
    cooldownMs: number;
    teamGliderBuff: boolean;
  }): void {
    this.inventory.setBackpack(info);
  }

  /** Delegiert an InventoryBarWidget. */
  public setSkill(info: {
    name: string;
    icon: string;
    description: string;
    cooldownRemainingMs: number;
    cooldownMs: number;
  }): boolean {
    return this.inventory.setSkill(info);
  }

  /** Delegiert an InventoryBarWidget. */
  public setHeat(heat: number, overheated: boolean): void {
    this.inventory.setHeat(heat, overheated);
  }

  /** Delegiert an InventoryBarWidget. */
  public setScope(active: boolean): void {
    this.inventory.setScope(active);
  }

  /** Delegiert an TopMatchWidget. */
  public setDebugState(info: DebugState): void {
    this.topMatch.setDebugState(info);
  }

  /** Delegiert an TopMatchWidget. */
  public onDebug(handlers: {
    onBotDelta: (delta: number) => void;
    onToggleEndless: () => void;
    onToggleFriendlyFire: () => void;
    /** "Raum verlassen": trennt die Verbindung und zeigt wieder das Startmenue */
    onLeaveRoom?: () => void;
  }): void {
    this.topMatch.onDebug(handlers);
  }

  /** Delegiert an TopMatchWidget. */
  public setTeamScore(mode: GameModeId, blue: number, red: number): void {
    this.topMatch.setTeamScore(mode, blue, red);
  }

  /** Delegiert an TopMatchWidget. */
  public pushKill(killer: string, victim: string, involvesBot = false): void {
    this.topMatch.pushKill(killer, victim, involvesBot);
  }

  /** Delegiert an TopMatchWidget. */
  public setDifficulty(name: string): void {
    this.topMatch.setDifficulty(name);
  }

  /** Delegiert an TopMatchWidget. */
  public setScoreboard(players: Player[], ownId: string): void {
    this.topMatch.setScoreboard(players, ownId);
  }

  /** Delegiert an TopMatchWidget. */
  public setFps(fps: number, drawCalls = 0): void {
    this.topMatch.setFps(fps, drawCalls);
  }
}
