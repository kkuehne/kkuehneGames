/**
 * Geometrie-Helfer, die Server und Client gleich benutzen.
 *
 * Server: Trefferpruefung der Projektile gegen Kisten und Spieler.
 * Client: Bewegungskollision und "auf Kisten stehen".
 */

import {
  ARENA,
  PLAYER,
  SPAWN_POINTS,
  type CrateDefinition,
  type SpawnPoint,
  type Vec3Like,
} from '../config/GameConfig.ts';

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

/** Haelt eine Position innerhalb der Arena. */
export function clampToArena(position: Vec3Like, radius = PLAYER.radius): Vec3Like {
  const limit = ARENA.halfSize - radius;
  position.x = clamp(position.x, -limit, limit);
  position.z = clamp(position.z, -limit, limit);
  return position;
}

/** Zufaelliger Startpunkt. */
export function randomSpawn(): SpawnPoint {
  const index = Math.floor(Math.random() * SPAWN_POINTS.length);
  return SPAWN_POINTS[index] ?? SPAWN_POINTS[0]!;
}

/** Abstand zweier Punkte in der XZ-Ebene. */
export function distanceXZ(a: Vec3Like, b: Vec3Like): number {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dz * dz);
}
