#!/usr/bin/env node
/**
 * Prueft das Bau-Snapping: 3D-Blickpunkt, Etagenrundung, die Sonderfaelle beim
 * steilen Hoch-/Runterschauen, die Gleichheit von Client und Server und die
 * Naht zwischen Rampe und oberer Bodenplatte in echter Physik.
 *
 * Aufruf: pnpm test:building
 */

import {
  FLOOR_THICKNESS,
  GRID_HEIGHT,
  GRID_LIMIT_Y,
  GRID_SIZE,
  MAX_BUILD_HEIGHT,
  gridBase,
  gridCenter,
  isGridInsideArena,
} from '../shared/building/BuildingConfig.ts';
import {
  SUPPORT_OVERLAP_TOLERANCE,
  findSupport,
  supportLabel,
  supportProbePoints,
} from '../shared/building/BuildSupport.ts';
import {
  computeBuildPlacement,
  type PlacementPiece,
} from '../shared/building/BuildPlacement.ts';
import type { BuildPieceType } from '../shared/building/BuildingConfig.ts';
import {
  BUILD_AIM_DISTANCE,
  BUILD_AIM_TRUST_RADIUS,
  FLOOR_LOOK_UP_DEG,
  FLOOR_STEEP_DOWN_DEG,
  SNAP_HYSTERESIS,
  alignBuildAim,
  buildEyeHeight,
  degreesToPitchUp,
  dominantBuildDirection,
  floorLevelForAim,
  normalizeBuildAim,
  rampDownRotation,
  worldToGridHysteresis,
  type BuildAim,
} from '../shared/building/BuildSnapping.ts';
import { snapBuildTarget } from '../shared/building/BuildPlacement.ts';
import { PLAYER } from '../shared/config/GameConfig.ts';
import { PhysicsWorld } from '../shared/physics/PhysicsWorld.ts';
import { BuildingSystem } from '../server/src/building/BuildingSystem.ts';

const failures = [];

function check(label, condition, extra) {
  console.log(`[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`);
  if (!condition) failures.push(label);
}

function near(actual, expected, tolerance = 0.001) {
  return Math.abs(actual - expected) <= tolerance;
}

const DEG = Math.PI / 180;

/** Blickdaten wie sie der Client schickt (pitchUp positiv = nach oben). */
function aim(feetY, pitchDeg, feetX = 0, feetZ = 0, yaw = 0): BuildAim {
  return { feetX, feetY, feetZ, yaw, pitchUp: degreesToPitchUp(pitchDeg) };
}

const EYE = buildEyeHeight();

console.log('Bau-Snapping: 3D-Blickpunkt');
console.log('');

check('Zielpunkt liegt 3,8 m vor dem Auge', near(BUILD_AIM_DISTANCE, 3.8), String(BUILD_AIM_DISTANCE));

// Waagerechter Blick vom Boden: eine Zelle voraus, Etage 0
const groundAhead = snapBuildTarget('floor', aim(0, 0));
check('Boden vom Boden aus: eine Zelle voraus', groundAhead.gridZ === -1 && groundAhead.gridX === 0,
  `${groundAhead.gridX}/${groundAhead.gridY}/${groundAhead.gridZ}`);
check('Boden vom Boden aus: Etage 0', groundAhead.gridY === 0, String(groundAhead.gridY));
check('Zielpunkt liegt auf Augenhoehe', near(groundAhead.aimY, EYE), groundAhead.aimY.toFixed(2));

// Zielpunkt folgt der Neigung: 30 Grad nach oben
const up30 = snapBuildTarget('floor', aim(0, 30));
check('bei 30 Grad nach oben steigt der Zielpunkt',
  near(up30.aimY, EYE + BUILD_AIM_DISTANCE * Math.sin(30 * DEG), 0.01),
  up30.aimY.toFixed(2));
check('bei 30 Grad nach oben rueckt das Ziel naeher (cos)',
  near(up30.aimZ, -BUILD_AIM_DISTANCE * Math.cos(30 * DEG), 0.01),
  up30.aimZ.toFixed(2));

console.log('');
console.log('Bau-Snapping: Rampe hochlaufen');
console.log('');

// Am oberen Ende der Rampe (Fusstonne 4,0) landet die Platte auf Etage 1
for (const feetY of [3.9, 4.0, 4.1]) {
  const top = snapBuildTarget('floor', aim(feetY, 0));
  check(`am Rampenende (Fuss ${feetY}) rastet die Platte eine Etage hoeher`,
    top.gridY === 1, String(top.gridY));
}

// Auf halber Rampe: naechstgelegene Etage gewinnt
const midRamp = snapBuildTarget('floor', aim(2, 0));
check('auf halber Rampe: naechstgelegene Etage (1)', midRamp.gridY === 1, String(midRamp.gridY));

// Unterkante der Rampe: Etage 0
const rampFoot = snapBuildTarget('floor', aim(0.2, 0));
check('am Rampenfuss bleibt die Platte auf Etage 0', rampFoot.gridY === 0, String(rampFoot.gridY));

// Etagenrundung ist die reine Math.round-Formel aus der Aufgabe
const rounded = Math.round((2 + EYE) / GRID_SIZE);
check('Rundung entspricht Math.round(aimY / GRID_HEIGHT)',
  floorLevelForAim(0, 2 + EYE, 2) === rounded, String(rounded));

console.log('');
console.log('Bau-Snapping: Rampe beim Runterschauen');
console.log('');

// Blick 40 Grad nach unten auf Etage 2 (Fuesse 8,0 m): die Rampe muss eine
// Etage tiefer haengen und um 180 Grad vom Spieler weg zeigen - die Oberkante
// endet buendig auf seiner Standhoehe.
{
  const down40 = snapBuildTarget('ramp', aim(8, -40));
  check(
    'bei -40 Grad rastet die Rampe auf gridY - 1',
    down40.gridY === 1 && down40.descend === true && down40.rampDown === true,
    `${down40.gridY} / descend ${down40.descend}`
  );
  check(
    'und zeigt um 180 Grad vom Spieler weg',
    down40.rotationY === 180 && down40.rotationY === rampDownRotation(0),
    String(down40.rotationY)
  );
  check(
    'ihre Oberkante endet auf Standhoehe',
    near(GRID_SIZE * down40.gridY + GRID_SIZE, 8),
    String(GRID_SIZE * down40.gridY + GRID_SIZE)
  );

  const side40 = snapBuildTarget('ramp', aim(8, -40, 0, 0, Math.PI / 2));
  check(
    'auch seitlich gedreht zeigt sie vom Spieler weg (270 Grad, ein Feld nach -X)',
    side40.rotationY === 270 && side40.gridX === -1,
    `${side40.rotationY} / x=${side40.gridX}`
  );

  const shallow = snapBuildTarget('ramp', aim(8, -24));
  check(
    'bei -24 Grad fuehrt sie noch nach oben (eigene Etage)',
    shallow.gridY === 2 && shallow.descend === false && shallow.rampDown === false,
    `${shallow.gridY} / descend ${shallow.descend}`
  );
}

console.log('');
console.log('Bau-Snapping: Abwaerts-Rampe an ungerader statischer Kante');
console.log('');

{
  // Statische Decks/Kartenkanten liegen nicht auf 4-m-Vielfachen. Die Rampe
  // muss ihre Oberkante auf die Standhoehe (auf 0,25 m gerundet) setzen.
  const feetY = 14.3;
  const anchor = computeBuildPlacement({
    type: 'ramp',
    aim: aim(feetY, -40),
    pieceAt: () => null,
    groundY: () => 0,
  });

  check('Anker-Etage ist 2', anchor.gridY === 2, String(anchor.gridY));
  check('Anker-Rampe fuehrt nach unten', anchor.descend === true && anchor.rampDown === true);
  check('Oberkante sitzt auf 14,25 m', near(anchor.top, 14.25), anchor.top.toFixed(2));
  check('Unterkante liegt 4 m darunter', near(anchor.bottom, 10.25), anchor.bottom.toFixed(2));
  check('Offset steht als baseY am Bauteil', near(anchor.baseY, 2.25), anchor.baseY.toFixed(2));
  check('anchorY ist die gerundete Standhoehe', anchor.anchorY === 14.25, String(anchor.anchorY));

  // Folgerampe: erbt den Offset und schliesst Kante an Kante an.
  const first: PlacementPiece = {
    type: 'ramp',
    gridY: anchor.gridY,
    rotationY: anchor.rotationY,
    baseY: anchor.baseY,
  };
  const next = computeBuildPlacement({
    type: 'ramp',
    aim: aim(12.3, -40, 0, -4),
    pieceAt: (x, y, z) => (x === 0 && z === -1 && y === 2 ? first : null),
    groundY: () => 0,
  });

  check('Folgerampe liegt eine Etage tiefer', next.gridY === 1, String(next.gridY));
  check('Folgerampe erbt den Offset', near(next.baseY, 2.25), next.baseY.toFixed(2));
  check('ihre Oberkante dockt an die erste an', near(next.top, 10.25), next.top.toFixed(2));

  // Bodenplatte am Rampenfuss: Oberkante buendig an der Rampenunterkante.
  const second: PlacementPiece = {
    type: 'ramp',
    gridY: next.gridY,
    rotationY: next.rotationY,
    baseY: next.baseY,
  };
  const landing = computeBuildPlacement({
    type: 'floor',
    aim: aim(6.3, -40, 0, -8),
    pieceAt: (x, y, z) => (x === 0 && z === -2 && y === 1 ? second : null),
    groundY: () => 0,
  });

  check('Boden am Fuss erbt den Offset', near(landing.baseY, 2.0), landing.baseY.toFixed(2));
  check('Bodenoberkante ist buendig', near(landing.top, 6.25), landing.top.toFixed(2));

  // Auch der Server muss den Offset am Bauteil speichern.
  const system = new BuildingSystem();
  const placed = system.place('tester', {
    type: 'ramp',
    gridX: 0,
    gridY: 0,
    gridZ: 0,
    aim: aim(feetY, -40),
  });
  check('Server platziert die Anker-Rampe', placed.ok === true && Boolean(placed.piece));
  check(
    'Server speichert den Hoehen-Offset',
    placed.piece !== undefined && near(placed.piece.baseY, 2.25),
    placed.piece?.baseY.toFixed(2)
  );
}

console.log('');
console.log('Bau-Snapping: Rampen-Kette (aufwaerts 0-1-2, abwaerts 3-2-1)');
console.log('');

{
  // Kleine Welt: hoechstens eine Rampe je Saeule, mit Etage/Drehung/Standhoehe
  type ChainRamp = { level: number; rotationY: number; baseY: number };
  const world = new Map<string, ChainRamp>();
  const put = (gridX: number, gridZ: number, level: number, rotationY: number, baseY = 0) => {
    world.set(`${gridX},${gridZ}`, { level, rotationY, baseY });
  };

  const neighbourhood = {
    rampLevelAt: (gridX: number, gridZ: number) => world.get(`${gridX},${gridZ}`)?.level ?? null,
    rampAt: (gridX: number, gridZ: number) => world.get(`${gridX},${gridZ}`) ?? null,
  };
  const query = {
    hasPiece: (gridX: number, gridY: number, gridZ: number) =>
      world.get(`${gridX},${gridZ}`)?.level === gridY,
    groundY: () => 0,
  };

  // --- Aufwaerts: 0 -> 1 -> 2 ---------------------------------------------
  put(0, 0, 0, 0); // Rampe Etage 0, hoch nach -Z
  const up1 = snapBuildTarget('ramp', aim(3, 0), undefined, neighbourhood);

  check(
    'Kette hoch: aus Etage 0 wird Etage 1',
    up1.gridY === 1 && up1.gridZ === -1 && up1.descend === false,
    `${up1.gridX}/${up1.gridY}/${up1.gridZ}`
  );
  check(
    'ihre Unterkante liegt buendig auf der alten Rampe',
    up1.baseY === 0 && gridBase(up1.gridY) + (up1.baseY ?? 0) === gridBase(0) + 4,
    `baseY ${up1.baseY}`
  );
  check(
    'Stuetzpunkt ist die Kante der alten Rampe',
    findSupport('ramp', up1.gridX, up1.gridY, up1.gridZ, query) === 'corner',
    supportLabel(findSupport('ramp', up1.gridX, up1.gridY, up1.gridZ, query))
  );

  put(0, -1, 1, 0); // zweite Rampe Etage 1
  const up2 = snapBuildTarget('ramp', aim(7, 0, 0, -4), undefined, neighbourhood);

  check(
    'Kette hoch: aus Etage 1 wird Etage 2',
    up2.gridY === 2 && up2.gridZ === -2,
    `${up2.gridX}/${up2.gridY}/${up2.gridZ}`
  );
  check(
    'auch dort traegt die Kante',
    findSupport('ramp', up2.gridX, up2.gridY, up2.gridZ, query) === 'corner'
  );

  // --- Abwaerts: 3 -> 2 -> 1 ---------------------------------------------
  put(0, -1, 3, 180); // Abwaerts-Rampe Etage 3
  const down1 = snapBuildTarget('ramp', aim(12.5, -30, 0, -4), undefined, neighbourhood);

  check(
    'Kette runter: aus Etage 3 wird Etage 2',
    down1.gridY === 2 && down1.descend === true && down1.rampDown === true,
    `${down1.gridX}/${down1.gridY}/${down1.gridZ}`
  );
  check(
    'ihre Oberkante liegt buendig an der alten Rampe',
    down1.baseY === 0 && gridBase(down1.gridY) + (down1.baseY ?? 0) + 4 === gridBase(3),
    `baseY ${down1.baseY}`
  );
  check('und sie zeigt um 180 Grad vom Spieler weg', down1.rotationY === 180, String(down1.rotationY));
  check(
    'Stuetzpunkt ist die haengende Kante',
    findSupport('ramp', down1.gridX, down1.gridY, down1.gridZ, { ...query, hanging: true }) ===
      'corner',
    supportLabel(
      findSupport('ramp', down1.gridX, down1.gridY, down1.gridZ, { ...query, hanging: true })
    )
  );

  put(0, -2, 2, 180); // zweite Abwaerts-Rampe Etage 2
  const down2 = snapBuildTarget('ramp', aim(8.5, -30, 0, -8), undefined, neighbourhood);

  check(
    'Kette runter: aus Etage 2 wird Etage 1',
    down2.gridY === 1 && down2.gridZ === -3 && down2.descend === true,
    `${down2.gridX}/${down2.gridY}/${down2.gridZ}`
  );
  check(
    'auch dort traegt die haengende Kante',
    findSupport('ramp', down2.gridX, down2.gridY, down2.gridZ, { ...query, hanging: true }) ===
      'corner'
  );

  // --- Bauhoehe -----------------------------------------------------------
  check(
    'Bauhoehe erlaubt mindestens 80 m (20 Etagen)',
    MAX_BUILD_HEIGHT >= 80 && GRID_LIMIT_Y >= 20,
    `${MAX_BUILD_HEIGHT} m / ${GRID_LIMIT_Y} Etagen`
  );
  check(
    'Etage 20 ist im Baubereich, Etage 21 nicht',
    isGridInsideArena(0, 20, 0) === true && isGridInsideArena(0, 21, 0) === false
  );
}

console.log('');
console.log('Bau-Snapping: Abwaerts-Treppe 4-3-2 (deterministische Zelle)');
console.log('');

{
  type StairRamp = { level: number; rotationY: number; baseY: number };
  const world = new Map<string, StairRamp>();
  const put = (gridX: number, gridZ: number, level: number, rotationY: number, baseY = 0) => {
    world.set(`${gridX},${gridZ}`, { level, rotationY, baseY });
  };

  const neighbourhood = {
    rampLevelAt: (gridX: number, gridZ: number) => world.get(`${gridX},${gridZ}`)?.level ?? null,
    rampAt: (gridX: number, gridZ: number) => world.get(`${gridX},${gridZ}`) ?? null,
  };
  const query = {
    hasPiece: (gridX: number, gridY: number, gridZ: number) =>
      world.get(`${gridX},${gridZ}`)?.level === gridY,
    groundY: () => 0,
    hanging: true,
  };

  // Abwaerts-Rampe auf Etage 4, hohe Kante nach +X (Drehung 270) - gelaufen
  // wird also nach -X. 35 % hinab heisst 1,4 m von der hohen Kante weg.
  put(0, 0, 4, 270);
  const step1 = snapBuildTarget('ramp', aim(18.6, -25, 0.6, 0), undefined, neighbourhood);

  check(
    'Stufe 1: eine Zelle in Laufrichtung, eine Etage tiefer',
    step1.gridX === -1 && step1.gridY === 3 && step1.gridZ === 0,
    `${step1.gridX}/${step1.gridY}/${step1.gridZ}`
  );
  check('mit identischer Drehung wie die alte Rampe', step1.rotationY === 270, String(step1.rotationY));
  check(
    'ohne Spalt: Oberkante = Unterkante der alten Rampe',
    gridBase(step1.gridY) + (step1.baseY ?? 0) + 4 === gridBase(4),
    `${(gridBase(step1.gridY) + (step1.baseY ?? 0) + 4).toFixed(2)} statt ${gridBase(4).toFixed(2)}`
  );
  check(
    'Stuetzpunkt ueber die obere Anschlusskante',
    findSupport('ramp', step1.gridX, step1.gridY, step1.gridZ, query) === 'corner',
    supportLabel(findSupport('ramp', step1.gridX, step1.gridY, step1.gridZ, query))
  );

  // Zweite Stufe: die neue Rampe liegt jetzt in Zelle -1 (Mitte x = -4)
  put(-1, 0, 3, 270);
  const step2 = snapBuildTarget('ramp', aim(14.6, -25, -3.4, 0), undefined, neighbourhood);

  check(
    'Stufe 2: wieder eine Zelle weiter und eine Etage tiefer',
    step2.gridX === -2 && step2.gridY === 2 && step2.gridZ === 0,
    `${step2.gridX}/${step2.gridY}/${step2.gridZ}`
  );
  check('wieder mit identischer Drehung', step2.rotationY === 270, String(step2.rotationY));
  check(
    'auch hier kein Spalt',
    gridBase(step2.gridY) + (step2.baseY ?? 0) + 4 === gridBase(3),
    `${(gridBase(step2.gridY) + (step2.baseY ?? 0) + 4).toFixed(2)} statt ${gridBase(3).toFixed(2)}`
  );
  check(
    'und wieder ueber die obere Anschlusskante gestuetzt',
    findSupport('ramp', step2.gridX, step2.gridY, step2.gridZ, query) === 'corner'
  );

  // Zu frueh (unter 35 % gelaufen) gibt es keine Kette - dann bleibt es bei der
  // freien Projektion aus dem Blick.
  const early = snapBuildTarget('ramp', aim(19.6, -25, 1.4, 0), undefined, neighbourhood);
  check(
    'unter 35 % gelaufen dockt noch nichts an',
    early.gridY !== 3 || early.gridX !== -1,
    `${early.gridX}/${early.gridY}/${early.gridZ}`
  );
}

console.log('');
console.log('Bau-Snapping: Bodenplatte am Rampenende (oben und unten)');
console.log('');

{
  type PlateRamp = { level: number; rotationY: number; baseY: number };
  const world = new Map<string, PlateRamp>();
  const put = (gridX: number, gridZ: number, level: number, rotationY: number, baseY = 0) => {
    world.set(`${gridX},${gridZ}`, { level, rotationY, baseY });
  };

  const neighbourhood = {
    rampLevelAt: (gridX: number, gridZ: number) => world.get(`${gridX},${gridZ}`)?.level ?? null,
    rampAt: (gridX: number, gridZ: number) => world.get(`${gridX},${gridZ}`) ?? null,
  };
  const query = {
    hasPiece: (gridX: number, gridY: number, gridZ: number) =>
      world.get(`${gridX},${gridZ}`)?.level === gridY,
    groundY: () => 0,
  };

  // --- Oben an einer Aufwaerts-Rampe ------------------------------------
  // Rampe Etage 0, hohe Kante nach -Z (Drehung 0). Der Spieler steht 3 m von
  // der hohen Kante weg (progress 0,75) und blickt geradeaus.
  put(0, 0, 0, 0);
  const top = snapBuildTarget('floor', aim(3, 0, 0, 1), undefined, neighbourhood);

  check(
    'Platte am oberen Rampenende: eine Zelle weiter, eine Etage hoeher',
    top.gridY === 1 && top.gridZ === -1 && top.gridX === 0,
    `${top.gridX}/${top.gridY}/${top.gridZ}`
  );
  check(
    'ihre Unterkante schliesst an die Oberkante der Rampe an',
    gridBase(top.gridY) + (top.baseY ?? 0) === gridBase(0) + 4,
    `${(gridBase(top.gridY) + (top.baseY ?? 0)).toFixed(2)} statt ${(gridBase(0) + 4).toFixed(2)}`
  );
  check(
    'Stuetzpunkt ist die Rampenkante',
    findSupport('floor', top.gridX, top.gridY, top.gridZ, query) === 'corner',
    supportLabel(findSupport('floor', top.gridX, top.gridY, top.gridZ, query))
  );

  // --- Unten an einer Abwaerts-Rampe ------------------------------------
  // Rampe Etage 3, hohe Kante nach +Z (Drehung 180) - gelaufen wird nach -Z.
  // Der Spieler steht 1,5 m vor der niedrigen Kante und blickt nach unten.
  put(0, 0, 3, 180);
  const bottom = snapBuildTarget('floor', aim(12.5, -30, 0, -0.5), undefined, neighbourhood);

  check(
    'Platte am unteren Rampenende: eine Zelle weiter, Oberkante buendig',
    bottom.gridY === 2 && bottom.gridZ === -1 && bottom.gridX === 0,
    `${bottom.gridX}/${bottom.gridY}/${bottom.gridZ}`
  );
  check(
    'ihre Oberkante schliesst an die Rampenunterkante an (keine Stufe)',
    gridBase(bottom.gridY) + (bottom.baseY ?? 0) + FLOOR_THICKNESS === gridBase(3),
    `${(gridBase(bottom.gridY) + (bottom.baseY ?? 0) + FLOOR_THICKNESS).toFixed(2)} statt ${gridBase(3).toFixed(2)}`
  );
  check(
    'sie haengt an der Rampenkante darueber',
    findSupport('floor', bottom.gridX, bottom.gridY, bottom.gridZ, {
      ...query,
      hanging: true,
    }) === 'corner',
    supportLabel(
      findSupport('floor', bottom.gridX, bottom.gridY, bottom.gridZ, { ...query, hanging: true })
    )
  );
}

console.log('');
console.log('Bau-Platzierung: Boden -> Rampe hoch -> Boden -> Rampe runter -> Boden + Wand');
console.log('');

{
  // Flaches Raster (Gelaende 0): dann muessen alle Kanten exakt auf
  // Vielfachen von 4 m liegen - auf den Millimeter.
  const world = new Map<string, PlacementPiece>();
  const pieceAt = (gridX: number, gridY: number, gridZ: number) =>
    world.get(`${gridX},${gridY},${gridZ}`) ?? null;

  const build = (type: BuildPieceType, feetX: number, feetY: number, feetZ: number, pitchDeg: number) => {
    const placement = computeBuildPlacement({
      type,
      aim: { feetX, feetY, feetZ, yaw: 0, pitchUp: (pitchDeg * Math.PI) / 180 },
      pieceAt,
      groundY: () => 0,
    });
    world.set(`${placement.gridX},${placement.gridY},${placement.gridZ}`, {
      type,
      gridY: placement.gridY,
      rotationY: placement.rotationY,
      baseY: placement.baseY,
    });
    return placement;
  };

  const mm = (value: number) => Math.round(value * 1000) / 1000;

  // 1) Bodenplatte auf flachem Grund
  const floor1 = build('floor', 0, 0, 0, 0);
  check(
    'Boden: Zelle (0/-1, Etage 0), y 0 bis 0,25',
    floor1.gridX === 0 && floor1.gridY === 0 && floor1.gridZ === -1 &&
      mm(floor1.bottom) === 0 && mm(floor1.top) === 0.25,
    `${floor1.gridX}/${floor1.gridY}/${floor1.gridZ} � ${mm(floor1.bottom)}..${mm(floor1.top)}`
  );

  // 2) Aufwaerts-Rampe von der Platte (Blick gerade): gleiche Etage
  const rampUp = build('ramp', 0, 0.3, -4, 0);
  check(
    'Rampe hoch: Zelle (0/-2, Etage 0), y 0 bis 4, Drehung 0',
    rampUp.gridX === 0 && rampUp.gridY === 0 && rampUp.gridZ === -2 &&
      mm(rampUp.bottom) === 0 && mm(rampUp.top) === 4 &&
      rampUp.rotationY === 0 && rampUp.rampDown === false,
    `${rampUp.gridX}/${rampUp.gridY}/${rampUp.gridZ} � ${mm(rampUp.bottom)}..${mm(rampUp.top)} � r${rampUp.rotationY}`
  );

  // 3) Bodenplatte oben auf der Rampe: eine Etage hoeher, Unterkante = Oberkante
  const floor2 = build('floor', 0, 2, -8, 0);
  check(
    'Boden oben: Zelle (0/-3, Etage 1), y 4 bis 4,25 (buendig)',
    floor2.gridX === 0 && floor2.gridY === 1 && floor2.gridZ === -3 &&
      mm(floor2.bottom) === 4 && mm(floor2.top) === 4.25,
    `${floor2.gridX}/${floor2.gridY}/${floor2.gridZ} � ${mm(floor2.bottom)}..${mm(floor2.top)}`
  );
  check('die Platte schliesst exakt an die Rampenoberkante an', mm(floor2.bottom) === mm(rampUp.top));

  // 4) Abwaerts-Rampe von der Platte (Blick nach unten): eine Etage tiefer,
  //    Oberkante buendig an der Platte
  const rampDown = build('ramp', 0, 4.3, -12, -30);
  check(
    'Rampe runter: Zelle (0/-4, Etage 0), y 0 bis 4, Drehung 180',
    rampDown.gridX === 0 && rampDown.gridY === 0 && rampDown.gridZ === -4 &&
      mm(rampDown.bottom) === 0 && mm(rampDown.top) === 4 &&
      rampDown.rotationY === 180 && rampDown.rampDown === true,
    `${rampDown.gridX}/${rampDown.gridY}/${rampDown.gridZ} � ${mm(rampDown.bottom)}..${mm(rampDown.top)} � r${rampDown.rotationY}`
  );
  check('ihre Oberkante liegt auf der Plattenebene', mm(rampDown.top) === mm(floor2.bottom));

  // 5) Bodenplatte am Rampenfuss: gleiche Etage, buendig
  const floor3 = build('floor', 0, 0.3, -16, -30);
  check(
    'Boden unten: Zelle (0/-5, Etage 0), y 0 bis 0,25',
    floor3.gridX === 0 && floor3.gridY === 0 && floor3.gridZ === -5 &&
      mm(floor3.bottom) === 0 && mm(floor3.top) === 0.25,
    `${floor3.gridX}/${floor3.gridY}/${floor3.gridZ} � ${mm(floor3.bottom)}..${mm(floor3.top)}`
  );

  // 6) Wand von der Platte: auf der Zellkante vor der Figur, 4,00 x 4,00 x 0,28
  const wall = build('wall', 0, 0.3, -20, 0);
  check(
    'Wand: Zelle (0/-6, Etage 0), y 0 bis 4, Drehung 180 (Kante +Z)',
    wall.gridX === 0 && wall.gridY === 0 && wall.gridZ === -6 &&
      mm(wall.bottom) === 0 && mm(wall.top) === 4 && wall.rotationY === 180,
    `${wall.gridX}/${wall.gridY}/${wall.gridZ} � ${mm(wall.bottom)}..${mm(wall.top)} � r${wall.rotationY}`
  );

  // Alle Unterkanten liegen exakt auf dem 4-m-Raster (bzw. der Plattenebene).
  const allOnGrid = [floor1, rampUp, floor2, rampDown, floor3, wall].every(
    (placement) => Math.abs(placement.bottom - Math.round(placement.bottom)) < 0.001
  );
  check('alle Unterkanten liegen auf ganzen Metern (kein Versatz)', allOnGrid);
}

console.log('');
console.log('Bau-Snapping: Reihe ohne Luecken (genau eine Zelle voraus)');
console.log('');

{
  // Egal wo im Feld der Spieler steht: Wand und Rampe landen genau eine Zelle
  // voraus - nie zwei, nie in der eigenen Zelle.
  let stable = true;
  for (const feetZ of [-1.9, -1, 0, 1, 1.9]) {
    const wall = snapBuildTarget('wall', aim(4, 0, 0.7, feetZ));
    if (wall.gridX !== 0 || wall.gridZ !== -1) stable = false;
  }
  check('Wand bleibt bei jedem Stand im Feld eine Zelle voraus', stable);

  const diagonal = snapBuildTarget('wall', aim(4, 0, 0.7, 1.9, Math.PI / 4));
  check(
    'diagonaler Blick kippt nicht ins Diagonalfeld',
    // Genau eine Achse, nie beide gleichzeitig (welche, ist bei exakt 45�
    // eine Frage der letzten Nachkommastelle)
    (diagonal.gridX === -1 && diagonal.gridZ === 0) ||
      (diagonal.gridX === 0 && diagonal.gridZ === -1),
    `${diagonal.gridX}/${diagonal.gridZ}`
  );
}

console.log('');
console.log('Bau-Snapping: Hysterese an der Rasterkante');
console.log('');

// Die Linie zwischen Zelle 0 und 1 liegt bei x = 2,0 m. Der Zielpunkt einer
// Bodenplatte bei Blick nach -X ist feetX - 3,8 m (Waende und Rampen rasten
// inzwischen immer genau eine Zelle voraus ein - dort gibt es keine
// Projektionskante mehr).
const plateAt = (targetX: number, snapFrom?: { gridX: number; gridZ: number }) =>
  snapBuildTarget('floor', {
    feetX: targetX + 3.8,
    feetY: 0,
    feetZ: 0,
    yaw: Math.PI / 2,
    pitchUp: 0,
    snapFrom,
  });

check('Hysterese-Schwelle ist 0,35 m', near(SNAP_HYSTERESIS, 0.35), String(SNAP_HYSTERESIS));
check('ohne Vorgabe rundet es wie bisher', plateAt(2.1).gridX === 1, String(plateAt(2.1).gridX));
check(
  'die reine Rechnung springt knapp hinter der Linie schon um',
  worldToGridHysteresis(2.1, null) === 1 && worldToGridHysteresis(2.1, 0) === 0,
  `${worldToGridHysteresis(2.1, null)} / ${worldToGridHysteresis(2.1, 0)}`
);

{
  // Mikro-Zittern direkt an der Linie: 40-mal zwischen 1,90 m und 2,15 m
  // pendeln (weit unter der Schwelle) - die Zelle darf dabei stehen bleiben.
  let cell = 0;
  let switches = 0;
  let previous = 0;

  for (let i = 0; i < 40; i += 1) {
    const targetX = i % 2 === 0 ? 1.9 : 2.15;
    const snapped = plateAt(targetX, { gridX: cell, gridZ: 0 });
    if (snapped.gridX !== previous) switches += 1;
    previous = snapped.gridX;
    cell = snapped.gridX;
  }

  check(
    'Pendeln um die Rasterlinie wechselt die Zelle nicht',
    switches === 0 && cell === 0,
    `${switches} Wechsel, Zelle ${cell}`
  );
}

{
  // Erst deutlich hinter der Linie (>= 0,35 m) wird umgeschaltet - in beide
  // Richtungen und ohne Zurueckflattern.
  check('bei 2,30 m bleibt es noch', plateAt(2.3, { gridX: 0, gridZ: 0 }).gridX === 0);
  check('ab 2,35 m geht es weiter', plateAt(2.36, { gridX: 0, gridZ: 0 }).gridX === 1);
  check('zurueck erst unter 1,65 m', plateAt(1.7, { gridX: 1, gridZ: 0 }).gridX === 1);
  check('bei 1,6 m wieder zurueck', plateAt(1.6, { gridX: 1, gridZ: 0 }).gridX === 0);
  check(
    'ein Sprung um zwei Zellen wird immer uebernommen',
    worldToGridHysteresis(9, 0) === 2,
    String(worldToGridHysteresis(9, 0))
  );

  // Haupt-Baurichtung im Zug: genau eine Achse, nie zwei gleichzeitig
  check(
    'Hauptrichtung Blick nach -Z ist die Z-Achse',
    dominantBuildDirection(0).x === 0 && dominantBuildDirection(0).z === -1,
    JSON.stringify(dominantBuildDirection(0))
  );
  check(
    'Hauptrichtung Blick nach -X ist die X-Achse',
    dominantBuildDirection(Math.PI / 2).x === -1 && dominantBuildDirection(Math.PI / 2).z === 0,
    JSON.stringify(dominantBuildDirection(Math.PI / 2))
  );
  let oneAxis = true;
  for (let deg = 0; deg < 360; deg += 7) {
    const dir = dominantBuildDirection((deg * Math.PI) / 180);
    if (dir.x !== 0 && dir.z !== 0) oneAxis = false;
    if (dir.x === 0 && dir.z === 0) oneAxis = false;
  }
  check('die Hauptrichtung ist immer genau eine Achse', oneAxis);
}

console.log('');
console.log('Bau-Snapping: steil hoch und runter');
console.log('');

// Steil nach unten: Ebene unter den Fuessen (Abfangen im Fall)
const falling = snapBuildTarget('floor', aim(6.2, -60));
check('Fall aus 6,2 m: Platte faengt auf Etage 1', falling.gridY === 1, String(falling.gridY));
check('Fall: Platte landet unter der Figur (gleiche Zelle)',
  falling.gridX === 0 && falling.gridZ === 0, `${falling.gridX}/${falling.gridZ}`);

const underFeet = snapBuildTarget('floor', aim(7.9, -80));
check('knapp unter der naechsten Etage: Etage 1', underFeet.gridY === 1, String(underFeet.gridY));

// Grenze: 35 Grad abwaerts kippt die Regel
const justFalling = snapBuildTarget('floor', aim(3, -34));
const steepDown = snapBuildTarget('floor', aim(3, -36));
check('bei -34 Grad gilt die Etagenrundung', justFalling.gridY === 1, String(justFalling.gridY));
check('bei -36 Grad gilt "Ebene unter den Fuessen"', steepDown.gridY === 0, String(steepDown.gridY));
check('Schwelle liegt bei 35 Grad abwaerts', near(FLOOR_STEEP_DOWN_DEG, 35), String(FLOOR_STEEP_DOWN_DEG));

// Nach oben: eine Etage hoeher
const up30Ground = snapBuildTarget('floor', aim(0, 30));
check('30 Grad nach oben vom Boden: Etage 1', up30Ground.gridY === 1, String(up30Ground.gridY));

const up30Floor = snapBuildTarget('floor', aim(GRID_SIZE + FLOOR_THICKNESS, 30));
check('30 Grad nach oben auf Etage 1: Etage 2', up30Floor.gridY === 2, String(up30Floor.gridY));

const up20 = snapBuildTarget('floor', aim(3, 20));
check('20 Grad nach oben liegen noch unter der Schwelle', up20.gridY === 1, String(up20.gridY));
check('Schwelle liegt bei 25 Grad aufwaerts', near(FLOOR_LOOK_UP_DEG, 25), String(FLOOR_LOOK_UP_DEG));

// Nie tiefer als eine Etage ueber den Fuessen, wenn nach oben geschaut wird
let minimumKept = true;
for (let feet = 0; feet <= 12; feet += 0.25) {
  for (let deg = FLOOR_LOOK_UP_DEG; deg <= 89; deg += 1) {
    const level = snapBuildTarget('floor', aim(feet, deg)).gridY;
    const feetLevel = Math.floor(feet / GRID_SIZE);
    if (level < feetLevel + 1) minimumKept = false;
  }
}
check('nach oben schaut die Platte immer mindestens eine Etage hoeher', minimumKept);

// Waende und Rampen bleiben auf der eigenen Fussebene
const wallDown = snapBuildTarget('wall', aim(3, -60));
check('Wand bleibt auf der eigenen Etage', wallDown.gridY === 0, String(wallDown.gridY));
check('Wand landet trotz steilem Blick eine Zelle voraus', wallDown.gridZ === -1, String(wallDown.gridZ));

const rampUp = snapBuildTarget('ramp', aim(4.2, 40));
check('Rampe bleibt auf der eigenen Etage', rampUp.gridY === 1, String(rampUp.gridY));

console.log('');
console.log('Bau-Snapping: Client und Server rechnen gleich');
console.log('');

// Der Client schickt Ziel + Blickdaten; der Server rechnet mit derselben Funktion.
const cases = [
  { feetY: 0, pitch: 0, label: 'Boden, flacher Blick' },
  { feetY: 4.0, pitch: 0, label: 'Rampenende' },
  { feetY: 6.2, pitch: -60, label: 'Fall, steil nach unten' },
  { feetY: 0, pitch: 30, label: 'Boden, nach oben' },
  { feetY: 4.3, pitch: 45, label: 'Etage 1, nach oben' },
];

for (const entry of cases) {
  const system = new BuildingSystem();
  const aimData = aim(entry.feetY, entry.pitch);
  // Client-Vorschau: dieselbe Funktion, dieselben Eingaben (leere Welt)
  const clientTarget = computeBuildPlacement({
    type: 'floor',
    aim: aimData,
    pieceAt: () => null,
    groundY: () => 0,
  });

  // Der Client schickt absichtlich ein falsches Feld mit - der Server ignoriert es
  const result = system.place('tester', {
    type: 'floor',
    gridX: 99,
    gridY: 99,
    gridZ: 99,
    rotationY: 0,
    aim: aimData,
  });

  check(`${entry.label}: Server baut auf dem Feld der Vorschau`,
    result.ok === true &&
      result.piece?.gridX === clientTarget.gridX &&
      result.piece?.gridY === clientTarget.gridY &&
      result.piece?.gridZ === clientTarget.gridZ,
    `${result.piece?.gridX}/${result.piece?.gridY}/${result.piece?.gridZ} vs ${clientTarget.gridX}/${clientTarget.gridY}/${clientTarget.gridZ}`);

  system.clear();
}

// Ohne Blickdaten gilt weiter das Feld aus der Nachricht (Bots, alte Clients)
{
  const system = new BuildingSystem();
  const result = system.place('bot', { type: 'wall', gridX: 2, gridY: 1, gridZ: -3, rotationY: 90 });
  check('ohne Blickdaten gilt das gesendete Feld',
    result.ok === true && result.piece?.gridX === 2 && result.piece?.gridY === 1 &&
      result.piece?.gridZ === -3,
    `${result.piece?.gridX}/${result.piece?.gridY}/${result.piece?.gridZ}`);
  system.clear();
}

// Blickdaten mit Unsinn werden verworfen, nicht gebaut
{
  const system = new BuildingSystem();
  const broken = system.place('cheater', {
    type: 'floor',
    gridX: 0,
    gridY: 0,
    gridZ: 0,
    rotationY: 0,
    aim: { feetX: Number.NaN, feetY: 0, feetZ: 0, yaw: 0, pitchUp: 0 },
  });
  check('unbrauchbare Blickdaten fallen auf das Feld aus der Nachricht zurueck',
    broken.ok === true && broken.piece?.gridY === 0,
    `${broken.reason ?? `${broken.piece?.gridX}/${broken.piece?.gridY}/${broken.piece?.gridZ}`}`);
  system.clear();
}

// Blickdaten gegen die Serversicht abgleichen (Vorschau = Bauteil, aber kein Bauen aus der Ferne)
{
  const closeAim = alignBuildAim(aim(0, 0, 0.4, -0.4), { x: 0, y: 0, z: 0 });
  check('fast gleiche Position: Clientblick bleibt massgeblich',
    closeAim.feetX === 0.4 && closeAim.feetZ === -0.4, `${closeAim.feetX}/${closeAim.feetZ}`);

  const far = alignBuildAim(aim(0, 0, 20, 20), { x: 0, y: 0, z: 0 });
  check('Blickdaten aus der Ferne: Serverposition gewinnt',
    far.feetX === 0 && far.feetZ === 0, `${far.feetX}/${far.feetZ}`);

  const high = alignBuildAim(aim(9, 0), { x: 0, y: 0, z: 0 });
  check('Blickdaten aus der Hoehe: Serverposition gewinnt',
    high.feetY === 0, String(high.feetY));
  check('Toleranz ist 2,5 m', near(BUILD_AIM_TRUST_RADIUS, 2.5), String(BUILD_AIM_TRUST_RADIUS));
}

// Blickdaten aus der Nachricht werden begradigt
{
  const aimData = normalizeBuildAim({ feetX: 1, feetY: 0, feetZ: 2, yaw: 7.5, pitchUp: 2 });
  check('Gierwinkel wird umgerechnet (7,5 rad -> ~1,22 rad)',
    aimData !== null && Math.abs(aimData.yaw) <= Math.PI, String(aimData?.yaw.toFixed(2)));
  check('Neigung wird auf +/-90 Grad geklemmt',
    aimData !== null && Math.abs(aimData.pitchUp - Math.PI / 2) < 1e-9, String(aimData?.pitchUp.toFixed(2)));
  check('fehlende Blickdaten ergeben null', normalizeBuildAim({ feetX: 1 }) === null);
}

console.log('');
console.log('Bau-Snapping: Naht zwischen Rampe und oberer Bodenplatte');
console.log('');

const DELTA = 1 / 60;

/** Figur einen Schritt bewegen; Schwerkraft wie im Client (nur in der Luft). */
function stepCharacter(physics, handle, velocity, input) {
  const speed = PLAYER.moveSpeed;
  let vy = velocity.y;

  if (velocity.grounded && vy <= 0) {
    vy = 0;
  } else {
    vy += PLAYER.gravity * DELTA;
  }

  const result = physics.moveCharacter(handle, {
    x: input.x * speed * DELTA,
    y: vy * DELTA,
    z: input.z * speed * DELTA,
  });

  physics.step(DELTA);

  velocity.y = result.grounded && vy <= 0 ? 0 : vy;
  velocity.grounded = result.grounded;

  return result;
}

await PhysicsWorld.initialize();

{
  const physics = new PhysicsWorld();
  physics.addArenaFloor();

  // Rampe in Zelle 0 (steigt nach -Z), Bodenplatte eine Etage hoeher in Zelle -1
  physics.addBuildingPiece('ramp-1', { type: 'ramp', gridX: 0, gridY: 0, gridZ: 0, rotationY: 0 });
  physics.addBuildingPiece('floor-top', { type: 'floor', gridX: 0, gridY: 1, gridZ: -1, rotationY: 0 });

  const character = physics.createCharacter({ x: 0, z: 2.5, feetY: 0, ownerId: 'tester' });
  const velocity = { y: 0, grounded: false };

  let reachedZ = 2.5;
  let highest = 0;
  let stuckTicks = 0;
  let lastZ = 2.5;
  let crossed = false;

  for (let tick = 0; tick < 300; tick += 1) {
    // Nach der Naht anhalten (sonst laeuft sie ueber die Platte hinaus)
    const input = reachedZ < -4 ? { x: 0, z: 0 } : { x: 0, z: -1 };
    const result = stepCharacter(physics, character, velocity, input);
    reachedZ = Math.min(reachedZ, result.z);
    highest = Math.max(highest, result.y);
    if (Math.abs(result.z - lastZ) < 1e-4 && tick > 30) stuckTicks += 1;
    lastZ = result.z;
    if (result.z < -3) crossed = true;
    if (crossed && reachedZ < -4 && tick > 0 && velocity.grounded) break;
  }

  const final = physics.getCharacterPosition(character);

  check('Figur laeuft die Rampe hoch und ueber die Naht', crossed, `z = ${reachedZ.toFixed(2)}`);
  check('dabei steigt sie bis auf die Etage 1', highest > GRID_SIZE, `max y = ${highest.toFixed(2)}`);
  check('am Ende steht sie auf der oberen Platte',
    near(final.feetY, GRID_SIZE + FLOOR_THICKNESS, 0.15), final.feetY.toFixed(2));
  check('kein Haengenbleiben an der Naht', stuckTicks < 10, `${stuckTicks} stehende Ticks`);
  check('Figur ist am Ende am Boden', velocity.grounded === true);

  physics.dispose();
}

{
  // Die Naht darf kein Loch sein: ein Strahl von oben trifft ueberall im Umfeld
  // der Zellgrenze ein Bauteil in Plattenhoehe - nicht den Arena-Boden.
  const physics = new PhysicsWorld();
  physics.addArenaFloor();
  physics.addBuildingPiece('ramp-1', { type: 'ramp', gridX: 0, gridY: 0, gridZ: 0, rotationY: 0 });
  physics.addBuildingPiece('floor-top', { type: 'floor', gridX: 0, gridY: 1, gridZ: -1, rotationY: 0 });

  const probes = [
    { z: -1.6, label: 'Rampe kurz vor der Naht' },
    { z: -1.98, label: 'Rampenoberkante' },
    { z: -2.0, label: 'Zellgrenze' },
    { z: -2.1, label: 'Plattenkante' },
    { z: -2.6, label: 'Platte' },
    { z: -3.4, label: 'Platte innen' },
  ];

  const hits = new Map();
  let solid = true;

  for (const probe of probes) {
    const hit = physics.raycast({ x: 0, y: 8, z: probe.z }, { x: 0, y: -1, z: 0 }, 12);
    if (hit === null || hit.kind !== 'piece' || hit.y < GRID_SIZE - 0.4) solid = false;
    hits.set(probe.z, hit === null ? null : hit.y);
  }

  check('Naht ist dicht (kein Loch auf den Arena-Boden)', solid,
    probes.map((probe) => `${probe.z}: ${hits.get(probe.z)?.toFixed(2) ?? '-'}`).join(' / '));

  const plateTop = hits.get(-3.4);
  const rampTop = hits.get(-1.98);
  const seam = hits.get(-2.0);

  check('Platte liegt eine Etage hoeher',
    plateTop !== null && near(plateTop, GRID_SIZE + FLOOR_THICKNESS, 0.05), plateTop?.toFixed(2));
  check('Rampenoberkante reicht bis auf Plattenhoehe',
    rampTop !== null && Math.abs(plateTop - rampTop) < 0.35,
    `${rampTop?.toFixed(2)} vs ${plateTop?.toFixed(2)}`);
  check('an der Zellgrenze ist die Naht geschlossen',
    seam !== null && Math.abs(plateTop - seam) < 0.35, seam?.toFixed(2));

  physics.dispose();
}

// ---------------------------------------------------------------------------
console.log('');
console.log('Bau-Snapping: versetzte Deckkante (Toleranz 0,9 m)');
console.log('');

{
  // Arena-Deck mit Oberkante 8,0 m, dessen Kante 0,9 m **vor** der Rasterlinie
  // der Zielzelle (z = -1, Feld von -6 bis -2) endet: das Deck reicht bis
  // z = -6,9. Der Strahl durch die Feldmitte (z = -4) sieht davon nichts.
  const deckTop = 8;
  const physics = new PhysicsWorld();
  physics.addBox({
    x: 0,
    y: deckTop - 2,
    z: -10,
    halfX: 20,
    halfY: 2,
    halfZ: 3.1,
    kind: 'arena',
  });

  const probeStatic = (gridX: number, gridY: number, gridZ: number, rings: boolean): boolean => {
    const base = gridBase(gridY);
    const points = rings
      ? supportProbePoints(gridX, gridZ)
      : [{ x: gridCenter(gridX), z: gridCenter(gridZ) }];

    for (const point of points) {
      const hit = physics.raycast(
        { x: point.x, y: base + GRID_HEIGHT - 0.3, z: point.z },
        { x: 0, y: -1, z: 0 },
        GRID_HEIGHT + 1.2 + SUPPORT_OVERLAP_TOLERANCE
      );
      if (!hit) continue;
      if (hit.kind === 'piece' || hit.kind === 'player' || hit.kind === 'barrel') continue;
      return true;
    }
    return false;
  };

  check(
    'der Strahl durch die Feldmitte allein findet das versetzte Deck nicht',
    probeStatic(0, 2, -1, false) === false
  );
  check('mit dem 0,9-m-Ring wird das Deck gefunden', probeStatic(0, 2, -1, true) === true);

  const support = findSupport('floor', 0, 2, -1, {
    hasPiece: () => false,
    groundY: () => 0,
    staticSupportAt: (gridX, gridY, gridZ) => probeStatic(gridX, gridY, gridZ, true),
  });
  check(
    'die Platte an der versetzten Deckkante gilt als gestuetzt',
    support === 'structure',
    supportLabel(support)
  );

  // ... und der Server baut sie dort auch wirklich.
  const system = new BuildingSystem();
  const placed = system.place(
    'tester',
    { type: 'floor', gridX: 0, gridY: 2, gridZ: -1, rotationY: 0 },
    {
      requireSupport: true,
      staticSupport: (gridX, gridY, gridZ) => probeStatic(gridX, gridY, gridZ, true),
    }
  );
  check('und der Server baut sie', placed.ok === true, placed.reason);
  system.clear();

  const rampSupport = findSupport('ramp', 0, 2, -1, {
    hasPiece: () => false,
    groundY: () => 0,
    staticSupportAt: (gridX, gridY, gridZ) => probeStatic(gridX, gridY, gridZ, true),
  });
  check('auch eine Rampe haelt dort', rampSupport === 'structure', supportLabel(rampSupport));

  physics.dispose();
}

// ---------------------------------------------------------------------------
console.log('');
console.log('Bau-Snapping: Standzelle vor den Fuessen');
console.log('');

{
  // Kein Gelaende, kein Bauteil, kein statischer Halt - aber der Spieler steht
  // fest: die Anschlusszelle vor ihm ist trotzdem baubar.
  const bare = { hasPiece: () => false, groundY: () => 0 };
  const standing = {
    ...bare,
    playerStand: { x: 0.4, z: 0.3, feetY: 22.14, grounded: true },
  };

  check(
    'ohne Spieler bleibt die Zelle ohne Halt',
    findSupport('floor', 1, 5, -1, bare) === null &&
      findSupport('ramp', 1, 5, -1, bare) === null
  );
  check(
    'mit stehendem Spieler ist die Anschlusszelle gestuetzt',
    findSupport('floor', 1, 5, -1, standing) === 'stand' &&
      findSupport('ramp', 1, 5, -1, standing) === 'stand',
    supportLabel(findSupport('ramp', 1, 5, -1, standing))
  );
  check('eine Etage tiefer ebenfalls', findSupport('ramp', 1, 4, -1, standing) === 'stand');
  check(
    'im Fall gilt die Standzelle nicht',
    findSupport('floor', 1, 5, -1, {
      ...bare,
      playerStand: { x: 0.4, z: 0.3, feetY: 22.14, grounded: false },
    }) === null
  );
  check('weit weg gilt sie nicht', findSupport('floor', 4, 5, -1, standing) === null);
  check('zwei Etagen tiefer gilt sie nicht', findSupport('floor', 1, 3, -1, standing) === null);
}

console.log('');
if (failures.length > 0) {
  console.log(`FEHLGESCHLAGEN (${failures.length}):`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
} else {
  console.log('Alle Bau-Snapping-Pruefungen bestanden.');
}
