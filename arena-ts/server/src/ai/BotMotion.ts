import {
  PLAYER,
  WORLD,
  type Vec3Like,
} from '@arena/shared/config/GameConfig';
import type {
  PhysicsWorld,
} from '@arena/shared/physics/PhysicsWorld';
import {
  type BotIntent,
} from './BotBrain.ts';
import { TELEPORT_THRESHOLD, WAYPOINT_REACHED, WAYPOINT_HEIGHT_TOLERANCE, normalize3, BotController } from './BotController.ts';

/**
 * BotMotion - Teil von BotController (ausgelagert, gleiche Logik).
 */
export class BotMotion {
  constructor(private readonly controller: BotController) {}

  // --- Ausfuehrung -------------------------------------------------------
  public ensureCharacter(physics: PhysicsWorld): void {
    if (!this.controller.character) {
      this.controller.character = physics.createCharacter({
        x: this.controller.player.x,
        z: this.controller.player.z,
        feetY: this.controller.player.y,
        ownerId: this.controller.player.id,
      });
      return;
    }

    const current = physics.getCharacterPosition(this.controller.character);
    const drift = Math.hypot(current.x - this.controller.player.x, current.z - this.controller.player.z);
    if (drift > TELEPORT_THRESHOLD || Math.abs(current.feetY - this.controller.player.y) > TELEPORT_THRESHOLD) {
      physics.setCharacterPosition(this.controller.character, this.controller.player.x, this.controller.player.y, this.controller.player.z);
    }
  }

  /**
   * Bewegungsrichtung fuer diesen Tick: Wegpunkt aus dem Pfad oder direkt die
   * Richtung aus dem Intent. Ist der Pfad leer, gilt die Intent-Richtung.
   */
  public resolveMove(intent: BotIntent): Vec3Like {
    const path = intent.path;
    if (!path || path.length === 0) {
      this.controller.pathSource = null;
      this.controller.pathIndex = 0;
      return { x: intent.moveX, y: 0, z: intent.moveZ };
    }

    if (path !== this.controller.pathSource) {
      this.controller.pathSource = path;
      this.controller.pathIndex = 0;
    }

    // erreichte Wegpunkte ueberspringen (auch mehrere auf einmal)
    while (this.controller.pathIndex < path.length - 1) {
      const waypoint = path[this.controller.pathIndex]!;
      const horizontal = Math.hypot(waypoint.x - this.controller.player.x, waypoint.z - this.controller.player.z);
      const vertical = Math.abs(waypoint.y - this.controller.player.y);
      if (horizontal >= WAYPOINT_REACHED || vertical > WAYPOINT_HEIGHT_TOLERANCE) break;
      this.controller.pathIndex += 1;
    }

    const waypoint = path[this.controller.pathIndex]!;
    const dx = waypoint.x - this.controller.player.x;
    const dz = waypoint.z - this.controller.player.z;
    const length = Math.hypot(dx, dz);

    if (length < 1e-3) return { x: intent.moveX, y: 0, z: intent.moveZ };
    return { x: dx / length, y: 0, z: dz / length };
  }

  public applyMovement(
    physics: PhysicsWorld,
    intent: BotIntent,
    move: Vec3Like,
    deltaSeconds: number
  ): void {
    const character = this.controller.character;
    if (!character) return;

    const speed = PLAYER.moveSpeed * this.controller.difficulty.moveFactor;
    const jump = intent.jump;

    if (jump && this.controller.grounded) {
      this.controller.velocityY = PLAYER.jumpSpeed;
      this.controller.grounded = false;
    }

    if (this.controller.grounded) {
      this.controller.velocityY = 0;
    } else {
      this.controller.velocityY += PLAYER.gravity * deltaSeconds;
    }

    // Explosions-Wegstoss klingt schnell ab, hebt den Bot aber spuerbar an.
    if (this.controller.impulseTime > 0) {
      this.controller.impulseTime = Math.max(0, this.controller.impulseTime - deltaSeconds);
      const drag = Math.exp(-4.5 * deltaSeconds);
      this.controller.impulseX *= drag;
      this.controller.impulseZ *= drag;
      if (this.controller.impulseTime === 0) {
        this.controller.impulseX = 0;
        this.controller.impulseZ = 0;
      }
    }

    const result = physics.moveCharacter(character, {
      x: (move.x * speed + this.controller.impulseX) * deltaSeconds,
      y: this.controller.velocityY * deltaSeconds,
      z: (move.z * speed + this.controller.impulseZ) * deltaSeconds,
    });

    this.controller.grounded = result.grounded;

    // Arena-Grenze: nicht hinauslaufen, sonst faellt der Bot ins Leere.
    // Die gespielte Welt ist 120 m breit - nicht die 56 m der Alt-Arena.
    // Der kleine Zusatzabstand haelt die Figur sicher innerhalb der Kante,
    // auch wenn ein Huftritt auf einer Kante sie kurz nach draussen schiebt.
    const limit = WORLD.halfSize - PLAYER.radius - 0.1;
    const clampedX = Math.max(-limit, Math.min(limit, result.x));
    const clampedZ = Math.max(-limit, Math.min(limit, result.z));

    if (clampedX !== result.x || clampedZ !== result.z) {
      physics.setCharacterPosition(character, clampedX, Math.max(0, result.y), clampedZ);
      this.controller.player.x = clampedX;
      this.controller.player.z = clampedZ;
      this.controller.player.y = Math.max(0, result.y);
    } else {
      this.controller.player.x = result.x;
      this.controller.player.y = result.y;
      this.controller.player.z = result.z;
    }
  }

  /** Zielen mit Traegheit: die Richtung wird pro Tick nur begrenzt nachgezogen. */
  public applyAim(intent: BotIntent, deltaSeconds: number): void {
    if (!intent.aimAt) return;

    const desired = normalize3({
      x: intent.aimAt.x - this.controller.player.x,
      y: intent.aimAt.y - (this.controller.player.y + PLAYER.eyeHeight),
      z: intent.aimAt.z - this.controller.player.z,
    });

    if (desired.x === 0 && desired.y === 0 && desired.z === 0) return;

    const dot = Math.min(1, Math.max(-1,
      this.controller.aim.x * desired.x + this.controller.aim.y * desired.y + this.controller.aim.z * desired.z));
    const angle = Math.acos(dot);
    const maxStep = this.controller.difficulty.turnRate * deltaSeconds;

    if (angle <= maxStep || angle < 1e-4) {
      this.controller.aim = desired;
    } else {
      const t = maxStep / angle;
      this.controller.aim = normalize3({
        x: this.controller.aim.x + (desired.x - this.controller.aim.x) * t,
        y: this.controller.aim.y + (desired.y - this.controller.aim.y) * t,
        z: this.controller.aim.z + (desired.z - this.controller.aim.z) * t,
      });
    }

    this.controller.player.ry = Math.atan2(-this.controller.aim.x, -this.controller.aim.z);
  }
}
