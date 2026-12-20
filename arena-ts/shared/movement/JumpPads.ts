/**
 * JumpPads - verteilte Sprungpads fuer schnelle Reisen.
 *
 * Ein Pad ist reine Datenbeschreibung (Position, Radius, Schub): Server und
 * Client wuerfeln dieselbe Liste aus dem Welt-Seed, der Client zeichnet und
 * zündet sie, der Server kennt sie fuer die Doku und spaetere Regeln.
 *
 * Ein Absprung ist kein Teleport: das Pad schiesst steil nach oben und schiebt
 * in Richtung Ziel. Waehrend des Flugs ist die Schwerkraft reduziert
 * (`MOVEMENT.jumpPad.glideGravityScale`), deshalb kommt man rund 100 m weit -
 * genug, um von einem Berg zur naechsten Festung zu segeln.
 */

import { MOVEMENT } from './MovementConfig';

export type JumpPadKind = 'fortress' | 'courtyard' | 'peak' | 'shore' | 'landmark';

export interface JumpPad {
  readonly id: string;
  readonly kind: JumpPadKind;
  readonly label: string;
  readonly x: number;
  /** Standhoehe des Pads */
  readonly y: number;
  readonly z: number;
  readonly radius: number;
  /** Vertikale Abschussgeschwindigkeit */
  readonly power: number;
  /** Seitlicher Schub (Einheiten/s) */
  readonly pushX: number;
  readonly pushZ: number;
  /** Zielpunkt fuer Doku und Kompass */
  readonly targetX: number;
  readonly targetZ: number;
}

export interface JumpPadAnchor {
  readonly x: number;
  readonly z: number;
  readonly y: number;
}

export interface JumpPadBuildOptions {
  readonly seed: number;
  /** Festungen in Ringreihenfolge - jedes Pad zielt auf die naechste */
  readonly fortresses: readonly JumpPadAnchor[];
  readonly heightAt: (x: number, z: number) => number;
  readonly halfSize: number;
  /** Wie viele Bergpads hoechstens entstehen */
  readonly peakCount?: number;
  readonly minPeakHeight?: number;
  /** Bereiche, in denen kein Pad stehen darf (z. B. Festungsgrundflaechen) */
  readonly exclude?: readonly { x: number; z: number; r: number }[];
  /** Der Felsbogen bekommt ein eigenes Pad direkt vor dem Durchgang */
  readonly landmark?: { x: number; z: number; y: number };
  /** Hauptsee: hier werden Ufer-Pads gesucht */
  readonly lake?: { x: number; z: number };
  /** Wie viele Ufer-Pads hoechstens entstehen */
  readonly shoreCount?: number;
}

const PAD = MOVEMENT.jumpPad;

/** Deterministischer Zufall (Mulberry32) - gleiche Pads auf Server und Client. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Berggipfel finden: Raster absuchen, lokale Maxima behalten.
 *
 * Bewusst kein Zufall: ein Gipfel bleibt ein Gipfel, auch wenn zwei Clients
 * die Welt zu verschiedenen Zeitpunkten bauen.
 */
function findPeaks(
  heightAt: (x: number, z: number) => number,
  halfSize: number,
  minHeight: number,
  wanted: number,
  exclude: readonly { x: number; z: number; r: number }[]
): JumpPadAnchor[] {
  const step = 20;
  const limit = halfSize - 40;
  const peaks: JumpPadAnchor[] = [];

  for (let z = -limit; z <= limit; z += step) {
    for (let x = -limit; x <= limit; x += step) {
      const height = heightAt(x, z);
      if (height < minHeight) continue;

      // Nur echte Gipfel: in alle vier Richtungen muss es abwaerts gehen.
      const north = heightAt(x, z - step);
      const south = heightAt(x, z + step);
      const west = heightAt(x - step, z);
      const east = heightAt(x + step, z);
      if (height <= north || height <= south || height <= west || height <= east) continue;

      if (exclude.some((area) => Math.hypot(x - area.x, z - area.z) < area.r)) continue;

      peaks.push({ x, z, y: height });
    }
  }

  // Hoechste zuerst, dann mindestens 70 m auseinander
  peaks.sort((a, b) => b.y - a.y);
  const chosen: JumpPadAnchor[] = [];
  for (const peak of peaks) {
    if (chosen.length >= wanted) break;
    if (chosen.some((other) => Math.hypot(peak.x - other.x, peak.z - other.z) < 70)) continue;
    chosen.push(peak);
  }

  return chosen;
}

/**
 * Alle Sprungpads einer Welt.
 *
 * 1. **Festungspads** stehen vor dem Tor (auf der Seite der naechsten Festung)
 *    und schiessen genau dorthin.
 * 2. **Bergpads** stehen auf den hoechsten Gipfeln und zielen auf die naechste
 *    Festung - von dort segelt man ins Tal.
 */
export function buildJumpPads(options: JumpPadBuildOptions): JumpPad[] {
  const random = seeded((options.seed ^ 0x9ad1c0de) >>> 0);
  const pads: JumpPad[] = [];

  const fortresses = options.fortresses;
  const exclude = [...(options.exclude ?? [])];

  for (let index = 0; index < fortresses.length; index += 1) {
    const site = fortresses[index]!;
    const next = fortresses[(index + 1) % fortresses.length] ?? site;

    // Richtung zum naechsten Ziel; bei nur einer Festung zeigt das Pad nach innen
    let dx = next.x - site.x;
    let dz = next.z - site.z;
    let length = Math.hypot(dx, dz);
    if (length < 1e-3) {
      dx = -site.x;
      dz = -site.z;
      length = Math.hypot(dx, dz) || 1;
    }
    dx /= length;
    dz /= length;

    // Vor dem Tor, ausserhalb der Mauern
    const distance = 38 + random() * 4;
    const x = site.x + dx * distance;
    const z = site.z + dz * distance;

    pads.push({
      id: `pad-fortress-${index + 1}`,
      kind: 'fortress',
      label: `Festungspad ${index + 1}`,
      x: round(x),
      y: round(options.heightAt(x, z), 3),
      z: round(z),
      radius: PAD.radius,
      power: PAD.power,
      pushX: round(dx * PAD.pushSpeed, 2),
      pushZ: round(dz * PAD.pushSpeed, 2),
      targetX: next.x,
      targetZ: next.z,
    });

    // Hofpad: mitten in der Festung, hebt ueber Mauer und Bergfried.
    // Der seitliche Schub zeigt zur Mitte, damit man auf dem Bauwerk landet
    // und nicht gegen die eigene Mauer fliegt.
    const courtyardX = site.x + 19;
    const courtyardZ = site.z - 15;
    const toCenterX = site.x - courtyardX;
    const toCenterZ = site.z - courtyardZ;
    const toCenterLength = Math.hypot(toCenterX, toCenterZ) || 1;

    pads.push({
      id: `pad-courtyard-${index + 1}`,
      kind: 'courtyard',
      label: `Hofpad ${index + 1}`,
      x: round(courtyardX),
      y: round(options.heightAt(courtyardX, courtyardZ), 3),
      z: round(courtyardZ),
      radius: PAD.radius,
      power: PAD.power * 0.82,
      pushX: round((toCenterX / toCenterLength) * PAD.pushSpeed * 0.3, 2),
      pushZ: round((toCenterZ / toCenterLength) * PAD.pushSpeed * 0.3, 2),
      targetX: site.x,
      targetZ: site.z,
    });
  }

  const peaks = findPeaks(
    options.heightAt,
    options.halfSize,
    options.minPeakHeight ?? 26,
    options.peakCount ?? 4,
    exclude
  );

  for (let index = 0; index < peaks.length; index += 1) {
    const peak = peaks[index]!;
    const target = nearestAnchor(fortresses, peak.x, peak.z) ?? { x: 0, z: 0, y: 0 };

    let dx = target.x - peak.x;
    let dz = target.z - peak.z;
    const length = Math.hypot(dx, dz) || 1;
    dx /= length;
    dz /= length;

    pads.push({
      id: `pad-peak-${index + 1}`,
      kind: 'peak',
      label: `Gipfelpad ${index + 1}`,
      x: round(peak.x),
      y: round(peak.y, 3),
      z: round(peak.z),
      radius: PAD.radius,
      power: PAD.power,
      pushX: round(dx * PAD.pushSpeed, 2),
      pushZ: round(dz * PAD.pushSpeed, 2),
      targetX: target.x,
      targetZ: target.z,
    });
  }

  // --- Felsbogen ---------------------------------------------------------
  // Das Pad steht vor dem Durchgang (-Z) und schiesst durch das Ringloch.
  // Der seitliche Schub ist klein, damit man den Bogen trifft und nicht
  // daneben vorbeifliegt.
  if (options.landmark) {
    const landmark = options.landmark;
    const x = landmark.x;
    const z = landmark.z - 17;

    pads.push({
      id: 'pad-landmark',
      kind: 'landmark',
      label: 'Felsbogen-Pad',
      x: round(x),
      y: round(options.heightAt(x, z), 3),
      z: round(z),
      radius: PAD.radius,
      power: PAD.power,
      pushX: 0,
      pushZ: round(PAD.pushSpeed * 0.42, 2),
      targetX: landmark.x,
      targetZ: landmark.z,
    });
  }

  // --- Seeufer -----------------------------------------------------------
  // Rund um den Hauptsee nach einem flachen Strand suchen. Die Pads zeigen
  // zur naechsten Festung, damit ein Absprung eine echte Abkuerzung ist.
  const shoreCount = options.shoreCount ?? 0;
  if (options.lake && shoreCount > 0) {
    let placed = 0;

    for (let step = 0; step < 24 && placed < shoreCount; step += 1) {
      const angle = (step / 24) * Math.PI * 2 + 0.31;

      for (let distance = 24; distance <= 180; distance += 3) {
        const x = options.lake.x + Math.cos(angle) * distance;
        const z = options.lake.z + Math.sin(angle) * distance;
        const height = options.heightAt(x, z);

        if (height < 0.5 || height > 2.4) continue;
        if (Math.abs(x) > options.halfSize - 30 || Math.abs(z) > options.halfSize - 30) continue;
        if (exclude.some((area) => Math.hypot(x - area.x, z - area.z) < area.r)) continue;
        if (pads.some((pad) => Math.hypot(pad.x - x, pad.z - z) < 26)) continue;

        const target = nearestAnchor(fortresses, x, z) ?? { x: 0, z: 0, y: 0 };
        let dx = target.x - x;
        let dz = target.z - z;
        const length = Math.hypot(dx, dz) || 1;
        dx /= length;
        dz /= length;

        placed += 1;
        pads.push({
          id: `pad-shore-${placed}`,
          kind: 'shore',
          label: `Seeufer-Pad ${placed}`,
          x: round(x),
          y: round(height, 3),
          z: round(z),
          radius: PAD.radius,
          power: PAD.power,
          pushX: round(dx * PAD.pushSpeed, 2),
          pushZ: round(dz * PAD.pushSpeed, 2),
          targetX: target.x,
          targetZ: target.z,
        });
        break;
      }
    }
  }

  return pads;
}

function nearestAnchor(
  anchors: readonly JumpPadAnchor[],
  x: number,
  z: number
): JumpPadAnchor | null {
  let best: JumpPadAnchor | null = null;
  let bestDistance = Infinity;

  for (const anchor of anchors) {
    const distance = Math.hypot(anchor.x - x, anchor.z - z);
    if (distance < bestDistance) {
      best = anchor;
      bestDistance = distance;
    }
  }

  return best;
}

function round(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * Pad unter der Figur? Geprueft wird der Abstand in der XZ-Ebene und die
 * Hoehe - man muss auf dem Pad stehen, nicht darunter durchlaufen.
 */
export function jumpPadAt(
  pads: readonly JumpPad[],
  x: number,
  feetY: number,
  z: number
): JumpPad | null {
  for (const pad of pads) {
    if (Math.abs(feetY - pad.y) > PAD.height) continue;
    if (Math.hypot(x - pad.x, z - pad.z) > pad.radius) continue;
    return pad;
  }

  return null;
}

/** Abschussvektor eines Pads (vertikal plus seitlicher Schub). */
export function jumpPadLaunch(pad: JumpPad): { up: number; x: number; z: number } {
  return { up: pad.power, x: pad.pushX, z: pad.pushZ };
}
