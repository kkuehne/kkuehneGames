import { CRATES, PLAYER, type Vec3Like } from '@arena/shared/config/GameConfig';
import {
  BOT_DIFFICULTIES,
  DEFAULT_DIFFICULTY,
  type BotDifficultyId,
  type BotDifficultyPreset,
} from '@arena/shared/ai/BotDifficulty';
import { getPieceConfig } from '@arena/shared/building/BuildingConfig';
import {
  STEP_HEIGHT,
  pieceSurfaceHeight,
  pointInsidePiece,
  sampleBuildingSurface,
  type PlacedPiece,
} from '@arena/shared/building/BuildingMath';
import { isInsideCrate } from '@arena/shared/utils/ArenaMath';
import { WEAPONS, type WeaponId } from '@arena/shared/weapons/WeaponTypes';

import { Player } from '../schema/GameState.ts';
import type { ShotSpec } from '../weapons/BaseWeapon.ts';
import { WeaponInventory } from '../weapons/WeaponInventory.ts';

/** Was ein Bot von der Welt wissen muss. */
export interface BotWorld {
  players: () => Player[];
  pieces: () => readonly PlacedPiece[];
  spawnProjectile: (ownerId: string, owner: Player, shot: ShotSpec) => void;
}

export interface BotOptions {
  id: string;
  name: string;
  spawnX: number;
  spawnZ: number;
  weaponId: WeaponId;
  difficulty?: BotDifficultyId;
}

const LOS_SAMPLES = 10;

/**
 * BotController - ein einzelner KI-Gegner.
 *
 * Verhalten pro Tick:
 * 1. naechsten Spieler suchen (Menschen zuerst, andere Bots nur als Notloesung)
 * 2. Sichtlinie pruefen - Kisten und Bauwerke blocken
 * 3. zielen, Abstand halten, dabei seitlich laufen und schiessen
 * 4. ohne Ziel zufaellig wandern und Hindernissen ausweichen
 *
 * Der Bot haelt einen echten Player-Eintrag im Schema. Schaden, Eliminierung,
 * Respawn und Punkte laufen deshalb durch dieselben Wege wie bei Menschen.
 */
export class BotController {
  public readonly player: Player;
  public readonly inventory: WeaponInventory;

  private readonly preferredWeapon: WeaponId;
  private difficulty: BotDifficultyPreset;
  private direction: Vec3Like = { x: 0, y: 0, z: 0 };
  private nextTurnAt = 0;
  private hasTarget = false;
  private currentTargetId: string | null = null;
  private targetSince = 0;

  constructor(options: BotOptions) {
    this.preferredWeapon = options.weaponId;
    this.difficulty = BOT_DIFFICULTIES[options.difficulty ?? DEFAULT_DIFFICULTY];

    this.player = new Player();
    this.player.id = options.id;
    this.player.name = options.name;
    this.player.color = 0xef4444; // rote Figuren
    this.player.isBot = true;
    this.player.x = options.spawnX;
    this.player.y = 0;
    this.player.z = options.spawnZ;
    this.player.ry = 0;
    this.player.hp = PLAYER.maxHp;
    this.player.score = 0;
    this.player.alive = true;
    this.player.respawnAt = 0;

    this.inventory = new WeaponInventory();
    this.inventory.switchTo(options.weaponId, Date.now());
    this.syncWeaponSchema();
  }

  public get weaponName(): string {
    return WEAPONS[this.preferredWeapon].name;
  }

  /** Schwierigkeit wechseln (gilt sofort fuer das Verhalten). */
  public setDifficulty(difficulty: BotDifficultyId): void {
    this.difficulty = BOT_DIFFICULTIES[difficulty];
  }

  /** Nach dem Respawn durch den Raum: Waffe und Munition zuruecksetzen. */
  public resetAfterRespawn(): void {
    const now = Date.now();
    this.inventory.reset();
    this.inventory.switchTo(this.preferredWeapon, now);
    this.direction = { x: 0, y: 0, z: 0 };
    this.nextTurnAt = 0;
    this.hasTarget = false;
    this.currentTargetId = null;
    this.targetSince = 0;
    this.syncWeaponSchema();
  }

  public update(now: number, deltaSeconds: number, world: BotWorld): void {
    if (!this.player.alive) return;

    const pieces = world.pieces();
    const target = this.findTarget(world);

    this.hasTarget = target !== null;

    if (target && target.id !== this.currentTargetId) {
      // neues Ziel: erst kurz "wahrnehmen", dann schiessen
      this.currentTargetId = target.id;
      this.targetSince = now;
    } else if (!target) {
      this.currentTargetId = null;
      this.targetSince = 0;
    }

    if (target) {
      this.faceTarget(target);
      this.keepDistance(target, now, deltaSeconds, pieces);
      this.tryShoot(now, target, pieces, world);
    } else {
      this.wander(now, deltaSeconds, pieces);
    }

    this.applyGround(pieces);
    this.syncWeaponSchema();
  }

  // --- Zielwahl ----------------------------------------------------------
  private findTarget(world: BotWorld): Player | null {
    let nearestHuman: Player | null = null;
    let nearestHumanDistance = Infinity;
    let nearestOther: Player | null = null;
    let nearestOtherDistance = Infinity;

    for (const player of world.players()) {
      if (player.id === this.player.id || !player.alive) continue;

      const distance = Math.hypot(player.x - this.player.x, player.z - this.player.z);
      if (distance > this.difficulty.sightRange) continue;

      if (player.isBot) {
        if (distance < nearestOtherDistance) {
          nearestOtherDistance = distance;
          nearestOther = player;
        }
      } else if (distance < nearestHumanDistance) {
        nearestHumanDistance = distance;
        nearestHuman = player;
      }
    }

    return nearestHuman ?? nearestOther;
  }

  private faceTarget(target: Player): void {
    const dx = target.x - this.player.x;
    const dz = target.z - this.player.z;
    this.player.ry = Math.atan2(-dx, -dz);
  }

  // --- Bewegung ----------------------------------------------------------
  private keepDistance(
    target: Player,
    now: number,
    deltaSeconds: number,
    pieces: readonly PlacedPiece[]
  ): void {
    const dx = target.x - this.player.x;
    const dz = target.z - this.player.z;
    const distance = Math.hypot(dx, dz) || 1;

    // zu weit weg: hin, zu nah: weg
    const approach = distance > this.difficulty.keepDistance ? 1 : -1;
    // leichte Seitenbewegung, damit Bots nicht wie Roboter wirken
    const strafe = Math.sin(now / 900 + this.player.x) >= 0 ? 1 : -1;

    const dirX = (dx / distance) * approach + (-dz / distance) * strafe * 0.55;
    const dirZ = (dz / distance) * approach + (dx / distance) * strafe * 0.55;

    this.step(normalizeXZ(dirX, dirZ), deltaSeconds, pieces, now);
  }

  private wander(now: number, deltaSeconds: number, pieces: readonly PlacedPiece[]): void {
    if (now >= this.nextTurnAt) {
      const angle = Math.random() * Math.PI * 2;
      this.direction = { x: Math.sin(angle), y: 0, z: Math.cos(angle) };
      const [minTurn, maxTurn] = this.difficulty.turnIntervalMs;
      this.nextTurnAt = now + minTurn + Math.random() * (maxTurn - minTurn);
    }

    this.step(this.direction, deltaSeconds, pieces, now);
  }

  /** Schritt mit Ausweichen: blockiert? Dann um 90 Grad drehen und erneut versuchen. */
  private step(
    direction: Vec3Like,
    deltaSeconds: number,
    pieces: readonly PlacedPiece[],
    now: number
  ): void {
    const speed = PLAYER.moveSpeed * this.difficulty.moveFactor;
    let dirX = direction.x;
    let dirZ = direction.z;

    for (let attempt = 0; attempt < 6; attempt += 1) {
      const nextX = this.player.x + dirX * speed * deltaSeconds;
      const nextZ = this.player.z + dirZ * speed * deltaSeconds;

      if (!this.isBlocked(nextX, nextZ, pieces)) {
        this.player.x = nextX;
        this.player.z = nextZ;

        if (!this.hasTarget) this.player.ry = Math.atan2(-dirX, -dirZ);
        return;
      }

      const rotatedX = -dirZ;
      const rotatedZ = dirX;
      dirX = rotatedX;
      dirZ = rotatedZ;
    }

    // ringsum blockiert: beim naechsten Tick neu orientieren
    this.nextTurnAt = now;
  }

  private isBlocked(x: number, z: number, pieces: readonly PlacedPiece[]): boolean {
    const limit = 28 - PLAYER.radius;
    if (Math.abs(x) > limit || Math.abs(z) > limit) return true;

    const probe = { x, y: this.player.y + 0.9, z };

    for (const crate of CRATES) {
      if (isInsideCrate(probe, crate, PLAYER.radius * 0.8)) return true;
    }

    const sample = sampleBuildingSurface(
      pieces,
      x,
      z,
      this.player.y,
      STEP_HEIGHT,
      PLAYER.radius * 0.6
    );

    return sample.blocked;
  }

  private applyGround(pieces: readonly PlacedPiece[]): void {
    let ground = 0;

    for (const piece of pieces) {
      const surface = pieceSurfaceHeight(piece, this.player.x, this.player.z, PLAYER.radius * 0.6);
      if (surface !== null && surface > ground) ground = surface;
    }

    this.player.y = ground;
  }

  // --- Schiessen ---------------------------------------------------------
  private tryShoot(
    now: number,
    target: Player,
    pieces: readonly PlacedPiece[],
    world: BotWorld
  ): void {
    // Reaktionszeit und Reichweite beachten
    if (now - this.targetSince < this.difficulty.reactionMs) return;
    if (Math.hypot(target.x - this.player.x, target.z - this.player.z) > this.difficulty.shootRange) {
      return;
    }
    if (!this.hasLineOfSight(target, pieces)) return;

    const origin = {
      x: this.player.x,
      y: this.player.y + PLAYER.eyeHeight,
      z: this.player.z,
    };

    const aim = normalize3({
      x: target.x - origin.x,
      y: target.y + PLAYER.eyeHeight - origin.y,
      z: target.z - origin.z,
    });

    if (aim.x === 0 && aim.y === 0 && aim.z === 0) return;

    // kleiner Zielfehler, damit Bots nicht auf den Millimeter treffen
    const error = this.difficulty.aimError;
    const direction = normalize3({
      x: aim.x + (Math.random() - 0.5) * 2 * error,
      y: aim.y + (Math.random() - 0.5) * 2 * error,
      z: aim.z + (Math.random() - 0.5) * 2 * error,
    });

    this.inventory.tryFire(now, {
      origin,
      direction,
      ownerId: this.player.id,
      color: this.player.color,
      spawn: (shot) => world.spawnProjectile(this.player.id, this.player, shot),
    });
  }

  private hasLineOfSight(target: Player, pieces: readonly PlacedPiece[]): boolean {
    const from = {
      x: this.player.x,
      y: this.player.y + PLAYER.eyeHeight,
      z: this.player.z,
    };
    const to = {
      x: target.x,
      y: target.y + PLAYER.eyeHeight,
      z: target.z,
    };

    for (let index = 1; index < LOS_SAMPLES; index += 1) {
      const t = index / LOS_SAMPLES;
      const point = {
        x: from.x + (to.x - from.x) * t,
        y: from.y + (to.y - from.y) * t,
        z: from.z + (to.z - from.z) * t,
      };

      for (const crate of CRATES) {
        if (isInsideCrate(point, crate)) return false;
      }

      for (const piece of pieces) {
        if (pointInsidePiece(piece, getPieceConfig(piece.type), point.x, point.y, point.z)) {
          return false;
        }
      }
    }

    return true;
  }

  private syncWeaponSchema(): void {
    this.player.currentWeaponId = this.inventory.currentId;
    this.player.ammo = this.inventory.ammo;
    this.player.isReloading = this.inventory.isReloading;
    this.player.reloadEndsAt = this.inventory.reloadFinishedAt;
  }
}

function normalizeXZ(x: number, z: number): Vec3Like {
  const length = Math.hypot(x, z) || 1;
  return { x: x / length, y: 0, z: z / length };
}

function normalize3(vector: Vec3Like): Vec3Like {
  const length = Math.hypot(vector.x, vector.y, vector.z);
  if (length < 1e-6) return { x: 0, y: 0, z: 0 };
  return { x: vector.x / length, y: vector.y / length, z: vector.z / length };
}
