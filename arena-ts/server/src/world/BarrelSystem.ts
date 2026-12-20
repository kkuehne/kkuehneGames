/**
 * BarrelSystem - autoritative Explosiv-Faesser auf dem Server.
 *
 * Jedes Fass ist ein dynamischer Rapier-Zylinder. Der Server schreibt seine
 * Transform-Werte in das Colyseus-Schema; der Client zeichnet daraus dieselbe
 * Bewegung. Treffer und Druckwellen zuenden ein Fass, die Explosion laeuft
 * ueber den normalen Schadenspfad des Raums und schleudert benachbarte
 * Faesser weg (Kettenreaktion mit begrenzter Tiefe).
 */

import { BARREL, type BarrelSpawn } from '@arena/shared/world/Barrels';
import { explosionImpulseAt } from '@arena/shared/physics/ExplosionImpulse';
import type { DynamicBodyHandle, PhysicsWorld } from '@arena/shared/physics/PhysicsWorld';

import type { GameState } from '../schema/GameState.ts';
import { Barrel } from '../schema/GameState.ts';

interface BarrelEntry {
  readonly id: string;
  readonly spawn: BarrelSpawn;
  readonly handle: DynamicBodyHandle;
  hp: number;
  lastX: number;
  lastY: number;
  lastZ: number;
  lastQx: number;
  lastQy: number;
  lastQz: number;
  lastQw: number;
}

export interface BarrelExplosion {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly radius: number;
  readonly damage: number;
  readonly byId: string | null;
  readonly depth: number;
}

/**
 * Wird vom Raum gesetzt: Schaden an Spielern/Bauteilen und Broadcast.
 * Die Kettenreaktion bleibt **hier**, damit der Raum nicht rekursiv wird.
 */
export type BarrelExplosionHandler = (explosion: BarrelExplosion) => void;

export class BarrelSystem {
  private readonly entries = new Map<string, BarrelEntry>();
  public onExplode: BarrelExplosionHandler | null = null;

  constructor(
    private readonly state: GameState,
    private readonly physics: PhysicsWorld
  ) {}

  public get count(): number {
    return this.entries.size;
  }

  /** Alte Welt verwerfen und die Faesser einer neuen Runde aufstellen. */
  public reset(spawns: readonly BarrelSpawn[]): void {
    for (const entry of this.entries.values()) this.physics.removeBody(entry.handle);
    this.entries.clear();
    this.state.barrels.clear();

    for (const spawn of spawns) {
      // Etwas ueber dem Boden: der Koerper faellt im ersten Schritt auf die
      // Landschaft, statt im Heightfield zu stecken.
      const handle = this.physics.addDynamicCylinder({
        x: spawn.x,
        y: spawn.y + 0.08,
        z: spawn.z,
        radius: BARREL.radius,
        halfHeight: BARREL.halfHeight,
        kind: 'barrel',
        ownerId: spawn.id,
      });

      const schema = new Barrel();
      schema.id = spawn.id;
      schema.x = spawn.x;
      schema.y = spawn.y + BARREL.halfHeight;
      schema.z = spawn.z;
      schema.qw = 1;

      this.state.barrels.set(spawn.id, schema);
      this.entries.set(spawn.id, {
        id: spawn.id,
        spawn,
        handle,
        hp: BARREL.hp,
        lastX: schema.x,
        lastY: schema.y,
        lastZ: schema.z,
        lastQx: 0,
        lastQy: 0,
        lastQz: 0,
        lastQw: 1,
      });
    }
  }

  /** Transform-Werte aus Rapier ins Schema spiegeln. */
  public update(): void {
    for (const entry of [...this.entries.values()]) {
      const transform = this.physics.getBodyTransform(entry.handle);

      // Aus der Welt gefallen (Loch, Kante): entfernen statt ewig zu fallen
      if (!Number.isFinite(transform.y) || transform.y < -40) {
        this.remove(entry);
        continue;
      }

      const schema = this.state.barrels.get(entry.id);
      if (!schema) continue;

      if (Math.abs(transform.x - entry.lastX) > 0.005) {
        schema.x = round(transform.x, 3);
        entry.lastX = transform.x;
      }
      if (Math.abs(transform.y - entry.lastY) > 0.005) {
        schema.y = round(transform.y, 3);
        entry.lastY = transform.y;
      }
      if (Math.abs(transform.z - entry.lastZ) > 0.005) {
        schema.z = round(transform.z, 3);
        entry.lastZ = transform.z;
      }
      if (Math.abs(transform.qx - entry.lastQx) > 0.002) {
        schema.qx = round(transform.qx, 4);
        entry.lastQx = transform.qx;
      }
      if (Math.abs(transform.qy - entry.lastQy) > 0.002) {
        schema.qy = round(transform.qy, 4);
        entry.lastQy = transform.qy;
      }
      if (Math.abs(transform.qz - entry.lastQz) > 0.002) {
        schema.qz = round(transform.qz, 4);
        entry.lastQz = transform.qz;
      }
      if (Math.abs(transform.qw - entry.lastQw) > 0.002) {
        schema.qw = round(transform.qw, 4);
        entry.lastQw = transform.qw;
      }
    }
  }

  /** Schaden an einem Fass; bei 0 HP zuendet es. */
  public damage(id: string, amount: number, byId: string | null, depth = 0): boolean {
    const entry = this.entries.get(id);
    if (!entry || amount <= 0) return false;

    entry.hp -= amount;
    if (entry.hp > 0) return false;

    this.detonate(id, byId, depth);
    return true;
  }

  /**
   * Druckwelle in der Naehe: Faesser bekommen einen echten Rapier-Impuls und
   * zuenden, wenn sie im Radius liegen. `depth` begrenzt die Kettenreaktion.
   */
  public igniteNear(
    center: { x: number; y: number; z: number },
    radius: number,
    byId: string | null,
    depth = 0
  ): number {
    let ignited = 0;

    for (const entry of [...this.entries.values()]) {
      // Kann durch eine vorherige Kette bereits detoniert sein
      if (!this.entries.has(entry.id)) continue;

      const transform = this.physics.getBodyTransform(entry.handle);
      const distance = Math.hypot(
        transform.x - center.x,
        transform.y - center.y,
        transform.z - center.z
      );
      if (distance > radius) continue;

      const impulse = explosionImpulseAt(center, transform, radius, BARREL.impulsePower, {
        upBias: 0.55,
      });
      this.physics.applyBodyImpulse(entry.handle, impulse);

      if (depth < BARREL.chainDepth && distance <= radius * 0.85) {
        this.detonate(entry.id, byId, depth + 1);
        ignited += 1;
      }
    }

    return ignited;
  }

  /**
   * Ein Fass explodieren lassen.
   *
   * Reihenfolge: entfernen -> Schaden/Broadcast melden -> Nachbarfaesser
   * wegschleudern und ggf. zuenden. So kann ein Fass nicht zweimal explodieren.
   */
  public detonate(id: string, byId: string | null, depth = 0): void {
    const entry = this.entries.get(id);
    if (!entry) return;

    const transform = this.physics.getBodyTransform(entry.handle);
    this.remove(entry);

    this.onExplode?.({
      id,
      x: transform.x,
      y: transform.y,
      z: transform.z,
      radius: BARREL.explosionRadius,
      damage: BARREL.explosionDamage,
      byId,
      depth,
    });

    if (depth >= BARREL.chainDepth) return;

    for (const other of [...this.entries.values()]) {
      // Die rekursive Kette kann ein spaeteres Element schon entfernt haben
      if (!this.entries.has(other.id)) continue;

      const target = this.physics.getBodyTransform(other.handle);
      const distance = Math.hypot(
        target.x - transform.x,
        target.y - transform.y,
        target.z - transform.z
      );
      if (distance > BARREL.chainRadius) continue;

      const impulse = explosionImpulseAt(transform, target, BARREL.chainRadius, BARREL.impulsePower, {
        upBias: 0.6,
      });
      this.physics.applyBodyImpulse(other.handle, impulse);

      // Kettenzuendung nur im inneren Bereich - sonst raeumt eine Explosion
      // die halbe Karte.
      if (distance <= BARREL.chainRadius * 0.7) {
        this.detonate(other.id, byId, depth + 1);
      }
    }
  }

  /** Fass entfernen, ohne Schaden oder Kette (Rundenwechsel, Absturz). */
  private remove(entry: BarrelEntry): void {
    this.entries.delete(entry.id);
    this.state.barrels.delete(entry.id);
    this.physics.removeBody(entry.handle);
  }

  /** Nur fuer Tests/Diagnose: alle lebenden Fass-IDs. */
  public get ids(): string[] {
    return [...this.entries.keys()];
  }

  /** Nur fuer Tests: Rapier-Koerper eines Fasses. */
  public bodyOf(id: string): DynamicBodyHandle['body'] | null {
    return this.entries.get(id)?.handle.body ?? null;
  }
}

function round(value: number, decimals = 3): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}
