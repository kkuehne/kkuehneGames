#!/usr/bin/env node
'use strict';

/**
 * Rauchtest fuer Arena3D: zwei echte Socket.io-Clients, echte Treffer.
 * Aufruf bei laufendem Server:  node smoke-test.js [port]
 */

const { io } = require('socket.io-client');

const PORT = Number(process.argv[2] || process.env.PORT || 3000);
const URL = 'http://127.0.0.1:' + PORT;

const failures = [];
function check(label, condition, extra) {
  console.log('[' + (condition ? 'OK  ' : 'FAIL') + '] ' + label + (extra ? ' -> ' + extra : ''));
  if (!condition) failures.push(label);
}

function once(socket, event, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timeout auf "' + event + '"')), timeoutMs);
    socket.once(event, (data) => {
      clearTimeout(timer);
      resolve(data);
    });
  });
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function connect() {
  return new Promise((resolve, reject) => {
    const socket = io(URL, { transports: ['websocket'], forceNew: true });
    const timer = setTimeout(() => reject(new Error('Verbindung kam nicht zustande')), 5000);
    socket.once('welcome', (data) => {
      clearTimeout(timer);
      resolve({ socket, welcome: data });
    });
    socket.once('connect_error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

(async function main() {
  console.log('Rauchtest gegen ' + URL);
  console.log('');

  const a = await connect();
  const b = await connect();

  check('Client A bekommt eine Id', typeof a.welcome.youId === 'string' && a.welcome.youId.length > 0);
  check('Arena-Groesse wird uebermittelt', a.welcome.arenaHalf === 28, String(a.welcome.arenaHalf));
  check('Kisten kommen vom Server', Array.isArray(a.welcome.crates) && a.welcome.crates.length === 24, String(a.welcome.crates && a.welcome.crates.length));
  check('erster Kistensatz hat Farbe und Masse', a.welcome.crates.every((c) => c.w > 0 && c.h > 0 && typeof c.color === 'number'));
  check('Startposition zugewiesen', typeof a.welcome.spawn.x === 'number' && typeof a.welcome.spawn.z === 'number');
  check('zwei verschiedene Spieler-Ids', a.welcome.youId !== b.welcome.youId);

  // --- Positionen werden an alle verteilt ---
  console.log('');
  console.log('-- Positionsabgleich --');

  a.socket.emit('state', { x: 0, y: 0, z: 0, ry: 0 });
  b.socket.emit('state', { x: 0, y: 0, z: -6, ry: 0 });

  const snapshot = await once(a.socket, 'snapshot');
  check('Snapshot enthaelt beide Spieler', snapshot.players.length === 2, String(snapshot.players.length));

  const meInSnapshot = snapshot.players.find((p) => p.id === a.welcome.youId);
  check('eigene Position korrekt gespiegelt', !!meInSnapshot && Math.abs(meInSnapshot.x) < 0.01 && Math.abs(meInSnapshot.z) < 0.01,
    meInSnapshot ? meInSnapshot.x + ' / ' + meInSnapshot.z : 'fehlt');
  const other = snapshot.players.find((p) => p.id === b.welcome.youId);
  check('Position des anderen Spielers korrekt', !!other && Math.abs(other.z + 6) < 0.01,
    other ? String(other.z) : 'fehlt');

  // --- Treffer: 25 Schaden pro Kugel ---
  console.log('');
  console.log('-- Treffer zieht 25 Lebenspunkte --');

  await wait(250);
  a.socket.emit('state', { x: 0, y: 0, z: 0, ry: 0 });
  b.socket.emit('state', { x: 0, y: 0, z: -6, ry: 0 });
  await wait(120);

  check('Spieler startet mit vollen HP', other.hp === 100 && other.alive === true,
    other ? other.hp + ' HP / alive=' + other.alive : 'fehlt');

  const damagePromise = once(a.socket, 'damage', 3000);
  const hitImpact = once(a.socket, 'impact', 3000);
  a.socket.emit('shoot', { x: 0, y: 1.15, z: 0, dx: 0, dy: 0, dz: -1 });

  const impact = await hitImpact.catch((error) => ({ error: error.message }));
  check('Einschlag wird als Spielertreffer gemeldet', !impact.error && impact.type === 'treffer', JSON.stringify(impact));

  const damage = await damagePromise.catch((error) => ({ error: error.message }));
  check('Treffer meldet 75 HP', !damage.error && damage.hp === 75, JSON.stringify(damage));
  check('Schaden nennt den Schuetzen', !damage.error && damage.by === a.welcome.youId && damage.byName === 'Spieler 1', damage.byName);

  const scoreSnapshot = await once(a.socket, 'snapshot');
  const shooterRow = scoreSnapshot.players.find((p) => p.id === a.welcome.youId);
  check('Punktestand beim Schuetzen erhoeht', !!shooterRow && shooterRow.score === 1,
    shooterRow ? String(shooterRow.score) : 'fehlt');

  // --- Eliminierung nach vier Treffern ---
  console.log('');
  console.log('-- Vier Treffer eliminieren --');

  const eliminatedPromise = once(b.socket, 'eliminated', 4000);

  let lastHp = 75;
  for (let shot = 0; shot < 3; shot++) {
    await wait(260);
    a.socket.emit('state', { x: 0, y: 0, z: 0, ry: 0 });
    // Opfer bleibt an Ort und Stelle, solange es lebt
    if (shot < 2) b.socket.emit('state', { x: 0, y: 0, z: -6, ry: 0 });
    await wait(90);
    const nextDamage = once(a.socket, 'damage', 3000);
    a.socket.emit('shoot', { x: 0, y: 1.15, z: 0, dx: 0, dy: 0, dz: -1 });
    const result = await nextDamage.catch((error) => ({ error: error.message }));
    if (!result.error) lastHp = result.hp;
  }

  check('nach vier Treffern sind 0 HP erreicht', lastHp === 0, String(lastHp));

  const eliminated = await eliminatedPromise.catch((error) => ({ error: error.message }));
  check('Eliminierung wird gemeldet', !eliminated.error && eliminated.id === b.welcome.youId, JSON.stringify(eliminated));
  check('Eliminierung nennt 3 Sekunden Respawn', !eliminated.error && eliminated.respawnIn === 3, String(eliminated.respawnIn));

  // --- Toter Spieler ist nicht treffbar und schiesst nicht ---
  console.log('');
  console.log('-- Eliminierte sind wehrlos --');

  const deadSnapshot = await once(a.socket, 'snapshot', 2000);
  const deadRow = deadSnapshot.players.find((p) => p.id === b.welcome.youId);
  check('Eliminierter ist als tot markiert', !!deadRow && deadRow.alive === false && deadRow.hp === 0,
    deadRow ? deadRow.hp + ' HP / alive=' + deadRow.alive : 'fehlt');

  b.socket.emit('state', { x: 20, y: 0, z: -20, ry: 0 });
  await wait(200);
  const stillSnapshot = await once(a.socket, 'snapshot', 2000);
  const stillRow = stillSnapshot.players.find((p) => p.id === b.welcome.youId);
  check('Eliminierter kann sich nicht bewegen', !!stillRow && Math.abs(stillRow.x) < 0.01,
    stillRow ? stillRow.x + ' / ' + stillRow.z : 'fehlt');

  b.socket.emit('shoot', { x: 0, y: 1.15, z: -6, dx: 0, dy: 0, dz: -1 });
  const deadShotSnapshot = await once(a.socket, 'snapshot', 2000);
  check('Eliminierter kann nicht schiessen', deadShotSnapshot.projectiles.length === 0,
    String(deadShotSnapshot.projectiles.length));

  // --- Respawn nach drei Sekunden ---
  console.log('');
  console.log('-- Respawn mit vollen HP --');

  const respawnPromise = once(b.socket, 'respawned', 6000);
  const respawned = await respawnPromise.catch((error) => ({ error: error.message }));
  check('Respawn wird gemeldet', !respawned.error && respawned.id === b.welcome.youId, JSON.stringify(respawned));
  check('Respawn gibt volle 100 HP', !respawned.error && respawned.hp === 100, String(respawned.hp));
  check('Respawn teleportiert an einen Startpunkt', !respawned.error && typeof respawned.x === 'number' && typeof respawned.z === 'number',
    respawned.error ? '' : respawned.x + ' / ' + respawned.z);

  const aliveSnapshot = await once(a.socket, 'snapshot', 2000);
  const aliveRow = aliveSnapshot.players.find((p) => p.id === b.welcome.youId);
  check('Spieler ist wieder lebendig', !!aliveRow && aliveRow.alive === true && aliveRow.hp === 100,
    aliveRow ? aliveRow.hp + ' HP / alive=' + aliveRow.alive : 'fehlt');

  // --- Kiste als Deckung ---
  console.log('');
  console.log('-- Schuss trifft Kiste --');

  a.socket.emit('state', { x: 0, y: 0, z: 0, ry: 0 });
  b.socket.emit('state', { x: 22, y: 0, z: 22, ry: 0 });
  await wait(300);

  const crateImpactPromise = once(a.socket, 'impact', 3000);
  a.socket.emit('shoot', { x: 0, y: 1.15, z: 0, dx: -0.7071, dy: 0, dz: -0.7071 });
  const crateImpact = await crateImpactPromise.catch((error) => ({ error: error.message }));
  check('Kiste faengt das Projektil ab', !crateImpact.error && crateImpact.type === 'kiste', JSON.stringify(crateImpact));

  // --- Arena-Grenze ---
  console.log('');
  console.log('-- Schuss nach oben verlaesst die Arena --');

  await wait(250);
  const upImpactPromise = once(a.socket, 'impact', 3000);
  a.socket.emit('shoot', { x: 0, y: 1.15, z: 0, dx: 0, dy: 1, dz: 0 });
  const upImpact = await upImpactPromise.catch((error) => ({ error: error.message }));
  check('Projektil verschwindet an der Hoehengrenze', !upImpact.error && upImpact.type === 'wand', JSON.stringify(upImpact));

  // --- Schussrate begrenzt ---
  console.log('');
  console.log('-- Feuerrate begrenzt --');

  await wait(250);
  a.socket.emit('shoot', { x: 0, y: 1.15, z: 0, dx: 1, dy: 0, dz: 0 });
  a.socket.emit('shoot', { x: 0, y: 1.15, z: 0, dx: 1, dy: 0, dz: 0 });
  a.socket.emit('shoot', { x: 0, y: 1.15, z: 0, dx: 1, dy: 0, dz: 0 });
  const fastSnapshot = await once(a.socket, 'snapshot');
  const ownProjectiles = fastSnapshot.projectiles.filter((p) => p.id > 0);
  check('drei Klicks in Folge erzeugen nur ein Projektil', ownProjectiles.length <= 1, String(ownProjectiles.length));

  // --- Verlassen ---
  console.log('');
  console.log('-- Spieler verlaesst die Arena --');

  const leftPromise = once(a.socket, 'player-left', 3000);
  b.socket.disconnect();
  const left = await leftPromise.catch((error) => ({ error: error.message }));
  check('Abmeldung wird verteilt', !left.error && left.id === b.welcome.youId, JSON.stringify(left));

  a.socket.disconnect();

  console.log('');
  if (failures.length) {
    console.log('FEHLGESCHLAGEN (' + failures.length + '):');
    for (const failure of failures) console.log('  - ' + failure);
    process.exitCode = 1;
  } else {
    console.log('Alle Pruefungen bestanden. Arena laeuft.');
  }
})().catch((error) => {
  console.error('Testabbruch:', error && error.message ? error.message : error);
  process.exitCode = 1;
});
