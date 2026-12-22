#!/usr/bin/env node
/**
 * Prueft das 2-m-Navigationsraster auf der echten Arena-Map:
 * Tunnel-Durchgang, Rampe auf das Turmdeck, Bruecke zur Ostplattform und
 * die Trennung von Boden- und Deck-Ebene.
 *
 * Aufruf: pnpm test:arena-nav
 */

import {
  ARENA_CRATES,
  ARENA_GROUND_BLOCKERS,
  ARENA_NAV_DECKS,
  ARENA_NAV_RAMPS,
} from '../shared/map/ArenaLayout.ts';
import { NavGrid } from '../server/src/ai/NavGrid.ts';
import { findPath } from '../server/src/ai/Pathfinder.ts';

const failures = [];

function check(label, condition, extra) {
  console.log(`[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`);
  if (!condition) failures.push(label);
}

const nav = new NavGrid();
nav.rebuild(ARENA_CRATES, ARENA_GROUND_BLOCKERS, {
  decks: ARENA_NAV_DECKS,
  ramps: ARENA_NAV_RAMPS,
});

function free(point) {
  return !nav.isBlockedAt(
    nav.worldToCell(point.x),
    nav.worldToCell(point.z),
    nav.layerForY(point.y)
  );
}

function last(path) {
  return path && path.length > 0 ? path[path.length - 1] : null;
}

/** Punkte entlang der Pfadlinie (auch innerhalb einer geraden Strecke). */
function samples(path, wanted) {
  if (!path || path.length === 0) return false;
  if (path.length === 1) return wanted(path[0]);

  for (let index = 1; index < path.length; index += 1) {
    const from = path[index - 1];
    const to = path[index];
    const distance = Math.hypot(to.x - from.x, to.z - from.z);
    const steps = Math.max(1, Math.ceil(distance / 0.5));

    for (let step = 0; step <= steps; step += 1) {
      const t = step / steps;
      if (wanted({ x: from.x + (to.x - from.x) * t, y: from.y, z: from.z + (to.z - from.z) * t })) {
        return true;
      }
    }
  }

  return false;
}

// --- Raster -------------------------------------------------------------
check('Zellgroesse ist 2 m', nav.cellSize === 2, String(nav.cellSize));
check('Arena ist 28 x 28 Zellen', nav.cols === 28 && nav.rows === 28, `${nav.cols} x ${nav.rows}`);
check('drei Ebenen (Boden, Deck, Spitze)', nav.layerCount === 3, String(nav.layerCount));
check('Decks sind begehbar', !nav.isBlockedAt(nav.worldToCell(0), nav.worldToCell(0), 1));
check('Spitze ist begehbar', !nav.isBlockedAt(nav.worldToCell(0), nav.worldToCell(0), 2));
check('Deck-Zelle blockiert den Boden darunter nicht',
  !nav.isBlockedAt(nav.worldToCell(4), nav.worldToCell(4), 0));

// --- Tunnel -------------------------------------------------------------
{
  const path = findPath(nav, { x: -12, y: 0, z: 0 }, { x: 12, y: 0, z: 0 });

  check('Tunnel: Pfad von West nach Ost', path !== null, path ? String(path.length) : 'keiner');
  check('Tunnel: alle Wegpunkte frei', path !== null && path.every(free));
  check('Tunnel: Ziel erreicht',
    last(path) !== null && Math.hypot(last(path).x - 12, last(path).z) <= 2.5,
    last(path) ? `(${last(path).x.toFixed(1)}, ${last(path).z.toFixed(1)})` : 'kein Punkt');
  check('Tunnel: Weg fuehrt wirklich durch den Durchgang',
    samples(path, (point) => Math.abs(point.x) < 6.5 && Math.abs(point.z) < 3 && point.y === 0),
    path ? path.map((point) => `(${point.x.toFixed(0)},${point.z.toFixed(0)})`).join(' ') : '-');
  check('Tunnel: bleibt auf Bodenebene', path !== null && path.every((point) => point.y === 0));
}

// --- Rampe auf das Turmdeck --------------------------------------------
{
  const start = { x: 0, y: 0, z: 14 };
  const goal = { x: 0, y: 4.4, z: 0 };
  const path = findPath(nav, start, goal);

  check('Rampe: Pfad auf das Deck', path !== null, path ? String(path.length) : 'keiner');
  check('Rampe: alle Wegpunkte frei', path !== null && path.every(free));
  check('Rampe: endet auf dem Deck',
    last(path) !== null && Math.abs(last(path).y - 4.4) < 0.01,
    last(path) ? `y=${last(path).y}` : 'kein Punkt');
  check('Rampe: nutzt den Hoehenwechsel (0 -> 4,4)',
    path !== null &&
      path.some((point) => point.y === 0) &&
      path.some((point) => point.y === 4.4),
    path ? path.map((point) => point.y.toFixed(1)).join(',') : '-');
}

// --- Bruecke zur Ostplattform ------------------------------------------
{
  const start = { x: 0, y: 4.4, z: -4 };
  const goal = { x: 21, y: 4.4, z: 0 };
  const path = findPath(nav, start, goal);

  check('Bruecke: Pfad von der Turmmitte nach Osten', path !== null,
    path ? String(path.length) : 'keiner');
  check('Bruecke: alle Wegpunkte frei', path !== null && path.every(free));
  check('Bruecke: endet auf der Ostplattform',
    last(path) !== null && Math.hypot(last(path).x - 21, last(path).z) <= 2.5,
    last(path) ? `(${last(path).x.toFixed(1)}, ${last(path).z.toFixed(1)})` : 'kein Punkt');
  check('Bruecke: bleibt auf Deck-Ebene',
    path !== null && path.every((point) => Math.abs(point.y - 4.4) < 0.01));
}

// --- Dynamische Wand ----------------------------------------------------
{
  const test = new NavGrid();
  test.rebuild(ARENA_CRATES, ARENA_GROUND_BLOCKERS, {
    decks: ARENA_NAV_DECKS,
    ramps: ARENA_NAV_RAMPS,
  });

  // Eine Wand mitten in den Tunnel stellen (sie steht auf der Zellkante
  // x = -2,00 m - gesperrt sind die Zellen beidseits davon)
  test.addPiece('tunnel-block', { type: 'wall', gridX: 0, gridY: 0, gridZ: 0, rotationY: 90 });
  check('Tunnel: gebaute Wand sperrt die Durchfahrt',
    test.isBlockedAt(test.worldToCell(-1), test.worldToCell(0), 0));

  const blocked = findPath(test, { x: -12, y: 0, z: 0 }, { x: 12, y: 0, z: 0 });
  const stillReaches = blocked !== null && last(blocked) !== null && Math.hypot(last(blocked).x - 12, last(blocked).z) <= 2.5;
  check('Tunnel: Weg fuehrt um die Wand herum', stillReaches,
    blocked ? String(blocked.length) : 'keiner');
  check('Tunnel: kein Wegpunkt in der Wand', blocked !== null && blocked.every(free));

  test.removePiece('tunnel-block');
  check('Tunnel: Zerstoeren oeffnet die Zelle wieder',
    !test.isBlockedAt(test.worldToCell(0), test.worldToCell(0), 0));

  const open = findPath(test, { x: -12, y: 0, z: 0 }, { x: 12, y: 0, z: 0 });
  check('Tunnel: Weg ist wieder frei',
    open !== null && open.every(free) &&
      samples(open, (point) => Math.abs(point.x) < 6.5 && Math.abs(point.z) < 3));
}

// --- Wand auf dem Deck sperrt nicht den Boden ---------------------------
{
  const test = new NavGrid();
  test.rebuild(ARENA_CRATES, ARENA_GROUND_BLOCKERS, {
    decks: ARENA_NAV_DECKS,
    ramps: ARENA_NAV_RAMPS,
  });

  test.addPiece('deck-wall', { type: 'wall', gridX: 0, gridY: 1, gridZ: 0, rotationY: 90 });
  check('Deck-Wand blockiert die Deck-Ebene',
    test.isBlockedAt(test.worldToCell(-1), test.worldToCell(0), 1));
  check('Deck-Wand laesst den Boden darunter frei',
    !test.isBlockedAt(test.worldToCell(-1), test.worldToCell(0), 0));
}

console.log('');
if (failures.length > 0) {
  console.log(`FEHLGESCHLAGEN (${failures.length}):`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
} else {
  console.log('Arena-Navigation: Tunnel, Rampe und Bruecke sind angebunden.');
}
