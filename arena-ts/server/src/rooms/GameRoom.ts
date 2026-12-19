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

import { GameState, Player, Projectile } from '../schema/GameState.ts';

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

export interface JoinOptions {
  name?: string;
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
  private readonly lastShotAt = new Map<string, number>();
  private nextProjectileId = 1;
  private joinedCount = 0;

  public override onCreate(): void {
    this.setState(new GameState());
    this.maxClients = ROOM.maxClients;
    this.setPatchRate(1000 / ROOM.patchRateHz);
    this.setSimulationInterval((deltaMs) => this.simulate(deltaMs / 1000), 1000 / ROOM.simulationHz);

    this.onMessage('state', (client: Client, message: PlayerStateMessage) => {
      this.handleState(client, message);
    });

    this.onMessage('shoot', (client: Client, message: ShootMessage) => {
      this.handleShoot(client, message);
    });
  }

  public override onJoin(client: Client, options: JoinOptions = {}): void {
    this.joinedCount += 1;

    const spawn = SPAWN_POINTS[(this.joinedCount - 1) % SPAWN_POINTS.length] ?? SPAWN_POINTS[0]!;

    const player = new Player();
    player.id = client.sessionId;
    player.name = this.sanitizeName(options.name, this.joinedCount);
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
    this.lastShotAt.delete(client.sessionId);

    console.log(`[GameRoom] ${player.name} betritt die Arena (${this.state.players.size}/${ROOM.maxClients})`);
  }

  public override onLeave(client: Client): void {
    const player = this.state.players.get(client.sessionId);
    this.state.players.delete(client.sessionId);
    this.lastShotAt.delete(client.sessionId);

    // Projektile des Spielers entfernen
    const orphaned: string[] = [];
    this.state.projectiles.forEach((projectile, key) => {
      if (projectile.ownerId === client.sessionId) orphaned.push(key);
    });
    for (const key of orphaned) this.state.projectiles.delete(key);

    if (player) console.log(`[GameRoom] ${player.name} verlaesst die Arena`);
  }

  public override onDispose(): void {
    this.lastShotAt.clear();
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
  }

  private handleShoot(client: Client, message: ShootMessage): void {
    const player = this.state.players.get(client.sessionId);
    if (!player || !player.alive) return;
    if (!message) return;

    const now = Date.now();
    const last = this.lastShotAt.get(client.sessionId) ?? 0;
    if (now - last < PROJECTILE.cooldownMs) return;
    this.lastShotAt.set(client.sessionId, now);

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

    const projectile = new Projectile();
    projectile.ownerId = client.sessionId;
    projectile.color = player.color;
    projectile.x = message.x;
    projectile.y = message.y;
    projectile.z = message.z;
    projectile.dx = message.dx / length;
    projectile.dy = message.dy / length;
    projectile.dz = message.dz / length;
    projectile.bornAt = now;

    this.state.projectiles.set(String(this.nextProjectileId), projectile);
    this.nextProjectileId += 1;
  }

  // --- Simulation ---------------------------------------------------------
  private simulate(deltaSeconds: number): void {
    const now = Date.now();
    const step = deltaSeconds * PROJECTILE.speed;
    const finished: string[] = [];

    this.state.projectiles.forEach((projectile, key) => {
      if (now - projectile.bornAt > PROJECTILE.lifetimeMs) {
        finished.push(key);
        return;
      }

      projectile.x += projectile.dx * step;
      projectile.y += projectile.dy * step;
      projectile.z += projectile.dz * step;

      if (this.projectileLeftArena(projectile) || this.projectileHitCrate(projectile)) {
        finished.push(key);
        return;
      }

      const victim = this.findHitPlayer(projectile);
      if (victim) {
        finished.push(key);
        this.applyDamage(victim, projectile.ownerId);
      }
    });

    for (const key of finished) this.state.projectiles.delete(key);

    this.state.players.forEach((player) => {
      if (player.alive) return;
      if (player.respawnAt === 0 || now < player.respawnAt) return;
      this.respawn(player);
    });
  }

  private projectileLeftArena(projectile: Projectile): boolean {
    return (
      Math.abs(projectile.x) > ARENA.halfSize ||
      Math.abs(projectile.z) > ARENA.halfSize ||
      projectile.y < 0 ||
      projectile.y > PROJECTILE.maxHeight
    );
  }

  private projectileHitCrate(projectile: Projectile): boolean {
    return this.crates.some((crate) => isInsideCrate(projectile, crate));
  }

  private findHitPlayer(projectile: Projectile): Player | null {
    let victim: Player | null = null;

    this.state.players.forEach((player) => {
      if (victim) return;
      if (player.id === projectile.ownerId) return;
      if (!player.alive) return;

      const dx = projectile.x - player.x;
      const dz = projectile.z - player.z;
      const withinHeight =
        projectile.y > player.y - 0.3 && projectile.y < player.y + PLAYER.radius * 4;

      if (withinHeight && dx * dx + dz * dz < 1.05) victim = player;
    });

    return victim;
  }

  private applyDamage(victim: Player, shooterId: string): void {
    victim.hp = Math.max(0, victim.hp - PROJECTILE.damage);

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

    this.broadcast('player-respawned', {
      id: player.id,
      name: player.name,
      x: spawn.x,
      z: spawn.z,
      hp: player.hp,
    });
  }

  private sanitizeName(name: unknown, fallbackNumber: number): string {
    const fallback = `Spieler ${fallbackNumber}`;
    if (typeof name !== 'string') return fallback;

    const cleaned = name.trim().replace(/\s+/g, ' ').slice(0, PLAYER.maxNameLength);
    return cleaned.length > 0 ? cleaned : fallback;
  }
}
