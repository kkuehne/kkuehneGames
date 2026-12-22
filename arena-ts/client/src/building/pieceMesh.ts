import * as THREE from 'three';

import {
  BUILD_FOUNDATION,
  GRID_SIZE,
  RAMP_PLATE_THICKNESS,
  RAMP_SURFACE_OFFSET,
  WALL_LENGTH,
  WALL_THICKNESS,
  getPieceConfig,
  gridBase,
  gridCenter,
  normalizeRotation,
  type BuildPieceType,
} from '@arena/shared/building/BuildingConfig';
import { piecePlacementOffset } from '@arena/shared/building/BuildingMath';

/**
 * Baut das 3D-Modell eines Bauteils in Weltkoordinaten.
 * Wird von der Vorschau (halbtransparent) und von der fertigen Darstellung benutzt.
 */
export function createPieceGroup(
  type: BuildPieceType,
  gridX: number,
  gridY: number,
  gridZ: number,
  rotationY: number,
  /** Gelaendehoehe unter dem Feld (0 auf flachem Grund) */
  baseY = 0
): THREE.Group {
  const config = getPieceConfig(type);
  const group = new THREE.Group();

  // Waende stehen auf der Zellkante (2,00 m von der Mitte), nicht in der Mitte:
  // vier Waende + Boden + Dach schliessen zur dichten Box.
  const offset =
    type === 'wall' ? piecePlacementOffset(type, rotationY) : { x: 0, z: 0 };

  group.position.set(
    gridCenter(gridX) + offset.x,
    gridBase(gridY) + baseY,
    gridCenter(gridZ) + offset.z
  );
  group.rotation.y = (normalizeRotation(rotationY) * Math.PI) / 180;

  let geometry: THREE.BufferGeometry;
  // Fundament reicht unter die Standflaeche: keine Fuge an Gelände- und
  // Gebaeudekanten, die Oberkante bleibt exakt auf der Kollision.
  const foundation = BUILD_FOUNDATION[type];
  const height = config.height + foundation;

  if (type === 'wall') {
    // 4,00 m lang (X), 4,00 m hoch, 0,28 m dick (Z) - die Drehung legt die Wand
    // auf die passende Zellkante.
    geometry = new THREE.BoxGeometry(WALL_LENGTH, height, WALL_THICKNESS);
  } else if (type === 'floor') {
    geometry = new THREE.BoxGeometry(GRID_SIZE, height, GRID_SIZE);
  } else {
    // Rampe: duenne Platte, um 45 Grad gekippt - steigt zur -Z-Kante an
    geometry = new THREE.BoxGeometry(GRID_SIZE, RAMP_PLATE_THICKNESS, GRID_SIZE * Math.SQRT2);
  }

  const mesh = new THREE.Mesh(geometry);

  if (type === 'wall') {
    mesh.position.y = (config.height - foundation) / 2;
  } else if (type === 'floor') {
    mesh.position.y = (config.height - foundation) / 2;
  } else {
    mesh.position.y = config.height / 2 - RAMP_SURFACE_OFFSET;
    mesh.rotation.x = Math.PI / 4;
  }

  mesh.castShadow = true;
  mesh.receiveShadow = true;

  group.add(mesh);
  return group;
}

/** Zellschluessel wie im Server (ein Bauteil pro Feld). */
export function cellKeyOf(gridX: number, gridY: number, gridZ: number): string {
  return `${gridX},${gridY},${gridZ}`;
}
