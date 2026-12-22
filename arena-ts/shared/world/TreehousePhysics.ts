/**
 * TreehousePhysics - die Rapier-Collider des Baumhaus-Dorfs.
 *
 * Dieselbe Funktion baut der Server (autoritative Simulation) und der Client
 * (eigene Kapsel, Treffer-Erkennung). Weil beide aus `TreehouseVillage`
 * dieselben Zahlen lesen, koennen die Collider nicht auseinander laufen.
 *
 * Zwei Sorten:
 *
 * - **Bauwerk** (`arena`) - Stamm, Veranda, Kabinenwaende und Dach. Statisch,
 *   nicht zerstoerbar.
 * - **Planke** (`piece`) - jede Planke ist ein eigenes Bauteil mit
 *   `ownerId = Plank-ID`. Schuss- und Nahkampf-Raycasts melden damit genau
 *   die getroffene Planke, und der Server kann sie einzeln abrechnen.
 *
 * Die Planken liegen bewusst *nicht* in `map.boxes`: sie verschwinden einzeln
 * aus der Welt, waehrend die Karte statisch ist.
 */

import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { TreehouseSite, TreehouseVillage } from './TreehouseVillage';
import { TREEHOUSE } from './TreehouseVillage';

const DEG = Math.PI / 180;

/** Ein Collider, wie ihn `PhysicsWorld.addBox` zurueckgibt. */
export type TreehouseCollider = ReturnType<PhysicsWorld['addBox']>;

/** Halbe Dicke des Verandabodens (Meter). */
const DECK_HALF = 0.175;
/** Halbe Wandstaerke der Kabine. */
const WALL_HALF = 0.1;
/** Halbe Breite der offenen Tuer (1,4 m Durchgang). */
const DOOR_HALF = 0.7;

/** Lokaler Punkt (Kabinenraum) in Weltkoordinaten. */
function toWorld(site: TreehouseSite, x: number, z: number): { x: number; z: number } {
  const angle = site.rotY * DEG;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    x: site.x + x * cos + z * sin,
    z: site.z - x * sin + z * cos,
  };
}

/** Ein Stueck Verandaboden (Ringsegment) in die Physik haengen. */
function addVeranda(physics: PhysicsWorld, site: TreehouseSite): number {
  let count = 0;

  // Mittelstueck unter der Kabine - schliesst den Ring nach innen.
  physics.addBox({
    x: site.x,
    y: site.deckY - DECK_HALF,
    z: site.z,
    halfX: site.cabinHalf + 0.1,
    halfY: DECK_HALF,
    halfZ: site.cabinHalf + 0.1,
    kind: 'arena',
  });
  count += 1;

  // Acht Segmente: die runde Veranda als begehbarer Ring. Die Segmente
  // ueberlappen an den Ecken, damit niemand zwischen zwei Platten faellt.
  const segments = 8;
  const radius = site.deckRadius - TREEHOUSE.verandaWidth / 2;
  const chord = 2 * radius * Math.sin(Math.PI / segments);

  for (let index = 0; index < segments; index += 1) {
    const angle = (index / segments) * Math.PI * 2;
    const x = site.x + Math.cos(angle) * radius;
    const z = site.z + Math.sin(angle) * radius;

    physics.addBox({
      x,
      y: site.deckY - DECK_HALF,
      z,
      // Lokal X zeigt radial (Verandabreite), lokal Z tangential (Sehne).
      // Die Drehung -a legt die lange Seite an die Tangente; mit +90 statt -a
      // stuende das Segment quer und wuerde die Aufstiegs-Rampe sperren.
      halfX: TREEHOUSE.verandaWidth / 2,
      halfY: DECK_HALF,
      halfZ: chord * 0.52,
      rotationYDeg: -angle / DEG,
      kind: 'arena',
    });
    count += 1;
  }

  return count;
}

/**
 * Kabine: vier Waende mit offener Tuer auf der Dorfseite (lokal +Z), ein
 * Sturz ueber dem Durchgang und zwei Dachplatten.
 */
function addCabin(physics: PhysicsWorld, site: TreehouseSite): number {
  let count = 0;
  const y = site.deckY + site.cabinHeight / 2;
  const wall = (localX: number, localZ: number, halfX: number, halfZ: number): void => {
    const point = toWorld(site, localX, localZ);
    physics.addBox({
      x: point.x,
      y,
      z: point.z,
      halfX,
      halfY: site.cabinHeight / 2,
      halfZ,
      rotationYDeg: site.rotY,
      kind: 'arena',
    });
    count += 1;
  };

  wall(0, -site.cabinHalf, site.cabinHalf, WALL_HALF);
  wall(-site.cabinHalf, 0, WALL_HALF, site.cabinHalf);
  wall(site.cabinHalf, 0, WALL_HALF, site.cabinHalf);

  // Vorderseite mit Tuer: zwei Wandstuecke, dazwischen bleibt der Durchgang.
  const sideHalf = (site.cabinHalf - DOOR_HALF) / 2;
  const sideCenter = DOOR_HALF + sideHalf;
  wall(-sideCenter, site.cabinHalf, sideHalf, WALL_HALF);
  wall(sideCenter, site.cabinHalf, sideHalf, WALL_HALF);

  // Sturz ueber der Tuer (2,1 m lichte Hoehe)
  const lintelBottom = 2.1;
  const lintel = toWorld(site, 0, site.cabinHalf);
  physics.addBox({
    x: lintel.x,
    y: site.deckY + (lintelBottom + site.cabinHeight) / 2,
    z: lintel.z,
    halfX: DOOR_HALF,
    halfY: (site.cabinHeight - lintelBottom) / 2,
    halfZ: WALL_HALF,
    rotationYDeg: site.rotY,
    kind: 'arena',
  });
  count += 1;

  // Schraegdach: zwei Platten, First in lokaler X-Richtung.
  const overhang = 0.45;
  const run = site.cabinHalf + overhang;
  const pitch = Math.atan2(site.roofRise, run);
  const panelHalf = Math.hypot(run, site.roofRise) / 2;

  for (const side of [-1, 1] as const) {
    const point = toWorld(site, 0, (side * run) / 2);
    physics.addBox({
      x: point.x,
      y: site.deckY + site.cabinHeight + site.roofRise / 2,
      z: point.z,
      halfX: site.cabinHalf + 0.4,
      halfY: 0.12,
      halfZ: panelHalf,
      rotationXDeg: (side * pitch) / DEG,
      rotationYDeg: site.rotY,
      kind: 'arena',
    });
    count += 1;
  }

  return count;
}

/** Alle statischen Collider eines Dorfes eintragen (Stamm, Veranda, Kabine). */
export function addTreehouseStructurePhysics(
  physics: PhysicsWorld,
  village: TreehouseVillage
): number {
  let count = 0;

  for (const site of village.treehouses) {
    // Der Stamm reicht vom Boden bis unter den First - oben traegt er die Krone.
    const trunkBottom = site.groundY - 0.6;
    const trunkTop = site.deckY + site.cabinHeight + site.roofRise * 0.4;

    physics.addCylinder({
      x: site.x,
      y: (trunkBottom + trunkTop) / 2,
      z: site.z,
      radius: site.trunkRadius,
      halfHeight: (trunkTop - trunkBottom) / 2,
      kind: 'arena',
    });
    count += 1;

    count += addVeranda(physics, site);
    count += addCabin(physics, site);
  }

  return count;
}

/**
 * Jede Planke als eigenes, zerstoerbares Bauteil eintragen.
 *
 * `ownerId` ist die Plank-ID - damit landet ein Treffer aus Raycast oder
 * Projektil direkt im `BridgePlankSystem`.
 */
export function addTreehousePlankPhysics(
  physics: PhysicsWorld,
  village: TreehouseVillage
): Map<string, TreehouseCollider> {
  const colliders = new Map<string, TreehouseCollider>();

  for (const plank of village.planks) {
    colliders.set(
      plank.id,
      physics.addBox({
        x: plank.x,
        y: plank.y - plank.halfThick,
        z: plank.z,
        halfX: plank.halfWidth,
        halfY: plank.halfThick,
        halfZ: plank.halfLength,
        rotationXDeg: plank.rotX,
        rotationYDeg: plank.rotY,
        kind: 'piece',
        ownerId: plank.id,
      })
    );
  }

  return colliders;
}
