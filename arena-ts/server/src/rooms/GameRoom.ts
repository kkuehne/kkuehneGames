import type { Client } from '@colyseus/core';
import { Room } from '@colyseus/core';

import {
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
  describeMap,
  generateArenaMap,
  normalizeSeed,
  randomMapSeed,
} from '@arena/shared/map/MapGenerator';
import type { ArenaMap } from '@arena/shared/map/MapTemplates';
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
  alignBuildAim,
  normalizeBuildAim,
  type BuildAim,
} from '@arena/shared/building/BuildSnapping';
import { isWeaponId, type WeaponId } from '@arena/shared/weapons/WeaponTypes';
import {
  ALL_WEAPON_MASK,
  STARTER_WEAPON_MASK,
  isWeaponUnlocked,
} from '@arena/shared/loot/LootTypes';
import {
  DEFAULT_DIFFICULTY,
  getBotDifficulty,
  isBotDifficultyId,
} from '@arena/shared/ai/BotDifficulty';
import { normalizeSkinConfig } from '@arena/shared/customization/SkinConfig';

import { BuildingPieceSchema, GameState, Player, Projectile } from '../schema/GameState.ts';
import { BuildingSystem, type BuildRejection, type BuildRequest } from '../building/BuildingSystem.ts';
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
import { LootManager } from '../loot/LootManager.ts';

/** Was der Client an Position und Blickrichtung schickt. */
export interface PlayerStateMessage {
  x: number;
  y: number;
  z: number;
  ry: number;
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
  /** Charakter-Skin: 'ranger' | 'cyber' | 'heavy' | 'scout' */
  skinId?: string;
  /** Akzentfarbe: 'cyan' | 'yellow' | 'magenta' | 'lime' | 'orange' | 'violet' */
  accentColor?: string;
  /** Rucksack: 'jetpack' | 'ammo_pack' | 'none' */
  backpackId?: string;
}

/** Nachricht zum Umschalten der Schwierigkeit */
export interface SetDifficultyMessage {
  difficulty: string;
}

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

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
  /** Aktuelle Karte (Seed-generiert) - Server und Client bauen identisch daraus */
  private map: ArenaMap = generateArenaMap(1);
  /** Landschaft der aktuellen Karte (Heightfield, Hoehen, Plateaus) */
  private terrain: TerrainGenerator = TerrainGenerator.fromMap(this.map);
  /** Baeume, Felsen und Gras derselben Karte */
  private foliage: readonly FoliageInstance[] = generateFoliage(this.map, this.terrain);
  private physics: PhysicsWorld | null = null;
  private loot!: LootManager;
  private readonly characterHandles = new Map<string, CharacterHandle>();
  private readonly pieceColliders = new Map<string, ReturnType<PhysicsWorld['addBuildingPiece']>>();
  /** Wie viele Bauteile jeder Besitzer gerade in der Welt hat (Bot-Bau-Deckel) */
  private readonly pieceCountByOwner = new Map<string, number>();
  /** Letzter Impact-Broadcast je Schuetze (Schrot erzeugt sonst 12 Decals) */
  private readonly lastImpactAt = new Map<string, number>();
  private nextProjectileId = 1;
  private joinedCount = 0;
  /** Testmodus: alle Waffen frei (Join-Option `unlockAll`) */
  private unlockAll = false;
  /** Eine neue Runde wurde angefordert - wird im naechsten Tick ausgefuehrt */
  private roundRequested = false;

  public override async onCreate(options: JoinOptions = {}): Promise<void> {
    this.setState(new GameState());
    this.unlockAll = options.unlockAll === true;
    this.maxClients = ROOM.maxClients;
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
    this.loot = new LootManager(this.state, this.map);
    this.loot.onChestOpened((chest) => {
      this.broadcast('chest-opened', chest);
    });

    const botCount = typeof options.bots === 'number' ? options.bots : 3;
    const difficulty = isBotDifficultyId(options.difficulty) ? options.difficulty : DEFAULT_DIFFICULTY;

    this.bots.setDifficulty(difficulty);
    this.state.difficulty = difficulty;
    this.bots.spawnAll(this.state, botCount, this.map.botSpawns);

    this.state.round = 1;
    this.state.roundEndsAt = Date.now() + ROUND.lengthMs;
    console.log(`[GameRoom] Runde 1 startet - ${describeMap(this.map)}`);

    this.onMessage('state', (client: Client, message: PlayerStateMessage) => {
      this.handleState(client, message);
    });

    this.onMessage('shoot', (client: Client, message: ShootMessage) => {
      this.handleShoot(client, message);
    });

    this.onMessage('switch-weapon', (client: Client, message: SwitchWeaponMessage) => {
      this.handleSwitchWeapon(client, message);
    });

    this.onMessage('reload', (client: Client) => {
      this.handleReload(client);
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

  /**
   * Baut Karte, Physik und NavGrid fuer einen Seed neu auf.
   *
   * Alte Collider und Figurenkapseln haengen an der alten Rapier-Welt und
   * werden verworfen - die Aufrufer erzeugen die Kapseln danach neu.
   */
  private rebuildWorld(seed: number): void {
    this.map = generateArenaMap(seed);
    this.state.mapSeed = this.map.seed;

    // Landschaft und Vegetation gehoeren zur Karte. Beide entstehen aus dem
    // Seed, damit der Client exakt dieselben Hoehen und Baeume baut.
    this.terrain = TerrainGenerator.fromMap(this.map);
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

    // Navigationsraster: 2-m-Zellen, Boden + alle Decks, Rampen als Kanten,
    // steile Gelaendekanten und Baumsstaemme als Sperren
    this.nav.rebuild(this.map.crates, this.map.blockers, {
      decks: this.map.decks,
      ramps: this.map.ramps,
      terrain: this.terrain,
      foliage: this.foliage,
      lanes: this.map.lanes,
    });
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

    // Truhen und Loot an die neuen Positionen
    this.loot.reset(this.map);

    this.state.players.forEach((player) => {
      if (resetScores) player.score = 0;

      const spawn = randomSpawnFrom(player.isBot ? this.map.botSpawns : this.map.spawnPoints);
      // Startpunkte liegen auf eingeebneten Plateaus; die Hoehe kommt trotzdem
      // aus dem Gelaende, damit sie nicht von Hand gepflegt werden muss.
      const spawnY = groundHeightAt(this.terrain, spawn.x, spawn.z);

      player.x = spawn.x;
      player.y = spawnY;
      player.z = spawn.z;
      player.ry = Math.atan2(spawn.x, spawn.z);
      player.hp = PLAYER.maxHp;
      player.shield = 0;
      player.alive = true;
      player.respawnAt = 0;
      player.weaponMask = this.unlockAll ? ALL_WEAPON_MASK : STARTER_WEAPON_MASK;

      if (player.isBot) {
        this.bots.relocate(player.id, spawn.x, spawn.z, spawnY);
        this.bots.onRespawn(player.id);
        return;
      }

      const inventory = this.inventories.get(player.id);
      if (inventory) {
        inventory.reset();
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

    this.state.round += 1;
    this.state.roundEndsAt = now + ROUND.lengthMs;

    this.broadcast('round-started', {
      seed: this.state.mapSeed,
      round: this.state.round,
    });

    console.log(`[GameRoom] Runde ${this.state.round} - ${describeMap(this.map)}`);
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
    const spawnY = groundHeightAt(this.terrain, spawn.x, spawn.z);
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
    // Nur Pistole und Schrotflinte - der Rest kommt aus Truhen
    player.weaponMask = this.unlockAll ? ALL_WEAPON_MASK : STARTER_WEAPON_MASK;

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
    this.inventories.set(client.sessionId, inventory);
    this.syncWeaponState(player, inventory);

    console.log(`[GameRoom] ${player.name} betritt die Arena (${this.state.players.size}/${ROOM.maxClients})`);
  }

  public override onLeave(client: Client): void {
    const player = this.state.players.get(client.sessionId);
    this.state.players.delete(client.sessionId);
    this.inventories.delete(client.sessionId);

    const handle = this.characterHandles.get(client.sessionId);
    if (handle && this.physics) this.physics.removeCollider(handle.collider);
    this.characterHandles.delete(client.sessionId);

    // Projektile des Spielers entfernen
    const orphaned: string[] = [];
    this.state.projectiles.forEach((projectile, key) => {
      if (projectile.ownerId === client.sessionId) orphaned.push(key);
    });
    for (const key of orphaned) this.state.projectiles.delete(key);

    if (player) console.log(`[GameRoom] ${player.name} verlaesst die Arena`);
  }

  public override onDispose(): void {
    this.inventories.clear();
    this.building.clear();
    this.bots.removeAll(this.state);
    this.characterHandles.clear();
    this.pieceColliders.clear();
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
    if (isFiniteNumber(message.y)) player.y = clamp(message.y, -4, 24);
    if (isFiniteNumber(message.z)) player.z = clamp(message.z, -WORLD.halfSize, WORLD.halfSize);
    if (isFiniteNumber(message.ry)) player.ry = message.ry;

    // Der Server folgt der Clientposition mit einer echten Kapsel, damit
    // Projektil-Rayscasts und Kollisionen stimmen.
    const handle = this.characterHandles.get(client.sessionId);
    if (handle && this.physics) {
      this.physics.setCharacterPosition(handle, player.x, player.y, player.z);
    }
  }

  private handleShoot(client: Client, message: ShootMessage): void {
    const player = this.state.players.get(client.sessionId);
    const inventory = this.inventories.get(client.sessionId);
    if (!player || !inventory || !player.alive) return;
    if (!message) return;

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

    const fired = inventory.tryFire(now, {
      origin,
      direction,
      ownerId: client.sessionId,
      color: player.color,
      zoom: message.zoom === true,
      spawn: (shot: ShotSpec) => this.spawnProjectile(client.sessionId, player, shot),
    });

    this.syncWeaponState(player, inventory);

    if (fired) {
      this.broadcast('weapon-fired', {
        id: client.sessionId,
        weaponId: inventory.currentId,
        ammo: inventory.ammo,
        isReloading: inventory.isReloading,
      });
    }
  }

  private handleSwitchWeapon(client: Client, message: SwitchWeaponMessage): void {
    const player = this.state.players.get(client.sessionId);
    const inventory = this.inventories.get(client.sessionId);
    if (!player || !inventory || !player.alive) return;
    if (!message || !isWeaponId(message.weaponId)) return;

    // Gesperrte Waffen gibt es nur ueber Truhen
    if (!player.isBot && !isWeaponUnlocked(player.weaponMask, message.weaponId)) {
      client.send('weapon-locked', { weaponId: message.weaponId });
      return;
    }

    const changed = inventory.switchTo(message.weaponId, Date.now());
    if (!changed) return;

    this.syncWeaponState(player, inventory);
  }

  /** E-Taste: Truhe in Reichweite oeffnen. */
  private handleInteract(client: Client): void {
    const player = this.state.players.get(client.sessionId);
    if (!player || !player.alive) return;

    this.loot.openNearbyChest({ x: player.x, y: player.y, z: player.z }, Date.now());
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

  /** Baut ein Bauteil, wenn das Rasterfeld frei ist. */
  private handleBuild(client: Client, message: BuildRequest): void {
    const player = this.state.players.get(client.sessionId);
    if (!player || !player.alive) return;
    if (!message) return;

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
    const result = this.building.place(ownerId, request);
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

    this.broadcast('build-placed', data);
    return null;
  }

  private handleReload(client: Client): void {
    const player = this.state.players.get(client.sessionId);
    const inventory = this.inventories.get(client.sessionId);
    if (!player || !inventory || !player.alive) return;

    inventory.reload(Date.now());
    this.syncWeaponState(player, inventory);
  }

  /** Munition und Waffenzustand in das Schema schreiben (Clients lesen es dort). */
  private syncWeaponState(player: Player, inventory: WeaponInventory): void {
    player.currentWeaponId = inventory.currentId;
    player.ammo = inventory.ammo;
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

    if (this.state.roundEndsAt > 0 && now >= this.state.roundEndsAt) {
      this.beginRound(randomMapSeed(), true);
      return;
    }

    const physics = this.physics;
    const finished: string[] = [];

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
          }
          continue;
        }

        if (hit.kind === 'piece' && hit.ownerId) {
          this.damagePieceById(hit.ownerId, hit.damage, projectile.ownerId);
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

    // KI-Gegner bewegen sich mit derselben Physik wie der Spieler
    this.bots.update(now, deltaSeconds, {
      state: this.state,
      physics,
      nav: this.nav,
      ownedPieces: (botId) => this.pieceCountByOwner.get(botId) ?? 0,
      spawnProjectile: (ownerId, owner, shot) => this.spawnProjectile(ownerId, owner, shot),
      requestBuild: (botId, type, gridX, gridY, gridZ, rotationY) =>
        this.placePiece(botId, { type, gridX, gridY, gridZ, rotationY }) === null,
    });

    physics?.step(deltaSeconds);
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
    const radius = projectile.explosionRadius;
    if (radius <= 0) return;

    const base = projectile.damage;
    const byId = projectile.ownerId;

    this.broadcast('explosion', {
      x,
      y,
      z,
      radius,
      weaponId: projectile.weaponId,
      byId,
    });

    this.state.players.forEach((player) => {
      if (!player.alive) return;

      const targetY = player.y + PLAYER.eyeHeight * 0.5;
      const distance = Math.hypot(
        player.x - x,
        targetY - y,
        player.z - z
      );
      if (distance > radius) return;

      // Deckung schluckt die Druckwelle (die Wand selbst nimmt weiter Schaden)
      const target = { x: player.x, y: targetY, z: player.z };
      if (!explosionReaches(this.physics, { x, y, z }, target, player.id)) return;

      const damage = explosionDamageAt(base, distance, radius);
      if (damage < 1) return;

      this.applyDamage(player, byId, damage);
    });

    // Gebaute Bauteile im Radius verschwinden sofort - Waende, Boeden, Rampen.
    // Statische Arena-Kisten und der Boden sind keine Bauteile und bleiben stehen.
    for (const piece of this.building.all) {
      const bounds = pieceBounds(piece, piece.config);
      if (distanceToBounds(bounds, { x, y, z }) > radius) continue;

      this.destroyPieceById(piece.id, byId);
    }
  }

  private projectileLeftArena(projectile: Projectile): boolean {
    return (
      Math.abs(projectile.x) > WORLD.halfSize ||
      Math.abs(projectile.z) > WORLD.halfSize ||
      projectile.y < 0 ||
      projectile.y > PROJECTILE.maxHeight
    );
  }

  private applyDamage(victim: Player, shooterId: string, damage: number): void {
    if (!victim.alive) return;

    // Schild zuerst: erst was uebrig bleibt, geht an die Lebenspunkte
    const absorbed = Math.min(victim.shield, damage);
    victim.shield = Math.max(0, victim.shield - absorbed);
    victim.hp = Math.max(0, victim.hp - (damage - absorbed));

    if (victim.isBot) this.bots.notifyDamage(victim.id, Date.now());

    const shooter = this.state.players.get(shooterId);

    this.broadcast('player-hit', {
      id: victim.id,
      hp: victim.hp,
      shield: victim.shield,
      byId: shooterId,
      byName: shooter?.name ?? 'Unbekannt',
    });

    if (victim.hp > 0) return;

    victim.alive = false;
    victim.respawnAt = Date.now() + RESPAWN.delayMs;
    // Waffen-Freischaltungen gehen beim Tod verloren
    victim.weaponMask = this.unlockAll ? ALL_WEAPON_MASK : STARTER_WEAPON_MASK;

    // Genau ein Punkt pro Elimination, nie fuer Eigenbeschuss
    if (shooter && shooter.id !== victim.id) shooter.score += 1;

    this.broadcast('player-eliminated', {
      id: victim.id,
      name: victim.name,
      byId: shooterId,
      byName: shooter?.name ?? 'Unbekannt',
      respawnIn: RESPAWN.delayMs / 1000,
    });
  }

  private respawn(player: Player): void {
    const spawn = randomSpawnFrom(player.isBot ? this.map.botSpawns : this.map.spawnPoints);
    const spawnY = groundHeightAt(this.terrain, spawn.x, spawn.z);

    player.x = spawn.x;
    player.y = spawnY;
    player.z = spawn.z;
    player.ry = Math.atan2(spawn.x, spawn.z);
    player.hp = PLAYER.maxHp;
    player.shield = 0;
    player.weaponMask = this.unlockAll ? ALL_WEAPON_MASK : STARTER_WEAPON_MASK;
    player.alive = true;
    player.respawnAt = 0;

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
        this.syncWeaponState(player, inventory);
      }
    }

    this.broadcast('player-respawned', {
      id: player.id,
      name: player.name,
      x: spawn.x,
      z: spawn.z,
      hp: player.hp,
    });
  }

  private sanitizeName(name: unknown, fallbackNumber: number): string {
    return sanitizePlayerName(name, fallbackNumber);
  }
}

