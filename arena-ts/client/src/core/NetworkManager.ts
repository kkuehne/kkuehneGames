import { Client, type Room } from 'colyseus.js';

import { NETWORK, ROOM } from '@arena/shared/config/GameConfig';
import type { BotDifficultyId } from '@arena/shared/ai/BotDifficulty';
import {
  normalizeRoomPassword,
  sanitizeRoomName,
  toRoomListing,
  type RoomListing,
} from '@arena/shared/lobby/RoomLobby';
import type { BuildPieceType } from '@arena/shared/building/BuildingConfig';
import type { BuildAim } from '@arena/shared/building/BuildSnapping';
import type { GameState } from '@arena/shared/schema/GameState';
import type { WeaponId } from '@arena/shared/weapons/WeaponTypes';
import type { GameModeId, TeamChoice, TeamId } from '@arena/shared/teams/TeamConfig';
import type { CharacterSkillEvent } from '@arena/shared/customization/SkinConfig';

export interface HitMessage {
  id: string;
  hp: number;
  /** Schildpunkte nach dem Treffer (fehlt bei alten Servern) */
  shield?: number;
  byId: string;
  byName: string;
  /** Ursache des Schadens (Sturz, Explosion, Fass ...) */
  cause?: string;
}

export interface EliminatedMessage {
  id: string;
  name: string;
  byId: string;
  byName: string;
  respawnIn: number;
  /** Ursache der Elimination (Fallschaden, Explosiv-Fass ...) */
  cause?: string;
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
  ammo: number; isReloading: boolean;
  licks?: Array<{ x: number; y: number; z: number }>;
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
  /** Waffen-Kennung; Spezialangriffe tragen eigene IDs (z. B. `skill_shuriken`) */
  weaponId: string;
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
 * Was ein Spieler beim Betreten eines Raums mitschickt.
 *
 * Die Felder sind fuer alle drei Wege gleich (Schnellstart, Beitritt in einen
 * gelisteten Raum, eigener Raum) - so kann `GameApp` einmal zusammenbauen,
 * was es weiss, und der `NetworkManager` entscheidet nur noch, wohin damit.
 */
export interface PlayerJoinOptions {
  name?: string;
  difficulty?: BotDifficultyId;
  bots?: number;
  /** Nur fuer Tests: alle Waffen von Anfang an frei */
  unlockAll?: boolean;
  /** Fester Karten-Seed (Tests, Wiederholung einer Karte) */
  seed?: number;
  /** Ohne Zeitlimit spielen (kein Rundentimer) */
  endless?: boolean;
  /** Teammodus: Freundschaden erlauben */
  friendlyFire?: boolean;
  skinId?: string;
  accentColor?: string;
  backpackId?: string;
  gameMode?: GameModeId;
  team?: TeamChoice;
}

/** Eigener Raum: Name, Modus, Rundenart, Friendly Fire, optionales Passwort. */
export interface CreateRoomOptions extends PlayerJoinOptions {
  roomName: string;
  password?: string;
}

/** Beitritt in einen gelisteten Raum - das Passwort nur, wenn er eins hat. */
export interface JoinRoomOptions extends PlayerJoinOptions {
  password?: string;
}

/**
 * Fehler beim Holen der Raumliste.
 *
 * Eigener Typ, damit `getAvailableRooms()` weiss, ob sich der zweite Weg
 * (direkt am Spielserver) noch lohnt: bei "Server nicht erreichbar" oder
 * einer alten Antwort ja, bei allem anderen nicht.
 */
export class NetworkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NetworkError';
  }
}

/**
 * NetworkManager - die einzige Stelle, die mit Colyseus spricht.
 *
 * Kapselt Verbindung, Nachrichten und Zustandsabruf. Der Rest des Clients kennt
 * nur diese Klasse, nicht den Colyseus-Client.
 *
 * Seit dem Lobby-System gibt es drei Wege in einen Raum:
 *
 * - `connect(...)`     Schnellstart: `joinOrCreate` (findet oder oeffnet einen Raum)
 * - `joinRoom(id,...)` Beitritt in einen Raum aus dem Lobby-Browser
 * - `createRoom(...)`  eigener Raum mit Name, Modus und Passwort
 */
export class NetworkManager {
  private readonly client: Client;
  private readonly serverUrl: string;
  private room: Room<GameState> | null = null;

  constructor(serverUrl: string) {
    this.serverUrl = serverUrl;
    this.client = new Client(serverUrl);
  }

  /**
   * Laufende Raeume fuer den Lobby-Browser.
   *
   * Colyseus 0.16 hat `getAvailableRooms()` aus dem Client entfernt; die Liste
   * kommt jetzt vom Server (`GET /rooms`, siehe `server/src/lobby/`). Die
   * Antwort hat dieselbe Form wie `RoomListing`. Volle und unsichtbare Raeume
   * sind dort schon aussortiert.
   */
  public async getAvailableRooms(): Promise<RoomListing[]> {
    // 1) Gleiche Herkunft: im Dev-Betrieb leitet der Vite-Server `/rooms` an
    //    den Colyseus-Port weiter (siehe vite.config.ts). Damit kann CORS gar
    //    nicht erst dazwischenfunken.
    if (typeof window !== 'undefined' && window.location?.origin) {
      try {
        const sameOrigin = await this.fetchRoomList(
          new URL('/rooms', window.location.origin).toString()
        );
        if (sameOrigin) return sameOrigin;
      } catch (error) {
        // Kein Grund aufzugeben - der direkte Weg unten kann trotzdem klappen
        if (!NetworkManager.isServerDown(error)) throw error;
      }
    }

    // 2) Direkt am Spielserver (auch fuer andere Geraete im LAN)
    const direct = await this.fetchRoomList(`${this.httpBase()}/rooms`);
    return direct ?? [];
  }

  /**
   * Eine Raumliste holen; `null` heisst "diese Adresse ist kein Raum-API".
   *
   * Antwortet ein statischer Webserver mit `index.html` (Status 200, aber
   * HTML), ist das kein Fehler - dann probiert der Aufrufer den naechsten Weg.
   */
  private async fetchRoomList(url: string): Promise<RoomListing[] | null> {
    let response: Response;
    try {
      response = await fetch(url, { headers: { accept: 'application/json' } });
    } catch {
      throw new NetworkError(
        `Server nicht erreichbar - läuft der Spielserver auf Port ${NETWORK.port}?`
      );
    }

    if (!response.ok) {
      throw new NetworkError(`Raumliste nicht abrufbar (HTTP ${response.status})`);
    }

    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.includes('json')) return null;

    let payload: { rooms?: unknown };
    try {
      payload = (await response.json()) as { rooms?: unknown };
    } catch {
      return null;
    }

    if (!Array.isArray(payload.rooms)) {
      // Alter Server: er kennt den Endpunkt noch nicht
      throw new NetworkError(
        'Der Server liefert keine Raumliste - läuft die aktuelle Version? Bitte Server neu starten.'
      );
    }

    return payload.rooms
      .map((entry) => {
        const room = (entry ?? {}) as Record<string, unknown>;
        // Nochmal durch den Normalisierer: Namen, Zahlen und Schalter werden
        // geklemmt, egal was der Server schickt.
        return toRoomListing(
          {
            roomId: room.roomId,
            clients: room.playerCount,
            maxClients: room.maxClients,
            metadata: room,
          },
          ROOM.maxClients
        );
      })
      .filter((room) => room.roomId.length > 0);
  }

  /** Ist der Fehler "niemand da"? Dann lohnt der zweite Weg. */
  private static isServerDown(error: unknown): boolean {
    return error instanceof NetworkError;
  }

  /** Eigener Raum: Name, Modus, Rundenart und optionales Passwort. */
  public async createRoom(options: CreateRoomOptions): Promise<Room<GameState>> {
    const room = await this.client.create<GameState>(NETWORK.roomName, {
      ...NetworkManager.joinPayload(options),
      roomName: sanitizeRoomName(options.roomName),
      password: normalizeRoomPassword(options.password),
    });
    this.room = room;
    return room;
  }

  /** Beitritt in einen Raum aus der Liste; das Passwort prueft der Server. */
  public async joinRoom(roomId: string, options: JoinRoomOptions = {}): Promise<Room<GameState>> {
    const room = await this.client.joinById<GameState>(roomId, {
      ...NetworkManager.joinPayload(options),
      password: normalizeRoomPassword(options.password),
    });
    this.room = room;
    return room;
  }

  /** HTTP-Basis zum WebSocket-Ziel: ws://host:2567 -> http://host:2567 */
  private httpBase(): string {
    return this.serverUrl.replace(/^ws(s?):\/\//i, 'http$1://').replace(/\/+$/, '');
  }

  private static joinPayload(options: PlayerJoinOptions): Record<string, unknown> {
    return {
      name: options.name,
      difficulty: options.difficulty,
      bots: options.bots,
      unlockAll: options.unlockAll,
      seed: options.seed,
      endless: options.endless,
      friendlyFire: options.friendlyFire,
      skinId: options.skinId,
      accentColor: options.accentColor,
      backpackId: options.backpackId,
      gameMode: options.gameMode,
      team: options.team,
    };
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
    flags: {
      gliding?: boolean;
      pad?: boolean;
      prone?: boolean;
      sprint?: boolean;
      zoom?: boolean;
    } = {}
  ): void {
    this.room?.send('state', {
      x,
      y,
      z,
      ry,
      gliding: flags.gliding === true,
      pad: flags.pad === true,
      prone: flags.prone === true,
      sprint: flags.sprint === true,
      zoom: flags.zoom === true,
    });
  }

  /** F-Taste: aktive Rucksack-Faehigkeit. */
  public sendAbility(): void {
    this.room?.send('ability', {});
  }

  /**
   * Q-Taste: Spezialangriff des Charakters.
   *
   * Der Zielpunkt (Ranger) und die Blickrichtung (Scout) gehen mit; ohne
   * Angaben rechnet der Server mit der Blickachse des Spielers.
   */
  public sendCharacterSkill(aim: {
    x?: number;
    y?: number;
    z?: number;
    dx?: number;
    dy?: number;
    dz?: number;
  }): void {
    this.room?.send('character-skill', aim);
  }

  /** Server lehnt den Spezialangriff ab (Abklingzeit oder Siegerpodest). */
  public onCharacterSkillDenied(
    callback: (message: {
      reason: 'cooldown' | 'ended' | 'dead';
      remainingMs?: number;
      label?: string;
    }) => void
  ): void {
    this.room?.onMessage('character-skill-denied', callback);
  }

  /**
   * Spezialangriff-Ereignis: Markierung, Einschlag, Strahl oder Treffer.
   *
   * Ein Ereignis versorgt VFX, Kamera-Shake und Audio - inklusive der
   * Trefferliste, aus der die Clients ihre Marker bauen.
   */
  public onCharacterSkill(callback: (message: CharacterSkillEvent) => void): void {
    this.room?.onMessage<CharacterSkillEvent>('character_skill_fx', callback);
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

  /**
   * Direkt auf einen Slot wechseln (HUD-Tasten 1-5).
   *
   * Der Slot ist die Identitaet: zwei Schrotflinten sind zwei Slots, deshalb
   * reicht die Waffenart allein nicht.
   */
  public sendSwitchSlot(index: number): void {
    this.room?.send('switch-slot', { index });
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

  /**
   * G-Taste: die Waffe in der Hand ablegen.
   *
   * Der Server legt sie mit ihrer aktuellen Munition als Loot vor den Spieler.
   */
  public sendDropWeapon(): void {
    this.room?.send('drop-weapon', {});
  }

  /** Die Waffe in der Hand liegt jetzt am Boden. */
  public onWeaponDropped(
    callback: (message: { weaponId: WeaponId; ammo: number; reserve: number; slot: number }) => void
  ): void {
    this.room?.onMessage('weapon-dropped', callback);
  }

  /** Ablegen abgelehnt (die Spitzhacke bleibt im Gepaeck). */
  public onWeaponDropDenied(callback: (message: { reason: string }) => void): void {
    this.room?.onMessage('weapon-drop-denied', callback);
  }

  /** E an einer Waffe mit vollen Slots: getauscht. */
  public onWeaponSwapped(
    callback: (message: { weaponId: WeaponId; droppedCount: number }) => void
  ): void {
    this.room?.onMessage('weapon-swapped', callback);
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
    /** true = Auftrag aus dem Turbo-Bau (gehaltene rechte Maustaste, 85 ms) */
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
    const room = this.room;
    this.room = null;
    if (!room) return;
    // `leave(true)` meldet den Abschied an den Server. Ist der Raum schon weg,
    // darf das keinen unbehandelten Fehler ausloesen.
    void room.leave(true).catch(() => {});
  }
}
