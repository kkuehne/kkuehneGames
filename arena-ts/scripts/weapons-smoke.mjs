#!/usr/bin/env node
/**
 * Laufzeitpruefung fuer das neue Waffen-System gegen den echten Server.
 *
 * Deckt ab, was reine Rechentests nicht sehen:
 * - Waffenwechsel auf Sniper, Minigun und Rakete kommt im Schema an
 * - Sniper erzeugt ein Tracer-Projektil mit Geschossabfall
 * - Minigun schiesst erst nach dem Anlauf (keine Munition vorher)
 * - Rakete explodiert und der Server meldet die Druckwelle
 *
 * Aufruf bei laufendem Server: pnpm test:weapons
 */

import { Client } from 'colyseus.js';

const PORT = Number(process.env.PORT ?? 2567);
const ENDPOINT = `ws://127.0.0.1:${PORT}`;
const ROOM = 'arena';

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

async function waitFor(description, predicate, timeoutMs = 4000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const value = await predicate();
    if (value) return value;
    await sleep(30);
  }
  throw new Error(`Timeout: ${description}`);
}

function shot(me, direction = { x: 0, y: 0, z: -1 }) {
  return {
    x: me.x,
    y: me.y + 1.15,
    z: me.z,
    dx: direction.x,
    dy: direction.y,
    dz: direction.z,
  };
}

async function main() {
  const client = new Client(ENDPOINT);
  // unlockAll: der Test wechselt durch alle Waffen; im Spiel kommen Sniper,
  // Minigun und Rakete aus Truhen.
  const room = await client.create(ROOM, { name: 'Waffen-Pruefer', bots: 0, unlockAll: true });

  await waitFor('Zustand mit einem Spieler', () => room.state?.players?.size === 1);
  const me = room.state.players.get(room.sessionId);

  // Die offene Welt hat Gelaende und Festungsmauern: fuer die Waffenpruefung
  // steht der Schuetze im freien Himmel, damit die Projektile wirklich fliegen
  // (Projektile entstehen an der Spielerposition, nicht am Schuss-Ursprung).
  const spawn = { x: me.x, y: me.y, z: me.z };
  room.send('state', { x: spawn.x, y: 80, z: spawn.z, ry: 0 });
  await waitFor('Schuetze im Himmel', () => me.y > 70);

  // --- Sniper -----------------------------------------------------------
  room.send('switch-weapon', { weaponId: 'sniper' });
  await waitFor('Sniper aktiv', () => me.currentWeaponId === 'sniper');
  check('Sniper ist ausgeruestet', me.currentWeaponId === 'sniper', me.currentWeaponId);
  check('Sniper hat fuenf Schuss', me.ammo === 5, String(me.ammo));

  room.send('shoot', shot(me));
  const tracer = await waitFor('Tracer-Projektil', () => {
    const list = [...room.state.projectiles.values()];
    return list.find((projectile) => projectile.kind === 'tracer') ?? null;
  });

  check('Sniper schiesst ein Tracer-Projektil', tracer.kind === 'tracer', tracer.kind);
  check('Sniper-Projektil hat Geschossabfall', tracer.gravityScale > 0, String(tracer.gravityScale));
  check('Sniper-Projektil ist sehr schnell', Math.hypot(tracer.vx, tracer.vy, tracer.vz) > 100,
    Math.hypot(tracer.vx, tracer.vy, tracer.vz).toFixed(0));

  // Scope-Flag: mit zoom:true muss die Kugel fast exakt geradeaus fliegen
  const lateral = [];

  for (let index = 0; index < 3; index += 1) {
    // Feuerrate der Sniper: 1450 ms Abstand zwischen den Schuessen
    await sleep(1600);
    await waitFor('Projektile geraeumt', () => room.state.projectiles.size === 0, 3000).catch(() => null);

    room.send('shoot', { ...shot(me), zoom: true });
    const scoped = await waitFor('Scoped-Projektil', () => {
      const list = [...room.state.projectiles.values()];
      return list.find((projectile) => projectile.kind === 'tracer') ?? null;
    });

    lateral.push(Math.abs(scoped.vx));
  }

  check('Scope-Schuss fliegt geradeaus (zoom erreicht den Server)',
    lateral.every((value) => value < 1),
    lateral.map((value) => value.toFixed(3)).join(' / '));

  // --- Minigun ----------------------------------------------------------
  room.send('switch-weapon', { weaponId: 'minigun' });
  await waitFor('Minigun aktiv', () => me.currentWeaponId === 'minigun');
  check('Minigun ist ausgeruestet', me.currentWeaponId === 'minigun', me.currentWeaponId);
  check('Minigun hat 200 Schuss', me.ammo === 200, String(me.ammo));

  const ammoBeforeSpin = me.ammo;

  // 300 ms Dauerfeuer-Anfragen: der Anlauf darf noch keine Munition kosten
  for (let index = 0; index < 6; index += 1) {
    room.send('shoot', shot(me));
    await sleep(50);
  }
  check('waehrend des Anlaufs keine Munition verbraucht', me.ammo === ammoBeforeSpin,
    `${ammoBeforeSpin} -> ${me.ammo}`);

  // weitere 600 ms: jetzt muss sie schiessen
  for (let index = 0; index < 12; index += 1) {
    room.send('shoot', shot(me));
    await sleep(50);
  }
  check('nach dem Anlauf schiesst die Minigun', me.ammo < ammoBeforeSpin,
    `${ammoBeforeSpin} -> ${me.ammo}`);

  // Rechtsklick-Vorwaermen: ohne Schuss den Anlauf aufbauen
  await sleep(400);
  const ammoBeforeWarm = me.ammo;
  room.send('spin', { held: true });
  await sleep(520);
  check('Vorwaermen allein kostet keine Munition', me.ammo === ammoBeforeWarm,
    `${ammoBeforeWarm} -> ${me.ammo}`);

  room.send('shoot', shot(me));
  await sleep(200);
  check('vorgewaermt schiesst die Minigun sofort', me.ammo === ammoBeforeWarm - 1,
    `${ammoBeforeWarm} -> ${me.ammo}`);
  room.send('spin', { held: false });

  // --- Ueberhitzung -----------------------------------------------------
  for (let index = 0; index < 45 && !me.isOverheated; index += 1) {
    room.send('shoot', shot(me));
    await sleep(70);
  }

  check('Minigun ueberhitzt im Dauerfeuer', me.isOverheated === true,
    `heat=${Number(me.heat).toFixed(2)}`);
  check('Hitze steht im Player-Schema', me.heat > 0.9, String(me.heat));

  await sleep(2700);
  check('nach 2,5 s wieder einsatzbereit', me.isOverheated === false);
  check('Hitze ist nach der Sperre weg', me.heat === 0, String(me.heat));

  // --- Rakete -----------------------------------------------------------
  let explosion = null;
  room.onMessage('explosion', (message) => {
    explosion = message;
  });

  room.send('switch-weapon', { weaponId: 'rocket' });
  await waitFor('Rakete aktiv', () => me.currentWeaponId === 'rocket');
  check('Raketenwerfer ist ausgeruestet', me.currentWeaponId === 'rocket', me.currentWeaponId);
  check('Raketenwerfer hat drei Schuss', me.ammo === 3, String(me.ammo));

  // Zwei Waende: eine im Radius, eine ausserhalb
  room.send('state', { x: spawn.x, y: spawn.y, z: spawn.z, ry: 0 });
  await waitFor('zurueck am Boden', () => Math.abs(me.y - spawn.y) < 1);

  // Waende rechts vom Schuetzen (Richtung +X, freie Hofseite), duenne Seite
  // zum Schuss hin (rotationY 0)
  const gridX = Math.round(spawn.x / 4);
  const gridZ = Math.round(spawn.z / 4);

  // Nach innen zeigt der Bergfried - nach aussen (-X) ist bis zur Mauer frei.
  room.send('build', { type: 'wall', gridX: gridX - 2, gridY: 0, gridZ, rotationY: 0 });
  // Die zweite Wand liegt weit dahinter (im Bergfried) - sie soll nur stehen bleiben.
  room.send('build', { type: 'wall', gridX: gridX + 6, gridY: 0, gridZ, rotationY: 0 });

  const wallIds = await waitFor(
    'zwei Waende stehen',
    () => (room.state.buildings.size === 2 ? [...room.state.buildings.keys()] : null),
    3000
  );

  const nearWall = wallIds.find((id) => room.state.buildings.get(id).gridX === gridX - 2);
  const farWall = wallIds.find((id) => room.state.buildings.get(id).gridX === gridX + 6);

  const destroyedIds = [];
  room.onMessage('build-destroyed', (message) => destroyedIds.push(message.id));

  // Rakete geradeaus in die nahe Wand
  room.send('shoot', shot(me, { x: -1, y: 0, z: 0 }));

  const blast = await waitFor('Explosion', () => explosion, 3000).catch(() => null);
  check('Rakete meldet eine Explosion', blast !== null);
  check('Explosionsradius ist 5,5 m', blast !== null && Math.abs(blast.radius - 5.5) < 1e-6,
    blast ? String(blast.radius) : '-');
  check('Explosion traegt den Schuetzen', blast !== null && blast.byId === room.sessionId,
    blast ? String(blast.byId) : '-');

  await waitFor('nahe Wand verschwindet', () => !room.state.buildings.has(nearWall), 3000).catch(() => null);
  check('Rakete zerstoert das Bauteil im Radius', !room.state.buildings.has(nearWall),
    String(nearWall));
  check('Zerstoerung wird als build-destroyed gemeldet', destroyedIds.includes(nearWall),
    destroyedIds.join(','));
  check('Bauteil ausserhalb des Radius bleibt stehen', room.state.buildings.has(farWall),
    String(farWall));

  // --- Zurueck auf Pistole ---------------------------------------------
  room.send('switch-weapon', { weaponId: 'pistol' });
  await waitFor('Pistole aktiv', () => me.currentWeaponId === 'pistol');
  check('Wechsel zurueck funktioniert', me.currentWeaponId === 'pistol', me.currentWeaponId);

  room.leave(true);

  console.log('');
  if (failures.length > 0) {
    console.log(`FEHLGESCHLAGEN (${failures.length}):`);
    for (const failure of failures) console.log(`  - ${failure}`);
    clearTimeout(watchdog);
    process.exit(1);
  }

  console.log('Waffen-System laeuft: Anlauf, Tracer, Rakete und Explosion belegt.');
  clearTimeout(watchdog);
  process.exit(0);
}

main().catch((error) => {
  console.error('Testabbruch:', error?.message ?? error);
  clearTimeout(watchdog);
  process.exit(1);
});
