#!/usr/bin/env node
'use strict';

/**
 * Rauchtest: spielt die Hoehle automatisch durch und prueft die Koop-Regeln.
 * Aufruf bei laufendem Server:  node smoke-test.js [port]
 */

const PORT = Number(process.argv[2] || process.env.PORT || 4711);
const BASE = 'http://127.0.0.1:' + PORT;
const STEP_DELAY_MS = 135;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getState() {
  const res = await fetch(BASE + '/api/state');
  return res.json();
}

async function join(token) {
  const res = await fetch(BASE + '/api/join', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(token ? { token } : {}),
  });
  return res.json();
}

async function move(token, dx, dy) {
  const res = await fetch(BASE + '/api/move', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token, dx, dy }),
  });
  return res.json();
}

async function reset() {
  const res = await fetch(BASE + '/api/reset', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  return res.json();
}

const failures = [];
function check(label, condition, extra) {
  const mark = condition ? 'OK  ' : 'FAIL';
  console.log('[' + mark + '] ' + label + (extra ? ' -> ' + extra : ''));
  if (!condition) failures.push(label);
}

// --- Pfadsuche -----------------------------------------------------------
function walkable(state, playerId, x, y) {
  const grid = state.grid;
  if (y < 0 || y >= grid.length) return false;
  const row = grid[y];
  if (x < 0 || x >= row.length) return false;
  const ch = row[x];
  if (ch === '#' || ch === 'G') return false;
  if (ch === ',' && playerId !== 1) return false;
  if (state.crates.some((c) => c.x === x && c.y === y)) return false;
  return true;
}

function bfs(state, playerId, from, to, ignoreOtherHero) {
  const key = (x, y) => x + ',' + y;
  const other = state.players.find((p) => p && p.id !== playerId && !ignoreOtherHero);
  const start = key(from.x, from.y);
  const goal = key(to.x, to.y);
  const prev = new Map([[start, null]]);
  const queue = [from];

  while (queue.length) {
    const cur = queue.shift();
    if (key(cur.x, cur.y) === goal) break;
    for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      const k = key(nx, ny);
      if (prev.has(k)) continue;
      if (!walkable(state, playerId, nx, ny)) continue;
      if (other && other.x === nx && other.y === ny) continue;
      prev.set(k, { x: cur.x, y: cur.y });
      queue.push({ x: nx, y: ny });
    }
  }

  if (!prev.has(goal)) return null;

  const path = [];
  let cur = { x: to.x, y: to.y };
  while (key(cur.x, cur.y) !== start) {
    const p = prev.get(key(cur.x, cur.y));
    if (!p) return null;
    path.push({ dx: cur.x - p.x, dy: cur.y - p.y });
    cur = p;
  }
  return path.reverse();
}

function heroOf(state, id) {
  return state.players.find((p) => p && p.id === id);
}

async function goTo(token, playerId, target, attempts = 400) {
  for (let i = 0; i < attempts; i++) {
    const state = await getState();
    const me = heroOf(state, playerId);
    if (!me) return false;
    if (me.x === target.x && me.y === target.y) return true;

    const path = bfs(state, playerId, me, target);
    if (!path) return false;

    let x = me.x;
    let y = me.y;
    for (const step of path) {
      await sleep(STEP_DELAY_MS);
      await move(token, step.dx, step.dy);
      x += step.dx;
      y += step.dy;

      const after = await getState();
      const now = heroOf(after, playerId);
      if (!now) return false;
      if (now.x !== x || now.y !== y) break; // Schleim hat uns erwischt -> neu planen
      if (now.x === target.x && now.y === target.y) return true;
    }
  }
  return false;
}

// --- Testablauf ----------------------------------------------------------
(async function main() {
  console.log('Rauchtest gegen ' + BASE);
  console.log('');

  await reset();

  const p1 = await join();
  const p2 = await join();
  const again = await join(p1.token);

  check('Spieler 1 bekommt Held 1', p1.playerId === 1, JSON.stringify(p1));
  check('Spieler 2 bekommt Held 2', p2.playerId === 2, JSON.stringify(p2));
  check('Gleiches Token -> gleicher Held', again.playerId === 1);
  check('Dritter Browser wird Zuschauer', (await join()).playerId === 0);

  const start = await getState();
  check('Karte 16 Zeilen', start.grid.length === 16);
  check('alle Zeilen 24 Zeichen', start.grid.every((r) => r.length === 24));
  check('zwei Schluessel auf der Karte', start.keysNeeded === 2);
  check('Startpositionen gesetzt', start.players[0] && start.players[1], JSON.stringify(start.players));

  const gateBefore = start.grid[7][15];
  check('Tor startet geschlossen', gateBefore === 'G', gateBefore);

  // Flink passt nicht durch die Spalte? Doch - Brumm nicht.
  const brummInAlcove = bfs(start, 2, heroOf(start, 2), { x: 12, y: 2 });
  check('Brumm kommt NICHT in die Nische (enge Spalte)', brummInAlcove === null);

  // Brumm schiebt die Kiste auf die Platte
  console.log('');
  console.log('-- Brumm schiebt die Kiste auf die Druckplatte --');
  const atPushSpot = await goTo(p2.token, 2, { x: 8, y: 10 });
  check('Brumm erreicht die Position hinter der Kiste', atPushSpot);

  for (let i = 0; i < 3; i++) {
    await sleep(STEP_DELAY_MS);
    await move(p2.token, 1, 0);
  }

  let state = await getState();
  const crate = state.crates[0];
  check('Kiste liegt auf der Druckplatte', state.grid[crate.y][crate.x] === 'P', 'Kiste bei ' + crate.x + ',' + crate.y);
  check('Tor ist jetzt offen', state.grid[7][15] === 'g' && state.grid[8][15] === 'g');

  // Flink holt den Schluessel in der Nische
  console.log('');
  console.log('-- Flink schluepft durch die enge Spalte --');
  const gotAlcove = await goTo(p1.token, 1, { x: 12, y: 2 });
  check('Flink erreicht den Schluessel in der Nische', gotAlcove);
  state = await getState();
  check('Schluessel 1 eingesammelt', state.keysCollected === 1, String(state.keysCollected));

  // Schatz ohne zweiten Schluessel muss verschlossen bleiben
  console.log('');
  console.log('-- Truhe ohne zweiten Schluessel --');
  const toTreasure = await goTo(p1.token, 1, { x: 19, y: 11 });
  check('Flink erreicht die Truhe', toTreasure);
  state = await getState();
  check('Truhe bleibt zu (nur 1 Schluessel)', state.won === false);
  check('Protokoll nennt fehlenden Schluessel', state.log.some((l) => l.includes('verschlossen')));

  // Flink holt den zweiten Schluessel hinter dem Tor
  console.log('');
  console.log('-- Flink holt den zweiten Schluessel --');
  const gotSecond = await goTo(p1.token, 1, { x: 21, y: 2 });
  check('Flink erreicht den zweiten Schluessel', gotSecond);
  state = await getState();
  check('beide Schluessel eingesammelt', state.keysCollected === 2, String(state.keysCollected));

  // Truhe oeffnen
  console.log('');
  console.log('-- Truhe mit beiden Schluesseln --');
  const backToTreasure = await goTo(p1.token, 1, { x: 19, y: 11 });
  check('Flink steht wieder an der Truhe', backToTreasure);
  state = await getState();
  check('Spiel gewonnen', state.won === true);

  console.log('');
  if (failures.length) {
    console.log('FEHLGESCHLAGEN (' + failures.length + '):');
    for (const f of failures) console.log('  - ' + f);
    process.exitCode = 1;
  } else {
    console.log('Alle Pruefungen bestanden. Die Hoehle ist durchspielbar.');
  }
})().catch((err) => {
  console.error('Testabbruch:', err && err.message ? err.message : err);
  process.exitCode = 1;
});
