import * as THREE from 'three';

import { OPEN_WORLD, WORLD } from '@arena/shared/config/GameConfig';
import type { ArenaMap } from '@arena/shared/map/MapTemplates';
import type { TerrainGenerator } from '@arena/shared/terrain/TerrainGenerator';
import type { PhysicsWorld } from '@arena/shared/physics/PhysicsWorld';
import type { JumpPad } from '@arena/shared/movement/JumpPads';
import {
  chunkCount,
  chunkExtent,
} from '@arena/shared/world/WorldGenerator';

import { JumpPadView } from './JumpPadView.ts';
import { TerrainBatch } from './TerrainBatch.ts';
import { TerrainRenderer } from './TerrainRenderer.ts';

/** Ein geladener Chunk: Grenzen in Weltkoordinaten und sein Physik-Collider. */
interface ChunkEntry {
  readonly key: string;
  readonly ix: number;
  readonly iz: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  collider: ReturnType<PhysicsWorld['addTerrainRegion']> | null;
}

export interface ChunkManagerOptions {
  /** Radius in Chunks um den Spieler (2 = 5 x 5 Chunks = 320 m Kantenlaenge) */
  readonly viewRadius?: number;
}

/**
 * ChunkManager - laedt die offene Welt in 64 x 64 m-Stuecken.
 *
 * Die Welt ist 480 m gross, gezeichnet wird immer nur die Umgebung des
 * Spielers. Jeder aktive Chunk bekommt:
 *
 * 1. eine Gelaende-Geometrie mit Biomfarben (`TerrainRenderer`), die der
 *    `TerrainBatch` je Reihe zu einem Mesh verschmilzt,
 * 2. ein **eigenes Rapier-Heightfield** aus derselben Hoehenkarte,
 * 3. beim Verlassen beides wieder weg - Geometrie aus dem Batch, Collider aus
 *    der Physik.
 *
 * Wasser, Sprungpads und die Randblende haengen nicht an Chunks: die
 * Wasserflaeche ist eine einzige grosse Ebene bei y = 0, die Pads stehen an
 * festen Plaetzen aus dem Weltgenerator.
 */
export class ChunkManager {
  private readonly root = new THREE.Group();
  private readonly chunks = new Map<string, ChunkEntry>();
  private readonly material: THREE.MeshStandardMaterial;
  private readonly groundTexture: THREE.CanvasTexture;
  private readonly terrainBatch: TerrainBatch;

  private readonly water: THREE.Mesh;
  private readonly waterMaterial: THREE.MeshStandardMaterial;
  private readonly waterTexture: THREE.CanvasTexture;
  private readonly waterOffset = new THREE.Vector2();

  private readonly jumpPads: JumpPadView;

  private readonly viewRadius: number;
  private time = 0;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly map: ArenaMap,
    private readonly terrain: TerrainGenerator,
    private readonly physics: PhysicsWorld | null,
    jumpPads: readonly JumpPad[],
    options: ChunkManagerOptions = {}
  ) {
    this.viewRadius = Math.max(0, options.viewRadius ?? 2);

    this.groundTexture = ChunkManager.makeGroundTexture();
    this.material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: this.groundTexture,
      roughness: 0.96,
      metalness: 0.03,
    });
    this.terrainBatch = new TerrainBatch(this.scene, this.material);

    this.root.name = 'open-world';
    this.scene.add(this.root);

    this.waterTexture = ChunkManager.makeWaterTexture();
    this.waterMaterial = new THREE.MeshStandardMaterial({
      color: 0x1f6fb5,
      map: this.waterTexture,
      transparent: true,
      opacity: 0.82,
      roughness: 0.08,
      metalness: 0.35,
      side: THREE.DoubleSide,
      depthWrite: false,
      envMapIntensity: 1.4,
    });

    const size = WORLD.size;
    const waterGeometry = new THREE.PlaneGeometry(size, size, 1, 1);
    waterGeometry.rotateX(-Math.PI / 2);
    this.water = new THREE.Mesh(waterGeometry, this.waterMaterial);
    this.water.name = 'water-plane';
    // Minimal ueber dem Wasserspiegel: an flachen Straenden (Hoehe genau 0)
    // wuerde die Ebene sonst mit dem Gelaende um dieselben Pixel streiten.
    this.water.position.y = OPEN_WORLD.waterLevel + 0.02;
    this.water.receiveShadow = false;
    this.water.matrixAutoUpdate = false;
    this.water.updateMatrix();
    this.root.add(this.water);

    // Sprungpads: Ring und Kern als je ein InstancedMesh fuer die ganze Karte
    this.jumpPads = new JumpPadView(jumpPads);
    this.root.add(this.jumpPads.root);
  }

  // --- Chunks ------------------------------------------------------------

  /**
   * Chunks um den Spieler laden und entfernte entladen.
   *
   * Wird jeden Frame aufgerufen; die Arbeit passiert nur, wenn sich die
   * Chunk-Zelle geaendert hat oder zum ersten Mal. Rueckgabe `true`, wenn ein
   * Chunk dazugekommen oder verschwunden ist - dann muss die statische
   * Schattenkarte neu gebacken werden.
   */
  public update(position: THREE.Vector3, delta = 0): boolean {
    this.time += delta;
    let changed = false;

    const cx = this.indexFor(position.x);
    const cz = this.indexFor(position.z);

    for (let iz = cz - this.viewRadius; iz <= cz + this.viewRadius; iz += 1) {
      for (let ix = cx - this.viewRadius; ix <= cx + this.viewRadius; ix += 1) {
        if (this.ensureChunk(ix, iz)) changed = true;
      }
    }

    for (const [key, entry] of [...this.chunks]) {
      const dx = Math.abs(entry.ix - cx);
      const dz = Math.abs(entry.iz - cz);
      if (dx <= this.viewRadius && dz <= this.viewRadius) continue;
      this.unloadChunk(key, entry);
      changed = true;
    }

    // Geaenderte Gelaende-Reihen neu verschmelzen (nur bei Chunk-Wechsel)
    if (changed) this.terrainBatch.flush();

    // Wasser: langsam rollende Wellen, ohne die Geometrie anzufassen
    this.waterOffset.x = (this.waterOffset.x + delta * 0.012) % 1;
    this.waterOffset.y = (this.waterOffset.y + delta * 0.007) % 1;
    this.waterTexture.offset.copy(this.waterOffset);

    // Pads pulsieren, damit man sie im Gelaende sieht
    this.jumpPads.update(this.time);

    return changed;
  }

  public get activeChunks(): number {
    return this.chunks.size;
  }

  public get loadedColliders(): number {
    let count = 0;
    for (const chunk of this.chunks.values()) if (chunk.collider) count += 1;
    return count;
  }

  /** Weltkoordinate -> Chunk-Index (0 .. count-1). */
  public indexFor(value: number): number {
    const raw = Math.floor((value + WORLD.halfSize) / WORLD.chunkSize);
    return Math.min(chunkCount() - 1, Math.max(0, raw));
  }

  private ensureChunk(ix: number, iz: number): boolean {
    const count = chunkCount();
    if (ix < 0 || iz < 0 || ix >= count || iz >= count) return false;

    const key = `${ix}:${iz}`;
    if (this.chunks.has(key)) return false;

    const x = chunkExtent(ix);
    const z = chunkExtent(iz);
    const bounds = { minX: x.min, maxX: x.max, minZ: z.min, maxZ: z.max };

    const renderer = new TerrainRenderer(this.terrain, bounds);
    const geometry = renderer.build();
    if (geometry) this.terrainBatch.setChunk(ix, iz, geometry);

    const collider = this.physics
      ? this.physics.addTerrainRegion(this.terrain, bounds.minX, bounds.maxX, bounds.minZ, bounds.maxZ)
      : null;

    this.chunks.set(key, { key, ix, iz, ...bounds, collider });
    return true;
  }

  private unloadChunk(key: string, entry: ChunkEntry): void {
    // Der Batch gibt die Geometrie frei - hier nur austragen.
    this.terrainBatch.removeChunk(entry.ix, entry.iz);
    if (entry.collider && this.physics) this.physics.removeCollider(entry.collider);
    this.chunks.delete(key);
  }

  // --- Texturen ----------------------------------------------------------

  private static makeGroundTexture(): THREE.CanvasTexture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d');

    if (context) {
      context.fillStyle = '#d8d8d8';
      context.fillRect(0, 0, size, size);

      let seed = 0x1f2e3d4c;
      const next = (): number => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
      };

      for (let index = 0; index < 4200; index += 1) {
        const x = next() * size;
        const y = next() * size;
        const radius = 0.6 + next() * 1.8;
        const value = Math.floor(150 + next() * 90);
        context.fillStyle = `rgba(${value}, ${value}, ${value}, ${0.18 + next() * 0.3})`;
        context.beginPath();
        context.arc(x, y, radius, 0, Math.PI * 2);
        context.fill();
      }
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(160, 160);
    texture.anisotropy = 4;
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }

  /** Wellenmuster fuer die Wasserflaeche - Canvas, keine Bilddatei. */
  private static makeWaterTexture(): THREE.CanvasTexture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d');

    if (context) {
      context.fillStyle = '#9ec8ee';
      context.fillRect(0, 0, size, size);

      let seed = 0x51ed270b;
      const next = (): number => {
        seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
        return seed / 4294967296;
      };

      context.lineWidth = 2;
      for (let index = 0; index < 90; index += 1) {
        const y = next() * size;
        const x = next() * size;
        const length = 20 + next() * 60;
        context.strokeStyle = `rgba(255, 255, 255, ${0.05 + next() * 0.12})`;
        context.beginPath();
        context.moveTo(x, y);
        context.quadraticCurveTo(x + length * 0.5, y - 6 - next() * 6, x + length, y);
        context.stroke();
      }
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(24, 24);
    texture.anisotropy = 4;
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }

  // --- Aufraeumen --------------------------------------------------------

  public dispose(): void {
    for (const [key, entry] of [...this.chunks]) this.unloadChunk(key, entry);
    this.terrainBatch.dispose();

    this.scene.remove(this.root);
    this.root.clear();

    this.water.geometry.dispose();
    this.waterMaterial.dispose();
    this.waterTexture.dispose();

    this.jumpPads.dispose();

    this.material.dispose();
    this.groundTexture.dispose();
  }
}
