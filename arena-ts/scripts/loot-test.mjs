#!/usr/bin/env node
/**
 * Server-Test fuer Loot, Schild und Waffen-Freischaltung.
 *
 * Prueft deterministisch (ohne Browser):
 * - Truhen existieren und oeffnen per 'interact'
 * - Drops liegen vor der Truhe
 * - Schild faengt Schaden ab, bevor HP verloren gehen
 * - gesperrte Waffe wird abgelehnt, freigeschaltete akzeptiert
 * - Tod setzt Freischaltungen zurueck
 * - Schuesse auf eine Truhe oeffnen sie
 *
 * Aufruf: node scripts/loot-test.mjs
 */

import { Client } from 'colyseus.js';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ENDPOINT = process.env.ENDPOINT ?? 'ws://127.0.0.1:2567';
const ROOM = process.env.ROOM ?? 'arena';

/**
 * Schusslinie im freien Nordfeld.
 *
 * Im Arenazentrum steht seit der neuen Map der Wachturm; seine Tunnelwaende
 * fangen eine Kugel auf Augenhoehe ab. Getestet wird unveraendert dasselbe:
 * Schild schluckt Schaden, Tod setzt Freischaltungen zurueck.
 */
const LANE_A = { x: 0, z: 24 };
const LANE_B = { x: 0, z: 18 };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Startet bei Bedarf einen eigenen Server (wie die Browser-Tests). */
async function ensureServer() {
  try {
    await fetch('http://127.0.0.1:2567/');
    return null;
  } catch {
    /* nicht erreichbar - selbst starten */
  }

  const here = dirname(fileURLToPath(import.meta.url));
  const root = join(here, '..');
  const child = spawn(
    'node',
    ['server/node_modules/tsx/dist/cli.mjs', '--tsconfig', './tsconfig.base.json', 'server/src/index.ts'],
    { cwd: root, stdio: 'ignore', windowsHide: true }
  );

  for (let attempt = 0; attempt < 40; attempt += 1) {
    await sleep(300);
    try {
      await fetch('http://127.0.0.1:2567/');
      return child;
    } catch {
      /* noch nicht bereit */
    }
  }

  child.kill();
  throw new Error('Server auf 2567 startet nicht');
}

const failures = [];
const check = (label, ok, detail = '') => {
  console.log(`[${ok ? 'OK  ' : 'FAIL'}] ${label}${detail ? ` - ${detail}` : ''}`);
  if (!ok) failures.push(label);
};

function waitFor(label, predicate, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = () => {
      let value = false;
      try {
        value = predicate();
      } catch {
        value = false;
      }
      if (value) return resolve(value);
      if (Date.now() - start > timeoutMs) return reject(new Error(`Timeout: ${label}`));
      setTimeout(tick, 60);
    };
    tick();
  });
}

const server = await ensureServer();

const clientA = new Client(ENDPOINT);
const clientB = new Client(ENDPOINT);

const roomA = await clientA.create(ROOM, { name: 'Loottest A', bots: 0 });
const roomB = await clientB.join(ROOM, { name: 'Loottest B' });

const playerA = () => roomA.state.players.get(roomA.sessionId);
const playerB = () => roomA.state.players.get(roomB.sessionId);
const chests = () => [...roomA.state.chests.values()];
const loot = () => [...roomA.state.loot.values()];

await waitFor('Spieler da', () => roomA.state.players.size >= 2);

// --- Truhen und feste Spawns
check('Sechs Truhen vorhanden', chests().length === 6, `${chests().length}`);
check('Feste High-Ground-Spawns vorhanden', loot().length >= 3, `${loot().length} Items`);

// --- Startwaffen
check('Start nur Pistole und Schrotflinte', playerA().weaponMask === 3, `Maske ${playerA().weaponMask}`);

// --- Gesperrte Waffe
roomA.send('switch-weapon', { weaponId: 'sniper' });
await sleep(350);
check(
  'Gesperrte Sniper wird abgelehnt',
  playerA().currentWeaponId === 'pistol',
  playerA().currentWeaponId
);

// --- Truhe per interact oeffnen (Spieler dorthin setzen)
const chest = chests().find((entry) => entry.x === 0 && entry.z === -18) ?? chests()[0];
roomA.send('state', { x: chest.x, y: chest.y, z: chest.z + 1.5, ry: 0 });
await sleep(200);

const lootBefore = loot().length;
roomA.send('interact', {});
await sleep(500);

const opened = chests().find((entry) => entry.id === chest.id);
check('interact oeffnet die Truhe', opened?.isOpened === true, `isOpened=${opened?.isOpened}`);
check('Truhe spawnt 2 bis 3 Drops', loot().length - lootBefore >= 2, `${loot().length - lootBefore} neue Items`);

// Waffen-Drop der Truhe sofort merken: der Spieler steht davor und hebt ihn
// sonst schon ein, bevor der Test ihn spaeter aus dem Zustand fischen will.
const chestWeaponDrop = loot().find(
  (item) =>
    item.kind === 'weapon' &&
    Math.hypot(item.x - chest.x, item.z - chest.z) < 4 &&
    Math.abs(item.y - chest.y) < 3
);

// --- Schild aufheben: Item direkt unter den Spieler legen ist nicht moeglich,
//     also zum Schild-Drop hinlaufen (Server prueft die Distanz jeden Tick).
const shieldDrop = loot()
  .filter((item) => item.kind === 'shield')
  .sort((a, b) => Math.hypot(a.x - chest.x, a.z - chest.z) - Math.hypot(b.x - chest.x, b.z - chest.z))[0];

if (shieldDrop) {
  roomA.send('state', { x: shieldDrop.x, y: 0, z: shieldDrop.z, ry: 0 });
  await waitFor('Schild aufgehoben', () => playerA().shield > 0, 3000).catch(() => null);
  check('Schild-Item fuellt 50 Punkte', playerA().shield === 50, `${playerA().shield}`);
} else {
  check('Schild-Drop vorhanden', false, 'kein Schild-Drop');
}

// --- Schild faengt Schaden ab: B schiesst auf A
// Schusslinie im freien Nordfeld: im Zentrum steht jetzt der Wachturm, dessen
// Tunnelwaende eine Kugel auf Augenhoehe abfangen.
roomA.send('state', { x: LANE_A.x, y: 0, z: LANE_A.z, ry: 0 });
roomB.send('state', { x: LANE_B.x, y: 0, z: LANE_B.z, ry: 0 });
await sleep(250);

const hpBefore = playerA().hp;
roomB.send('shoot', { x: LANE_B.x, y: 1.15, z: LANE_B.z, dx: 0, dy: 0, dz: 1, zoom: false });
await waitFor('Treffer auf A', () => playerA().shield < 50 || playerA().hp < hpBefore, 3000).catch(() => null);

check(
  'Schild faengt den Schaden ab',
  playerA().shield < 50 && playerA().hp === hpBefore,
  `Schild ${playerA().shield}, HP ${playerA().hp}`
);

// --- Waffe freischalten (Weapon-Drop)
// Nur der Drop der eben geoeffneten Truhe: die festen High-Ground-Spawns liegen
// hoch oben und sind zu Fuss nicht erreichbar.
const weaponDrop = chestWeaponDrop;
if (weaponDrop) {
  roomA.send('state', { x: weaponDrop.x, y: 0, z: weaponDrop.z, ry: 0 });
  await waitFor('Waffe freigeschaltet', () => (playerA().weaponMask & 63) !== 3, 3000).catch(() => null);

  const unlocked = playerA().weaponMask;
  check('Waffe ist freigeschaltet', (unlocked & 63) !== 3, `Maske ${unlocked}`);

  // Die neu freigeschaltete Waffe laesst sich waehlen
  const dropId = weaponDrop.weaponId;
  roomA.send('switch-weapon', { weaponId: dropId });
  await sleep(350);
  check(
    'Freigeschaltete Waffe laesst sich waehlen',
    playerA().currentWeaponId === dropId,
    `${playerA().currentWeaponId}`
  );
} else {
  check('Waffen-Drop vorhanden', false, 'kein Waffen-Drop');
}

// --- Tod setzt Freischaltung zurueck
roomA.send('state', { x: LANE_A.x, y: 0, z: LANE_A.z, ry: 0 });
roomB.send('state', { x: LANE_B.x, y: 0, z: LANE_B.z, ry: 0 });
await sleep(250);

// So lange schiessen, bis A wirklich umfaellt (Schild muss mit runter)
for (let shot = 0; shot < 14 && playerA().alive; shot += 1) {
  roomB.send('shoot', { x: LANE_B.x, y: 1.15, z: LANE_B.z, dx: 0, dy: 0, dz: 1, zoom: false });
  await sleep(240);
}

const died = await waitFor('A ist eliminiert', () => playerA().alive === false, 3000).catch(() => null);
check('Spieler stirbt bei 0 HP', Boolean(died), `alive=${playerA().alive}`);

await waitFor('A lebt wieder', () => playerA().alive === true, 6000).catch(() => null);
check(
  'Respawn setzt Freischaltungen zurueck',
  playerA().weaponMask === 3 && playerA().currentWeaponId === 'pistol',
  `Maske ${playerA().weaponMask}, Waffe ${playerA().currentWeaponId}`
);

// --- Truhe zerschiessen
// B aus der Schusslinie: B steht sonst genau vor der Truhe im Nordfeld und
// faengt die Kugeln mit der Kapsel ab.
roomB.send('state', { x: -24, y: 0, z: -24, ry: 0 });
await sleep(250);

const target = chests().find((entry) => !entry.isOpened) ?? chests()[0];
if (!target.isOpened) {
  roomA.send('state', { x: target.x, y: 0, z: target.z + 3, ry: 0 });
  await sleep(250);

  const originY = 1.15;
  const dx = target.x - target.x;
  const dz = target.z - (target.z + 3);
  const length = Math.hypot(dx, dz) || 1;

  for (let shot = 0; shot < 4; shot += 1) {
    roomA.send('shoot', {
      x: target.x,
      y: originY,
      z: target.z + 3,
      dx: dx / length,
      dy: (target.y + 0.4 - originY) / 3,
      dz: dz / length,
      zoom: false,
    });
    await sleep(300);
    if (chests().find((entry) => entry.id === target.id)?.isOpened) break;
  }

  check(
    'Treffer oeffnen die Truhe',
    chests().find((entry) => entry.id === target.id)?.isOpened === true,
    `isOpened=${chests().find((entry) => entry.id === target.id)?.isOpened}`
  );
}

roomA.leave(true);
roomB.leave(true);
server?.kill();

console.log('');
if (failures.length > 0) {
  console.log(`FEHLGESCHLAGEN (${failures.length}):`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
}

console.log('Loot, Schild und Freischaltung funktionieren.');
process.exit(0);
