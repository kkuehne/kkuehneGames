import { Client, type Room } from 'colyseus.js';

import { NETWORK } from '@arena/shared/config/GameConfig';
import type { BotDifficultyId } from '@arena/shared/ai/BotDifficulty';
import type { BuildPieceType } from '@arena/shared/building/BuildingConfig';
import type { BuildAim } from '@arena/shared/building/BuildSnapping';
import type { GameState } from '@arena/shared/schema/GameState';
import type { WeaponId } from '@arena/shared/weapons/WeaponTypes';
import type { GameModeId, TeamChoice, TeamId } from '@arena/shared/teams/TeamConfig';

export interface HitMessage {
  id: string;
  hp: number;
  /** Schildpunkte nach dem Treffer (fehlt bei alten Servern) */
  shield?: number;
  byId: string;
  byName: string;
}

export interface EliminatedMessage {
  id: string;
  name: string;
  byId: string;
  byName: string;
  respawnIn: number;
}

export interface RespawnedMessage {
  id: string;
  name: string;
  x: number;
  z: number;
  /** Standhoehe des Spawnpunkts (Plateau-Deck, sonst Gelaende) */
  y?: number;
  hp: number;
}

export interface WeaponFiredMessage {
  id: string;
  weaponId: WeaponId;
  ammo: number;
  isReloading: boolean;
}

/** Druckwelle einer Rakete - fuer Kamerawackeln und Feuerball. */
export interface ExplosionMessage {
  x: number;
  y: number;
  z: number;
  radius: number;
  weaponId: WeaponId;
  byId: string;
  /** 'rocket' | 'barrel' - Faesser haben ihre eigene Optik */
  kind?: 'rocket' | 'barrel';
  barrelId?: string | null;
}

/** Aufprall eines Projektils an Wand, Kiste oder Boden. */
export interface ProjectileImpactMessage {
  x: number;
  y: number;
  z: number;
  /** Flaechennormale am Trefferpunkt (fuer Decals) */
  nx: number;
  ny: number;
  nz: number;
  kind: string;
  weaponId: WeaponId;
  /** Wer geschossen hat (fuer den Strahl vom Lauf zum Einschlag) */
  byId: string;
}

/** Ein Podestplatz aus dem `match-ended`-Ereignis. */
export interface MatchStandingMessage {
  rank: number;
  id: string;
  name: string;
  isBot: boolean;
  team: TeamId;
  kills: number;
  deaths: number;
}

/** Ende einer Runde: Sieger, Top 3 und Countdown bis zum Arena-Reset. */
export interface MatchEndedMessage {
  mode: GameModeId;
  winner: { kind: 'player' | 'team'; id: string; name: string; team: TeamId; kills: number };
  winnerTitle?: string;
  standings: MatchStandingMessage[];
  target: number;
  endedAt: number;
  restartAt: number;
  durationMs: number;
}

/**
 * NetworkManager - die einzige Stelle, die mit Colyseus spricht.
 *
 * Kapselt Verbindung, Nachrichten und Zustandsabruf. Der Rest des Clients kennt
 * nur diese Klasse, nicht den Colyseus-Client.
 */
export class NetworkManager {
  private readonly client: Client;
  private room: Room<GameState> | null = null;

  constructor(serverUrl: string) {
    this.client = new Client(serverUrl);
  }

  public async connect(
    playerName?: string,
    difficulty?: BotDifficultyId,
    bots?: number,
    /** Nur fuer Tests: alle Waffen von Anfang an frei */
    unlockAll?: boolean,
    /** Fester Karten-Seed (Tests, Wiederholung einer Karte) */
    seed?: number,
    /** Ohne Zeitlimit spielen (kein Rundentimer) */
    endless?: boolean,
    /** Aussehen der Figur (Skin, Akzentfarbe, Rucksack) */
    look?: { skinId: string; accentColor: string; backpackId: string },
    /** Spielmodus und Team-Wahl ('ffa' | 'team', 'auto' | 'blue' | 'red') */
    mode?: { gameMode: GameModeId; team: TeamChoice }
  ): Promise<Room<GameState>> {
    const room = await this.client.joinOrCreate<GameState>(NETWORK.roomName, {
      name: playerName,
      difficulty,
      bots,
      unlockAll,
      seed,
      endless,
      skinId: look?.skinId,
      accentColor: look?.accentColor,
      backpackId: look?.backpackId,
      gameMode: mode?.gameMode,
      team: mode?.team,
    });
    this.room = room;
    return room;
  }

  public get state(): GameState | undefined {
    return this.room?.state;
  }

  public get sessionId(): string {
    return this.room?.sessionId ?? '';
  }

  /** ID des aktuellen Raums (z. B. fuer Pruefskripte, die beitreten wollen). */
  public get roomId(): string {
    return this.room?.roomId ?? '';
  }

  public get connected(): boolean {
    return this.room !== null;
  }

  /**
   * Position und Blickrichtung an den Server (der Client rechnet selbst).
   *
   * `gliding` und `pad` sind Zusatzwissen fuer den Fallschutz: nur der Client
   * weiss, ob der Gleitschirm offen ist oder ein Sprungpad abgefeuert hat.
   */
  public sendState(
    x: number,
    y: number,
    z: number,
    ry: number,
    flags: { gliding?: boolean; pad?: boolean } = {}
  ): void {
    this.room?.send('state', {
      x,
      y,
      z,
      ry,
      gliding: flags.gliding === true,
      pad: flags.pad === true,
    });
  }

  /** F-Taste: aktive Rucksack-Faehigkeit. */
  public sendAbility(): void {
    this.room?.send('ability', {});
  }

  /** Server lehnt die Faehigkeit ab (Cooldown oder rein passiver Rucksack). */
  public onAbilityDenied(
    callback: (message: { reason: 'cooldown' | 'passiv'; remainingMs?: number; label?: string }) => void
  ): void {
    this.room?.onMessage('ability-denied', callback);
  }

  public onAbilityUsed(
    callback: (message: {
      id: string;
      name: string;
      kind: string;
      label: string;
      cooldownMs: number;
      x: number;
      y: number;
      z: number;
    }) => void
  ): void {
    this.room?.onMessage('ability-used', callback);
  }

  /** Heilung (Sani-Faehigkeit oder langsame Selbstheilung). */
  public onHeal(
    callback: (message: {
      id: string;
      hp: number;
      amount: number;
      byId: string;
      byName: string;
      passive?: boolean;
    }) => void
  ): void {
    this.room?.onMessage('player-heal', callback);
  }

  /** Sturz mit Schaden (Server hat bereits abgezogen). */
  public onFallDamage(
    callback: (message: {
      id: string;
      damage: number;
      fallDistance: number;
      safeHeight: number;
    }) => void
  ): void {
    this.room?.onMessage('fall-damage', callback);
  }

  /** Sanfte Landung mit Gleitschirm oder gebauter Bodenplatte. */
  public onFallLanded(
    callback: (message: { id: string; fallDistance: number; exempt: string }) => void
  ): void {
    this.room?.onMessage('fall-landed', callback);
  }

  /** Ein Team-Paket wurde aufgehoben. */
  public onTeamPackPicked(
    callback: (message: {
      packId: string;
      kind: string;
      playerId: string;
      playerName: string;
      label: string;
    }) => void
  ): void {
    this.room?.onMessage('team-pack-picked', callback);
  }

  /** Heil-Strahl des Sanis (fuer den gruenen Strahl beim Ziel). */
  public onMedicHeal(
    callback: (message: {
      fromId: string;
      toId: string;
      x: number;
      y: number;
      z: number;
      amount: number;
    }) => void
  ): void {
    this.room?.onMessage('medic-heal', callback);
  }

  /** Schuss mit Ursprung und Zielrichtung. */
  public sendShoot(
    origin: { x: number; y: number; z: number },
    direction: { x: number; y: number; z: number },
    zoom = false
  ): void {
    this.room?.send('shoot', {
      x: origin.x,
      y: origin.y,
      z: origin.z,
      dx: direction.x,
      dy: direction.y,
      dz: direction.z,
      zoom,
    });
  }

  public onHit(callback: (message: HitMessage) => void): void {
    this.room?.onMessage<HitMessage>('player-hit', callback);
  }

  /** Waffenwechsel (Taste 1/2/3 oder Mausrad). */
  public sendSwitchWeapon(weaponId: WeaponId): void {
    this.room?.send('switch-weapon', { weaponId });
  }

  /** Nachladen (Taste R). */
  public sendReload(): void {
    this.room?.send('reload', {});
  }

  /** Minigun vorwaermen, ohne zu schiessen (Rechtsklick). */
  public sendSpin(held: boolean): void {
    this.room?.send('spin', { held });
  }

  /** E-Taste: Truhe in Reichweite oeffnen. */
  public sendInteract(): void {
    this.room?.send('interact', {});
  }

  /** Bot-Zahl setzen (URL-Parameter `?bots=` oder Tasten +/-). */
  public sendSetBots(count: number): void {
    this.room?.send('set-bots', { count });
  }

  /** Bot-Zahl wurde geaendert (Server meldet es allen). */
  public onBotsChanged(callback: (message: { count: number }) => void): void {
    this.room?.onMessage<{ count: number }>('bots-changed', callback);
  }

  /** Endlosmodus schalten (kein Rundentimer). */
  public sendSetEndless(endless: boolean): void {
    this.room?.send('set-endless', { endless });
  }

  /** Rundentimer wurde ein- oder ausgeschaltet. */
  public onRoundModeChanged(
    callback: (message: { endless: boolean; roundEndsAt: number }) => void
  ): void {
    this.room?.onMessage<{ endless: boolean; roundEndsAt: number }>(
      'round-mode-changed',
      callback
    );
  }

  /** Freundschutz im Teammodus schalten (true = Teamkameraden nehmen Schaden). */
  public sendSetFriendlyFire(friendlyFire: boolean): void {
    this.room?.send('set-friendly-fire', { friendlyFire });
  }

  /** Freundschutz wurde geaendert (Server meldet es allen). */
  public onFriendlyFireChanged(
    callback: (message: { friendlyFire: boolean }) => void
  ): void {
    this.room?.onMessage<{ friendlyFire: boolean }>('friendly-fire-changed', callback);
  }

  /** Trockenklick: Magazin und Reserve der aktiven Waffe sind leer. */
  public onDryFire(callback: (message: { weaponId: WeaponId }) => void): void {
    this.room?.onMessage<{ weaponId: WeaponId }>('dry-fire', callback);
  }

  /** Server hat nach einem Trockenklick automatisch gewechselt. */
  public onWeaponAutoSwitched(
    callback: (message: { weaponId: WeaponId; reason: string }) => void
  ): void {
    this.room?.onMessage<{ weaponId: WeaponId; reason: string }>(
      'weapon-auto-switched',
      callback
    );
  }

  /** Loot aufgehoben (Server meldet es allen). */
  public onLootPicked(
    callback: (message: {
      playerId: string;
      playerName: string;
      kind: string;
      label: string;
      rarity: string;
      color: number;
    }) => void
  ): void {
    this.room?.onMessage('loot-picked', callback);
  }

  /** Eine Truhe wurde geoeffnet. */
  public onChestOpened(
    callback: (message: { id: string; x: number; y: number; z: number }) => void
  ): void {
    this.room?.onMessage('chest-opened', callback);
  }

  /** Waffe noch nicht freigeschaltet. */
  public onWeaponLocked(callback: (message: { weaponId: WeaponId }) => void): void {
    this.room?.onMessage('weapon-locked', callback);
  }

  /** Bauteil platzieren. Der Server prueft Raster, Limit und Stuetzpunkt. */
  public sendBuild(request: {
    type: BuildPieceType;
    gridX: number;
    gridY: number;
    gridZ: number;
    rotationY: number;
    /** Blickdaten - der Server rechnet damit dasselbe Feld nach */
    aim?: BuildAim;
    /** true = Auftrag aus dem Turbo-Bau (gehaltene Maustaste, 150 ms) */
    turbo?: boolean;
  }): void {
    this.room?.send('build', request);
  }

  public onBuildRejected(callback: (message: { reason: string }) => void): void {
    this.room?.onMessage<{ reason: string }>('build-rejected', callback);
  }

  public onBuildPlaced(callback: (message: { id: string; type: string }) => void): void {
    this.room?.onMessage<{ id: string; type: string }>('build-placed', callback);
  }

  /** Schwierigkeit der KI umschalten. */
  public sendSetDifficulty(difficulty: BotDifficultyId): void {
    this.room?.send('set-difficulty', { difficulty });
  }

  public onDifficultyChanged(
    callback: (message: { id: string; name: string; byId: string }) => void
  ): void {
    this.room?.onMessage<{ id: string; name: string; byId: string }>('difficulty-changed', callback);
  }

  /** Eine neue Runde mit neuer Karte (der Client baut seine Welt neu auf). */
  public onRoundStarted(
    callback: (message: { seed: number; round: number }) => void
  ): void {
    this.room?.onMessage<{ seed: number; round: number }>('round-started', callback);
  }

  /** Neue Runde anfordern (jede Person im Raum darf das). */
  public sendNewRound(): void {
    this.room?.send('new-round', {});
  }

  public onWeaponFired(callback: (message: WeaponFiredMessage) => void): void {
    this.room?.onMessage<WeaponFiredMessage>('weapon-fired', callback);
  }

  public onExplosion(callback: (message: ExplosionMessage) => void): void {
    this.room?.onMessage<ExplosionMessage>('explosion', callback);
  }

  public onProjectileImpact(callback: (message: ProjectileImpactMessage) => void): void {
    this.room?.onMessage<ProjectileImpactMessage>('projectile-impact', callback);
  }

  public onEliminated(callback: (message: EliminatedMessage) => void): void {
    this.room?.onMessage<EliminatedMessage>('player-eliminated', callback);
  }

  /**
   * Eine Runde ist entschieden: Sieger, Top 3 und Countdown bis zum Reset.
   *
   * Ersetzt das fruehere `team-victory`: FFA (15 Kills) und Teammodus
   * (25 Team-Kills) laufen ueber denselben geschlossenen Runden-Loop.
   */
  public onMatchEnded(callback: (message: MatchEndedMessage) => void): void {
    this.room?.onMessage<MatchEndedMessage>('match-ended', callback);
  }

  /** Nach dem Arena-Reset: gleiche Karte, neue Runde, Punkte zurueck. */
  public onMatchStarted(
    callback: (message: { round: number; seed: number; roundEndsAt: number }) => void
  ): void {
    this.room?.onMessage<{ round: number; seed: number; roundEndsAt: number }>(
      'match-started',
      callback
    );
  }

  public onRespawned(callback: (message: RespawnedMessage) => void): void {
    this.room?.onMessage<RespawnedMessage>('player-respawned', callback);
  }

  public onLeave(callback: (code: number) => void): void {
    this.room?.onLeave(callback);
  }

  public onError(callback: (code: number, message?: string) => void): void {
    this.room?.onError(callback);
  }

  public disconnect(): void {
    this.room?.leave(true);
    this.room = null;
  }
}
