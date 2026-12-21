/**
 * Bau-Snapping - die eine Wahrheit fuer Client und Server.
 *
 * Client (BuildController/BuildPreview) und Server (BuildingSystem) rufen exakt
 * dieselbe Funktion auf. Der Client schickt seinen Blickwinkel mit, der Server
 * rechnet daraus das Feld neu - so kann Vorschau und echtes Bauteil nicht
 * auseinanderlaufen.
 *
 * Der Zielpunkt ist ein 3D-Punkt: von der Augenhöhe aus entlang des Blickvektors
 * (inklusive Neigung) etwa 3,8 m voraus. Bei Bodenplatten zaehlt die Hoehe des
 * Punktes, bei Waenden und Rampen bleibt es bei der eigenen Fussebene.
 *
 * Neigungskonvention: `pitchUp` ist in RAD und **positiv nach oben** (Blick nach
 * unten ist negativ). `InputController.pitch` zaehlt umgekehrt (positiv nach
 * unten) und wird erst an der Grenze zu diesem Modul umgedreht.
 */

import { CAMERA } from '../config/GameConfig';
import {
  GRID_SIZE,
  GRID_HEIGHT,
  gridCenter,
  isGridInsideArena,
  worldToGrid,
  worldToGridHeight,
  type BuildPieceType,
} from './BuildingConfig';

/** Abstand des Bau-Zielpunkts vor dem Auge, entlang des 3D-Blicks. */
export const BUILD_AIM_DISTANCE = 3.8;

/**
 * Raster-Hysterese in Metern.
 *
 * Ein Feld reicht 4 m; umgeschaltet wird erst, wenn der Zielpunkt diesen
 * Abstand **hinter** der Rasterlinie liegt. Kleinste Maus- oder Laufbewegungen
 * an der Kante lassen die Vorschau damit stehen, statt zwischen zwei
 * Nachbarfeldern zu flattern.
 */
export const SNAP_HYSTERESIS = 0.35;

/** Steiler Blick nach unten: Bodenplatte faengt auf der Ebene unter den Fuessen. */
export const FLOOR_STEEP_DOWN_DEG = 35;

/** Blick nach oben: Bodenplatte rastet mindestens eine Etage hoeher ein. */
export const FLOOR_LOOK_UP_DEG = 25;

/**
 * Steiler Blick nach unten (< -30 Grad): an einer Abbruchkante rastet eine
 * Rampe eine Etage tiefer ein und zeigt mit der hohen Kante zum Spieler -
 * sie fuehrt also nach vorn hinunter.
 */
export const RAMP_DOWN_DEG = 30;

/**
 * Blick nach unten, ab dem eine Rampe **zwingend** hinunterfuehrt (Grad).
 *
 * Rampen sind der Abgang: wer nach unten schaut, will runter. Deshalb liegt
 * ihre Schwelle niedriger als die der Abbruchkante und sie braucht keinen
 * festen Stand - eine nach oben zeigende Rampe beim Blick nach unten war genau
 * der Fehler.
 */
export const RAMP_DESCEND_DEG = 25;

/**
 * Bis zu diesem Blick nach unten gilt "ich baue weiter hoch" (Grad).
 *
 * Wer auf der oberen Haelfte einer Aufwaerts-Rampe steht und nicht deutlich
 * nach unten schaut, will die naechste Rampe darueber setzen.
 */
export const RAMP_CHAIN_UP_DEG = 15;

/**
 * Blick nach unten, ab dem die naechste Rampe an eine bestehende
 * **Abwaerts**-Rampe andockt (Grad).
 */
export const RAMP_CHAIN_DOWN_DEG = 20;

/**
 * So weit muss der Spieler eine Abwaerts-Rampe hinuntergelaufen sein, damit die
 * naechste Rampe deterministisch anschliesst (Anteil der Rampenlaenge).
 */
export const RAMP_CHAIN_PROGRESS = 0.35;

/**
 * So nah muss der Spieler an der Rampenoberkante stehen, damit eine Bodenplatte
 * ueber der Rampe auf der naechsten Etage einrastet (Meter).
 */
export const RAMP_TOP_TOLERANCE = 1.25;

/**
 * Wie weit die vom Client gemeldete Fussposition von der Serversicht abweichen
 * darf, damit der Server sie fuer das Snapping uebernimmt. Innerhalb dieser
 * Toleranz ist die Vorschau exakt das, was gebaut wird; darueber gilt die
 * Serverposition (kein Bauen aus der Ferne).
 */
export const BUILD_AIM_TRUST_RADIUS = 2.5;

const DEG = Math.PI / 180;
const STEEP_DOWN_RAD = FLOOR_STEEP_DOWN_DEG * DEG;
const LOOK_UP_RAD = FLOOR_LOOK_UP_DEG * DEG;
const RAMP_DOWN_RAD = RAMP_DOWN_DEG * DEG;
const RAMP_DESCEND_RAD = RAMP_DESCEND_DEG * DEG;
const RAMP_CHAIN_UP_RAD = RAMP_CHAIN_UP_DEG * DEG;
const RAMP_CHAIN_DOWN_RAD = RAMP_CHAIN_DOWN_DEG * DEG;
const HALF_PI = Math.PI / 2;

export interface BuildAim {
  /** Fusspunkt des Spielers in Weltkoordinaten */
  feetX: number;
  feetY: number;
  feetZ: number;
  /** Gierwinkel in rad, 0 = -Z (Spielkonvention) */
  yaw: number;
  /** Neigung in rad, positiv = nach oben */
  pitchUp: number;
  /**
   * Steht der Spieler auf festem Grund?
   *
   * Nur dann baut ein steiler Blick nach unten **runter** (eine Etage tiefer
   * an der Kante). Im Fall bleibt es beim Abfangen auf der eigenen Etage -
   * eine Platte unter den Fuessen soll den Sturz stoppen, nicht verlaengern.
   */
  grounded?: boolean;
  /**
   * Ausdruecklicher Wunsch runterzubauen (vom Client mit Hysterese gesetzt).
   *
   * Der Client entscheidet einmal pro Frame, ob er an der Kante runterbaut,
   * statt bei jedem Grad um die 30-Grad-Schwelle zu springen - sonst zittert
   * die Vorschau zwischen zwei Etagen. Der Server rechnet mit demselben Wert
   * dasselbe Feld.
   */
  descend?: boolean;
  /**
   * Zelle der letzten Vorschau - Basis der Raster-Hysterese.
   *
   * Liegt der Zielpunkt nur knapp hinter einer Rasterlinie, bleibt es bei
   * dieser Zelle, statt bei jeder Mikro-Bewegung ins Nachbarfeld zu springen.
   * Der Server rechnet mit demselben Wert, damit Vorschau und Bauteil
   * zusammenbleiben.
   */
  snapFrom?: { gridX: number; gridZ: number };
  /**
   * Haupt-Baurichtung des laufenden Zugs (nur eine Achse, -1/0/1).
   *
   * Waende und Rampen richten sich danach aus, solange die rechte Maustaste
   * gedrueckt ist - so wandert die Zielzelle in einer geraden Reihe weiter,
   * statt bei einer kleinen Drehung seitlich zu kippen.
   */
  strokeDirection?: { x: number; z: number };
}

export interface SnappedBuildTarget {
  gridX: number;
  gridY: number;
  gridZ: number;
  /**
   * Drehung, mit der das Teil gebaut wird. Das Einrasten bestimmt sie selbst:
   * Wand quer zum Blick, Rampe in Laufrichtung bzw. an der Abbruchkante nach
   * unten. Nur der Boden braucht keine (`null` = 0 Grad).
   */
  rotationY: number | null;
  /** true = die Rampe rastet eine Etage tiefer (Blick steil nach unten). */
  rampDown: boolean;
  /**
   * true = das Teil haengt eine Etage **tiefer** an der Kante des Spielers
   * (Runterbauen vom Turm oder von der Mauer). Gilt fuer alle Bauteile.
   */
  descend: boolean;
  /**
   * Standhoehe **innerhalb** der Etage, wenn das Einrasten sie selbst bestimmt
   * (Rampen-Kette: die naechste Rampe sitzt buendig auf der vorigen).
   * `undefined` = der Aufrufer rechnet sie aus Gelaende und Spielerebene.
   */
  baseY?: number;
  insideArena: boolean;
  /** 3D-Zielpunkt vor dem Einrasten (Augen + Blick * BUILD_AIM_DISTANCE) */
  aimX: number;
  aimY: number;
  aimZ: number;
}

/**
 * Nachbarschaft des Zielfeldes - optionales Zusatzwissen fuer das Einrasten.
 *
 * Der reine Blickpunkt weiss nicht, ob unter den Fuessen eine Rampe steht.
 * Client und Server fuellen diese Abfrage aus ihrer Bauteil-Liste, damit die
 * Bodenplatte am oberen Rampenende sicher auf `gridY + 1` landet.
 */
export interface BuildNeighbourhood {
  /** Etage einer Rampe in dieser Zelle (null = keine Rampe) */
  rampLevelAt?: (gridX: number, gridZ: number) => number | null;
  /**
   * Rampe in dieser Zelle mit Drehung und Standhoehe.
   *
   * Fuer die Rampen-Kette: steht der Spieler auf einer Rampe, setzt die
   * naechste Rampe buendig an ihrer Ober- bzw. Unterkante an.
   */
  rampAt?: (
    gridX: number,
    gridZ: number
  ) => { level: number; rotationY: number; baseY: number } | null;
}

/** Augenhoehe ueber den Fuessen - fuer Client und Server derselbe Wert. */
export function buildEyeHeight(): number {
  return CAMERA.firstPerson.eyeHeight;
}

/** Blickvektor (normiert) aus Gier- und Neigungswinkel. */
export function buildLookDirection(yaw: number, pitchUp: number): {
  x: number;
  y: number;
  z: number;
} {
  const horizontal = Math.cos(pitchUp);
  return {
    x: -Math.sin(yaw) * horizontal,
    y: Math.sin(pitchUp),
    z: -Math.cos(yaw) * horizontal,
  };
}

/** Etage, in der die Fuesse stehen (deren Basis liegt unter den Fuessen). */
export function feetLevelOf(feetY: number): number {
  return worldToGridHeight(feetY);
}

/**
 * Etage einer Bodenplatte aus dem 3D-Zielpunkt.
 *
 * - flacher Blick: naechstgelegene Etage (`Math.round`)
 * - steil nach unten (< -35 Grad): Etage unter den Fuessen (Abfangen im Fall)
 * - nach oben (> +25 Grad): mindestens eine Etage ueber den Fuessen
 */
export function floorLevelForAim(pitchUp: number, aimY: number, feetY: number): number {
  const feetLevel = feetLevelOf(feetY);

  if (pitchUp <= -STEEP_DOWN_RAD) return feetLevel;

  const nearest = Math.round(aimY / GRID_HEIGHT);
  if (pitchUp >= LOOK_UP_RAD) return Math.max(nearest, feetLevel + 1);

  return nearest;
}

function wrapAngle(value: number): number {
  return Math.atan2(Math.sin(value), Math.cos(value));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Drehung fuer eine Rampe, die nach vorn hinunter fuehrt.
 *
 * Die hohe Kante zeigt zum Spieler (also entgegen dem Blick), die niedrige
 * Kante nach vorn. Konvention wie im Modell: 0 = hoch nach -Z, 90 = hoch nach
 * -X, 180 = hoch nach +Z, 270 = hoch nach +X.
 */
export function rampDownRotation(yaw: number): number {
  const highX = Math.sin(yaw);
  const highZ = Math.cos(yaw);

  if (Math.abs(highX) >= Math.abs(highZ)) return highX > 0 ? 270 : 90;
  return highZ > 0 ? 180 : 0;
}

/**
 * Drehung fuer eine Rampe, die nach vorn hinauffuehrt (Normalfall).
 *
 * Die hohe Kante liegt vor dem Spieler: man laeuft von der niedrigen Kante vor
 * den Fuessen hinauf. Damit braucht reines Maus-Bauen keine Dreh-Taste mehr -
 * die Rampe steht immer in Laufrichtung.
 */
export function rampUpRotation(yaw: number): number {
  // Hoch nach vorn = hoch entgegen der Blickrichtung der Abwaerts-Rampe
  return rampDownRotation(yaw + Math.PI);
}

/**
 * Richtung der **hohen** Rampenkante aus ihrer Drehung.
 *
 * Konvention wie im Modell: 0 = hoch nach -Z, 90 = hoch nach -X, 180 = hoch
 * nach +Z, 270 = hoch nach +X. Die Gegenrichtung ist die Laufrichtung der
 * Rampe (bergab).
 */
export function rampHighDirection(rotationY: number): { x: number; z: number } {
  switch (((Math.round(rotationY / 90) * 90) % 360 + 360) % 360) {
    case 0:
      return { x: 0, z: -1 };
    case 90:
      return { x: -1, z: 0 };
    case 180:
      return { x: 0, z: 1 };
    default:
      return { x: 1, z: 0 };
  }
}

/**
 * Drehung fuer eine Wand, die **quer** vor dem Spieler steht.
 *
 * Die Wand ist 4 m breit und 0,3 m duenn; bei Drehung 0 steht sie entlang Z
 * (schmale Seite nach -X). Quer vor dem Spieler heisst: die lange Kante liegt
 * links-rechts, die Flaeche schaut einen an. Gebaut wird deshalb 90 Grad
 * gedreht, sobald der Spieler eher in Z-Richtung schaut, sonst 0. (Eine Wand
 * ist unter 180 Grad symmetrisch - mehr als diese zwei Faelle gibt es nicht.)
 */
export function wallRotation(yaw: number): number {
  return Math.abs(Math.sin(yaw)) >= Math.abs(Math.cos(yaw)) ? 0 : 90;
}

/**
 * Waagerechte Rasterzelle mit **Hysterese**.
 *
 * Ohne sie springt die Vorschau an einer Rasterlinie bei jeder Mikro-Bewegung
 * ins Nachbarfeld ("flattern"). Mit ihr gilt: eine neue Zelle wird erst
 * genommen, wenn der Punkt mindestens `hysteresis` Meter hinter der Linie
 * liegt; sonst bleibt es bei der bisherigen Zelle (`previous`).
 *
 * Ein Sprung um zwei oder mehr Zellen (Teleport, neuer Blick) wird immer
 * uebernommen - die Hysterese bremst nur den Nachbarn.
 */
export function worldToGridHysteresis(
  value: number,
  previous: number | null | undefined,
  hysteresis: number = SNAP_HYSTERESIS
): number {
  const raw = Math.round(value / GRID_SIZE);
  if (previous === null || previous === undefined || !Number.isFinite(previous)) return raw;
  if (raw === previous) return raw;
  if (Math.abs(raw - previous) > 1) return raw;

  // Linie zwischen den beiden Zellen: Mitte zwischen den Mittelpunkten
  const boundary = (Math.max(raw, previous) - 0.5) * GRID_SIZE;
  const distance = raw > previous ? value - boundary : boundary - value;

  return distance >= hysteresis ? raw : previous;
}

/**
 * Haupt-Baurichtung einer Blickrichtung (nur eine Achse, -1/0/1).
 *
 * Waende und Rampen wandern damit in einer geraden Reihe, solange die rechte
 * Maustaste gedrueckt ist - eine kleine Drehung kippt die Zielzelle nicht
 * seitlich weg.
 */
export function dominantBuildDirection(yaw: number): { x: number; z: number } {
  const forwardX = -Math.sin(yaw);
  const forwardZ = -Math.cos(yaw);

  if (Math.abs(forwardX) >= Math.abs(forwardZ)) return { x: Math.sign(forwardX), z: 0 };
  return { x: 0, z: Math.sign(forwardZ) };
}

/**
 * Rampen-Kette: die naechste Rampe buendig an der vorigen.
 *
 * Steht der Spieler auf einer Rampe, setzt die naechste Rampe in der naechsten
 * Rasterzelle in **Laufrichtung der Rampe** an - aufwaerts eine Etage hoeher
 * (Unterkante = Oberkante der alten Rampe), abwaerts eine Etage tiefer
 * (Oberkante = Unterkante der alten). Drehung und Standhoehe werden von der
 * alten Rampe uebernommen, damit die Kette Kante an Kante schliesst.
 */
function rampChain(
  neighbourhood: BuildNeighbourhood | undefined,
  aim: BuildAim,
  pitchUp: number,
  feetCell: { gridX: number; gridZ: number },
  wantsDown: boolean
): {
  gridX: number;
  gridY: number;
  gridZ: number;
  rotationY: number;
  baseY: number;
  descend: boolean;
} | null {
  const ramp = neighbourhood?.rampAt?.(feetCell.gridX, feetCell.gridZ);
  if (!ramp) return null;

  // Wie weit ist der Spieler die Rampe hinuntergelaufen? 0 = hohe Kante,
  // 1 = niedrige Kante. Gemessen wird waagerecht entlang der Rampenachse.
  const centerX = gridCenter(feetCell.gridX);
  const centerZ = gridCenter(feetCell.gridZ);
  const high = rampHighDirection(ramp.rotationY);
  const walked = clamp(
    GRID_SIZE / 2 - ((aim.feetX - centerX) * high.x + (aim.feetZ - centerZ) * high.z),
    0,
    GRID_SIZE
  );
  const progress = walked / GRID_SIZE;

  // Abwaerts: Blick nach unten und mindestens 35 % hinabgelaufen. Die naechste
  // Rampe sitzt **deterministisch** eine Zelle weiter in Laufrichtung, eine
  // Etage tiefer und mit **identischer** Drehung - so bleibt die Kette bündig.
  if (
    wantsDown &&
    pitchUp < -RAMP_CHAIN_DOWN_RAD &&
    progress >= RAMP_CHAIN_PROGRESS &&
    ramp.level - 1 >= 0
  ) {
    return {
      gridX: feetCell.gridX - high.x,
      gridZ: feetCell.gridZ - high.z,
      gridY: ramp.level - 1,
      rotationY: ramp.rotationY,
      baseY: ramp.baseY,
      descend: true,
    };
  }

  // Aufwaerts: nicht nach unten geschaut und auf der oberen Haelfte (naeher an
  // der hohen Kante). Die naechste Rampe liegt eine Zelle hinter der hohen
  // Kante, eine Etage hoeher, gleiche Drehung. Die Schwelle ist bewusst
  // dieselbe wie unten (`wantsDown`): sonst faellt der Bereich -15 bis -25
  // Grad durch und die Kette reisst ab.
  if (!wantsDown && progress <= 0.5) {
    return {
      gridX: feetCell.gridX + high.x,
      gridZ: feetCell.gridZ + high.z,
      gridY: ramp.level + 1,
      rotationY: ramp.rotationY,
      baseY: ramp.baseY,
      descend: false,
    };
  }

  return null;
}

/**
 * Bodenplatte am Ende einer Rampe: buendig oben bzw. unten anschliessen.
 *
 * Steht der Spieler auf einer Rampe und hat eine **Bodenplatte** gewaehlt,
 * rastet sie deterministisch an das Ende, zu dem er schaut:
 *
 * - Blick nach vorn (>= -15 Grad): hinter die **hohe** Kante, eine Etage
 *   hoeher - die Platte schliesst an die Oberkante der Aufwaerts-Rampe an.
 * - Blick nach unten (< -20 Grad): hinter die **niedrige** Kante, auf derselben
 *   Etage - die Platte schliesst an die Unterkante der Abwaerts-Rampe an.
 *
 * In beiden Faellen muss der Spieler mindestens `RAMP_CHAIN_PROGRESS` (35 %)
 * von diesem Ende weg sein, damit die Kette erst auf der Rampe greift.
 */
function floorAtRampEnd(
  neighbourhood: BuildNeighbourhood | undefined,
  aim: BuildAim,
  pitchUp: number,
  feetCell: { gridX: number; gridZ: number }
): { gridX: number; gridY: number; gridZ: number; baseY: number } | null {
  const ramp = neighbourhood?.rampAt?.(feetCell.gridX, feetCell.gridZ);
  if (!ramp) return null;

  const centerX = gridCenter(feetCell.gridX);
  const centerZ = gridCenter(feetCell.gridZ);
  const high = rampHighDirection(ramp.rotationY);
  const highDistance = clamp(
    GRID_SIZE / 2 - ((aim.feetX - centerX) * high.x + (aim.feetZ - centerZ) * high.z),
    0,
    GRID_SIZE
  );
  const minDistance = RAMP_CHAIN_PROGRESS * GRID_SIZE;

  // Hoch: die Platte liegt hinter der hohen Kante, eine Etage hoeher
  if (pitchUp >= -RAMP_CHAIN_UP_RAD && highDistance >= minDistance) {
    return {
      gridX: feetCell.gridX + high.x,
      gridY: ramp.level + 1,
      gridZ: feetCell.gridZ + high.z,
      baseY: ramp.baseY,
    };
  }

  // Runter: die Platte liegt hinter der niedrigen Kante, gleiche Etage
  if (pitchUp < -RAMP_CHAIN_DOWN_RAD && GRID_SIZE - highDistance >= minDistance) {
    return {
      gridX: feetCell.gridX - high.x,
      gridY: ramp.level,
      gridZ: feetCell.gridZ - high.z,
      baseY: ramp.baseY,
    };
  }

  return null;
}

/**
 * Bodenplatte ueber dem oberen Rampenende.
 *
 * Steht der Spieler oben auf einer Rampe (Feld der Fuesse), gehoert die Platte
 * vor ihm auf die naechste Etage - sonst wuerde sie in die Schraege ragen.
 * Gibt `null` zurueck, wenn keine Rampe unter den Fuessen liegt oder der
 * Spieler noch zu weit unten steht.
 */
function rampTopFloorLevel(
  neighbourhood: BuildNeighbourhood | undefined,
  aim: BuildAim,
  levelFromAim: number
): number | null {
  const rampLevelAt = neighbourhood?.rampLevelAt;
  if (!rampLevelAt) return null;

  const rampLevel = rampLevelAt(worldToGrid(aim.feetX), worldToGrid(aim.feetZ));
  if (rampLevel === null) return null;

  const rampTopY = (rampLevel + 1) * GRID_HEIGHT;
  if (aim.feetY < rampTopY - RAMP_TOP_TOLERANCE) return null;

  return Math.max(levelFromAim, rampLevel + 1);
}

/**
 * Feld, in das gebaut wird - dieselbe Rechnung fuer Vorschau und Server.
 *
 * Bodenplatten folgen dem 3D-Blick (waagerecht also 3,8 m * cos(pitch)); Waende
 * und Rampen bleiben wie bisher eine Zelle vor der Figur auf der eigenen
 * Fussebene, damit ein flacher Blick nach unten sie nicht in die eigene Zelle
 * zieht.
 *
 * Die Drehung kommt aus dem Einrasten, nicht aus einer Dreh-Taste:
 * - Wand: quer vor dem Spieler (`wallRotation`).
 * - Rampe: in Laufrichtung hinauf (`rampUpRotation`), bei steilem Blick nach
 *   unten hinunter (`rampDownRotation`).
 *
 * Drei Sonderfaelle fuer das Hoch- und Runterbauen:
 * - Bodenplatte am oberen Rampenende: eine Etage hoeher (`gridY + 1`).
 * - Rampe bei steilem Blick nach unten (< -30 Grad): eine Etage tiefer
 *   (`gridY - 1`) und mit der hohen Kante zum Spieler.
 * - Boden bei steilem Blick nach unten: faengt eine Etage tiefer ab.
 * - Runterbauen: steht der Spieler fest und blickt steil nach unten, geht
 *   **jedes** Bauteil eine Etage tiefer und haengt an seiner Kante (Turm,
 *   halbhohe Mauer). Im Fall gilt das nicht - da faengt der Boden den Sturz.
 */
export function snapBuildTarget(
  pieceType: BuildPieceType,
  aim: BuildAim,
  /** Reichweite des Zielpunkts in Metern (Bau-Rucksack: +2 m) */
  aimDistance: number = BUILD_AIM_DISTANCE,
  /** Nachbarschaft fuer das Einrasten am Rampenende (optional) */
  neighbourhood?: BuildNeighbourhood
): SnappedBuildTarget {
  const yaw = wrapAngle(aim.yaw);
  const pitchUp = clamp(aim.pitchUp, -HALF_PI, HALF_PI);
  const reach = clamp(aimDistance, 1, 12);

  const eyeX = aim.feetX;
  const eyeY = aim.feetY + buildEyeHeight();
  const eyeZ = aim.feetZ;

  const direction = buildLookDirection(yaw, pitchUp);

  const aimX = eyeX + direction.x * reach;
  const aimY = eyeY + direction.y * reach;
  const aimZ = eyeZ + direction.z * reach;

  let gridX: number;
  let gridY: number;
  let gridZ: number;
  /** Waagerechter Zielpunkt vor dem Einrasten (Basis der Hysterese) */
  let targetX: number;
  let targetZ: number;
  let rotationY: number | null = null;
  let rampDown = false;
  let descend = false;
  /** Standhoehe aus dem Einrasten (Rampen-Kette); sonst rechnet der Aufrufer */
  let chainBaseY: number | undefined;

  // Steiler Blick nach unten: an der Kante wird runtergebaut. Unter Etage 0
  // gibt es nichts - dort bleibt es beim normalen Ziel.
  const canDescend = feetLevelOf(aim.feetY) - 1 >= 0;
  const steepDown = pitchUp <= -RAMP_DOWN_RAD && canDescend;
  const grounded = aim.grounded === true;
  // Rampen sind der Abgang: ab 25 Grad Blick nach unten geht es **zwingend**
  // hinunter (ohne festen Stand, denn wer schaut schon nach unten und will
  // hochbauen). Alle anderen Teile brauchen den festen Stand.
  const rampDownWish = pitchUp <= -RAMP_DESCEND_RAD && canDescend;
  // Der Client schickt seine Entscheidung mit (Bau-Strich-Sperre); ohne sie gilt
  // die reine Blickregel - so verhalten sich Bots und alte Clients wie bisher.
  const fallback = pieceType === 'ramp' ? rampDownWish : steepDown && grounded;
  const descending = canDescend && (aim.descend ?? fallback);

  if (pieceType === 'floor') {
    targetX = aimX;
    targetZ = aimZ;
    gridX = worldToGrid(targetX);
    gridZ = worldToGrid(targetZ);

    // Bodenplatte am Rampenende: deterministisch an Ober- bzw. Unterkante
    const rampPlate = floorAtRampEnd(neighbourhood, aim, pitchUp, {
      gridX: worldToGrid(aim.feetX),
      gridZ: worldToGrid(aim.feetZ),
    });

    if (rampPlate) {
      gridX = rampPlate.gridX;
      gridY = rampPlate.gridY;
      gridZ = rampPlate.gridZ;
      chainBaseY = rampPlate.baseY;
      rotationY = 0;
      descend = false;
      // Zelle steht fest - Hysterese waere hier falsch
      targetX = gridX * GRID_SIZE;
      targetZ = gridZ * GRID_SIZE;
    } else {
      // Blick auf die eigenen Fuesse (eigene Zelle): dort wird keine Etage
      // tiefer gebaut, sondern eine Platte auf Standhoehe - die verlaengert
      // die Plattform bis zur naechsten Rasterlinie.
      const ownCell =
        gridX === worldToGrid(aim.feetX) && gridZ === worldToGrid(aim.feetZ);
      descend = descending && !ownCell;

      if (descend) {
        // Runterbauen: die Platte haengt eine Etage tiefer an der Kante.
        gridY = feetLevelOf(aim.feetY) - 1;
      } else {
        gridY = floorLevelForAim(pitchUp, aimY, aim.feetY);

        const rampTop = rampTopFloorLevel(neighbourhood, aim, gridY);
        if (rampTop !== null) gridY = rampTop;
      }
    }
  } else {
    // Waende und Rampen: **genau eine Zelle** vor dem Spieler, in der
    // Hauptrichtung (im Zug die beim Druecken gewaehlte). Frueher wurde der
    // Zielpunkt 3,8 m voraus projiziert - je nach Stand in der Zelle landete
    // das Teil dann mal eine, mal zwei Zellen weit weg, und Reihen waren
    // schief. Eine Zelle voraus ist immer angrenzend und damit lueckenlos.
    const stroke = aim.strokeDirection;
    const axisOnly = stroke && (stroke.x !== 0 || stroke.z !== 0);
    const step = axisOnly ? stroke! : dominantBuildDirection(yaw);
    const feetCellX = worldToGrid(aim.feetX);
    const feetCellZ = worldToGrid(aim.feetZ);
    gridX = feetCellX + step.x;
    gridZ = feetCellZ + step.z;
    // Zelle steht fest - Hysterese bekommt die Zellmitte
    targetX = gridX * GRID_SIZE;
    targetZ = gridZ * GRID_SIZE;

    // Rampen-Kette: steht der Spieler auf einer Rampe, dockt die naechste
    // buendig darueber (aufwaerts) bzw. darunter (abwaerts) an.
    const chain =
      pieceType === 'ramp'
        ? rampChain(
            neighbourhood,
            aim,
            pitchUp,
            { gridX: worldToGrid(aim.feetX), gridZ: worldToGrid(aim.feetZ) },
            aim.descend ?? descending
          )
        : null;

    if (chain) {
      gridX = chain.gridX;
      gridZ = chain.gridZ;
      gridY = chain.gridY;
      rotationY = chain.rotationY;
      descend = chain.descend;
      chainBaseY = chain.baseY;
      rampDown = chain.descend;
      // Die Kette bestimmt Zelle und Etage - Hysterese waere hier falsch
      targetX = gridX * GRID_SIZE;
      targetZ = gridZ * GRID_SIZE;
    } else if (descending) {
      // Abbruchkante: das Teil haengt eine Etage tiefer. Eine Rampe fuehrt
      // dabei mit der hohen Kante zum Spieler hinunter.
      gridY = feetLevelOf(aim.feetY) - 1;
      descend = true;
      if (pieceType === 'ramp') {
        rotationY = rampDownRotation(yaw);
        rampDown = true;
      } else {
        // Wand quer vor dem Spieler - sie haengt mit ihrer Oberkante an
        // dessen Ebene.
        rotationY = wallRotation(yaw);
      }
    } else {
      gridY = feetLevelOf(aim.feetY);
      // Rampe in Laufrichtung hinauf, Wand quer vor dem Spieler - beides ohne
      // zusaetzliche Dreh-Taste.
      rotationY = pieceType === 'ramp' ? rampUpRotation(yaw) : wallRotation(yaw);
    }
  }

  // Raster-Hysterese: an einer Linie bleibt es bei der bisherigen Zelle, bis
  // der Zielpunkt deutlich (0,35 m) hinter ihr liegt.
  if (aim.snapFrom) {
    gridX = worldToGridHysteresis(targetX, aim.snapFrom.gridX);
    gridZ = worldToGridHysteresis(targetZ, aim.snapFrom.gridZ);
  }

  return {
    gridX,
    gridY,
    gridZ,
    rotationY,
    rampDown,
    descend,
    baseY: chainBaseY,
    insideArena: isGridInsideArena(gridX, gridY, gridZ),
    aimX,
    aimY,
    aimZ,
  };
}

/**
 * Blickdaten gegen die Serversicht abgleichen.
 *
 * Der Client rechnet mit seiner vorausberechneten Position. Solange die nah an
 * der autoritativen Position liegt, wird sie uebernommen - dann ist das gebaute
 * Feld exakt das der Vorschau. Weicht sie weit ab (Teleport-Versuch, alte
 * Nachricht), gilt die Serverposition.
 */
export function alignBuildAim(
  aim: BuildAim,
  authoritative: { x: number; y: number; z: number }
): BuildAim {
  const drift = Math.hypot(aim.feetX - authoritative.x, aim.feetZ - authoritative.z);
  const heightDrift = Math.abs(aim.feetY - authoritative.y);

  if (drift <= BUILD_AIM_TRUST_RADIUS && heightDrift <= BUILD_AIM_TRUST_RADIUS) return aim;

  return {
    ...aim,
    feetX: authoritative.x,
    feetY: authoritative.y,
    feetZ: authoritative.z,
  };
}

/** Blickdaten aus einer Netzwerknachricht pruefen und begradigen. */
export function normalizeBuildAim(raw: unknown): BuildAim | null {
  if (!raw || typeof raw !== 'object') return null;

  const value = raw as Partial<BuildAim>;
  const numbers = [value.feetX, value.feetY, value.feetZ, value.yaw, value.pitchUp];
  if (!numbers.every((entry) => typeof entry === 'number' && Number.isFinite(entry))) return null;

  return {
    feetX: value.feetX as number,
    feetY: value.feetY as number,
    feetZ: value.feetZ as number,
    yaw: wrapAngle(value.yaw as number),
    pitchUp: clamp(value.pitchUp as number, -HALF_PI, HALF_PI),
    // Runterbauen braucht festen Grund - der Client schickt das mit.
    grounded: value.grounded === true,
    // Ausdrueckliche Entscheidung des Clients (Hysterese gegen Zittern)
    descend:
      value.descend === true ? true : value.descend === false ? false : undefined,
    // Zelle der letzten Vorschau (Raster-Hysterese) - nur ganze Zahlen
    snapFrom:
      value.snapFrom &&
      Number.isFinite(value.snapFrom.gridX) &&
      Number.isFinite(value.snapFrom.gridZ)
        ? {
            gridX: Math.round(value.snapFrom.gridX as number),
            gridZ: Math.round(value.snapFrom.gridZ as number),
          }
        : undefined,
    // Haupt-Baurichtung des Zugs: nur eine Achse, -1/0/1
    strokeDirection:
      value.strokeDirection &&
      Number.isFinite(value.strokeDirection.x) &&
      Number.isFinite(value.strokeDirection.z)
        ? {
            x: Math.sign(value.strokeDirection.x as number),
            z: Math.sign(value.strokeDirection.z as number),
          }
        : undefined,
  };
}

/** Grad in die Neigungskonvention dieses Moduls umrechnen (positiv = oben). */
export function degreesToPitchUp(degrees: number): number {
  return degrees * DEG;
}
