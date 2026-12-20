#!/usr/bin/env node
/**
 * Rauchtest fuer das hohe Gras am echten Server.
 *
 * Startet einen eigenen Server auf Port 2598 (die laufende Instanz auf 2567
 * bleibt unberuehrt) und prueft die Tarnung end-to-end:
 * - Figur in einer Graszone -> `inTallGrass` und `concealed` stehen im Schema
 * - ein Schuss reisst die Tarnung auf (concealed sofort false)
 * - zwei Sekunden spaeter ist die Figur wieder getarnt
 * - im Wasser ist sie nie getarnt
 *
 * Die Zonen kommen aus demselben `generateOpenWorld()` wie Server und Client.
 *
 * Aufruf: pnpm test:stealth-live   (startet und beendet den Server selbst)
 */

import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { Client } from 'colyseus.js';

import { PLAYER } from '../shared/config/GameConfig.ts';
import {
  TALL_GRASS,
  generateOpenWorld,
  sampleOpenHeight,
} from '../shared/world/WorldGenerator.ts';

const PORT = Number(process.env.STEALTH_PORT ?? 2598);
const ENDPOINT = `ws://127.0.0.1:${PORT}`;
const ROOM = 'arena';
const SEED = 20261220;
const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

const failures: string[] = [];
let server: ReturnType<typeof spawn> | null = null;
let client: Client | null = null;
let room: any = null;

function check(label: string, condition: boolean, extra?: string | number | boolean): void {
  const mark = condition ? 'OK  ' : 'FAIL';
  console.log(`[${mark}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`);
  if (!condition) failures.push(label);
}

function stopServer(): void {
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

async function waitForServer(timeoutMs = 30_000): Promise<boolean> {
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

async function waitFor(predicate: () => boolean, timeoutMs = 6000, intervalMs = 80): Promise<boolean> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return true;
    await sleep(intervalMs);
  }
  return false;
}

/** Graszone und ein Wasserpunkt derselben Welt (Server/Client rechnen gleich). */
const world = generateOpenWorld(SEED);
const zone = world.tallGrass.zones[0]!;
const water = (() => {
  for (let z = -200; z <= 200; z += 8) {
    for (let x = -200; x <= 200; x += 8) {
      if (sampleOpenHeight(SEED, x, z) < -2) return { x, z };
    }
  }
  return null;
})();

const me = () => room?.state?.players?.get?.(room.sessionId);

try {
  console.log('Tarnung am echten Server');
  console.log('');

  server = spawn('pnpm', ['start'], {
    cwd: `${ROOT}server`,
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: true,
  });
  server.stdout?.on('data', () => {});
  server.stderr?.on('data', () => {});

  const up = await waitForServer();
  check('eigener Server auf Port 2598 laeuft', up, ENDPOINT);
  if (!up) throw new Error('Server startet nicht');

  client = new Client(ENDPOINT);
  room = await client.create(ROOM, {
    name: 'Tarnprobe',
    bots: 0,
    seed: SEED,
    endless: true,
  });

  const ready = await waitFor(
    () => Boolean(me()) && room.state.mapSeed === SEED,
    8000
  );
  check('Spieler und Welt stehen im Schema', ready, `${me()?.name ?? '-'} / ${room.state.mapSeed}`);
  if (!ready) throw new Error('Beitritt fehlgeschlagen');

  const sendState = (x: number, z: number, y: number): void => {
    room.send('state', { x, y, z, ry: 0 });
  };

  // --- Im hohen Gras ------------------------------------------------------
  sendState(zone.x, zone.z, 10);
  const inGrass = await waitFor(() => me()?.inTallGrass === true, 3000);
  check('Figur steht in einer Graszone', inGrass);
  check(
    'Figur ist im hohen Gras getarnt',
    await waitFor(() => me()?.concealed === true, 2000)
  );

  // --- Schuss reisst die Tarnung auf --------------------------------------
  room.send('switch-weapon', { weaponId: 'pistol' });
  const armed = await waitFor(() => me()?.currentWeaponId === 'pistol', 3000);
  check('Pistole ist ausgeruestet', armed, me()?.currentWeaponId);

  const shooter = me();
  room.send('shoot', {
    x: shooter.x,
    y: shooter.y + PLAYER.eyeHeight,
    z: shooter.z,
    dx: 0,
    dy: 0.08,
    dz: -1,
    zoom: false,
  });

  const revealed = await waitFor(() => me()?.concealed === false, 2000);
  check('Schuss macht die Figur sichtbar', revealed);

  const hiddenAgain = await waitFor(
    () => me()?.concealed === true,
    TALL_GRASS.concealDelayMs + 2500
  );
  check('nach zwei Sekunden wieder getarnt', hiddenAgain);

  // --- Kein Gras im Wasser ------------------------------------------------
  if (water) {
    sendState(water.x, water.z, 2);
    const outside = await waitFor(() => me()?.inTallGrass === false, 3000);
    check('im Wasser steht kein hohes Gras', outside, `${water.x}/${water.z}`);
    check('im Wasser nie getarnt', me()?.concealed === false);
  } else {
    check('Wasserpunkt gefunden', false);
  }
} finally {
  if (client) {
    try {
      await client.leave();
    } catch {
      /* egal */
    }
    // Kurz warten, damit der Raum den Austritt noch verarbeitet, bevor der
    // Server-Prozess endet (sonst meldet colyseus.js einen Abbruch).
    await sleep(250);
  }
  stopServer();
  clearTimeout(watchdog);
}

console.log('');
if (failures.length > 0) {
  console.error(`${failures.length} Pruefung(en) fehlgeschlagen:`);
  for (const failure of failures) console.error(` - ${failure}`);
  process.exit(1);
}

console.log('Alle Tarn-Pruefungen am Server bestanden.');
