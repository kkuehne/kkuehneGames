#!/usr/bin/env node
/**
 * Laufzeit-Pruefung der Bot-Navigation gegen den echten Server.
 *
 * Verbindet einen Zuschauer-Client, laesst drei Bots in einem frischen Raum
 * spawnen und tippt 20 s lang alle 250 ms die Positionen ab. Geprueft wird:
 * jeder Bot kommt voran, keiner steht lange fest, keiner verlaesst die Arena.
 * Das deckt den Wegpunkt-Follower ab, den die reinen Rechentests nicht sehen.
 *
 * Aufruf bei laufendem Server: pnpm test:nav
 */

import { Client } from 'colyseus.js';

const PORT = Number(process.env.PORT ?? 2567);
const ENDPOINT = `ws://127.0.0.1:${PORT}`;
const ROOM = 'arena';

const SAMPLE_MS = 250;
const DURATION_MS = 20000;
const MIN_DISTANCE = 12;
/** So lange darf ein lebender Bot hoechstens stehen (ms). */
const MAX_STALL_MS = 4000;
/**
 * Kante der gespielten Welt: 480 x 480 m, also 240 m Halbbreite. Der Bot darf
 * den Rand nicht ueberschreiten (vorher 60 m - die 120-m-Karte).
 */
const ARENA_LIMIT = 239.4;

const failures = [];

const watchdog = setTimeout(() => {
  console.error('Abbruch: Gesamtlaufzeit ueberschritten (60 s)');
  process.exit(1);
}, 60000);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function check(label, condition, extra) {
  console.log(`[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`);
  if (!condition) failures.push(label);
}

async function main() {
  const client = new Client(ENDPOINT);
  // `allBotsActive` schaltet die Interessen-Zonen ab: dieser Test prueft die
  // Navigation aller drei Bots, nicht die Naehe-Regel (die deckt der Smoke-Test ab).
  const room = await client.create(ROOM, {
    name: 'Navigations-Pruefer',
    bots: 3,
    difficulty: 'normal',
    allBotsActive: true,
  });

  const startedAt = Date.now();
  while (Date.now() - startedAt < 8000) {
    if (room.state?.players?.size >= 4) break;
    await sleep(100);
  }

  if (!room.state?.players) {
    console.error('Testabbruch: kein Zustand vom Server erhalten');
    room.leave(true);
    clearTimeout(watchdog);
    process.exit(1);
  }

  const bots = [...room.state.players.values()].filter((player) => player.isBot);
  check('drei Bots im Raum', bots.length === 3, String(bots.length));

  const tracks = new Map();
  let maxBotPieces = 0;
  for (const bot of bots) {
    tracks.set(bot.id, {
      name: bot.name,
      distance: 0,
      last: { x: bot.x, z: bot.z },
      lastMoveAt: Date.now(),
      maxStall: 0,
      maxCoordinate: 0,
      outside: false,
    });
  }

  const endAt = Date.now() + DURATION_MS;
  while (Date.now() < endAt) {
    await sleep(SAMPLE_MS);
    const now = Date.now();

    for (const bot of bots) {
      const track = tracks.get(bot.id);
      if (!track) continue;

      if (Math.abs(bot.x) > ARENA_LIMIT || Math.abs(bot.z) > ARENA_LIMIT) track.outside = true;
      track.maxCoordinate = Math.max(track.maxCoordinate, Math.abs(bot.x), Math.abs(bot.z));

      // Tote Bots respawnen irgendwo - nicht als Bewegung oder Stillstand werten
      if (!bot.alive) {
        track.last = { x: bot.x, z: bot.z };
        track.lastMoveAt = now;
        continue;
      }

      const step = Math.hypot(bot.x - track.last.x, bot.z - track.last.z);
      track.distance += step;
      track.last = { x: bot.x, z: bot.z };

      if (step > 0.25) {
        track.lastMoveAt = now;
      } else {
        track.maxStall = Math.max(track.maxStall, now - track.lastMoveAt);
      }
    }

    // Bau-Deckel beobachten: kein Bot soll mehr als ein Bauwerk stehen haben
    const perOwner = new Map();
    room.state.buildings?.forEach((piece) => {
      if (!piece.ownerId || !piece.ownerId.startsWith('bot-')) return;
      perOwner.set(piece.ownerId, (perOwner.get(piece.ownerId) ?? 0) + 1);
    });
    for (const count of perOwner.values()) maxBotPieces = Math.max(maxBotPieces, count);
  }

  for (const track of tracks.values()) {
    check(`${track.name}: laeuft Strecke`, track.distance >= MIN_DISTANCE,
      `${track.distance.toFixed(1)} m`);
    check(`${track.name}: bleibt nicht haengen`, track.maxStall <= MAX_STALL_MS,
      `${(track.maxStall / 1000).toFixed(1)} s Stillstand`);
    check(`${track.name}: bleibt in der Arena`, track.outside === false,
      `max ${track.maxCoordinate.toFixed(1)} m vom Zentrum`);
  }

  // Ein Bauwerk pro Bot: Festung 8 Teile, Schutzbox 5, plus hoechstens ein
  // Rest-Teil aus einem alten Bauwerk.
  check('kein Bot stapelt Bauwerke', maxBotPieces <= 9, `${maxBotPieces} Teile`);

  room.leave(true);

  console.log('');
  if (failures.length > 0) {
    console.log(`FEHLGESCHLAGEN (${failures.length}):`);
    for (const failure of failures) console.log(`  - ${failure}`);
    clearTimeout(watchdog);
    process.exit(1);
  }

  console.log('Bot-Navigation laeuft: alle Bots kommen voran und bleiben in der Arena.');
  clearTimeout(watchdog);
  process.exit(0);
}

main().catch((error) => {
  console.error('Testabbruch:', error?.message ?? error);
  clearTimeout(watchdog);
  process.exit(1);
});
