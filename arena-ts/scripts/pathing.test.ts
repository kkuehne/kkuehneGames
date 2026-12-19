#!/usr/bin/env node
/**
 * Prueft Navigationsraster und A*-Wegfindung deterministisch:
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

/** Alle Wegpunkte muessen auf freien Zellen liegen. */
function allCellsFree(nav, path) {
  return path.every((point) => !nav.isBlocked(nav.worldToCell(point.x), nav.worldToCell(point.z)));
}

// --- Freie Flaeche ------------------------------------------------------
{
  const nav = new NavGrid();
  const path = findPath(nav, { x: -10, y: 0, z: 0 }, { x: 10, y: 0, z: 0 });

  check('freie Flaeche liefert einen Pfad', path !== null);
  check('Pfad endet am Ziel', lastPoint(path) !== null && distance(lastPoint(path), { x: 10, z: 0 }) <= 1.5,
    lastPoint(path) ? `(${lastPoint(path).x}, ${lastPoint(path).z})` : 'kein Punkt');
  check('gerade Strecke bleibt gerade (max. 2 Wegpunkte)', path !== null && path.length <= 2,
    path ? String(path.length) : '-');
}

// --- Umweg ueber zwei Ecken --------------------------------------------
{
  const maze = new NavGrid();

  // Kasten mit offener Nordseite: links, rechts und unten zu
  const cxLeft = maze.worldToCell(-8);
  const cxRight = maze.worldToCell(0);
  const czBottom = maze.worldToCell(0);
  const czOpenTop = maze.worldToCell(10);

  for (let cz = czBottom; cz <= czOpenTop; cz += 1) {
    maze.setBlocked(cxLeft, cz, true);
    maze.setBlocked(cxRight, cz, true);
  }
  for (let cx = cxLeft; cx <= cxRight; cx += 1) {
    maze.setBlocked(cx, czBottom, true);
  }

  const start = { x: -4, y: 0, z: 4 };
  const goal = { x: 6, y: 0, z: 16 };
  const path = findPath(maze, start, goal);

  check('Labyrinth: Pfad gefunden', path !== null);
  check('Labyrinth: Ziel erreicht', lastPoint(path) !== null && distance(lastPoint(path), goal) <= 1.5,
    lastPoint(path) ? `(${lastPoint(path).x}, ${lastPoint(path).z})` : 'kein Punkt');
  check('Labyrinth: nur freie Zellen', path !== null && allCellsFree(maze, path));
  check('Labyrinth: mindestens zwei Ecken', path !== null && corners(path) >= 2,
    path ? String(corners(path)) : '-');
  check('Labyrinth: Weg fuehrt um die Nordkante',
    path !== null && Math.max(...path.map((point) => point.z)) > 11,
    path ? String(Math.max(...path.map((point) => point.z)).toFixed(1)) : '-');
}

// --- Wand blockiert, Rampe nicht ---------------------------------------
{
  const nav = new NavGrid();
  nav.addPiece('wall-1', { type: 'wall', gridX: 0, gridY: 0, gridZ: 0, rotationY: 90 });

  const wallCellX = nav.worldToCell(0);
  const wallCellZ = nav.worldToCell(0);
  check('Wand blockiert ihre Zelle', nav.isBlocked(wallCellX, wallCellZ) === true);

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
  check('Zelle ist wieder frei', nav.isBlocked(nav.worldToCell(0), nav.worldToCell(0)) === false);
  check('Weg ist nach dem Zerstoeren kuerzer',
    blockedPath !== null && openPath !== null && openPath.length <= blockedPath.length,
    `${blockedPath?.length} -> ${openPath?.length}`);
  check('Weg ist jetzt gerade', openPath !== null && openPath.length <= 2,
    openPath ? String(openPath.length) : '-');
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
    path !== null && lastPoint(path) !== null && distance(lastPoint(path), { x: 10, z: 10 }) <= 2.5,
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
    lastPoint(path) !== null && distance(lastPoint(path), { x: 8, z: 8 }) <= 2,
    lastPoint(path) ? `(${lastPoint(path).x}, ${lastPoint(path).z})` : 'kein Punkt');
}

console.log('');
if (failures.length > 0) {
  console.log(`FEHLGESCHLAGEN (${failures.length}):`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
} else {
  console.log('Alle Navigations-Pruefungen bestanden.');
}
