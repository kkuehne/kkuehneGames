import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * TerrainBatch - verschmilzt die Gelaende-Chunks je Reihe zu einem Mesh.
 *
 * Ein Chunk ist 64 x 64 m; sichtbar sind 5 x 5 Chunks. Jeder Chunk als eigenes
 * Mesh kostete 25 Draw-Calls fuer **ein** Material und **eine** Textur - der
 * teuerste Einzelposten nach den Figuren. Hier wird eine Reihe (5 Chunks
 * nebeneinander) zu einer Geometrie verschmolzen: 5 Draw-Calls.
 *
 * Verschmolzen wird je Reihe, nicht ueber die ganze Karte: laeuft der Spieler
 * nach Norden, aendert sich genau **eine** Reihe. Sie wird neu gebaut, die
 * anderen vier bleiben liegen - der Umbau kostet Millisekunden statt eines
 * Rucklers ueber die ganze Karte.
 *
 * Die Chunk-Geometrien kommen bereits in Weltkoordinaten (`TerrainRenderer`),
 * deshalb steht jedes Reihen-Mesh in der Szene unbewegt am Ursprung.
 */
export class TerrainBatch {
  private readonly root = new THREE.Group();
  private readonly rows = new Map<number, RowEntry>();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly material: THREE.Material
  ) {
    this.root.name = 'terrain-rows';
    this.scene.add(this.root);
  }

  /** Einen Chunk aufnehmen (Geometrie in Weltkoordinaten). */
  public setChunk(ix: number, iz: number, geometry: THREE.BufferGeometry): void {
    let row = this.rows.get(iz);
    if (!row) {
      row = { parts: new Map(), mesh: null, dirty: true };
      this.rows.set(iz, row);
    }
    row.parts.set(ix, geometry);
    row.dirty = true;
  }

  /** Einen Chunk wieder abgeben (Geometrie wird freigegeben). */
  public removeChunk(ix: number, iz: number): void {
    const row = this.rows.get(iz);
    if (!row) return;
    const geometry = row.parts.get(ix);
    if (!geometry) return;
    row.parts.delete(ix);
    geometry.dispose();
    row.dirty = true;

    if (row.parts.size === 0) {
      this.dropRow(iz, row);
    }
  }

  /** Alle geaenderten Reihen neu verschmelzen (nach Laden/Entladen aufrufen). */
  public flush(): void {
    for (const [iz, row] of this.rows) {
      if (!row.dirty) continue;
      row.dirty = false;
      this.rebuildRow(iz, row);
    }
  }

  /** Anzahl der Gelaende-Meshes in der Szene (= Draw-Calls fuer Gelaende). */
  public get meshCount(): number {
    let count = 0;
    for (const row of this.rows.values()) if (row.mesh) count += 1;
    return count;
  }

  public dispose(): void {
    for (const [iz, row] of [...this.rows]) this.dropRow(iz, row);
    this.scene.remove(this.root);
    this.root.clear();
  }

  private rebuildRow(iz: number, row: RowEntry): void {
    if (row.mesh) {
      this.root.remove(row.mesh);
      row.mesh.geometry.dispose();
      row.mesh = null;
    }
    if (row.parts.size === 0) return;

    const parts = [...row.parts.entries()].sort((a, b) => a[0] - b[0]).map(([, part]) => part);
    const merged = mergeGeometries(parts, false);
    if (!merged) return;

    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, this.material);
    mesh.name = `terrain-row-${iz}`;
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    this.root.add(mesh);
    row.mesh = mesh;
  }

  private dropRow(iz: number, row: RowEntry): void {
    if (row.mesh) {
      this.root.remove(row.mesh);
      row.mesh.geometry.dispose();
      row.mesh = null;
    }
    for (const geometry of row.parts.values()) geometry.dispose();
    row.parts.clear();
    this.rows.delete(iz);
  }
}

interface RowEntry {
  readonly parts: Map<number, THREE.BufferGeometry>;
  mesh: THREE.Mesh | null;
  dirty: boolean;
}
