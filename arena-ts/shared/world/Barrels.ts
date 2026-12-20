/**
 * Barrels - rote Explosiv-Faesser als dynamische Rapier-Koerper.
 *
 * Die Faesser stehen nicht als statische Props in der Karte, sondern werden
 * aus dem Seed an festen, freien Plaetzen verteilt. Der Server erzeugt daraus
 * echte dynamische RigidBodies; der Client zeichnet dieselben Positionen aus
 * dem Schema und synchronisiert sie mit dem Server.
 *
 * Ein Treffer oder eine Druckwelle in der Naehe zuendet ein Fass. Die
 * Explosion:
 *
 * - beschaedigt Spieler und Bauteile (ueber den normalen Explosionspfad),
 * - schleudert andere Faesser per Rapier-Impuls weg,
 * - zuendet weitere Faesser in der Naehe (Kettenreaktion, begrenzte Tiefe).
 */

import type { ArenaMap } from '../map/MapTemplates';
import { pointInsideBox } from '../map/ArenaLayout';

export const BARREL = {
  /** Zylinderradius */
  radius: 0.58,
  /** Halbe Hoehe */
  halfHeight: 0.88,
  /** Trefferpunkte, bis ein Fass zuendet */
  hp: 40,
  /** Radius der Druckwelle */
  explosionRadius: 6.5,
  /** Basisschaden am Zentrum */
  explosionDamage: 58,
  /** Geschwindigkeit, die dynamische Objekte am Zentrum bekommen */
  impulsePower: 26,
  /** So weit reicht die Zuendung anderer Faesser */
  chainRadius: 6.5,
  /** Maximale Ketten-Tiefe (gegen Endlosschleifen) */
  chainDepth: 3,
} as const;

export interface BarrelSpawn {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Wo das Fass steht (Doku/Tests) */
  readonly note: string;
}

export interface BarrelSite {
  readonly x: number;
  readonly z: number;
  readonly y: number;
  readonly name: string;
}

export interface BarrelLandmark {
  readonly x: number;
  readonly z: number;
  readonly y: number;
}

/**
 * Verteilt Explosiv-Faesser deterministisch:
 *
 * - zwei je Festung im Hof (Deckung, die zurueckschlaegt),
 * - zwei am Felsbogen,
 * - bis zu vier am Ufer des Hauptsees,
 * - zwei auf freien Huegeln als Ueberraschung.
 */
export function generateBarrels(options: {
  readonly map: ArenaMap;
  readonly sites: readonly BarrelSite[];
  readonly landmark: BarrelLandmark;
  readonly lake: { x: number; z: number };
  readonly heightAt: (x: number, z: number) => number;
}): BarrelSpawn[] {
  const { map, heightAt } = options;
  const barrels: BarrelSpawn[] = [];
  const taken: { x: number; z: number; r: number }[] = [];

  const isFree = (x: number, z: number, y: number, radius = 1.2): boolean => {
    if (Math.abs(x) > map.halfSize - 8 || Math.abs(z) > map.halfSize - 8) return false;
    if (taken.some((spot) => Math.hypot(x - spot.x, z - spot.z) < spot.r + radius)) return false;

    for (const box of map.boxes) {
      if (box.role === 'decor') continue;
      // Zwei Punkte in Fassmitte und Fassoberkante pruefen
      if (pointInsideBox({ x, y: y + 0.3, z }, box)) return false;
      if (pointInsideBox({ x, y: y + 1.4, z }, box)) return false;
    }

    for (const chest of map.chests) {
      if (Math.hypot(x - chest.x, z - chest.z) < 2.2) return false;
    }

    for (const spawn of [...map.spawnPoints, ...map.botSpawns]) {
      if (Math.hypot(x - spawn.x, z - spawn.z) < 3.5) return false;
    }

    return true;
  };

  const add = (x: number, z: number, y: number, note: string): void => {
    if (!isFree(x, z, y)) return;
    const id = `barrel-${barrels.length + 1}`;
    barrels.push({
      id,
      x: round(x, 1),
      y: round(y, 2),
      z: round(z, 1),
      note,
    });
    taken.push({ x, z, r: 1.4 });
  };

  // --- Festungen: im Hof, abseits des Bergfrieds -------------------------
  for (const site of options.sites) {
    add(site.x - 13, site.z + 15, site.y, `${site.name}: Hof West`);
    add(site.x + 15, site.z - 13, site.y, `${site.name}: Hof Ost`);
  }

  // --- Felsbogen ---------------------------------------------------------
  add(options.landmark.x - 7, options.landmark.z + 6, options.landmark.y, 'Felsbogen: West');
  add(options.landmark.x + 7, options.landmark.z + 6, options.landmark.y, 'Felsbogen: Ost');

  // --- Seeufer: vom See-Mittelpunkt nach aussen tasten ------------------
  let shoreIndex = 0;
  for (let step = 0; step < 12 && shoreIndex < 4; step += 1) {
    const angle = (step / 12) * Math.PI * 2 + 0.4;
    let placed = false;

    for (let distance = 18; distance <= 170; distance += 4) {
      const x = options.lake.x + Math.cos(angle) * distance;
      const z = options.lake.z + Math.sin(angle) * distance;
      const y = heightAt(x, z);
      if (y < 0.8 || y > 2.6) continue;
      if (!isFree(x, z, y)) continue;

      add(x, z, y, `Seeufer ${shoreIndex + 1}`);
      shoreIndex += 1;
      placed = true;
      break;
    }

    if (placed) continue;
  }

  // --- Freie Huegel ------------------------------------------------------
  for (let attempt = 0; attempt < 80 && barrels.length < 16; attempt += 1) {
    const angle = (attempt / 80) * Math.PI * 2;
    const distance = 70 + (attempt % 7) * 17;
    const x = Math.cos(angle) * distance;
    const z = Math.sin(angle) * distance;
    const y = heightAt(x, z);
    if (y < 2 || y > 22) continue;
    add(x, z, y, 'Freies Feld');
  }

  return barrels;
}

function round(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}
