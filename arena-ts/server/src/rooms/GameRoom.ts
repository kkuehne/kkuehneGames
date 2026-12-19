import type { Client } from '@colyseus/core';
import { Room } from '@colyseus/core';

import {
  ARENA,
  CRATES,
  NETWORK,
  PLAYER,
  PLAYER_COLORS,
  PROJECTILE,
  RESPAWN,
  ROOM,
  SPAWN_POINTS,
  type CrateDefinition,
} from '@arena/shared/config/GameConfig';
import { clamp, isInsideCrate, randomSpawn } from '@arena/shared/utils/ArenaMath';
import { isWeaponId, type WeaponId } from '@arena/shared/weapons/WeaponTypes';
import {
  DEFAULT_DIFFICULTY,
  getBotDifficulty,
  isBotDifficultyId,
} from '@arena/shared/ai/BotDifficulty';

import { BuildingPieceSchema, GameState, Player, Projectile } from '../schema/GameState.ts';
import { BuildingSystem, type BuildRejection, type BuildRequest } from '../building/BuildingSystem.ts';
import { BotManager } from '../ai/BotManager.ts';
import { NavGrid } from '../ai/NavGrid.ts';
import { sanitizePlayerName } from '../schemas/Player.ts';
import { PhysicsWorld, type CharacterHandle } from '@arena/shared/physics/PhysicsWorld';
import { WeaponInventory, type ShotSpec } from '../weapons/WeaponInventory.ts';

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
  private readonly crates: readonly CrateDefinition[] = CRATES;
  private readonly inventories = new Map<string, WeaponInventory>();
  private readonly building = new BuildingSystem();
  /** Begehbares Raster fuer die Bot-Navigation (Kisten + Waende) */
  private readonly nav = new NavGrid();
  private readonly bots = new BotManager();
  private physics: PhysicsWorld | null = null;
  private readonly characterHandles = new Map<string, CharacterHandle>();
  private readonly pieceColliders = new Map<string, ReturnType<PhysicsWorld['addBuildingPiece']>>();
  private nextProjectileId = 1;
  private joinedCount = 0;

  public override async onCreate(options: JoinOptions = {}): Promise<void> {
    this.setState(new GameState());
    this.maxClients = ROOM.maxClients;
    this.setPatchRate(1000 / ROOM.patchRateHz);
    this.setSimulationInterval((deltaMs) => this.simulate(deltaMs / 1000), 1000 / ROOM.simulationHz);

    // Autoritative Physik: statische Hindernisse der Arena
    await PhysicsWorld.initialize();
    this.physics = new PhysicsWorld();
    this.physics.addArenaFloor();
    for (const crate of CRATES) this.physics.addCrate(crate);

    // Navigationsraster mit denselben Kisten wie die Physik aufbauen
    this.nav.rebuild(this.crates);

    const botCount = typeof options.bots === 'number' ? options.bots : 3;
    const difficulty = isBotDifficultyId(options.difficulty) ? options.difficulty : DEFAULT_DIFFICULTY;

    this.bots.setDifficulty(difficulty);
    this.state.difficulty = difficulty;
    this.bots.spawnAll(this.state, botCount);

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

    this.onMessage('build', (client: Client, message: BuildRequest) => {
      this.handleBuild(client, message);
    });

    this.onMessage('set-difficulty', (client: Client, message: SetDifficultyMessage) => {
      this.handleSetDifficulty(client, message);
    });
  }

  public override onJoin(client: Client, options: JoinOptions = {}): void {
    this.joinedCount += 1;

    const spawn = SPAWN_POINTS[(this.joinedCount - 1) % SPAWN_POINTS.length] ?? SPAWN_POINTS[0]!;

    const player = new Player();
    player.id = client.sessionId;
    player.name = sanitizePlayerName(options.name, this.joinedCount);
    player.color = PLAYER_COLORS[(this.joinedCount - 1) % PLAYER_COLORS.length] ?? PLAYER_COLORS[0]!;
    player.x = spawn.x;
    player.y = 0;
    player.z = spawn.z;
    player.ry = 0;
    player.hp = PLAYER.maxHp;
    player.score = 0;
    player.alive = true;
    player.respawnAt = 0;

    this.state.players.set(client.sessionId, player);

    this.characterHandles.set(
      client.sessionId,
      this.physics!.createCharacter({
        x: player.x,
        z: player.z,
        feetY: 0,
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
    this.physics?.dispose();
    this.physics = null;
    console.log('[GameRoom] Raum geschlossen');
  }

  // --- Client-Nachrichten -------------------------------------------------
  private handleState(client: Client, message: PlayerStateMessage): void {
    const player = this.state.players.get(client.sessionId);
    if (!player || !player.alive) return;
    if (!message) return;

    if (isFiniteNumber(message.x)) player.x = clamp(message.x, -ARENA.halfSize, ARENA.halfSize);
    if (isFiniteNumber(message.y)) player.y = clamp(message.y, 0, ARENA.halfSize);
    if (isFiniteNumber(message.z)) player.z = clamp(message.z, -ARENA.halfSize, ARENA.halfSize);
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

    const changed = inventory.switchTo(message.weaponId, Date.now());
    if (!changed) return;

    this.syncWeaponState(player, inventory);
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

    const rejection = this.placePiece(client.sessionId, message);
    if (rejection === null) return;

    const socket = this.clients.getById(client.sessionId);
    socket?.send('build-rejected', { reason: rejection });
  }

  /**
   * Platziert ein Bauteil in Schema UND Physik.
   * Gibt null bei Erfolg zurueck, sonst den Ablehnungsgrund.
   * Genutzt von Spielern (Nachricht 'build') und von Bots (DEFEND_BUILD).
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
    schema.hp = data.hp;
    schema.maxHp = data.maxHp;
    schema.ownerId = data.ownerId;
    this.state.buildings.set(data.id, schema);

    // Wand blockiert ab sofort die Wegfindung (Boeden/Rampen nicht)
    this.nav.addPiece(data.id, data);

    // Bauteil als echte 3D-Box in die Physik (Rampen korrekt gedreht)
    const collider = this.physics?.addBuildingPiece(data.id, result.piece);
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
    projectile.speed = shot.speed;
    projectile.x = owner.x;
    projectile.y = owner.y + PLAYER.eyeHeight;
    projectile.z = owner.z;
    projectile.dx = shot.direction.x;
    projectile.dy = shot.direction.y;
    projectile.dz = shot.direction.z;
    projectile.bornAt = Date.now();

    this.state.projectiles.set(String(this.nextProjectileId), projectile);
    this.nextProjectileId += 1;
  }

  // --- Simulation ---------------------------------------------------------
  private simulate(deltaSeconds: number): void {
    const now = Date.now();
    const physics = this.physics;
    const finished: string[] = [];

    this.state.projectiles.forEach((projectile, key) => {
      if (now - projectile.bornAt > PROJECTILE.lifetimeMs) {
        finished.push(key);
        return;
      }

      const speed = projectile.speed > 0 ? projectile.speed : PROJECTILE.speed;
      const step = Math.max(0.05, deltaSeconds * speed);

      // Echter Strahl statt Punktpruefung: trifft Waende, Rampen, Kisten und Figuren
      const hit = physics?.raycast(
        { x: projectile.x, y: projectile.y, z: projectile.z },
        { x: projectile.dx, y: projectile.dy, z: projectile.dz },
        step,
        projectile.ownerId
      );

      if (!hit) {
        projectile.x += projectile.dx * step;
        projectile.y += projectile.dy * step;
        projectile.z += projectile.dz * step;

        if (this.projectileLeftArena(projectile)) finished.push(key);
        return;
      }

      finished.push(key);

      if (hit.kind === 'player' && hit.ownerId) {
        const victim = this.state.players.get(hit.ownerId);
        if (victim && victim.alive) {
          this.applyDamage(victim, projectile.ownerId, projectile.damage);
        }
        return;
      }

      if (hit.kind === 'piece' && hit.ownerId) {
        this.damagePieceById(hit.ownerId, projectile.damage, projectile.ownerId);
      }
    });

    for (const key of finished) this.state.projectiles.delete(key);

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
      spawnProjectile: (ownerId, owner, shot) => this.spawnProjectile(ownerId, owner, shot),
      requestBuild: (botId, type, gridX, gridY, gridZ, rotationY) =>
        this.placePiece(botId, { type, gridX, gridY, gridZ, rotationY }) === null,
    });

    physics?.step(deltaSeconds);
  }

  /** Bauteil per ID beschaedigen (Treffer kam aus einem Raycast). */
  private damagePieceById(pieceId: string, amount: number, shooterId: string): void {
    const result = this.building.damageById(pieceId, amount);
    if (!result.damaged || !result.piece) return;

    if (!result.destroyed) {
      const schema = this.state.buildings.get(result.piece.id);
      if (schema) schema.hp = result.piece.hp;
      return;
    }

    this.state.buildings.delete(result.piece.id);

    // Zerstoerte Wand oeffnet den Weg sofort wieder
    this.nav.removePiece(result.piece.id);

    const collider = this.pieceColliders.get(result.piece.id);
    if (collider && this.physics) this.physics.removeCollider(collider);
    this.pieceColliders.delete(result.piece.id);

    this.broadcast('build-destroyed', { id: result.piece.id, byId: shooterId });
  }

  private projectileLeftArena(projectile: Projectile): boolean {
    return (
      Math.abs(projectile.x) > ARENA.halfSize ||
      Math.abs(projectile.z) > ARENA.halfSize ||
      projectile.y < 0 ||
      projectile.y > PROJECTILE.maxHeight
    );
  }

  private applyDamage(victim: Player, shooterId: string, damage: number): void {
    victim.hp = Math.max(0, victim.hp - damage);

    if (victim.isBot) this.bots.notifyDamage(victim.id, Date.now());

    const shooter = this.state.players.get(shooterId);
    if (shooter) shooter.score += 1;

    this.broadcast('player-hit', {
      id: victim.id,
      hp: victim.hp,
      byId: shooterId,
      byName: shooter?.name ?? 'Unbekannt',
    });

    if (victim.hp > 0 || !victim.alive) return;

    victim.alive = false;
    victim.respawnAt = Date.now() + RESPAWN.delayMs;

    this.broadcast('player-eliminated', {
      id: victim.id,
      name: victim.name,
      byId: shooterId,
      byName: shooter?.name ?? 'Unbekannt',
      respawnIn: RESPAWN.delayMs / 1000,
    });
  }

  private respawn(player: Player): void {
    const spawn = randomSpawn();

    player.x = spawn.x;
    player.y = 0;
    player.z = spawn.z;
    player.hp = PLAYER.maxHp;
    player.alive = true;
    player.respawnAt = 0;

    const handle = this.characterHandles.get(player.id);
    if (handle && this.physics) {
      this.physics.setCharacterPosition(handle, spawn.x, 0, spawn.z);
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
