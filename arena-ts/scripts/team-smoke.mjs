#!/usr/bin/env node
/**
 * Rauchtest fuer den Teammodus am echten Server.
 *
 * Startet einen eigenen Server auf Port 2599 (die laufende Instanz auf 2567
 * bleibt unberuehrt) und prueft:
 * - Schema: gameMode, blueScore, redScore und team am Spieler kommen an
 * - Team-Wahl: festes Blau/Rot wird uebernommen, Bots werden fair verteilt
 * - Freundschutz: ein Schuss auf den Teamkameraden macht keinen Schaden
 * - Gegenprobe: derselbe Schuss auf den Gegner trifft
 *
 * Aufruf: node scripts/team-smoke.mjs   (startet und beendet den Server selbst)
 */

import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { Client } from 'colyseus.js';

const PORT = Number(process.env.TEAM_PORT ?? 2599);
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

async function waitFor(predicate, timeoutMs = 6000, intervalMs = 80) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return true;
    await sleep(intervalMs);
  }
  return false;
}

try {
  console.log('Teammodus am echten Server');
  console.log('');

  // --- Server starten -----------------------------------------------------
  server = spawn('pnpm', ['start'], {
    cwd: `${ROOT}server`,
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: true,
  });
  server.stdout.on('data', () => {});
  server.stderr.on('data', () => {});

  const up = await waitForServer();
  check('eigener Server auf Port 2599 laeuft', up, ENDPOINT);
  if (!up) throw new Error('Server startet nicht');

  // --- Drei Menschen: zwei Blau, einer Rot --------------------------------
  const blue1 = new Client(ENDPOINT);
  const room = await blue1.create(ROOM, {
    name: 'Blau Eins',
    bots: 3,
    gameMode: 'team',
    team: 'blue',
    seed: 424242,
    allBotsActive: true,
  });
  clients.push(blue1);

  await waitFor(() => room.state?.players?.size >= 4 && room.state.mapSeed > 0);

  const blue2Client = new Client(ENDPOINT);
  const blue2Room = await blue2Client.joinById(room.roomId, {
    name: 'Blau Zwei',
    gameMode: 'team',
    team: 'blue',
  });
  clients.push(blue2Client);

  const redClient = new Client(ENDPOINT);
  const redRoom = await redClient.joinById(room.roomId, {
    name: 'Rot Eins',
    gameMode: 'team',
    team: 'red',
  });
  clients.push(redClient);

  await waitFor(() => room.state.players.size >= 6);

  const state = room.state;
  check('Modus steht im Schema', state.gameMode === 'team', state.gameMode);
  check(
    'Team-Punkte starten bei 0:0',
    state.blueScore === 0 && state.redScore === 0,
    `${state.blueScore}:${state.redScore}`
  );

  const self1 = state.players.get(room.sessionId);
  const self2 = state.players.get(blue2Room.sessionId);
  const self3 = state.players.get(redRoom.sessionId);

  check('Team-Wahl Blau kommt an', self1?.team === 'blue' && self2?.team === 'blue',
    `${self1?.team}/${self2?.team}`);
  check('Team-Wahl Rot kommt an', self3?.team === 'red', self3?.team);

  const bots = [...state.players.values()].filter((player) => player.isBot);
  check('drei Bots im Raum', bots.length === 3, String(bots.length));
  check(
    'Bots tragen Blau oder Rot',
    bots.every((bot) => bot.team === 'blue' || bot.team === 'red'),
    bots.map((bot) => `${bot.name}=${bot.team}`).join(', ')
  );

  let blue = 0;
  let red = 0;
  for (const player of state.players.values()) {
    if (player.team === 'blue') blue += 1;
    else if (player.team === 'red') red += 1;
  }
  check('Teams sind ausgeglichen (max. 1 Unterschied)', Math.abs(blue - red) <= 1, `${blue}:${red}`);

  // --- Freundschutz -------------------------------------------------------
  const hits = [];
  redRoom.onMessage('player-hit', (message) => hits.push(message));
  room.onMessage('player-hit', (message) => hits.push(message));

  // Alle drei dicht nebeneinander stellen (2 m Abstand, gleiche Hoehe)
  const baseY = self1.y;
  const baseX = 20;
  const baseZ = 20;
  room.send('state', { x: baseX, y: baseY, z: baseZ, ry: 0 });
  blue2Room.send('state', { x: baseX + 2.2, y: baseY, z: baseZ, ry: 0 });
  redRoom.send('state', { x: baseX, y: baseY, z: baseZ + 3.2, ry: 0 });
  // Die Spitzhacke ist Slot 1 und reicht nur 2,6 m - fuer die Schussprobe
  // auf den 3,2 m entfernten Gegner die Pistole ziehen.
  room.send('switch-weapon', { weaponId: 'pistol' });
  await waitFor(() => state.players.get(room.sessionId)?.currentWeaponId === 'pistol', 2000);
  await sleep(400);

  const shootAt = (targetX, targetZ) => {
    const origin = { x: baseX, y: baseY + 1.15, z: baseZ };
    const direction = { x: targetX - origin.x, y: 0, z: targetZ - origin.z };
    room.send('shoot', { ...origin, dx: direction.x, dy: direction.y, dz: direction.z });
  };

  const blue2Id = blue2Room.sessionId;
  const hpBefore = state.players.get(blue2Id).hp;

  shootAt(baseX + 2.2, baseZ);
  await sleep(700);

  const friendlyHits = hits.filter((hit) => hit.id === blue2Id);
  check('Schuss auf Teamkamerad trifft das Schema nicht', friendlyHits.length === 0,
    `${friendlyHits.length} Treffer`);
  check('Teamkamerad behaelt volle HP', state.players.get(blue2Id).hp === hpBefore,
    `${hpBefore} -> ${state.players.get(blue2Id).hp}`);

  // --- Friendly-Fire-Schalter -------------------------------------------
  room.send('set-friendly-fire', { friendlyFire: true });
  await waitFor(() => state.friendlyFire === true, 3000);
  check('Friendly-Fire-Schalter steht im Schema', state.friendlyFire === true);

  await sleep(260);
  shootAt(baseX + 2.2, baseZ);
  await waitFor(() => state.players.get(blue2Id).hp < hpBefore, 4000);
  check(
    'mit Friendly Fire nimmt der Teamkamerad Schaden',
    state.players.get(blue2Id).hp < hpBefore,
    `${hpBefore} -> ${state.players.get(blue2Id).hp}`
  );

  room.send('set-friendly-fire', { friendlyFire: false });
  await waitFor(() => state.friendlyFire === false, 3000);

  // --- Gegenprobe: Gegner nimmt Schaden ----------------------------------
  const redId = redRoom.sessionId;
  const redBefore = state.players.get(redId).hp;

  await sleep(260); // Feuerrate der Pistole (190 ms) abwarten
  shootAt(baseX, baseZ + 3.2);
  await waitFor(() => state.players.get(redId).hp < redBefore, 4000);

  const redAfter = state.players.get(redId).hp;
  check('Schuss auf den Gegner trifft', redAfter < redBefore, `${redBefore} -> ${redAfter}`);
  check(
    'und meldet den Treffer mit Schuetzen-ID',
    hits.some((hit) => hit.id === redId && hit.byId === room.sessionId),
    hits.map((hit) => `${hit.byId}->${hit.id}`).join(', ')
  );
  check('Punkte bleiben bei 0 (niemand gestorben)', state.blueScore === 0 && state.redScore === 0);

  // --- Teammodus aus: kein Team, kein Freundschutz -----------------------
  const ffaClient = new Client(ENDPOINT);
  const ffaRoom = await ffaClient.create(ROOM, {
    name: 'FFA Pruefer',
    bots: 2,
    gameMode: 'ffa',
    seed: 424243,
  });
  clients.push(ffaClient);

  await waitFor(() => ffaRoom.state?.players?.size >= 3);
  const ffaState = ffaRoom.state;
  check('FFA-Modus steht im Schema', ffaState.gameMode === 'ffa', ffaState.gameMode);
  check(
    'FFA: niemand traegt ein Team',
    [...ffaState.players.values()].every((player) => player.team === 'none'),
    [...ffaState.players.values()].map((player) => player.team).join(',')
  );
} catch (error) {
  console.error('Fehler im Teammodus-Test:', error?.message ?? error);
  failures.push('Laufzeitfehler');
} finally {
  for (const client of clients) {
    try {
      client.room?.leave?.(true);
    } catch {
      /* schon weg */
    }
  }
  stopServer();
}

clearTimeout(watchdog);

console.log('');
if (failures.length > 0) {
  console.error(`${failures.length} Pruefung(en) fehlgeschlagen:`);
  for (const failure of failures) console.error(` - ${failure}`);
  process.exit(1);
}
console.log('Alle Pruefungen bestanden.');
process.exit(0);
