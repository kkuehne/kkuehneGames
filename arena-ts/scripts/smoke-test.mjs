#!/usr/bin/env node
/**
 * Rauchtest fuer den Colyseus-Server.
 *
 * Verbindet zwei echte Clients, spielt einen Treffer durch, prueft Schaden,
 * Eliminierung, Respawn und die Serverautoritaet.
 *
 * Aufruf bei laufendem Server:  pnpm test
 */

import { Client } from 'colyseus.js';

const PORT = Number(process.env.PORT ?? 2567);
const ENDPOINT = `ws://127.0.0.1:${PORT}`;
const ROOM = 'arena';

const failures = [];

function check(label, condition, extra) {
  const mark = condition ? 'OK  ' : 'FAIL';
  console.log(`[${mark}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`);
  if (!condition) failures.push(label);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(description, predicate, timeoutMs = 4000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const value = await predicate();
    if (value) return value;
    await sleep(40);
  }
  throw new Error(`Timeout: ${description}`);
}

function once(room, type, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout auf "${type}"`)), timeoutMs);
    room.onMessage(type, (message) => {
      clearTimeout(timer);
      resolve(message);
    });
  });
}

async function main() {
  console.log(`Rauchtest gegen ${ENDPOINT}`);
  console.log('');

  const clientA = new Client(ENDPOINT);
  const clientB = new Client(ENDPOINT);

  const roomA = await clientA.joinOrCreate(ROOM, { name: 'Pruefer A' });
  const roomB = await clientB.joinOrCreate(ROOM, { name: 'Pruefer B' });

  check('beide Clients sind verbunden', roomA.roomId === roomB.roomId, roomA.roomId);

  await waitFor('zwei Spieler im Zustand', () => roomA.state.players.size === 2 && roomB.state.players.size === 2);

  check('Spielerzahl im Zustand', roomA.state.players.size === 2, String(roomA.state.players.size));

  const playerA = roomA.state.players.get(roomA.sessionId);
  const playerB = roomB.state.players.get(roomB.sessionId);

  check('eigener Spieler im Zustand', Boolean(playerA), playerA?.name);
  check('Name aus den Join-Optionen uebernommen', playerA?.name === 'Pruefer A', playerA?.name);
  check('Start mit 100 HP', playerA?.hp === 100 && playerB?.hp === 100, `${playerA?.hp} / ${playerB?.hp}`);
  check('Spieler ist lebendig', playerA?.alive === true);
  check('Farbe vergeben', typeof playerA?.color === 'number' && playerA.color > 0);

  // --- Positionsabgleich ---
  console.log('');
  console.log('-- Positionsabgleich --');

  roomA.send('state', { x: 0, y: 0, z: 0, ry: 0 });
  roomB.send('state', { x: 0, y: 0, z: -6, ry: 0 });

  await waitFor('Positionen angekommen', () => {
    const b = roomA.state.players.get(roomB.sessionId);
    const a = roomA.state.players.get(roomA.sessionId);
    return Math.abs(a.x) < 0.01 && Math.abs(b.z + 6) < 0.01;
  });

  check('Position von B bei allen angekommen', Math.abs(roomA.state.players.get(roomB.sessionId).z + 6) < 0.01);

  // --- Treffer mit 25 Schaden ---
  console.log('');
  console.log('-- Schuss zieht 25 Lebenspunkte --');

  const hitPromise = once(roomA, 'player-hit');
  roomA.send('shoot', { x: 0, y: 1.15, z: 0, dx: 0, dy: 0, dz: -1 });

  const hit = await hitPromise.catch((error) => ({ error: error.message }));
  check('Treffer wird gemeldet', !hit.error && hit.id === roomB.sessionId, JSON.stringify(hit));
  check('Schaden betraegt 25', !hit.error && hit.hp === 75, String(hit.hp));

  await waitFor('HP 75 im Zustand', () => roomA.state.players.get(roomB.sessionId).hp === 75);

  // --- Eliminierung ---
  console.log('');
  console.log('-- Vier Treffer eliminieren --');

  const eliminatedPromise = once(roomA, 'player-eliminated');

  for (let shot = 0; shot < 3; shot += 1) {
    await sleep(240);
    if (shot < 2) roomB.send('state', { x: 0, y: 0, z: -6, ry: 0 });
    roomA.send('shoot', { x: 0, y: 1.15, z: 0, dx: 0, dy: 0, dz: -1 });
  }

  const eliminated = await eliminatedPromise.catch((error) => ({ error: error.message }));
  check('Eliminierung wird gemeldet', !eliminated.error && eliminated.id === roomB.sessionId, JSON.stringify(eliminated));
  check('Respawn-Zeit betraegt 3 Sekunden', !eliminated.error && eliminated.respawnIn === 3, String(eliminated.respawnIn));

  await waitFor('B ist tot im Zustand', () => roomA.state.players.get(roomB.sessionId).alive === false);
  const deadPlayer = roomA.state.players.get(roomB.sessionId);
  check('0 HP nach vier Treffern', deadPlayer.hp === 0, String(deadPlayer.hp));
  check('respawnAt ist gesetzt', deadPlayer.respawnAt > Date.now() - 1000, new Date(deadPlayer.respawnAt).toISOString());

  // --- Toter Spieler ist eingefroren ---
  console.log('');
  console.log('-- Eliminierte sind eingefroren --');

  roomB.send('state', { x: 20, y: 0, z: -20, ry: 1 });
  roomB.send('shoot', { x: 0, y: 1.15, z: -6, dx: 0, dy: 0, dz: -1 });
  await sleep(350);

  const stillDead = roomA.state.players.get(roomB.sessionId);
  check('toter Spieler bewegt sich nicht', Math.abs(stillDead.x) < 0.01, `${stillDead.x} / ${stillDead.z}`);
  check('toter Spieler schiesst nicht', roomA.state.projectiles.size === 0, String(roomA.state.projectiles.size));

  // --- Respawn ---
  console.log('');
  console.log('-- Respawn nach drei Sekunden --');

  const respawned = await once(roomB, 'player-respawned', 7000).catch((error) => ({ error: error.message }));
  check('Respawn wird gemeldet', !respawned.error && respawned.id === roomB.sessionId, JSON.stringify(respawned));
  check('volle 100 HP nach Respawn', !respawned.error && respawned.hp === 100, String(respawned.hp));

  await waitFor('B ist wieder lebendig', () => roomA.state.players.get(roomB.sessionId).alive === true);
  const alivePlayer = roomA.state.players.get(roomB.sessionId);
  check('Zustand markiert B als lebendig', alivePlayer.alive === true && alivePlayer.hp === 100, alivePlayer.hp);
  check('an einen Startpunkt teleportiert', alivePlayer.x === respawned.x && alivePlayer.z === respawned.z,
    `${alivePlayer.x} / ${alivePlayer.z}`);

  // --- Kisten und Arena-Grenze ---
  console.log('');
  console.log('-- Kisten und Grenzen --');

  roomA.send('state', { x: 0, y: 0, z: 0, ry: 0 });
  await sleep(120);
  roomA.send('shoot', { x: 0, y: 1.15, z: 0, dx: -0.7071, dy: 0, dz: -0.7071 });
  await sleep(400);

  const crateBlocked = roomA.state.projectiles.size === 0;
  check('Kiste schluckt das Projektil', crateBlocked, String(roomA.state.projectiles.size));

  // --- Verlassen ---
  console.log('');
  console.log('-- Verlassen --');

  roomB.leave(true);
  await waitFor('B verschwindet aus dem Zustand', () => roomA.state.players.size === 1, 4000);
  check('nur noch ein Spieler nach Verlassen', roomA.state.players.size === 1, String(roomA.state.players.size));

  roomA.leave(true);

  console.log('');
  if (failures.length > 0) {
    console.log(`FEHLGESCHLAGEN (${failures.length}):`);
    for (const failure of failures) console.log(`  - ${failure}`);
    process.exitCode = 1;
  } else {
    console.log('Alle Pruefungen bestanden. Server und Schema arbeiten korrekt.');
  }
}

main().catch((error) => {
  console.error('Testabbruch:', error?.message ?? error);
  process.exitCode = 1;
});
