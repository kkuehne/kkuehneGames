#!/usr/bin/env node
/**
 * Prueft den geschlossenen Runden-Loop mit Siegerehrung und neuer Welt:
 *
 * - Siegbedingung: 15 Kills im FFA, 25 Team-Kills im Teammodus
 * - Endlos-Schalter: das Kill-Limit beendet die Runde dann nicht (GameRoom)
 * - Sieger-Overlay-Daten: winnerTitle, Top 3 mit Support-Punkten in Gold/Silber/Bronze
 * - Runden-Reset: neuer `worldSeed`, andere Welt, saubere Neu-Generierung von
 *   Terrain-Hoehen, Festungen, Truhen und sicheren Spawnpunkten
 *
 * Der Server selbst (Colyseus + Rapier) wird hier nicht gestartet: geprueft
 * werden die Entscheidungen des MatchManagers und die Welt-Generierung, die
 * `GameRoom.resetArena()` beim Reset aufruft.
 *
 * Aufruf: pnpm test:round-loop
 */

import { OPEN_WORLD } from '../shared/config/GameConfig.ts';
import { generateOpenWorld } from '../shared/world/WorldGenerator.ts';
import { GameState } from '../shared/schema/GameState.ts';
import { LootManager } from '../server/src/loot/LootManager.ts';
import { BuildingSystem } from '../server/src/building/BuildingSystem.ts';
import {
  MATCH,
  MatchManager,
  killLimitFor,
  killsEndRound,
  nextWorldSeed,
  rankStandings,
  type MatchPlayerSnapshot,
} from '../server/src/match/MatchManager.ts';

const failures: string[] = [];

function check(label: string, condition: boolean, extra?: unknown): void {
  console.log(
    `[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${String(extra)}`}`
  );
  if (!condition) failures.push(label);
}

function snap(
  id: string,
  score: number,
  deaths = 0,
  team: 'blue' | 'red' | 'none' = 'none',
  support = 0
): MatchPlayerSnapshot {
  return { id, name: id, isBot: false, team, score, deaths, support };
}

const NOW = 1_700_000_000_000;

// ---------------------------------------------------------------------------
console.log('');
console.log('-- Siegbedingung und Kill-Limit --');

check('FFA-Limit ist 15', killLimitFor('ffa') === 15, killLimitFor('ffa'));
check('Team-Limit ist 25', killLimitFor('team') === 25, killLimitFor('team'));
check('MATCH nennt dieselben Ziele', MATCH.ffaKillsToWin === 15 && MATCH.teamKillsToWin === 25);

{
  const match = new MatchManager();
  check(
    '14 Kills beenden das FFA nicht',
    match.evaluate(NOW, 'ffa', [snap('anna', 14), snap('bert', 8)], { blue: 0, red: 0 }) === null
  );

  const result = match.evaluate(NOW, 'ffa', [snap('anna', 15, 4, 'none', 3), snap('bert', 8)], {
    blue: 0,
    red: 0,
  });
  check('15 Kills beenden das FFA', result !== null);
  check('Sieger ist der Spieler mit 15 Kills', result?.winner.id === 'anna');
  check('Sieger-Titel steht im Ergebnis', result?.winnerTitle === 'Rundensieg: anna', result?.winnerTitle);
  check('Ziel steht im Ergebnis', result?.target === 15);
  check('Podest laeuft 10 s', result?.restartAt === NOW + 10_000 && result?.durationMs === 10_000);
  check(
    'Top 3 traegt Kills, Tode und Support',
    result?.standings[0]?.kills === 15 &&
      result?.standings[0]?.deaths === 4 &&
      result?.standings[0]?.support === 3,
    `${result?.standings[0]?.kills}/${result?.standings[0]?.deaths}/${result?.standings[0]?.support}`
  );
}

{
  const match = new MatchManager();
  check(
    '24 Team-Kills beenden die Runde nicht',
    match.evaluate(NOW, 'team', [snap('a', 24, 0, 'blue')], { blue: 24, red: 20 }) === null
  );

  const result = match.evaluate(NOW, 'team', [snap('a', 25, 2, 'blue', 5)], { blue: 25, red: 20 });
  check('25 Team-Kills gewinnen', result?.winner.kind === 'team' && result?.winner.id === 'blue');
  check('Sieger-Titel nennt das Team', result?.winnerTitle === 'Team-Sieg: Team Blau', result?.winnerTitle);
  check('Team-Ziel steht im Ergebnis', result?.target === 25);
  check('Support steht auch im Teammodus im Podest', result?.standings[0]?.support === 5);
}

{
  // Endlos: der GameRoom prueft `killsEndRound(endless)` vor `checkMatchEnd()`.
  // Hier wird dieselbe Bedingung nachgestellt - das Limit ist erreicht, die
  // Runde laeuft im Endlosmodus trotzdem weiter.
  const match = new MatchManager();
  const players = [snap('anna', 15)];
  const endlessResult = killsEndRound(true)
    ? match.evaluate(NOW, 'ffa', players, { blue: 0, red: 0 })
    : null;
  check('bei Endlos = an beendet das Limit die Runde nicht', endlessResult === null && match.isPlaying());
  check(
    'bei Endlos = aus wuerde das Limit beenden',
    killsEndRound(false) && match.evaluate(NOW, 'ffa', players, { blue: 0, red: 0 }) !== null
  );
}

// ---------------------------------------------------------------------------
console.log('');
console.log('-- Podest-Reihenfolge mit Support --');

const podium = rankStandings([
  snap('anna', 12, 3, 'none', 2),
  snap('bert', 12, 3, 'none', 7),
  snap('carla', 12, 3, 'none', 1),
  snap('dirk', 3, 9, 'none', 20),
]);
check('drei Plaetze', podium.length === 3, podium.length);
check('bei Gleichstand entscheidet Support', podium[0]?.name === 'bert', podium[0]?.name);
check(
  'Reihenfolge ist 1..3',
  podium.map((entry) => entry.rank).join(',') === '1,2,3',
  podium.map((entry) => entry.rank).join(',')
);

// ---------------------------------------------------------------------------
console.log('');
console.log('-- Neuer worldSeed beim Reset --');

check('neuer Seed weicht vom alten ab', nextWorldSeed(1234, () => 1234 / 0xffffffff) !== 1234);
check(
  'auch bei konstantem Zufall entsteht ein anderer Seed',
  nextWorldSeed(20261220, () => 0) !== 20261220,
  nextWorldSeed(20261220, () => 0)
);
check('Seed ist eine uint32', (() => {
  const seed = nextWorldSeed(7, () => 0.42);
  return seed >= 0 && seed <= 0xffffffff && Number.isInteger(seed);
})());
check(
  'zweimal wuerfeln liefert verschiedene Seeds',
  nextWorldSeed(1, () => 0.3) !== nextWorldSeed(1, () => 0.9)
);

// ---------------------------------------------------------------------------
console.log('');
console.log('-- Neu-Generierung der Open World --');

const oldSeed = 20261220;
const resetSeed = nextWorldSeed(oldSeed, () => 0.6180339887);
const before = generateOpenWorld(oldSeed);
const after = generateOpenWorld(resetSeed);

check('Reset-Seed unterscheidet sich', before.seed !== after.seed, `${before.seed} -> ${after.seed}`);

{
  // Terrain: dieselbe Abtastung, andere Hoehen
  let different = 0;
  let samples = 0;
  for (let x = -200; x <= 200; x += 40) {
    for (let z = -200; z <= 200; z += 40) {
      samples += 1;
      const a = before.terrain.getHeightAt(x, z);
      const b = after.terrain.getHeightAt(x, z);
      if (Math.abs(a - b) > 1) different += 1;
    }
  }
  check(
    'Terrain-Hoehen sind neu generiert',
    different > samples * 0.5,
    `${different}/${samples} Punkte anders`
  );

  const heightA = before.terrain.getHeightAt(37, -84);
  const heightB = after.terrain.getHeightAt(37, -84);
  check('Stichprobe liegt anders', Math.abs(heightA - heightB) > 0.5, `${heightA.toFixed(2)} -> ${heightB.toFixed(2)}`);
}

{
  // Festungen: vier Stueck, andere Bauplaetze
  check('vier Festungen in der alten Welt', before.sites.length === 4, before.sites.length);
  check('vier Festungen in der neuen Welt', after.sites.length === 4, after.sites.length);
  const oldSites = new Set(before.sites.map((site) => `${site.x.toFixed(1)}:${site.z.toFixed(1)}`));
  const moved = after.sites.filter((site) => !oldSites.has(`${site.x.toFixed(1)}:${site.z.toFixed(1)}`));
  check('mindestens eine Festung steht woanders', moved.length > 0, moved.length);
  check(
    'Festung-Boxen sind vorhanden',
    after.map.boxes.some((box) => box.id.startsWith('f1-')) &&
      after.map.boxes.some((box) => box.id.startsWith('f4-')),
    after.map.boxes.length
  );
  check(
    'keine doppelten Bauwerk-IDs',
    new Set(after.map.boxes.map((box) => box.id)).size === after.map.boxes.length
  );
}

{
  // Truhen: neue Positionen, wieder alle geschlossen
  check('neue Welt hat Truhen', after.map.chests.length > 0, after.map.chests.length);
  const beforeChests = new Set(before.map.chests.map((chest) => `${chest.x.toFixed(1)}:${chest.z.toFixed(1)}`));
  const sameSpot = after.map.chests.filter((chest) =>
    beforeChests.has(`${chest.x.toFixed(1)}:${chest.z.toFixed(1)}`)
  );
  check(
    'Truhen stehen an neuen Stellen',
    sameSpot.length < after.map.chests.length,
    `${sameSpot.length}/${after.map.chests.length} unveraendert`
  );

  const state = new GameState();
  new LootManager(state, after.map, after.terrain);
  check('LootManager fuellt die neuen Truhen', state.chests.size === after.map.chests.length, state.chests.size);
  check(
    'alle Truhen sind geschlossen',
    [...state.chests.values()].every((chest) => chest.isOpened === false)
  );
}

{
  // Spawnpunkte: vorhanden, sicher auf Land, nicht unter Wasser
  const spawns = [...after.map.spawnPoints, ...after.map.botSpawns];
  check('genug Startpunkte', spawns.length >= 8, spawns.length);

  const drowned = spawns.filter((spawn) => {
    const y = spawn.y ?? after.terrain.getHeightAt(spawn.x, spawn.z);
    return y <= OPEN_WORLD.waterLevel + 0.05;
  });
  check('alle Spawns liegen auf Land', drowned.length === 0, drowned.length);

  const insideWorld = spawns.every(
    (spawn) => Math.abs(spawn.x) <= after.map.halfSize && Math.abs(spawn.z) <= after.map.halfSize
  );
  check('alle Spawns liegen in der Welt', insideWorld);

  const oldSpawns = new Set(before.map.spawnPoints.map((spawn) => `${spawn.x}:${spawn.z}`));
  const moved = after.map.spawnPoints.filter((spawn) => !oldSpawns.has(`${spawn.x}:${spawn.z}`));
  check('Startpunkte der neuen Map sind neu', moved.length > 0, moved.length);
}

{
  // Bauwerke der alten Runde duerfen die neue Welt nicht ueberleben
  const system = new BuildingSystem();
  system.setTerrain(before.terrain);
  const placed = system.place('anna', { type: 'wall', gridX: 0, gridY: 0, gridZ: 0, rotationY: 0 }, {
    requireSupport: true,
  });
  check('Bauteil steht in der alten Welt', placed.ok === true, placed.reason);

  system.clear();
  system.setTerrain(after.terrain);
  check('nach dem Reset ist kein Bauteil mehr da', system.count === 0, system.count);

  const fresh = system.place('anna', { type: 'wall', gridX: 0, gridY: 0, gridZ: 0, rotationY: 0 }, {
    requireSupport: true,
  });
  check('in der neuen Welt laesst sich wieder bauen', fresh.ok === true, fresh.reason);
  system.clear();
}

// ---------------------------------------------------------------------------
console.log('');
console.log('-- Schema-Felder --');

{
  const state = new GameState();
  check('worldSeed startet bei 0', state.worldSeed === 0);
  check('killLimit startet bei 15', state.killLimit === 15, state.killLimit);
  check('winnerTitle ist leer', state.winnerTitle === '');
  check('resetCountdown ist 0', state.resetCountdown === 0);

  state.worldSeed = resetSeed;
  state.mapSeed = resetSeed;
  state.matchPhase = 'ended';
  state.winnerTitle = 'Rundensieg: anna';
  state.resetCountdown = 10;
  check('Schema nimmt den Reset-Zustand an', state.worldSeed === resetSeed && state.resetCountdown === 10);
}

// ---------------------------------------------------------------------------
console.log('');
if (failures.length > 0) {
  console.log(`FEHLGESCHLAGEN (${failures.length}):`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
} else {
  console.log('Alle Runden-Loop-Pruefungen bestanden.');
}
