import type { Client } from '@colyseus/core';
import { Room, ServerError } from '@colyseus/core';

import {
  OPEN_WORLD,
  NETWORK,
  PLAYER,
  PLAYER_COLORS,
  PROJECTILE,
  RESPAWN,
  ROOM,
  ROUND,
  WORLD,
} from '@arena/shared/config/GameConfig';
import { clamp, randomSpawnFrom } from '@arena/shared/utils/ArenaMath';
import {
  buildMapChests,
  buildMapPhysics,
  normalizeSeed,
  randomMapSeed,
} from '@arena/shared/map/MapGenerator';
import type { ArenaMap } from '@arena/shared/map/MapTemplates';
import {
  describeWorld,
  generateOpenWorld,
  isConcealed,
  type OpenWorld,
} from '@arena/shared/world/WorldGenerator';
import {
  TerrainGenerator,
  groundHeightAt,
} from '@arena/shared/terrain/TerrainGenerator';
import {
  addFoliageColliders,
  generateFoliage,
  type FoliageInstance,
} from '@arena/shared/terrain/FoliageGenerator';
import { pieceBounds } from '@arena/shared/building/BuildingMath';
import {
  eliminationDisplayName,
  type KillCause,
} from '@arena/shared/combat/KillCause';
import {
  SUPPORT_OVERLAP_TOLERANCE,
  supportProbePoints,
} from '@arena/shared/building/BuildSupport';
import {
  alignBuildAim,
  BUILD_AIM_DISTANCE,
  normalizeBuildAim,
  type BuildAim,
} from '@arena/shared/building/BuildSnapping';
import {
  gridBase,
  gridCenter,
  GRID_HEIGHT,
  type BuildPieceType,
} from '@arena/shared/building/BuildingConfig';
import { TURBO_BUILD_INTERVAL_MS } from '@arena/shared/building/BuildingConfig';
import { MOVEMENT } from '@arena/shared/movement/MovementConfig';
import {
  ENDURANCE,
  isExhausted,
  isHeavyWeapon,
  updateEndurance,
} from '@arena/shared/movement/Endurance';
import {
  isValidMountSurface,
  isWeaponMounted,
  WEAPON_MOUNT,
  type WallProbe,
} from '@arena/shared/weapons/WeaponMount';
import {
  CARRY_WEAPONS,
  isWeaponId,
  type WeaponId,
} from '@arena/shared/weapons/WeaponTypes';
import { STARTER_WEAPON_MASK } from '@arena/shared/loot/LootTypes';
import {
  DEFAULT_DIFFICULTY,
  getBotDifficulty,
  isBotDifficultyId,
} from '@arena/shared/ai/BotDifficulty';
import {
  SKILLS,
  SKILL_SHURIKEN_WEAPON_ID,
  normalizeSkinConfig,
  normalizeSkinId,
  skillForPlayer,
  type CharacterSkillEvent,
  type SkillDefinition,
  type SkillHitReport,
} from '@arena/shared/customization/SkinConfig';
import {
  DEFAULT_ROOM_NAME,
  hasRoomPassword,
  normalizeRoomPassword,
  passwordMatches,
  sanitizeRoomName,
  type RoomMetadata,
} from '@arena/shared/lobby/RoomLobby';
import {
  PACK_DROP,
  MEDIC_HEAL,
  backpackDefinition,
  buildHpMultiplier,
  buildIntervalMs,
} from '@arena/shared/customization/BackpackConfig';
import { resolveFallLanding, teamHasGliderCarrier } from '@arena/shared/customization/FallDamage';
import {
  TEAMS,
  awardTeamKill,
  isFriendly,
  normalizeGameMode,
  normalizeTeamChoice,
  normalizeTeamId,
  pickBalancedTeam,
  teamName,
  type GameModeId,
  type MatchTeamId,
  type TeamChoice,
  type TeamId,
} from '@arena/shared/teams/TeamConfig';

import { BuildingPieceSchema, GameState, Player, Projectile, TeamPack } from '../schema/GameState.ts';
import { BuildingSystem, type BuildRejection, type BuildRequest } from '../building/BuildingSystem.ts';
import { MATCH, MatchManager, killLimitFor, killsEndRound, nextWorldSeed, type MatchPlayerSnapshot, type MatchResult } from '../match/MatchManager.ts';
import { CharacterMotor, type FallEvent } from './CharacterMotor.ts';
import { BotManager } from '../ai/BotManager.ts';
import { NavGrid } from '../ai/NavGrid.ts';
import {
  advanceVelocity,
  distanceToBounds,
  directionOf,
  explosionDamageAt,
  explosionReaches,
  speedOf,
  traceShot,
} from '../projectiles/ProjectilePhysics.ts';
import { sanitizePlayerName } from '../schemas/Player.ts';
import { PhysicsWorld, type CharacterHandle } from '@arena/shared/physics/PhysicsWorld';
import { WeaponInventory, type ShotSpec } from '../weapons/WeaponInventory.ts';
import { writeWeaponSlots } from '../weapons/weaponSchema.ts';
import { LootManager } from '../loot/LootManager.ts';
import { BarrelSystem, type BarrelExplosion } from '../world/BarrelSystem.ts';
import { EXPLOSION_FEEL } from '@arena/shared/physics/ExplosionImpulse';
import {
  CharacterSkillSystem,
  aimTargetPoint,
  fanDirections,
  filterSkillTargets,
  shieldAdjustedDamage,
  structureDamageFor,
  type AirStrikeImpact,
  type SkillAim,
} from '../skills/CharacterSkillSystem.ts';

/** Was der Client an Position und Blickrichtung schickt. */
export interface PlayerStateMessage {
  x: number;
  y: number;
  z: number;
  ry: number;
  /** Gleitschirm offen? (nur Paragleiter; schuetzt vor Fallschaden) */
  gliding?: boolean;
  /** true = gerade von einem Sprungpad abgesprungen (Fallschaden-Ausnahme) */
  pad?: boolean;
  /** Liege-Stellung (Taste C) */
  prone?: boolean;
  /** Sprint gehalten (Shift + Bewegung) - verbraucht Ausdauer */
  sprint?: boolean;
  /** Zielfernrohr aktiv - schwere Waffen kosten im Stehen Ausdauer */
  zoom?: boolean;
}

/** Schuss: Ursprung und Richtung (Richtung wird normiert). */
export interface ShootMessage {
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
  /** Zielfernrohr aktiv? Nur die Sniper unterscheidet Hüftschuss und Scope. */
  zoom?: boolean;
}

/** Waffenwechsel per Taste 1/2/3 oder Mausrad. */
export interface SwitchWeaponMessage {
  weaponId: WeaponId;
}

/** Direkter Slot-Wechsel aus dem HUD (Tasten 1-5). */
export interface SwitchSlotMessage {
  index: number;
}

/**
 * Q-Taste: Spezialangriff des Charakters.
 *
 * Beide Felder sind optional - je nach Charakter zaehlt etwas anderes:
 * Ranger den Bodenpunkt (`x`/`z`), Scout die Blickrichtung (`dx`/`dy`/`dz`),
 * Cyber und Heavy kommen ohne Zielhinweis aus (Blickrichtung des Spielers).
 */
export interface CharacterSkillMessage {
  /** Anvisierter Bodenpunkt (Ranger-Luftschlag) */
  x?: number;
  y?: number;
  z?: number;
  /** Blickrichtung (EMP-Laser) */
  dx?: number;
  dy?: number;
  dz?: number;
}

export interface JoinOptions {
  name?: string;
  /** Wie viele KI-Gegner der Raum erzeugen soll (Standard 3) */
  bots?: number;
  /** Schwierigkeit der KI: 'easy' | 'normal' | 'hard' */
  difficulty?: string;
  /**
   * Nur fuer Tests und Werkzeuge: alle Waffen von Anfang an freischalten.
   * Im normalen Spiel kommen Sniper, Minigun und Rakete aus Truhen.
   */
  unlockAll?: boolean;
  /** Fester Karten-Seed (Tests, Wiederholung einer Karte); sonst zufaellig */
  seed?: number;
  /**
   * Nur fuer Tests und Werkzeuge: alle Bots rechnen, auch weit weg vom
   * Spieler (schaltet die Interessen-Zonen ab).
   */
  allBotsActive?: boolean;
  /** Ohne Zeitlimit spielen: kein Rundentimer, die Karte bleibt stehen */
  endless?: boolean;
  /** Teammodus: Freundschaden erlauben (Standard: aus) */
  friendlyFire?: boolean;
  /** Charakter-Skin: 'ranger' | 'cyber' | 'heavy' | 'scout' */
  skinId?: string;
  /** Akzentfarbe: 'cyan' | 'yellow' | 'magenta' | 'lime' | 'orange' | 'violet' */
  accentColor?: string;
  /** Rucksack: 'ammo_pack' | 'builder_pack' | 'medic_pack' | 'glider_pack' */
  backpackId?: string;
  /** Spielmodus: 'ffa' (Standard) oder 'team' */
  gameMode?: string;
  /** Team-Wahl im Teammodus: 'auto' | 'blue' | 'red' */
  team?: string;
  /** Anzeigename des Raums im Lobby-Browser (Standard: "Arena <id>") */
  roomName?: string;
  /**
   * Optionales Raum-Passwort. Es steht **nicht** in den Metadaten - dort
   * veroeffentlicht der Raum nur `hasPassword`.
   */
  password?: string;
}

/**
 * Fehlercode fuer ein falsches Raum-Passwort.
 *
 * 4001 liegt im Bereich der Anwendungsfehler von Colyseus; der Client sieht
 * ihn als `code` im abgelehnten Join-Versuch.
 */
export const ROOM_PASSWORD_ERROR_CODE = 4001;

/** Nachricht zum Umschalten der Schwierigkeit */
export interface SetDifficultyMessage {
  difficulty: string;
}

/** Nachricht zum Setzen der Bot-Zahl (0 .. 24). */
export interface SetBotsMessage {
  count: number;
}

/** Nachricht zum Ein-/Ausschalten des Endlosmodus. */
export interface SetEndlessMessage {
  endless: boolean;
}

/** Nachricht zum Ein-/Ausschalten des Freundschadens im Teammodus. */
export interface SetFriendlyFireMessage {
  friendlyFire: boolean;
}

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/**
 * Interessen-Zonen der offenen Welt.
 *
 * Innerhalb von `botRadius` um einen Menschen rechnet ein Bot alles (Sensorik,
 * Zustandsautomat, Physik). Ausserhalb schlaeft er: kein Raycast, keine
 * Wegfindung, kein Physikschritt. Bei 480 m Kantenlaenge ist das der
 * Unterschied zwischen "laeuft" und "ruckelt".
 */
const WORLD_ACTIVITY = {
  botRadius: 130,
  /** So oft wird die Naehe neu bestimmt (ms) */
  refreshMs: 100,
  /** Statistik-Log alle ... ms */
  statsMs: 10_000,
} as const;

/** So lange zaehlt ein Treffer als Assist, wenn das Opfer faellt (ms). */
const ASSIST_WINDOW_MS = 8_000;

/**
 * Toleranz auf dem Bau-Takt (ms).
 *
 * Der Client taktet den Turbo-Bau exakt auf `TURBO_BUILD_INTERVAL_MS`, aber
 * zwei Nachrichten kommen nie mit exakt demselben Abstand an. Ohne diese
 * Toleranz wuerde ein um 2 ms zu frueh ankommender Auftrag als `cooldown`
 * abprallen - und als Fehlermeldung im HUD aufblitzen.
 */
const BUILD_INTERVAL_TOLERANCE_MS = 10;

/**
 * GameRoom - die Spielregeln.
 *
 * Der Server ist die Wahrheit: Bewegung der Clients wird uebernommen (der Client
 * fuehlt sich dadurch direkt an), aber Projektile, Treffer, Lebenspunkte und
 * Respawn rechnet ausschliesslich diese Klasse.
 */
export class GameRoom extends Room<GameState> {
  private readonly inventories = new Map<string, WeaponInventory>();
  private readonly building = new BuildingSystem();
  /** Begehbares Raster fuer die Bot-Navigation (Kisten, Bauwerke, Decks) */
  private readonly nav = new NavGrid(WORLD.halfSize);
  private readonly bots = new BotManager();
  /** Spezialangriffe (Taste Q): Abklingzeit-Gate und Vorwarnzeit des Luftschlags */
  private readonly skills = new CharacterSkillSystem();
  /** Aktuelle Karte (Seed-generiert) - Server und Client bauen identisch daraus */
  private map!: ArenaMap;
  /** Offene Welt der aktuellen Runde (Landschaft, Festungen, Sprungpads) */
  private openWorld!: OpenWorld;
  /** Landschaft der aktuellen Karte (Heightfield, Hoehen, Plateaus) */
  private terrain!: TerrainGenerator;
  /** Baeume, Felsen und Gras derselben Karte */
  private foliage: readonly FoliageInstance[] = [];
  private physics: PhysicsWorld | null = null;
  /** Explosiv-Faesser der aktuellen Runde (server-autoritative RigidBodies) */
  private barrels: BarrelSystem | null = null;
  private loot!: LootManager;
  private readonly characterHandles = new Map<string, CharacterHandle>();
  /** Fall-Zustand je Spieler (hoechster Punkt, Gleiter, Sprungpad, Bodenplatte) */
  private readonly motors = new Map<string, CharacterMotor>();
  /** Letzter Bauvorgang je Spieler (Bau-Takt, vom Baupaket verkuerzt) */
  private readonly lastBuildAt = new Map<string, number>();
  /** Letzter Schaden je Spieler (verzoegert die Sani-Selbstheilung) */
  private readonly lastDamageAt = new Map<string, number>();
  /** Letzter Schuss je Spieler - zwei Sekunden ohne Schuss = getarnt im Gras */
  private readonly lastShotAt = new Map<string, number>();
  /** Letzter Schuss mit einer schweren Waffe - treibt den Ausdauer-Verbrauch */
  private readonly lastHeavyShotAt = new Map<string, number>();
  /** Sprint- und Zoomwunsch aus der letzten Zustandsmeldung */
  private readonly inputSprinting = new Map<string, boolean>();
  private readonly inputZoom = new Map<string, boolean>();
  /** Aufgelaufene Sani-Heilung (Bruchstuecke von HP pro Tick) */
  private readonly selfHealAccumulator = new Map<string, number>();
  /** Ausstehender Auto-Wechsel nach einem Trockenklick (450 ms) */
  private readonly autoSwitchTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Drossel fuer Trockenklick-Ereignisse pro Spieler */
  private readonly lastDryFireAt = new Map<string, number>();
  private readonly pieceColliders = new Map<string, ReturnType<PhysicsWorld['addBuildingPiece']>>();
  /** Wie viele Bauteile jeder Besitzer gerade in der Welt hat (Bot-Bau-Deckel) */
  private readonly pieceCountByOwner = new Map<string, number>();
  /** Letzter Impact-Broadcast je Schuetze (Schrot erzeugt sonst 12 Decals) */
  private readonly lastImpactAt = new Map<string, number>();
  private nextProjectileId = 1;
  private nextPackId = 1;
  private joinedCount = 0;
  /** Testmodus: alle Waffen frei (Join-Option `unlockAll`) */
  private unlockAll = false;
  /** Testmodus: Interessen-Zonen der Bots aus (Join-Option `allBotsActive`) */
  private allBotsActive = false;
  /** Anzeigename des Raums (Lobby-Browser) */
  private roomLabel: string = DEFAULT_ROOM_NAME;
  /** Passwort des Raums; leer = offen. Bleibt serverintern. */
  private roomPassword = '';
  /** Endlosmodus: kein Rundentimer (`roundEndsAt` bleibt 0) */
  private endless = false;
  /** Freundschaden im Teammodus erlaubt (Standard: aus) */
  private friendlyFire = false;
  /** Aktueller Spielmodus (steht auch im Schema) */
  private gameMode: GameModeId = 'ffa';
  /** Runden-Loop: Siegbedingung, Siegerpodest (10 s) und Arena-Reset */
  private readonly match = new MatchManager();
  /** Eine neue Runde wurde angefordert - wird im naechsten Tick ausgefuehrt */
  private roundRequested = false;
  /** Bots in der Naehe eines Spielers - nur die rechnen ihren Zustandsautomaten */
  private readonly awakeBots = new Set<string>();
  /**
   * Letzte Schaeden je Opfer: Angreifer-ID -> Zeitstempel (ms).
   * Daraus werden beim Abschuss die Support-Punkte fuer Assists vergeben.
   */
  private readonly damageContributors = new Map<string, Map<string, number>>();
  private lastActivityAt = 0;
  private lastStatsAt = 0;

  // --- Lobby: Metadaten, Passwort -----------------------------------------

  /** Menschen im Raum. Bots zaehlen nicht gegen `maxClients`. */
  private humanCount(): number {
    return this.clients?.length ?? 0;
  }

  /** Was der Raum im Lobby-Browser ueber sich zeigt - ohne das Passwort. */
  private roomMetadata(): RoomMetadata {
    return {
      roomName: this.roomLabel,
      gameMode: this.gameMode,
      endless: this.endless,
      friendlyFire: this.friendlyFire,
      hasPassword: hasRoomPassword(this.roomPassword),
      playerCount: this.humanCount(),
      maxClients: this.maxClients,
    };
  }

  /**
   * Metadaten neu veroeffentlichen (nach jedem Join/Leave und jedem Schalter).
   *
   * `setMetadata` schreibt in die Raumliste des MatchMakers - deshalb sieht
   * der Lobby-Browser Spielerzahl und Schalter ohne eigene Nachricht. Fehler
   * hier duerfen das Spiel nicht stoppen.
   */
  private async publishMetadata(): Promise<void> {
    try {
      await this.setMetadata(this.roomMetadata());
    } catch (error) {
      console.warn('[GameRoom] Raum-Metadaten nicht aktualisiert:', error);
    }
  }

  /**
   * Passwort-Pruefung vor dem Beitritt.
   *
   * Colyseus ruft `onAuth` bei jedem Join auf (create, join, joinOrCreate,
   * joinById). Offene Raeume lassen jeden rein, geschuetzte nur mit dem
   * passenden Passwort - ein falsches Passwort bricht den Join mit
   * `ROOM_PASSWORD_ERROR_CODE` ab.
   */
  public override onAuth(client: Client, options: JoinOptions = {}): { roomName: string } {
    if (
      hasRoomPassword(this.roomPassword) &&
      !passwordMatches(this.roomPassword, options?.password)
    ) {
      console.log(
        `[GameRoom] Beitritt abgelehnt (Passwort) - Raum "${this.roomLabel}" (${this.roomId})`
      );
      throw new ServerError(ROOM_PASSWORD_ERROR_CODE, 'Passwort falsch');
    }

    return { roomName: this.roomLabel };
  }

  public override async onCreate(options: JoinOptions = {}): Promise<void> {
    this.setState(new GameState());

    // --- Lobby: Name, Passwort, Raeume -----------------------------------
    // Der Raum schliesst sich selbst, sobald der letzte Mensch geht: ein
    // Lobby-Raum ohne Menschen soll nicht in der Liste stehen bleiben.
    this.autoDispose = true;
    // Ohne Namen bekommt der Raum eine eindeutige Beschriftung ("Arena 3f9c")
    this.roomLabel = sanitizeRoomName(options.roomName, `Arena ${this.roomId.slice(0, 4)}`);
    this.roomPassword = normalizeRoomPassword(options.password);

    this.unlockAll = options.unlockAll === true;
    this.allBotsActive = options.allBotsActive === true;
    this.endless = options.endless === true;
    this.friendlyFire = options.friendlyFire === true;
    this.gameMode = normalizeGameMode(options.gameMode);
    this.state.gameMode = this.gameMode;
    this.state.friendlyFire = this.friendlyFire;
    this.state.blueScore = 0;
    this.state.redScore = 0;
    this.state.matchPhase = 'playing';
    this.state.killLimit = killLimitFor(this.gameMode);
    this.state.winnerTitle = '';
    this.state.resetCountdown = 0;
    this.maxClients = ROOM.maxClients;
    // Veroeffentlicht im Lobby-Browser: Name, Modus, Rundenart, Friendly Fire,
    // ob ein Passwort gesetzt ist, Spielerzahl und Kapazitaet. Das Passwort
    // selbst bleibt im Raum.
    void this.publishMetadata();
    this.setPatchRate(1000 / ROOM.patchRateHz);
    this.setSimulationInterval((deltaMs) => this.simulate(deltaMs / 1000), 1000 / ROOM.simulationHz);

    // Autoritative Physik: Rapier ist WASM und muss vor der Welt geladen sein
    await PhysicsWorld.initialize();

    // Karte wuerfeln (oder den Seed aus den Join-Optionen nehmen) und aufbauen.
    // Dieselben Funktionen baut der Client - Collider, Deckung und Truhen sind
    // damit auf beiden Seiten zwangslaeufig identisch.
    const seed = typeof options.seed === 'number' ? options.seed : randomMapSeed();
    this.rebuildWorld(seed);

    // Truhen und Loot (Schema fuellt sich dabei selbst)
    this.loot = new LootManager(this.state, this.map, this.terrain);
    this.loot.onChestOpened((chest) => {
      this.broadcast('chest-opened', chest);
    });

    const botCount = typeof options.bots === 'number' ? options.bots : 3;
    const difficulty = isBotDifficultyId(options.difficulty) ? options.difficulty : DEFAULT_DIFFICULTY;

    this.bots.setDifficulty(difficulty);
    this.state.difficulty = difficulty;
    this.bots.spawnAll(this.state, botCount, this.map.botSpawns);
    this.state.bots = this.bots.count;
    // Teammodus: Bots fair auf Blau und Rot verteilen (FFA: alle ohne Team)
    this.bots.applyTeams(this.state, this.gameMode);

    // Bots starten auf dem Gelaende, nicht auf Hoehe 0: die Welt hat Berge,
    // ein Bot bei y = 0 wuerde in der Festung im Boden stecken.
    this.state.players.forEach((player) => {
      if (!player.isBot) return;
      const spawn = this.map.botSpawns.find(
        (point) => Math.abs(point.x - player.x) < 0.01 && Math.abs(point.z - player.z) < 0.01
      );
      const groundY = spawn?.y ?? groundHeightAt(this.terrain, player.x, player.z);
      player.y = groundY;
      this.bots.relocate(player.id, player.x, player.z, groundY);
    });

    this.state.round = 1;
    this.state.endless = this.endless;
    this.state.roundEndsAt = this.endless ? 0 : Date.now() + ROUND.lengthMs;
    console.log(`[GameRoom] Runde 1 startet - ${describeWorld(this.openWorld)}`);

    this.onMessage('state', (client: Client, message: PlayerStateMessage) => {
      this.handleState(client, message);
    });

    this.onMessage('shoot', (client: Client, message: ShootMessage) => {
      this.handleShoot(client, message);
    });

    this.onMessage('switch-weapon', (client: Client, message: SwitchWeaponMessage) => {
      this.handleSwitchWeapon(client, message);
    });

    // HUD-Tasten 1-5: der Slot ist die Identitaet (doppelte Waffen erlaubt)
    this.onMessage('switch-slot', (client: Client, message: SwitchSlotMessage) => {
      this.handleSwitchSlot(client, message);
    });

    this.onMessage('reload', (client: Client) => {
      this.handleReload(client);
    });

    // G-Taste: Waffe in der Hand ablegen (landet als Loot vor dem Spieler)
    this.onMessage('drop-weapon', (client: Client) => {
      this.handleDropWeapon(client);
    });

    // F-Taste: aktive Rucksack-Faehigkeit
    this.onMessage('ability', (client: Client) => {
      this.handleAbility(client);
    });

    // Q: Spezialangriff des Charakters (siehe server/skills/CharacterSkillSystem.ts)
    this.onMessage('character-skill', (client: Client, message: CharacterSkillMessage = {}) => {
      this.handleCharacterSkill(client, message);
    });

    // Minigun vorwaermen (Rechtsklick), ohne einen Schuss auszuloesen
    this.onMessage('spin', (client: Client, message: { held?: boolean }) => {
      const inventory = this.inventories.get(client.sessionId);
      if (!inventory) return;
      inventory.setSpinHeld(message?.held === true, Date.now());
    });

    this.onMessage('build', (client: Client, message: BuildRequest) => {
      this.handleBuild(client, message);
    });

    this.onMessage('set-difficulty', (client: Client, message: SetDifficultyMessage) => {
      this.handleSetDifficulty(client, message);
    });

    // Bot-Zahl zur Laufzeit - damit `?bots=` auch beim Beitritt in einen
    // bestehenden Raum wirkt.
    this.onMessage('set-bots', (client: Client, message: SetBotsMessage) => {
      this.handleSetBots(client, message);
    });

    // Zeitlimit an/aus - der Rundentimer ist die einzige Stelle, die die Karte
    // von selbst neu wuerfelt.
    this.onMessage('set-endless', (client: Client, message: SetEndlessMessage) => {
      this.handleSetEndless(client, message);
    });

    // Freundschutz im Teammodus - im FFA ohne Wirkung
    this.onMessage('set-friendly-fire', (client: Client, message: SetFriendlyFireMessage) => {
      this.handleSetFriendlyFire(client, message);
    });

    // E-Taste: Truhe in Reichweite oeffnen
    this.onMessage('interact', (client: Client) => {
      this.handleInteract(client);
    });

    // Neue Runde erzwingen (jede Person im Raum darf das - Heimnetz-Spiel)
    this.onMessage('new-round', (client: Client) => {
      if (!this.state.players.has(client.sessionId)) return;
      this.roundRequested = true;
    });
  }

  // --- Welt und Runden ----------------------------------------------------

  /** Wie viele Spieler stehen gerade in welchem Team? */
  private teamCounts(): { blue: number; red: number } {
    let blue = 0;
    let red = 0;

    this.state.players.forEach((player) => {
      if (player.team === 'blue') blue += 1;
      else if (player.team === 'red') red += 1;
    });

    return { blue, red };
  }

  /**
   * Team fuer einen neuen Spieler.
   *
   * Im FFA gibt es keine Teams. Im Teammodus gewinnt eine feste Wahl aus dem
   * Startmenue; "automatisch" nimmt das kleinere Team (bei Gleichstand Blau).
   */
  private chooseTeam(choice: TeamChoice): TeamId {
    if (this.gameMode !== 'team') return 'none';
    if (choice === 'blue' || choice === 'red') return choice;

    const counts = this.teamCounts();
    return pickBalancedTeam(counts.blue, counts.red);
  }

  /** Ist der Schuetze ein Teamkamerad des Opfers? (nur im Teammodus) */
  private isFriendlyFire(shooterId: string, victim: Player): boolean {
    if (this.gameMode !== 'team') return false;
    // Schalter aus dem HUD: true hebt den Freundschutz auf
    if (this.friendlyFire) return false;
    if (shooterId === victim.id) return false;

    const shooter = this.state.players.get(shooterId);
    if (!shooter) return false;

    return isFriendly(normalizeTeamId(shooter.team), normalizeTeamId(victim.team));
  }

  /**
   * Elimination fuer das Team des Schuetzen verbuchen.
   *
   * Der Sieg selbst wird danach in `checkMatchEnd()` entschieden - so gibt es
   * nur eine Stelle, an der ein Match endet (FFA und Teammodus gemeinsam).
   */
  private scoreTeamKill(killer: Player): void {
    if (this.gameMode !== 'team') return;
    if (!this.match.isPlaying()) return;

    const killerTeam = normalizeTeamId(killer.team);
    if (killerTeam === 'none') return;

    const next = awardTeamKill(
      { blue: this.state.blueScore, red: this.state.redScore },
      killerTeam
    );
    this.state.blueScore = next.blue;
    this.state.redScore = next.red;
  }

  /**
   * Merkt sich einen Treffer fuer die Assist-Wertung.
   *
   * Es bleibt nur der jeweils letzte Treffer je Angreifer, hoechstens
   * `ASSIST_WINDOW_MS` alt - so waechst die Map nicht unbegrenzt.
   */
  private noteDamageContributor(victimId: string, attackerId: string, now: number): void {
    let entry = this.damageContributors.get(victimId);
    if (!entry) {
      entry = new Map<string, number>();
      this.damageContributors.set(victimId, entry);
    }
    entry.set(attackerId, now);

    for (const [id, at] of entry) {
      if (now - at > ASSIST_WINDOW_MS) entry.delete(id);
    }
  }

  /**
   * Support-Punkte fuer Assists: jeder andere Schaediger der letzten Sekunden
   * bekommt einen Punkt. Der Killer selbst nicht - der hat seinen Kill.
   */
  private awardAssists(victimId: string, killerId: string, now: number): void {
    const entry = this.damageContributors.get(victimId);
    this.damageContributors.delete(victimId);
    if (!entry) return;

    for (const [attackerId, at] of entry) {
      if (attackerId === killerId) continue;
      if (now - at > ASSIST_WINDOW_MS) continue;
      const assistant = this.state.players.get(attackerId);
      if (assistant) assistant.support += 1;
    }
  }

  /**
   * Siegbedingung pruefen: 15 Kills im FFA, 25 Team-Kills im Teammodus.
   *
   * Bei einem Sieg wechselt das Match in die Phase `ended`, das Siegerpodest
   * laeuft 10 s, danach wuerfelt `resetArena()` eine neue Welt.
   */
  private checkMatchEnd(): void {
    if (!this.match.isPlaying()) return;
    // Endlosmodus: das Kill-Limit beendet die Runde nicht - nur `new-round`
    // oder der Rundentimer wuerfeln dann eine neue Welt.
    if (!killsEndRound(this.endless)) return;

    const now = Date.now();
    const players: MatchPlayerSnapshot[] = [];
    this.state.players.forEach((player) => {
      players.push({
        id: player.id,
        name: player.name,
        isBot: player.isBot,
        team: normalizeTeamId(player.team),
        score: player.score,
        deaths: player.deaths,
        support: player.support,
      });
    });

    const result = this.match.evaluate(now, this.gameMode, players, {
      blue: this.state.blueScore,
      red: this.state.redScore,
    });
    if (!result) return;

    this.match.begin(result);
    this.state.matchPhase = 'ended';
    this.state.winnerTitle = result.winnerTitle;
    this.state.resetCountdown = Math.ceil(MATCH.podiumMs / 1000);

    this.broadcast('match-ended', this.matchEndedPayload(result));

    console.log(
      `[GameRoom] ${result.winner.name} gewinnt (${result.winner.kills}/${result.target}) - ` +
        `Arena-Reset in ${MATCH.podiumMs / 1000} s`
    );
  }

  /** Nutzlast des Siegerpodests - auch fuer Nachzuegler waehrend der 10 s. */
  private matchEndedPayload(result: MatchResult) {
    return {
      mode: result.mode,
      winner: result.winner,
      winnerTitle: result.winnerTitle,
      standings: result.standings,
      target: result.target,
      endedAt: result.endedAt,
      restartAt: result.restartAt,
      durationMs: result.durationMs,
    };
  }

  /**
   * Baut Karte, Physik und NavGrid fuer einen Seed neu auf.
   *
   * Alte Collider und Figurenkapseln haengen an der alten Rapier-Welt und
   * werden verworfen - die Aufrufer erzeugen die Kapseln danach neu.
   */
  private rebuildWorld(seed: number): void {
    // Eine Funktion fuer Server und Client: dieselbe Welt, dieselben Hoehen,
    // dieselben Festungen. `generateOpenWorld` liefert Karte **und** Landschaft,
    // weil die Plateaus aus der Hoehenkarte kommen muessen.
    this.openWorld = generateOpenWorld(seed);
    this.map = this.openWorld.map;
    this.state.worldSeed = this.map.seed;
    // Altname fuer aeltere Clients: derselbe Wert.
    this.state.mapSeed = this.map.seed;

    this.terrain = this.openWorld.terrain;
    this.foliage = generateFoliage(this.map, this.terrain);
    this.building.setTerrain(this.terrain);

    // Sensoren der Bots zeigen auf die alte Welt
    this.bots.resetWorld();

    this.characterHandles.clear();
    this.pieceColliders.clear();
    this.physics?.dispose();

    const physics = new PhysicsWorld();
    buildMapPhysics(physics, this.map, this.terrain);
    buildMapChests(physics, this.map);
    addFoliageColliders(physics, this.foliage);
    this.physics = physics;

    // Dynamische Explosiv-Faesser: an dieselbe Physikwelt haengen. Alte
    // Koerper sind mit der alten Welt verschwunden, `reset` raeumt das Schema.
    this.barrels = new BarrelSystem(this.state, physics);
    this.barrels.onExplode = (blast: BarrelExplosion) => this.applyBarrelExplosion(blast);
    this.barrels.reset(this.openWorld.barrels);

    // Navigationsraster: 2-m-Zellen ueber die ganze 480-m-Welt, steile
    // Gelaendekanten und Baumstaemme als Sperren.
    //
    // Als Nav-Ebenen kommen nur die **Plateau-Terrassen** der Arena hinein
    // (`nav`-Flag aus `buildTropicalPlateau`). Die Decks der vier Festungen
    // bleiben bewusst draussen: 4 Bauwerke mit eigenen Plateaus ergaeben ueber
    // 20 Ebenen mit fast gleichen Hoehen, und `layerForY` wuerde Bots auf die
    // falsche Festung setzen.
    // Rampenkoerper sind am Boden kein Standplatz. Ohne diesen Eintrag schickt
    // A* Bots mitten durch die Schraege, wo die Physik sie festhaelt.
    // Nur Rampen ohne eigene Nav-Ebene brauchen die grobe Sperrflaeche am
    // Boden (Festungen). Die Plateau-Rampen verbindet `applyRamp()` selbst -
    // sonst wuerde eine Bruecke auf 6 m den Boden darunter sperren.
    const rampBlockers = this.map.ramps
      .filter((ramp) => !ramp.nav)
      .map((ramp) => ({
        minX: Math.min(ramp.low.x, ramp.high.x) - ramp.width / 2,
        maxX: Math.max(ramp.low.x, ramp.high.x) + ramp.width / 2,
        minZ: Math.min(ramp.low.z, ramp.high.z) - ramp.width / 2,
        maxZ: Math.max(ramp.low.z, ramp.high.z) + ramp.width / 2,
      }));

    this.nav.rebuild(this.map.crates, [...this.map.blockers, ...rampBlockers], {
      decks: this.map.decks.filter((deck) => deck.nav),
      ramps: this.map.ramps.filter((ramp) => ramp.nav),
      terrain: this.terrain,
      foliage: this.foliage,
      lanes: [],
    });

    this.awakeBots.clear();
  }

  /**
   * Rundenstart: neuer Seed, neue Karte, neue Collider, neue Truhen, alle
   * Spieler und Bots an die neuen Startpunkte.
   */
  private beginRound(seed: number, resetScores: boolean): void {
    const now = Date.now();

    this.rebuildWorld(seed);

    // Bauteile der alten Runde verschwinden mit ihrer Welt
    this.building.clear();
    for (const id of [...this.state.buildings.keys()]) this.state.buildings.delete(id);
    this.pieceCountByOwner.clear();

    for (const id of [...this.state.projectiles.keys()]) this.state.projectiles.delete(id);
    // Angekuendigte Luftschlaege gehoeren zur alten Welt
    this.skills.clear();

    // Truhen und Loot an die neuen Positionen
    this.loot.reset(this.map, this.terrain);

    // Abgeworfene Pakete, Cooldowns und Fall-Zustaende gehoeren zur alten Welt
    for (const id of [...this.state.teamPacks.keys()]) this.state.teamPacks.delete(id);
    this.lastBuildAt.clear();
    this.lastDamageAt.clear();
    this.selfHealAccumulator.clear();

    this.state.players.forEach((player) => {
      if (resetScores) {
        player.score = 0;
        player.deaths = 0;
        player.support = 0;
      }

      const spawn = randomSpawnFrom(player.isBot ? this.map.botSpawns : this.map.spawnPoints);
      // Plateau-Startpunkte bringen ihre Deckhoehe mit, Gelaende-Spawns nicht.
      const spawnY = spawn.y ?? groundHeightAt(this.terrain, spawn.x, spawn.z);

      player.x = spawn.x;
      player.y = spawnY;
      player.z = spawn.z;
      player.ry = Math.atan2(spawn.x, spawn.z);
      player.hp = PLAYER.maxHp;
      player.shield = 0;
      player.alive = true;
      player.respawnAt = 0;
      player.abilityCooldownEndsAt = 0;
      player.abilityCooldownMs = backpackDefinition(player.backpackId).ability.cooldownMs;
      player.characterSkillCooldownUntil = 0;
      player.characterSkillCooldownMs = skillForPlayer(player).cooldownMs;
      player.isGliding = false;
      player.buildBuffEndsAt = 0;
      player.isProne = false;
      player.isWeaponMounted = false;
      player.endurance = ENDURANCE.max;
      this.inputSprinting.delete(player.id);
      this.inputZoom.delete(player.id);
      this.lastHeavyShotAt.delete(player.id);
      this.motors.set(player.id, new CharacterMotor(spawnY));

      if (player.isBot) {
        this.bots.relocate(player.id, spawn.x, spawn.z, spawnY);
        this.bots.onRespawn(player.id);
        return;
      }

      const inventory = this.inventories.get(player.id);
      if (inventory) {
        inventory.reset();
        if (this.unlockAll) inventory.setLoadout(CARRY_WEAPONS, 'pistol');
        this.syncWeaponState(player, inventory);
      }

      this.characterHandles.set(
        player.id,
        this.physics!.createCharacter({
          x: spawn.x,
          z: spawn.z,
          feetY: spawnY + 0.05,
          ownerId: player.id,
        })
      );
    });

    if (resetScores) {
      // Neuer Vergleich: Team-Punkte, Einzelpunkte und Match-Phase zurueck
      this.state.blueScore = 0;
      this.state.redScore = 0;
      this.state.winnerTitle = '';
      this.state.resetCountdown = 0;
      this.damageContributors.clear();
      this.match.reset();
      this.state.matchPhase = 'playing';
      this.state.killLimit = killLimitFor(this.gameMode);
    }

    // Teams nach dem Umbau neu ausgleichen (Bot-Zahl kann sich geaendert haben)
    this.bots.applyTeams(this.state, this.gameMode);

    this.state.round += 1;
    this.state.endless = this.endless;
    this.state.roundEndsAt = this.endless ? 0 : now + ROUND.lengthMs;

    this.broadcast('round-started', {
      seed: this.state.mapSeed,
      round: this.state.round,
    });

    console.log(`[GameRoom] Runde ${this.state.round} - ${describeWorld(this.openWorld)}`);
  }

  /**
   * Arena-Reset nach dem Siegerpodest.
   *
   * **Neue Welt, neue Runde.** Nach den 10 s Podest wird ein neuer `worldSeed`
   * gewuerfelt und die komplette Open World sauber neu aufgebaut
   * (`beginRound`): Gelaende, Festungen, Felsbogen, Truhen, NavGrid, Rapier-
   * Collider, Explosiv-Faesser - alles aus dem neuen Seed. Die alte Welt
   * inklusive ihrer Collider und Bauwerke verschwindet dabei vollstaendig.
   *
   * Clients erkennen den Wechsel an `state.worldSeed` und bauen Chunks,
   * Pflanzen, Schatten, Minimap und Entity-Caches ebenfalls neu auf.
   */
  private resetArena(): void {
    // Immer ein *anderer* Seed: sonst wuerde kein Client die Welt neu bauen.
    const seed = nextWorldSeed(this.state.worldSeed);
    this.state.winnerTitle = '';
    this.state.resetCountdown = 0;

    // Neue Welt + alle Spieler/Bots auf sichere Land-Positionen der neuen Map.
    // `beginRound` raeumt Bauteile, Projektile, Team-Pakete, Truhen und Punkte.
    this.beginRound(seed, true);

    this.broadcast('match-started', {
      round: this.state.round,
      seed: this.state.worldSeed,
      roundEndsAt: this.state.roundEndsAt,
    });

    console.log(
      `[GameRoom] Arena-Reset - Runde ${this.state.round} startet mit neuer Welt - ` +
        `${describeWorld(this.openWorld)}`
    );
  }

  public override onJoin(client: Client, options: JoinOptions = {}): void {
    this.joinedCount += 1;

    const spawn =
      this.map.spawnPoints[(this.joinedCount - 1) % this.map.spawnPoints.length] ?? {
        x: 0,
        z: 0,
      };

    const player = new Player();
    player.id = client.sessionId;
    player.name = sanitizePlayerName(options.name, this.joinedCount);
    player.color = PLAYER_COLORS[(this.joinedCount - 1) % PLAYER_COLORS.length] ?? PLAYER_COLORS[0]!;
    // Aussehen kommt vom Client; unbekannte Werte ersetzt der Normalisierer
    const look = normalizeSkinConfig({
      skinId: options.skinId,
      accentColor: options.accentColor,
      backpackId: options.backpackId,
    });
    player.skinId = look.skinId;
    player.accentColor = look.accentColor;
    player.backpackId = look.backpackId;
    player.abilityCooldownMs = backpackDefinition(look.backpackId).ability.cooldownMs;
    player.abilityCooldownEndsAt = 0;
    player.characterSkillCooldownUntil = 0;
    player.characterSkillCooldownMs = skillForPlayer(player).cooldownMs;
    // Plateau-Startpunkte tragen ihre Deckhoehe; Gelaende-Spawns nicht.
    const spawnY = spawn.y ?? groundHeightAt(this.terrain, spawn.x, spawn.z);
    player.x = spawn.x;
    player.y = spawnY;
    player.z = spawn.z;
    // Blick zur Arenamitte - niemand startet mit dem Gesicht zur Wand
    player.ry = Math.atan2(spawn.x, spawn.z);
    player.hp = PLAYER.maxHp;
    player.score = 0;
    player.alive = true;
    player.respawnAt = 0;
    player.shield = 0;
    player.maxShield = 100;
    player.endurance = ENDURANCE.max;
    player.isProne = false;
    player.isWeaponMounted = false;
    // Team-Wahl aus dem Startmenue (im FFA bleibt es bei "kein Team")
    player.team = this.chooseTeam(normalizeTeamChoice(options.team));

    this.state.players.set(client.sessionId, player);

    this.characterHandles.set(
      client.sessionId,
      this.physics!.createCharacter({
        x: player.x,
        z: player.z,
        feetY: spawnY + 0.05,
        ownerId: client.sessionId,
      })
    );

    const inventory = new WeaponInventory();
    // Munitions-Rucksack: 175 % Magazin ab dem ersten Schuss
    inventory.setAmmoMultiplier(backpackDefinition(look.backpackId).maxAmmoMultiplier);
    // Testmodus: alle Waffen von Anfang an in den Slots
    if (this.unlockAll) inventory.setLoadout(CARRY_WEAPONS, 'pistol');
    this.inventories.set(client.sessionId, inventory);
    this.syncWeaponState(player, inventory);
    this.motors.set(client.sessionId, new CharacterMotor(spawnY));

    // Neuer Mensch im Team: Bots der Gegenseite nachziehen, damit es fair bleibt
    this.bots.applyTeams(this.state, this.gameMode);

    // Nachzuegler waehrend des Siegerpodests sehen es sofort
    const ongoing = this.match.result;
    if (this.match.isEnded() && ongoing) {
      this.clients.getById(client.sessionId)?.send('match-ended', this.matchEndedPayload(ongoing));
    }

    const teamNote =
      this.gameMode === 'team' ? ` · ${teamName(normalizeTeamId(player.team))}` : '';
    console.log(
      `[GameRoom] ${player.name} betritt "${this.roomLabel}" ` +
        `(${this.humanCount()} Menschen, ${this.state.players.size}/${ROOM.maxClients} Plaetze)${teamNote}`
    );

    // Die Raumliste zeigt die neue Spielerzahl (auch fuer Nachzuegler im Browser)
    void this.publishMetadata();
  }

  public override onLeave(client: Client): void {
    const player = this.state.players.get(client.sessionId);
    this.state.players.delete(client.sessionId);
    this.inventories.delete(client.sessionId);

    const handle = this.characterHandles.get(client.sessionId);
    if (handle && this.physics) this.physics.removeCollider(handle.collider);
    this.characterHandles.delete(client.sessionId);
    this.motors.delete(client.sessionId);
    this.lastBuildAt.delete(client.sessionId);
    this.lastDamageAt.delete(client.sessionId);
    this.lastShotAt.delete(client.sessionId);
    this.lastHeavyShotAt.delete(client.sessionId);
    this.inputSprinting.delete(client.sessionId);
    this.inputZoom.delete(client.sessionId);
    this.selfHealAccumulator.delete(client.sessionId);
    this.cancelAutoSwitch(client.sessionId);
    this.lastDryFireAt.delete(client.sessionId);

    // Projektile des Spielers entfernen
    const orphaned: string[] = [];
    this.state.projectiles.forEach((projectile, key) => {
      if (projectile.ownerId === client.sessionId) orphaned.push(key);
    });
    for (const key of orphaned) this.state.projectiles.delete(key);

    // Ohne den Menschen verschiebt sich das Gleichgewicht - Bots nachziehen
    this.bots.applyTeams(this.state, this.gameMode);

    if (player) console.log(`[GameRoom] ${player.name} verlaesst "${this.roomLabel}"`);

    // Spielerzahl im Lobby-Browser nachziehen; ohne Menschen schlafen die Bots
    // (siehe `updateActivity`) und der Raum schliesst sich per `autoDispose`.
    void this.publishMetadata();
  }

  public override onDispose(): void {
    this.inventories.clear();
    this.building.clear();
    this.bots.removeAll(this.state);
    this.characterHandles.clear();
    this.pieceColliders.clear();
    this.motors.clear();
    this.lastBuildAt.clear();
    this.lastDamageAt.clear();
    this.lastShotAt.clear();
    this.lastHeavyShotAt.clear();
    this.inputSprinting.clear();
    this.inputZoom.clear();
    this.selfHealAccumulator.clear();
    for (const timer of this.autoSwitchTimers.values()) clearTimeout(timer);
    this.autoSwitchTimers.clear();
    this.lastDryFireAt.clear();
    this.nav.clear();
    this.pieceCountByOwner.clear();
    this.physics?.dispose();
    this.physics = null;
    console.log('[GameRoom] Raum geschlossen');
  }

  // --- Client-Nachrichten -------------------------------------------------
  private handleState(client: Client, message: PlayerStateMessage): void {
    const player = this.state.players.get(client.sessionId);
    if (!player || !player.alive) return;
    if (!message) return;

    if (isFiniteNumber(message.x)) player.x = clamp(message.x, -WORLD.halfSize, WORLD.halfSize);
    // Untergrenze: die Landschaft hat Senken bis etwa -1,4 m
    // Seegrund bis Gipfel: -18 .. 90 m. Die Welt ist 480 m gross und hat
    // Berge ueber 50 m - die alte Klemmung haette dort abgeschnitten.
    if (isFiniteNumber(message.y)) player.y = clamp(message.y, -18, 90);
    if (isFiniteNumber(message.z)) player.z = clamp(message.z, -WORLD.halfSize, WORLD.halfSize);
    if (isFiniteNumber(message.ry)) player.ry = message.ry;

    // Haltung und Eingaben: der Motor fuehrt die Liege-Stellung, die Karte
    // merkt sich Sprint/Zoom fuer den Ausdauer-Tick.
    const prone = message.prone === true;
    player.isProne = prone;
    this.inputSprinting.set(player.id, message.sprint === true);
    this.inputZoom.set(player.id, message.zoom === true);

    // Gleitschirm und Sprungpad sind Client-Wissen (er rechnet die Bewegung);
    // der Server merkt sie sich fuer die Fallregeln.
    if (!player.isBot) {
      const motor = this.motors.get(player.id);
      if (motor) {
        const now = Date.now();
        motor.setProne(prone);
        motor.setGliding(message.gliding === true);
        if (message.pad === true) motor.markJumpPad(now);

        player.isGliding = message.gliding === true;

        const landing = motor.update(player.y, now, this.isOnGround(player));
        if (landing) this.applyFallDamage(player, landing);
      }
    }

    // Der Server folgt der Clientposition mit einer echten Kapsel, damit
    // Projektil-Rayscasts und Kollisionen stimmen. Im Liegen ist sie flacher -
    // sonst waere die Figur weiter ein 1,8 m hohes Ziel.
    const handle = this.characterHandles.get(client.sessionId);
    if (handle && this.physics) {
      const targetHeight = prone ? MOVEMENT.prone.capsuleHeight : 1.8;
      const targetHalf = Math.max(0.05, (targetHeight - handle.radius * 2) / 2);
      if (Math.abs(handle.halfHeight - targetHalf) > 1e-3) {
        this.physics.setCharacterHeight(handle, targetHeight);
      }
      this.physics.setCharacterPosition(handle, player.x, player.y, player.z);
    }
  }

  private handleShoot(client: Client, message: ShootMessage): void {
    const player = this.state.players.get(client.sessionId);
    const inventory = this.inventories.get(client.sessionId);
    if (!player || !inventory || !player.alive) return;
    if (!message) return;
    // Waehrend des Siegerpodests faellt kein Schuss
    if (!this.match.isPlaying()) return;

    if (
      !isFiniteNumber(message.x) ||
      !isFiniteNumber(message.y) ||
      !isFiniteNumber(message.z) ||
      !isFiniteNumber(message.dx) ||
      !isFiniteNumber(message.dy) ||
      !isFiniteNumber(message.dz)
    ) {
      return;
    }

    const length = Math.hypot(message.dx, message.dy, message.dz);
    if (!Number.isFinite(length) || length < 0.0001) return;

    const now = Date.now();
    const origin = { x: message.x, y: message.y, z: message.z };
    const direction = {
      x: message.dx / length,
      y: message.dy / length,
      z: message.dz / length,
    };

    // Spitzhacke: kein Projektil, sondern ein kurzer Nahkampf-Raycast.
    if (inventory.current.stats.melee) {
      this.handleMelee(client, player, inventory, origin, direction, now);
      return;
    }

    const mounted = this.isMountedFor(player, inventory.currentId, message.zoom === true);
    const fired = inventory.tryFire(now, {
      origin,
      direction,
      ownerId: client.sessionId,
      color: player.color,
      zoom: message.zoom === true,
      mounted,
      prone: player.isProne,
      exhausted: isExhausted(player.endurance),
      spawn: (shot: ShotSpec) => this.spawnProjectile(client.sessionId, player, shot),
    });

    this.syncWeaponState(player, inventory);

    if (fired) {
      player.isWeaponMounted = mounted;
      if (isHeavyWeapon(inventory.currentId)) this.lastHeavyShotAt.set(player.id, now);
      this.cancelAutoSwitch(player.id);
      this.broadcast('weapon-fired', {
        id: client.sessionId,
        weaponId: inventory.currentId,
        ammo: inventory.ammo,
        reserveAmmo: inventory.reserve,
        isReloading: inventory.isReloading,
      });
      return;
    }

    // Ammo und Reserve leer: trockener Klick plus automatischer Wechsel.
    if (inventory.consumeDryFire()) this.reportDryFire(player, inventory, true);
  }

  /**
   * Nahkampf mit der Spitzhacke.
   *
   * Der kurze Strahl trifft Spieler, Bauteile, Truhen und Explosiv-Faesser.
   * Spieler bekommen 35, Strukturen 60 Schaden (Truhen sind nach 30 HP offen).
   */
  private handleMelee(
    client: Client,
    player: Player,
    inventory: WeaponInventory,
    origin: { x: number; y: number; z: number },
    direction: { x: number; y: number; z: number },
    now: number
  ): void {
    const stats = inventory.current.stats;
    const fired = inventory.tryFire(now, {
      origin,
      direction,
      ownerId: client.sessionId,
      color: player.color,
      spawn: () => {
        // Nahkampf erzeugt kein Projektil.
      },
    });
    this.syncWeaponState(player, inventory);
    if (!fired) return;

    const hit = this.physics?.raycast(origin, direction, stats.meleeRange, player.id) ?? null;
    if (hit) {
      const structureDamage = stats.structureDamage > 0 ? stats.structureDamage : stats.damage;

      if (hit.kind === 'player' && hit.ownerId) {
        const victim = this.state.players.get(hit.ownerId);
        if (victim) this.applyDamage(victim, player.id, stats.damage);
      } else if (hit.kind === 'piece' && hit.ownerId) {
        this.damagePieceById(hit.ownerId, structureDamage, player.id);
      } else if (hit.kind === 'crate' && hit.ownerId) {
        this.loot.damageChest(hit.ownerId, structureDamage, now);
      } else if (hit.kind === 'barrel' && hit.ownerId) {
        this.barrels?.damage(hit.ownerId, structureDamage, player.id);
      }
    }

    this.broadcast('weapon-fired', {
      id: client.sessionId,
      weaponId: inventory.currentId,
      ammo: inventory.ammo,
      reserveAmmo: inventory.reserve,
      isReloading: false,
    });
  }

  /**
   * Trockenklick melden und - nach 450 ms - auf eine Waffe mit Munition
   * wechseln. Mehrfachklicks im selben Moment werden gedrosselt.
   */
  private reportDryFire(player: Player, inventory: WeaponInventory, schedule: boolean): void {
    const now = Date.now();
    const last = this.lastDryFireAt.get(player.id) ?? 0;
    if (now - last >= 350) {
      this.lastDryFireAt.set(player.id, now);
      this.clients.getById(player.id)?.send('dry-fire', { weaponId: inventory.currentId });
    }
    if (schedule) this.scheduleAutoSwitch(player.id, inventory.currentId);
  }

  private scheduleAutoSwitch(playerId: string, emptyWeaponId: WeaponId): void {
    if (this.autoSwitchTimers.has(playerId)) return;

    const timer = setTimeout(() => {
      this.autoSwitchTimers.delete(playerId);

      const player = this.state.players.get(playerId);
      const inventory = this.inventoryFor(playerId);
      if (!player || !player.alive || !inventory) return;

      // Der Spieler hat inzwischen selbst gewechselt oder Munition gefunden.
      if (inventory.currentId !== emptyWeaponId) return;
      if (inventory.hasAmmo(emptyWeaponId)) return;

      const next = inventory.fallbackSlot();
      if (next === inventory.activeSlot) return;
      if (!inventory.switchToSlot(next, Date.now())) return;
      const nextId = inventory.currentId;
      // Falls die neue Waffe nur Reserve hat: direkt nachladen.
      if (inventory.ammo <= 0 && inventory.reserve > 0) inventory.reload(Date.now());

      this.syncWeaponState(player, inventory);
      this.clients.getById(playerId)?.send('weapon-auto-switched', {
        weaponId: nextId,
        reason: 'empty',
      });
    }, 450);
    timer.unref?.();
    this.autoSwitchTimers.set(playerId, timer);
  }

  private cancelAutoSwitch(playerId: string): void {
    const timer = this.autoSwitchTimers.get(playerId);
    if (timer) clearTimeout(timer);
    this.autoSwitchTimers.delete(playerId);
  }

  private handleSwitchWeapon(client: Client, message: SwitchWeaponMessage): void {
    const player = this.state.players.get(client.sessionId);
    const inventory = this.inventories.get(client.sessionId);
    if (!player || !inventory || !player.alive) return;
    if (!message || !isWeaponId(message.weaponId)) return;

    this.cancelAutoSwitch(player.id);
    if (inventory.switchTo(message.weaponId, Date.now())) {
      this.syncWeaponState(player, inventory);
      return;
    }

    // Testmodus: fehlende Waffen wandern in einen freien Slot (oder ersetzen
    // die Waffe in der Hand), damit ein Pruefskript jede Waffe ausprobieren kann.
    if (this.unlockAll && !inventory.has(message.weaponId)) {
      const free = inventory.pickup(message.weaponId, Date.now());
      if (!free.ok) {
        inventory.replaceSlot(
          inventory.activeSlot > 0 ? inventory.activeSlot : 1,
          message.weaponId,
          Date.now()
        );
      }
      this.syncWeaponState(player, inventory);
      return;
    }

    // Gesperrte Waffen gibt es nur ueber Truhen
    if (!player.isBot) client.send('weapon-locked', { weaponId: message.weaponId });
  }

  /** HUD-Tasten 1-5: direkt auf einen Slot wechseln. */
  private handleSwitchSlot(client: Client, message: SwitchSlotMessage): void {
    const player = this.state.players.get(client.sessionId);
    const inventory = this.inventories.get(client.sessionId);
    if (!player || !inventory || !player.alive) return;
    if (!message || !Number.isInteger(message.index)) return;

    this.cancelAutoSwitch(player.id);
    if (!inventory.switchToSlot(message.index, Date.now())) return;
    this.syncWeaponState(player, inventory);
  }

  /** E-Taste: Truhe in Reichweite oeffnen. */
  private handleInteract(client: Client): void {
    const player = this.state.players.get(client.sessionId);
    if (!player || !player.alive) return;

    const now = Date.now();
    if (this.loot.openNearbyChest({ x: player.x, y: player.y, z: player.z }, now)) return;

    // Volle Slots: E tauscht die Waffe in der Hand gegen die am Boden
    const inventory = this.inventories.get(client.sessionId);
    if (!inventory) return;

    const swapped = this.loot.swapNearestWeapon(player, inventory, now);
    if (swapped) {
      this.syncWeaponState(player, inventory);
      this.clients.getById(client.sessionId)?.send('weapon-swapped', {
        weaponId: swapped,
        droppedCount: 1,
      });
    }
  }

  /**
   * G-Taste: die Waffe in der Hand ablegen.
   *
   * Die Spitzhacke bleibt immer im Gepaeck; ohne Schusswaffe passiert nichts.
   * Die abgelegte Waffe liegt als `WeaponLoot` vor dem Spieler und traegt ihren
   * Munitionsstand mit - wer sie wieder aufhebt, hat genau so viel Munition.
   */
  private handleDropWeapon(client: Client): void {
    const player = this.state.players.get(client.sessionId);
    const inventory = this.inventories.get(client.sessionId);
    if (!player || !inventory || !player.alive) return;

    const now = Date.now();
    const dropped = inventory.dropActive(now);
    if (!dropped) {
      this.clients.getById(client.sessionId)?.send('weapon-drop-denied', { reason: 'pickaxe' });
      return;
    }

    this.cancelAutoSwitch(player.id);
    this.loot.dropWeapon(
      { x: player.x, y: player.y, z: player.z, ry: player.ry },
      dropped,
      now
    );
    this.syncWeaponState(player, inventory);

    this.clients.getById(client.sessionId)?.send('weapon-dropped', {
      weaponId: dropped.id,
      ammo: dropped.ammo,
      reserve: dropped.reserve,
      slot: dropped.slot,
    });
  }

  // --- Rucksack-Faehigkeiten ----------------------------------------------

  /**
   * F-Taste: aktive Faehigkeit des gewaehlten Rucksacks.
   *
   * Der Server ist die Wahrheit fuer Abklingzeiten und Wirkung - der Client
   * zeigt nur den Countdown an. Der Paragleiter hat keine aktive Faehigkeit;
   * seine Leertaste liegt komplett in der Bewegung des Clients, der Server
   * bekommt nur das `gliding`-Flag fuer den Fallschutz.
   */
  private handleAbility(client: Client): void {
    const player = this.state.players.get(client.sessionId);
    if (!player || !player.alive) return;

    const now = Date.now();
    const definition = backpackDefinition(player.backpackId);
    const ability = definition.ability;
    player.abilityCooldownMs = ability.cooldownMs;

    if (ability.passiveOnly) {
      this.clients.getById(client.sessionId)?.send('ability-denied', {
        reason: 'passiv',
        label: ability.label,
      });
      return;
    }

    if (now < player.abilityCooldownEndsAt) {
      this.clients.getById(client.sessionId)?.send('ability-denied', {
        reason: 'cooldown',
        remainingMs: player.abilityCooldownEndsAt - now,
      });
      return;
    }

    switch (ability.kind) {
      case 'drop_ammo':
        this.dropTeamPack(player, 'ammo', now);
        player.abilityCooldownEndsAt = now + ability.cooldownMs;
        break;

      case 'drop_build':
        this.dropTeamPack(player, 'build', now);
        player.abilityCooldownEndsAt = now + ability.cooldownMs;
        break;

      case 'heal': {
        const ally = this.findHealTarget(player);
        if (ally) {
          const amount = MEDIC_HEAL.allyAmount;
          ally.hp = Math.min(PLAYER.maxHp, ally.hp + amount);
          player.abilityCooldownEndsAt = now + ability.cooldownMs;
          // Team-Heilung ist Support: sie steht auf dem Siegerpodest.
          player.support += 1;

          this.broadcast('player-heal', {
            id: ally.id,
            hp: ally.hp,
            amount,
            byId: player.id,
            byName: player.name,
          });
          this.broadcast('medic-heal', {
            fromId: player.id,
            toId: ally.id,
            x: player.x,
            y: player.y + 1,
            z: player.z,
            amount,
          });
        } else {
          // Niemand in Reichweite: kleiner Selbst-Heilimpuls, kuerzere Pause
          const amount = MEDIC_HEAL.selfAmount;
          player.hp = Math.min(PLAYER.maxHp, player.hp + amount);
          player.abilityCooldownEndsAt = now + ability.fallbackCooldownMs;

          this.broadcast('player-heal', {
            id: player.id,
            hp: player.hp,
            amount,
            byId: player.id,
            byName: player.name,
          });
        }
        break;
      }

      default:
        return;
    }

    this.broadcast('ability-used', {
      id: player.id,
      name: player.name,
      kind: ability.kind,
      label: ability.label,
      cooldownMs: player.abilityCooldownEndsAt - now,
      x: player.x,
      y: player.y,
      z: player.z,
    });
  }

  // --- Charakter-Spezialangriff (Taste Q) ---------------------------------

  /**
   * Q-Taste: der Spezialangriff des gewaehlten Charakters.
   *
   * Wie bei [F] ist der Server die Wahrheit: er prueft Abklingzeit, Match-Phase
   * und Leben, setzt die Abklingzeit und meldet das Ergebnis an alle Clients
   * (`character_skill_fx`). Der Client zeigt nur HUD und Effekte.
   */
  private handleCharacterSkill(client: Client, message: CharacterSkillMessage): void {
    const player = this.state.players.get(client.sessionId);
    if (!player || !player.alive) return;

    const now = Date.now();
    const check = this.skills.check(player, now, { playing: this.match.isPlaying() });
    const skill = check.skill;

    // Die volle Laenge steht immer im Schema - der HUD-Balken stimmt so auch
    // nach einer Ablehnung.
    player.characterSkillCooldownMs = skill.cooldownMs;

    if (!check.ok) {
      this.clients.getById(client.sessionId)?.send('character-skill-denied', {
        reason: check.reason ?? 'cooldown',
        remainingMs: check.remainingMs,
        label: skill.label,
      });
      return;
    }

    player.characterSkillCooldownUntil = now + skill.cooldownMs;

    switch (skill.id) {
      case 'tactical_air_strike':
        this.castAirStrike(player, message, skill, now);
        return;
      case 'neon_shuriken_fan':
        this.castShurikenFan(player, skill);
        return;
      case 'seismic_slam':
        this.castSeismicSlam(player, skill);
        return;
      case 'emp_laser':
        this.castEmpLaser(player, message, skill, now);
        return;
      default:
        return;
    }
  }

  /**
   * Gemeinsamer Rahmen eines `character_skill_fx`-Ereignisses.
   *
   * Startpunkt ist die Brust des Werfers (nicht die Fuesse): von dort gehen
   * Shuriken, Laser und Markierung optisch aus.
   */
  private skillEventBase(
    player: Pick<Player, 'id' | 'name' | 'skinId' | 'team' | 'x' | 'y' | 'z'>,
    skill: SkillDefinition
  ): CharacterSkillEvent {
    return {
      type: skill.id,
      stage: 'cast',
      skinId: normalizeSkinId(player.skinId),
      byId: player.id,
      byName: player.name,
      team: normalizeTeamId(player.team),
      x: player.x,
      y: player.y + PLAYER.eyeHeight * 0.9,
      z: player.z,
      tx: player.x,
      ty: player.y,
      tz: player.z,
      radius: skill.radius,
      impulse: skill.impulse,
      warningMs: skill.warningMs,
      hits: [],
      pieces: [],
    };
  }

  /** Trefferbericht fuer das Broadcast-Event (nach dem Schaden gelesen). */
  private skillHit(victim: Player, damage: number, markedUntil = 0): SkillHitReport {
    return {
      id: victim.id,
      name: victim.name,
      x: victim.x,
      y: victim.y,
      z: victim.z,
      damage,
      hp: victim.hp,
      shield: victim.shield,
      markedUntil,
    };
  }

  /**
   * Ranger: Bodenpunkt markieren, drei Mikro-Raketen einplanen.
   *
   * Der Zielpunkt wird auf 35 m geklemmt und auf die Gelaendehoehe gelegt;
   * die Einschlaege selbst laufen ueber `updateCharacterSkills`.
   */
  private castAirStrike(
    player: Player,
    message: CharacterSkillMessage,
    skill: SkillDefinition,
    now: number
  ): void {
    const aim: SkillAim = { x: message.x, y: message.y, z: message.z };
    const plan = this.skills.planAirStrike(
      {
        id: player.id,
        name: player.name,
        skinId: player.skinId,
        x: player.x,
        y: player.y,
        z: player.z,
        ry: player.ry,
        team: normalizeTeamId(player.team),
      },
      aim,
      now,
      (x, z) => groundHeightAt(this.terrain, x, z)
    );

    const event = this.skillEventBase(player, skill);
    event.stage = 'warn';
    event.tx = plan.point.x;
    event.ty = plan.point.y;
    event.tz = plan.point.z;
    event.warningMs = plan.warnMs;
    this.broadcast('character_skill_fx', event);
  }

  /** Faellige Luftschlag-Einschlaege aus der Warteschlange abarbeiten. */
  private updateCharacterSkills(now: number): void {
    for (const impact of this.skills.update(now)) this.applyAirStrikeImpact(impact);
  }

  /**
   * Ein Einschlag des Luftschlags.
   *
   * Voller Schaden im 4-m-Radius (kein Splash-Abfall), Deckung schluckt ihn
   * wie bei jeder Explosion. Bauteile brechen, Fass-Ketten zuenden, Bots
   * fliegen - und alle Clients bekommen Ort und Treffer fuer Feuerball,
   * Schockwelle und Kamera-Shake.
   */
  private applyAirStrikeImpact(impact: AirStrikeImpact): void {
    const owner = this.state.players.get(impact.byId);
    const skill = SKILLS.tactical_air_strike;
    const origin = { x: impact.x, y: impact.y + 0.2, z: impact.z };
    const hits: SkillHitReport[] = [];

    const targets = filterSkillTargets(
      this.state.players.values(),
      origin,
      impact.radius,
      (victim) =>
        victim.id !== impact.byId &&
        victim.alive &&
        this.match.isPlaying() &&
        !this.isFriendlyFire(impact.byId, victim)
    );

    for (const victim of targets) {
      const targetY = victim.y + PLAYER.eyeHeight * 0.5;
      if (!explosionReaches(this.physics, origin, { x: victim.x, y: targetY, z: victim.z }, victim.id)) {
        continue;
      }
      this.applyDamage(victim, impact.byId, impact.damage, 'explosion');
      hits.push(this.skillHit(victim, impact.damage));
    }

    const pieces = this.damageStructuresInRadius(origin, impact.radius, skill, impact.byId);

    this.bots.applyExplosionImpulse(
      origin,
      impact.radius,
      EXPLOSION_FEEL.rocketPlayer * EXPLOSION_FEEL.botScale
    );
    this.barrels?.igniteNear(origin, impact.radius, impact.byId, 1);

    const event: CharacterSkillEvent = {
      type: skill.id,
      stage: 'impact',
      skinId: normalizeSkinId(owner?.skinId),
      byId: impact.byId,
      byName: owner?.name ?? 'Luftschlag',
      team: normalizeTeamId(owner?.team),
      x: impact.x,
      y: impact.y + 0.2,
      z: impact.z,
      tx: impact.x,
      ty: impact.y,
      tz: impact.z,
      radius: impact.radius,
      impulse: skill.impulse,
      warningMs: 0,
      impactIndex: impact.index,
      hits,
      pieces,
    };
    this.broadcast('character_skill_fx', event);
  }

  /** Cyber: drei Neon-Shuriken im engen Faecher. */
  private castShurikenFan(player: Player, skill: SkillDefinition): void {
    const rays = fanDirections(player.ry, skill.count, skill.spreadRad);
    for (const ray of rays) this.spawnSkillProjectile(player, ray, skill);

    const middle = rays[Math.floor(rays.length / 2)] ?? { x: 0, y: 0, z: -1 };
    const event = this.skillEventBase(player, skill);
    event.stage = 'cast';
    event.dx = middle.x;
    event.dy = middle.y;
    event.dz = middle.z;
    event.tx = player.x + middle.x * skill.range;
    event.ty = player.y + PLAYER.eyeHeight * 0.9;
    event.tz = player.z + middle.z * skill.range;
    event.rays = rays;
    this.broadcast('character_skill_fx', event);
  }

  /**
   * Eigenes Projektil fuer einen Spezialangriff.
   *
   * Kein Waffenpfad: die Shuriken haben keine Munition, keinen Schadensabfall
   * und keine Schwerkraft. `pierce: 1` laesst sie durch eine Holzwand fliegen
   * (60 % Restenergie, wie bei jedem Durchschlag).
   */
  private spawnSkillProjectile(
    player: Player,
    direction: { x: number; y: number; z: number },
    skill: SkillDefinition
  ): void {
    this.lastShotAt.set(player.id, Date.now());

    const projectile = new Projectile();
    projectile.ownerId = player.id;
    projectile.weaponId = SKILL_SHURIKEN_WEAPON_ID;
    projectile.color = player.color;
    projectile.damage = skill.damage;
    projectile.x = player.x;
    projectile.y = player.y + PLAYER.eyeHeight * 0.9;
    projectile.z = player.z;
    projectile.vx = direction.x * skill.projectileSpeed;
    projectile.vy = direction.y * skill.projectileSpeed;
    projectile.vz = direction.z * skill.projectileSpeed;
    projectile.kind = 'shuriken';
    projectile.gravityScale = 0;
    projectile.acceleration = 0;
    projectile.maxSpeed = skill.projectileSpeed;
    projectile.damageFalloffStart = 0;
    projectile.damageFalloffEnd = 0;
    projectile.damageFalloffMin = 1;
    projectile.distance = 0;
    projectile.explosionRadius = 0;
    projectile.pierce = 1;
    projectile.bornAt = Date.now();

    this.state.projectiles.set(String(this.nextProjectileId), projectile);
    this.nextProjectileId += 1;
  }

  /** Heavy: Schockwelle rund um den Panzer. */
  private castSeismicSlam(player: Player, skill: SkillDefinition): void {
    const origin = { x: player.x, y: player.y + 0.3, z: player.z };
    const hits: SkillHitReport[] = [];

    const targets = filterSkillTargets(
      this.state.players.values(),
      { x: player.x, y: player.y + PLAYER.eyeHeight * 0.5, z: player.z },
      skill.radius,
      (victim) =>
        victim.id !== player.id &&
        victim.alive &&
        this.match.isPlaying() &&
        !this.isFriendlyFire(player.id, victim)
    );

    for (const victim of targets) {
      this.applyDamage(victim, player.id, skill.damage, 'explosion');
      hits.push(this.skillHit(victim, skill.damage));
    }

    const pieces = this.damageStructuresInRadius(origin, skill.radius, skill, player.id);

    // Kraeftiger als eine Rakete: der Bodenschlag wirft hoch und weit.
    this.bots.applyExplosionImpulse(
      origin,
      skill.radius,
      EXPLOSION_FEEL.rocketPlayer * 1.6 * EXPLOSION_FEEL.botScale
    );
    this.barrels?.igniteNear(origin, skill.radius, player.id, 0);

    const event = this.skillEventBase(player, skill);
    event.stage = 'impact';
    event.x = origin.x;
    event.y = origin.y;
    event.z = origin.z;
    event.tx = origin.x;
    event.ty = player.y;
    event.tz = origin.z;
    event.hits = hits;
    event.pieces = pieces;
    this.broadcast('character_skill_fx', event);
  }

  /** Scout: sofortiger, piercender Ionen-Strahl mit Team-Markern. */
  private castEmpLaser(
    player: Player,
    message: CharacterSkillMessage,
    skill: SkillDefinition,
    now: number
  ): void {
    const direction = this.laserDirection(player, message);
    const origin = {
      x: player.x,
      y: player.y + PLAYER.eyeHeight * 0.9,
      z: player.z,
    };
    const trace = this.traceLaser(player.id, origin, direction, skill.range);

    const hits: SkillHitReport[] = [];
    const markedUntil = skill.revealMs > 0 ? now + skill.revealMs : 0;
    for (const hit of trace.hits) {
      if (hit.kind === 'player' && hit.ownerId) {
        const victim = this.state.players.get(hit.ownerId);
        if (!victim || !victim.alive || victim.id === player.id) continue;
        if (this.isFriendlyFire(player.id, victim)) continue;

        // Schild und Ruestung doppelt: der Laser brennt durch blaue Schilde.
        const amount = shieldAdjustedDamage(skill, victim);
        this.applyDamage(victim, player.id, amount, 'weapon');
        hits.push(this.skillHit(victim, amount, markedUntil));
        continue;
      }

      if (hit.kind === 'piece' && hit.ownerId) {
        this.damagePieceById(hit.ownerId, skill.structureDamage, player.id);
        continue;
      }

      if (hit.kind === 'barrel' && hit.ownerId) {
        this.barrels?.damage(hit.ownerId, skill.damage, player.id);
      }
    }

    const event = this.skillEventBase(player, skill);
    event.stage = 'beam';
    event.dx = direction.x;
    event.dy = direction.y;
    event.dz = direction.z;
    event.tx = trace.end.x;
    event.ty = trace.end.y;
    event.tz = trace.end.z;
    event.markedUntil = markedUntil;
    event.hits = hits;
    this.broadcast('character_skill_fx', event);
  }

  /** Blickrichtung des Lasers aus der Client-Meldung (sonst Blickachse). */
  private laserDirection(
    player: Player,
    message: CharacterSkillMessage
  ): { x: number; y: number; z: number } {
    const dx = message.dx ?? 0;
    const dy = message.dy ?? 0;
    const dz = message.dz ?? 0;
    const length = Math.hypot(dx, dy, dz);
    if (Number.isFinite(length) && length > 1e-4) {
      return { x: dx / length, y: dy / length, z: dz / length };
    }
    // yaw 0 = -Z (Spielkonvention)
    return { x: -Math.sin(player.ry), y: 0, z: -Math.cos(player.ry) };
  }

  /**
   * Strahl mit Durchschlag durch Figuren und Bauteile.
   *
   * `traceShot` stoppt an der ersten Figur - der EMP-Laser soll aber durch das
   * ganze Team schneiden. Deshalb setzt dieser Strahl hinter jedem Treffer neu
   * an (0,8 m hinter Figuren, 0,45 m hinter Bauteilen).
   */
  private traceLaser(
    ownerId: string,
    origin: { x: number; y: number; z: number },
    direction: { x: number; y: number; z: number },
    range: number
  ): {
    hits: Array<{ kind: string; ownerId: string | null; x: number; y: number; z: number }>;
    end: { x: number; y: number; z: number };
  } {
    const hits: Array<{ kind: string; ownerId: string | null; x: number; y: number; z: number }> = [];
    const end = {
      x: origin.x + direction.x * range,
      y: origin.y + direction.y * range,
      z: origin.z + direction.z * range,
    };
    if (!this.physics) return { hits, end };

    let point = { x: origin.x, y: origin.y, z: origin.z };
    let remaining = range;

    for (let step = 0; step < 32 && remaining > 0.05; step += 1) {
      const hit = this.physics.raycast(point, direction, remaining, ownerId);
      if (!hit) break;

      hits.push({ kind: hit.kind, ownerId: hit.ownerId, x: hit.x, y: hit.y, z: hit.z });
      end.x = hit.x;
      end.y = hit.y;
      end.z = hit.z;

      // Boden und Arena-Raender schlucken den Rest
      if (hit.kind !== 'player' && hit.kind !== 'piece') break;

      const offset = hit.kind === 'player' ? 0.8 : 0.45;
      remaining -= hit.distance + offset;
      point = {
        x: hit.x + direction.x * offset,
        y: hit.y + direction.y * offset,
        z: hit.z + direction.z * offset,
      };
    }

    return { hits, end };
  }

  /**
   * Strukturschaden im Radius (Bodenschlag, Luftschlag).
   *
   * Waende nehmen vollen Schaden, Boeden und Rampen die Haelfte - sonst
   * reisst der Panzer seinem Team den Boden unter den Fuessen weg.
   */
  private damageStructuresInRadius(
    origin: { x: number; y: number; z: number },
    radius: number,
    skill: SkillDefinition,
    byId: string
  ): string[] {
    if (skill.structureDamage <= 0) return [];

    const affected: string[] = [];
    for (const piece of [...this.building.all]) {
      const bounds = pieceBounds(piece, piece.config);
      if (distanceToBounds(bounds, origin) > radius) continue;

      const amount = structureDamageFor(skill, piece.type);
      if (amount <= 0) continue;

      this.damagePieceById(piece.id, amount, byId);
      affected.push(piece.id);
    }

    return affected;
  }

  /** Naechster verletzter Teamkamerad im Sani-Radius (ohne sich selbst). */
  private findHealTarget(medic: Player): Player | null {
    if (this.gameMode !== 'team') return null;

    let best: Player | null = null;
    let bestDistance: number = MEDIC_HEAL.allyRadius;

    this.state.players.forEach((player) => {
      if (player.id === medic.id) return;
      if (!player.alive || player.hp >= PLAYER.maxHp) return;
      if (!isFriendly(normalizeTeamId(medic.team), normalizeTeamId(player.team))) return;

      const distance = Math.hypot(player.x - medic.x, player.y - medic.y, player.z - medic.z);
      if (distance > bestDistance) return;

      best = player;
      bestDistance = distance;
    });

    return best;
  }

  /**
   * Munitions- oder Baupaket vor dem Spieler ablegen.
   *
   * Hoechstens ein aktives Paket pro Spieler: das alte verschwindet, sobald
   * ein neues geworfen wird. So bleibt die Faehigkeit eine Entscheidung.
   */
  private dropTeamPack(player: Player, kind: 'ammo' | 'build', now: number): void {
    for (const [id, pack] of [...this.state.teamPacks]) {
      if (pack.ownerId === player.id) this.state.teamPacks.delete(id);
    }

    // Blickrichtung: yaw 0 = -Z (Spielkonvention)
    const forwardX = -Math.sin(player.ry);
    const forwardZ = -Math.cos(player.ry);

    const pack = new TeamPack();
    pack.id = `pack-${this.nextPackId++}`;
    pack.kind = kind;
    pack.ownerId = player.id;
    pack.team = normalizeTeamId(player.team);
    pack.x = player.x + forwardX * PACK_DROP.forwardDistance;
    // Auf dem Boden landen, nicht in der Luft haengen: Gelaendehoehe oder die
    // Standhoehe des Werfers (Plateaus liegen ueber dem Gelaende).
    pack.y = Math.max(this.terrain.getHeightAt(pack.x, pack.z), player.y);
    pack.z = player.z + forwardZ * PACK_DROP.forwardDistance;
    pack.radius = PACK_DROP.radius;
    pack.expiresAt = now + PACK_DROP.lifetimeMs;
    pack.armedAt = now + PACK_DROP.armDelayMs;

    this.state.teamPacks.set(pack.id, pack);
  }

  /**
   * Abgeworfene Pakete: Ablauf und Aufheben.
   *
   * Im Teammodus nimmt nur das eigene Team, im FFA jeder - dort gibt es keine
   * Teamkameraden, ein "Team-Paket" waere sonst wirkungslos.
   */
  private updateTeamPacks(now: number): void {
    const done: string[] = [];

    this.state.teamPacks.forEach((pack, key) => {
      if (now >= pack.expiresAt) {
        done.push(key);
        return;
      }
      if (now < pack.armedAt) return;

      let taker: Player | null = null;

      this.state.players.forEach((player) => {
        if (taker || !player.alive) return;
        if (!this.isPackForAllies(pack.ownerId, player)) return;

        const distance = Math.hypot(player.x - pack.x, player.y - pack.y, player.z - pack.z);
        if (distance <= (pack.radius || PACK_DROP.radius)) taker = player;
      });

      if (!taker) return;
      const recipient: Player = taker;

      let label = 'Team-Paket';
      if (pack.kind === 'ammo') {
        const inventory = this.inventoryFor(recipient.id);
        inventory?.addAmmoFraction(PACK_DROP.ammoFraction);
        label = '+50 % Munition';
      } else {
        recipient.buildBuffEndsAt = now + PACK_DROP.buildBuffMs;
        label = 'Bau-Buff 15 s';
      }

      done.push(key);
      // Der Werfer bekommt den Support-Punkt, nicht der Aufheber.
      if (pack.ownerId !== recipient.id) {
        const owner = this.state.players.get(pack.ownerId);
        if (owner) owner.support += 1;
      }
      this.broadcast('team-pack-picked', {
        packId: pack.id,
        kind: pack.kind,
        playerId: recipient.id,
        playerName: recipient.name,
        label,
      });
    });

    for (const key of done) this.state.teamPacks.delete(key);
  }

  /** Darf dieser Spieler das Paket aufheben? */
  private isPackForAllies(ownerId: string, player: Player): boolean {
    if (this.gameMode !== 'team') return true;

    const owner = this.state.players.get(ownerId);
    if (!owner) return true;
    return isFriendly(normalizeTeamId(owner.team), normalizeTeamId(player.team));
  }

  /**
   * Steht die Figur auf festem Boden?
   *
   * Ein kurzer Strahl von der Huefte nach unten (0,5 m) beantwortet das mit
   * der echten Physik - Rampen, Treppen, gebaute Boeden und Plateaus inklusive.
   * Noetig, weil die Clientposition zwar sinkt, wenn man eine Rampe
   * herunterlaeuft, das aber kein Sturz ist.
   */
  private isOnGround(player: Player): boolean {
    if (!this.physics) return true;

    const hit = this.physics.raycast(
      { x: player.x, y: player.y + 0.25, z: player.z },
      { x: 0, y: -1, z: 0 },
      0.5,
      player.id
    );

    return hit !== null;
  }

  /**
   * Fallschaden anwenden - die Regeln stehen in `shared/customization/FallDamage.ts`.
   *
   * Team-Gleiter: traegt ein **anderes** lebendes Teammitglied einen
   * Paragleiter, steigt die sichere Hoehe auf 11 m und der Rest wird halbiert.
   */
  private applyFallDamage(player: Player, landing: FallEvent | null): void {
    if (!landing) return;

    const teamGlider =
      this.gameMode === 'team' &&
      teamHasGliderCarrier(this.state.players.values(), player.team, player.id);

    const result = resolveFallLanding({
      fallDistance: landing.fallDistance,
      gliderUsed: landing.gliderUsed,
      jumpPadFlight: landing.jumpPadFlight,
      landedInWater: landing.landingY <= OPEN_WORLD.waterLevel,
      floorBuiltBelow: landing.floorBuiltBelow,
      teamHasGlider: teamGlider,
    });

    if (result.damage <= 0) {
      // Sanft gelandet: der Client loest nur die Landestaub-Wolke aus
      if (result.exempt === 'glider' || result.exempt === 'built_floor') {
        this.broadcast('fall-landed', {
          id: player.id,
          fallDistance: Math.round(result.fallDistance * 10) / 10,
          exempt: result.exempt,
        });
      }
      return;
    }

    // Sturz ohne Schuetzen: die Ursache reist mit, damit nie "Unbekannt" steht
    this.applyDamage(player, '', result.damage, 'fall');
    this.broadcast('fall-damage', {
      id: player.id,
      damage: result.damage,
      fallDistance: Math.round(result.fallDistance * 10) / 10,
      safeHeight: result.safeHeight,
    });
  }

  /** Schwierigkeit der KI umstellen - gilt sofort fuer alle Bots. */
  private handleSetDifficulty(client: Client, message: SetDifficultyMessage): void {
    if (!this.state.players.has(client.sessionId)) return;
    if (!message || !isBotDifficultyId(message.difficulty)) return;
    if (!this.bots.setDifficulty(message.difficulty)) return;

    this.state.difficulty = message.difficulty;
    const preset = getBotDifficulty(message.difficulty);

    this.broadcast('difficulty-changed', {
      id: preset.id,
      name: preset.name,
      byId: client.sessionId,
    });
  }

  /**
   * Bot-Zahl setzen: fehlende kommen dazu, ueberzaehlige gehen.
   *
   * Im Heimnetz darf das jeder im Raum - die Zahl steht danach im Zustand und
   * wird als Ereignis gemeldet, damit alle Clients sie anzeigen koennen.
   */
  private handleSetBots(client: Client, message: SetBotsMessage): void {
    if (!this.state.players.has(client.sessionId)) return;
    if (!message || !isFiniteNumber(message.count)) return;

    const count = Math.max(0, Math.min(24, Math.floor(message.count)));
    const actual = this.bots.setCount(this.state, count, this.map.botSpawns, this.physics);
    if (actual === this.state.bots) return;

    this.state.bots = actual;
    // Neue Bots muessen noch ins Team - sonst stehen sie im Teammodus ohne Farbe da
    this.bots.applyTeams(this.state, this.gameMode);
    this.broadcast('bots-changed', { count: actual, byId: client.sessionId });
    console.log(`[GameRoom] Bot-Zahl auf ${actual} gesetzt (${client.sessionId})`);
  }

  /**
   * Endlosmodus schalten.
   *
   * Aus heisst: die laufende Runde bekommt wieder ein Zeitlimit ab jetzt. An
   * heisst: `roundEndsAt = 0` - der Timer ist aus, nichts wuerfelt die Karte
   * von selbst neu. Eine neue Runde per `new-round` geht weiterhin.
   */
  private handleSetEndless(client: Client, message: SetEndlessMessage): void {
    if (!this.state.players.has(client.sessionId)) return;
    if (!message || typeof message.endless !== 'boolean') return;

    this.endless = message.endless;
    this.state.endless = message.endless;
    this.state.roundEndsAt = message.endless ? 0 : Date.now() + ROUND.lengthMs;

    this.broadcast('round-mode-changed', {
      endless: message.endless,
      roundEndsAt: this.state.roundEndsAt,
      byId: client.sessionId,
    });

    console.log(
      `[GameRoom] ${message.endless ? 'Endlosmodus an' : `Runde endet in ${ROUND.lengthMs / 1000} s`} (${client.sessionId})`
    );

    // Der Lobby-Browser zeigt "Endlos" im Badge mit
    void this.publishMetadata();
  }

  /**
   * Freundschutz umschalten.
   *
   * Die Regel greift in `isFriendlyFire` fuer Kugeln, Explosionen und
   * Faesser - hier wird nur der Schalter gesetzt und allen gemeldet.
   */
  private handleSetFriendlyFire(client: Client, message: SetFriendlyFireMessage): void {
    if (!this.state.players.has(client.sessionId)) return;
    if (!message || typeof message.friendlyFire !== 'boolean') return;

    this.friendlyFire = message.friendlyFire;
    this.state.friendlyFire = message.friendlyFire;

    this.broadcast('friendly-fire-changed', {
      friendlyFire: message.friendlyFire,
      byId: client.sessionId,
    });

    console.log(
      `[GameRoom] Friendly Fire ${message.friendlyFire ? 'an' : 'aus'} (${client.sessionId})`
    );

    // Der Lobby-Browser zeigt den Schalter im Raum-Eintrag
    void this.publishMetadata();
  }

  /** Baut ein Bauteil, wenn das Rasterfeld frei ist. */
  private handleBuild(client: Client, message: BuildRequest): void {
    const player = this.state.players.get(client.sessionId);
    if (!player || !player.alive) return;
    if (!message) return;

    // Waehrend des Siegerpodests wird nicht gebaut
    if (!this.match.isPlaying()) {
      this.clients.getById(client.sessionId)?.send('build-rejected', { reason: 'runde-beendet' });
      return;
    }

    // Bau-Takt: normal 180 ms, mit Baupaket-Buff rund 100 ms. Turbo-Bau
    // (gehaltene rechte Maustaste) laeuft fest im 85-ms-Takt und darf nicht an
    // der normalen Bremse haengen - sonst wuerde jeder zweite Auftrag verworfen.
    const now = Date.now();
    const buffed = now < player.buildBuffEndsAt;
    const turbo = message.turbo === true;
    const interval = turbo
      ? Math.min(buildIntervalMs(buffed), TURBO_BUILD_INTERVAL_MS)
      : buildIntervalMs(buffed);
    const last = this.lastBuildAt.get(player.id) ?? 0;
    // Kleine Toleranz nur beim Turbo: der Client taktet selbst, Jitter soll
    // nicht als Bremse wirken. Einzelklicks bleiben auf dem harten Takt.
    const grace = turbo ? BUILD_INTERVAL_TOLERANCE_MS : 0;
    if (now - last < interval - grace) {
      this.clients.getById(client.sessionId)?.send('build-rejected', { reason: 'cooldown' });
      return;
    }
    this.lastBuildAt.set(player.id, now);

    const rejection = this.placePiece(client.sessionId, {
      type: message.type,
      gridX: message.gridX,
      gridY: message.gridY,
      gridZ: message.gridZ,
      rotationY: message.rotationY,
      aim: this.buildAimFor(player, message) ?? undefined,
    });
    if (rejection === null) return;

    const socket = this.clients.getById(client.sessionId);
    socket?.send('build-rejected', { reason: rejection });
  }

  /**
   * Blickdaten einer Baunachricht pruefen.
   *
   * Der Client rechnet mit seiner vorausberechneten Position; solange die nah an
   * der Serversicht liegt, wird sie uebernommen - dann ist das gebaute Feld exakt
   * das der Vorschau. Weicht sie weit ab, gilt die Serverposition.
   */
  private buildAimFor(player: Player, message: BuildRequest): BuildAim | null {
    const aim = normalizeBuildAim(message.aim);
    if (!aim) return null;

    return alignBuildAim(aim, { x: player.x, y: player.y, z: player.z });
  }

  /**
   * Platziert ein Bauteil in Schema UND Physik.
   * Gibt null bei Erfolg zurueck, sonst den Ablehnungsgrund.
   * Genutzt von Spielern (Nachricht 'build') und von Bots (TURTLE/FORTIFY).
   */
  private placePiece(ownerId: string, request: BuildRequest): BuildRejection | null {
    // Waehrend des Siegerpodests baut niemand - auch die Bots nicht.
    if (!this.match.isPlaying()) return 'runde-beendet';

    // Rucksack des Besitzers: Bau-Rucksack (+30 % HP, +2 m Reichweite) und
    // ein laufender Baupaket-Buff (+30 % HP) gelten fuer Menschen und Bots.
    const owner = this.state.players.get(ownerId);
    const buffed = owner ? Date.now() < owner.buildBuffEndsAt : false;
    const result = this.building.place(ownerId, request, {
      maxHpMultiplier: owner ? buildHpMultiplier(owner.backpackId, buffed) : 1,
      aimDistance:
        BUILD_AIM_DISTANCE + (owner ? backpackDefinition(owner.backpackId).buildReachBonus : 0),
      // Verbindungs-Pruefung: nur an einem Stuetzpunkt bauen. Die Vorschau des
      // Clients rechnet mit derselben Funktion gruen/rot.
      requireSupport: true,
      // Kapseln aller lebenden Figuren: in niemanden hineinbauen
      bodies: this.buildCapsules(),
      // Steht der Bauende fest, ist die Anschlusszelle vor ihm immer baubar
      playerStand: owner
        ? {
            x: owner.x,
            z: owner.z,
            feetY: owner.y,
            grounded: this.isOnGround(owner),
          }
        : undefined,
      staticSupport: (gridX, gridY, gridZ, type) =>
        this.hasStaticSupport(gridX, gridY, gridZ, type),
    });
    if (!result.ok || !result.piece) return result.reason ?? 'ungueltig';

    const data = result.piece.toSchemaData();

    const schema = new BuildingPieceSchema();
    schema.id = data.id;
    schema.type = data.type;
    schema.gridX = data.gridX;
    schema.gridY = data.gridY;
    schema.gridZ = data.gridZ;
    schema.rotationY = data.rotationY;
    schema.baseY = data.baseY;
    schema.hp = data.hp;
    schema.maxHp = data.maxHp;
    schema.ownerId = data.ownerId;
    this.state.buildings.set(data.id, schema);

    // Wand blockiert ab sofort die Wegfindung (Boeden/Rampen nicht)
    this.nav.addPiece(data.id, data);
    this.pieceCountByOwner.set(data.ownerId, (this.pieceCountByOwner.get(data.ownerId) ?? 0) + 1);

    // Bauteil als echte 3D-Box in die Physik (Rampen korrekt gedreht)
    const collider = this.physics?.addBuildingPiece(data.id, result.piece, data.baseY);
    if (collider) this.pieceColliders.set(data.id, collider);

    // "Im Fall eine Bodenplatte unter dem Spieler gebaut": der Sturz endet
    // sanft, statt 12 Schaden pro Meter abzurechnen.
    this.markBuiltFloor(data);

    this.broadcast('build-placed', data);
    return null;
  }

  /**
   * Kapseln aller lebenden Figuren (Menschen und Bots).
   *
   * Damit baut niemand eine Bodenplatte in einen Koerper oder direkt ueber
   * einen Kopf - genau so klemmt man sich sonst selbst fest.
   */
  private buildCapsules(): Array<{ x: number; feetY: number; z: number; height: number }> {
    const bodies: Array<{ x: number; feetY: number; z: number; height: number }> = [];

    for (const player of this.state.players.values()) {
      if (!player.alive) continue;
      bodies.push({
        x: player.x,
        feetY: player.y,
        z: player.z,
        height: player.isProne ? MOVEMENT.prone.capsuleHeight : 1.8,
      });
    }

    return bodies;
  }

  /**
   * Statisches Bauwerk unter einem Rasterfeld?
   *
   * Decks, Mauern und Kisten der Karte stehen nicht im Bau-System - deshalb
   * fragt der Raum seine Physik: ein kurzer Strahl durch die Zellsaeule, der
   * auf Gelaende oder ein Bauwerk trifft, traegt das Bauteil. Bauteile selbst
   * und Figuren zaehlen nicht, die deckt die Nachbarschaftspruefung ab.
   */
  private hasStaticSupport(
    gridX: number,
    gridY: number,
    gridZ: number,
    _type: BuildPieceType
  ): boolean {
    const physics = this.physics;
    if (!physics) return false;

    const base = gridY * GRID_HEIGHT;
    // Grosszuegig wie im Client: Feldmitte plus Ring 0,9 m ausserhalb der
    // Feldkante, Strahl 0,9 m laenger nach unten - fuer Karten-Decks, deren
    // Kante nicht auf der Rasterlinie liegt.
    for (const point of supportProbePoints(gridX, gridZ)) {
      const hit = physics.raycast(
        { x: point.x, y: base + GRID_HEIGHT - 0.3, z: point.z },
        { x: 0, y: -1, z: 0 },
        GRID_HEIGHT + 1.2 + SUPPORT_OVERLAP_TOLERANCE
      );

      if (!hit) continue;
      if (hit.kind === 'piece' || hit.kind === 'player' || hit.kind === 'barrel') continue;
      return true;
    }

    return false;
  }

  /**
   * Wurde eine Bodenplatte unter einer fallenden Figur gebaut?
   *
   * Geprueft wird nur das Feld der Platte: horizontal innerhalb einer halben
   * Zelle, senkrecht zwischen Plattenoberkante und vier Metern darueber.
   */
  private markBuiltFloor(piece: {
    type: string;
    gridX: number;
    gridY: number;
    gridZ: number;
    baseY: number;
  }): void {
    if (piece.type !== 'floor') return;

    const centerX = gridCenter(piece.gridX);
    const centerZ = gridCenter(piece.gridZ);
    const topY = piece.baseY + gridBase(piece.gridY) + 0.3;

    this.state.players.forEach((player) => {
      if (player.isBot || !player.alive) return;
      if (Math.abs(player.x - centerX) > 2.2 || Math.abs(player.z - centerZ) > 2.2) return;
      if (player.y < topY - 1.5 || player.y > topY + 4) return;

      this.motors.get(player.id)?.markFloorBuilt();
    });
  }

  private handleReload(client: Client): void {
    const player = this.state.players.get(client.sessionId);
    const inventory = this.inventories.get(client.sessionId);
    if (!player || !inventory || !player.alive) return;

    this.cancelAutoSwitch(player.id);
    const reloaded = inventory.reload(Date.now());
    if (
      !reloaded &&
      !inventory.current.stats.infiniteAmmo &&
      inventory.ammo <= 0 &&
      inventory.reserve <= 0
    ) {
      this.reportDryFire(player, inventory, false);
    }
    this.syncWeaponState(player, inventory);
  }

  /** Munition und Waffenzustand in das Schema schreiben (Clients lesen es dort). */
  private syncWeaponState(player: Player, inventory: WeaponInventory): void {
    // Slots, aktiver Slot und Maske
    writeWeaponSlots(player, inventory);
    // Leere Hand (alles abgelegt): kein Waffenname im Schema, keine Munition.
    // Der Client zeigt dann "Keine Waffe" und laesst den Abzug stumm.
    if (inventory.isEmpty) {
      player.currentWeaponId = '';
      player.ammo = 0;
      player.reserveAmmo = 0;
      player.isReloading = false;
      player.reloadEndsAt = 0;
      player.heat = 0;
      player.isOverheated = false;
      return;
    }

    player.currentWeaponId = inventory.currentId;
    player.ammo = inventory.ammo;
    player.reserveAmmo = inventory.reserve;
    player.isReloading = inventory.isReloading;
    player.reloadEndsAt = inventory.reloadFinishedAt;
    player.heat = inventory.heat;
    player.isOverheated = inventory.isOverheated;
  }

  /** Waffeninventar eines Menschen oder Bots. */
  private inventoryFor(playerId: string): WeaponInventory | undefined {
    return this.inventories.get(playerId) ?? this.bots.getInventory(playerId);
  }

  private spawnProjectile(ownerId: string, owner: Player, shot: ShotSpec): void {
    // Ein Schuss reisst die Tarnung auf - auch bei Bots. `updateConcealment`
    // entscheidet daraus, ob die Figur wieder sichtbar wird.
    this.lastShotAt.set(ownerId, Date.now());

    const projectile = new Projectile();
    projectile.ownerId = ownerId;
    projectile.weaponId = owner.currentWeaponId;
    projectile.color = owner.color;
    projectile.damage = shot.damage;
    projectile.x = owner.x;
    projectile.y = owner.y + PLAYER.eyeHeight;
    projectile.z = owner.z;
    projectile.vx = shot.direction.x * shot.speed;
    projectile.vy = shot.direction.y * shot.speed;
    projectile.vz = shot.direction.z * shot.speed;
    projectile.kind = shot.kind;
    projectile.gravityScale = shot.gravityScale;
    projectile.acceleration = shot.acceleration;
    projectile.maxSpeed = shot.maxSpeed;
    projectile.damageFalloffStart = shot.damageFalloffStart;
    projectile.damageFalloffEnd = shot.damageFalloffEnd;
    projectile.damageFalloffMin = shot.damageFalloffMin;
    projectile.distance = 0;
    projectile.explosionRadius = shot.explosionRadius;
    projectile.pierce = shot.pierce;
    projectile.bornAt = Date.now();

    this.state.projectiles.set(String(this.nextProjectileId), projectile);
    this.nextProjectileId += 1;
  }

  // --- Simulation ---------------------------------------------------------
  private simulate(deltaSeconds: number): void {
    const now = Date.now();

    // Rundenwechsel zuerst: er tauscht Welt, Karte und Collider aus. Danach
    // darf in diesem Tick nichts mehr mit der alten Welt gerechnet werden.
    if (this.roundRequested) {
      this.roundRequested = false;
      this.beginRound(randomMapSeed(), true);
      return;
    }

    // Siegerpodest abgelaufen: kompletter Arena-Reset mit neuer Welt
    if (this.match.shouldReset(now)) {
      this.resetArena();
      return;
    }

    // Restzeit des Podests steht im Schema - Overlay und HUD lesen sie dort.
    // So stimmen alle Clients ueberein, auch wenn ein Ereignis verloren geht.
    if (this.match.isEnded()) {
      this.state.resetCountdown = Math.ceil(this.match.remainingMs(now) / 1000);
    }

    // Rundentimer nur, solange gespielt wird - waehrend des Podests steht die Uhr
    if (this.match.isPlaying() && this.state.roundEndsAt > 0 && now >= this.state.roundEndsAt) {
      this.beginRound(randomMapSeed(), true);
      return;
    }

    const physics = this.physics;
    const finished: string[] = [];

    // Tarnung: steht die Figur im hohen Gras und hat sie zwei Sekunden nicht
    // geschossen, verschwinden Namensschild und Lebensbalken fuer Gegner.
    this.updateConcealment(now);
    // Haltung und Ausdauer: Zweibein-Auflage messen, Verbrauch fortschreiben
    this.updateStance(now, deltaSeconds);

    // Angekuendigte Spezialangriffe (Luftschlag): faellige Einschlaege jetzt
    this.updateCharacterSkills(now);

    this.state.projectiles.forEach((projectile, key) => {
      if (now - projectile.bornAt > PROJECTILE.lifetimeMs) {
        finished.push(key);
        return;
      }

      // Jedes Projektil traegt seine eigene Ballistik: Schwerkraft, Zuendung, Deckel
      const velocity = { vx: projectile.vx, vy: projectile.vy, vz: projectile.vz };
      advanceVelocity(
        velocity,
        {
          gravityScale: projectile.gravityScale,
          acceleration: projectile.acceleration,
          maxSpeed: projectile.maxSpeed,
        },
        deltaSeconds
      );

      projectile.vx = velocity.vx;
      projectile.vy = velocity.vy;
      projectile.vz = velocity.vz;

      const speed = speedOf(velocity);
      const direction = directionOf(velocity);
      if (speed < 1e-3) {
        finished.push(key);
        return;
      }

      const step = Math.max(0.05, deltaSeconds * speed);

      // Strahl mit Durchschlag: trifft Waende, Rampen, Kisten und Figuren.
      // Schrot kommt durch bis zu einer Wand durch (60 % Restenergie).
      const trace = traceShot(
        physics,
        { x: projectile.x, y: projectile.y, z: projectile.z },
        direction,
        step,
        projectile.ownerId,
        projectile.distance,
        projectile.damage,
        {
          start: projectile.damageFalloffStart,
          end: projectile.damageFalloffEnd,
          min: projectile.damageFalloffMin,
        },
        projectile.pierce
      );

      projectile.x = trace.endPoint.x;
      projectile.y = trace.endPoint.y;
      projectile.z = trace.endPoint.z;
      projectile.distance = trace.travelled;

      for (const hit of trace.hits) {
        if (hit.kind === 'player' && hit.ownerId) {
          const victim = this.state.players.get(hit.ownerId);
          if (victim && victim.alive) {
            this.applyDamage(victim, projectile.ownerId, hit.damage);

            // Shuriken-Treffer: Funkenregen und Neon-Knacken bei allen Clients
            if (projectile.weaponId === SKILL_SHURIKEN_WEAPON_ID) {
              const shooter = this.state.players.get(projectile.ownerId);
              this.broadcast('character_skill_fx', {
                type: 'neon_shuriken_fan',
                stage: 'hit',
                skinId: normalizeSkinId(shooter?.skinId),
                byId: projectile.ownerId,
                byName: shooter?.name ?? 'Shuriken',
                team: normalizeTeamId(shooter?.team),
                x: hit.x,
                y: hit.y,
                z: hit.z,
                tx: victim.x,
                ty: victim.y,
                tz: victim.z,
                dx: projectile.vx,
                dy: projectile.vy,
                dz: projectile.vz,
                radius: 0,
                impulse: 0,
                warningMs: 0,
                hits: [this.skillHit(victim, hit.damage)],
              } satisfies CharacterSkillEvent);
            }
          }
          continue;
        }

        if (hit.kind === 'piece' && hit.ownerId) {
          this.damagePieceById(hit.ownerId, hit.damage, projectile.ownerId);
          continue;
        }

        // Explosiv-Fass: Treffer sammeln, bei 0 HP zuendet es
        if (hit.kind === 'barrel' && hit.ownerId) {
          this.barrels?.damage(hit.ownerId, hit.damage, projectile.ownerId);
          continue;
        }

        // Truhen stehen als Kisten in der Physik - Treffer oeffnen sie
        if (hit.kind === 'crate' && hit.ownerId) {
          this.loot.damageChest(hit.ownerId, hit.damage, now);
        }
      }

      if (trace.stopped) {
        finished.push(key);

        const lastHit = trace.hits[trace.hits.length - 1];
        const impactAt = this.lastImpactAt.get(projectile.ownerId) ?? 0;
        if (lastHit && now - impactAt > 30) {
          this.lastImpactAt.set(projectile.ownerId, now);

          // Aufprall melden: der Client zeichnet Funken an der Wand
          this.broadcast('projectile-impact', {
            x: lastHit.x,
            y: lastHit.y,
            z: lastHit.z,
            nx: lastHit.nx,
            ny: lastHit.ny,
            nz: lastHit.nz,
            kind: lastHit.kind,
            weaponId: projectile.weaponId,
            byId: projectile.ownerId,
          });
        }

        if (projectile.explosionRadius > 0 && lastHit) {
          this.explode(projectile, lastHit.x, lastHit.y, lastHit.z);
        }
      } else if (this.projectileLeftArena(projectile)) {
        finished.push(key);
      }
    });

    for (const key of finished) this.state.projectiles.delete(key);

    // Loot: Truhen-Timer, feste Spawns, Aufheben durch Spieler
    this.loot.update(now, this.state.players.values(), this.inventories, (payload) => {
      this.broadcast('loot-picked', payload);
    });

    // Abgeworfene Team-Pakete einsammeln und ablaufen lassen
    this.updateTeamPacks(now);

    // Sani-Rucksack: langsame Selbstheilung bis 50 HP, wenn 6 s kein Schaden kam
    this.updateSelfHeal(now, deltaSeconds);

    this.state.players.forEach((player) => {
      const inventory = this.inventoryFor(player.id);
      if (inventory && !player.isBot) {
        inventory.update(now);
        this.syncWeaponState(player, inventory);
      }

      if (player.alive) return;
      if (player.respawnAt === 0 || now < player.respawnAt) return;
      this.respawn(player);
    });

    // Interesse: nur Bots in der Naehe eines Menschen rechnen ihren
    // Zustandsautomaten. Der Rest schlaeft, bis jemand vorbeikommt.
    this.updateActivity(now);

    if (this.awakeBots.size > 0) {
      this.bots.update(now, deltaSeconds, {
        state: this.state,
        physics,
        nav: this.nav,
        ownedPieces: (botId) => this.pieceCountByOwner.get(botId) ?? 0,
        // Teamkameraden: Bots greifen sie nicht an und ballern nicht auf ihre
        // Deckung. Die ID kann ein Spieler **oder** ein Bauteil sein.
        teamOf: (id) => {
          const ownerId = this.state.buildings.get(id)?.ownerId ?? id;
          return normalizeTeamId(this.state.players.get(ownerId)?.team);
        },
        spawnProjectile: (ownerId, owner, shot) => this.spawnProjectile(ownerId, owner, shot),
        requestBuild: (botId, type, gridX, gridY, gridZ, rotationY) =>
          this.placePiece(botId, { type, gridX, gridY, gridZ, rotationY }) === null,
        awake: (botId) => this.awakeBots.has(botId),
      });
    }

    // Physik nur, wenn es etwas zu rechnen gibt: ohne Menschen im Raum und
    // ohne fliegende Projektile gibt es keinen Grund fuer einen Schritt.
    if (physics && this.physicsNeeded()) physics.step(deltaSeconds);

    // Fass-Transforms nach dem Physikschritt in das Schema spiegeln.
    this.barrels?.update();

    this.logStats(now);
  }

  /**
   * Interessen-Zonen der Bots.
   *
   * Ein Bot in der Naehe eines Menschen wird voll gerechnet. Weit entfernte
   * Bots bleiben stehen - ihre Schema-Werte aendern sich nicht, der Client
   * merkt keinen Unterschied, bis jemand in ihre Naehe kommt. Die Pruefung
   * laeuft mit 10 Hz, das reicht fuer einen Radius von 130 m spielend.
   */
  private updateActivity(now: number): void {
    if (now - this.lastActivityAt < WORLD_ACTIVITY.refreshMs) return;
    this.lastActivityAt = now;

    this.awakeBots.clear();

    const humans: Player[] = [];
    this.state.players.forEach((player) => {
      if (!player.isBot && player.alive) humans.push(player);
    });

    // Kein Mensch im Raum: alle Bots pausieren. Ihr Zustandsautomat, die
    // Sensorik und die Wegfindung stehen still, die Physik faellt in
    // `physicsNeeded()` ebenfalls aus. Der Raum selbst schliesst sich ueber
    // `autoDispose`, sobald der letzte Mensch gegangen ist - ein leerer
    // Lobby-Raum rechnet also nichts mehr.
    if (humans.length === 0) return;

    for (const bot of this.bots.controllers) {
      const player = bot.player;
      if (!player.alive) continue;

      if (this.allBotsActive) {
        this.awakeBots.add(player.id);
        continue;
      }

      const near = humans.some(
        (human) => Math.hypot(human.x - player.x, human.z - player.z) <= WORLD_ACTIVITY.botRadius
      );
      if (near) this.awakeBots.add(player.id);
    }
  }

  /** Muss die Physik in diesem Tick laufen? */
  private physicsNeeded(): boolean {
    if (this.awakeBots.size > 0) return true;
    if (this.state.projectiles.size > 0) return true;
    if (this.state.buildings.size > 0) return true;
    if ((this.barrels?.count ?? 0) > 0) return true;

    // Ohne Menschen ist eine Kapselbewegung nicht noetig - dann darf der
    // Schritt ausfallen (leerer Raum, nur schlafende Bots).
    let humans = 0;
    this.state.players.forEach((player) => {
      if (!player.isBot) humans += 1;
    });
    return humans > 0;
  }

  /**
   * Tarn-Zustand aller Figuren fortschreiben.
   *
   * Die Zonen und die Regel selbst liegen in `shared/` (`TallGrassField` +
   * `isConcealed`) - hier wird nur gelesen und ins Schema geschrieben. Damit
   * sehen Client und Server dieselbe Antwort, und ein Schuss macht die Figur
   * fuer zwei Sekunden wieder sichtbar.
   */
  private updateConcealment(now: number): void {
    this.state.players.forEach((player) => {
      if (!player.alive) {
        player.inTallGrass = false;
        player.concealed = false;
        return;
      }

      // Bewusst ueber die eigene Welt statt ueber den Modul-Zustand: mehrere
      // Raeume mit verschiedenen Seeds duerfen sich nicht ins Gehege kommen.
      const inGrass = this.openWorld.tallGrass.contains(player.x, player.z);
      player.inTallGrass = inGrass;
      // Im Liegen tarnt hohes Gras vollstaendig und sofort - die Halme stehen
      // dann ueber der ganzen Figur. Im Stehen gilt weiter die 2-s-Regel.
      player.concealed =
        (inGrass && player.isProne) ||
        isConcealed(inGrass, now, this.lastShotAt.get(player.id) ?? 0);
    });
  }

  /**
   * Haltung und Ausdauer aller Figuren fortschreiben.
   *
   * Der Server ist die Wahrheit: er misst pro Tick, ob die Waffe an einer
   * Kante auf Brusthoehe aufliegt, und rechnet daraus Ausdauer. Der Client
   * liest `isWeaponMounted` und `endurance` nur aus dem Schema.
   */
  private updateStance(now: number, deltaSeconds: number): void {
    this.state.players.forEach((player) => {
      if (player.isBot || !player.alive) {
        player.isWeaponMounted = false;
        return;
      }

      const inventory = this.inventories.get(player.id);
      const weaponId: WeaponId =
        inventory?.currentId ??
        (isWeaponId(player.currentWeaponId) ? player.currentWeaponId : 'pickaxe');
      const zoomed = this.inputZoom.get(player.id) === true;
      player.isWeaponMounted = this.isMountedFor(player, weaponId, zoomed);

      const supported = player.isProne || player.isWeaponMounted;
      const heavy = isHeavyWeapon(weaponId);
      const lastHeavy = this.lastHeavyShotAt.get(player.id) ?? 0;

      player.endurance = updateEndurance(player.endurance, deltaSeconds, {
        sprinting: this.inputSprinting.get(player.id) === true && !player.isProne,
        firingHeavy: heavy && now - lastHeavy <= 260,
        zoomingHeavy: heavy && zoomed,
        supported,
      });
    });
  }

  /**
   * Liegt die Waffe an einer Kante auf Brusthoehe? (Sniper/LMG)
   *
   * Ein kurzer Strahl vor der Brust misst Entfernung und Hoehe; die Regel
   * selbst steht in `shared/weapons/WeaponMount.ts`. Im Liegen braucht es
   * keinen Strahl - der Boden ist die Auflage.
   */
  private isMountedFor(player: Player, weaponId: WeaponId, zoomed: boolean): boolean {
    if (player.isProne) {
      return isWeaponMounted({ weaponId, prone: true, zoomed });
    }
    if (!zoomed) return false;

    return isWeaponMounted({
      weaponId,
      prone: false,
      zoomed,
      probe: this.probeMountSurface(player),
    });
  }

  /** Strahl vor der Brust: was steht in Reichweite, und in welcher Hoehe? */
  private probeMountSurface(player: Player): WallProbe | null {
    const physics = this.physics;
    if (!physics) return null;

    // Blickrichtung bei yaw 0 ist -Z (wie im Client).
    const direction = { x: -Math.sin(player.ry), y: 0, z: -Math.cos(player.ry) };
    let best: WallProbe | null = null;

    for (const height of WEAPON_MOUNT.probeHeights) {
      const origin = { x: player.x, y: player.y + height, z: player.z };
      const hit = physics.raycast(origin, direction, WEAPON_MOUNT.maxWallDistance, player.id);
      if (!hit) continue;

      const probe: WallProbe = {
        kind: hit.kind,
        distance: hit.distance,
        height: hit.y - player.y,
      };
      if (!isValidMountSurface(probe)) continue;
      if (!best || probe.distance < best.distance) best = probe;
    }

    return best;
  }

  /**
   * Langsame Selbstheilung des Sani-Rucksacks.
   *
   * Erst nach `delayMs` ohne Schaden, dann `hpPerSecond` bis zur Obergrenze
   * (`cap` = 50). Es wird nur gemeldet, wenn wirklich ein ganzer Punkt
   * dazukommt - sonst waeren das 30 Nachrichten pro Sekunde.
   */
  private updateSelfHeal(now: number, deltaSeconds: number): void {
    this.state.players.forEach((player) => {
      if (player.isBot || !player.alive) return;

      const selfHeal = backpackDefinition(player.backpackId).selfHeal;
      if (!selfHeal) {
        this.selfHealAccumulator.delete(player.id);
        return;
      }

      if (player.hp >= selfHeal.cap) {
        this.selfHealAccumulator.delete(player.id);
        return;
      }

      const lastDamage = this.lastDamageAt.get(player.id) ?? 0;
      if (now - lastDamage < selfHeal.delayMs) {
        this.selfHealAccumulator.set(player.id, 0);
        return;
      }

      const pending =
        (this.selfHealAccumulator.get(player.id) ?? 0) + selfHeal.hpPerSecond * deltaSeconds;
      const whole = Math.floor(pending);
      if (whole <= 0) {
        this.selfHealAccumulator.set(player.id, pending);
        return;
      }

      this.selfHealAccumulator.set(player.id, pending - whole);

      const before = player.hp;
      player.hp = Math.min(selfHeal.cap, player.hp + whole);
      if (player.hp === before) return;

      this.broadcast('player-heal', {
        id: player.id,
        hp: player.hp,
        amount: player.hp - before,
        byId: player.id,
        byName: player.name,
        passive: true,
      });
    });
  }

  /** Alle 10 s ein kurzer Blick auf die Last - ohne Log-Spam. */
  private logStats(now: number): void {
    if (now - this.lastStatsAt < WORLD_ACTIVITY.statsMs) return;
    this.lastStatsAt = now;

    let humans = 0;
    let bots = 0;
    this.state.players.forEach((player) => {
      if (player.isBot) bots += 1;
      else humans += 1;
    });

    console.log(
      `[GameRoom] ${ROOM.simulationHz} Hz · ${humans} Spieler · ` +
        `${this.awakeBots.size}/${bots} Bots aktiv · ` +
        `${this.state.projectiles.size} Projektile · ${this.physics?.colliderCount ?? 0} Collider`
    );
  }

  /** Bauteil per ID beschaedigen (Treffer kam aus einem Raycast). */
  private damagePieceById(pieceId: string, amount: number, shooterId: string): void {
    if (amount <= 0) return;

    const result = this.building.damageById(pieceId, amount);
    if (!result.damaged || !result.piece) return;

    if (!result.destroyed) {
      const schema = this.state.buildings.get(result.piece.id);
      if (schema) schema.hp = result.piece.hp;
      return;
    }

    // damageById hat das Bauteil bereits aus dem BuildingSystem entfernt
    this.removePieceEverywhere(result.piece.id, shooterId);
    this.collapseBuilding(shooterId);
  }

  /**
   * Bauteil sofort entfernen - Schema, NavGrid und Rapier-Collider.
   *
   * Ohne den Collider fallen Figuren, die auf einem zerschossenen Boden oder
   * einer Rampe standen, im naechsten Physikschritt herunter.
   */
  private destroyPieceById(pieceId: string, byId: string): void {
    if (!this.building.remove(pieceId)) return;
    this.removePieceEverywhere(pieceId, byId);
  }

  private removePieceEverywhere(pieceId: string, byId: string): void {
    const ownerId = this.state.buildings.get(pieceId)?.ownerId;
    this.state.buildings.delete(pieceId);

    if (ownerId) {
      const rest = (this.pieceCountByOwner.get(ownerId) ?? 0) - 1;
      if (rest > 0) this.pieceCountByOwner.set(ownerId, rest);
      else this.pieceCountByOwner.delete(ownerId);
    }

    // Zerstoertes Bauteil oeffnet den Weg sofort wieder
    this.nav.removePiece(pieceId);

    const collider = this.pieceColliders.get(pieceId);
    if (collider && this.physics) this.physics.removeCollider(collider);
    this.pieceColliders.delete(pieceId);

    this.broadcast('build-destroyed', { id: pieceId, byId });
  }

  /**
   * Druckwelle einer Rakete.
   *
   * Der direkte Treffer ist bereits abgerechnet; hier kommen Spieler und Bauteile
   * im Umkreis dazu. Clients bekommen das Ereignis fuer Kamerawackeln und Rauch.
   */
  private explode(projectile: Projectile, x: number, y: number, z: number): void {
    this.explodeAt({
      x,
      y,
      z,
      radius: projectile.explosionRadius,
      damage: projectile.damage,
      byId: projectile.ownerId,
      weaponId: projectile.weaponId,
      depth: 0,
      igniteBarrels: true,
    });
  }

  /** Fass-Explosion aus dem BarrelSystem (Kette bleibt dort). */
  private applyBarrelExplosion(blast: BarrelExplosion): void {
    this.explodeAt({
      x: blast.x,
      y: blast.y,
      z: blast.z,
      radius: blast.radius,
      damage: blast.damage,
      byId: blast.byId,
      weaponId: 'barrel',
      depth: blast.depth,
      igniteBarrels: false,
      barrelId: blast.id,
    });
  }

  /**
   * Gemeinsamer Explosionspfad fuer Raketen und Faesser.
   *
   * Spieler-Schaden, Deckungspruefung, Bauteil-Zerstoerung, Wegstoss der Bots
   * und - bei Raketen - die Zuendung von Faessern. Der Client bekommt ein
   * einziges `explosion`-Ereignis und wendet daraus seinen eigenen Rueckstoss
   * an (Rocket-Jump).
   */
  private explodeAt(options: {
    x: number;
    y: number;
    z: number;
    radius: number;
    damage: number;
    byId: string | null;
    weaponId: string;
    depth: number;
    igniteBarrels: boolean;
    barrelId?: string;
  }): void {
    const { x, y, z, radius, damage: base, byId, weaponId } = options;
    if (radius <= 0) return;

    this.broadcast('explosion', {
      x,
      y,
      z,
      radius,
      weaponId,
      byId,
      kind: weaponId === 'barrel' ? 'barrel' : 'rocket',
      barrelId: options.barrelId ?? null,
    });

    this.state.players.forEach((player) => {
      if (!player.alive) return;

      const targetY = player.y + PLAYER.eyeHeight * 0.5;
      const distance = Math.hypot(player.x - x, targetY - y, player.z - z);
      if (distance > radius) return;

      // Deckung schluckt die Druckwelle (die Wand selbst nimmt weiter Schaden)
      const target = { x: player.x, y: targetY, z: player.z };
      if (!explosionReaches(this.physics, { x, y, z }, target, player.id)) return;

      const hit = explosionDamageAt(base, distance, radius);
      if (hit < 1) return;

      // Ursache: Rakete oder Fass - beides mit dem Verursacher, falls bekannt
      this.applyDamage(player, byId ?? '', hit, weaponId === 'barrel' ? 'barrel' : 'explosion');
    });

    // Bots fliegen mit: echte Geschwindigkeitsaenderung statt nur Schaden.
    const botPower =
      weaponId === 'barrel' ? EXPLOSION_FEEL.barrelPlayer : EXPLOSION_FEEL.rocketPlayer;
    this.bots.applyExplosionImpulse({ x, y, z }, radius, botPower * EXPLOSION_FEEL.botScale);

    // Gebaute Bauteile im Radius verschwinden sofort - Waende, Boeden, Rampen.
    // Statische Arena-Kisten und der Boden sind keine Bauteile und bleiben stehen.
    let removedPiece = false;
    for (const piece of this.building.all) {
      const bounds = pieceBounds(piece, piece.config);
      if (distanceToBounds(bounds, { x, y, z }) > radius) continue;

      this.destroyPieceById(piece.id, byId ?? '');
      removedPiece = true;
    }

    if (removedPiece) this.collapseBuilding(byId ?? '');

    // Raketen zuenden Faesser in der Naehe; Fass-Ketten macht das BarrelSystem.
    if (options.igniteBarrels && this.barrels && options.depth < 3) {
      this.barrels.igniteNear({ x, y, z }, radius, byId, options.depth);
    }
  }

  /** Nach einem Verlust pruefen, ob die Struktur noch vom Boden getragen wird. */
  private collapseBuilding(byId: string): void {
    const collapsed = this.building.collapseUnsupported({
      // Teile auf Karten-Decks und -Bruecken sind auch ohne Weg bis Etage 0
      // getragen - sonst faellt eine Deck-Bebauung beim naechsten Treffer weg.
      staticSupportAt: (piece) =>
        this.hasStaticSupport(piece.gridX, piece.gridY, piece.gridZ, piece.type),
    });
    if (collapsed.length === 0) return;

    for (const piece of collapsed) this.removePieceEverywhere(piece.id, byId);

    this.broadcast('build-collapsed', {
      ids: collapsed.map((piece) => piece.id),
      byId,
    });
  }

  private projectileLeftArena(projectile: Projectile): boolean {
    return (
      Math.abs(projectile.x) > WORLD.halfSize ||
      Math.abs(projectile.z) > WORLD.halfSize ||
      // Seen liegen unter 0 - ein Schuss ins Wasser darf nicht verschwinden,
      // bevor er den Grund erreicht.
      projectile.y < OPEN_WORLD.lakeDepth - 6 ||
      projectile.y > PROJECTILE.maxHeight
    );
  }

  private applyDamage(
    victim: Player,
    shooterId: string,
    damage: number,
    cause: KillCause = 'weapon'
  ): void {
    if (!victim.alive) return;
    if (damage <= 0) return;
    // Waehrend des Siegerpodests zaehlt kein Schaden mehr
    if (!this.match.isPlaying()) return;

    // Freundschutz: im Teammodus kein Schaden unter Teamkameraden.
    // Hier laufen Kugeln, Explosionen und Explosiv-Faesser zusammen - ein
    // eigener Schuss auf sich selbst (Rocket-Jump) bleibt erlaubt.
    if (this.isFriendlyFire(shooterId, victim)) return;

    // Schild zuerst: erst was uebrig bleibt, geht an die Lebenspunkte
    const absorbed = Math.min(victim.shield, damage);
    victim.shield = Math.max(0, victim.shield - absorbed);
    victim.hp = Math.max(0, victim.hp - (damage - absorbed));
    // Sani-Selbstheilung wird durch jeden Treffer (auch Sturz) zurueckgesetzt
    this.lastDamageAt.set(victim.id, Date.now());
    this.selfHealAccumulator.set(victim.id, 0);

    if (victim.isBot) this.bots.notifyDamage(victim.id, Date.now());

    const shooter = this.state.players.get(shooterId);

    // Assist-Buchhaltung: wer das Opfer zuletzt getroffen hat, bekommt beim
    // Abschuss einen Support-Punkt (auch wenn ein anderer den Rest macht).
    if (shooter && shooter.id !== victim.id) {
      this.noteDamageContributor(victim.id, shooter.id, Date.now());
    }

    const byName = eliminationDisplayName({
      cause,
      victimId: victim.id,
      shooterId,
      shooterName: shooter?.name,
    });

    this.broadcast('player-hit', {
      id: victim.id,
      hp: victim.hp,
      shield: victim.shield,
      byId: shooterId,
      cause,
      // Ohne fremden Schuetzen steht hier die Ursache im Klartext ("Fallschaden")
      byName,
    });

    if (victim.hp > 0) return;

    victim.alive = false;
    victim.deaths += 1;
    victim.respawnAt = Date.now() + RESPAWN.delayMs;
    // Waffen gehen beim Tod verloren: zurueck bleibt nur die Spitzhacke.
    // Die Waffe in der Hand faellt vor dem Gefallenen auf den Boden - so kommt
    // eine Waffe auch ohne Truhe in die Runde ("bei besiegten Gegnern").
    const victimInventory = this.inventoryFor(victim.id);
    const now = Date.now();
    if (victimInventory) {
      const dropped = victimInventory.dropActive(now);
      if (dropped) {
        this.loot.dropWeapon(
          { x: victim.x, y: victim.y, z: victim.z, ry: victim.ry },
          dropped,
          now
        );
      }
      victimInventory.reset();
      if (this.unlockAll) victimInventory.setLoadout(CARRY_WEAPONS, 'pistol');
      this.syncWeaponState(victim, victimInventory);
    } else {
      victim.weaponMask = STARTER_WEAPON_MASK;
    }
    this.cancelAutoSwitch(victim.id);

    // Kleines Munitionspaket am Sterbeort: Nachschub nach langen Gefechten.
    this.loot.dropKillAmmo(victim.x, victim.y, victim.z, now);

    // Genau ein Punkt pro Elimination, nie fuer Eigenbeschuss
    if (shooter && shooter.id !== victim.id) {
      shooter.score += 1;
      this.scoreTeamKill(shooter);
      this.awardAssists(victim.id, shooter.id, Date.now());
    }

    // Siegbedingung: 15 Kills (FFA) bzw. 25 Team-Kills
    this.checkMatchEnd();

    this.broadcast('player-eliminated', {
      id: victim.id,
      name: victim.name,
      byId: shooterId,
      cause,
      // Nie "Unbekannt": entweder der Name oder die Ursache
      byName,
      respawnIn: RESPAWN.delayMs / 1000,
    });
  }

  private respawn(player: Player): void {
    this.cancelAutoSwitch(player.id);
    const spawn = randomSpawnFrom(player.isBot ? this.map.botSpawns : this.map.spawnPoints);
    const spawnY = spawn.y ?? groundHeightAt(this.terrain, spawn.x, spawn.z);

    player.x = spawn.x;
    player.y = spawnY;
    player.z = spawn.z;
    player.ry = Math.atan2(spawn.x, spawn.z);
    player.hp = PLAYER.maxHp;
    player.shield = 0;
    player.alive = true;
    player.respawnAt = 0;
    player.abilityCooldownEndsAt = 0;
    player.characterSkillCooldownUntil = 0;
    player.isGliding = false;
    player.buildBuffEndsAt = 0;
    player.endurance = ENDURANCE.max;
    player.isProne = false;
    player.isWeaponMounted = false;
    this.motors.set(player.id, new CharacterMotor(spawnY));
    this.lastDamageAt.delete(player.id);
    this.selfHealAccumulator.delete(player.id);

    const handle = this.characterHandles.get(player.id);
    if (handle && this.physics) {
      this.physics.setCharacterPosition(handle, spawn.x, spawnY + 0.05, spawn.z);
    }

    // Bots: Kapsel ebenfalls zuruecksetzen, damit sie nicht am Sterbeort bleibt
    this.bots.resetPosition(player.id);

    if (this.bots.onRespawn(player.id)) {
      // Bot: Waffe und Munition hat der BotManager zurueckgesetzt
    } else {
      const inventory = this.inventories.get(player.id);
      if (inventory) {
        inventory.reset();
        if (this.unlockAll) inventory.setLoadout(CARRY_WEAPONS, 'pistol');
        this.syncWeaponState(player, inventory);
      }
    }

    this.broadcast('player-respawned', {
      id: player.id,
      name: player.name,
      x: spawn.x,
      z: spawn.z,
      y: spawnY,
      hp: player.hp,
    });
  }

  private sanitizeName(name: unknown, fallbackNumber: number): string {
    return sanitizePlayerName(name, fallbackNumber);
  }
}



