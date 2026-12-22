import type { GameState, Player } from '@arena/shared/schema/GameState';
import { skillForPlayer } from '@arena/shared/customization/SkinConfig';
import { backpackDefinition, hasActiveAbility } from '@arena/shared/customization/BackpackConfig';
import { teamHasGliderCarrier } from '@arena/shared/customization/FallDamage';
import { normalizeTeamId } from '@arena/shared/teams/TeamConfig';
import { getBotDifficulty } from '@arena/shared/ai/BotDifficulty';

import type { CompassMarker } from '../ui/CompassHUD.ts';
import type { ActionHint } from '../ui/Hud.ts';
import type { MinimapPlayer } from '../map/Minimap.ts';

import type { GameApp } from './GameApp.ts';

/**
 * GameUiBridge - alles, was der Frame ins HUD schreibt.
 *
 * Punkte-Liste, Schwierigkeit, Team-Punkte, Debug-Zustand, Rucksack- und [Q]-Zeile,
 * Minimap, Kompass, Aktionsleiste, Interaktions-Hinweis und die Klick-Overlays.
 * Aus GameApp.update ausgelagert: gleiche Logik, gleiche Taktung (12,5 Hz ueber
 * `hudDue`). Das Waffen-HUD bleibt in GameApp, weil dort im selben Durchlauf das
 * Ego-Waffenmodell, die Nachlade-Animation und der Ton mitlaufen.
 */
export class GameUiBridge {
  constructor(private readonly app: GameApp) {}

  /**
   * HUD-Teil des Frames, der nur mit 12,5 Hz laeuft.
   *
   * Punkte-Liste, Schwierigkeit, Team-Punkte, Debug-Zustand, Sicherheitsnetz
   * fuers Siegerpodest und die Zeilen fuer Rucksack und Spezialangriff.
   */
  public updateMatchHud(state: GameState, ownId: string, players: Player[], hudDue: boolean): void {
    if (!hudDue) return;

    this.app.hud.setScoreboard(players, ownId);
    this.app.hud.setDifficulty(getBotDifficulty(this.app.matchControls.currentDifficulty()).name);
    this.app.hud.setTeamScore(
      state.gameMode === 'team' ? 'team' : 'ffa',
      state.blueScore ?? 0,
      state.redScore ?? 0
    );
    this.app.hud.setDebugState({
      bots: state.bots ?? 0,
      endless: Boolean(state.endless),
      friendlyFire: Boolean(state.friendlyFire),
      teamMode: state.gameMode === 'team',
    });

    // Sicherheitsnetz: laeuft die Phase wieder, darf das Podest nicht stehen bleiben
    if (state.matchPhase !== 'ended' && this.app.matchOverlay.visible) this.app.matchOverlay.hide();

    const me = state.players.get(ownId);
    if (!me) return;

    this.updateBackpackHud(me);
    this.updateSkillHud(me);
    // Eigenes Status-Badge: "Im hohen Gras getarnt"
    this.app.hud.setStealth(me.concealed === true);
    // Ausdauer-Balken direkt unter den Lebenspunkten
    this.app.hud.setEndurance(me.endurance ?? 100);
  }

  /** Minimap, Kompass und Aktionsleiste - ebenfalls im HUD-Takt. */
  public updateWorldHud(state: GameState, hudDue: boolean): void {
    if (!hudDue) return;
    this.updateMinimap(state);
    this.updateCompass(state);
  }

  /** Minimap: eigene Position, Blickrichtung, Mitspieler, Truhen, Rundentimer. */
  public updateMinimap(state: GameState): void {
    if (!this.app.worldSetup.map) return;

    const ownId = this.app.network?.sessionId ?? '';
    const players: MinimapPlayer[] = [];

    state.players.forEach((player) => {
      players.push({
        x: player.x,
        z: player.z,
        color: player.color,
        isBot: player.isBot,
        alive: player.alive,
        isSelf: player.id === ownId,
        team: normalizeTeamId(player.team),
      });
    });

    const chests = [...(state.chests?.values() ?? [])].map((chest) => ({
      x: chest.x,
      z: chest.z,
      opened: chest.isOpened,
    }));

    this.app.minimap.update({
      x: this.app.body.position.x,
      z: this.app.body.position.z,
      yaw: this.app.input?.yaw ?? 0,
      players,
      chests,
      round: state.round ?? 1,
      roundEndsAt: state.roundEndsAt ?? 0,
    });
  }

  /**
   * Kompass: Himmelsrichtungen, Mitspieler und die naechsten Festungen.
   *
   * Die Festungen kommen aus den Landmarken der Welt, die Pads aus dem
   * Weltgenerator - der Kompass kennt damit keine eigenen Koordinaten.
   */
  public updateCompass(state: GameState): void {
    const ownId = this.app.network?.sessionId ?? '';
    const markers: CompassMarker[] = [];

    state.players.forEach((player) => {
      if (player.id === ownId || !player.alive) return;
      markers.push({
        x: player.x,
        z: player.z,
        color: player.color,
        kind: player.isBot ? 'bot' : 'player',
        label: player.name,
      });
    });

    for (const landmark of this.app.worldSetup.map?.landmarks ?? []) {
      if (landmark.kind !== 'fortress') continue;
      markers.push({
        x: landmark.x,
        z: landmark.z,
        color: 0xffc94d,
        kind: 'fortress',
        label: landmark.label,
      });
    }

    // Felsbogen-Wahrzeichen: eigener Ring-Marker mit Label
    const arch = this.app.worldSetup.openWorld?.landmark;
    if (arch) {
      markers.push({
        x: arch.x,
        z: arch.z,
        color: 0xffd27a,
        kind: 'landmark',
        label: arch.label,
      });
    }

    for (const pad of this.app.worldSetup.openWorld?.jumpPads ?? []) {
      markers.push({ x: pad.x, z: pad.z, color: 0x22d3ee, kind: 'pad' });
    }

    this.app.compass.update({
      x: this.app.body.position.x,
      z: this.app.body.position.z,
      yaw: this.app.input?.yaw ?? 0,
      markers,
    });
  }

  public updateOverlayState(): void {
    const input = this.app.input;
    if (!input) return;

    const locked = input.pointerLocked;
    if (locked === this.app.wasLocked) return;
    this.app.wasLocked = locked;

    if (locked) {
      this.app.hud.hideOverlay();
      return;
    }

    const me = this.app.network?.state?.players.get(this.app.network.sessionId);
    if (me && !me.alive) return; // Todesanzeige hat Vorrang

    this.app.hud.showOverlay('Weiterklicken zum Spielen', 'Maus wird gefangen Â· ESC gibt sie wieder frei');
  }

  /**
   * Hinweis ueber dem Fadenkreuz.
   *
   * Truhen haben Vorrang; liegt daneben eine Waffe und alle Slots sind voll,
   * steht dort der Ablege-Hinweis aus der Aufgabe.
   */
  public updateInteractHint(): void {
    if (this.app.lootSync.nearestChestId) {
      this.app.hud.setInteractHint('Loot-Kiste öffnen', 'E');
      return;
    }

    if (this.app.lootSync.nearestWeaponLootId) {
      this.app.hud.setInteractHint('Waffe ablegen, um aufzunehmen', 'G');
      return;
    }

    this.app.hud.setInteractHint(null);
  }

  /**
   * Aktionsleiste unten: zeigt die Tasten, die im aktuellen Zustand gelten.
   * Waffenmodus und Baumodus haben bewusst unterschiedliche Belegungen.
   */
  public updateActionBar(): void {
    const network = this.app.network;
    const me = network?.state?.players.get(network.sessionId ?? '');
    if (!me) return;

    const stats = this.app.currentWeaponStats();
    const hints: ActionHint[] = [
      { keys: ['Shift'], label: 'Sprint', active: Boolean(this.app.input?.sprinting) },
      { keys: ['C'], label: this.app.isProne ? 'Aufstehen' : 'Hinlegen', active: this.app.isProne },
      { keys: ['Leertaste'], label: 'Springen' },
      { keys: ['R'], label: 'Nachladen' },
      { keys: ['V'], label: 'Perspektive' },
      // Reines Maus-Bauen: rechts = Vorschau + Einzelbau, Mitte = Turbo
      { keys: ['Rechtsklick'], label: 'Bauen (loslassen)', active: this.app.buildHeld },
      { keys: ['Mausrad'], label: 'Turbo-Bau', active: Boolean(this.app.input?.turboHeld) },
    ];

    // Ablegen gibt es nur fuer Schusswaffen - die Spitzhacke bleibt im Gepaeck
    if (!stats.melee) hints.push({ keys: ['G'], label: 'Waffe ablegen' });

    if (stats.zoomFov > 0) {
      hints.push({ keys: ['F'], label: 'Zielfernrohr', active: this.app.weaponViewSync.scoped });
    }

    if (stats.spinUpMs > 0) {
      hints.push({ keys: ['F'], label: 'Vorwärmen', active: this.app.localCombat.spinHeld });
    }

    // Rucksack-Faehigkeit: F wirkt zusaetzlich zum Zielfernrohr/Vorwaermen
    const backpack = this.app.ownBackpack();
    if (hasActiveAbility(backpack.id)) {
      const ready = Date.now() >= (me.abilityCooldownEndsAt ?? 0);
      hints.push({ keys: ['F'], label: backpack.ability.label, active: ready });
    } else if (backpack.hasGlider) {
      hints.push({ keys: ['Leertaste'], label: 'Gleitschirm im Fall', active: this.app.body.gliding });
    }

    // Spezialangriff des Charakters: Q
    const skill = skillForPlayer(me);
    const skillReady = Date.now() >= (me.characterSkillCooldownUntil ?? 0);
    hints.push({ keys: ['Q'], label: skill.label, active: skillReady });

    this.app.hud.setActions(hints);
  }

  /** HUD-Zeile: Rucksack, Passiv-Bonus und [F]-Countdown. */
  public updateBackpackHud(me: Player): void {
    const definition = backpackDefinition(me.backpackId);
    const teamGlider =
      this.app.network?.state?.gameMode === 'team' &&
      teamHasGliderCarrier(
        this.app.network.state.players.values(),
        normalizeTeamId(me.team),
        me.id
      );
    this.app.hud.setBackpack({
      name: definition.name,
      color: definition.css,
      passive: teamGlider
        ? `${definition.passive} · Team: 11 m sicher`
        : definition.passive,
      hasAbility: hasActiveAbility(definition.id),
      cooldownRemainingMs: Math.max(0, (me.abilityCooldownEndsAt ?? 0) - Date.now()),
      cooldownMs: me.abilityCooldownMs || definition.ability.cooldownMs || 1,
      teamGliderBuff: teamGlider,
    });

    this.app.hud.setBuffs({
      buildBuff: (me.buildBuffEndsAt ?? 0) > Date.now(),
      gliding: Boolean(me.isGliding),
      teamGlider,
      medic: definition.id === 'medic_pack' && me.alive && me.hp < 50,
    });
  }

  /**
   * HUD-Zeile: [Q] Spezialangriff mit Icon, Name und Live-Countdown.
   *
   * Der Klick-Sound kommt genau einmal - naemlich im Frame des Wechsels von
   * Cooldown auf bereit (`setSkill` meldet das).
   */
  public updateSkillHud(me: Player): void {
    const skill = skillForPlayer(me);
    const remaining = Math.max(0, (me.characterSkillCooldownUntil ?? 0) - Date.now());

    const becameReady = this.app.hud.setSkill({
      name: skill.label,
      icon: skill.icon,
      description: skill.description,
      cooldownRemainingMs: remaining,
      cooldownMs: me.characterSkillCooldownMs || skill.cooldownMs,
    });

    if (becameReady) {
      this.app.audio.skillReady();
      this.app.hud.setStatus(`${skill.label} bereit - Q`);
    }
  }
}
