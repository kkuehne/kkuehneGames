#!/usr/bin/env node
/**
 * Rauchtest fuer Spitzhacke und Munitions-Drop am echten Server.
 *
 * Startet einen eigenen Server auf Port 2602 und prueft:
 * - Spitzhacke ist Slot 1, unendlich und macht 35 Spielerschaden
 * - eine Elimination legt ein kleines AmmoLoot-Paket am Sterbeort ab
 * - das Schema traegt reserveAmmo
 *
 * Aufruf: node scripts/ammo-live-smoke.mjs
 */

import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { Client } from 'colyseus.js';

const PORT = Number(process.env.AMMO_PORT ?? 2602);
const ENDPOINT = `ws://127.0.0.1:${PORT}`;
const ROOM = 'arena';
const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

const failures = [];
const clients = [];
let server = null;

function check(label, condition, extra) {
  console.log(`[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`);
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

async function waitForServer() {
  for (let index = 0; index < 80; index += 1) {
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

function shoot(origin, target) {
  return {
    x: origin.x,
    y: origin.y + 1.15,
    z: origin.z,
    dx: target.x - origin.x,
    dy: 0,
    dz: target.z - origin.z,
  };
}

try {
  console.log('Spitzhacke und Munitions-Drop am echten Server');
  console.log('');

  server = spawn('pnpm', ['start'], {
    cwd: `${ROOT}server`,
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: true,
  });
  server.stdout.on('data', () => {});
  server.stderr.on('data', () => {});

  const up = await waitForServer();
  check('eigener Server auf Port 2602 laeuft', up, ENDPOINT);
  if (!up) throw new Error('Server startet nicht');

  const attackerClient = new Client(ENDPOINT);
  const victimClient = new Client(ENDPOINT);
  clients.push(attackerClient, victimClient);

  const room = await attackerClient.create(ROOM, {
    name: 'Hacken-Pruefer',
    bots: 0,
    gameMode: 'ffa',
    unlockAll: true,
    seed: 777001,
  });
  const victimRoom = await victimClient.joinById(room.roomId, {
    name: 'Ziel-Pruefer',
    gameMode: 'ffa',
    seed: 777001,
  });

  await waitFor(() => room.state?.players?.size === 2 && victimRoom.state?.players?.size === 2);
  const attacker = room.state.players.get(room.sessionId);
  const victim = room.state.players.get(victimRoom.sessionId);
  if (!attacker || !victim) throw new Error('Spieler fehlen');

  check('Spitzhacke ist Standardwaffe (Slot 1)', attacker.currentWeaponId === 'pickaxe',
    attacker.currentWeaponId);
  check('Spitzhacke traegt unendliche Munition', attacker.ammo === 1 && attacker.reserveAmmo === 0,
    `${attacker.ammo}/${attacker.reserveAmmo}`);
  check('Schema traegt reserveAmmo', typeof attacker.reserveAmmo === 'number');

  // --- Trockenklick und Auto-Wechsel -------------------------------------
  let dryWeapon = null;
  room.onMessage('dry-fire', (message) => { dryWeapon = message.weaponId; });

  room.send('switch-weapon', { weaponId: 'pistol' });
  await waitFor(() => attacker.currentWeaponId === 'pistol', 2000);

  // 21 Magazin + 60 Reserve (Munitions-Rucksack) leer feuern.
  for (let shot = 0; shot < 160 && dryWeapon === null; shot += 1) {
    room.send('shoot', {
      x: attacker.x,
      y: attacker.y + 1.15,
      z: attacker.z,
      dx: 0,
      dy: 1,
      dz: 0,
    });
    await sleep(255);
  }

  check('leere Pistole meldet Dry-Fire', dryWeapon === 'pistol', dryWeapon ?? 'kein Event');
  await waitFor(() => attacker.currentWeaponId !== 'pistol', 2000);
  check('nach 450 ms automatisch gewechselt', attacker.currentWeaponId === 'shotgun',
    attacker.currentWeaponId);
  check('neue Waffe hat wieder Munition', attacker.ammo > 0 && attacker.reserveAmmo > 0,
    `${attacker.ammo}/${attacker.reserveAmmo}`);

  room.send('switch-weapon', { weaponId: 'pickaxe' });
  await waitFor(() => attacker.currentWeaponId === 'pickaxe', 2000);

  // Beide nah nebeneinander auf freies Gelaende stellen.
  const x = Math.round(attacker.x);
  const y = attacker.y;
  const z = Math.round(attacker.z);
  room.send('state', { x, y, z, ry: 0 });
  victimRoom.send('state', { x: x + 2, y, z, ry: 0 });
  await sleep(500);

  const hpBefore = victim.hp;
  room.send('shoot', shoot({ x, y, z }, { x: x + 2, z }));
  await waitFor(() => victim.hp < hpBefore, 3000);
  check('Spitzhacke trifft den Spieler', victim.hp === hpBefore - 35,
    `${hpBefore} -> ${victim.hp}`);
  check('Spitzhacke zieht keine Munition', attacker.ammo === 1 && attacker.reserveAmmo === 0);

  // Schrotflinte: ein Treffer auf 1,5 m soll den Rest erledigen.
  room.send('switch-weapon', { weaponId: 'shotgun' });
  await waitFor(() => attacker.currentWeaponId === 'shotgun', 2000);
  await sleep(300);

  const lootBefore = new Set(room.state.loot.keys());
  const deathX = victim.x;
  const deathZ = victim.z;

  for (let shotIndex = 0; shotIndex < 3 && victim.alive; shotIndex += 1) {
    room.send('shoot', shoot({ x, y, z }, { x: deathX, z: deathZ }));
    await waitFor(() => !victim.alive, 900, 30);
  }

  await waitFor(() => !victim.alive, 3000);
  check('Ziel wurde eliminiert', victim.alive === false);

  const newLoot = [...room.state.loot.values()].filter((item) => !lootBefore.has(item.id));
  const ammoDrop = newLoot.find(
    (item) =>
      item.kind === 'ammo' &&
      Math.hypot(item.x - deathX, item.z - deathZ) < 2.5
  );

  check('Kill legt ein neues Ammo-Paket ab', ammoDrop !== undefined,
    newLoot.map((item) => `${item.kind}@${item.x.toFixed(1)}`).join(', ') || 'keine');
  check('Ammo-Paket hat die kleine Kill-Menge', ammoDrop?.amount === 5, ammoDrop?.amount);
} finally {
  for (const client of clients) {
    try {
      client.room?.leave?.(true);
    } catch {
      /* schon weg */
    }
  }
  stopServer();
  clearTimeout(watchdog);
}

console.log('');
if (failures.length > 0) {
  console.log(`FEHLGESCHLAGEN (${failures.length}):`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
} else {
  console.log('Alle Spitzhacken-/Drop-Pruefungen bestanden.');
}
