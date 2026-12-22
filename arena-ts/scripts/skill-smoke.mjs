#!/usr/bin/env node
/**
 * Rauchtest fuer die vier Charakter-Spezialangriffe (Taste Q) am echten Server.
 *
 * Startet einen eigenen Server auf Port 2605 (die Instanz auf 2567 bleibt
 * unberuehrt) und prueft je Charakter:
 * - Ranger: Warnphase mit Bodenpunkt (<= 35 m), danach drei Einschlaege (4 m)
 * - Cyber: Faecher mit drei Shuriken-Projektilen (30 Schaden) im Schema
 * - Heavy: Schockwelle mit 8 m Radius
 * - Scout: Ionen-Strahl mit Blickrichtung
 * - Abklingzeit steht im Schema und sperrt den zweiten Druck
 *
 * Aufruf: node scripts/skill-smoke.mjs   (startet und beendet den Server)
 */

import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { Client } from 'colyseus.js';

const PORT = Number(process.env.SKILL_PORT ?? 2605);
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

async function waitFor(predicate, timeoutMs = 6000, intervalMs = 50) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return true;
    await sleep(intervalMs);
  }
  return false;
}

/** Raum mit genau einem Menschen und ohne Bots. */
async function openRoom(skinId, seed, extra = {}) {
  const client = new Client(ENDPOINT);
  const room = await client.create(ROOM, {
    name: `Skill ${skinId}`,
    bots: 0,
    seed,
    gameMode: 'ffa',
    skinId,
    ...extra,
  });
  clients.push(client);

  // Ohne Handler meckert Colyseus ueber unbekannte Ereignisse
  for (const event of [
    'ability-used',
    'ability-denied',
    'character-skill-denied',
    'character_skill_fx',
    'player-hit',
    'player-eliminated',
    'weapon-fired',
    'projectile-impact',
    'explosion',
    'build-destroyed',
  ]) {
    room.onMessage(event, () => {});
  }

  await waitFor(() => room.state?.players?.get(room.sessionId) != null && room.state.mapSeed > 0, 15_000);
  return room;
}

/** Q druecken und die Ereignisse der naechsten Sekunden einsammeln. */
async function cast(room, aim, waitMs) {
  const events = [];
  const denials = [];
  room.onMessage('character_skill_fx', (message) => events.push(message));
  room.onMessage('character-skill-denied', (message) => denials.push(message));

  room.send('character-skill', aim ?? {});
  await waitFor(() => events.length > 0, 3000);
  await sleep(waitMs);
  return { events, denials };
}

try {
  console.log('Spezialangriffe am echten Server');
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
  check('eigener Server auf Port 2605 laeuft', up, ENDPOINT);
  if (!up) throw new Error('Server startet nicht');

  // --- 1. Ranger ---------------------------------------------------------
  console.log('');
  console.log('Ranger: Taktik-Luftschlag');
  {
    const room = await openRoom('ranger', 700001);
    const me = room.state.players.get(room.sessionId);
    check('Schema: Q-Abklingzeit 22 s', me.characterSkillCooldownMs === 22_000, me.characterSkillCooldownMs);

    const { events } = await cast(room, { x: me.x + 10, z: me.z - 12 }, 1500);
    const warn = events.find((event) => event.stage === 'warn');
    const impacts = events.filter((event) => event.stage === 'impact');

    check('Warnphase kommt an', Boolean(warn), warn?.stage);
    check('Warnphase nennt 0,8 s', warn?.warningMs === 800, warn?.warningMs);
    check('Typ ist tactical_air_strike', warn?.type === 'tactical_air_strike', warn?.type);
    const targetDistance = warn ? Math.hypot(warn.tx - me.x, warn.tz - me.z) : 999;
    check('Zielpunkt liegt in 35 m', targetDistance <= 35.5, targetDistance.toFixed(1));
    check('drei Einschlaege', impacts.length === 3, impacts.length);
    check(
      'Einschlaege sind gestaffelt und im 4-m-Radius',
      impacts.every((event) => event.radius === 4) &&
        impacts.map((event) => event.impactIndex).join(',') === '1,2,3',
      impacts.map((event) => event.impactIndex).join(',')
    );
    check(
      'Abklingzeit laeuft im Schema',
      room.state.players.get(room.sessionId).characterSkillCooldownUntil > Date.now(),
      Math.round((room.state.players.get(room.sessionId).characterSkillCooldownUntil - Date.now()) / 1000)
    );

    const denied = [];
    room.onMessage('character-skill-denied', (message) => denied.push(message));
    room.send('character-skill', {});
    await sleep(250);
    check('zweiter Druck wird gesperrt', denied[0]?.reason === 'cooldown', denied[0]?.reason);
    await room.leave();
  }

  // --- 2. Cyber ----------------------------------------------------------
  console.log('');
  console.log('Cyber: Neon-Shuriken-Faecher');
  {
    const room = await openRoom('cyber', 700002);
    const me = room.state.players.get(room.sessionId);
    check('Schema: Q-Abklingzeit 16 s', me.characterSkillCooldownMs === 16_000, me.characterSkillCooldownMs);

    const { events } = await cast(room, {}, 400);
    const castEvent = events[0];
    check('Wurf-Ereignis kommt an', castEvent?.stage === 'cast', castEvent?.stage);
    check('Faecher mit drei Richtungen', castEvent?.rays?.length === 3, castEvent?.rays?.length);

    const shuriken = [];
    room.state.projectiles.forEach((projectile) => {
      if (projectile.kind === 'shuriken') shuriken.push(projectile);
    });
    check('drei Shuriken fliegen', shuriken.length === 3, shuriken.length);
    check('je 30 Schaden', shuriken.every((projectile) => projectile.damage === 30), shuriken.map((p) => p.damage).join(','));
    check(
      'schnelle Flugbahn',
      shuriken.every((projectile) => Math.hypot(projectile.vx, projectile.vy, projectile.vz) >= 70),
      Math.round(Math.hypot(shuriken[0]?.vx ?? 0, shuriken[0]?.vy ?? 0, shuriken[0]?.vz ?? 0))
    );
    await room.leave();
  }

  // --- 3. Heavy ----------------------------------------------------------
  console.log('');
  console.log('Heavy: Seismischer Bodenschlag');
  {
    const room = await openRoom('heavy', 700003);
    const me = room.state.players.get(room.sessionId);
    const { events } = await cast(room, {}, 400);
    const impact = events.find((event) => event.stage === 'impact');

    check('Schockwelle kommt an', Boolean(impact), impact?.stage);
    check('8 m Radius', impact?.radius === 8, impact?.radius);
    check('Typ ist seismic_slam', impact?.type === 'seismic_slam', impact?.type);
    check(
      'Welle sitzt am Werfer',
      impact ? Math.hypot(impact.x - me.x, impact.z - me.z) < 1 : false
    );
    check(
      'Abklingzeit 22 s im Schema',
      room.state.players.get(room.sessionId).characterSkillCooldownMs === 22_000
    );
    await room.leave();
  }

  // --- 4. Scout ----------------------------------------------------------
  console.log('');
  console.log('Scout: EMP-Laserstrahl');
  {
    const room = await openRoom('scout', 700004);
    const me = room.state.players.get(room.sessionId);
    check('Schema: Q-Abklingzeit 20 s', me.characterSkillCooldownMs === 20_000, me.characterSkillCooldownMs);

    const { events } = await cast(room, { dx: 0, dy: 0, dz: -1 }, 400);
    const beam = events.find((event) => event.stage === 'beam');
    check('Strahl kommt an', Boolean(beam), beam?.stage);
    check('Typ ist emp_laser', beam?.type === 'emp_laser', beam?.type);
    const length = beam ? Math.hypot(beam.tx - me.x, beam.tz - me.z) : 0;
    check('Strahl reicht weit (bis 40 m)', length > 12 && length <= 40.5, length.toFixed(1));
    check('Trefferliste ist vorhanden', Array.isArray(beam?.hits), beam?.hits?.length);
    await room.leave();
  }

  // --- 5. Schaden und Freundschutz ---------------------------------------
  // Ein zweiter echter Client stellt sich 3 m neben den Heavy. Im FFA muss
  // die Welle treffen; im Teammodus (beide Blau) darf sie nichts tun.
  console.log('');
  console.log('Schaden und Freundschutz');

  async function twoPlayerSlam(gameMode, seed) {
    const caster = await openRoom('heavy', seed, { gameMode });
    const casterId = caster.sessionId;
    const me = caster.state.players.get(casterId);

    const victimClient = new Client(ENDPOINT);
    clients.push(victimClient);
    const victimRoom = await victimClient.joinById(caster.roomId, {
      name: 'Opfer',
      bots: 0,
      gameMode,
      team: gameMode === 'team' ? 'blue' : undefined,
      skinId: 'ranger',
    });
    await waitFor(() => victimRoom.state?.players?.get(victimRoom.sessionId) != null, 8000);
    const victimId = victimRoom.sessionId;

    // Beide auf denselben Fleck (Client-Position ist massgeblich)
    const spot = { x: me.x + 3, y: me.y, z: me.z };
    for (let round = 0; round < 2; round += 1) {
      caster.send('state', { x: me.x, y: me.y, z: me.z, ry: 0 });
      victimRoom.send('state', { x: spot.x, y: spot.y, z: spot.z, ry: 0 });
      await sleep(120);
    }

    const victim = victimRoom.state.players.get(victimId);
    for (const event of ['player-hit', 'character_skill_fx']) {
      victimRoom.onMessage(event, () => {});
    }
    caster.send('character-skill', {});
    await sleep(400);

    const result = { casterTeam: caster.state.players.get(casterId)?.team, victimTeam: victim.team, hp: victim.hp };
    await caster.leave();
    await victimRoom.leave();
    return result;
  }

  {
    const ffa = await twoPlayerSlam('ffa', 700005);
    check('FFA: Welle trifft den Nachbarn (55 Schaden)', ffa.hp === 45, ffa.hp);

    const team = await twoPlayerSlam('team', 700006);
    check(
      'Teammodus: beide in Blau',
      team.casterTeam === 'blue' && team.victimTeam === 'blue',
      `${team.casterTeam}/${team.victimTeam}`
    );
    check('Freundschutz: kein Schaden am Teamkameraden', team.hp === 100, team.hp);
  }
} catch (error) {
  console.error('');
  console.error('Fehler im Rauchtest:', error?.message ?? error);
  failures.push('Laufzeitfehler');
} finally {
  for (const client of clients) {
    try {
      client.close?.();
    } catch {
      /* egal */
    }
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

console.log('Alle Spezialangriff-Pruefungen bestanden.');
