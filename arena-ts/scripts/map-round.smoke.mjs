#!/usr/bin/env node
/**
 * Rauchtest fuer Karten-Seed und Rundenwechsel.
 *
 * Prueft am echten Server:
 * - der Raum startet mit einer 120-m-Karte (`mapSeed`, Rundennummer, Timer)
 * - Truhen und Bots stehen auf der Karte
 * - `new-round` wuerfelt einen neuen Seed, baut die Karte neu und beamt alle
 *   Spieler an neue Startpunkte
 *
 * Aufruf bei laufendem Server:  pnpm test:round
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

const watchdog = setTimeout(() => {
  console.error('Abbruch: Gesamtlaufzeit ueberschritten (45 s)');
  process.exit(1);
}, 45000);

function waitFor(predicate, timeoutMs = 8000, intervalMs = 100) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(() => {
      if (predicate()) {
        clearInterval(timer);
        resolve(true);
        return;
      }
      if (Date.now() - started > timeoutMs) {
        clearInterval(timer);
        reject(new Error('Zeitueberschreitung'));
      }
    }, intervalMs);
  });
}

const client = new Client(ENDPOINT);
let room;

try {
  room = await client.joinOrCreate(ROOM, { name: 'Kartenpruefer', bots: 3 });
  await waitFor(() => room.state?.players?.size > 0 && room.state.mapSeed > 0);

  const state = room.state;
  const seed = state.mapSeed;

  check('Karte hat einen Seed', typeof seed === 'number' && seed > 0, `${seed}`);
  check('Runde beginnt bei 1', state.round >= 1, `${state.round}`);
  check('Rundentimer laeuft', state.roundEndsAt > Date.now(), `${state.roundEndsAt - Date.now()} ms`);
  check('Truhen stehen auf der Karte', state.chests.size >= 5, `${state.chests.size}`);
  check('Bots sind da', [...state.players.values()].filter((p) => p.isBot).length === 3, '');

  const self = state.players.get(room.sessionId);
  check('eigener Spieler existiert', Boolean(self));
  check(
    'Startpunkt liegt in der 480-m-Welt',
    Boolean(self) && Math.abs(self.x) <= 240 && Math.abs(self.z) <= 240,
    self ? `${self.x.toFixed(1)}/${self.z.toFixed(1)}` : ''
  );

  // Vier Festungen mit je vier goldenen Truhen
  const golden = [...state.chests.values()].filter((chest) => chest.tier === 'golden');
  check('mehrere goldene Truhen', golden.length >= 8, `${golden.length}`);
  check(
    'goldene Truhen stehen auf den Festungen',
    golden.every((chest) => chest.y > 2),
    golden.map((chest) => chest.y.toFixed(1)).join(', ')
  );

  // Rundenwechsel erzwingen
  const roundBefore = state.round;

  // Ein eigenes Bauteil setzen, damit "zurueckgesetzt" pruefbar ist. Bots bauen
  // waehrend der Runde selbst weiter - geprueft wird deshalb, dass die Teile
  // von vorher verschwinden, nicht dass gar keine mehr stehen.
  room.send('build', { type: 'wall', gridX: 3, gridY: 0, gridZ: 3, rotationY: 0 });
  await waitFor(() => room.state.buildings.size >= 1, 3000).catch(() => null);
  const piecesBefore = [...room.state.buildings.keys()];
  check('Bauteil steht vor dem Rundenwechsel', piecesBefore.length >= 1, `${piecesBefore.length}`);

  room.send('new-round', {});

  await waitFor(() => room.state.mapSeed !== seed && room.state.round > roundBefore, 12000);

  check('neuer Seed nach dem Rundenwechsel', room.state.mapSeed !== seed, `${seed} -> ${room.state.mapSeed}`);
  check('Rundennummer zaehlt hoch', room.state.round === roundBefore + 1, `${room.state.round}`);
  check('Truhen neu aufgebaut', room.state.chests.size >= 5, `${room.state.chests.size}`);

  const leftover = piecesBefore.filter((id) => room.state.buildings.has(id));
  check('Bauteile der alten Runde sind weg', leftover.length === 0, leftover.join(', ') || 'keine');

  const after = room.state.players.get(room.sessionId);
  check('Spieler lebt nach dem Wechsel', Boolean(after) && after.alive && after.hp === 100, after ? `hp ${after.hp}` : '');
  check(
    'Spieler steht am neuen Startpunkt',
    Boolean(after) &&
      Math.hypot(after.x, after.z) > 80 &&
      Math.abs(after.x) <= 240 &&
      Math.abs(after.z) <= 240,
    after ? `${after.x.toFixed(1)}/${after.z.toFixed(1)}` : ''
  );
} catch (error) {
  console.error('Fehler:', error?.message ?? error);
  failures.push('Ablauf');
} finally {
  clearTimeout(watchdog);
  await room?.leave(true);
}

console.log('');
if (failures.length > 0) {
  console.log(`${failures.length} Pruefung(en) fehlgeschlagen:`);
  for (const failure of failures) console.log(` - ${failure}`);
  process.exit(1);
}

console.log('Karte und Rundenwechsel laufen.');
process.exit(0);
