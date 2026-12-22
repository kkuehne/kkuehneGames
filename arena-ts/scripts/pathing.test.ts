#!/usr/bin/env node
/**
 * Prueft das 2-m-Navigationsraster und die A*-Wegfindung deterministisch:
 * freie Flaeche, Umweg ueber zwei Ecken, Wand blockiert, Rampe blockiert nicht,
 * zerstoerte Wand oeffnet den Weg, blockiertes Ziel wird auf die Nachbarzelle
 * gezogen, Kisten aus der Arena landen im Raster.
 *
 * Aufruf: pnpm test:pathing
 */

import { NavGrid } from '../server/src/ai/NavGrid.ts';
import { findPath, nearestFreeCell } from '../server/src/ai/Pathfinder.ts';

const failures = [];

function check(label, condition, extra) {
  console.log(`[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`);
  if (!condition) failures.push(label);
}

function lastPoint(path) {
  return path && path.length > 0 ? path[path.length - 1] : null;
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

function corners(path) {
  let count = 0;
  for (let i = 1; i < path.length - 1; i += 1) {
    const inX = Math.sign(path[i].x - path[i - 1].x);
    const inZ = Math.sign(path[i].z - path[i - 1].z);
    const outX = Math.sign(path[i + 1].x - path[i].x);
    const outZ = Math.sign(path[i + 1].z - path[i].z);
    if (inX !== outX || inZ !== outZ) count += 1;
  }
  return count;
}

/** Alle Wegpunkte muessen auf freien Zellen ihrer Ebene liegen. */
function allCellsFree(nav, path) {
  return path.every((point) =>
    !nav.isBlockedAt(
      nav.worldToCell(point.x),
      nav.worldToCell(point.z),
      nav.layerForY(point.y)
    )
  );
}

// --- Freie Flaeche ------------------------------------------------------
{
  const nav = new NavGrid();
  const path = findPath(nav, { x: -10, y: 0, z: 0 }, { x: 10, y: 0, z: 0 });

  check('freie Flaeche liefert einen Pfad', path !== null);
  check('Pfad endet am Ziel', lastPoint(path) !== null && distance(lastPoint(path), { x: 10, z: 0 }) <= 2.5,
    lastPoint(path) ? `(${lastPoint(path).x}, ${lastPoint(path).z})` : 'kein Punkt');
  check('gerade Strecke bleibt gerade (max. 2 Wegpunkte)', path !== null && path.length <= 2,
    path ? String(path.length) : '-');
  check('Zellmitten liegen auf dem 2-m-Raster',
    path !== null && path.every((point) => Math.abs(point.x % 2) === 1 && Math.abs(point.z % 2) === 1),
    path ? path.map((point) => `(${point.x},${point.z})`).join(' ') : '-');
}

// --- Umweg ueber zwei Ecken --------------------------------------------
{
  const maze = new NavGrid();

  // Wand aus Zellen bei cx = 16, von cz = 8 bis 18 - der Weg muss aussen herum.
  for (let cz = 8; cz <= 18; cz += 1) maze.setBlocked(16, cz, true);

  const start = { x: -10, y: 0, z: -10 };
  const goal = { x: 10, y: 0, z: -10 };
  const path = findPath(maze, start, goal);

  check('Labyrinth: Pfad gefunden', path !== null);
  check('Labyrinth: Ziel erreicht', lastPoint(path) !== null && distance(lastPoint(path), goal) <= 2.5,
    lastPoint(path) ? `(${lastPoint(path).x}, ${lastPoint(path).z})` : 'kein Punkt');
  check('Labyrinth: nur freie Zellen', path !== null && allCellsFree(maze, path));
  check('Labyrinth: mindestens zwei Ecken', path !== null && corners(path) >= 2,
    path ? String(corners(path)) : '-');
  check('Labyrinth: Weg laeuft um das Wandende',
    path !== null && Math.max(...path.map((point) => Math.abs(point.z))) > 11,
    path ? String(Math.max(...path.map((point) => Math.abs(point.z))).toFixed(1)) : '-');
}

// --- Wand blockiert, Rampe nicht ---------------------------------------
{
  const nav = new NavGrid();
  nav.addPiece('wall-1', { type: 'wall', gridX: 0, gridY: 0, gridZ: 0, rotationY: 90 });

  // Die Wand steht auf der Zellkante x = -2,00 m und laeuft in Z: gesperrt
  // sind die Zellen links und rechts dieser Kante.
  check('Wand blockiert die Zellen beidseits ihrer Kante',
    nav.isBlocked(nav.worldToCell(-3), nav.worldToCell(0)) === true &&
      nav.isBlocked(nav.worldToCell(-1), nav.worldToCell(0)) === true);

  const path = findPath(nav, { x: -8, y: 0, z: 0 }, { x: 8, y: 0, z: 0 });
  check('Wand: Umweg wird gefunden', path !== null);
  check('Wand: kein Wegpunkt in der Sperre', path !== null && allCellsFree(nav, path));
  check('Wand: Weg fuehrt seitlich vorbei',
    path !== null && path.some((point) => Math.abs(point.z) > 1),
    path ? path.map((point) => `(${point.x},${point.z})`).join(' ') : '-');
}

{
  const nav = new NavGrid();
  nav.addPiece('ramp-1', { type: 'ramp', gridX: 0, gridY: 0, gridZ: 0, rotationY: 0 });

  check('Rampe blockiert nicht', nav.isBlocked(nav.worldToCell(0), nav.worldToCell(0)) === false);

  const path = findPath(nav, { x: -8, y: 0, z: 0 }, { x: 8, y: 0, z: 0 });
  check('Rampe: direkter Weg bleibt', path !== null && path.length <= 2,
    path ? String(path.length) : '-');
}

{
  const nav = new NavGrid();
  nav.addPiece('floor-1', { type: 'floor', gridX: 0, gridY: 0, gridZ: 0, rotationY: 0 });
  check('Boden blockiert nicht', nav.isBlocked(nav.worldToCell(0), nav.worldToCell(0)) === false);
}

// --- Zerstoerte Wand oeffnet den Weg -----------------------------------
{
  const nav = new NavGrid();
  nav.addPiece('wall-2', { type: 'wall', gridX: 0, gridY: 0, gridZ: 0, rotationY: 90 });
  const blockedPath = findPath(nav, { x: -8, y: 0, z: 0 }, { x: 8, y: 0, z: 0 });

  const removed = nav.removePiece('wall-2');
  const openPath = findPath(nav, { x: -8, y: 0, z: 0 }, { x: 8, y: 0, z: 0 });

  check('Wand laesst sich austragen', removed === true);
  check('Zelle ist wieder frei',
    nav.isBlocked(nav.worldToCell(-3), nav.worldToCell(0)) === false &&
      nav.isBlocked(nav.worldToCell(-1), nav.worldToCell(0)) === false);
  check('Weg ist nach dem Zerstoeren kuerzer',
    blockedPath !== null && openPath !== null && openPath.length < blockedPath.length,
    `${blockedPath?.length} -> ${openPath?.length}`);
  check('Weg ist jetzt gerade', openPath !== null && openPath.length <= 2,
    openPath ? String(openPath.length) : '-');
}

// --- Referenzzaehlung: zwei Waende auf derselben Zelle ------------------
{
  const nav = new NavGrid();
  nav.addPiece('wall-a', { type: 'wall', gridX: 0, gridY: 0, gridZ: 0, rotationY: 90 });
  nav.addPiece('wall-b', { type: 'wall', gridX: 0, gridY: 0, gridZ: 0, rotationY: 90 });

  nav.removePiece('wall-a');
  check('zweite Wand haelt die Zelle weiter gesperrt',
    nav.isBlocked(nav.worldToCell(-1), nav.worldToCell(0)) === true);

  nav.removePiece('wall-b');
  check('erst die letzte Wand gibt die Zelle frei',
    nav.isBlocked(nav.worldToCell(-1), nav.worldToCell(0)) === false);
}

// --- Blockiertes Ziel --------------------------------------------------
{
  const nav = new NavGrid();
  const blockX = nav.worldToCell(10);
  const blockZ = nav.worldToCell(10);
  for (let dz = -1; dz <= 1; dz += 1) {
    for (let dx = -1; dx <= 1; dx += 1) nav.setBlocked(blockX + dx, blockZ + dz, true);
  }

  const path = findPath(nav, { x: -10, y: 0, z: -10 }, { x: 10, y: 0, z: 10 });
  check('blockiertes Ziel: Pfad endet auf der Nachbarzelle',
    path !== null && lastPoint(path) !== null && distance(lastPoint(path), { x: 10, z: 10 }) <= 4,
    lastPoint(path) ? `(${lastPoint(path).x}, ${lastPoint(path).z})` : 'kein Punkt');
  check('blockiertes Ziel: nur freie Zellen', path !== null && allCellsFree(nav, path));

  const free = nearestFreeCell(nav, blockX, blockZ);
  check('nearestFreeCell findet eine freie Zelle', free !== null && !nav.isBlocked(free.cx, free.cz),
    free ? `(${free.cx},${free.cz})` : 'keine');
}

// --- Kisten aus der Arena ----------------------------------------------
{
  const nav = new NavGrid();
  nav.rebuild([
    { x: -18, z: -18, w: 4, h: 2, d: 4, y: 1, color: 0 },
    { x: 18, z: 18, w: 3, h: 2, d: 3, y: 1, color: 0 },
  ]);

  check('Kiste blockiert ihre Zelle',
    nav.isBlocked(nav.worldToCell(-18), nav.worldToCell(-18)) === true,
    String(nav.blockedCount));
  check('Kiste blockiert nur lokal',
    nav.isBlocked(nav.worldToCell(0), nav.worldToCell(0)) === false);
  check('zweite Kiste ebenfalls erfasst',
    nav.isBlocked(nav.worldToCell(18), nav.worldToCell(18)) === true);
}

// --- Realistischer Hindernis-Parcours ----------------------------------
{
  const nav = new NavGrid();
  nav.rebuild([]);

  // Zwei Waende mit Versatz: erst nach Norden, dann nach Osten
  nav.addPiece('w-a', { type: 'wall', gridX: 0, gridY: 0, gridZ: 0, rotationY: 0 });   // quer zur X-Achse
  nav.addPiece('w-b', { type: 'wall', gridX: 1, gridY: 0, gridZ: 1, rotationY: 0 });
  nav.addPiece('w-c', { type: 'wall', gridX: 2, gridY: 0, gridZ: 2, rotationY: 90 });

  const path = findPath(nav, { x: -6, y: 0, z: -6 }, { x: 8, y: 0, z: 8 });
  check('Parcours: Pfad gefunden', path !== null);
  check('Parcours: nur freie Zellen', path !== null && allCellsFree(nav, path));
  check('Parcours: Ziel erreicht',
    lastPoint(path) !== null && distance(lastPoint(path), { x: 8, z: 8 }) <= 4,
    lastPoint(path) ? `(${lastPoint(path).x}, ${lastPoint(path).z})` : 'kein Punkt');
}

// --- Gebaute Rampe verbindet die Ebenen --------------------------------
{
  const nav = new NavGrid();
  nav.rebuild([], [], {
    decks: [
      {
        layer: 1,
        height: 4.4,
        rects: [{ minX: -2, maxX: 2, minZ: -2, maxZ: 2 }],
        note: 'Testplattform',
      },
    ],
  });

  check('Testplattform liegt auf Ebene 1', nav.layerCount === 2, String(nav.layerCount));

  nav.addPiece('floor-up', { type: 'floor', gridX: 0, gridY: 1, gridZ: 0, rotationY: 0 });
  nav.addPiece('ramp-up', { type: 'ramp', gridX: 0, gridY: 0, gridZ: -1, rotationY: 180 });

  const path = findPath(nav, { x: 0, y: 0, z: 6 }, { x: 0, y: 4.4, z: 0 });
  check('gebaute Rampe: Pfad auf die Plattform', path !== null,
    path ? String(path.length) : 'keiner');
  check('gebaute Rampe: endet oben',
    lastPoint(path) !== null && Math.abs(lastPoint(path).y - 4.4) < 0.01,
    lastPoint(path) ? `y=${lastPoint(path).y}` : 'kein Punkt');
  check('gebaute Rampe: nur freie Zellen', path !== null && allCellsFree(nav, path));

  nav.removePiece('ramp-up');
  const withoutRamp = findPath(nav, { x: 0, y: 0, z: 6 }, { x: 0, y: 4.4, z: 0 });
  check('ohne Rampe ist die Plattform nicht erreichbar', withoutRamp === null);
}

console.log('');
if (failures.length > 0) {
  console.log(`FEHLGESCHLAGEN (${failures.length}):`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
} else {
  console.log('Alle Navigations-Pruefungen bestanden.');
}
