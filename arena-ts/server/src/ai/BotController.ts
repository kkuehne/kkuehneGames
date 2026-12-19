import { PLAYER, type Vec3Like } from '@arena/shared/config/GameConfig';
import {
  BOT_DIFFICULTIES,
  DEFAULT_DIFFICULTY,
  type BotDifficultyId,
  type BotDifficultyPreset,
} from '@arena/shared/ai/BotDifficulty';
import type { CharacterHandle, PhysicsWorld } from '@arena/shared/physics/PhysicsWorld';
import { WEAPONS, type WeaponId } from '@arena/shared/weapons/WeaponTypes';

import { Player } from '../schema/GameState.ts';
import type { ShotSpec } from '../weapons/BaseWeapon.ts';
import { WeaponInventory } from '../weapons/WeaponInventory.ts';

/** Was ein Bot von der Welt wissen muss. */
export interface BotWorld {
  players: () => Player[];
  physics: PhysicsWorld | null;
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

/** Ab dieser Abweichung wird die Kapsel nachgezogen (z. B. nach Respawn) */
const TELEPORT_THRESHOLD = 3;
/** Unter diesem Anteil der Wunschbewegung gilt der Weg als blockiert */
const BLOCKED_RATIO = 0.45;

/**
 * BotController - ein KI-Gegner mit echter Physik.
 *
 * Die Kapsel läuft über Rapiers KinematicCharacterController: Rampen werden
 * erklommen, Wände blockieren, Kanten lassen die Figur fallen. Hindernisse
 * erkennt der Bot daran, dass seine Wunschbewegung kaum stattfindet - dann
 * dreht er bei. Die Sichtlinie prüft ein Raycast.
 */
export class BotController {
  public readonly player: Player;
  public readonly inventory: WeaponInventory;

  private readonly preferredWeapon: WeaponId;
  private difficulty: BotDifficultyPreset;

  private character: CharacterHandle | null = null;
  private velocityY = 0;
  private grounded = false;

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

  public setDifficulty(difficulty: BotDifficultyId): void {
    this.difficulty = BOT_DIFFICULTIES[difficulty];
  }

  /** Nach dem Respawn durch den Raum: Waffe zuruecksetzen (Position folgt im Update). */
  public resetAfterRespawn(): void {
    const now = Date.now();
    this.inventory.reset();
    this.inventory.switchTo(this.preferredWeapon, now);
    this.direction = { x: 0, y: 0, z: 0 };
    this.nextTurnAt = 0;
    this.hasTarget = false;
    this.currentTargetId = null;
    this.targetSince = 0;
    this.velocityY = 0;
    this.grounded = false;
    this.syncWeaponSchema();
  }

  public update(now: number, deltaSeconds: number, world: BotWorld): void {
    if (!this.player.alive) return;

    const physics = world.physics;
    if (!physics) return;

    if (!this.character) {
      this.character = physics.createCharacter({
        x: this.player.x,
        z: this.player.z,
        feetY: this.player.y,
        ownerId: this.player.id,
      });
    } else {
      // nach Respawn (oder Versatz) die Kapsel nachziehen
      const current = physics.getCharacterPosition(this.character);
      const drift = Math.hypot(current.x - this.player.x, current.z - this.player.z);
      if (drift > TELEPORT_THRESHOLD || Math.abs(current.feetY - this.player.y) > TELEPORT_THRESHOLD) {
        physics.setCharacterPosition(this.character, this.player.x, this.player.y, this.player.z);
      }
    }

    const target = this.findTarget(world);
    this.hasTarget = target !== null;

    if (target && target.id !== this.currentTargetId) {
      this.currentTargetId = target.id;
      this.targetSince = now;
    } else if (!target) {
      this.currentTargetId = null;
      this.targetSince = 0;
    }

    // --- Bewegung -------------------------------------------------------
    const move = target ? this.desiredDirection(target, now) : this.wanderDirection(now);
    const speed = PLAYER.moveSpeed * this.difficulty.moveFactor;

    this.velocityY = this.grounded ? 0 : this.velocityY + PLAYER.gravity * deltaSeconds;

    const result = physics.moveCharacter(this.character, {
      x: move.x * speed * deltaSeconds,
      y: this.velocityY * deltaSeconds,
      z: move.z * speed * deltaSeconds,
    });

    this.grounded = result.grounded;
    this.player.x = result.x;
    this.player.y = result.y;
    this.player.z = result.z;

    // blockiert? dann beim naechsten Tick neu orientieren
    if (result.horizontalRatio < BLOCKED_RATIO) this.nextTurnAt = 0;

    if (target) this.faceTarget(target);
    else this.player.ry = Math.atan2(-move.x, -move.z);

    if (target) this.tryShoot(now, target, physics, world);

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

  // --- Bewegungsrichtung -------------------------------------------------
  private desiredDirection(target: Player, now: number): Vec3Like {
    const dx = target.x - this.player.x;
    const dz = target.z - this.player.z;
    const distance = Math.hypot(dx, dz) || 1;

    const approach = distance > this.difficulty.keepDistance ? 1 : -1;
    const strafe = Math.sin(now / 900 + this.player.x) >= 0 ? 1 : -1;

    return normalizeXZ(
      (dx / distance) * approach + (-dz / distance) * strafe * 0.55,
      (dz / distance) * approach + (dx / distance) * strafe * 0.55
    );
  }

  private wanderDirection(now: number): Vec3Like {
    if (now >= this.nextTurnAt) {
      const angle = Math.random() * Math.PI * 2;
      this.direction = { x: Math.sin(angle), y: 0, z: Math.cos(angle) };
      const [minTurn, maxTurn] = this.difficulty.turnIntervalMs;
      this.nextTurnAt = now + minTurn + Math.random() * (maxTurn - minTurn);
    }

    return this.direction;
  }

  // --- Schiessen ---------------------------------------------------------
  private tryShoot(
    now: number,
    target: Player,
    physics: PhysicsWorld,
    world: BotWorld
  ): void {
    if (now - this.targetSince < this.difficulty.reactionMs) return;

    const distance = Math.hypot(target.x - this.player.x, target.z - this.player.z);
    if (distance > this.difficulty.shootRange) return;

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

    // Sichtlinie per Physik-Raycast: nur schiessen, wenn der erste Treffer das Ziel ist
    const hit = physics.raycast(origin, aim, distance + 1, this.player.id);
    if (!hit || hit.kind !== 'player' || hit.ownerId !== target.id) return;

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
