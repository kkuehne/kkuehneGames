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

/** Treffer, wie ihn ein Raycast liefert. */
export interface RaycastHitLike {
  kind: string;
  ownerId: string | null;
  distance: number;
  x: number;
  y: number;
  z: number;
  nx?: number;
  ny?: number;
  nz?: number;
}

/** Minimaler Ausschnitt der Physik, den Strahl-Tests brauchen. */
export interface RaycastSource {
  raycast: (
    origin: Vec3Like,
    direction: Vec3Like,
    maxToi: number,
    ignoreOwnerId?: string
  ) => RaycastHitLike | null;
}

export interface TraceHit {
  kind: 'player' | 'piece' | 'arena' | 'crate' | 'barrel';
  ownerId: string | null;
  x: number;
  y: number;
  z: number;
  /** Flaechennormale am Trefferpunkt */
  nx: number;
  ny: number;
  nz: number;
  /** Absolute Flugstrecke bis zu diesem Treffer */
  distance: number;
  /** Schaden an dieser Stelle (nach Abfall und Durchschlag) */
  damage: number;
}

export interface ShotTrace {
  hits: TraceHit[];
  endPoint: Vec3Like;
  travelled: number;
  /** true = der Strahl wurde gestoppt (Spieler, Wand, Kiste, Boden) */
  stopped: boolean;
}

/** Wie viel Energie ein Projektil pro durchschlagenem Bauteil behaelt. */
export const PIERCE_RETENTION = 0.6;

/** Achsenparallele Huelle eines Bauteils. */
export interface BoundsLike {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

/**
 * Abstand eines Punktes zu einer Box (0 = Punkt liegt im Volumen).
 *
 * Fuer Explosionen zaehlt der naechste Punkt des Bauteils, nicht sein Mittel-
 * punkt: eine 4 m breite Wand, deren Mitte 6 m entfernt ist, liegt mit ihrer
 * Kante trotzdem in einem 4,5-m-Radius.
 */
export function distanceToBounds(bounds: BoundsLike, point: Vec3Like): number {
  const dx = Math.max(bounds.minX - point.x, 0, point.x - bounds.maxX);
  const dy = Math.max(bounds.minY - point.y, 0, point.y - bounds.maxY);
  const dz = Math.max(bounds.minZ - point.z, 0, point.z - bounds.maxZ);
  return Math.hypot(dx, dy, dz);
}

/**
 * Strahl mit Durchschlag.
 *
 * Laeuft bis zu `pierce` Bauteile weiter; jedes kostet 40 % Energie. Spieler,
 * Kisten, Boden und (nach dem letzten Durchschlag) Waende stoppen den Strahl.
 * Die zurueckgelegte Strecke zaehlt fuer den Schadensabfall ueber die ganze
 * Flugbahn.
 */
export function traceShot(
  physics: RaycastSource | null,
  origin: Vec3Like,
  direction: Vec3Like,
  maxDistance: number,
  ignoreOwnerId: string,
  startDistance: number,
  baseDamage: number,
  falloff: { start: number; end: number; min: number },
  pierce: number
): ShotTrace {
  const hits: TraceHit[] = [];
  let point = { x: origin.x, y: origin.y, z: origin.z };
  let travelled = startDistance;

  if (!physics) {
    return {
      hits,
      endPoint: {
        x: origin.x + direction.x * maxDistance,
        y: origin.y + direction.y * maxDistance,
        z: origin.z + direction.z * maxDistance,
      },
      travelled: startDistance + maxDistance,
      stopped: false,
    };
  }

  let remaining = maxDistance;
  let damage = baseDamage;
  const maxPierce = Math.max(0, Math.floor(pierce));

  for (let attempt = 0; attempt <= maxPierce; attempt += 1) {
    const hit = physics.raycast(point, direction, remaining, ignoreOwnerId);

    if (!hit) {
      point = {
        x: point.x + direction.x * remaining,
        y: point.y + direction.y * remaining,
        z: point.z + direction.z * remaining,
      };
      travelled += remaining;
      return { hits, endPoint: point, travelled, stopped: false };
    }

    point = { x: hit.x, y: hit.y, z: hit.z };
    travelled += hit.distance;

    hits.push({
      kind: hit.kind as TraceHit['kind'],
      ownerId: hit.ownerId,
      x: hit.x,
      y: hit.y,
      z: hit.z,
      nx: hit.nx ?? 0,
      ny: hit.ny ?? 0,
      nz: hit.nz ?? 0,
      distance: travelled,
      damage: damageAtDistance(damage, travelled, falloff.start, falloff.end, falloff.min),
    });

    if (hit.kind !== 'piece') {
      return { hits, endPoint: point, travelled, stopped: true };
    }

    if (attempt >= maxPierce) {
      return { hits, endPoint: point, travelled, stopped: true };
    }

    // Bauteile sind rund 0,3 m dick - der Strahl setzt dahinter wieder an.
    // Sonst trifft er aus dem Inneren der Wand sofort deren Rueckseite.
    const offset = 0.4;
    const rest = remaining - hit.distance - offset;
    if (rest <= 0.05) {
      return { hits, endPoint: point, travelled, stopped: true };
    }

    point = {
      x: hit.x + direction.x * offset,
      y: hit.y + direction.y * offset,
      z: hit.z + direction.z * offset,
    };
    remaining = rest;
    travelled += offset;
    damage *= PIERCE_RETENTION;
  }

  return { hits, endPoint: point, travelled, stopped: false };
}

/**
 * Erreicht die Druckwelle das Ziel oder steht Deckung dazwischen?
 *
 * Der Strahl startet leicht versetzt, damit er nicht in der Wand steckt, an der
 * die Rakete detoniert ist. Jeder Treffer auf dem Weg - Kiste, Bauteil oder
 * fremder Koerper - blockiert den Splash. Der eigene Koerper wird ignoriert.
 */
export function explosionReaches(
  physics: RaycastSource | null,
  from: Vec3Like,
  target: Vec3Like,
  ignoreOwnerId: string
): boolean {
  if (!physics) return true;

  const delta = { x: target.x - from.x, y: target.y - from.y, z: target.z - from.z };
  const length = Math.hypot(delta.x, delta.y, delta.z);
  if (length < 0.2) return true;

  const direction = { x: delta.x / length, y: delta.y / length, z: delta.z / length };
  const offset = 0.35;
  const start = {
    x: from.x + direction.x * offset,
    y: from.y + direction.y * offset,
    z: from.z + direction.z * offset,
  };

  const maxToi = Math.max(0.05, length - offset - 0.35);
  return physics.raycast(start, direction, maxToi, ignoreOwnerId) === null;
}
