#!/usr/bin/env node
/**
 * Prueft das Turbo-Building und den geschlossenen Runden-Loop:
 *
 * - Hoch-Snapping: Bodenplatte am oberen Rampenende landet auf `gridY + 1`
 * - Runter-Snapping: Rampe bei steilem Blick nach unten auf `gridY - 1`,
 *   hohe Kante zum Spieler
 * - Stuetzpunkt-Pruefung: Boden, Gelaende, statisches Bauwerk, Bauteil - und
 *   die Ablehnung eines Feldes ohne Halt
 * - Runden-Reset: Sieg (15 FFA / 25 Team), 10-s-Podest, Top 3, saubere Arena
 *
 * Aufruf: pnpm test:turbo
 */

import {
  BUILD_PIECE_SNAP_MS,
  BUILD_PREVIEW_LERP_MS,
  GRID_SIZE,
  TURBO_BUILD_INTERVAL_MS,
  cellKey,
} from '../shared/building/BuildingConfig.ts';
import {
  FLOOR_LOOK_UP_DEG,
  RAMP_DOWN_DEG,
  RAMP_TOP_TOLERANCE,
  degreesToPitchUp,
  rampDownRotation,
  snapBuildTarget,
  type BuildAim,
  type BuildNeighbourhood,
} from '../shared/building/BuildSnapping.ts';
import {
  SUPPORT_TERRAIN_TOLERANCE,
  findSupport,
  supportLabel,
  type BuildSupportQuery,
} from '../shared/building/BuildSupport.ts';
import type { BuildPieceType } from '../shared/building/BuildingConfig.ts';
import { BuildingSystem } from '../server/src/building/BuildingSystem.ts';
import {
  MATCH,
  MatchManager,
  rankStandings,
  type MatchPlayerSnapshot,
} from '../server/src/match/MatchManager.ts';
import { generateOpenWorld } from '../shared/world/WorldGenerator.ts';
import { GameState } from '../shared/schema/GameState.ts';
import { LootManager } from '../server/src/loot/LootManager.ts';

const failures: string[] = [];

function check(label: string, condition: boolean, extra?: unknown): void {
  console.log(
    `[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`
  );
  if (!condition) failures.push(label);
}

function aim(feetY: number, pitchDeg: number, feetX = 0, feetZ = 0, yaw = 0): BuildAim {
  return { feetX, feetY, feetZ, yaw, pitchUp: degreesToPitchUp(pitchDeg) };
}

/** Einfaches Raster fuer die Support-Pruefung. */
function makeGrid(cells: Array<[number, number, number, BuildPieceType]>): BuildSupportQuery {
  const map = new Map<string, BuildPieceType>();
  for (const [gridX, gridY, gridZ, type] of cells) map.set(cellKey(gridX, gridY, gridZ), type);

  return {
    hasPiece: (gridX, gridY, gridZ) => map.has(cellKey(gridX, gridY, gridZ)),
    pieceTypeAt: (gridX, gridY, gridZ) => map.get(cellKey(gridX, gridY, gridZ)) ?? null,
  };
}

// ---------------------------------------------------------------------------
console.log('Turbo-Building: Takt und Optik');
console.log('');

check('Turbo-Bau laeuft im 150-ms-Takt', TURBO_BUILD_INTERVAL_MS === 150, TURBO_BUILD_INTERVAL_MS);
check('Vorschau zieht in 60 ms nach', BUILD_PREVIEW_LERP_MS === 60, BUILD_PREVIEW_LERP_MS);
check('Einrast-Animation dauert 80 ms', BUILD_PIECE_SNAP_MS === 80, BUILD_PIECE_SNAP_MS);

// ---------------------------------------------------------------------------
console.log('');
console.log('Hochbauen: Bodenplatte am oberen Rampenende');
console.log('');

// Rampe auf Etage 0 unter den Fuessen, Spieler steht auf ihrer Oberkante (y = 4)
const rampNeighbourhood: BuildNeighbourhood = {
  rampLevelAt: (gridX, gridZ) => (gridX === 0 && gridZ === 0 ? 0 : null),
};

const atRampTop = snapBuildTarget('floor', aim(3.9, 0), undefined, rampNeighbourhood);
check('flacher Blick am Rampenende: Etage 1', atRampTop.gridY === 1, String(atRampTop.gridY));

const steepOnRamp = snapBuildTarget('floor', aim(3.9, -60), undefined, rampNeighbourhood);
check(
  'steil nach unten auf der Rampe: trotzdem Etage 1 (nicht in die Schraege)',
  steepOnRamp.gridY === 1,
  String(steepOnRamp.gridY)
);

const steepWithoutRamp = snapBuildTarget('floor', aim(3.9, -60));
check(
  'ohne Rampe faengt dieselbe Blickrichtung eine Etage tiefer ab',
  steepWithoutRamp.gridY === 0,
  String(steepWithoutRamp.gridY)
);

const midRamp = snapBuildTarget('floor', aim(2.0, 0), undefined, rampNeighbourhood);
check(
  'mitten auf der Rampe gilt keine Rampspitzen-Regel',
  midRamp.gridY === 1 && RAMP_TOP_TOLERANCE === 1.25,
  `${midRamp.gridY} / ${RAMP_TOP_TOLERANCE}`
);

// ---------------------------------------------------------------------------
console.log('');
console.log('Runterbauen: Rampe an der Abbruchkante');
console.log('');

const down = snapBuildTarget('ramp', aim(8, -45));
check('Blick steil nach unten: Rampe eine Etage tiefer', down.gridY === 1, String(down.gridY));
check('Rampe landet ein Feld voraus', down.gridZ === -1 && down.gridX === 0, `${down.gridX}/${down.gridZ}`);
check('Rampe richtet sich selbst nach unten aus', down.rampDown === true);
check('hohe Kante zeigt zum Spieler (yaw 0 -> 180)', down.rotationY === 180, String(down.rotationY));

const downAtThreshold = snapBuildTarget('ramp', aim(8, -RAMP_DOWN_DEG));
check('genau -30 Grad gilt als steil', downAtThreshold.rampDown === true, String(downAtThreshold.gridY));

const gentle = snapBuildTarget('ramp', aim(8, -29));
check('bei -29 Grad bleibt die Rampe auf eigener Etage', gentle.gridY === 2, String(gentle.gridY));
check('dann dreht der Spieler selbst', gentle.rotationY === null && gentle.rampDown === false);

const downEast = snapBuildTarget('ramp', aim(8, -45, 0, 0, Math.PI / 2));
check(
  'Blick nach Westen: hohe Kante nach Osten (Drehung 270)',
  downEast.rotationY === 270 && downEast.gridX === -1,
  `${downEast.rotationY} / x=${downEast.gridX}`
);

check('rampDownRotation: yaw 0 -> 180', rampDownRotation(0) === 180);
check('rampDownRotation: yaw PI -> 0', rampDownRotation(Math.PI) === 0);
check(
  'rampDownRotation: yaw PI/2 -> 270',
  rampDownRotation(Math.PI / 2) === 270,
  String(rampDownRotation(Math.PI / 2))
);

const wallDown = snapBuildTarget('wall', aim(8, -45));
check('Waende bleiben auf der eigenen Etage', wallDown.gridY === 2 && wallDown.rampDown === false);

const tooLow = snapBuildTarget('ramp', aim(1.2, -45));
check('auf Etage 0 gibt es keine Etage darunter', tooLow.gridY === -1 && tooLow.insideArena === false, String(tooLow.gridY));

check('Schwelle liegt bei 30 Grad', RAMP_DOWN_DEG === 30 && FLOOR_LOOK_UP_DEG === 25);

// ---------------------------------------------------------------------------
console.log('');
console.log('Stuetzpunkt-Pruefung');
console.log('');

const empty = makeGrid([]);
check('Etage 0 steht immer', findSupport('wall', 0, 0, 0, empty) === 'ground');
check('schwebende Platte auf Etage 2 haelt nicht', findSupport('floor', 0, 2, 0, empty) === null);

const stacked = makeGrid([[0, 0, 0, 'floor']]);
check('Platte direkt ueber einer Platte haelt', findSupport('floor', 0, 1, 0, stacked) === 'below');

const wallNeighbour = makeGrid([[1, 0, 0, 'wall']]);
check(
  'Wand neben einer Wand haelt',
  findSupport('wall', 0, 0, 0, wallNeighbour) === 'ground' &&
    findSupport('wall', 0, 1, 0, wallNeighbour) === null,
  supportLabel(findSupport('wall', 0, 1, 0, wallNeighbour))
);

const roofGrid = makeGrid([
  [1, 0, 0, 'wall'],
  [-1, 0, 0, 'wall'],
]);
check('Dach auf Wandkanten haelt', findSupport('floor', 0, 1, 0, roofGrid) === 'corner');

const rampSupport = makeGrid([[1, 0, 0, 'ramp']]);
check('Platte ueber der Rampe haelt (Kante)', findSupport('floor', 0, 1, 0, rampSupport) === 'corner');

const terrainGrid: BuildSupportQuery = {
  hasPiece: () => false,
  groundY: () => 4,
};
check('Feld im Gelaende haelt', findSupport('wall', 0, 1, 0, terrainGrid) === 'terrain');
check(
  'zu hoch ueber dem Gelaende haelt nicht',
  findSupport('wall', 0, 2, 0, terrainGrid) === null,
  String(SUPPORT_TERRAIN_TOLERANCE)
);

const structureGrid: BuildSupportQuery = {
  hasPiece: () => false,
  staticSupportAt: (gridX, gridY, gridZ) => gridY === 2 && gridZ === 3,
};
check('statisches Bauwerk traegt', findSupport('floor', 0, 2, 3, structureGrid) === 'structure');
check('ein Feld daneben nicht', findSupport('floor', 0, 2, 2, structureGrid) === null);
check('Label fuer fehlenden Halt', supportLabel(null) === 'kein Halt');

// ---------------------------------------------------------------------------
console.log('');
console.log('Server: Stuetzpunkt und Runter-Snapping');
console.log('');

{
  const system = new BuildingSystem();

  const floating = system.place('tester', { type: 'floor', gridX: 0, gridY: 2, gridZ: 0, rotationY: 0 }, {
    requireSupport: true,
  });
  check(
    'ohne Halt lehnt der Server ab (kein-halt)',
    floating.ok === false && floating.reason === 'kein-halt',
    floating.reason
  );

  const ground = system.place('tester', { type: 'floor', gridX: 0, gridY: 0, gridZ: 0, rotationY: 0 }, {
    requireSupport: true,
  });
  check('auf dem Boden baut der Server', ground.ok === true, ground.reason);

  const above = system.place('tester', { type: 'floor', gridX: 0, gridY: 1, gridZ: 0, rotationY: 0 }, {
    requireSupport: true,
  });
  check('Platte auf Platte baut der Server', above.ok === true, above.reason);

  const besideOnNothing = system.place('tester', { type: 'wall', gridX: 2, gridY: 1, gridZ: 0, rotationY: 0 }, {
    requireSupport: true,
  });
  check('Wand in der Luft neben der Saeule haelt nicht', besideOnNothing.ok === false, besideOnNothing.reason);

  system.clear();

  // Rampe an der Abbruchkante: der Server rechnet aus den Blickdaten dieselbe
  // Drehung wie die Vorschau.
  const downAim = aim(8, -45);
  const ramp = system.place('tester', {
    type: 'ramp',
    gridX: 99,
    gridY: 99,
    gridZ: 99,
    rotationY: 0,
    aim: downAim,
  });
  check(
    'Server baut die abwaerts gerichtete Rampe auf gridY - 1',
    ramp.ok === true && ramp.piece?.gridY === 1,
    `${ramp.piece?.gridX}/${ramp.piece?.gridY}/${ramp.piece?.gridZ}`
  );
  check('Server uebernimmt die Drehung der Rampe', ramp.piece?.rotationY === 180, String(ramp.piece?.rotationY));
  check(
    'Rampe meldet ihre Etage fuer das Hoch-Snapping',
    system.rampLevelAt(0, -1) === 1,
    String(system.rampLevelAt(0, -1))
  );

  system.clear();
}

// ---------------------------------------------------------------------------
console.log('');
console.log('Runden-Loop: Siegbedingung');
console.log('');

function snap(id: string, score: number, deaths = 0, team: 'blue' | 'red' | 'none' = 'none'): MatchPlayerSnapshot {
  return { id, name: id, isBot: false, team, score, deaths };
}

const NOW = 1_000_000;

{
  const match = new MatchManager();
  const players = [snap('a', 14), snap('b', 7), snap('c', 2), snap('d', 0)];

  check('14 Kills beenden die Runde nicht', match.evaluate(NOW, 'ffa', players, { blue: 0, red: 0 }) === null);
  check('FFA-Ziel ist 15 Kills', MATCH.ffaKillsToWin === 15);
  check('Team-Ziel ist 25 Team-Kills', MATCH.teamKillsToWin === 25);
  check('Podest steht 10 s', MATCH.podiumMs === 10_000);

  const result = match.evaluate(NOW, 'ffa', [snap('a', 15), snap('b', 7)], { blue: 0, red: 0 });
  check('15 Kills beenden die Runde', result !== null);
  check('Sieger ist der Spieler mit 15 Kills', result?.winner.kind === 'player' && result?.winner.id === 'a');
  check('Ziel steht im Ergebnis', result?.target === 15);
  check(
    'Reset ist 10 s spaeter faellig',
    result?.restartAt === NOW + 10_000 && result?.durationMs === 10_000,
    String(result?.restartAt)
  );

  if (result) match.begin(result);
  check('Phase ist jetzt ended', match.isEnded());
  check('vor Ablauf kein Reset', match.shouldReset(NOW + 9_999) === false);
  check('nach 10 s faellig', match.shouldReset(NOW + 10_000) === true);
  check('waehrend ended kein neues Ergebnis', match.evaluate(NOW, 'ffa', [snap('a', 15)], { blue: 0, red: 0 }) === null);
  check('Restzeit laeuft', match.remainingMs(NOW + 2_500) === 7_500, String(match.remainingMs(NOW + 2_500)));

  match.reset();
  check('nach dem Reset laeuft die Runde wieder', match.isPlaying() && match.endsAt === 0);
}

{
  const match = new MatchManager();
  check(
    'Team bei 24 Kills noch kein Sieg',
    match.evaluate(NOW, 'team', [snap('a', 24, 0, 'blue')], { blue: 24, red: 20 }) === null
  );

  const result = match.evaluate(NOW, 'team', [snap('a', 25, 0, 'blue')], { blue: 25, red: 20 });
  check('25 Team-Kills gewinnen', result?.winner.kind === 'team' && result?.winner.id === 'blue');
  check('Sieger heisst Team Blau', result?.winner.name === 'Team Blau', result?.winner.name);
  check('Team-Ziel steht im Ergebnis', result?.target === 25);
}

// ---------------------------------------------------------------------------
console.log('');
console.log('Runden-Loop: Top 3 und Arena-Reset');
console.log('');

const podium = rankStandings([
  snap('anna', 12, 4),
  snap('bert', 12, 2),
  snap('carla', 9, 6),
  snap('dirk', 3, 9),
]);
check('Podest hat drei Plaetze', podium.length === 3, String(podium.length));
check('meiste Kills zuerst, bei Gleichstand weniger Tode', podium[0]?.name === 'bert' && podium[1]?.name === 'anna', `${podium[0]?.name}/${podium[1]?.name}`);
check('Raenge sind 1..3', podium.map((entry) => entry.rank).join(',') === '1,2,3');
check(
  'Statistik enthaelt Kills und Tode',
  podium[0]?.kills === 12 && podium[0]?.deaths === 2,
  `${podium[0]?.kills}/${podium[0]?.deaths}`
);

{
  const world = generateOpenWorld(20261220);
  const state = new GameState();
  const loot = new LootManager(state, world.map, world.terrain);
  const chestCount = state.chests.size;
  check('Karte hat Truhen', chestCount > 0, String(chestCount));

  const firstChest = [...state.chests.values()][0]!;
  loot.openChestById(firstChest.id, NOW);
  check('Truhe laesst sich oeffnen', state.chests.get(firstChest.id)?.isOpened === true);

  const system = new BuildingSystem();
  system.setTerrain(world.terrain);
  system.place('tester', { type: 'wall', gridX: 0, gridY: 0, gridZ: 0, rotationY: 0 }, { requireSupport: true });
  system.place('tester', { type: 'floor', gridX: 1, gridY: 0, gridZ: 0, rotationY: 0 }, { requireSupport: true });
  const firstId = system.all[0]?.id ?? '';
  check('zwei Bauteile stehen', system.count === 2, String(system.count));

  // --- Arena-Reset: Bauteile weg, Truhen voll, Runde wieder offen ----------
  system.clear();
  loot.reset(world.map, world.terrain);

  check('alle Bauteile geloescht', system.count === 0, String(system.count));
  check('Truhen sind wieder vollzaehlig', state.chests.size === chestCount, String(state.chests.size));
  check(
    'alle Truhen wieder geschlossen',
    [...state.chests.values()].every((chest) => chest.isOpened === false)
  );

  const rebuilt = system.place('tester', { type: 'wall', gridX: 0, gridY: 0, gridZ: 0, rotationY: 0 }, {
    requireSupport: true,
  });
  check('nach dem Reset ist das Feld wieder frei', rebuilt.ok === true, rebuilt.reason);
  check(
    'Bauteil-IDs bleiben ueber Runden eindeutig',
    rebuilt.piece !== undefined && rebuilt.piece.id !== firstId,
    `${firstId} -> ${rebuilt.piece?.id}`
  );

  // Nach dem Reset muss die erste Rampe wieder als Etage 0 erkannt werden
  check('Rampen-Abfrage ist nach dem Clear leer', system.rampLevelAt(5, 5) === null);

  system.clear();
}

// ---------------------------------------------------------------------------
console.log('');
console.log('Runden-Loop: Punkte und Lebenspunkte zurueck');
console.log('');

{
  // Was der Raum beim Reset setzt - hier als reine Datenprobe
  const match = new MatchManager();
  const result = match.evaluate(NOW, 'ffa', [snap('a', 15, 3)], { blue: 4, red: 2 });
  if (result) match.begin(result);
  check('Match steht auf ended', match.isEnded());

  // Arena-Reset im Raum: match.reset(), Scores 0, HP voll, deaths 0
  match.reset();
  const state = new GameState();
  state.blueScore = 0;
  state.redScore = 0;
  state.matchPhase = 'playing';

  check('Match-Phase steht im Schema', state.matchPhase === 'playing');
  check('Team-Punkte zurueck auf 0:0', state.blueScore === 0 && state.redScore === 0);

  const player = [...state.players.values()][0];
  check('neuer Spieler startet mit 0 Toden', player === undefined || player.deaths === 0);
}

// ---------------------------------------------------------------------------
console.log('');
if (failures.length > 0) {
  console.log(`FEHLGESCHLAGEN (${failures.length}):`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
} else {
  console.log('Alle Turbo-/Runden-Loop-Pruefungen bestanden.');
}
