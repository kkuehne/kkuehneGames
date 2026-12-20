import { PLAYER } from '@arena/shared/config/GameConfig';
import type { Player } from '@arena/shared/schema/GameState';
import {
  TEAM_KILLS_TO_WIN,
  normalizeTeamId,
  teamCss,
  type GameModeId,
} from '@arena/shared/teams/TeamConfig';

import { HealthBar3D } from '../entities/HealthBar3D.ts';

/** Ein Eintrag der kontextabhaengigen Aktionsleiste. */
export interface ActionHint {
  /** Tasten, die als Kbd-Chips dargestellt werden */
  keys: string[];
  label: string;
  /** true = gerade gewaehlt/aktiv (Bauteil, Zielfernrohr, Vorwaermen) */
  active?: boolean;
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
  private readonly reloadFill: HTMLElement;
  private readonly buildPanel: HTMLElement;
  private readonly buildPiece: HTMLElement;
  private readonly buildRotation: HTMLElement;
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
  private scopeActive = false;
  private lastActionSignature = '';
  private lastBackpackSignature = '';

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
    this.reloadFill = Hud.require('reloadFill');
    this.buildPanel = Hud.require('buildPanel');
    this.buildPiece = Hud.require('buildPiece');
    this.buildRotation = Hud.require('buildRotation');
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

  /** Eintrag im Abschuss-Feed (neueste oben, maximal fuenf). */
  public pushKill(killer: string, victim: string, involvesBot = false): void {
    this.kills.unshift({ killer, victim, bot: involvesBot });
    if (this.kills.length > 5) this.kills.pop();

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

  /** Bau-Modus-Anzeige ein- und ausblenden. */
  public setBuildMode(active: boolean, pieceName: string, rotationY: number): void {
    this.buildPanel.classList.toggle('hidden', !active);
    if (!active) return;

    this.buildPiece.textContent = pieceName;
    this.buildRotation.textContent = `Drehung ${rotationY}°`;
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
    magazineSize: number;
    isReloading: boolean;
    reloadEndsAt: number;
    reloadDurationMs: number;
  }): void {
    const signature = `${info.name}|${info.ammo}|${info.magazineSize}|${info.isReloading}`;

    if (signature !== this.lastWeaponSignature) {
      this.lastWeaponSignature = signature;
      this.weaponName.textContent = info.name;
      this.ammoCurrent.textContent = String(info.ammo);
      this.ammoMax.textContent = ` / ${info.magazineSize}`;
      this.weaponPanel.classList.toggle('reloading', info.isReloading);
      this.weaponPanel.classList.toggle('empty', info.ammo === 0 && !info.isReloading);
    }

    if (info.isReloading && info.reloadEndsAt > 0 && info.reloadDurationMs > 0) {
      const remaining = Math.max(0, info.reloadEndsAt - Date.now());
      const progress = 1 - remaining / info.reloadDurationMs;
      this.reloadFill.style.width = `${Math.round(Math.min(1, Math.max(0, progress)) * 100)}%`;
    } else {
      this.reloadFill.style.width = '0%';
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
    this.shieldValue.textContent = `${value} Schild`;
  }

  /** Hinweis "[E] Loot-Kiste öffnen" ein-/ausblenden. */
  public setInteractHint(text: string | null): void {
    const visible = text !== null;
    if (!visible && !this.interactVisible) return;
    this.interactVisible = visible;

    this.interactHint.classList.toggle('hidden', !visible);
    if (text) {
      const label = this.interactHint.querySelector('span');
      if (label) label.textContent = text;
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

    const sorted = [...players].sort((a, b) => b.score - a.score);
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
