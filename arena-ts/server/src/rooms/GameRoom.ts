import type {
  Client,
} from '@colyseus/core';
import {
  Room,
  ServerError,
} from '@colyseus/core';
import {
  ROOM,
  ROUND,
  WORLD,
} from '@arena/shared/config/GameConfig';
import {
  randomMapSeed,
} from '@arena/shared/map/MapGenerator';
import type {
  ArenaMap,
} from '@arena/shared/map/MapTemplates';
import {
  describeWorld,
  type OpenWorld,
} from '@arena/shared/world/WorldGenerator';
import {
  TerrainGenerator,
  groundHeightAt,
} from '@arena/shared/terrain/TerrainGenerator';
import {
  type FoliageInstance,
} from '@arena/shared/terrain/FoliageGenerator';
import {
  DEFAULT_DIFFICULTY,
  isBotDifficultyId,
} from '@arena/shared/ai/BotDifficulty';
import {
  DEFAULT_ROOM_NAME,
  hasRoomPassword,
  normalizeRoomPassword,
  passwordMatches,
  sanitizeRoomName,
} from '@arena/shared/lobby/RoomLobby';
import {
  normalizeGameMode,
  type GameModeId,
} from '@arena/shared/teams/TeamConfig';
import {
  GameState,
} from '../schema/GameState.ts';
import {
  BuildingSystem,
  type BuildRequest,
} from '../building/BuildingSystem.ts';
import {
  MatchManager,
  killLimitFor,
} from '../match/MatchManager.ts';
import {
  CharacterMotor,
} from '../rooms/CharacterMotor.ts';
import {
  BotManager,
} from '../ai/BotManager.ts';
import {
  NavGrid,
} from '../ai/NavGrid.ts';
import {
  PhysicsWorld,
  type CharacterHandle,
} from '@arena/shared/physics/PhysicsWorld';
import {
  WeaponInventory,
} from '../weapons/WeaponInventory.ts';
import {
  LootManager,
} from '../loot/LootManager.ts';
import {
  BarrelSystem,
} from '../world/BarrelSystem.ts';
import {
  CharacterSkillSystem,
} from '../skills/CharacterSkillSystem.ts';
import { PlayerStateMessage, ShootMessage, SwitchWeaponMessage, SwitchSlotMessage, CharacterSkillMessage, JoinOptions, ROOM_PASSWORD_ERROR_CODE, SetDifficultyMessage, SetBotsMessage, SetEndlessMessage, SetFriendlyFireMessage } from '../systems/RoomContracts.ts';
import { MessageRouter } from '../systems/MessageRouter.ts';
import { CombatSystem } from '../systems/CombatSystem.ts';
import { DamageSystem } from '../systems/DamageSystem.ts';
import { DestructionSystem } from '../systems/DestructionSystem.ts';
import { ActivitySystem } from '../systems/ActivitySystem.ts';
import { SkillProjectileSystem } from '../systems/SkillProjectileSystem.ts';
import { SkillSystem } from '../systems/SkillSystem.ts';
import { AbilitySystem } from '../systems/AbilitySystem.ts';
import { BuildPlacementSystem } from '../systems/BuildPlacementSystem.ts';
import { RoundSystem } from '../systems/RoundSystem.ts';
import { WorldSystem } from '../systems/WorldSystem.ts';
import { SkillLaserSystem } from '../systems/SkillLaserSystem.ts';
import { PlayerLifecycleSystem } from '../systems/PlayerLifecycleSystem.ts';
import { SimulationTickSystem } from '../systems/SimulationTickSystem.ts';
import { StanceSystem } from '../systems/StanceSystem.ts';
import { RoomInfoSystem } from '../systems/RoomInfoSystem.ts';

/**
 * GameRoom - die Spielregeln.
 *
 * Der Server ist die Wahrheit: Bewegung der Clients wird uebernommen, aber
 * Projektile, Treffer, Lebenspunkte und Respawn rechnet ausschliesslich der
 * Server. Die Fachlogik liegt in server/src/systems/*, hier bleibt die
 * Verdrahtung: Raum-Lifecycle, Zustand und die Systeme.
 */
export class GameRoom extends Room<GameState> {
  public readonly inventories = new Map<string, WeaponInventory>();
  public readonly building = new BuildingSystem();
  /** Begehbares Raster fuer die Bot-Navigation (Kisten, Bauwerke, Decks) */
  public readonly nav = new NavGrid(WORLD.halfSize);
  public readonly bots = new BotManager();
  /** Spezialangriffe (Taste Q): Abklingzeit-Gate und Vorwarnzeit des Luftschlags */
  public readonly skills = new CharacterSkillSystem();
  /** Aktuelle Karte (Seed-generiert) - Server und Client bauen identisch daraus */
  public map!: ArenaMap;
  /** Offene Welt der aktuellen Runde (Landschaft, Festungen, Sprungpads) */
  public openWorld!: OpenWorld;
  /** Landschaft der aktuellen Karte (Heightfield, Hoehen, Plateaus) */
  public terrain!: TerrainGenerator;
  /** Baeume, Felsen und Gras derselben Karte */
  public foliage: readonly FoliageInstance[] = [];
  public physics: PhysicsWorld | null = null;
  /** Explosiv-Faesser der aktuellen Runde (server-autoritative RigidBodies) */
  public barrels: BarrelSystem | null = null;
  public loot!: LootManager;
  public readonly characterHandles = new Map<string, CharacterHandle>();
  /** Fall-Zustand je Spieler (hoechster Punkt, Gleiter, Sprungpad, Bodenplatte) */
  public readonly motors = new Map<string, CharacterMotor>();
  /** Letzter Bauvorgang je Spieler (Bau-Takt, vom Baupaket verkuerzt) */
  public readonly lastBuildAt = new Map<string, number>();
  /** Letzter Schaden je Spieler (verzoegert die Sani-Selbstheilung) */
  public readonly lastDamageAt = new Map<string, number>();
  /** Letzter Schuss je Spieler - zwei Sekunden ohne Schuss = getarnt im Gras */
  public readonly lastShotAt = new Map<string, number>();
  /** Letzter Schuss mit einer schweren Waffe - treibt den Ausdauer-Verbrauch */
  public readonly lastHeavyShotAt = new Map<string, number>();
  /** Sprint- und Zoomwunsch aus der letzten Zustandsmeldung */
  public readonly inputSprinting = new Map<string, boolean>();
  public readonly inputZoom = new Map<string, boolean>();
  /** Aufgelaufene Sani-Heilung (Bruchstuecke von HP pro Tick) */
  public readonly selfHealAccumulator = new Map<string, number>();
  /** Ausstehender Auto-Wechsel nach einem Trockenklick (450 ms) */
  public readonly autoSwitchTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Drossel fuer Trockenklick-Ereignisse pro Spieler */
  public readonly lastDryFireAt = new Map<string, number>();
  public readonly pieceColliders = new Map<string, ReturnType<PhysicsWorld['addBuildingPiece']>>();
  /** Wie viele Bauteile jeder Besitzer gerade in der Welt hat (Bot-Bau-Deckel) */
  public readonly pieceCountByOwner = new Map<string, number>();
  /** Letzter Impact-Broadcast je Schuetze (Schrot erzeugt sonst 12 Decals) */
  public readonly lastImpactAt = new Map<string, number>();
  public nextProjectileId = 1;
  public nextPackId = 1;
  public joinedCount = 0;
  /** Testmodus: alle Waffen frei (Join-Option `unlockAll`) */
  public unlockAll = false;
  /** Testmodus: Interessen-Zonen der Bots aus (Join-Option `allBotsActive`) */
  public allBotsActive = false;
  /** Anzeigename des Raums (Lobby-Browser) */
  public roomLabel: string = DEFAULT_ROOM_NAME;
  /** Passwort des Raums; leer = offen. Bleibt serverintern. */
  public roomPassword = '';
  /** Endlosmodus: kein Rundentimer (`roundEndsAt` bleibt 0) */
  public endless = false;
  /** Freundschaden im Teammodus erlaubt (Standard: aus) */
  public friendlyFire = false;
  /** Aktueller Spielmodus (steht auch im Schema) */
  public gameMode: GameModeId = 'ffa';
  /** Runden-Loop: Siegbedingung, Siegerpodest (10 s) und Arena-Reset */
  public readonly match = new MatchManager();
  /** Eine neue Runde wurde angefordert - wird im naechsten Tick ausgefuehrt */
  public roundRequested = false;
  /** Bots in der Naehe eines Spielers - nur die rechnen ihren Zustandsautomaten */
  public readonly awakeBots = new Set<string>();
  /**
   * Letzte Schaeden je Opfer: Angreifer-ID -> Zeitstempel (ms).
   * Daraus werden beim Abschuss die Support-Punkte fuer Assists vergeben.
   */
  public readonly damageContributors = new Map<string, Map<string, number>>();
  public lastActivityAt = 0;
  public lastStatsAt = 0;

  public readonly router = new MessageRouter(this);
  public readonly combat = new CombatSystem(this);
  public readonly damage = new DamageSystem(this);
  public readonly destruction = new DestructionSystem(this);
  public readonly skillCasts = new SkillSystem(this);
  public readonly skillProjectiles = new SkillProjectileSystem(this);
  public readonly abilities = new AbilitySystem(this);
  public readonly buildPlacement = new BuildPlacementSystem(this);
  public readonly rounds = new RoundSystem(this);
  public readonly world = new WorldSystem(this);
  public readonly skillLaser = new SkillLaserSystem(this);
  public readonly lifecycle = new PlayerLifecycleSystem(this);
  public readonly tick = new SimulationTickSystem(this);
  public readonly activity = new ActivitySystem(this);
  public readonly stance = new StanceSystem(this);
  public readonly roomInfo = new RoomInfoSystem(this);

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

  /**
   * Colyseus ruft die Hooks am Raum selbst auf - die Arbeit macht das
   * PlayerLifecycleSystem (Spawn, Respawn, Start-Inventar).
   */
  public override onJoin(client: Client, options: JoinOptions = {}): void {
    this.lifecycle.onJoin(client, options);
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
    void this.roomInfo.publishMetadata();
    this.setPatchRate(1000 / ROOM.patchRateHz);
    this.setSimulationInterval((deltaMs) => this.tick.simulate(deltaMs / 1000), 1000 / ROOM.simulationHz);

    // Autoritative Physik: Rapier ist WASM und muss vor der Welt geladen sein
    await PhysicsWorld.initialize();

    // Karte wuerfeln (oder den Seed aus den Join-Optionen nehmen) und aufbauen.
    // Dieselben Funktionen baut der Client - Collider, Deckung und Truhen sind
    // damit auf beiden Seiten zwangslaeufig identisch.
    const seed = typeof options.seed === 'number' ? options.seed : randomMapSeed();
    this.world.rebuildWorld(seed);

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
      this.router.handleState(client, message);
    });

    this.onMessage('shoot', (client: Client, message: ShootMessage) => {
      this.combat.handleShoot(client, message);
    });

    this.onMessage('switch-weapon', (client: Client, message: SwitchWeaponMessage) => {
      this.router.handleSwitchWeapon(client, message);
    });

    // HUD-Tasten 1-5: der Slot ist die Identitaet (doppelte Waffen erlaubt)
    this.onMessage('switch-slot', (client: Client, message: SwitchSlotMessage) => {
      this.router.handleSwitchSlot(client, message);
    });

    this.onMessage('reload', (client: Client) => {
      this.combat.handleReload(client);
    });

    // G-Taste: Waffe in der Hand ablegen (landet als Loot vor dem Spieler)
    this.onMessage('drop-weapon', (client: Client) => {
      this.router.handleDropWeapon(client);
    });

    // F-Taste: aktive Rucksack-Faehigkeit
    this.onMessage('ability', (client: Client) => {
      this.abilities.handleAbility(client);
    });

    // Q: Spezialangriff des Charakters (siehe server/skills/CharacterSkillSystem.ts)
    this.onMessage('character-skill', (client: Client, message: CharacterSkillMessage = {}) => {
      this.skillCasts.handleCharacterSkill(client, message);
    });

    // Minigun vorwaermen (Rechtsklick), ohne einen Schuss auszuloesen
    this.onMessage('spin', (client: Client, message: { held?: boolean }) => {
      const inventory = this.inventories.get(client.sessionId);
      if (!inventory) return;
      inventory.setSpinHeld(message?.held === true, Date.now());
    });

    this.onMessage('build', (client: Client, message: BuildRequest) => {
      this.buildPlacement.handleBuild(client, message);
    });

    this.onMessage('set-difficulty', (client: Client, message: SetDifficultyMessage) => {
      this.router.handleSetDifficulty(client, message);
    });

    // Bot-Zahl zur Laufzeit - damit `?bots=` auch beim Beitritt in einen
    // bestehenden Raum wirkt.
    this.onMessage('set-bots', (client: Client, message: SetBotsMessage) => {
      this.router.handleSetBots(client, message);
    });

    // Zeitlimit an/aus - der Rundentimer ist die einzige Stelle, die die Karte
    // von selbst neu wuerfelt.
    this.onMessage('set-endless', (client: Client, message: SetEndlessMessage) => {
      this.router.handleSetEndless(client, message);
    });

    // Freundschutz im Teammodus - im FFA ohne Wirkung
    this.onMessage('set-friendly-fire', (client: Client, message: SetFriendlyFireMessage) => {
      this.router.handleSetFriendlyFire(client, message);
    });

    // E-Taste: Truhe in Reichweite oeffnen
    this.onMessage('interact', (client: Client) => {
      this.router.handleInteract(client);
    });

    // Neue Runde erzwingen (jede Person im Raum darf das - Heimnetz-Spiel)
    this.onMessage('new-round', (client: Client) => {
      if (!this.state.players.has(client.sessionId)) return;
      this.roundRequested = true;
    });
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
    this.combat.cancelAutoSwitch(client.sessionId);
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
    void this.roomInfo.publishMetadata();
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
}
