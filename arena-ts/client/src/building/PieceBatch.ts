import * as THREE from 'three';

import {
  BUILD_FOUNDATION,
  BUILD_PIECE_SNAP_MS,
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
 * PieceBatch - zeichnet alle platzierten Bauteile instanziert.
 *
 * Vorher war jedes Bauteil eine Gruppe mit eigenem Mesh und **eigenem
 * Material** (Farbe und Schadensstufe steckten darin): ein Draw-Call pro
 * Wand. Baut ein Bot viel, steigt die Zahl entsprechend - Spitzenframes mit
 * acht Bots lagen bei ueber 700 Draw-Calls.
 *
 * Hier gibt es je Bauteilart **und Schadensstufe** einen `InstancedMesh`
 * (hoechstens neun, angelegt erst beim ersten Teil dieser Art). Die
 * Schadensstufe ist bewusst keine Instanzfarbe: gelb und rot sind *Emissive*,
 * und das laesst sich je Instanz nicht setzen. Deshalb wandert ein
 * beschaedigtes Teil in den Pott seiner Stufe - das passiert beim Treffer,
 * nicht pro Frame.
 *
 * Die Einrast-Animation (82 % -> 100 % in 80 ms) steckt in der Matrix: nur
 * frisch platzierte Teile werden ein paar Frames lang neu geschrieben.
 */

/** Schadensstufe, wie sie auch die Farbe bestimmt. */
export type PieceStage = 'healthy' | 'damaged' | 'critical';

interface Piece {
  type: BuildPieceType;
  stage: PieceStage;
  position: THREE.Vector3;
  rotationY: number;
  scale: number;
  spawnedAt: number;
}

interface Pool {
  mesh: THREE.InstancedMesh;
  type: BuildPieceType;
  stage: PieceStage;
  capacity: number;
  /** Belegte Plaetze liegen dicht: 0 bis count-1 */
  ids: (string | undefined)[];
  count: number;
}

/** Wie viele Teile ein Pott ohne Neuaufbau fasst. */
const INITIAL_CAPACITY = 32;

/** Lokale Lage des Meshes in der Bauteil-Gruppe (wie `pieceMesh.ts`). */
function localMatrix(type: BuildPieceType): THREE.Matrix4 {
  const matrix = new THREE.Matrix4();
  if (type === 'ramp') matrix.makeRotationX(Math.PI / 4);
  const height = getPieceConfig(type).height;
  // Das Fundament reicht unter die Standflaeche; die Oberkante bleibt oben.
  const foundation = BUILD_FOUNDATION[type];
  matrix.setPosition(0, (height - foundation) / 2, 0);
  // Rampe: Platte so weit unter die Diagonale, dass ihre Oberflaeche auf der
  // Ideallinie liegt (sonst steht sie 0,21 m ueber der Bodenplatte).
  if (type === 'ramp') matrix.setPosition(0, height / 2 - RAMP_SURFACE_OFFSET, 0);
  return matrix;
}

function geometryFor(type: BuildPieceType): THREE.BufferGeometry {
  const config = getPieceConfig(type);
  const height = config.height + BUILD_FOUNDATION[type];
  if (type === 'wall') return new THREE.BoxGeometry(WALL_LENGTH, height, WALL_THICKNESS);
  if (type === 'floor') return new THREE.BoxGeometry(GRID_SIZE, height, GRID_SIZE);
  // Rampe: duenne Platte, um 45 Grad gekippt - steigt zur -Z-Kante an
  return new THREE.BoxGeometry(GRID_SIZE, RAMP_PLATE_THICKNESS, GRID_SIZE * Math.SQRT2);
}

export class PieceBatch {
  public readonly root = new THREE.Group();

  private readonly pieces = new Map<string, Piece>();
  /** Bauteil-Id -> Pott und Index darin */
  private readonly slots = new Map<string, { pool: Pool; index: number }>();
  private readonly pools = new Map<string, Pool>();
  private readonly geometries = new Map<BuildPieceType, THREE.BufferGeometry>();
  private readonly materials = new Map<string, THREE.MeshStandardMaterial>();
  private readonly locals = new Map<BuildPieceType, THREE.Matrix4>();
  private readonly matrix = new THREE.Matrix4();
  private readonly scale = new THREE.Vector3();

  public constructor(parent: THREE.Object3D) {
    this.root.name = 'build-pieces';
    parent.add(this.root);
  }

  public get size(): number {
    return this.pieces.size;
  }

  /**
   * Bauteil anlegen oder aktualisieren. Liefert `true`, wenn ein **neues**
   * Teil dazugekommen ist - dann muss die Schattenkarte neu gebacken werden.
   *
   * Eine neue Schadensstufe meldet bewusst nichts: sie aendert nur Farbe und
   * Emissive, nicht die Silhouette. Sonst wuerde jeder Treffer auf eine Wand
   * ein Schatten-Rebake ausloesen - bei acht Bots fast jeder Frame.
   */
  public upsert(
    id: string,
    type: BuildPieceType,
    gridX: number,
    gridY: number,
    gridZ: number,
    rotationY: number,
    baseY: number,
    stage: PieceStage,
    now: number
  ): boolean {
    const existing = this.pieces.get(id);

    if (existing && existing.stage === stage && existing.type === type) {
      // Nur die Einrast-Animation braucht noch neue Matrizen.
      if (now - existing.spawnedAt < BUILD_PIECE_SNAP_MS) {
        existing.scale = this.snapScale(now, existing.spawnedAt);
        this.writeOne(id, existing);
      }
      return false;
    }

    if (existing) this.release(id);

    const piece: Piece = {
      type,
      stage,
      // Waende sitzen auf der Zellkante - der Versatz gehoert in die Weltmatrix.
      // Bodenplatten 5 cm über die Geländekante heben: sonst z-fighten sie
      // mit dem Terrain und flimmern aus der Distanz.
      position: new THREE.Vector3(
        gridCenter(gridX) + piecePlacementOffset(type, rotationY).x,
        gridBase(gridY) + baseY,
        gridCenter(gridZ) + piecePlacementOffset(type, rotationY).z
      ),
      rotationY: (normalizeRotation(rotationY) * Math.PI) / 180,
      scale: 0.82,
      spawnedAt: now,
    };

    this.pieces.set(id, piece);
    this.attach(id, piece);
    return existing === undefined;
  }

  public remove(id: string): boolean {
    if (!this.pieces.has(id)) return false;
    this.release(id);
    this.pieces.delete(id);
    return true;
  }

  /** Einrast-Animation fortschreiben (einmal pro Frame). */
  public update(now: number): void {
    for (const [id, piece] of this.pieces) {
      if (now - piece.spawnedAt >= BUILD_PIECE_SNAP_MS) {
        // Letzter Schritt: genau einmal auf 100 % schreiben, dann nie wieder.
        if (piece.scale === 1) continue;
        piece.scale = 1;
        this.writeOne(id, piece);
        continue;
      }
      piece.scale = this.snapScale(now, piece.spawnedAt);
      this.writeOne(id, piece);
    }
  }

  public dispose(): void {
    for (const pool of this.pools.values()) {
      pool.mesh.removeFromParent();
      pool.mesh.dispose();
    }
    this.pools.clear();
    for (const material of this.materials.values()) material.dispose();
    this.materials.clear();
    for (const geometry of this.geometries.values()) geometry.dispose();
    this.geometries.clear();
    this.pieces.clear();
    this.slots.clear();
    this.root.removeFromParent();
    this.root.clear();
  }

  // --- intern ------------------------------------------------------------

  private snapScale(now: number, spawnedAt: number): number {
    // easeOutCubic von 0.82 auf 1.0 (wie die alte Gruppen-Skalierung)
    const t = Math.max(0, Math.min(1, (now - spawnedAt) / BUILD_PIECE_SNAP_MS));
    return 0.82 + 0.18 * (1 - Math.pow(1 - t, 3));
  }

  private attach(id: string, piece: Piece): void {
    const pool = this.poolFor(piece.type, piece.stage);
    if (pool.count === pool.capacity) this.grow(pool);

    const index = pool.count;
    pool.ids[index] = id;
    pool.count += 1;
    this.slots.set(id, { pool, index });

    this.writeMatrix(piece, this.matrix);
    pool.mesh.setMatrixAt(index, this.matrix);
    pool.mesh.count = pool.count;
    pool.mesh.instanceMatrix.needsUpdate = true;
    pool.mesh.computeBoundingSphere();
  }

  /** Platz freigeben: das letzte Teil rueckt nach (Plaetze bleiben dicht). */
  private release(id: string): void {
    const slot = this.slots.get(id);
    if (!slot) return;

    const { pool, index } = slot;
    const last = pool.count - 1;
    const movedId = pool.ids[last];

    if (index !== last && movedId) {
      pool.ids[index] = movedId;
      const moved = this.slots.get(movedId);
      if (moved) moved.index = index;
      const piece = this.pieces.get(movedId);
      if (piece) {
        this.writeMatrix(piece, this.matrix);
        pool.mesh.setMatrixAt(index, this.matrix);
      }
    }

    pool.ids[last] = undefined;
    pool.count = last;
    pool.mesh.count = pool.count;
    pool.mesh.instanceMatrix.needsUpdate = true;
    pool.mesh.computeBoundingSphere();
    this.slots.delete(id);
  }

  private poolFor(type: BuildPieceType, stage: PieceStage): Pool {
    const key = `${type}:${stage}`;
    const existing = this.pools.get(key);
    if (existing) return existing;

    const pool: Pool = {
      mesh: this.createMesh(type, stage, INITIAL_CAPACITY),
      type,
      stage,
      capacity: INITIAL_CAPACITY,
      ids: new Array<string | undefined>(INITIAL_CAPACITY).fill(undefined),
      count: 0,
    };
    this.pools.set(key, pool);
    return pool;
  }

  private createMesh(type: BuildPieceType, stage: PieceStage, capacity: number): THREE.InstancedMesh {
    const geometry = this.geometries.get(type) ?? this.createdGeometry(type);
    const mesh = new THREE.InstancedMesh(geometry, this.materialFor(type, stage), capacity);
    mesh.name = `build-${type}-${stage}`;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // Instanzen liegen ueber die ganze 480-m-Welt verteilt. Three culled sie
    // sonst gegen eine Kugel am Ursprung und schneidet ferne Bauteile weg.
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.count = 0;
    this.root.add(mesh);
    return mesh;
  }

  private createdGeometry(type: BuildPieceType): THREE.BufferGeometry {
    const geometry = geometryFor(type);
    this.geometries.set(type, geometry);
    this.locals.set(type, localMatrix(type));
    return geometry;
  }

  private materialFor(type: BuildPieceType, stage: PieceStage): THREE.MeshStandardMaterial {
    const key = `${type}:${stage}`;
    const existing = this.materials.get(key);
    if (existing) return existing;

    const color = getPieceConfig(type).color;
    const material = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.6,
      metalness: 0.25,
      // Duenne Bodenplatten und Waende sollen auch von unten/innen sichtbar sein
      side: THREE.DoubleSide,
      emissive: color,
      emissiveIntensity: 0.08,
    });

    if (stage === 'damaged') {
      material.emissive.setHex(0xfacc15);
      material.emissiveIntensity = 0.35;
    } else if (stage === 'critical') {
      material.emissive.setHex(0xf87171);
      material.emissiveIntensity = 0.6;
    }

    this.materials.set(key, material);
    return material;
  }

  /** Pott verdoppeln: neues InstancedMesh mit doppelter Groesse, Matrizen umziehen. */
  private grow(pool: Pool): void {
    const capacity = pool.capacity * 2;
    const old = pool.mesh;
    const mesh = this.createMesh(pool.type, pool.stage, capacity);
    mesh.name = old.name;

    for (let index = 0; index < pool.count; index += 1) {
      const id = pool.ids[index];
      const piece = id ? this.pieces.get(id) : undefined;
      if (!piece) continue;
      this.writeMatrix(piece, this.matrix);
      mesh.setMatrixAt(index, this.matrix);
    }

    mesh.count = pool.count;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();

    old.removeFromParent();
    old.dispose();

    pool.mesh = mesh;
    pool.capacity = capacity;
    pool.ids.length = capacity;
  }

  private writeOne(id: string, piece: Piece): void {
    const slot = this.slots.get(id);
    if (!slot) return;
    this.writeMatrix(piece, this.matrix);
    slot.pool.mesh.setMatrixAt(slot.index, this.matrix);
    slot.pool.mesh.instanceMatrix.needsUpdate = true;
  }

  /** Matrix = Position * Drehung * Skalierung * lokale Lage des Typs. */
  private writeMatrix(piece: Piece, out: THREE.Matrix4): void {
    const local = this.locals.get(piece.type) ?? localMatrix(piece.type);
    this.scale.setScalar(piece.scale);
    out.makeRotationY(piece.rotationY);
    out.scale(this.scale);
    out.setPosition(piece.position);
    out.multiply(local);
  }
}
