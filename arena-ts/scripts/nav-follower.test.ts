#!/usr/bin/env node
/**
 * Prueft den Wegpunkt-Follower in der echten Physik (ohne Browser):
 * Ein Bot steht hinter einer Kiste, das Ziel dahinter. Er darf nicht in die
 * Kiste laufen, sondern muss aussen herum - nachweisbar ueber die Auslenkung
 * in Z und die zurueckgelegte Strecke.
 *
 * Aufruf: pnpm test:follower
 */

import { PLAYER } from '../shared/config/GameConfig.ts';
import { PhysicsWorld } from '../shared/physics/PhysicsWorld.ts';
import { Player } from '../server/src/schema/GameState.ts';
import { BotController } from '../server/src/ai/BotController.ts';
import { NavGrid } from '../server/src/ai/NavGrid.ts';

const failures = [];

function check(label, condition, extra) {
  console.log(`[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`);
  if (!condition) failures.push(label);
}

await PhysicsWorld.initialize();

const crate = { x: 0, z: 0, w: 4, h: 2, d: 2, y: 1, color: 0xffffff };

const physics = new PhysicsWorld();
physics.addArenaFloor();
physics.addCrate(crate);

const nav = new NavGrid();
nav.rebuild([crate]);

const bot = new BotController({
  id: 'bot-1',
  name: '[BOT] Rekrut',
  spawnX: -6,
  spawnZ: 0,
  weaponId: 'pistol',
});

const target = new Player();
target.id = 'human-1';
target.name = 'human';
target.x = 6;
target.y = 0;
target.z = 0;
target.hp = PLAYER.maxHp;
target.alive = true;
target.isBot = false;

const world = {
  players: () => [bot.player, target],
  physics,
  nav,
  spawnProjectile: () => {},
  requestBuild: () => false,
};

const dt = 1 / 60;
let now = 0;
let distance = 0;
let maxAbsZ = 0;
let insideCrate = false;
let minX = Infinity;
let maxX = -Infinity;

let previous = { x: bot.player.x, z: bot.player.z };

for (let tick = 0; tick < 600; tick += 1) {
  now += 1000 * dt;
  bot.update(now, dt, world);
  physics.step(dt);

  const x = bot.player.x;
  const z = bot.player.z;
  distance += Math.hypot(x - previous.x, z - previous.z);
  previous = { x, z };

  maxAbsZ = Math.max(maxAbsZ, Math.abs(z));
  minX = Math.min(minX, x);
  maxX = Math.max(maxX, x);

  // Kisten-Innenraum: 4 x 2 m um (0, 0), mit etwas Toleranz
  if (Math.abs(x) < 2.2 && Math.abs(z) < 1.1) insideCrate = true;
}

check('Bot laeuft ueberhaupt', distance > 10, `${distance.toFixed(1)} m`);
check('Bot weicht der Kiste aus', maxAbsZ > 2, `max |z| = ${maxAbsZ.toFixed(1)} m`);
check('Bot laeuft nicht durch die Kiste', insideCrate === false);
check('Bot bleibt auf dem Boden', bot.player.y > -0.5 && bot.player.y < 3,
  `y = ${bot.player.y.toFixed(2)}`);
check('Bot bleibt in Reichweite zum Ziel', maxX > minX, `x ${minX.toFixed(1)} .. ${maxX.toFixed(1)}`);

// Zweiter Durchlauf: ohne Raster gibt es keinen Pfad, der Bot darf trotzdem
// nicht durch die Kiste laufen (Physik bleibt die harte Grenze).
{
  const plain = new BotController({
    id: 'bot-2',
    name: '[BOT] Rusher',
    spawnX: -6,
    spawnZ: 0,
    weaponId: 'shotgun',
  });

  let blockedInside = false;
  let plainNow = 0;

  for (let tick = 0; tick < 240; tick += 1) {
    plainNow += 1000 * dt;
    plain.update(plainNow, dt, {
      ...world,
      players: () => [plain.player, target],
      nav: null,
    });
    physics.step(dt);

    if (Math.abs(plain.player.x) < 2.2 && Math.abs(plain.player.z) < 1.1) blockedInside = true;
  }

  check('ohne Raster blockiert die Physik weiterhin die Kiste', blockedInside === false);
}

physics.dispose();

console.log('');
if (failures.length > 0) {
  console.log(`FEHLGESCHLAGEN (${failures.length}):`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
} else {
  console.log('Wegpunkt-Follower laeuft um Hindernisse herum.');
}
