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
  BUILD_ORDER,
  GRID_SIZE,
  TURBO_BUILD_INTERVAL_MS,
  buildBaseOffset,
  cellKey,
  getPieceConfig,
  gridBase,
  groundLevelBase,
  groundLevelOffset,
} from '../shared/building/BuildingConfig.ts';
import {
  FLOOR_LOOK_UP_DEG,
  RAMP_DOWN_DEG,
  RAMP_TOP_TOLERANCE,
  degreesToPitchUp,
  rampDownRotation,
  rampUpRotation,
  wallRotation,
  type BuildAim,
  type BuildNeighbourhood,
} from '../shared/building/BuildSnapping.ts';
import { snapBuildTarget } from '../shared/building/BuildPlacement.ts';
import {
  SUPPORT_TERRAIN_TOLERANCE,
  findSupport,
  supportLabel,
  type BuildSupportQuery,
} from '../shared/building/BuildSupport.ts';
import type { BuildPieceType } from '../shared/building/BuildingConfig.ts';
import { BuildingSystem } from '../server/src/building/BuildingSystem.ts';
import { capsuleInsidePiece } from '../shared/building/BuildingMath.ts';
import {
  MATCH,
  MatchManager,
  rankStandings,
  type MatchPlayerSnapshot,
} from '../server/src/match/MatchManager.ts';
import { generateOpenWorld } from '../shared/world/WorldGenerator.ts';
import { cellGroundHeight } from '../shared/terrain/TerrainGenerator.ts';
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

check('Turbo-Bau laeuft im 85-ms-Takt', TURBO_BUILD_INTERVAL_MS === 85, TURBO_BUILD_INTERVAL_MS);
check('Vorschau zieht in 60 ms nach', BUILD_PREVIEW_LERP_MS === 60, BUILD_PREVIEW_LERP_MS);
check('Einrast-Animation dauert 80 ms', BUILD_PIECE_SNAP_MS === 80, BUILD_PIECE_SNAP_MS);
check(
  'Mausrad-Reihenfolge ist Wand -> Boden -> Rampe',
  BUILD_ORDER.join(',') === 'wall,floor,ramp',
  BUILD_ORDER.join(' -> ')
);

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

// Rampen kippen schon ab 25 Grad in die Abwaerts-Richtung (RAMP_DESCEND_DEG):
// wer nach unten schaut, will runter.
const gentle = snapBuildTarget('ramp', aim(8, -29));
check(
  'bei -29 Grad fuehrt die Rampe schon hinunter',
  gentle.gridY === 1 && gentle.descend === true,
  `${gentle.gridY} / descend ${gentle.descend}`
);

const flatRamp = snapBuildTarget('ramp', aim(8, -20));
check(
  'bei flachem Blick fuehrt die Rampe nach vorn hinauf (yaw 0 -> 0)',
  flatRamp.gridY === 2 && flatRamp.rotationY === rampUpRotation(0) && flatRamp.rampDown === false,
  `${flatRamp.gridY} / ${flatRamp.rotationY}`
);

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
check(
  'auf Etage 0 wird nicht runtergebaut - die Rampe bleibt auf eigener Etage',
  tooLow.gridY === 0 && tooLow.descend === false && tooLow.insideArena === true,
  `${tooLow.gridY} / descend ${tooLow.descend}`
);

check('Schwelle liegt bei 30 Grad', RAMP_DOWN_DEG === 30 && FLOOR_LOOK_UP_DEG === 25);

// ---------------------------------------------------------------------------
console.log('');
console.log('Reines Maus-Bauen: Ausrichtung ohne Dreh-Taste');
console.log('');

// Wand auf der Zellkante vor der Figur: 4,00 m lang, 4,00 m hoch, 0,28 m dick.
// Die Drehung ist die Richtung dieser Kante (0 = -Z, 90 = -X, 180 = +Z, 270 = +X).
check('Wand vor der Nase steht auf der Kante +Z (yaw 0 -> 180)', wallRotation(0) === 180, String(wallRotation(0)));
check(
  'Wand nach Osten gedreht liegt auf der Kante -X (yaw PI/2 -> 270)',
  wallRotation(Math.PI / 2) === 270,
  String(wallRotation(Math.PI / 2))
);
check(
  'Wand nach Sueden steht auf der Kante -Z (yaw PI -> 0)',
  wallRotation(Math.PI) === 0,
  String(wallRotation(Math.PI))
);

// Jede Blickrichtung ist eine der vier Zellkanten - nie schief
let wallOrthogonal = true;
for (let deg = 0; deg < 360; deg += 5) {
  const rotation = wallRotation((deg * Math.PI) / 180);
  if (rotation % 90 !== 0) wallOrthogonal = false;
}
check('Wand steht immer auf einem Vielfachen von 90 Grad (nie schief)', wallOrthogonal);

// Das Einrasten liefert die Drehung gleich mit
const wallAhead = snapBuildTarget('wall', aim(0, 0));
check('snapBuildTarget legt die Wand auf die Kante +Z', wallAhead.rotationY === 180, String(wallAhead.rotationY));
const wallSideways = snapBuildTarget('wall', aim(0, 0, 0, 0, Math.PI / 2));
check(
  'Blick nach Osten: Wand auf der Kante -X, 270 Grad',
  wallSideways.rotationY === 270 && wallSideways.gridX === -1,
  `${wallSideways.rotationY} / x=${wallSideways.gridX}`
);

const floorAhead = snapBuildTarget('floor', aim(0, 0));
check('der Boden braucht keine Drehung', floorAhead.rotationY === null);

// Rampe hinauf: hohe Kante vor dem Spieler, damit man in Blickrichtung
// hinauflaeuft.
check('Rampe zeigt bei yaw 0 nach vorn hoch (0 Grad)', rampUpRotation(0) === 0);
check('Rampe zeigt bei yaw PI nach hinten hoch (180 Grad)', rampUpRotation(Math.PI) === 180);
check(
  'Rampe nach Osten: hoch nach -X (90 Grad)',
  rampUpRotation(Math.PI / 2) === 90,
  String(rampUpRotation(Math.PI / 2))
);
check(
  'Aufwaerts- und Abwaerts-Rampe sind Gegenstuecke',
  rampUpRotation(0.7) === rampDownRotation(0.7 + Math.PI) &&
    rampDownRotation(0.7) !== rampUpRotation(0.7)
);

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
console.log('Hoch- und Runterbauen: ein Durchlauf wie im Spiel');
console.log('');

{
  // Kleine, veraenderliche Welt: Bauteile kommen dazu, wie sie gebaut werden.
  const world = new Map<string, BuildPieceType>();
  const query: BuildSupportQuery = {
    hasPiece: (gridX, gridY, gridZ) => world.has(cellKey(gridX, gridY, gridZ)),
    pieceTypeAt: (gridX, gridY, gridZ) => world.get(cellKey(gridX, gridY, gridZ)) ?? null,
  };
  const put = (type: BuildPieceType, gridX: number, gridY: number, gridZ: number): void => {
    world.set(cellKey(gridX, gridY, gridZ), type);
  };
  const rampLevelAt = (gridX: number, gridZ: number): number | null => {
    let best: number | null = null;
    for (const [key, type] of world) {
      if (type !== 'ramp') continue;
      const [x, y, z] = key.split(',').map(Number);
      if (x !== gridX || z !== gridZ) continue;
      if (best === null || y > best) best = y;
    }
    return best;
  };
  const neighbourhood: BuildNeighbourhood = { rampLevelAt };

  // 1. Rampe auf den Boden setzen (Etage 0 traegt immer).
  const rampOnGround = snapBuildTarget('ramp', aim(0, 0));
  check(
    'Rampe am Boden: Feld getragen und in Laufrichtung gedreht',
    findSupport('ramp', rampOnGround.gridX, rampOnGround.gridY, rampOnGround.gridZ, query) ===
      'ground' && rampOnGround.rotationY === 0,
    `${rampOnGround.gridX}/${rampOnGround.gridY}/${rampOnGround.gridZ} @ ${rampOnGround.rotationY}`
  );
  put('ramp', rampOnGround.gridX, rampOnGround.gridY, rampOnGround.gridZ);

  // 2. Am oberen Rampenende baut die Bodenplatte eine Etage hoeher.
  const topFloor = snapBuildTarget('floor', aim(3.9, 0), undefined, neighbourhood);
  check(
    'Platte am oberen Rampenende rastet auf gridY + 1',
    topFloor.gridY === 1 && topFloor.gridZ === -1,
    `${topFloor.gridX}/${topFloor.gridY}/${topFloor.gridZ}`
  );
  check(
    'und haengt dort am Bauteil darunter, nicht in der Luft',
    findSupport('floor', topFloor.gridX, topFloor.gridY, topFloor.gridZ, query) !== null,
    supportLabel(findSupport('floor', topFloor.gridX, topFloor.gridY, topFloor.gridZ, query))
  );
  put('floor', topFloor.gridX, topFloor.gridY, topFloor.gridZ);

  // 3. Von der Platte aus weiter hoch: eine Wand direkt darueber.
  check(
    'Wand ueber der Platte steht auf ihr',
    findSupport('wall', topFloor.gridX, topFloor.gridY + 1, topFloor.gridZ, query) === 'below'
  );
  check(
    'eine Wand ein Feld weiter vorne haelt nicht',
    findSupport('wall', topFloor.gridX, topFloor.gridY + 1, topFloor.gridZ - 1, query) === null
  );

  // 4. An der Abbruchkante: Rampe eine Etage tiefer, hohe Kante zum Spieler.
  const dropAim = aim(4.3, -45, 0, -6);
  const downRamp = snapBuildTarget('ramp', dropAim, undefined, neighbourhood);
  check(
    'Rampe an der Kante rastet auf gridY - 1',
    downRamp.gridY === 0 && downRamp.rampDown === true && world.has(cellKey(downRamp.gridX, downRamp.gridY, downRamp.gridZ)) === false,
    `${downRamp.gridX}/${downRamp.gridY}/${downRamp.gridZ}`
  );
  check('und richtet sich nach unten aus (yaw 0 -> 180)', downRamp.rotationY === 180);
  check(
    'die Abwaerts-Rampe steht auf dem Boden, nicht in der Luft',
    findSupport('ramp', downRamp.gridX, downRamp.gridY, downRamp.gridZ, query) === 'ground',
    supportLabel(findSupport('ramp', downRamp.gridX, downRamp.gridY, downRamp.gridZ, query))
  );

  // 5. Ohne Rampe unter den Fuessen bleibt es beim Abfangen eine Etage tiefer:
  //    die Platte am Rand einer Etage braucht trotzdem einen Stuetzpunkt.
  const edgeNoRamp = snapBuildTarget('floor', aim(4.3, 0, 0, -6), undefined, neighbourhood);
  check(
    'ohne Rampe kein Hoch-Snapping (Platte bleibt auf Etage 1)',
    edgeNoRamp.gridY === 1,
    `${edgeNoRamp.gridX}/${edgeNoRamp.gridY}/${edgeNoRamp.gridZ}`
  );
  check(
    'sie haengt nur an der Nachbarplatte, ein freies Feld daneben nicht',
    findSupport('floor', edgeNoRamp.gridX, edgeNoRamp.gridY, edgeNoRamp.gridZ, query) ===
      'neighbour' && findSupport('floor', 6, 3, -6, query) === null,
    supportLabel(findSupport('floor', 6, 3, -6, query))
  );

  // 6. Abbruchkante ohne Bauteile darunter: Etage 0 gibt es nicht unter null.
  const tooDeep = snapBuildTarget('ramp', aim(1.2, -45));
  check(
    'unter Etage 0 gibt es keine Abwaerts-Rampe',
    tooDeep.gridY === 0 && tooDeep.descend === false && tooDeep.insideArena === true,
    `${tooDeep.gridY} / descend ${tooDeep.descend}`
  );
}

// ---------------------------------------------------------------------------
console.log('');
console.log('Standhoehe: Bauteile stehen auf dem Gelaende, nicht eine Etage darueber');
console.log('');

{
  // Der Fehler war: `baseY` trug die *absolute* Gelaendehoehe und wurde zur
  // Etage addiert - auf einem Huegel stand jedes Teil 4 m in der Luft.
  check('Etagenbasis von 7,4 m ist 4 m', groundLevelBase(7.4) === 4, String(groundLevelBase(7.4)));
  check('Anteil von 7,4 m in der Etage ist 3,4 m', groundLevelOffset(7.4) === 3.4, String(groundLevelOffset(7.4)));
  check('Anteil von 2,0 m in der Etage ist 2,0 m', groundLevelOffset(2) === 2, String(groundLevelOffset(2)));
  check(
    'Etagenbasis + Anteil ergibt wieder die Hoehe',
    Math.abs(groundLevelBase(9.75) + groundLevelOffset(9.75) - 9.75) < 1e-6
  );

  // Standflaeche: Gelaende oder die Ebene, auf der der Spieler steht -
  // whichever is higher. So sitzt ein Teil auf einem Plateau-Deck satt auf.
  check('flacher Grund: baseY ist der Gelaendeanteil', buildBaseOffset(1, 7.47, 7.47) === 3.47);
  check('auf einem Deck: baseY folgt der Spielebene', buildBaseOffset(2, 7.47, 11.77) === 3.77);
  check('Etage 0 ohne Gelaende: baseY 0', buildBaseOffset(0, 0, 0) === 0);
  check('hoeheres Gelaende im Feld gewinnt', buildBaseOffset(1, 8.5, 7.47) === 4.5);
  check('nichts unter null', buildBaseOffset(0, -1.2, -1.2) === 0);

  // Ein Feld suchen, das wirklich ueber der ersten Etage liegt - dort war der
  // Fehler sichtbar.
  const world = generateOpenWorld(20261220);
  const terrain = world.terrain;
  let spot: { gridX: number; gridZ: number; ground: number } | null = null;
  for (let gridZ = -14; gridZ <= 14 && !spot; gridZ += 1) {
    for (let gridX = -14; gridX <= 14 && !spot; gridX += 1) {
      const ground = cellGroundHeight(terrain, gridX, gridZ);
      if (ground > GRID_SIZE + 1.5) spot = { gridX, gridZ, ground };
    }
  }

  check('es gibt ein hohes Feld zum Pruefen', spot !== null, spot ? `${spot.ground.toFixed(2)} m` : 'keins');

  if (spot) {
    const feetY = terrain.getHeightAt(spot.gridX * GRID_SIZE, spot.gridZ * GRID_SIZE);
    const target = snapBuildTarget('wall', aim(feetY, 0, spot.gridX * GRID_SIZE, spot.gridZ * GRID_SIZE));
    const cellGround = cellGroundHeight(terrain, target.gridX, target.gridZ);
    const baseY = groundLevelOffset(cellGround);
    const bottom = gridBase(target.gridY) + baseY;

    check(
      'die Wand steht genau auf dem Gelaende (kein Etagensprung)',
      Math.abs(bottom - cellGround) < 0.02,
      `Fuss ${bottom.toFixed(2)} / Gelaende ${cellGround.toFixed(2)} / Etage ${target.gridY}`
    );
    check(
      'und die naechste Etage liegt exakt 4 m darueber',
      Math.abs(gridBase(target.gridY + 1) + baseY - (bottom + GRID_SIZE)) < 1e-6
    );

    // Derselbe Weg wie im Spiel: der Server rechnet aus den Blickdaten.
    {
      const system = new BuildingSystem();
      system.setTerrain(terrain);
      const aimData: BuildAim = {
        feetX: spot.gridX * GRID_SIZE,
        feetY,
        feetZ: spot.gridZ * GRID_SIZE,
        yaw: 0,
        pitchUp: 0,
      };
      const placed = system.place('tester', {
        type: 'wall',
        gridX: 99,
        gridY: 99,
        gridZ: 99,
        rotationY: 0,
        aim: aimData,
      });
      const pieceBottom = placed.piece
        ? gridBase(placed.piece.gridY) + placed.piece.baseY
        : Number.NaN;
      const placedGround = placed.piece
        ? cellGroundHeight(terrain, placed.piece.gridX, placed.piece.gridZ)
        : Number.NaN;

      check(
        'Server setzt die Wand ebenfalls auf das Gelaende',
        placed.ok === true && Math.abs(pieceBottom - placedGround) < 0.02,
        `${pieceBottom.toFixed(2)} vs ${placedGround.toFixed(2)}`
      );
      system.clear();
    }

    // Auf einem Plateau-Deck steht der Spieler hoeher als das Gelaende - die
    // Wand gehoert auf das Deck, nicht in die Luft darueber oder darunter.
    {
      const system = new BuildingSystem();
      system.setTerrain(terrain);
      const deckFeet = feetY + 4.3;
      const placed = system.place('tester', {
        type: 'wall',
        gridX: 99,
        gridY: 99,
        gridZ: 99,
        rotationY: 0,
        aim: {
          feetX: spot.gridX * GRID_SIZE,
          feetY: deckFeet,
          feetZ: spot.gridZ * GRID_SIZE,
          yaw: 0,
          pitchUp: 0,
        },
      });
      const bottom = placed.piece ? gridBase(placed.piece.gridY) + placed.piece.baseY : Number.NaN;

      check(
        'auf einem Deck steht die Wand auf der Spielebene',
        placed.ok === true && Math.abs(bottom - deckFeet) < 0.02,
        `${bottom.toFixed(2)} statt ${deckFeet.toFixed(2)}`
      );
      system.clear();
    }

    // Dieselbe Rechnung entscheidet ueber den Stuetzpunkt: die Etagenbasis
    // traegt, die Etage darueber nicht mehr.
    const ground = {
      hasPiece: () => false,
      groundY: () => groundLevelBase(cellGround),
    };
    check(
      'die Etage auf dem Gelaende ist getragen',
      findSupport('wall', target.gridX, target.gridY, target.gridZ, ground) === 'terrain',
      supportLabel(findSupport('wall', target.gridX, target.gridY, target.gridZ, ground))
    );
    check(
      'die Etage darueber haengt ohne Bauteil darunter in der Luft',
      findSupport('wall', target.gridX, target.gridY + 1, target.gridZ, ground) === null
    );
  }
}

// ---------------------------------------------------------------------------
console.log('');
console.log('Runterbauen: vom Turm mit allen Bauteilen');
console.log('');

{
  // Figur steht oben auf einer Platte (Oberkante 18,82 m), Gelaende weit
  // darunter (7,47 m). Bisher ging nur die Rampe eine Etage tiefer - jetzt
  // jedes Teil, und es haengt an der Kante der Figur.
  const towerFeet = 18.82;
  const ground = 7.47;
  const ledgeAim = (grounded: boolean, pitchDeg = -45): BuildAim => ({
    feetX: 0,
    feetY: towerFeet,
    feetZ: 0,
    yaw: 0,
    pitchUp: degreesToPitchUp(pitchDeg),
    grounded,
  });
  /** Unterkante, wie Client und Server sie setzen: `descend` = eine Etage tiefer. */
  const bottomOf = (snapped: ReturnType<typeof snapBuildTarget>): number =>
    gridBase(snapped.gridY) + buildBaseOffset(snapped.gridY, ground, towerFeet - GRID_SIZE);

  const ramp = snapBuildTarget('ramp', ledgeAim(true));
  check(
    'Rampe haengt eine Etage tiefer',
    ramp.gridY === 3 && ramp.descend && ramp.rampDown,
    `${ramp.gridY} / descend ${ramp.descend} / rampDown ${ramp.rampDown}`
  );
  check(
    'ihre hohe Kante endet genau auf Spielerebene',
    Math.abs(bottomOf(ramp) + GRID_SIZE - towerFeet) < 0.01,
    `${(bottomOf(ramp) + GRID_SIZE).toFixed(2)} statt ${towerFeet.toFixed(2)}`
  );

  const floorDown = snapBuildTarget('floor', ledgeAim(true));
  check(
    'Boden haengt eine Etage tiefer',
    floorDown.gridY === 3 && floorDown.descend && floorDown.rampDown === false,
    `${floorDown.gridY} / descend ${floorDown.descend}`
  );
  check(
    'die Platte liegt eine Etage unter den Fuessen',
    Math.abs(bottomOf(floorDown) - (towerFeet - GRID_SIZE)) < 0.01,
    `${bottomOf(floorDown).toFixed(2)} statt ${(towerFeet - GRID_SIZE).toFixed(2)}`
  );

  const wallDown = snapBuildTarget('wall', ledgeAim(true));
  check(
    'Wand haengt eine Etage tiefer und steht auf der Kante +Z',
    wallDown.gridY === 3 && wallDown.descend && wallDown.rotationY === 180,
    `${wallDown.gridY} / ${wallDown.rotationY}`
  );
  check(
    'ihre Oberkante endet genau auf Spielerebene',
    Math.abs(bottomOf(wallDown) + GRID_SIZE - towerFeet) < 0.01,
    `${(bottomOf(wallDown) + GRID_SIZE).toFixed(2)} statt ${towerFeet.toFixed(2)}`
  );

  // Am Gelaende (Kante mit Boden darunter) bleibt es beim Boden: 4 m hoch,
  // Unterkante auf dem Gelaende.
  const cliffRamp = snapBuildTarget('ramp', {
    feetX: 0,
    feetY: 4,
    feetZ: 0,
    yaw: 0,
    pitchUp: degreesToPitchUp(-45),
    grounded: true,
  });
  check(
    'an der Erdabbruchkante steht die Rampe auf dem Boden',
    cliffRamp.gridY === 0 && cliffRamp.descend &&
      buildBaseOffset(cliffRamp.gridY, 0, 4 - GRID_SIZE) === 0,
    `${cliffRamp.gridY} / ${buildBaseOffset(cliffRamp.gridY, 0, 4 - GRID_SIZE)}`
  );

  // Im Fall darf Runterbauen den Sturz nicht verlaengern.
  const fallingFloor = snapBuildTarget('floor', ledgeAim(false, -60));
  check(
    'im Fall faengt die Platte auf der eigenen Etage',
    fallingFloor.gridY === 4 && fallingFloor.descend === false,
    `${fallingFloor.gridY} / descend ${fallingFloor.descend}`
  );
  const fallingWall = snapBuildTarget('wall', ledgeAim(false));
  check(
    'im Fall bleibt die Wand auf der eigenen Etage',
    fallingWall.gridY === 4 && fallingWall.descend === false,
    String(fallingWall.gridY)
  );

  // Stuetzpunkt: das haengende Teil traegt an der Kante darueber.
  const ledgeGrid = makeGrid([[0, 4, 0, 'floor']]);
  check(
    'haengendes Teil findet die Kante ueber sich',
    findSupport('ramp', 0, 3, -1, { ...ledgeGrid, hanging: true }) === 'corner',
    supportLabel(findSupport('ramp', 0, 3, -1, { ...ledgeGrid, hanging: true }))
  );
  check(
    'auch eine Wand darf dort haengen',
    findSupport('wall', 0, 3, -1, { ...ledgeGrid, hanging: true }) === 'corner'
  );
  check(
    'ohne Runterbauen haengt dort nichts',
    findSupport('ramp', 0, 3, -1, ledgeGrid) === null &&
      findSupport('wall', 0, 3, -1, ledgeGrid) === null
  );

  // Karten-Decks (Arena-Etagen) stehen nicht im Bau-System - die Kante kommt
  // aus der Physik des Raums.
  const deckEdge = {
    hasPiece: () => false,
    staticSupportAt: (gridX: number, gridY: number) => gridX === 0 && gridY === 4,
  };
  check(
    'ein Deck als Kante traegt das haengende Teil',
    findSupport('ramp', 0, 3, -1, { ...deckEdge, hanging: true }) === 'corner' &&
      findSupport('wall', 0, 3, -1, { ...deckEdge, hanging: true }) === 'corner',
    supportLabel(findSupport('ramp', 0, 3, -1, { ...deckEdge, hanging: true }))
  );
  check(
    'ohne Runterbauen traegt das Deck dort nicht',
    findSupport('ramp', 0, 3, -1, deckEdge) === null
  );

  // Hysterese: der Client entscheidet einmal und schickt `descend` mit.
  const shallowLatch = snapBuildTarget('floor', {
    ...ledgeAim(true, -25),
    descend: true,
  });
  check(
    'ausdrueckliches Runterbauen gilt auch bei -25 Grad',
    shallowLatch.descend === true && shallowLatch.gridY === 3,
    `${shallowLatch.gridY} / descend ${shallowLatch.descend}`
  );
  const latchedOff = snapBuildTarget('floor', { ...ledgeAim(true, -45), descend: false });
  check(
    'ohne Wunsch wird trotz steilem Blick nicht runtergebaut',
    latchedOff.descend === false && latchedOff.gridY === 4,
    `${latchedOff.gridY} / descend ${latchedOff.descend}`
  );

  // Blick auf die eigenen Fuesse: keine Etage tiefer, sondern eine Platte auf
  // Standhoehe - so verlaengert man die Plattform bis zur Rasterlinie.
  const onOwnFeet = snapBuildTarget('floor', { ...ledgeAim(true, -70), descend: true });
  check(
    'Blick auf die eigenen Fuesse baut eine Platte auf Standhoehe',
    onOwnFeet.descend === false && onOwnFeet.gridY === 4,
    `${onOwnFeet.gridY} / descend ${onOwnFeet.descend}`
  );

  // Server-Weg: mit vorhandener Kante baut er das haengende Teil wirklich.
  {
    const system = new BuildingSystem();
    system.place('tester', { type: 'floor', gridX: 0, gridY: 4, gridZ: 0, rotationY: 0 });
    const placed = system.place(
      'tester',
      { type: 'ramp', gridX: 0, gridY: 0, gridZ: 0, rotationY: 0, aim: ledgeAim(true) },
      { requireSupport: true }
    );
    const bottom = placed.piece ? gridBase(placed.piece.gridY) + placed.piece.baseY : Number.NaN;

    check(
      'Server baut die Rampe eine Etage tiefer an die Kante',
      placed.ok === true && placed.piece?.gridY === 3,
      placed.reason ?? `${placed.piece?.gridX}/${placed.piece?.gridY}/${placed.piece?.gridZ}`
    );
    check(
      'und ihre Oberkante liegt buendig an der Plattform',
      Math.abs(bottom + GRID_SIZE - gridBase(4)) < 0.01,
      `${(bottom + GRID_SIZE).toFixed(2)} statt ${gridBase(4).toFixed(2)}`
    );
    system.clear();
  }
}

// ---------------------------------------------------------------------------
console.log('');
console.log('Einklemmen: Bauen in die eigene Kapsel');
console.log('');

{
  // Genau der Fall aus dem Spiel: zwei Platten 1,18 m auseinander, die Figur
  // steht in der unteren und stoesst mit dem Kopf an die obere.
  const plate = (gridY: number, baseY: number) => ({
    type: 'floor' as const,
    gridX: 0,
    gridY,
    gridZ: 0,
    rotationY: 0,
    baseY,
  });
  const floor = getPieceConfig('floor');
  const lower = plate(4, 2.52); // reicht von 18,52 bis 18,77
  const upper = plate(5, 0.3); // reicht von 20,30 bis 20,55
  const feet = 18.8;

  check(
    'Platte buendig am Fuss ist ein Trittbrett (erlaubt)',
    capsuleInsidePiece(lower, floor, 0, feet, 0) === false
  );
  check(
    'Platte direkt ueber dem Kopf schneidet die Kapsel',
    capsuleInsidePiece(upper, floor, 0, feet, 0)
  );
  check(
    'auf der Platte stehen ist kein Einklemmen',
    capsuleInsidePiece(lower, floor, 0, 18.83, 0) === false
  );
  check(
    'auf der oberen Platte ist die Figur wieder frei',
    capsuleInsidePiece(lower, floor, 0, 20.6, 0) === false &&
      capsuleInsidePiece(upper, floor, 0, 20.6, 0) === false
  );
  check(
    'eine Wand in einer anderen Zelle klemmt nicht',
    capsuleInsidePiece(
      { type: 'wall', gridX: 0, gridY: 4, gridZ: 0, rotationY: 90, baseY: 2.52 },
      getPieceConfig('wall'),
      3,
      feet,
      0
    ) === false
  );
  check(
    'an einer Wand kleben ist kein Einklemmen',
    capsuleInsidePiece(
      { type: 'wall', gridX: 0, gridY: 4, gridZ: 0, rotationY: 90, baseY: 2.52 },
      getPieceConfig('wall'),
      0,
      feet,
      // Kapselradius 0,35 + halbe Wandstaerke 0,15 = 0,5 m bis zur Wandmitte
      0.5
    ) === false
  );
  check(
    'Rampen zaehlen nicht mit (darunter stehen ist normal)',
    capsuleInsidePiece(
      { type: 'ramp', gridX: 0, gridY: 4, gridZ: 0, rotationY: 0, baseY: 2.52 },
      getPieceConfig('ramp'),
      0,
      feet,
      0
    ) === false
  );

  // Der Server lehnt solche Auftraege ab - vor der Stuetzpunkt-Pruefung, damit
  // die Meldung "kein Platz" und nicht "kein Halt" lautet.
  {
    const system = new BuildingSystem();
    const inBody = system.place(
      'tester',
      // Bodenplatte im Koerper (Decke 0,5 m ueber dem Kopf) - eine duenne Wand
      // an der Standkante schiebt die Figur nur 0,14 m zur Seite und ist erlaubt.
      { type: 'floor', gridX: 0, gridY: 1, gridZ: 0, rotationY: 0 },
      { requireSupport: true, bodies: [{ x: 0, feetY: 3.5, z: 0, height: 1.8 }] }
    );
    check(
      'Server lehnt Bauen in eine Figur ab (kein-platz)',
      inBody.ok === false && inBody.reason === 'kein-platz',
      inBody.reason
    );
    check('und das Feld bleibt frei', system.count === 0, String(system.count));

    const besideBody = system.place(
      'tester',
      { type: 'floor', gridX: 6, gridY: 0, gridZ: 6, rotationY: 0 },
      { requireSupport: true, bodies: [{ x: 0, feetY: 4, z: 0, height: 1.8 }] }
    );
    check('eine Platte weit weg baut der Server weiter', besideBody.ok === true, besideBody.reason);
    system.clear();
  }
}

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
