/**
 * Geometrie-Helfer, die Server und Client gleich benutzen.
 *
 * Server: Trefferpruefung der Projektile gegen Kisten und Spieler.
 * Client: Bewegungskollision und "auf Kisten stehen".
 */

import {
  ARENA,
  PLAYER,
  type CrateDefinition,
  type SpawnPoint,
  type Vec3Like,
} from '../config/GameConfig.ts';
import { ARENA_SPAWN_POINTS } from '../map/ArenaLayout.ts';

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function isInsideCrate(point: Vec3Like, crate: CrateDefinition, padding = 0): boolean {
  return (
    Math.abs(point.x - crate.x) <= crate.w / 2 + padding &&
    Math.abs(point.z - crate.z) <= crate.d / 2 + padding &&
    point.y >= crate.y - crate.h / 2 &&
    point.y <= crate.y + crate.h / 2
  );
}

/** Hoechste Kistenoberflaeche unter einer Position (0 = Boden). */
export function groundHeightAt(x: number, z: number, crates: readonly CrateDefinition[]): number {
  let height = 0;

  for (const crate of crates) {
    const withinX = Math.abs(x - crate.x) <= crate.w / 2 + PLAYER.radius * 0.35;
    const withinZ = Math.abs(z - crate.z) <= crate.d / 2 + PLAYER.radius * 0.35;
    if (!withinX || !withinZ) continue;

    const top = crate.y + crate.h / 2;
    if (top > height) height = top;
  }

  return height;
}

/**
 * Schiebt eine Position aus allen Kisten heraus (Kreis gegen Rechteck in XZ).
 * Veraendert das uebergebene Objekt und gibt es zurueck.
 */
export function resolveCrateCollisions(
  position: Vec3Like,
  crates: readonly CrateDefinition[],
  radius = PLAYER.radius
): Vec3Like {
  for (const crate of crates) {
    const top = crate.y + crate.h / 2;
    if (position.y >= top - 0.08) continue;

    const minX = crate.x - crate.w / 2;
    const maxX = crate.x + crate.w / 2;
    const minZ = crate.z - crate.d / 2;
    const maxZ = crate.z + crate.d / 2;

    const closestX = clamp(position.x, minX, maxX);
    const closestZ = clamp(position.z, minZ, maxZ);
    const dx = position.x - closestX;
    const dz = position.z - closestZ;
    const distanceSq = dx * dx + dz * dz;

    if (distanceSq >= radius * radius) continue;

    if (distanceSq > 1e-6) {
      const distance = Math.sqrt(distanceSq);
      const push = (radius - distance) / distance;
      position.x += dx * push;
      position.z += dz * push;
      continue;
    }

    // Mittelpunkt liegt in der Kiste: entlang der kleinsten Achse herausschieben
    const toLeft = Math.abs(position.x - minX);
    const toRight = Math.abs(position.x - maxX);
    const toBack = Math.abs(position.z - minZ);
    const toFront = Math.abs(position.z - maxZ);
    const smallest = Math.min(toLeft, toRight, toBack, toFront);

    if (smallest === toLeft) position.x = minX - radius;
    else if (smallest === toRight) position.x = maxX + radius;
    else if (smallest === toBack) position.z = minZ - radius;
    else position.z = maxZ + radius;
  }

  return position;
}

/** Haelt eine Position innerhalb der Arena (Standard: feste Alt-Arena). */
export function clampToArena(
  position: Vec3Like,
  radius: number = PLAYER.radius,
  halfSize: number = ARENA.halfSize
): Vec3Like {
  const limit = halfSize - radius;
  position.x = clamp(position.x, -limit, limit);
  position.z = clamp(position.z, -limit, limit);
  return position;
}

/** Zufaelliger Startpunkt der festen Alt-Arena (Werkzeuge und Tests). */
export function randomSpawn(): SpawnPoint {
  const index = Math.floor(Math.random() * ARENA_SPAWN_POINTS.length);
  return ARENA_SPAWN_POINTS[index] ?? ARENA_SPAWN_POINTS[0]!;
}

/** Zufaelliger Startpunkt aus einer eigenen Liste (z. B. aus der generierten Karte). */
export function randomSpawnFrom(points: readonly SpawnPoint[]): SpawnPoint {
  if (points.length === 0) return { x: 0, z: 0 };
  const index = Math.floor(Math.random() * points.length);
  return points[index] ?? points[0]!;
}

/** Abstand zweier Punkte in der XZ-Ebene. */
export function distanceXZ(a: Vec3Like, b: Vec3Like): number {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dz * dz);
}

/** Normalisierter Vektor; bei Laenge 0 bleibt er unveraendert. */
export function normalize(vector: Vec3Like): Vec3Like {
  const length = Math.hypot(vector.x, vector.y, vector.z);
  if (length < 1e-6) return { x: 0, y: 0, z: 0 };
  return { x: vector.x / length, y: vector.y / length, z: vector.z / length };
}

/**
 * Streuung: kippt eine Richtung innerhalb eines Kegels.
 * `spread` ist der Radius in Radiant (0 = exakt geradeaus).
 */
export function applySpread(direction: Vec3Like, spread: number): Vec3Like {
  const forward = normalize(direction);
  if (spread <= 0) return forward;

  // Orthonormale Basis zur Richtung aufbauen (Hilfsvektor nie parallel)
  const helper =
    Math.abs(forward.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };

  const right = normalize({
    x: forward.y * helper.z - forward.z * helper.y,
    y: forward.z * helper.x - forward.x * helper.z,
    z: forward.x * helper.y - forward.y * helper.x,
  });

  const up = normalize({
    x: right.y * forward.z - right.z * forward.y,
    y: right.z * forward.x - right.x * forward.z,
    z: right.x * forward.y - right.y * forward.x,
  });

  const angle = Math.random() * Math.PI * 2;
  const radius = Math.sqrt(Math.random()) * Math.tan(spread);

  return normalize({
    x: forward.x + (right.x * Math.cos(angle) + up.x * Math.sin(angle)) * radius,
    y: forward.y + (right.y * Math.cos(angle) + up.y * Math.sin(angle)) * radius,
    z: forward.z + (right.z * Math.cos(angle) + up.z * Math.sin(angle)) * radius,
  });
}
