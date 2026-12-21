import type { BuildPieceType } from '@arena/shared/building/BuildingConfig';
import { PLAYER, WORLD, type Vec3Like } from '@arena/shared/config/GameConfig';
import {
  BOT_DIFFICULTIES,
  DEFAULT_DIFFICULTY,
  type BotDifficultyId,
  type BotDifficultyPreset,
} from '@arena/shared/ai/BotDifficulty';
import type { CharacterHandle, PhysicsWorld } from '@arena/shared/physics/PhysicsWorld';
import { explosionImpulseAt } from '@arena/shared/physics/ExplosionImpulse';
import { WEAPONS, type WeaponId } from '@arena/shared/weapons/WeaponTypes';
import type { SkinConfig } from '@arena/shared/customization/SkinConfig';
import type { TeamId } from '@arena/shared/teams/TeamConfig';

import { Player } from '../schema/GameState.ts';
import type { ShotSpec } from '../weapons/BaseWeapon.ts';
import { WeaponInventory } from '../weapons/WeaponInventory.ts';
import { writeWeaponSlots } from '../weapons/weaponSchema.ts';
import { backpackDefinition } from '@arena/shared/customization/BackpackConfig';
import { BotBrain, type BotIntent } from './BotBrain.ts';
import { BotPerception, canSpot } from './BotPerception.ts';
import type { NavGrid } from './NavGrid.ts';

/** Was ein Bot von der Welt wissen muss. */
export interface BotWorld {
  players: () => Player[];
  physics: PhysicsWorld | null;
  /** Begehbares Raster fuer die Wegfindung (fehlt = Bots laufen geradeaus) */
  nav?: NavGrid | null;
  /** Wie viele Bauteile dieser Bot gerade in der Welt hat (Bau-Deckel) */
  ownedPieces?: (botId: string) => number;
  /** Team eines Spielers (fuer Deckung von Teamkameraden) */
  teamOf?: (playerId: string) => TeamId;
  spawnProjectile: (ownerId: string, owner: Player, shot: ShotSpec) => void;
  requestBuild: (
    botId: string,
    type: BuildPieceType,
    gridX: number,
    gridY: number,
    gridZ: number,
    rotationY: number
  ) => boolean;
}

export interface BotOptions {
  id: string;
  name: string;
  spawnX: number;
  spawnZ: number;
  weaponId: WeaponId;
  difficulty?: BotDifficultyId;
  /** Aussehen des Bots (Skin, Akzent, Rucksack) */
  look?: Partial<SkinConfig>;
  /** Team im Teammodus ('blue' | 'red'), sonst 'none' */
  team?: TeamId;
}

const TELEPORT_THRESHOLD = 3;
/** Fairness: nach dem Wechsel auf die Schrotflinte wartet der Bot kurz. */
const SHOTGUN_READY_DELAY_MS = 350;
/** Ab hier gilt ein Wegpunkt als erreicht (m) */
const WAYPOINT_REACHED = 0.8;
/** Hoehenunterschied, ab dem ein Wegpunkt noch nicht erreicht ist (m) */
const WAYPOINT_HEIGHT_TOLERANCE = 1.2;

/**
 * BotController - fuehrt aus, was das BotBrain entscheidet.
 *
 * Haelt Kapsel, Munition und die geglaettete Zielrichtung. Bewegung laeuft ueber
 * Rapier, Zielen mit Traegheit (kein Aimbot), Schiessen mit Streuung.
 */
export class BotController {
  public readonly player: Player;
  public readonly inventory: WeaponInventory;

  private readonly preferredWeapon: WeaponId;
  private difficulty: BotDifficultyPreset;
  private readonly brain = new BotBrain();
  private perception: BotPerception | null = null;

  private character: CharacterHandle | null = null;
  private velocityY = 0;
  private grounded = false;
  /** Wegstoss einer Explosion (Rocket-Jump fuer Bots) */
  private impulseX = 0;
  private impulseZ = 0;
  private impulseTime = 0;
  private debugX = 0;
  private debugZ = 0;
  private debugMoveAt = 0;
  private debugLogAt = 0;

  /** Geglaettete Zielrichtung - wird pro Tick nachgezogen, nicht gesetzt */
  private aim: Vec3Like = { x: 0, y: 0, z: -1 };
  private lastTargetId: string | null = null;
  private targetSince = 0;
  /** Ab wann die aktuelle Waffe schussbereit ist (Schrotflinte: Wechsel-Delay) */
  private readyAt = 0;

  /** Aktueller Pfad (Identitaet merken, damit der Index nicht verrutscht) */
  private pathSource: Vec3Like[] | null = null;
  private pathIndex = 0;

  constructor(options: BotOptions) {
    this.preferredWeapon = options.weaponId;
    this.difficulty = BOT_DIFFICULTIES[options.difficulty ?? DEFAULT_DIFFICULTY];

    this.player = new Player();
    this.player.id = options.id;
    this.player.name = options.name;
    this.player.color = 0xef4444; // rote Figuren
    this.player.isBot = true;
    if (options.team) this.player.team = options.team;
    // Skin unterscheidet die Bots zusaetzlich zur roten Teamfarbe
    const look = options.look ?? {};
    if (look.skinId) this.player.skinId = look.skinId;
    if (look.accentColor) this.player.accentColor = look.accentColor;
    if (look.backpackId) this.player.backpackId = look.backpackId;
    this.player.x = options.spawnX;
    this.player.y = 0;
    this.player.z = options.spawnZ;
    this.player.ry = 0;
    this.player.hp = PLAYER.maxHp;
    this.player.score = 0;
    this.player.alive = true;
    this.player.respawnAt = 0;
    // Bots sind nicht Teil des Loot-Systems: das Loadout steht fest, kein Schild
    this.player.shield = 0;

    this.inventory = new WeaponInventory();
    // Bots tragen denselben Rucksack wie ihr Look - der Munitions-Rucksack
    // vergroessert auch bei ihnen das Magazin.
    this.inventory.setAmmoMultiplier(
      backpackDefinition(this.player.backpackId).maxAmmoMultiplier
    );
    // Ein Bot braucht Schrotflinte (Nahkampf) und Blaster (Distanz) in Slots
    this.inventory.setLoadout(
      ['pistol', 'shotgun', 'blaster'],
      options.weaponId === 'blaster' ? 'blaster' : 'shotgun'
    );
    this.inventory.switchTo(options.weaponId, Date.now());
    this.readyAt = Date.now() + (options.weaponId === 'shotgun' ? SHOTGUN_READY_DELAY_MS : 0);
    this.syncWeaponSchema();
  }

  public get weaponName(): string {
    return WEAPONS[this.preferredWeapon].name;
  }

  public get state(): string {
    return this.brain.state;
  }

  /** Zeitstempel, ab dem die Waffe schussbereit ist (fuer Tests/Diagnose). */
  public get weaponReadyAt(): number {
    return this.readyAt;
  }

  public setDifficulty(difficulty: BotDifficultyId): void {
    this.difficulty = BOT_DIFFICULTIES[difficulty];
  }

  /** Vom Raum aufgerufen, wenn der Bot getroffen wurde (loest TURTLE aus). */
  public notifyDamage(now: number): void {
    this.brain.notifyDamage(now);
  }

  /**
   * Druckwelle auf den Bot: echte Geschwindigkeit nach oben und zur Seite.
   *
   * Der Bot bleibt eine kinematische Kapsel; der Impuls wird deshalb als
   * zusaetzliche Bewegung in `applyMovement` eingerechnet und klingt ab.
   */
  public applyExplosionImpulse(
    center: { x: number; y: number; z: number },
    radius: number,
    power: number
  ): void {
    if (!this.player.alive) return;

    const impulse = explosionImpulseAt(
      center,
      { x: this.player.x, y: this.player.y + PLAYER.eyeHeight * 0.5, z: this.player.z },
      radius,
      power,
      { upBias: 0.8, minimumUp: 0.55 }
    );
    if (impulse.magnitude < 0.3) return;

    this.velocityY += impulse.y;
    this.impulseX += impulse.x;
    this.impulseZ += impulse.z;
    this.impulseTime = Math.max(this.impulseTime, 0.55);
    this.grounded = false;
  }

  public resetAfterRespawn(): void {
    const now = Date.now();
    this.inventory.reset();
    // Bots behalten ihr Loadout (Spitzhacke + Pistole/Schrot/Blaster) - sonst
    // stuenden sie nach dem ersten Tod ohne Schusswaffe da, denn `reset()`
    // laesst nur die Spitzhacke uebrig.
    this.inventory.setLoadout(['pistol', 'shotgun', 'blaster'], this.preferredWeapon);
    this.inventory.switchTo(this.preferredWeapon, now);
    this.readyAt = now + (this.preferredWeapon === 'shotgun' ? SHOTGUN_READY_DELAY_MS : 0);
    this.velocityY = 0;
    this.grounded = false;
    this.impulseX = 0;
    this.impulseZ = 0;
    this.impulseTime = 0;
    this.lastTargetId = null;
    this.targetSince = 0;
    this.pathSource = null;
    this.pathIndex = 0;
    this.brain.invalidatePath();
    this.syncWeaponSchema();
  }

  /** Kapsel beim naechsten Update neu erzeugen (nach Respawn). */
  public resetPosition(): void {
    this.character = null;
    this.velocityY = 0;
    this.grounded = false;
    this.impulseX = 0;
    this.impulseZ = 0;
    this.impulseTime = 0;
  }

  /**
   * Bot aus der laufenden Welt nehmen (Bot-Zahl zur Laufzeit senken).
   *
   * Anders als `resetWorld()` wird hier die Kapsel wirklich aus der Physik
   * entfernt - sonst bliebe ein unsichtbarer Collider stehen, an dem Spieler
   * und Schuesse haengen bleiben.
   */
  public detach(physics: PhysicsWorld | null): void {
    if (this.character && physics) physics.removeCollider(this.character.collider);
    this.resetWorld();
  }

  /**
   * Neue Physikwelt (Rundenwechsel): Kapsel **und** Sensorik verwerfen.
   * `BotPerception` haelt eine Referenz auf die alte Rapier-Welt.
   */
  public resetWorld(): void {
    this.character = null;
    this.perception = null;
    this.velocityY = 0;
    this.grounded = false;
    this.impulseX = 0;
    this.impulseZ = 0;
    this.impulseTime = 0;
    this.lastTargetId = null;
    this.targetSince = 0;
    this.pathSource = null;
    this.pathIndex = 0;
    this.brain.invalidatePath();
  }

  /** Bot an eine neue Stelle setzen (Rundenstart). */
  public relocate(x: number, z: number, y = 0): void {
    this.player.x = x;
    this.player.y = y;
    this.player.z = z;
    this.player.ry = Math.atan2(x, z);
    this.resetWorld();
  }

  public update(now: number, deltaSeconds: number, world: BotWorld): void {
    if (!this.player.alive) return;

    const physics = world.physics;
    if (!physics) return;

    // Sicherheitsnetz: aus der Welt gefallen (unter dem Boden, kein Grund mehr)
    if (!Number.isFinite(this.player.y) || this.player.y < -5) {
      console.warn(
        `[Bot] ${this.player.name} faellt aus der Welt (y=${this.player.y}, x=${this.player.x}, z=${this.player.z}) - Respawn`
      );
      this.player.y = 0;
      this.player.hp = 0;
      this.player.alive = false;
      this.player.respawnAt = now + 500;
      this.velocityY = 0;
      this.grounded = false;
      this.impulseX = 0;
      this.impulseZ = 0;
      this.impulseTime = 0;
      this.character = null;
      return;
    }

    if (!this.perception) this.perception = new BotPerception(physics);

    this.ensureCharacter(physics);

    const target = this.findTarget(world);
    if (target && target.id !== this.lastTargetId) {
      this.lastTargetId = target.id;
      this.targetSince = now;
    } else if (!target) {
      this.lastTargetId = null;
      this.targetSince = 0;
    }

    const eye = {
      x: this.player.x,
      y: this.player.y + PLAYER.eyeHeight,
      z: this.player.z,
    };

    const intent = this.brain.think({
      now,
      deltaSeconds,
      bot: this.player,
      target,
      perception: this.perception,
      eye,
      nav: world.nav ?? null,
      ownedPieces: world.ownedPieces?.(this.player.id) ?? 0,
      teamOf: world.teamOf,
      requestBuild: (type, gridX, gridY, gridZ, rotationY) =>
        world.requestBuild(this.player.id, type, gridX, gridY, gridZ, rotationY),
    });

    this.applyMovement(physics, intent, this.resolveMove(intent), deltaSeconds);

    if (process.env.BOT_DEBUG === '1') {
      if (this.debugMoveAt === 0) this.debugMoveAt = now;
      const moved = Math.hypot(this.player.x - this.debugX, this.player.z - this.debugZ);
      if (moved < 0.05) {
        if (now - this.debugMoveAt > 2500 && now - this.debugLogAt > 2000) {
          this.debugLogAt = now;
          const probe = physics.raycast(
            { x: this.player.x, y: this.player.y + 0.9, z: this.player.z },
            { x: Math.sin(this.player.ry), y: 0, z: Math.cos(this.player.ry) },
            3,
            this.player.id
          );
          console.warn(
            `[BotDebug] ${this.player.name} state=${this.brain.state} ` +
              `pos=${this.player.x.toFixed(1)}/${this.player.y.toFixed(2)}/${this.player.z.toFixed(1)} ` +
              `grounded=${this.grounded} path=${intent.path?.length ?? 0} ` +
              `stall=${((now - this.debugMoveAt) / 1000).toFixed(1)}s ` +
              `move=${intent.moveX.toFixed(2)}/${intent.moveZ.toFixed(2)} ` +
              `probe=${probe ? `${probe.kind}@${probe.distance.toFixed(2)}m` : 'frei'}`
          );
        }
      } else {
        this.debugMoveAt = now;
        this.debugX = this.player.x;
        this.debugZ = this.player.z;
      }
    }

    this.applyAim(intent, deltaSeconds);
    this.applyWeapon(intent, now);
    this.tryShoot(now, intent, target, world);

    this.syncWeaponSchema();
  }

  // --- Ausfuehrung -------------------------------------------------------
  private ensureCharacter(physics: PhysicsWorld): void {
    if (!this.character) {
      this.character = physics.createCharacter({
        x: this.player.x,
        z: this.player.z,
        feetY: this.player.y,
        ownerId: this.player.id,
      });
      return;
    }

    const current = physics.getCharacterPosition(this.character);
    const drift = Math.hypot(current.x - this.player.x, current.z - this.player.z);
    if (drift > TELEPORT_THRESHOLD || Math.abs(current.feetY - this.player.y) > TELEPORT_THRESHOLD) {
      physics.setCharacterPosition(this.character, this.player.x, this.player.y, this.player.z);
    }
  }

  /**
   * Bewegungsrichtung fuer diesen Tick: Wegpunkt aus dem Pfad oder direkt die
   * Richtung aus dem Intent. Ist der Pfad leer, gilt die Intent-Richtung.
   */
  private resolveMove(intent: BotIntent): Vec3Like {
    const path = intent.path;
    if (!path || path.length === 0) {
      this.pathSource = null;
      this.pathIndex = 0;
      return { x: intent.moveX, y: 0, z: intent.moveZ };
    }

    if (path !== this.pathSource) {
      this.pathSource = path;
      this.pathIndex = 0;
    }

    // erreichte Wegpunkte ueberspringen (auch mehrere auf einmal)
    while (this.pathIndex < path.length - 1) {
      const waypoint = path[this.pathIndex]!;
      const horizontal = Math.hypot(waypoint.x - this.player.x, waypoint.z - this.player.z);
      const vertical = Math.abs(waypoint.y - this.player.y);
      if (horizontal >= WAYPOINT_REACHED || vertical > WAYPOINT_HEIGHT_TOLERANCE) break;
      this.pathIndex += 1;
    }

    const waypoint = path[this.pathIndex]!;
    const dx = waypoint.x - this.player.x;
    const dz = waypoint.z - this.player.z;
    const length = Math.hypot(dx, dz);

    if (length < 1e-3) return { x: intent.moveX, y: 0, z: intent.moveZ };
    return { x: dx / length, y: 0, z: dz / length };
  }

  private applyMovement(
    physics: PhysicsWorld,
    intent: BotIntent,
    move: Vec3Like,
    deltaSeconds: number
  ): void {
    const character = this.character;
    if (!character) return;

    const speed = PLAYER.moveSpeed * this.difficulty.moveFactor;
    const jump = intent.jump;

    if (jump && this.grounded) {
      this.velocityY = PLAYER.jumpSpeed;
      this.grounded = false;
    }

    if (this.grounded) {
      this.velocityY = 0;
    } else {
      this.velocityY += PLAYER.gravity * deltaSeconds;
    }

    // Explosions-Wegstoss klingt schnell ab, hebt den Bot aber spuerbar an.
    if (this.impulseTime > 0) {
      this.impulseTime = Math.max(0, this.impulseTime - deltaSeconds);
      const drag = Math.exp(-4.5 * deltaSeconds);
      this.impulseX *= drag;
      this.impulseZ *= drag;
      if (this.impulseTime === 0) {
        this.impulseX = 0;
        this.impulseZ = 0;
      }
    }

    const result = physics.moveCharacter(character, {
      x: (move.x * speed + this.impulseX) * deltaSeconds,
      y: this.velocityY * deltaSeconds,
      z: (move.z * speed + this.impulseZ) * deltaSeconds,
    });

    this.grounded = result.grounded;

    // Arena-Grenze: nicht hinauslaufen, sonst faellt der Bot ins Leere.
    // Die gespielte Welt ist 120 m breit - nicht die 56 m der Alt-Arena.
    // Der kleine Zusatzabstand haelt die Figur sicher innerhalb der Kante,
    // auch wenn ein Huftritt auf einer Kante sie kurz nach draussen schiebt.
    const limit = WORLD.halfSize - PLAYER.radius - 0.1;
    const clampedX = Math.max(-limit, Math.min(limit, result.x));
    const clampedZ = Math.max(-limit, Math.min(limit, result.z));

    if (clampedX !== result.x || clampedZ !== result.z) {
      physics.setCharacterPosition(character, clampedX, Math.max(0, result.y), clampedZ);
      this.player.x = clampedX;
      this.player.z = clampedZ;
      this.player.y = Math.max(0, result.y);
    } else {
      this.player.x = result.x;
      this.player.y = result.y;
      this.player.z = result.z;
    }
  }

  /** Zielen mit Traegheit: die Richtung wird pro Tick nur begrenzt nachgezogen. */
  private applyAim(intent: BotIntent, deltaSeconds: number): void {
    if (!intent.aimAt) return;

    const desired = normalize3({
      x: intent.aimAt.x - this.player.x,
      y: intent.aimAt.y - (this.player.y + PLAYER.eyeHeight),
      z: intent.aimAt.z - this.player.z,
    });

    if (desired.x === 0 && desired.y === 0 && desired.z === 0) return;

    const dot = Math.min(1, Math.max(-1,
      this.aim.x * desired.x + this.aim.y * desired.y + this.aim.z * desired.z));
    const angle = Math.acos(dot);
    const maxStep = this.difficulty.turnRate * deltaSeconds;

    if (angle <= maxStep || angle < 1e-4) {
      this.aim = desired;
    } else {
      const t = maxStep / angle;
      this.aim = normalize3({
        x: this.aim.x + (desired.x - this.aim.x) * t,
        y: this.aim.y + (desired.y - this.aim.y) * t,
        z: this.aim.z + (desired.z - this.aim.z) * t,
      });
    }

    this.player.ry = Math.atan2(-this.aim.x, -this.aim.z);
  }

  private applyWeapon(intent: BotIntent, now: number): void {
    if (this.inventory.currentId === intent.weaponId) return;
    this.inventory.switchTo(intent.weaponId, now);

    // Ein Schrot-One-Shot soll sich nicht wie ein Aimbot anfuehlen
    if (intent.weaponId === 'shotgun') this.readyAt = now + SHOTGUN_READY_DELAY_MS;
  }

  private tryShoot(now: number, intent: BotIntent, target: Player | null, world: BotWorld): void {
    if (!intent.shoot || !intent.aimAt) return;
    if (now - this.targetSince < this.difficulty.reactionMs) return;
    if (now < this.readyAt) return;

    const distance = target
      ? Math.hypot(target.x - this.player.x, target.z - this.player.z)
      : 0;

    // Bauteile duerfen auch ausserhalb der Zielreichweite beschossen werden
    const breaching = this.brain.state === 'BREACH';
    if (!breaching && distance > this.difficulty.shootRange) return;

    // Streuung: kleine Abweichung auf die geglaettete Zielrichtung
    const error = this.difficulty.aimError;
    const direction = normalize3({
      x: this.aim.x + (Math.random() - 0.5) * 2 * error,
      y: this.aim.y + (Math.random() - 0.5) * 2 * error,
      z: this.aim.z + (Math.random() - 0.5) * 2 * error,
    });

    this.inventory.tryFire(now, {
      origin: {
        x: this.player.x,
        y: this.player.y + PLAYER.eyeHeight,
        z: this.player.z,
      },
      direction,
      ownerId: this.player.id,
      color: this.player.color,
      spawn: (shot) => world.spawnProjectile(this.player.id, this.player, shot),
    });
  }

  // --- Zielwahl ----------------------------------------------------------
  private findTarget(world: BotWorld): Player | null {
    let nearestHuman: Player | null = null;
    let nearestHumanDistance = Infinity;
    let nearestOther: Player | null = null;
    let nearestOtherDistance = Infinity;

    for (const player of world.players()) {
      const distance = Math.hypot(player.x - this.player.x, player.z - this.player.z);

      // Nur Gegner, und getarnte Spieler im hohen Gras erst auf naechster
      // Naehe: die Reichweite kommt aus derselben Regel wie die Sensorik.
      if (!canSpot(this.player, player, distance, this.difficulty.sightRange)) continue;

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

  private syncWeaponSchema(): void {
    writeWeaponSlots(this.player, this.inventory);
    this.player.currentWeaponId = this.inventory.currentId;
    this.player.ammo = this.inventory.ammo;
    this.player.isReloading = this.inventory.isReloading;
    this.player.reloadEndsAt = this.inventory.reloadFinishedAt;
  }
}

function normalize3(vector: Vec3Like): Vec3Like {
  const length = Math.hypot(vector.x, vector.y, vector.z);
  if (length < 1e-6) return { x: 0, y: 0, z: 0 };
  return { x: vector.x / length, y: vector.y / length, z: vector.z / length };
}
