import { PLAYER } from '@arena/shared/config/GameConfig';
import type { Player } from '@arena/shared/schema/GameState';
import {
  TEAM_KILLS_TO_WIN,
  normalizeTeamId,
  teamCss,
  type GameModeId,
} from '@arena/shared/teams/TeamConfig';
import {
  WEAPON_SHORT_NAMES,
  getWeaponStats,
  type WeaponId,
} from '@arena/shared/weapons/WeaponTypes';
import {
  BUILD_ORDER,
  getPieceConfig,
  type BuildPieceType,
} from '@arena/shared/building/BuildingConfig';

import { HealthBar3D } from '../entities/HealthBar3D.ts';

/** Ein Eintrag der kontextabhaengigen Aktionsleiste. */
export interface ActionHint {
  /** Tasten, die als Kbd-Chips dargestellt werden */
  keys: string[];
  label: string;
  /** true = gerade gewaehlt/aktiv (Bauteil, Zielfernrohr, Vorwaermen) */
  active?: boolean;
}

/** Ein Slot der Waffenleiste (1-5) im HUD. */
export interface WeaponSlotInfo {
  /** Waffen in den Slots; `null` = leer. Index 0 ist die Spitzhacke. */
  slots: Array<WeaponId | null>;
  /** Index des aktiven Slots */
  activeSlot: number;
  ammo: number;
  reserveAmmo: number;
  magazineSize: number;
}

/** Aktive Buff-Badges ueber den Status-Balken. */
export interface BuffState {
  buildBuff: boolean;
  gliding: boolean;
  teamGlider: boolean;
  medic: boolean;
}

/** Stand der Match-Steuerung oben links. */
export interface DebugState {
  bots: number;
  endless: boolean;
  friendlyFire: boolean;
  teamMode: boolean;
}

/**
 * Hud - alles, was als DOM ueber der 3D-Szene liegt.
 *
 * Kennt keine Three.js-Objekte, nur Zahlen und Namen. Dadurch bleibt GameApp
 * schlank und das HUD leicht testbar.
 */
export class Hud {
  private readonly healthPanel: HTMLElement;
  private readonly healthNumber: HTMLElement;
  private readonly healthFill: HTMLElement;
  private readonly scoreList: HTMLElement;
  private readonly statusElement: HTMLElement;
  private readonly connectionDot: HTMLElement;
  private readonly overlay: HTMLElement;
  private readonly overlayText: HTMLElement;
  private readonly overlayHint: HTMLElement;
  private readonly deathOverlay: HTMLElement;
  private readonly respawnCountdown: HTMLElement;
  private readonly hitFlash: HTMLElement;
  private readonly weaponPanel: HTMLElement;
  private readonly weaponName: HTMLElement;
  private readonly ammoCurrent: HTMLElement;
  private readonly ammoMax: HTMLElement;
  private readonly ammoReserve: HTMLElement;
  private readonly ammoWarning: HTMLElement;
  private readonly reloadFill: HTMLElement;
  private readonly buildHint: HTMLElement;
  private readonly buildHintPiece: HTMLElement;
  /** Letzte Bau-Zeile - das DOM wird nur bei echter Aenderung angefasst */
  private lastBuildHint = '';
  private readonly difficultyLine: HTMLElement;
  private readonly killsList: HTMLElement;
  private readonly scopeOverlay: HTMLElement;
  private readonly actionBar: HTMLElement;
  private readonly heatBar: HTMLElement;
  private readonly heatFill: HTMLElement;
  private readonly shieldBar: HTMLElement;
  private readonly shieldFill: HTMLElement;
  private readonly shieldValue: HTMLElement;
  private readonly interactHint: HTMLElement;
  private readonly pickupToast: HTMLElement;
  private readonly fpsElement: HTMLElement;
  private readonly teamScore: HTMLElement;
  private readonly teamScoreBlue: HTMLElement;
  private readonly teamScoreValue: HTMLElement;
  private readonly teamScoreRed: HTMLElement;
  private readonly teamScoreGoal: HTMLElement;
  private readonly backpackPanel: HTMLElement;
  private readonly backpackName: HTMLElement;
  private readonly backpackPassive: HTMLElement;
  private readonly backpackCooldown: HTMLElement;
  private readonly backpackCooldownLabel: HTMLElement;
  private readonly backpackFill: HTMLElement;
  private readonly backpackKey: HTMLElement;
  private readonly skillPanel: HTMLElement;
  private readonly skillIcon: HTMLElement;
  private readonly skillName: HTMLElement;
  private readonly skillDesc: HTMLElement;
  private readonly skillCooldownLabel: HTMLElement;
  private readonly skillFill: HTMLElement;
  private readonly buffRow: HTMLElement;
  private readonly stealthBadge: HTMLElement;
  private readonly mountBadge: HTMLElement;
  private readonly enduranceBar: HTMLElement;
  private readonly enduranceFill: HTMLElement;
  private readonly enduranceValue: HTMLElement;
  private readonly armorPips: HTMLElement;
  private readonly armorValue: HTMLElement;
  private readonly armorPipElements: HTMLElement[] = [];
  private readonly weaponSlots: HTMLElement;
  /** Bau-Slots: erscheinen waehrend der Bau-Vorschau statt der Waffen */
  private readonly buildSlots: HTMLElement;
  /** Welche Leiste unten rechts steht gerade? */
  private slotsMode: 'weapons' | 'build' = 'weapons';
  private lastBuildSlot: BuildPieceType | null = null;
  private readonly botCountValue: HTMLElement;
  private readonly botsMinus: HTMLButtonElement;
  private readonly botsPlus: HTMLButtonElement;
  private readonly endlessToggle: HTMLButtonElement;
  private readonly endlessState: HTMLElement;
  private readonly friendlyFireToggle: HTMLButtonElement;
  private readonly friendlyFireState: HTMLElement;
  private readonly leaveRoomButton: HTMLButtonElement;
  private lastTeamScore = '';
  private lastFpsText = '';
  private pickupTimer = 0;
  private lastShield = -1;
  private interactVisible = false;
  private readonly hitmarker: HTMLElement;
  private hitmarkerTimer = 0;
  private readonly kills: Array<{ killer: string; victim: string; bot: boolean }> = [];
  private killsSignature = '';
  private lastDifficulty = '';

  private lastScoreSignature = '';
  private lastHealth = -1;
  private lastWeaponSignature = '';
  private noAmmoTimer = 0;
  private scopeActive = false;
  private lastActionSignature = '';
  private lastBackpackSignature = '';
  private lastSkillSignature = '';
  /** true = [Q] war beim letzten Frame schon bereit (Aufleuchten nur einmal) */
  private lastSkillReady = true;
  private lastDebugSignature = '';
  private lastSlotsSignature = '';
  private lastBuffsSignature = '';
  private lastStealth = false;
  private lastMounted = false;
  private lastEndurance = -1;

  constructor() {
    this.healthPanel = Hud.require('healthPanel');
    this.healthNumber = Hud.require('healthNumber');
    this.healthFill = Hud.require('healthFill');
    this.scoreList = Hud.require('scores');
    this.statusElement = Hud.require('status');
    this.connectionDot = Hud.require('connection');
    this.overlay = Hud.require('overlay');
    this.overlayText = Hud.require('overlayText');
    this.overlayHint = Hud.require('overlayHint');
    this.deathOverlay = Hud.require('deathOverlay');
    this.respawnCountdown = Hud.require('respawnCountdown');
    this.hitFlash = Hud.require('hitflash');
    this.weaponPanel = Hud.require('weaponPanel');
    this.weaponName = Hud.require('weaponName');
    this.ammoCurrent = Hud.require('ammoCurrent');
    this.ammoMax = Hud.require('ammoMax');
    this.ammoReserve = Hud.require('ammoReserve');
    this.ammoWarning = Hud.require('ammoWarning');
    this.reloadFill = Hud.require('reloadFill');
    this.buildHint = Hud.require('buildHint');
    this.buildHintPiece = Hud.require('buildHintPiece');
    this.difficultyLine = Hud.require('difficultyLine');
    this.killsList = Hud.require('kills');
    this.scopeOverlay = Hud.require('scope');
    this.actionBar = Hud.require('actionBar');
    this.heatBar = Hud.require('heatBar');
    this.heatFill = Hud.require('heatFill');
    this.shieldBar = Hud.require('shieldBar');
    this.shieldFill = Hud.require('shieldFill');
    this.shieldValue = Hud.require('shieldValue');
    this.interactHint = Hud.require('interactHint');
    this.pickupToast = Hud.require('pickupToast');
    this.fpsElement = Hud.require('fps');
    this.hitmarker = Hud.require('hitmarker');
    this.teamScore = Hud.require('teamScore');
    this.teamScoreBlue = Hud.require('teamScoreBlue');
    this.teamScoreValue = Hud.require('teamScoreValue');
    this.teamScoreRed = Hud.require('teamScoreRed');
    this.teamScoreGoal = Hud.require('teamScoreGoal');
    this.backpackPanel = Hud.require('backpackPanel');
    this.backpackName = Hud.require('backpackName');
    this.backpackPassive = Hud.require('backpackPassive');
    this.backpackCooldown = Hud.require('backpackCooldown');
    this.backpackCooldownLabel = Hud.require('backpackCooldownLabel');
    this.backpackFill = Hud.require('backpackFill');
    this.backpackKey = Hud.require('backpackKey');
    this.skillPanel = Hud.require('skillPanel');
    this.skillIcon = Hud.require('skillIcon');
    this.skillName = Hud.require('skillName');
    this.skillDesc = Hud.require('skillDesc');
    this.skillCooldownLabel = Hud.require('skillCooldownLabel');
    this.skillFill = Hud.require('skillFill');
    this.buffRow = Hud.require('buffRow');
    this.stealthBadge = Hud.require('stealthBadge');
    this.mountBadge = Hud.require('mountBadge');
    this.enduranceBar = Hud.require('enduranceBar');
    this.enduranceFill = Hud.require('enduranceFill');
    this.enduranceValue = Hud.require('enduranceValue');
    this.armorPips = Hud.require('armorPips');
    this.armorValue = Hud.require('armorValue');
    this.weaponSlots = Hud.require('weaponSlots');
    this.buildSlots = Hud.require('buildSlots');
    this.renderBuildSlots();
    this.botCountValue = Hud.require('botCountValue');
    this.botsMinus = Hud.require('botsMinus') as HTMLButtonElement;
    this.botsPlus = Hud.require('botsPlus') as HTMLButtonElement;
    this.endlessToggle = Hud.require('endlessToggle') as HTMLButtonElement;
    this.endlessState = Hud.require('endlessState');
    this.friendlyFireToggle = Hud.require('friendlyFireToggle') as HTMLButtonElement;
    this.friendlyFireState = Hud.require('friendlyFireState');
    this.leaveRoomButton = Hud.require('leaveRoom') as HTMLButtonElement;

    // Fuenf Ruestungs-Segmente: jedes steht fuer 20 Schildpunkte
    for (let index = 0; index < 5; index += 1) {
      const pip = document.createElement('i');
      this.armorPips.append(pip);
      this.armorPipElements.push(pip);
    }
  }

  /**
   * Debug-/Match-Steuerung oben links.
   *
   * Die Buttons liegen im HUD, das selbst `pointer-events: none` hat -
   * deshalb bekommen nur sie per CSS `pointer-events: auto`.
   */
  public onDebug(handlers: {
    onBotDelta: (delta: number) => void;
    onToggleEndless: () => void;
    onToggleFriendlyFire: () => void;
    /** "Raum verlassen": trennt die Verbindung und zeigt wieder das Startmenue */
    onLeaveRoom?: () => void;
  }): void {
    this.botsMinus.addEventListener('click', () => handlers.onBotDelta(-1));
    this.botsPlus.addEventListener('click', () => handlers.onBotDelta(1));
    this.endlessToggle.addEventListener('click', () => handlers.onToggleEndless());
    this.friendlyFireToggle.addEventListener('click', () => handlers.onToggleFriendlyFire());

    const leave = handlers.onLeaveRoom;
    if (leave) this.leaveRoomButton.addEventListener('click', () => leave());
    else this.leaveRoomButton.classList.add('hidden');
  }

  /** Bot-Zahl, Endlosmodus und Freundschutz anzeigen. */
  public setDebugState(info: DebugState): void {
    const signature = `${info.bots}|${info.endless ? 1 : 0}|${info.friendlyFire ? 1 : 0}|${info.teamMode ? 1 : 0}`;
    if (signature === this.lastDebugSignature) return;
    this.lastDebugSignature = signature;

    this.botCountValue.textContent = String(info.bots);

    this.endlessToggle.classList.toggle('on', info.endless);
    this.endlessToggle.setAttribute('aria-pressed', String(info.endless));
    this.endlessState.textContent = info.endless ? 'an' : 'aus';

    // Ohne Teams gibt es keinen Freundschutz - der Schalter ist dann stumm.
    this.friendlyFireToggle.disabled = !info.teamMode;
    this.friendlyFireToggle.classList.toggle('on', info.friendlyFire && info.teamMode);
    this.friendlyFireToggle.setAttribute(
      'aria-pressed',
      String(info.friendlyFire && info.teamMode)
    );
    this.friendlyFireState.textContent = info.teamMode ? (info.friendlyFire ? 'an' : 'aus') : 'FFA';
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

/**
   * Waffen-Slots 1-5 unter der aktuellen Waffe.
   *
   * Jeder Slot zeigt seine Waffe (auch doppelt - zwei Schrotflinten sind zwei
   * Slots); leere Slots stehen als "-". Nur der aktive Slot zeigt Munition,
   * denn der Server haelt Munition fuer die Waffe in der Hand.
   */
  public setWeaponSlots(info: WeaponSlotInfo): void {
    const signature = `${info.slots.join(',')}|${info.activeSlot}|${info.ammo}|${info.reserveAmmo}|${info.magazineSize}`;
    if (signature === this.lastSlotsSignature) return;
    this.lastSlotsSignature = signature;

    // Waehrend der Bau-Vorschau stehen unten rechts die Bau-Slots - Inhalt
    // trotzdem aktualisieren, damit nach dem Loslassen alles sofort stimmt.
    if (this.slotsMode === 'build') return;

    this.weaponSlots.replaceChildren(
      ...info.slots.map((id, index) => {
        const active = index === info.activeSlot;
        const stats = id ? getWeaponStats(id) : null;
        const slot = document.createElement('div');
        slot.className = 'weapon-slot';
        slot.setAttribute('role', 'listitem');
        slot.title = stats ? `${stats.name} (Taste ${index + 1})` : `Leer (Taste ${index + 1})`;
        if (active) slot.classList.add('active');
        if (!id) slot.classList.add('locked');

        const key = document.createElement('span');
        key.className = 'slot-key';
        key.textContent = String(index + 1);

        const name = document.createElement('span');
        name.className = 'slot-name';
        name.textContent = id ? WEAPON_SHORT_NAMES[id] : '-';

        slot.append(key, name);

        if (active && stats) {
          const ammo = document.createElement('span');
          ammo.className = 'slot-ammo';
          ammo.textContent = stats.infiniteAmmo ? '\u221e' : `${info.ammo}/${info.magazineSize}`;
          slot.append(ammo);

          if (!stats.infiniteAmmo && info.reserveAmmo > 0) {
            const reserve = document.createElement('span');
            reserve.className = 'slot-reserve';
            reserve.textContent = `+${info.reserveAmmo}`;
            slot.append(reserve);
          }
        }

        return slot;
      })
    );
  }

  /**
   * Kontextsensitive Leiste unten rechts.
   *
   * `null` = Waffen-Slots. Mit einem Bauteil = die drei **Bau-Slots** mit
   * isometrischem Icon; der aktive bekommt den gruenen Rahmen.
   */
  public setBuildSlots(active: BuildPieceType | null): void {
    const mode = active === null ? 'weapons' : 'build';

    if (mode !== this.slotsMode) {
      this.slotsMode = mode;
      this.weaponSlots.classList.toggle('hidden', mode === 'build');
      this.buildSlots.classList.toggle('hidden', mode !== 'build');
    }

    if (active === null || active === this.lastBuildSlot) return;
    this.lastBuildSlot = active;

    for (const slot of [...this.buildSlots.children]) {
      slot.classList.toggle('active', slot.getAttribute('data-piece') === active);
    }
  }

  /** Die drei Bau-Slots einmal aufbauen (Icon + Name + Taste). */
  private renderBuildSlots(): void {
    this.buildSlots.replaceChildren(
      ...BUILD_ORDER.map((type, index) => {
        const config = getPieceConfig(type);
        const slot = document.createElement('div');
        slot.className = 'build-slot';
        slot.setAttribute('role', 'listitem');
        slot.setAttribute('data-piece', type);
        slot.title = `${config.name} (Taste ${index + 1})`;

        const key = document.createElement('span');
        key.className = 'slot-key';
        key.textContent = String(index + 1);

        const icon = document.createElement('span');
        icon.innerHTML = Hud.buildPieceIcon(type);

        const name = document.createElement('span');
        name.className = 'slot-name';
        name.textContent = config.name;

        slot.append(key, icon, name);
        return slot;
      })
    );
  }

  /**
   * Isometrisches Miniatur-Icon eines Bauteils (SVG, drei Flächen).
   *
   * Reines Markup ohne Three.js: Wand als hohe Platte, Boden als flache
   * Scheibe, Rampe als Keil - jeweils mit heller Deckflaeche und zwei
   * dunkleren Seiten, damit es plastisch aussieht.
   */
  private static buildPieceIcon(type: BuildPieceType): string {
    if (type === 'wall') {
      return (
        '<svg viewBox="0 0 32 32" aria-hidden="true">' +
        '<polygon points="8,11 20,6 20,26 8,31" fill="#94a3b8"/>' +
        '<polygon points="8,11 20,6 26,9 14,14" fill="#e2e8f0"/>' +
        '<polygon points="20,6 26,9 26,29 20,26" fill="#64748b"/>' +
        '</svg>'
      );
    }

    if (type === 'floor') {
      return (
        '<svg viewBox="0 0 32 32" aria-hidden="true">' +
        '<polygon points="16,7 29,14 16,21 3,14" fill="#e2e8f0"/>' +
        '<polygon points="3,14 16,21 16,25 3,18" fill="#64748b"/>' +
        '<polygon points="16,21 29,14 29,18 16,25" fill="#94a3b8"/>' +
        '</svg>'
      );
    }

    return (
      '<svg viewBox="0 0 32 32" aria-hidden="true">' +
      '<polygon points="4,27 28,27 28,19" fill="#64748b"/>' +
      '<polygon points="4,27 28,19 22,8 2,18" fill="#e2e8f0"/>' +
      '<polygon points="2,18 22,8 22,11 2,21" fill="#94a3b8"/>' +
      '</svg>'
    );
  }

  /**
   * Rucksack-Panel: gewaehlter Rucksack, Passiv-Bonus und [F]-Countdown.
   *
   * Der Balken zeigt den Fortschritt **zur Bereitschaft** - leer direkt nach
   * dem Einsatz, voll wenn [F] wieder wirkt. So ist die Anzeige ein Ladebalken
   * und kein schrumpfender Rest.
   */
  public setBackpack(info: {
    name: string;
    color: string;
    passive: string;
    hasAbility: boolean;
    cooldownRemainingMs: number;
    cooldownMs: number;
    teamGliderBuff: boolean;
  }): void {
    const remaining = Math.max(0, Math.round(info.cooldownRemainingMs / 100) / 10);
    const ready = remaining <= 0;
    const signature = `${info.name}|${info.passive}|${info.hasAbility}|${ready ? 0 : Math.ceil(remaining)}|${info.teamGliderBuff}`;
    if (signature === this.lastBackpackSignature) return;
    this.lastBackpackSignature = signature;

    this.backpackPanel.style.setProperty('--pack-color', info.color);
    this.backpackName.textContent = info.name;
    this.backpackName.style.color = info.color;
    this.backpackPassive.textContent = info.teamGliderBuff
      ? `${info.passive} · Team-Gleiter aktiv`
      : info.passive;

    this.backpackPanel.classList.toggle('ready', ready && info.hasAbility);
    this.backpackPanel.classList.toggle('cooldown', !ready);
    this.backpackPanel.classList.toggle('passive', !info.hasAbility);

    this.backpackKey.textContent = 'F';
    if (!info.hasAbility) {
      this.backpackCooldownLabel.textContent = 'passiv';
      this.backpackFill.style.width = '100%';
      return;
    }

    if (ready) {
      this.backpackCooldownLabel.textContent = 'bereit';
      this.backpackFill.style.width = '100%';
      return;
    }

    const total = Math.max(1, info.cooldownMs);
    const progress = 1 - Math.max(0, info.cooldownRemainingMs) / total;
    this.backpackCooldownLabel.textContent = `${remaining.toFixed(1)} s`;
    this.backpackFill.style.width = `${Math.round(Math.min(1, Math.max(0, progress)) * 100)}%`;
  }

  /**
   * [Q]-Widget: Icon, Name und Live-Countdown des Spezialangriffs.
   *
   * Rueckgabe `true` genau in dem Frame, in dem der Angriff wieder bereit
   * wird - der Aufrufer spielt dann den Klick-Sound. Das Aufleuchten selbst
   * macht die CSS-Klasse `ready` (Puls-Animation).
   */
  public setSkill(info: {
    name: string;
    icon: string;
    description: string;
    cooldownRemainingMs: number;
    cooldownMs: number;
  }): boolean {
    const remaining = Math.max(0, info.cooldownRemainingMs);
    const ready = remaining <= 50;
    const becameReady = ready && !this.lastSkillReady;
    this.lastSkillReady = ready;

    const signature = `${info.name}|${info.icon}|${info.description}`;
    if (signature !== this.lastSkillSignature) {
      this.lastSkillSignature = signature;
      this.skillIcon.textContent = info.icon;
      this.skillName.textContent = info.name;
      this.skillDesc.textContent = info.description;
      this.skillPanel.title = `${info.name} (Q) - ${info.description}`;
    }

    const total = Math.max(1, info.cooldownMs);
    const progress = ready ? 1 : 1 - remaining / total;
    this.skillFill.style.width = `${Math.round(Math.min(1, Math.max(0, progress)) * 100)}%`;
    this.skillCooldownLabel.textContent = ready
      ? 'bereit'
      : `${(remaining / 1000).toFixed(1)} s`;
    this.skillPanel.classList.toggle('ready', ready);
    this.skillPanel.classList.toggle('cooldown', !ready);

    return becameReady;
  }

  /**
   * Teammodus-Punktestand oben in der Mitte: "BLAU 12 : 9 ROT".
   *
   * Im Modus "Jeder gegen jeden" ist die Leiste ausgeblendet - dort zaehlen
   * nur die Einzelpunkte in der Rangliste.
   */
  public setTeamScore(mode: GameModeId, blue: number, red: number): void {
    const visible = mode === 'team';
    this.teamScore.classList.toggle('hidden', !visible);
    if (!visible) return;

    const signature = `${blue}:${red}`;
    if (signature === this.lastTeamScore) return;
    this.lastTeamScore = signature;

    const blueValue = Math.max(0, Math.round(blue));
    const redValue = Math.max(0, Math.round(red));
    this.teamScoreValue.textContent = `${blueValue} : ${redValue}`;
    this.teamScoreGoal.textContent = `bis ${TEAM_KILLS_TO_WIN}`;

    // Fuehrendes Team hervorheben, Gleichstand bleibt neutral
    this.teamScoreBlue.classList.toggle('leading', blueValue > redValue);
    this.teamScoreRed.classList.toggle('leading', redValue > blueValue);
  }

  /** Eintrag im Abschuss-Feed (neueste oben, maximal drei). */
  public pushKill(killer: string, victim: string, involvesBot = false): void {
    this.kills.unshift({ killer, victim, bot: involvesBot });
    if (this.kills.length > 3) this.kills.pop();

    this.killsList.replaceChildren(
      ...this.kills.map((entry) => {
        const item = document.createElement('li');
        if (entry.bot) item.classList.add('bot');

        const killer = document.createElement('span');
        killer.className = 'killer';
        killer.textContent = entry.killer;

        const arrow = document.createElement('span');
        arrow.className = 'arrow';
        arrow.textContent = '✖';

        const victim = document.createElement('span');
        victim.className = 'victim';
        victim.textContent = entry.victim;

        item.append(killer, arrow, victim);
        return item;
      })
    );
  }

  /** Schwierigkeit der KI anzeigen. */
  public setDifficulty(name: string): void {
    if (name === this.lastDifficulty) return;
    this.lastDifficulty = name;
    this.difficultyLine.textContent = `KI: ${name}`;
  }

  /**
   * Kompakte Bau-Zeile unten: `[Rechtsklick] Bauen: Wand · [Rechtsklick +
   * Mausrad] Teil wechseln`.
   *
   * `active` leuchtet die Zeile auf, solange gebaut wird. Geschrieben wird nur,
   * wenn sich Teil oder Zustand wirklich geaendert haben - die Methode laeuft
   * pro Frame.
   */
  public setBuildHint(pieceName: string, active = false): void {
    const signature = `${pieceName}|${active ? 1 : 0}`;
    if (signature === this.lastBuildHint) return;
    this.lastBuildHint = signature;

    if (this.buildHintPiece.textContent !== pieceName) {
      this.buildHintPiece.textContent = pieceName;
    }
    this.buildHint.classList.toggle('active', active);
  }

  /** Zielfernrohr-Overlay (Scharfschuetze, Shift). */
  public setScope(active: boolean): void {
    if (active === this.scopeActive) return;
    this.scopeActive = active;
    this.scopeOverlay.classList.toggle('hidden', !active);
  }

  /** Minigun-Hitze unter dem Fadenkreuz (0..1, Ueberhitzung hebt hervor). */
  public setHeat(heat: number, overheated: boolean): void {
    const value = Math.max(0, Math.min(1, heat));
    const visible = overheated || value > 0.01;

    this.heatBar.classList.toggle('hidden', !visible);
    this.heatBar.classList.toggle('overheated', overheated);
    this.heatFill.style.width = `${Math.round((overheated ? 1 : value) * 100)}%`;
  }

  /**
   * Aktionsleiste unten: zeigt je nach Modus die belegten Tasten.
   * Baut das DOM nur neu, wenn sich wirklich etwas geaendert hat.
   */
  public setActions(hints: ActionHint[]): void {
    const signature = hints
      .map((hint) => `${hint.keys.join('+')}|${hint.label}|${hint.active ? 1 : 0}`)
      .join(';');
    if (signature === this.lastActionSignature) return;
    this.lastActionSignature = signature;

    this.actionBar.replaceChildren(
      ...hints.map((hint) => {
        const item = document.createElement('span');
        item.className = 'action';
        if (hint.active) item.classList.add('active');

        for (const key of hint.keys) {
          const chip = document.createElement('kbd');
          chip.textContent = key;
          item.append(chip);
        }

        const label = document.createElement('span');
        label.textContent = hint.label;
        item.append(label);

        return item;
      })
    );
  }

  /** Waffenname, Munition und Nachladefortschritt anzeigen. */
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
    const signature = `${info.name}|${info.ammo}|${info.reserveAmmo}|${info.magazineSize}|${info.infiniteAmmo ? 1 : 0}|${info.isReloading}`;

    if (signature !== this.lastWeaponSignature) {
      this.lastWeaponSignature = signature;
      this.weaponName.textContent = info.name;
      this.ammoCurrent.textContent = info.infiniteAmmo ? '∞' : String(info.ammo);
      this.ammoMax.textContent = info.infiniteAmmo ? '' : ` / ${info.magazineSize}`;
      this.ammoReserve.textContent =
        info.infiniteAmmo || info.reserveAmmo <= 0 ? '' : `+${info.reserveAmmo}`;
      this.weaponPanel.classList.toggle('reloading', info.isReloading);
      const empty = !info.infiniteAmmo && info.ammo === 0 && info.reserveAmmo === 0;
      this.weaponPanel.classList.toggle('empty', empty && !info.isReloading);

      // Nach dem Wechsel auf eine geladene Waffe verschwindet die Warnung.
      if (info.infiniteAmmo || info.ammo > 0 || info.reserveAmmo > 0) {
        this.clearNoAmmo();
      }
    }

    if (info.isReloading && info.reloadEndsAt > 0 && info.reloadDurationMs > 0) {
      const remaining = Math.max(0, info.reloadEndsAt - Date.now());
      const progress = 1 - remaining / info.reloadDurationMs;
      this.reloadFill.style.width = `${Math.round(Math.min(1, Math.max(0, progress)) * 100)}%`;
    } else {
      this.reloadFill.style.width = '0%';
    }
  }

  /** Rote Warnung "KEINE MUNITION!" einblenden. */
  public showNoAmmo(): void {
    this.weaponPanel.classList.add('no-ammo');
    this.ammoWarning.classList.remove('hidden');

    window.clearTimeout(this.noAmmoTimer);
    this.noAmmoTimer = window.setTimeout(() => this.clearNoAmmo(), 1300);
  }

  private clearNoAmmo(): void {
    window.clearTimeout(this.noAmmoTimer);
    this.noAmmoTimer = 0;
    this.weaponPanel.classList.remove('no-ammo');
    this.ammoWarning.classList.add('hidden');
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
    this.statusElement.textContent = text;
  }

  /**
   * Kleine FPS-Anzeige oben links (Erfolgskontrolle der Optimierung).
   *
   * Neben den Bildern pro Sekunde stehen die Draw-Calls des letzten Frames -
   * daran sieht man direkt, ob das Verschmelzen der Bauwerke wirkt.
   */
  public setFps(fps: number, drawCalls = 0): void {
    const value = Math.max(0, Math.round(fps));
    const text = `${value} FPS · ${drawCalls} DC`;
    if (text === this.lastFpsText) return;
    this.lastFpsText = text;

    this.fpsElement.textContent = text;
    // Unter 40 fps wird die Anzeige rot - dann lohnt ein Blick auf die Regler
    this.fpsElement.classList.toggle('low', value < 40);
  }

  public setConnected(connected: boolean): void {
    this.connectionDot.classList.toggle('online', connected);
    this.connectionDot.classList.toggle('offline', !connected);
  }

  public setScoreboard(players: Player[], ownId: string): void {
    const rows = players
      .map(
        (player) =>
          `${player.id}:${player.name}:${player.score}:${player.alive}:${normalizeTeamId(player.team)}`
      )
      .join('|') + `#${ownId}`;

    if (rows === this.lastScoreSignature) return;
    this.lastScoreSignature = rows;

    const sorted = [...players].sort((a, b) => b.score - a.score).slice(0, 5);
    this.scoreList.replaceChildren(
      ...sorted.map((player) => {
        const item = document.createElement('li');
        if (player.id === ownId) item.classList.add('me');

        const team = normalizeTeamId(player.team);
        if (team !== 'none') item.classList.add('team-tag', `team-${team}`);

        const swatch = document.createElement('span');
        swatch.className = 'swatch';
        // Im Teammodus zeigt der Punkt die Teamfarbe, sonst die Spielerfarbe
        swatch.style.background =
          team === 'none' ? `#${player.color.toString(16).padStart(6, '0')}` : teamCss(team);

        const name = document.createElement('span');
        name.className = 'name';
        if (player.isBot) name.classList.add('bot');
        name.textContent = player.alive ? player.name : `${player.name} ✝`;

        const points = document.createElement('span');
        points.className = 'points';
        points.textContent = String(player.score);

        item.append(swatch, name, points);
        return item;
      })
    );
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

  private static require(id: string): HTMLElement {
    const element = document.getElementById(id);
    if (!element) throw new Error(`HUD-Element #${id} fehlt im HTML`);
    return element;
  }
}
