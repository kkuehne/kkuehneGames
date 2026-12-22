import type {
  BuildPieceType,
} from '@arena/shared/building/BuildingConfig';
import {
  PLAYER,
  type Vec3Like,
} from '@arena/shared/config/GameConfig';
import {
  BOT_DIFFICULTIES,
  DEFAULT_DIFFICULTY,
  type BotDifficultyId,
  type BotDifficultyPreset,
} from '@arena/shared/ai/BotDifficulty';
import type {
  CharacterHandle,
  PhysicsWorld,
} from '@arena/shared/physics/PhysicsWorld';
import {
  explosionImpulseAt,
} from '@arena/shared/physics/ExplosionImpulse';
import {
  WEAPONS,
  type WeaponId,
} from '@arena/shared/weapons/WeaponTypes';
import type {
  SkinConfig,
} from '@arena/shared/customization/SkinConfig';
import type {
  TeamId,
} from '@arena/shared/teams/TeamConfig';
import {
  Player,
} from '../schema/GameState.ts';
import type {
  ShotSpec,
} from '../weapons/BaseWeapon.ts';
import {
  WeaponInventory,
} from '../weapons/WeaponInventory.ts';
import {
  backpackDefinition,
} from '@arena/shared/customization/BackpackConfig';
import {
  BotBrain,
} from './BotBrain.ts';
import {
  BotPerception,
  canSpot,
} from './BotPerception.ts';
import type {
  NavGrid,
} from './NavGrid.ts';
import { BotMotion } from './BotMotion.ts';
import { BotWeapons } from './BotWeapons.ts';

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

export const TELEPORT_THRESHOLD = 3;
/** Fairness: nach dem Wechsel auf die Schrotflinte wartet der Bot kurz. */
export const SHOTGUN_READY_DELAY_MS = 350;
/** Ab hier gilt ein Wegpunkt als erreicht (m) */
export const WAYPOINT_REACHED = 0.8;
/** Hoehenunterschied, ab dem ein Wegpunkt noch nicht erreicht ist (m) */
export const WAYPOINT_HEIGHT_TOLERANCE = 1.2;

/**
 * BotController - fuehrt aus, was das BotBrain entscheidet.
 *
 * Haelt Kapsel, Munition und die geglaettete Zielrichtung. Bewegung laeuft ueber
 * Rapier, Zielen mit Traegheit (kein Aimbot), Schiessen mit Streuung.
 */
export class BotController {
  public readonly player: Player;
  public readonly inventory: WeaponInventory;
  public readonly preferredWeapon: WeaponId;
  public difficulty: BotDifficultyPreset;
  public readonly brain = new BotBrain();
  public perception: BotPerception | null = null;
  public character: CharacterHandle | null = null;
  public velocityY = 0;
  public grounded = false;
  /** Wegstoss einer Explosion (Rocket-Jump fuer Bots) */
  public impulseX = 0;
  public impulseZ = 0;
  public impulseTime = 0;
  public debugX = 0;
  public debugZ = 0;
  public debugMoveAt = 0;
  public debugLogAt = 0;
  /** Geglaettete Zielrichtung - wird pro Tick nachgezogen, nicht gesetzt */
  public aim: Vec3Like = { x: 0, y: 0, z: -1 };
  public lastTargetId: string | null = null;
  public targetSince = 0;
  /** Ab wann die aktuelle Waffe schussbereit ist (Schrotflinte: Wechsel-Delay) */
  public readyAt = 0;
  /** Aktueller Pfad (Identitaet merken, damit der Index nicht verrutscht) */
  public pathSource: Vec3Like[] | null = null;
  public pathIndex = 0;

  public readonly botMotion = new BotMotion(this);
  public readonly botWeapons = new BotWeapons(this);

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
    this.botWeapons.syncWeaponSchema();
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
    this.botWeapons.syncWeaponSchema();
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

    this.botMotion.ensureCharacter(physics);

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

    this.botMotion.applyMovement(physics, intent, this.botMotion.resolveMove(intent), deltaSeconds);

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

    this.botMotion.applyAim(intent, deltaSeconds);
    this.botWeapons.applyWeapon(intent, now);
    this.botWeapons.tryShoot(now, intent, target, world);

    this.botWeapons.syncWeaponSchema();
  }

  // --- Zielwahl ----------------------------------------------------------
  public findTarget(world: BotWorld): Player | null {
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
}

export function normalize3(vector: Vec3Like): Vec3Like {
  const length = Math.hypot(vector.x, vector.y, vector.z);
  if (length < 1e-6) return { x: 0, y: 0, z: 0 };
  return { x: vector.x / length, y: vector.y / length, z: vector.z / length };
}
