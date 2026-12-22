/**
 * Kanten-Erkennung fuer das Bau-System.
 *
 * Wer an einer Festungsmauer, einem Baumhaus-Deck oder einer Felskante steht,
 * baut nicht "irgendwo auf Etage N", sondern **buendig an der Kantenlinie**:
 * das erste Teil richtet sich an der Standflaeche (`surfaceY`) aus, der
 * Hoehen-Offset landet als `baseY` am Bauteil und wird von dort an jedes
 * Folgeteil vererbt (Sockets und "Bauteil unter mir" nehmen ihn mit).
 *
 * Auf freiem Hanggelände meldet dieselbe Abfrage die Kante des Hangs - dann
 * bekommen Wand und Rampe einen 1,20 m tiefen Fundament-Sockel, damit unter
 * dem Bauteil keine Fuge zum abfallenden Boden entsteht.
 *
 * Die Abfrage ist rein: Gelaende und Karten-Bauwerke kommen als Callback
 * herein. Client (Physik-Raycast) und Server (Terrain/Statik) liefern ihre
 * Sicht, die Rechnung ist ueberall dieselbe.
 */

import { FOUNDATION_DEPTH, GRID_HEIGHT, GRID_SIZE } from './BuildingConfig.ts';
import { dominantBuildDirection } from './BuildSnapping.ts';
import type { BuildPieceType } from './BuildingConfig.ts';

/**
 * Ab dieser Hoehendifferenz gilt eine Stelle als Kante (Meter).
 *
 * Kleiner als eine Stufe (0,65 m) waere keine Kante, sondern eine Unebenheit -
 * ein Bauteil soll nicht bei jedem Maulwurfshuegel "verankert" werden.
 */
export const EDGE_DROP_MIN = 0.6;

/** So weit vor der Figur wird die Flaeche fuer die Kantenpruefung abgetastet. */
export const EDGE_PROBE_DISTANCE = GRID_SIZE;

export interface SurfaceEdgeQuery {
  feetX: number;
  feetY: number;
  feetZ: number;
  /** Gierwinkel in rad, 0 = -Z (Spielkonvention) */
  yaw: number;
  /** Gelaendehoehe an einer Stelle (0 auf flachem Grund) */
  groundY?: (x: number, z: number) => number;
  /** Statisches Bauwerk (Deck, Mauer, Fels, Baumhaus) an einer Stelle */
  surfaceAt?: (x: number, z: number) => number | null;
}

/** Ergebnis der Kanten-Erkennung. */
export interface SurfaceEdge {
  /** true = vor der Figur faellt die Flaeche ab oder fehlt ganz */
  found: boolean;
  /** Achse, auf der die Kante liegt */
  axis: 'x' | 'z';
  /** Weltkoordinate der Kantenlinie (die Rasterlinie vor der Figur) */
  coordinate: number;
  /** Standflaeche an der Kante - die Hoehe, an der das erste Teil ansetzt */
  surfaceY: number;
  /** Anteil der Standflaeche innerhalb ihrer Etage (`baseY`) */
  offset: number;
  /** Hoehendifferenz zur Flaeche davor (positiv = es geht hinunter) */
  drop: number;
  /** true = die Kante gehoert zu einem Kartenbauwerk, nicht zum Gelaende */
  structure: boolean;
}

function roundMm(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function surfaceUnder(query: SurfaceEdgeQuery, x: number, z: number): number {
  const ground = query.groundY ? query.groundY(x, z) : 0;
  const structure = query.surfaceAt ? query.surfaceAt(x, z) : null;
  return Math.max(ground, structure ?? Number.NEGATIVE_INFINITY);
}

/**
 * Kante vor der Figur suchen.
 *
 * Gemessen wird zwischen der eigenen Zelle und der Zelle eine Rasterweite
 * voraus. Faellt die Flaeche dort um mehr als `EDGE_DROP_MIN` ab (oder gibt es
 * dort gar keinen Boden), liegt die Kante genau auf der Rasterlinie dazwischen.
 */
export function detectSurfaceEdge(query: SurfaceEdgeQuery): SurfaceEdge {
  const step = dominantBuildDirection(query.yaw);
  const axis: 'x' | 'z' = step.x !== 0 ? 'x' : 'z';

  const cellX = Math.round(query.feetX / GRID_SIZE);
  const cellZ = Math.round(query.feetZ / GRID_SIZE);
  const aheadX = (cellX + step.x) * GRID_SIZE;
  const aheadZ = (cellZ + step.z) * GRID_SIZE;

  const here = Math.max(query.feetY, surfaceUnder(query, query.feetX, query.feetZ));
  const ahead = surfaceUnder(query, aheadX, aheadZ);
  const drop = roundMm(here - ahead);

  const structure =
    (query.surfaceAt ? query.surfaceAt(query.feetX, query.feetZ) ?? Number.NEGATIVE_INFINITY : 0) >
    (query.groundY ? query.groundY(query.feetX, query.feetZ) : 0) + 0.05;

  const coordinate =
    axis === 'x' ? (cellX + step.x * 0.5) * GRID_SIZE : (cellZ + step.z * 0.5) * GRID_SIZE;

  const offset = roundMm(here - Math.floor(here / GRID_HEIGHT) * GRID_HEIGHT);

  return {
    found: drop >= EDGE_DROP_MIN,
    axis,
    coordinate: roundMm(coordinate),
    surfaceY: roundMm(here),
    offset: Math.max(0, Math.min(GRID_HEIGHT - 0.001, offset)),
    drop,
    structure,
  };
}

/**
 * Fundament-Tiefe fuer ein Bauteil an dieser Kante.
 *
 * Wand und Rampe bekommen auf freiem Hanggelände den 1,20 m tiefen Sockel;
 * auf einem Kartenbauwerk oder einer Bodenplatte stehen sie buendig und
 * brauchen ihn nicht. Eine Bodenplatte ist selbst die Flaeche - sie hat kein
 * Fundament.
 */
export function foundationDepthFor(type: BuildPieceType, edge: SurfaceEdge): number {
  if (type === 'floor') return 0;
  if (!edge.found || edge.structure) return 0;
  return edge.drop >= FOUNDATION_DEPTH ? FOUNDATION_DEPTH : edge.drop;
}
