#!/usr/bin/env node
/**
 * Prueft das hohe Gras und die Tarnung.
 *
 * Geprueft wird, was im Spiel sonst erst im Gefecht auffaellt:
 * - `isInTallGrass(x, z)` ist deterministisch (gleicher Seed = gleiche Zonen)
 * - hohes Gras waechst nur auf Wiesen: nicht im Wasser, nicht im Fels
 * - die Zonen meiden die Plateau-Arena und liegen innerhalb der Welt
 * - `isConcealed()` greift erst zwei Sekunden nach dem letzten Schuss
 * - Bots visieren einen getarnten Spieler auf mittlere Distanz nicht an,
 *   auf naechster Naehe (unter 4 m) aber schon
 * - der Zustandsautomat faellt bei einem getarnten Ziel auf PATROL zurueck
 *
 * Aufruf: pnpm test:stealth
 */

import { PLAYER } from '../shared/config/GameConfig.ts';
import { PhysicsWorld } from '../shared/physics/PhysicsWorld.ts';
import {
  TALL_GRASS,
  generateOpenWorld,
  isConcealed,
  isInTallGrass,
  sampleOpenHeight,
} from '../shared/world/WorldGenerator.ts';
import { Player } from '../server/src/schema/GameState.ts';
import { BotBrain } from '../server/src/ai/BotBrain.ts';
import {
  BotPerception,
  canSpot,
  spottingRange,
} from '../server/src/ai/BotPerception.ts';

const failures: string[] = [];

function check(label: string, condition: boolean, extra?: string | number | boolean): void {
  console.log(
    `[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`
  );
  if (!condition) failures.push(label);
}

const SEED = 20261220;

function makePlayer(id: string, x: number, z: number, isBot = false): Player {
  const player = new Player();
  player.id = id;
  player.name = id;
  player.x = x;
  player.y = 0;
  player.z = z;
  player.hp = PLAYER.maxHp;
  player.alive = true;
  player.isBot = isBot;
  return player;
}

/** Erster Punkt im Raster, an dem die Bedingung zutrifft. */
function findPoint(predicate: (x: number, z: number) => boolean): { x: number; z: number } | null {
  for (let z = -200; z <= 200; z += 8) {
    for (let x = -200; x <= 200; x += 8) {
      if (predicate(x, z)) return { x, z };
    }
  }
  return null;
}

// --- Gras-Zonen ----------------------------------------------------------
console.log('');
console.log('-- Gras-Zonen --');

const world = generateOpenWorld(SEED);
const zones = world.tallGrass.zones;

check('die Welt hat hohe Graszonen', zones.length >= 20, zones.length);
check('hoechstens TALL_GRASS.maxZones Zonen', zones.length <= TALL_GRASS.maxZones);
check('Gras ist huftief (1,25 m)', TALL_GRASS.height === 1.25);

let centersInside = true;
let centersOnMeadow = true;
for (const zone of zones) {
  if (!world.tallGrass.contains(zone.x, zone.z)) centersInside = false;
  const height = sampleOpenHeight(SEED, zone.x, zone.z);
  if (height < TALL_GRASS.minGroundHeight || height > TALL_GRASS.maxGroundHeight) {
    centersOnMeadow = false;
  }
}
check('jede Zonenmitte ist hohes Gras', centersInside);
check('jede Zone liegt auf einer Wiese', centersOnMeadow);

// Dieselbe Welt, dieselben Zonen
const twinZones = generateOpenWorld(SEED).tallGrass.zones;
check('gleicher Seed = gleiche Zonen', JSON.stringify(zones) === JSON.stringify(twinZones));

// Anderer Seed, anderes Gras
const otherWorld = generateOpenWorld(SEED + 1);
check(
  'anderer Seed = andere Zonen',
  JSON.stringify(otherWorld.tallGrass.zones) !== JSON.stringify(zones)
);

// Modulweite Abfrage (Server und Client nutzen dieselbe)
check(
  'isInTallGrass(x, z) folgt der aktiven Welt',
  isInTallGrass(otherWorld.tallGrass.zones[0]!.x, otherWorld.tallGrass.zones[0]!.z) === true
);

// --- Kein Gras im Wasser, keins im Fels ----------------------------------
console.log('');
console.log('-- Wasser und Fels --');

const water = findPoint((x, z) => sampleOpenHeight(SEED, x, z) < -2);
check('es gibt Wasser im Testgebiet', water !== null);
if (water) {
  check(
    'kein hohes Gras unter Wasser',
    world.tallGrass.contains(water.x, water.z) === false,
    `${water.x}/${water.z}`
  );
}

const peak = findPoint((x, z) => sampleOpenHeight(SEED, x, z) > 30);
check('es gibt Berge im Testgebiet', peak !== null);
if (peak) {
  check(
    'kein hohes Gras auf dem Fels',
    world.tallGrass.contains(peak.x, peak.z) === false,
    `${peak.x}/${peak.z}`
  );
}

const inArena = zones.some((zone) => Math.hypot(zone.x, zone.z) < TALL_GRASS.arenaClearance);
check('keine Zone in der Plateau-Arena', !inArena);

// --- Tarn-Regel ----------------------------------------------------------
console.log('');
console.log('-- Tarnung --');

const now = 100_000;
check('frischer Schuss = nicht getarnt', isConcealed(true, now, now - 1000) === false);
check('nach zwei Sekunden getarnt', isConcealed(true, now, now - 2500) === true);
check('nie geschossen = getarnt', isConcealed(true, now, 0) === true);
check('ausserhalb des Grases nie getarnt', isConcealed(false, now, 0) === false);
check(
  'genau an der Grenze (2 s) getarnt',
  isConcealed(true, now, now - TALL_GRASS.concealDelayMs) === true
);

// --- Bot-Sicht -----------------------------------------------------------
console.log('');
console.log('-- Bot-Sicht --');

await PhysicsWorld.initialize();
const physics = new PhysicsWorld();
physics.addArenaFloor();
const perception = new BotPerception(physics);

const bot = makePlayer('bot-1', 0, 0, true);
const hidden = makePlayer('human-hidden', 0, -12);
hidden.concealed = true;

check('getarnt auf 12 m: Reichweite 4 m', spottingRange(hidden, 30) === TALL_GRASS.sightRange);
check('getarnt auf 12 m: kein Ziel', canSpot(bot, hidden, 12, 30) === false);
check('getarnt auf 3,5 m: Ziel', canSpot(bot, hidden, 3.5, 30) === true);

hidden.concealed = false;
check('nach dem Schuss auf 12 m: Ziel', canSpot(bot, hidden, 12, 30) === true);
check('ausserhalb der Sichtweite: kein Ziel', canSpot(bot, hidden, 40, 30) === false);

const teammate = makePlayer('mate-1', 0, -8);
teammate.team = 'blue';
bot.team = 'blue';
teammate.concealed = true;
check('Teamkamerad bleibt kein Ziel', canSpot(bot, teammate, 3, 30) === false);
bot.team = 'none';

// Sichtbericht: getarntes Ziel auf 12 m ist "Gras", nicht "freie Sicht"
hidden.concealed = true;
const eye = { x: bot.x, y: bot.y + PLAYER.eyeHeight, z: bot.z };
const report = perception.scan(eye, hidden, bot.id);
check(
  'Sensorik meldet Gras statt freier Sicht',
  report.visible === false && report.block === 'grass',
  `${report.block}`
);

// Zustandsautomat: kein Verfolgen, kein Zielen
const brain = new BotBrain();
const intent = brain.think({
  now: 0,
  deltaSeconds: 1 / 60,
  bot,
  target: hidden,
  perception,
  eye,
  requestBuild: () => false,
});
check('Brain faellt bei getarntem Ziel auf PATROL', brain.state === 'PATROL', brain.state);
check('Brain zielt nicht auf getarntes Ziel', intent.aimAt === null && intent.shoot === false);

// Sobald der Spieler schiesst, ist er wieder ein Ziel
hidden.concealed = false;
const engaged = brain.think({
  now: 200,
  deltaSeconds: 1 / 60,
  bot,
  target: hidden,
  perception,
  eye,
  requestBuild: () => false,
});
check('nach dem Schuss wieder ENGAGE', brain.state === 'ENGAGE', brain.state);
check('nach dem Schuss wird gezielt', engaged.aimAt !== null && engaged.shoot === true);

// --- Ergebnis ------------------------------------------------------------
console.log('');
if (failures.length > 0) {
  console.error(`${failures.length} Pruefung(en) fehlgeschlagen:`);
  for (const failure of failures) console.error(` - ${failure}`);
  process.exit(1);
}

console.log('Alle Tarn-Prüfungen bestanden.');
