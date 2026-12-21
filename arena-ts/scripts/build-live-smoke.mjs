#!/usr/bin/env node
/**
 * Rauchtest fuer das Bau-System am echten Server.
 *
 * Startet einen eigenen Server auf Port 2603 (die laufende Instanz auf 2567
 * bleibt unberuehrt) und prueft:
 * - Stuetzpunkt: auf dem Boden wird gebaut, ein Feld ohne Halt wird abgelehnt
 * - Turbo-Bau: zwei Auftraege im 85-ms-Takt gehen beide durch, ein normaler
 *   Klick im selben Takt nicht (die Bremse bleibt fuer Einzelklicks)
 * - Runden-Loop: matchPhase und Todeszaehler stehen im Schema
 *
 * Aufruf: node scripts/build-live-smoke.mjs   (startet und beendet den Server)
 */

import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { Client } from 'colyseus.js';

const PORT = Number(process.env.BUILD_PORT ?? 2603);
const ENDPOINT = `ws://127.0.0.1:${PORT}`;
const ROOM = 'arena';
const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

const failures = [];
const clients = [];
let server = null;

function check(label, condition, extra) {
  const mark = condition ? 'OK  ' : 'FAIL';
  console.log(`[${mark}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`);
  if (!condition) failures.push(label);
}

function stopServer() {
  if (!server || server.killed) return;
  server.killed = true;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    server.kill('SIGTERM');
  }
}

const watchdog = setTimeout(() => {
  console.error('Abbruch: Gesamtlaufzeit ueberschritten (75 s)');
  stopServer();
  process.exit(1);
}, 75_000);
watchdog.unref?.();

async function waitForServer(timeoutMs = 30_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(`http://127.0.0.1:${PORT}/`);
      if (response.ok) return true;
    } catch {
      /* noch nicht da */
    }
    await sleep(300);
  }
  return false;
}

async function waitFor(predicate, timeoutMs = 6000, intervalMs = 60) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return true;
    await sleep(intervalMs);
  }
  return false;
}

try {
  console.log('Bau-System am echten Server');
  console.log('');

  server = spawn('pnpm start', {
    cwd: `${ROOT}server`,
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: true,
  });
  server.stdout.on('data', () => {});
  server.stderr.on('data', () => {});

  const up = await waitForServer();
  check('eigener Server auf Port 2603 laeuft', up, ENDPOINT);
  if (!up) throw new Error('Server startet nicht');

  const client = new Client(ENDPOINT);
  const room = await client.create(ROOM, {
    name: 'Baumeister',
    bots: 0,
    seed: 20261220,
    endless: true,
  });
  clients.push(client);

  await waitFor(() => room.state?.players?.size >= 1 && room.state.mapSeed > 0, 10_000);
  const state = room.state;
  const me = state.players.get(room.sessionId);
  check('Spieler ist im Raum', Boolean(me), room.sessionId);
  check('Match-Phase steht im Schema', state.matchPhase === 'playing', state.matchPhase);
  check('Todeszaehler startet bei 0', me.deaths === 0, String(me.deaths));

  const placements = [];
  const rejections = [];
  room.onMessage('build-placed', (message) => placements.push(message));
  room.onMessage('build-rejected', (message) => rejections.push(message.reason));

  // Figur an einen bekannten Punkt stellen (Server uebernimmt die Position)
  const feetX = 0;
  const feetZ = 0;
  const feetY = me.y;
  room.send('state', { x: feetX, y: feetY, z: feetZ, ry: 0 });
  await waitFor(() => Math.abs(state.players.get(room.sessionId).x) < 0.2, 3000);
  await sleep(250);

  /** Baunachricht mit Blickdaten - der Server rechnet das Feld selbst. */
  const build = (yaw, turbo, type = 'wall', pitchDeg = 0) => {
    room.send('build', {
      type,
      gridX: 0,
      gridY: 0,
      gridZ: 0,
      rotationY: 0,
      turbo,
      aim: { feetX, feetY, feetZ, yaw, pitchUp: (pitchDeg * Math.PI) / 180 },
    });
  };

  // --- Stuetzpunkt: auf dem Boden klappt es -------------------------------
  build(0, true);
  await waitFor(() => state.buildings.size >= 1, 3000);
  const first = [...state.buildings.values()][0];
  check('Bauteil auf dem Boden wird platziert', state.buildings.size === 1, String(state.buildings.size));
  check('und steht auf einer Etage am Boden', first !== undefined && first.gridY === Math.floor(feetY / 4),
    `${first?.gridX}/${first?.gridY}/${first?.gridZ}`);

  // --- Turbo-Bau: 85-ms-Takt ---------------------------------------------
  await sleep(160);
  build(Math.PI / 2, true);
  await waitFor(() => state.buildings.size >= 2, 3000);
  check('zweiter Turbo-Auftrag nach 160 ms geht durch', state.buildings.size === 2,
    String(state.buildings.size));

  // --- 85-ms-Takt: 90 ms nach dem letzten Auftrag baut es schon weiter ------
  await sleep(90);
  build(-Math.PI / 2, true);
  await waitFor(() => state.buildings.size >= 3, 3000);
  check('Turbo-Takt: 90 ms nach dem letzten Auftrag baut der naechste', state.buildings.size === 3,
    `${state.buildings.size} / ${rejections.join(',')}`);

  // Ein normaler Einzelklick direkt danach haengt an der normalen 180-ms-Bremse
  build(Math.PI, false);
  await waitFor(() => rejections.includes('cooldown'), 2000);
  check('Einzelklick im Turbo-Takt wird gebremst', rejections.includes('cooldown'),
    rejections.join(','));
  check('und baut nichts', state.buildings.size === 3, String(state.buildings.size));

  await sleep(220);
  build(Math.PI, true);
  await waitFor(() => state.buildings.size >= 4, 3000);
  check('nach der Bremse baut der Turbo weiter', state.buildings.size === 4, String(state.buildings.size));

  // --- Ohne Halt: schwebendes Feld ---------------------------------------
  // Erst die Bremse abwarten - sonst antwortet sie mit 'cooldown' statt 'kein-halt'.
  await sleep(260);
  rejections.length = 0;
  // Hoch ueber dem Gelaende und weit weg von den Arena-Decks (sonst traegt die
  // 0,9-m-Toleranz den Stuetzpunkt).
  room.send('build', { type: 'floor', gridX: 10, gridY: 7, gridZ: 10, rotationY: 0 });
  await waitFor(() => rejections.length > 0, 3000);
  check('Feld ohne Stuetzpunkt wird abgelehnt', rejections.includes('kein-halt'), rejections.join(','));
  check('schwebendes Feld steht nicht im Schema', state.buildings.size === 4, String(state.buildings.size));

  // --- Stapeln: Platte ueber der eigenen Wand ----------------------------
  // Das Feld liegt eine Etage ueber der Wand und teilt sich mit ihr eine Kante -
  // genau der Fall "Dach auf vier Waenden".
  await sleep(260);
  rejections.length = 0;
  room.send('build', { type: 'floor', gridX: 0, gridY: 4, gridZ: 0, rotationY: 0 });
  await waitFor(() => state.buildings.size >= 5 || rejections.length > 0, 3000);
  check(
    'zweite Etage ueber eigener Wand wird gebaut',
    state.buildings.size === 5,
    `${state.buildings.size} / ${rejections.join(',')}`
  );

  const levels = [...state.buildings.values()].map((piece) => piece.gridY);
  check('es gibt Bauteile auf zwei Etagen', new Set(levels).size === 2, levels.join(','));
  console.log('');
  console.log('Bauteile:');
  for (const piece of state.buildings.values()) {
    console.log(`  ${piece.type} @ ${piece.gridX}/${piece.gridY}/${piece.gridZ} (HP ${piece.hp})`);
  }
} catch (error) {
  console.error('Abbruch:', error?.message ?? error);
  failures.push('Laufzeitfehler');
} finally {
  for (const client of clients) {
    try {
      await client.leave?.();
    } catch {
      /* egal */
    }
  }
  stopServer();
  clearTimeout(watchdog);

  console.log('');
  if (failures.length > 0) {
    console.log(`FEHLGESCHLAGEN (${failures.length}):`);
    for (const failure of failures) console.log(`  - ${failure}`);
    process.exit(1);
  } else {
    console.log('Alle Bau-Pruefungen am Server bestanden.');
    process.exit(0);
  }
}
