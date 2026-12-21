#!/usr/bin/env node
/**
 * Rauchtest fuer das Lobby-System am echten Server.
 *
 * Startet einen eigenen Server auf Port 2604 (die laufende Instanz auf 2567
 * bleibt unberuehrt) und prueft:
 * - zwei getrennte Raeume: verschiedene roomIds, getrennte Spielerlisten
 * - Raum-Metadaten: Name, Modus, Rundenart, Friendly Fire, Spielerzahl,
 *   Kapazitaet - und **kein** Passwort in der Liste
 * - Raumliste ueber `GET /rooms` (das ist die Server-Seite von
 *   `getAvailableRooms`), inklusive Schloss-Kennzeichen `hasPassword`
 * - Passwort-Pruefung: falsches Passwort wird abgelehnt, richtiges genommen,
 *   offene Raeume bleiben offen
 * - `autoDispose`: leere Raeume verschwinden wieder aus der Liste
 *
 * Aufruf: node scripts/lobby-smoke.mjs   (startet und beendet den Server selbst)
 */

import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { Client } from 'colyseus.js';

const PORT = Number(process.env.LOBBY_PORT ?? 2604);
const ENDPOINT = `ws://127.0.0.1:${PORT}`;
const HTTP = `http://127.0.0.1:${PORT}`;
const ROOM = 'arena';
const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

const failures = [];
const clients = [];
const openRooms = [];
let server = null;

/** Raeume sammeln, damit der Test sie am Ende sauber schliessen kann. */
function trackRoom(room) {
  openRooms.push(room);
  // Ohne Handler wuerde ein Fehler nach dem Serverende als unbehandeltes
  // Ereignis den Prozess mit Code 1 beenden.
  room.onError(() => {});
  return room;
}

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
  console.error('Abbruch: Gesamtlaufzeit ueberschritten (90 s)');
  stopServer();
  process.exit(1);
}, 90_000);
watchdog.unref?.();

async function waitForServer(timeoutMs = 30_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(`${HTTP}/`);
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

/** Wie `waitFor`, aber fuer Pruefungen, die selbst auf den Server warten. */
async function waitForAsync(predicate, timeoutMs = 6000, intervalMs = 150) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await predicate()) return true;
    await sleep(intervalMs);
  }
  return false;
}

/** Raumliste so holen, wie es der Lobby-Browser tut. */
async function listRooms() {
  const response = await fetch(`${HTTP}/rooms`);
  if (!response.ok) throw new Error(`Raumliste: HTTP ${response.status}`);
  const payload = await response.json();
  return Array.isArray(payload.rooms) ? payload.rooms : [];
}

function findRoom(rooms, roomId) {
  return rooms.find((room) => room.roomId === roomId);
}

try {
  console.log('Lobby-System am echten Server');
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
  check('eigener Server auf Port 2604 laeuft', up, ENDPOINT);
  if (!up) throw new Error('Server startet nicht');

  check('leere Liste vor dem ersten Raum', (await listRooms()).length === 0);

  // --- Raum 1: FFA, Endlos, mit Passwort ----------------------------------
  const host1 = new Client(ENDPOINT);
  clients.push(host1);
  const room1 = trackRoom(
    await host1.create(ROOM, {
      name: 'Gastgeber Eins',
      bots: 2,
      roomName: 'Kuehnes Arena',
      gameMode: 'ffa',
      endless: true,
      password: 'geheim',
      seed: 424242,
    })
  );

  // --- Raum 2: Team, Kill-Limit, offen ------------------------------------
  const host2 = new Client(ENDPOINT);
  clients.push(host2);
  const room2 = trackRoom(
    await host2.create(ROOM, {
      name: 'Gastgeber Zwei',
      bots: 0,
      roomName: 'Teamabend',
      gameMode: 'team',
      endless: false,
      friendlyFire: true,
      seed: 555111,
    })
  );

  check('zwei Raeume haben verschiedene IDs', room1.roomId !== room2.roomId, `${room1.roomId} / ${room2.roomId}`);

  await waitFor(() => room1.state?.players?.size >= 1 && room2.state?.players?.size >= 1);

  // --- Raumbrowser: getAvailableRooms (GET /rooms) ------------------------
  let rooms = [];
  await waitForAsync(async () => (await listRooms()).length >= 2, 6000);
  rooms = await listRooms();

  check('Raumliste zeigt beide Raeume', rooms.length === 2, `${rooms.length} Raum/Raeume`);

  const listed1 = findRoom(rooms, room1.roomId);
  const listed2 = findRoom(rooms, room2.roomId);

  check('Raum 1 steht in der Liste', Boolean(listed1));
  check('Raum 2 steht in der Liste', Boolean(listed2));

  check('Raumname kommt aus den Metadaten', listed1?.roomName === 'Kuehnes Arena', listed1?.roomName);
  check('Spielmodus FFA steht im Eintrag', listed1?.gameMode === 'ffa', listed1?.gameMode);
  check('Endlos steht im Eintrag', listed1?.endless === true, String(listed1?.endless));
  check('Spielerzahl Raum 1', listed1?.playerCount === 1, String(listed1?.playerCount));
  check('Kapazitaet 12', listed1?.maxClients === 12, String(listed1?.maxClients));
  check('Schloss bei Passwort-Raum', listed1?.hasPassword === true, String(listed1?.hasPassword));
  check(
    'Passwort selbst steht NICHT in der Liste',
    !JSON.stringify(rooms).toLowerCase().includes('geheim')
  );

  check('Raumname Raum 2', listed2?.roomName === 'Teamabend', listed2?.roomName);
  check('Spielmodus Team steht im Eintrag', listed2?.gameMode === 'team', listed2?.gameMode);
  check('Kill-Limit statt Endlos', listed2?.endless === false, String(listed2?.endless));
  check('Friendly Fire im Eintrag', listed2?.friendlyFire === true, String(listed2?.friendlyFire));
  check('kein Schloss im offenen Raum', listed2?.hasPassword === false, String(listed2?.hasPassword));

  // --- Passwort-Pruefung in onAuth ---------------------------------------
  const humansBefore = room1.state.players.size;

  const guestWrong = new Client(ENDPOINT);
  clients.push(guestWrong);
  let wrongRejected = false;
  let wrongCode = null;
  try {
    await guestWrong.joinById(room1.roomId, { name: 'Falsches Passwort', password: 'daneben' });
  } catch (error) {
    wrongRejected = true;
    wrongCode = error?.code ?? null;
  }
  check('falsches Passwort wird abgelehnt', wrongRejected, wrongCode === null ? 'ohne Code' : `Code ${wrongCode}`);
  check('Ablehnung meldet den Passwort-Code 4001', wrongCode === 4001, String(wrongCode));
  check(
    'abgelehnter Beitritt landet nicht im Raum',
    room1.state.players.size === humansBefore,
    `${room1.state.players.size} Eintraege (vorher ${humansBefore})`
  );

  const guestNoPass = new Client(ENDPOINT);
  clients.push(guestNoPass);
  let missingRejected = false;
  try {
    await guestNoPass.joinById(room1.roomId, { name: 'Ohne Passwort' });
  } catch {
    missingRejected = true;
  }
  check('fehlendes Passwort wird abgelehnt', missingRejected);

  // --- Richtiges Passwort -------------------------------------------------
  const guestOk = new Client(ENDPOINT);
  clients.push(guestOk);
  const joined1 = trackRoom(
    await guestOk.joinById(room1.roomId, {
      name: 'Mit Passwort',
      password: 'geheim',
    })
  );
  await waitFor(() => room1.state.players.size >= 3);
  check(
    'richtiges Passwort oeffnet den Raum',
    joined1.roomId === room1.roomId && room1.state.players.size >= 3,
    `${room1.state.players.size} Eintraege`
  );
  check(
    'Spielerzahl in der Liste waechst mit',
    await waitForAsync(
      async () => findRoom(await listRooms(), room1.roomId)?.playerCount === 2,
      5000
    ),
    '2 Menschen'
  );

  // --- Getrennte Raeume: der Zustand ist wirklich getrennt ---------------
  check(
    'Raeume sind getrennt (verschiedene Welten)',
    room1.state.worldSeed !== room2.state.worldSeed,
    `${room1.state.worldSeed} / ${room2.state.worldSeed}`
  );
  check(
    'Team-Modus nur im zweiten Raum',
    room1.state.gameMode === 'ffa' && room2.state.gameMode === 'team',
    `${room1.state.gameMode} / ${room2.state.gameMode}`
  );
  check(
    'Endlos nur im ersten Raum',
    room1.state.endless === true && room2.state.endless === false,
    `${room1.state.endless} / ${room2.state.endless}`
  );

  // Ein Beitritt in Raum 2 darf Raum 1 nicht veraendern
  const guest2 = new Client(ENDPOINT);
  clients.push(guest2);
  await guest2.joinById(room2.roomId, { name: 'Teamgast', team: 'blue' });  await waitFor(() => room2.state.players.size >= 2);
  check(
    'Beitritt in Raum 2 fuellt nicht Raum 1',
    room2.state.players.size >= 2 && room1.state.players.size >= 3,
    `Raum 1: ${room1.state.players.size}, Raum 2: ${room2.state.players.size}`
  );

  // --- autoDispose: leere Raeume verschwinden -----------------------------
  await joined1.leave(true);
  await room1.leave(true);

  const gone = await waitForAsync(async () => {
    const list = await listRooms();
    return !list.some((room) => room.roomId === room1.roomId);
  }, 8000);

  check('leerer Raum verschwindet aus der Liste (autoDispose)', gone);
  check(
    'der andere Raum laeuft weiter',
    (await listRooms()).some((room) => room.roomId === room2.roomId),
    room2.roomId
  );

  await room2.leave(true);
} catch (error) {
  console.error('Test abgebrochen:', error);
  failures.push('Ausnahme');
} finally {
  // Nicht awaiten: ein bereits verlassener Raum wuerde hier ewig warten.
  for (const room of openRooms) {
    try {
      void room.leave(true).catch(() => {});
    } catch {
      /* Raum ist schon weg */
    }
  }
  for (const client of clients) {
    try {
      client.close?.();
    } catch {
      /* egal */
    }
  }
  await sleep(150);
  stopServer();
  clearTimeout(watchdog);
}

console.log('');
if (failures.length > 0) {
  console.error(`${failures.length} Lobby-Pruefung(en) fehlgeschlagen:`);
  for (const failure of failures) console.error(` - ${failure}`);
  process.exit(1);
}

console.log('Lobby-System: Raeume, Browser und Passwort-Schutz funktionieren.');
process.exit(0);
