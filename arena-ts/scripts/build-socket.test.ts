#!/usr/bin/env node
/**
 * Prueft das einheitliche Socket-System des Bauens:
 *
 * - (a) geschlossene 1x1-Box: Boden + 4 Waende auf den Zellkanten + Dach
 * - (b) drei Etagen hoch und drei Etagen runter von ungerader Hoehe (14,3 m)
 * - (c) Kanten-Snapping an Baumhaus-/Festungsdecks und Fundament am Hang
 *
 * Aufruf: pnpm test:building (laeuft zusammen mit build-snap.test.ts)
 */

import {
  FLOOR_THICKNESS,
  FOUNDATION_DEPTH,
  GRID_HEIGHT,
  GRID_SIZE,
  WALL_THICKNESS,
  gridBase,
  gridCenter,
} from '../shared/building/BuildingConfig.ts';
import { degreesToPitchUp, type BuildAim } from '../shared/building/BuildSnapping.ts';
import {
  capsuleInsidePiece,
  pieceBounds,
  pieceSurfaceHeight,
  type PlacedPiece,
} from '../shared/building/BuildingMath.ts';
import { getPieceConfig } from '../shared/building/BuildingConfig.ts';
import {
  BuildSocketGraph,
  socketsOf,
  type BuildSocket,
} from '../shared/building/BuildSocketGraph.ts';
import { solveBuildPlacement } from '../shared/building/BuildPlacementSolver.ts';
import { detectSurfaceEdge } from '../shared/building/SurfaceEdgeDetector.ts';
import { BuildingSystem } from '../server/src/building/BuildingSystem.ts';

const failures: string[] = [];

function check(label: string, condition: boolean, extra?: unknown): void {
  console.log(`[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`);
  if (!condition) failures.push(label);
}

function near(actual: number, expected: number, tolerance = 0.001): boolean {
  return Math.abs(actual - expected) <= tolerance;
}

const DEG = Math.PI / 180;

function aim(feetX: number, feetY: number, feetZ: number, yawDeg: number, pitchDeg: number): BuildAim {
  return {
    feetX,
    feetY,
    feetZ,
    yaw: yawDeg * DEG,
    pitchUp: degreesToPitchUp(pitchDeg),
    grounded: true,
  };
}

/** Welt der Tests: Bauteile aus dem BuildingSystem als Socket-Graph. */
function graphOf(system: BuildingSystem): BuildSocketGraph {
  return new BuildSocketGraph((gridX, gridY, gridZ) => {
    const piece = system.pieceAtCell(gridX, gridY, gridZ);
    if (!piece) return null;
    const placed: PlacedPiece = {
      type: piece.type,
      gridX: piece.gridX,
      gridY: piece.gridY,
      gridZ: piece.gridZ,
      rotationY: piece.rotationY,
      baseY: piece.baseY,
    };
    return placed;
  });
}

function socketByRole(sockets: BuildSocket[], role: BuildSocket['role']): BuildSocket | undefined {
  return sockets.find((entry) => entry.role === role);
}

// ---------------------------------------------------------------------------
console.log('Socket-System: Geometrie einer 4 x 4 x 4 m-Zelle');
console.log('');

{
  const floor = socketsOf({ type: 'floor', gridX: 0, gridY: 2, gridZ: 0, rotationY: 0 });
  check('Bodenplatte hat vier Kanten-Sockets', floor.length === 4, String(floor.length));
  check(
    'die Kanten liegen 2,00 m von der Zellmitte auf baseY',
    floor.every((entry) => entry.role === 'edge') &&
      floor.every((entry) => Math.abs(Math.hypot(entry.x, entry.z) - 2) < 1e-9) &&
      floor.every((entry) => entry.y === gridBase(2))
  );
  check(
    'jede Kante zeigt eine Etage tiefer',
    floor.every((entry) => entry.levelDelta === -1 && entry.baseY === 0)
  );

  const wall = socketsOf({ type: 'wall', gridX: 0, gridY: 0, gridZ: 0, rotationY: 180 });
  const roof = socketByRole(wall, 'roof');
  check('Wand traegt einen Dach-Socket', roof !== undefined);
  check(
    'Dach-Socket sitzt auf baseY + 4,00 m ueber der Wand',
    roof !== undefined && near(roof.y, GRID_HEIGHT) && near(roof.z, 2),
    roof === undefined ? '-' : `y ${roof.y} z ${roof.z}`
  );
  check(
    'Dach-Socket zeigt in die umschlossene Zelle (+1 Etage)',
    roof !== undefined && roof.step.x === 0 && roof.step.z === 1 && roof.levelDelta === 1
  );

  const ramp = socketsOf({ type: 'ramp', gridX: 0, gridY: 0, gridZ: 0, rotationY: 0 });
  const top = socketByRole(ramp, 'ramp-top');
  const bottom = socketByRole(ramp, 'ramp-bottom');
  check(
    'Rampe hat oben und unten einen Socket',
    top !== undefined && bottom !== undefined
  );
  check(
    'oberer Socket: baseY + 4,00 m, eine Zelle in Steigrichtung, +1 Etage',
    top !== undefined &&
      near(top.y, GRID_HEIGHT) &&
      near(top.z, -2) &&
      top.step.z === -1 &&
      top.levelDelta === 1,
    top === undefined ? '-' : `y ${top.y} z ${top.z} step ${top.step.z}`
  );
  check(
    'unterer Socket: baseY, eine Zelle in Fallrichtung, -1 Etage',
    bottom !== undefined && near(bottom.y, 0) && near(bottom.z, 2) && bottom.step.z === 1
  );
}

// ---------------------------------------------------------------------------
console.log('');
console.log('(a) geschlossene 1x1-Box: Boden + 4 Waende + Dach');
console.log('');

{
  const system = new BuildingSystem();
  const centre = aim(0, 0, 0, 0, 0);

  // Boden in der eigenen Zelle: Blick fast senkrecht nach unten.
  const floorAim = aim(0, 0, 0, 0, -80);
  const floor = system.place('tester', { type: 'floor', gridX: 0, gridY: 0, gridZ: 0, aim: floorAim });
  check(
    'Boden liegt in der Zelle des Spielers',
    floor.ok && floor.piece?.gridX === 0 && floor.piece?.gridY === 0 && floor.piece?.gridZ === 0,
    floor.reason ?? `${floor.piece?.gridX}/${floor.piece?.gridY}/${floor.piece?.gridZ}`
  );

  // Vier Waende: einmal in jede Himmelsrichtung, jede auf der zugewandten Kante
  // der Zelle voraus.
  const directions = [
    { yaw: 0, cell: { x: 0, z: -1 }, rotation: 180 },
    { yaw: 180, cell: { x: 0, z: 1 }, rotation: 0 },
    { yaw: 90, cell: { x: -1, z: 0 }, rotation: 270 },
    { yaw: 270, cell: { x: 1, z: 0 }, rotation: 90 },
  ];

  for (const direction of directions) {
    const result = system.place(
      'tester',
      { type: 'wall', gridX: 0, gridY: 0, gridZ: 0, aim: aim(0, 0, 0, direction.yaw, 0) },
      {
        requireSupport: true,
        playerStand: { x: 0, z: 0, feetY: 0, grounded: true },
      }
    );
    check(
      `Wand bei yaw ${direction.yaw}: Zelle ${direction.cell.x}/${direction.cell.z}, Drehung ${direction.rotation}`,
      result.ok === true &&
        result.piece?.gridX === direction.cell.x &&
        result.piece?.gridZ === direction.cell.z &&
        result.piece?.rotationY === direction.rotation,
      result.reason ??
        `${result.piece?.gridX}/${result.piece?.gridZ} r${result.piece?.rotationY}`
    );
  }

  // Dach: Blick nach oben mit gewaehlter Bodenplatte rastet am Wand-Socket ein.
  const roof = system.place(
    'tester',
    { type: 'floor', gridX: 0, gridY: 0, gridZ: 0, aim: aim(0, 0, 0, 0, 40) },
    { requireSupport: true, playerStand: { x: 0, z: 0, feetY: 0, grounded: true } }
  );
  check(
    'Dach rastet eine Etage hoeher ueber der Zelle ein',
    roof.ok === true && roof.piece?.gridY === 1 && roof.piece?.baseY === 0,
    roof.reason ?? `${roof.piece?.gridY} / baseY ${roof.piece?.baseY}`
  );
  check('die Box besteht aus sechs Bauteilen', system.count === 6, String(system.count));

  const walls = system.all.filter((piece) => piece.type === 'wall');
  const plates = system.all.filter((piece) => piece.type === 'floor');
  check('vier Waende und zwei Platten (Boden + Dach)', walls.length === 4 && plates.length === 2);

  // Dichtigkeit: Boden und Dach decken die Zelle, die Waende stehen auf den
  // Kanten und reichen vom Boden bis zur Dachunterkante.
  const floorPiece = plates.find((piece) => piece.gridY === 0);
  const roofPiece = plates.find((piece) => piece.gridY === 1);
  const floorBounds = floorPiece ? pieceBounds(floorPiece, getPieceConfig('floor')) : null;
  const roofBounds = roofPiece ? pieceBounds(roofPiece, getPieceConfig('floor')) : null;

  check(
    'Boden: 4,00 x 0,25 x 4,00 auf baseY',
    floorBounds !== null &&
      near(floorBounds.maxX - floorBounds.minX, GRID_SIZE) &&
      near(floorBounds.maxZ - floorBounds.minZ, GRID_SIZE) &&
      near(floorBounds.minY, 0) &&
      near(floorBounds.maxY - floorBounds.minY, FLOOR_THICKNESS),
    floorBounds === null ? '-' : `${floorBounds.maxY - floorBounds.minY}`
  );
  check(
    'Dach schliesst oben buendig an die Wandoberkante an',
    roofBounds !== null && near(roofBounds.minY, GRID_HEIGHT),
    roofBounds === null ? '-' : String(roofBounds.minY)
  );

  const wallChecks = walls.map((piece) => {
    const bounds = pieceBounds(piece, getPieceConfig('wall'));
    const thicknessX = bounds.maxX - bounds.minX;
    const thicknessZ = bounds.maxZ - bounds.minZ;
    return {
      bottom: bounds.minY,
      top: bounds.maxY,
      thin: Math.min(thicknessX, thicknessZ),
      long: Math.max(thicknessX, thicknessZ),
      // Die Wand steht genau 2,00 m neben der Zellmitte
      offset: Math.max(Math.abs((bounds.minX + bounds.maxX) / 2), Math.abs((bounds.minZ + bounds.maxZ) / 2)),
    };
  });

  check(
    'jede Wand ist 4,00 m lang, 4,00 m hoch und 0,28 m dick',
    wallChecks.every(
      (entry) =>
        near(entry.long, GRID_SIZE) && near(entry.top - entry.bottom, GRID_HEIGHT) && near(entry.thin, WALL_THICKNESS)
    ),
    wallChecks.map((entry) => `${entry.long.toFixed(2)}x${(entry.top - entry.bottom).toFixed(2)}x${entry.thin.toFixed(2)}`).join(' / ')
  );
  check(
    'jede Wand steht auf einer Zellkante (2,00 m Versatz, kein Ueberstand)',
    wallChecks.every((entry) => near(entry.offset, GRID_SIZE / 2)),
    wallChecks.map((entry) => entry.offset.toFixed(2)).join(' / ')
  );
  check(
    'kein Spalt zwischen Boden, Waenden und Dach',
    wallChecks.every((entry) => near(entry.bottom, 0) && near(entry.top, GRID_HEIGHT)) &&
      floorBounds !== null &&
      roofBounds !== null &&
      near(floorBounds.minY, 0) &&
      near(roofBounds.minY, wallChecks[0]?.top ?? -1)
  );

  // Wand an Wand: die Ecken der Box ueberlappen, es bleibt kein Loch.
  const corners = walls.map((piece) => pieceBounds(piece, getPieceConfig('wall')));
  const covered = corners.every((bounds) =>
    [-2, 2].every((side) =>
      corners.some(
        (other) =>
          other.minX <= side + 1e-6 &&
          other.maxX >= side - 1e-6 &&
          other.minZ <= side + 1e-6 &&
          other.maxZ >= side - 1e-6
      )
    )
  );
  check('alle vier Ecken sind von zwei Waenden getragen', covered);

  // Der Graph findet das Dach ueber der Zelle.
  const graph = graphOf(system);
  const roofSocket = graph.roofSocketInto(0, 1, 0);
  check(
    'der Dach-Socket zeigt auch rueckwaerts auf die Box',
    roofSocket !== null && roofSocket.baseY === 0,
    roofSocket === null ? '-' : roofSocket.role
  );

  // An der Kante stehen und bauen: die Wand liegt auf der Standlinie, ist aber
  // nur 0,28 m dick - sie klemmt die Figur nicht ein (nur Boeden tun das).
  const wallOnEdge: PlacedPiece = {
    type: 'wall',
    gridX: 0,
    gridY: 0,
    gridZ: 0,
    rotationY: 180,
    baseY: 0,
  };
  check(
    'Wand auf der Standkante blockiert die eigene Kapsel nicht',
    capsuleInsidePiece(wallOnEdge, getPieceConfig('wall'), 0, 0, 2) === false,
    'Kapsel bei z = 2 (Wandmitte z = 2)'
  );
  check(
    'Decke ueber dem Kopf bleibt gesperrt',
    capsuleInsidePiece(
      { type: 'floor', gridX: 0, gridY: 1, gridZ: 0, rotationY: 0, baseY: 0 },
      getPieceConfig('floor'),
      0,
      3.5,
      0
    ) === true
  );
}

// ---------------------------------------------------------------------------
console.log('');
console.log('Bodenplatte am oberen Rampenende: y === ramp.topY (kein Schweben)');
console.log('');

{
  /** Rampe mit Oberkante (Weltkoordinate). */
  const rampAt = (level: number, rotationY: number, baseY: number) => {
    const piece: PlacedPiece = { type: 'ramp', gridX: 0, gridY: level, gridZ: 0, rotationY, baseY };
    return { piece, topY: gridBase(level) + baseY + GRID_HEIGHT };
  };

  // Steht der Spieler auf der Rampe (egal wo), dockt die Platte am oberen
  // Socket an: Unterkante = Rampenoberkante. Geprueft fuer progress 0..0.95,
  // mit/ohne Hoehen-Offset und beide Drehungen - die Blickrundung darf hier
  // nicht mitreden.
  const cases: Array<{ progress: number; pitchDown: number; baseY: number; rotation: number }> = [];
  for (const baseY of [0, 0.7]) {
    for (const rotation of [0, 180]) {
      for (const progress of [0, 0.2, 0.45, 0.7, 0.95]) {
        for (const pitchDown of [0, 12]) cases.push({ progress, pitchDown, baseY, rotation });
      }
    }
  }

  let worst = 0;
  let failed = 0;
  for (const entry of cases) {
    const ramp = rampAt(1, entry.rotation, entry.baseY);
    const high = entry.rotation === 0 ? { x: 0, z: -1 } : { x: 0, z: 1 };
    const feetZ = high.z * (2 - entry.progress * GRID_SIZE);
    const surface = pieceSurfaceHeight(ramp.piece, 0, feetZ) ?? ramp.topY;
    const feetY = surface + 0.02;

    const placement = solveBuildPlacement({
      type: 'floor',
      aim: {
        feetX: 0,
        feetY,
        feetZ,
        yaw: 0,
        pitchUp: -entry.pitchDown * DEG,
        grounded: true,
      },
      pieceAt: (gridX, gridY, gridZ) =>
        gridX === 0 && gridY === ramp.piece.gridY && gridZ === 0 ? ramp.piece : null,
    });

    const placedFloor = { y: placement.bottom };
    const delta = Math.abs(placedFloor.y - ramp.topY);
    worst = Math.max(worst, delta);
    if (!(delta < 0.01)) {
      failed += 1;
      console.log(
        `  Luecke: progress ${entry.progress} / pitch ${entry.pitchDown} / baseY ${entry.baseY} / r${entry.rotation}`,
        `-> Platte ${placedFloor.y.toFixed(2)} statt ${ramp.topY.toFixed(2)} (socket ${placement.socket})`
      );
    }
  }

  check(
    `Platte am oberen Rampenende liegt exakt auf ramp.topY (${cases.length} Faelle, groesste Abweichung ${worst.toFixed(3)} m)`,
    failed === 0 && Math.abs(worst - 0) < 0.01,
    `${failed} Faelle daneben`
  );

  // Die geforderte Zusicherung als eigener, lesbarer Check.
  {
    const ramp = rampAt(1, 0, 0);
    const placement = solveBuildPlacement({
      type: 'floor',
      aim: aim(0, ramp.topY + 0.02, -1.2, 0, 0),
      pieceAt: (gridX, gridY, gridZ) =>
        gridX === 0 && gridY === 1 && gridZ === 0 ? ramp.piece : null,
    });
    const placedFloor = { y: placement.bottom };
    check(
      'Math.abs(placedFloor.y - ramp.topY) < 0.01',
      Math.abs(placedFloor.y - ramp.topY) < 0.01,
      `${placedFloor.y.toFixed(3)} statt ${ramp.topY.toFixed(3)} (socket ${placement.socket})`
    );
  }
}

// ---------------------------------------------------------------------------
console.log('');
console.log('(b) drei Etagen hoch und drei Etagen runter von y = 14,3 m');
console.log('');

{
  /** Deck, auf dem der Spieler steht (Kartenbauwerk, kein Bauteil). */
  const deckY = 14.3;
  const staticSupport = (gridX: number, gridY: number): boolean =>
    gridX === 0 && gridY === Math.floor(deckY / GRID_HEIGHT);

  const up = new BuildingSystem();
  const upAim = (feetX: number, feetY: number, feetZ: number): BuildAim => aim(feetX, feetY, feetZ, 0, 0);

  const storeysUp: number[] = [];
  let feetY = deckY;
  let feetZ = 0;
  let expectedBottom = deckY;

  for (let storey = 0; storey < 3; storey += 1) {
    const result = up.place(
      'tester',
      { type: 'ramp', gridX: 0, gridY: 0, gridZ: 0, aim: upAim(0, feetY, feetZ) },
      {
        requireSupport: true,
        staticSupport,
        playerStand: { x: 0, z: feetZ, feetY, grounded: true },
      }
    );
    if (!result.ok || !result.piece) {
      check(`Hochbauen Stufe ${storey + 1}`, false, result.reason);
      break;
    }

    const piece = result.piece;
    const bottom = gridBase(piece.gridY) + piece.baseY;
    const top = bottom + GRID_HEIGHT;
    storeysUp.push(piece.gridY);

    check(
      `Hochbauen Stufe ${storey + 1}: ${storey === 0 ? 'erste Rampe an der Deckkante' : 'Rampe dockt am oberen Socket an'} (Etage ${piece.gridY})`,
      piece.gridZ === -(storey + 1) && near(bottom, expectedBottom, 0.001),
      `z ${piece.gridZ} · ${bottom.toFixed(2)} statt ${expectedBottom.toFixed(2)}`
    );
    check(
      `Hochbauen Stufe ${storey + 1}: Standhoehe ${piece.baseY.toFixed(2)} m wird vererbt`,
      near(piece.baseY, 2.3),
      String(piece.baseY)
    );

    // Spieler laeuft die Rampe hinauf und steht bei 45 % der Laenge.
    const centreZ = gridCenter(piece.gridZ);
    feetZ = centreZ + 0.2;
    feetY = top - 0.55 * GRID_HEIGHT;
    expectedBottom = top;
  }

  check(
    'drei Etagen hoch: 3, 4, 5',
    storeysUp.join(',') === '3,4,5',
    storeysUp.join(',')
  );
  check('Hochbau endet 12 m ueber dem Deck', near(expectedBottom, deckY + 3 * GRID_HEIGHT, 0.01), expectedBottom.toFixed(2));

  // ---- runter ----------------------------------------------------------
  const down = new BuildingSystem();
  const downAim = (feetX: number, feetY: number, feetZ: number): BuildAim => aim(feetX, feetY, feetZ, 0, -30);

  const storeysDown: number[] = [];
  feetY = deckY;
  feetZ = 0;
  let expectedTop = 14.25;

  for (let storey = 0; storey < 3; storey += 1) {
    const result = down.place(
      'tester',
      { type: 'ramp', gridX: 0, gridY: 0, gridZ: 0, aim: downAim(0, feetY, feetZ) },
      {
        requireSupport: true,
        staticSupport,
        playerStand: { x: 0, z: feetZ, feetY, grounded: true },
      }
    );
    if (!result.ok || !result.piece) {
      check(`Runterbauen Stufe ${storey + 1}`, false, result.reason);
      break;
    }

    const piece = result.piece;
    const bottom = gridBase(piece.gridY) + piece.baseY;
    const top = bottom + GRID_HEIGHT;
    storeysDown.push(piece.gridY);

    check(
      `Runterbauen Stufe ${storey + 1}: ${storey === 0 ? 'Rampe haengt an der Deckkante' : 'Rampe dockt am unteren Socket an'} (Etage ${piece.gridY})`,
      piece.gridZ === -(storey + 1) && near(top, expectedTop, 0.001) && piece.rotationY === 180,
      `z ${piece.gridZ} · ${top.toFixed(2)} statt ${expectedTop.toFixed(2)} · r${piece.rotationY}`
    );
    check(
      `Runterbauen Stufe ${storey + 1}: Oberkante endet auf der Standhoehe`,
      near(top, storey === 0 ? 14.25 : expectedTop, 0.001),
      top.toFixed(2)
    );

    // Spieler laeuft die Rampe hinab, wieder 45 % von der hohen Kante weg.
    const centreZ = gridCenter(piece.gridZ);
    feetZ = centreZ - 0.2;
    const placed: PlacedPiece = {
      type: piece.type,
      gridX: piece.gridX,
      gridY: piece.gridY,
      gridZ: piece.gridZ,
      rotationY: piece.rotationY,
      baseY: piece.baseY,
    };
    const surface = pieceSurfaceHeight(placed, 0, feetZ);
    feetY = surface ?? bottom;
    expectedTop = bottom;
  }

  check('drei Etagen runter: 2, 1, 0', storeysDown.join(',') === '2,1,0', storeysDown.join(','));
  check(
    'Runterbau endet 12 m unter dem Deck',
    near(expectedTop, 14.25 - 3 * GRID_HEIGHT, 0.01),
    expectedTop.toFixed(2)
  );
  check(
    'alle Abwaerts-Rampen erben denselben Hoehen-Offset',
    down.all.every((piece) => near(piece.baseY, 2.25)),
    down.all.map((piece) => piece.baseY.toFixed(2)).join(' / ')
  );
}

// ---------------------------------------------------------------------------
console.log('');
console.log('Bodenplatte auf einer Mauer: y === Maueroberkante (kein Schweben)');
console.log('');

{
  for (const baseY of [0, 0.5, 1.7]) {
    for (const level of [0, 1, 2]) {
      const wallPiece: PlacedPiece = {
        type: 'wall',
        gridX: 0,
        gridY: level,
        gridZ: 0,
        rotationY: 180,
        baseY,
      };
      const wallTop = gridBase(level) + baseY + GRID_HEIGHT;
      const placement = solveBuildPlacement({
        type: 'floor',
        // Spieler steht oben auf der Mauer (an der Kante), Blick gerade.
        aim: aim(0, wallTop + 0.02, 2, 0, 0),
        pieceAt: (gridX, gridY, gridZ) =>
          gridX === 0 && gridY === level && gridZ === 0 ? wallPiece : null,
      });
      check(
        `auf Mauer Etage ${level} (baseY ${baseY}): Platte liegt auf ${wallTop.toFixed(2)} m`,
        Math.abs(placement.bottom - wallTop) < 0.01,
        `${placement.bottom.toFixed(2)} statt ${wallTop.toFixed(2)} (socket ${placement.socket})`
      );
    }
  }
}

// ---------------------------------------------------------------------------
console.log('');
console.log('(c) Kanten-Snapping an Baumhaus-/Festungsdecks und Fundament am Hang');
console.log('');

{
  // Baumhaus-Deck auf 9,7 m, Gelaende darunter auf 0 m. Die Deckkante liegt
  // auf der Rasterlinie z = -2.
  const deckY = 9.7;
  const deck = (x: number, z: number): number | null => (z >= -1.9 ? deckY : null);

  const placement = solveBuildPlacement({
    type: 'wall',
    aim: aim(0, deckY, 1.5, 0, 0),
    groundY: () => 0,
    surfaceAt: deck,
  });

  check(
    'an der Deckkante sitzt die Wand buendig auf der Standflaeche',
    near(placement.bottom, deckY) && near(placement.baseY, 1.7),
    `bottom ${placement.bottom} baseY ${placement.baseY}`
  );
  check(
    'die Wand landet auf der Kantenlinie (Etage 2, Zelle voraus)',
    placement.gridY === 2 && placement.gridZ === -1,
    `${placement.gridY}/${placement.gridZ}`
  );
  check('die Kante wird erkannt und gemeldet', placement.edge !== null && placement.edge!.found === true);
  check(
    'ein Kartenbauwerk braucht kein Fundament',
    placement.foundation === 0,
    String(placement.foundation)
  );

  // Folgeteil erbt den Offset: erste Rampe an der Deckkante, dann die Platte
  // oben am Rampen-Socket - beide mit baseY 1,70 m.
  const stack = new BuildingSystem();
  const rampUp = stack.place(
    'tester',
    { type: 'ramp', gridX: 0, gridY: 0, gridZ: 0, aim: aim(0, deckY, 1.5, 0, 0) },
    { requireSupport: true, staticSupport: () => true, playerStand: { x: 0, z: 1.5, feetY: deckY, grounded: true } }
  );
  check(
    'die erste Rampe an der Deckkante sitzt buendig (baseY 1,70 m)',
    rampUp.ok === true && near(rampUp.piece?.baseY ?? -1, 1.7) && near(
      gridBase(rampUp.piece?.gridY ?? 0) + (rampUp.piece?.baseY ?? 0),
      deckY
    ),
    rampUp.reason ?? `${rampUp.piece?.gridY} / ${rampUp.piece?.baseY}`
  );

  const landing = stack.place(
    'tester',
    { type: 'floor', gridX: 0, gridY: 0, gridZ: 0, aim: aim(0, 13.7, -3.5, 0, 0) },
    { requireSupport: true, staticSupport: () => true, playerStand: { x: 0, z: -3.5, feetY: 13.7, grounded: true } }
  );
  check(
    'die Platte am oberen Rampen-Socket erbt den Offset',
    landing.ok === true && near(landing.piece?.baseY ?? -1, 1.7),
    landing.reason ?? String(landing.piece?.baseY)
  );

  // Freies Hanggelände: 3 m Gefaelle vor der Figur -> 1,20 m Fundament.
  const slope = detectSurfaceEdge({
    feetX: 0,
    feetY: 12,
    feetZ: 0,
    yaw: 0,
    groundY: (x, z) => (z < -2 ? 9 : 12),
  });
  check(
    'die Hang-Kante liegt auf der Rasterlinie vor der Figur',
    slope.found && slope.axis === 'z' && near(slope.coordinate, -2),
    `${slope.axis} ${slope.coordinate} (drop ${slope.drop})`
  );

  const slopeWall = solveBuildPlacement({
    type: 'wall',
    aim: aim(0, 12, 0, 0, 0),
    groundY: (gridX, gridZ) => (gridZ < 0 ? 9 : 12),
  });
  check(
    'Wand am Hang bekommt den 1,20 m tiefen Fundament-Sockel',
    near(slopeWall.foundation, FOUNDATION_DEPTH),
    String(slopeWall.foundation)
  );

  const slopeFloor = solveBuildPlacement({
    type: 'floor',
    aim: aim(0, 12, 0, 0, 0),
    groundY: (gridX, gridZ) => (gridZ < 0 ? 9 : 12),
  });
  check('eine Bodenplatte ist selbst die Flaeche - kein Fundament', slopeFloor.foundation === 0);
}

// ---------------------------------------------------------------------------
console.log('');
if (failures.length > 0) {
  console.log(`FEHLGESCHLAGEN: ${failures.length}`);
  for (const failure of failures) console.log(` - ${failure}`);
  process.exit(1);
}

console.log('Alle Socket-Pruefungen bestanden.');
