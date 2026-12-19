import type { Vec3Like } from '@arena/shared/config/GameConfig';
import { damageFalloffFactor } from '@arena/shared/weapons/WeaponTypes';

/**
 * Projektil-Physik - reine Rechenfunktionen, ohne Raum und ohne Schema.
 *
 * Jedes Projektil traegt seine Ballistik selbst mit (Schwerkraft, Beschleunigung,
 * Maximaltempo, Schadensabfall). Dadurch koennen Sniper, Rakete und Schrot im
 * selben Tick voellig unterschiedlich fliegen.
 */
export const PROJECTILE_GRAVITY = -9.81;

export interface BallisticParams {
  /** Anteil der Erdanziehung (0 = kein Fall) */
  gravityScale: number;
  /** Beschleunigung entlang der Flugrichtung in Einheiten/s² */
  acceleration: number;
  /** Hoechstgeschwindigkeit, 0 = unbegrenzt */
  maxSpeed: number;
}

export interface Velocity {
  vx: number;
  vy: number;
  vz: number;
}

export function speedOf(velocity: Velocity): number {
  return Math.hypot(velocity.vx, velocity.vy, velocity.vz);
}

/**
 * Geschwindigkeit fuer einen Tick fortschreiben.
 *
 * Reihenfolge: erst Beschleunigung (Rakete zuendet durch), dann Deckel auf
 * `maxSpeed`, dann Schwerkraft. Die Schwerkraft wirkt auch auf beschleunigte
 * Projektile, damit eine Rakete im Bogen fliegt.
 */
export function advanceVelocity(velocity: Velocity, params: BallisticParams, deltaSeconds: number): void {
  if (deltaSeconds <= 0) return;

  const speed = speedOf(velocity);

  if (params.acceleration > 0 && speed > 1e-4) {
    let next = speed + params.acceleration * deltaSeconds;
    if (params.maxSpeed > 0) next = Math.min(next, params.maxSpeed);

    const scale = next / speed;
    velocity.vx *= scale;
    velocity.vy *= scale;
    velocity.vz *= scale;
  } else if (params.maxSpeed > 0 && speed > params.maxSpeed) {
    const scale = params.maxSpeed / speed;
    velocity.vx *= scale;
    velocity.vy *= scale;
    velocity.vz *= scale;
  }

  if (params.gravityScale !== 0) {
    velocity.vy += PROJECTILE_GRAVITY * params.gravityScale * deltaSeconds;
  }
}

/** Einheitsrichtung der Flugbahn (0-Vektor, wenn das Projektil steht). */
export function directionOf(velocity: Velocity): Vec3Like {
  const speed = speedOf(velocity);
  if (speed < 1e-6) return { x: 0, y: 0, z: 0 };
  return { x: velocity.vx / speed, y: velocity.vy / speed, z: velocity.vz / speed };
}

/** Schaden nach zurueckgelegter Strecke. */
export function damageAtDistance(
  baseDamage: number,
  distance: number,
  falloffStart: number,
  falloffEnd: number,
  falloffMin: number
): number {
  return baseDamage * damageFalloffFactor(distance, falloffStart, falloffEnd, falloffMin);
}

/**
 * Splash-Schaden einer Explosion an einer Stelle.
 *
 * Der direkte Treffer rechnet seinen vollen Schaden schon selbst ab; hier kommt
 * nur die Druckwelle dazu: am Zentrum 55 % des Basisschadens, am Rand 0.
 */
export function explosionDamageAt(baseDamage: number, distance: number, radius: number): number {
  if (radius <= 0 || distance >= radius) return 0;
  const falloff = 1 - distance / radius;
  return baseDamage * 0.55 * falloff;
}
