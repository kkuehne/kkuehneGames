#!/usr/bin/env node
/**
 * Rauchtest fuer die vier Rucksaecke am echten Server.
 *
 * Startet einen eigenen Server auf Port 2598 (die Instanz auf 2567 bleibt
 * unberuehrt) und prueft:
 * - Schema: Rucksack, Abklingzeit und die neuen Felder kommen an
 * - Munitions-Rucksack: [F] wirft genau ein Paket, Cooldown blockt das zweite
 * - Aufsammeln: das Paket verschwindet, sobald man darueber laeuft
 * - Fallschaden: 12 m Sturz kostet 66 HP
 * - Paragleiter: derselbe Sturz mit offenem Schirm kostet nichts
 * - Sani: [F] heilt ohne Teamkameraden selbst (+20) mit 14 s Cooldown
 * - Bau-Rucksack: das Paket verleiht den Bau-Buff
 *
 * Aufruf: node scripts/backpack-smoke.mjs   (startet und beendet den Server)
 */

import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { Client } from 'colyseus.js';

const PORT = Number(process.env.BACKPACK_PORT ?? 2598);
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
  console.error('Abbruch: Gesamtlaufzeit ueberschritten (150 s)');
  stopServer();
  process.exit(1);
}, 150_000);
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

/** Eigenen Raum mit festem Seed und ohne Bots oeffnen. */
async function openRoom(name, backpackId, seed) {
  const client = new Client(ENDPOINT);
  const room = await client.create(ROOM, {
    name,
    bots: 0,
    seed,
    gameMode: 'ffa',
    backpackId,
  });
  clients.push(client);
  // Ohne Handler meckert Colyseus ueber unbekannte Ereignisse - hier bewusst leer
  for (const event of [
    'ability-used',
    'ability-denied',
    'team-pack-picked',
    'player-heal',
    'player-hit',
    'fall-damage',
    'fall-landed',
    'weapon-fired',
    'projectile-impact',
  ]) {
    room.onMessage(event, () => {});
  }
  await waitFor(() => room.state?.players?.get(room.sessionId) != null && room.state.mapSeed > 0, 15_000);
  return room;
}

/** Position melden (der Server folgt der Clientposition). */
function place(room, x, y, z, extra = {}) {
  room.send('state', { x, y, z, ry: 0, ...extra });
}

/** Sturz aus `height` Metern: hoch setzen, dann zweimal auf den Boden. */
async function simulateFall(room, x, y0, z, height, extra = {}) {
  place(room, x, y0 + height, z, extra);
  await sleep(140);
  place(room, x, y0, z, extra);
  await sleep(140);
  place(room, x, y0, z, extra);
  await sleep(220);
}

try {
  console.log('Rucksaecke am echten Server');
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
  check('eigener Server auf Port 2598 laeuft', up, ENDPOINT);
  if (!up) throw new Error('Server startet nicht');

  // --- 1. Munitions-Rucksack ---------------------------------------------
  const ammoRoom = await openRoom('Ammo Pruefer', 'ammo_pack', 515151);
  const ammoState = ammoRoom.state;
  const ammoPlayerId = ammoRoom.sessionId;
  let me = ammoState.players.get(ammoPlayerId);

  check('Rucksack kommt im Schema an', me.backpackId === 'ammo_pack', me.backpackId);
  check('Abklingzeit 22 s im Schema', me.abilityCooldownMs === 22_000, me.abilityCooldownMs);
  check('startet bereit', me.abilityCooldownEndsAt === 0, me.abilityCooldownEndsAt);

  const x = me.x;
  const y0 = me.y;
  const z = me.z;

  // Ein Schuss, damit das Munitionspaket etwas aufzufuellen hat
  check('Munitions-Rucksack: 21 Schuss im Magazin', me.ammo === 21, me.ammo);
  ammoRoom.send('shoot', {
    x,
    y: y0 + 1.15,
    z,
    dx: 0,
    dy: 0.05,
    dz: -1,
  });
  await waitFor(() => me.ammo < 21, 2000);
  const ammoAfterShot = me.ammo;
  check('Schuss verbraucht Munition', ammoAfterShot < 21, ammoAfterShot);

  ammoRoom.send('ability', {});
  await waitFor(() => ammoState.teamPacks.size >= 1, 4000);

  const pack = [...ammoState.teamPacks.values()][0];
  check('Munitionspaket liegt in der Welt', Boolean(pack) && pack.kind === 'ammo', pack?.kind);
  check(
    'nur ein Paket je Spieler',
    [...ammoState.teamPacks.values()].filter((entry) => entry.ownerId === ammoPlayerId).length === 1
  );

  const cooldownBefore = me.abilityCooldownEndsAt;
  check('Cooldown laeuft nach dem Einsatz', cooldownBefore > Date.now(), `${cooldownBefore - Date.now()} ms`);

  ammoRoom.send('ability', {});
  await sleep(300);
  check(
    'zweiter Einsatz waehrend des Cooldowns legt kein Paket',
    ammoState.teamPacks.size === 1 && me.abilityCooldownEndsAt === cooldownBefore
  );

  // Ueber das Paket laufen -> aufheben
  await sleep(800); // Arm-Sperre abwarten
  place(ammoRoom, pack.x, pack.y, pack.z);
  await waitFor(() => ammoState.teamPacks.size === 0, 3000);
  check('Paket wird beim Drueberlaufen aufgenommen', ammoState.teamPacks.size === 0);
  check('Munitionspaket fuellt +50 % auf', me.ammo > ammoAfterShot, `${ammoAfterShot} -> ${me.ammo}`);

  // --- Fallschaden --------------------------------------------------------
  check('vor dem Sturz volle HP', me.hp === 100, me.hp);
  await simulateFall(ammoRoom, x, y0, z, 12);
  check('12 m Sturz: 66 Schaden', me.hp === 34, me.hp);
  check('Spieler lebt noch', me.alive === true, me.alive);

  // --- 2. Paragleiter -----------------------------------------------------
  const gliderRoom = await openRoom('Gleiter Pruefer', 'glider_pack', 525252);
  const gliderState = gliderRoom.state;
  const gliderId = gliderRoom.sessionId;
  let glider = gliderState.players.get(gliderId);

  check('Paragleiter im Schema', glider.backpackId === 'glider_pack', glider.backpackId);

  const gx = glider.x;
  const gy = glider.y;
  const gz = glider.z;

  await simulateFall(gliderRoom, gx, gy, gz, 20, { gliding: true });
  check('Gleitschirm verhindert 20 m Fallschaden', glider.hp === 100, glider.hp);

  // --- 3. Sani-Rucksack ---------------------------------------------------
  const medicRoom = await openRoom('Sani Pruefer', 'medic_pack', 535353);
  const medicState = medicRoom.state;
  const medicId = medicRoom.sessionId;
  let medic = medicState.players.get(medicId);

  check('Sani im Schema', medic.backpackId === 'medic_pack', medic.backpackId);

  const mx = medic.x;
  const my = medic.y;
  const mz = medic.z;

  await simulateFall(medicRoom, mx, my, mz, 12);
  check('Sani nimmt denselben Sturzschaden', medic.hp === 34, medic.hp);

  medicRoom.send('ability', {});
  await waitFor(() => medic.hp === 54, 3000);
  check('ohne Teamkameraden: +20 HP Selbstheilung', medic.hp === 54, medic.hp);
  const medicCooldown = medic.abilityCooldownEndsAt - Date.now();
  check(
    'Selbstimpuls hat den kurzen 14-s-Cooldown',
    medicCooldown > 12_500 && medicCooldown <= 14_500,
    `${Math.round(medicCooldown / 100) / 10} s`
  );

  // --- 4. Bau-Rucksack ----------------------------------------------------
  const builderRoom = await openRoom('Bau Pruefer', 'builder_pack', 545454);
  const builderState = builderRoom.state;
  const builderId = builderRoom.sessionId;
  const builder = builderState.players.get(builderId);

  check('Bau-Rucksack im Schema', builder.backpackId === 'builder_pack', builder.backpackId);

  builderRoom.send('ability', {});
  await waitFor(() => builderState.teamPacks.size >= 1, 4000);

  const buildPack = [...builderState.teamPacks.values()][0];
  check('Baupaket liegt in der Welt', buildPack?.kind === 'build', buildPack?.kind);

  if (buildPack) {
    await sleep(800);
    place(builderRoom, buildPack.x, buildPack.y, buildPack.z);
    await waitFor(() => builder.buildBuffEndsAt > Date.now(), 3000);
    check(
      'Baupaket verleiht 15 s Bau-Buff',
      builder.buildBuffEndsAt > Date.now(),
      `${Math.round((builder.buildBuffEndsAt - Date.now()) / 1000)} s`
    );
  }

  // --- 5. Paragleiter-Team-Bonus -----------------------------------------
  const teamClient = new Client(ENDPOINT);
  const teamRoom = await teamClient.create(ROOM, {
    name: 'Gleiter Team',
    bots: 0,
    seed: 555555,
    gameMode: 'team',
    team: 'blue',
    backpackId: 'glider_pack',
  });
  clients.push(teamClient);
  for (const event of [
    'ability-used',
    'ability-denied',
    'player-heal',
    'player-hit',
    'fall-damage',
    'fall-landed',
    'medic-heal',
    'weapon-fired',
    'projectile-impact',
  ]) {
    teamRoom.onMessage(event, () => {});
  }
  await waitFor(() => teamRoom.state?.mapSeed > 0 && teamRoom.state.players.size === 1, 15_000);

  const fallClient = new Client(ENDPOINT);
  const fallRoom = await fallClient.joinById(teamRoom.roomId, {
    name: 'Sturz Pruefer',
    gameMode: 'team',
    team: 'blue',
    backpackId: 'ammo_pack',
  });
  clients.push(fallClient);
  for (const event of [
    'player-heal',
    'player-hit',
    'fall-damage',
    'fall-landed',
    'medic-heal',
    'ability-used',
    'ability-denied',
  ]) {
    fallRoom.onMessage(event, () => {});
  }
  await waitFor(() => teamRoom.state.players.size === 2, 5000);

  const fallState = teamRoom.state;
  const faller = fallState.players.get(fallRoom.sessionId);
  check(
    'beide im Team Blau',
    fallState.players.get(teamRoom.sessionId)?.team === 'blue' && faller?.team === 'blue',
    `${fallState.players.get(teamRoom.sessionId)?.team}/${faller?.team}`
  );

  const fx = faller.x;
  const fy = faller.y;
  const fz = faller.z;
  await simulateFall(fallRoom, fx, fy, fz, 12);
  check('Team-Gleiter: 12 m Sturz kosten nur 6 HP', faller.hp === 94, faller.hp);

  // --- 6. Sani heilt einen Teamkameraden ---------------------------------
  await simulateFall(fallRoom, fx, fy, fz, 20);
  check('Team-Gleiter halbiert auch den tiefen Sturz (54)', faller.hp === 40, faller.hp);

  const medicClient = new Client(ENDPOINT);
  const medicRoom2 = await medicClient.joinById(teamRoom.roomId, {
    name: 'Sani Team',
    gameMode: 'team',
    team: 'blue',
    backpackId: 'medic_pack',
  });
  clients.push(medicClient);
  for (const event of ['player-heal', 'medic-heal', 'ability-used', 'ability-denied']) {
    medicRoom2.onMessage(event, () => {});
  }
  await waitFor(() => teamRoom.state.players.size === 3, 5000);

  // Der Sani steht 1 m neben dem Verletzten
  place(medicRoom2, fx + 1, fy, fz);
  await sleep(300);

  medicRoom2.send('ability', {});
  await waitFor(() => faller.hp > 40, 3000);
  check('Sani heilt Teamkameraden um +35', faller.hp === 75, faller.hp);

  const medicPlayer = teamRoom.state.players.get(medicRoom2.sessionId);
  const teamCooldown = medicPlayer.abilityCooldownEndsAt - Date.now();
  check(
    'Team-Heilung hat den langen 25-s-Cooldown',
    teamCooldown > 23_000 && teamCooldown <= 25_500,
    `${Math.round(teamCooldown / 100) / 10} s`
  );
} catch (error) {
  console.error('Fehler im Rucksack-Test:', error?.message ?? error);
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
