import * as THREE from 'three';

import {
  GRID_SIZE,
  getPieceConfig,
  gridBase,
  gridCenter,
  normalizeRotation,
  type BuildPieceType,
} from '@arena/shared/building/BuildingConfig';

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

  group.position.set(
    gridCenter(gridX),
    gridBase(gridY) + baseY + (type === 'floor' ? 0.05 : 0),
    gridCenter(gridZ)
  );
  group.rotation.y = (normalizeRotation(rotationY) * Math.PI) / 180;

  let geometry: THREE.BufferGeometry;
  // Bodenplatten liegen 5 cm hoeher und sind 5 cm duenner - die Oberkante
  // bleibt auf der Kollision, die Unterseite z-fightet nicht mit dem Terrain.
  const height = config.height - (type === 'floor' ? 0.05 : 0);

  if (type === 'wall') {
    geometry = new THREE.BoxGeometry(config.width, config.height, config.depth);
  } else if (type === 'floor') {
    geometry = new THREE.BoxGeometry(GRID_SIZE, height, GRID_SIZE);
  } else {
    // Rampe: duenne Platte, um 45 Grad gekippt - steigt zur -Z-Kante an
    geometry = new THREE.BoxGeometry(GRID_SIZE, 0.3, GRID_SIZE * Math.SQRT2);
  }

  const mesh = new THREE.Mesh(geometry);

  if (type === 'wall') {
    mesh.position.y = config.height / 2;
  } else if (type === 'floor') {
    mesh.position.y = height / 2;
  } else {
    mesh.position.y = config.height / 2;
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
