import * as THREE from 'three';

import type { LootChestSchema } from '@arena/shared/schema/GameState';

import { ChestEntity } from '../entities/ChestEntity.ts';

import { ChestGeometries } from './ChestGeometries.ts';

/** Startgroesse der Instanzpuffer je Truhenart (waechst bei Bedarf). */
const INITIAL_CAPACITY = 16;

/**
 * ChestBatch - zeichnet alle Truhen der Karte instanziert.
 *
 * Der `ChestGeometries`-Satz liefert sechs verschmolzene Geometrien; hier
 * werden sie zu acht `InstancedMesh` (Holz-Korpus, Holz-Deckel, Metall-Korpus
 * und Metall-Deckel je Stufe, Leuchtring, Leuchtfeuer). Damit kostet die
 * gesamte Truhenlandschaft acht Draw-Calls statt eines eigenen Meshes je
 * Truhenteil.
 *
 * Der Deckel bleibt animiert: sein Aufklappen steckt in der Instanzmatrix
 * (`ChestEntity.lidMatrix`) und wird nur beim Oeffnen neu geschrieben. Das
 * Leuchtfeuer der goldenen Truhen schwebt weiterhin - dafuer wandert eine
 * einzelne Matrix pro Frame.
 */
export class ChestBatch {
  private readonly root = new THREE.Group();
  private readonly chests = new Map<string, ChestEntity>();
  private readonly assets = new ChestGeometries();

  private readonly woodBody: InstancedPart;
  private readonly woodLid: InstancedPart;
  private readonly metalBodyNormal: InstancedPart;
  private readonly metalBodyGolden: InstancedPart;
  private readonly metalLidNormal: InstancedPart;
  private readonly metalLidGolden: InstancedPart;
  private readonly ring: InstancedPart;
  private readonly beacon: InstancedPart;
  private readonly partsList: InstancedPart[];

  private readonly base = new THREE.Matrix4();
  private readonly lid = new THREE.Matrix4();

  constructor(private readonly scene: THREE.Scene) {
    this.root.name = 'loot-chests';
    this.scene.add(this.root);

    this.woodBody = new InstancedPart(
      'chest-wood-body',
      this.assets.woodBody,
      this.assets.woodMaterial,
      true
    );
    this.woodLid = new InstancedPart(
      'chest-wood-lid',
      this.assets.woodLid,
      this.assets.woodMaterial,
      true
    );
    this.metalBodyNormal = new InstancedPart(
      'chest-metal-body',
      this.assets.metalBodyNormal,
      this.assets.metalMaterial,
      true
    );
    this.metalBodyGolden = new InstancedPart(
      'chest-metal-body-golden',
      this.assets.metalBodyGolden,
      this.assets.metalMaterial,
      true
    );
    this.metalLidNormal = new InstancedPart(
      'chest-metal-lid',
      this.assets.metalLidNormal,
      this.assets.metalMaterial,
      true
    );
    this.metalLidGolden = new InstancedPart(
      'chest-metal-lid-golden',
      this.assets.metalLidGolden,
      this.assets.metalMaterial,
      true
    );
    this.ring = new InstancedPart(
      'chest-glow-ring',
      this.assets.ring,
      this.assets.ringMaterial,
      false
    );
    this.beacon = new InstancedPart(
      'chest-beacon',
      this.assets.beacon,
      this.assets.beaconMaterial,
      false
    );

    this.partsList = [
      this.woodBody,
      this.woodLid,
      this.metalBodyNormal,
      this.metalBodyGolden,
      this.metalLidNormal,
      this.metalLidGolden,
      this.ring,
      this.beacon,
    ];
    for (const part of this.partsList) part.create(this.root);
  }

  /** Truhen aus dem Schema spiegeln. Rueckgabe `true`, wenn der Bestand wechselte. */
  public sync(schemas: Map<string, LootChestSchema> | undefined, delta: number, time: number): boolean {
    if (!schemas) return false;

    let changed = false;
    const seen = new Set<string>();

    schemas.forEach((schema, id) => {
      seen.add(id);
      let chest = this.chests.get(id);
      if (!chest) {
        chest = new ChestEntity(id, schema);
        this.chests.set(id, chest);
        changed = true;
      }
      chest.setOpened(schema.isOpened);
      chest.advance(delta);
    });

    for (const id of [...this.chests.keys()]) {
      if (seen.has(id)) continue;
      this.chests.delete(id);
      changed = true;
    }

    if (changed) this.reserve(this.chests.size);
    this.write(time);
    return changed;
  }

  public get count(): number {
    return this.chests.size;
  }

  public clear(): void {
    this.chests.clear();
    for (const part of this.parts) part.begin();
  }

  public dispose(): void {
    this.scene.remove(this.root);
    this.root.clear();
    for (const part of this.parts) part.dispose();
    this.assets.dispose();
    this.chests.clear();
  }

  private get parts(): InstancedPart[] {
    return this.partsList;
  }

  private reserve(count: number): void {
    for (const part of this.parts) part.ensure(count, this.root);
  }

  /** Instanzmatrizen schreiben - nur was sich pro Frame aendert, aendert sich hier. */
  private write(time: number): void {
    for (const part of this.parts) part.begin();

    let golden = 0;

    for (const chest of this.chests.values()) {
      this.base.copy(chest.matrix);
      chest.lidMatrix(this.lid);

      this.woodBody.push(this.base);
      this.ring.push(this.base);

      if (chest.golden) {
        this.metalBodyGolden.push(this.base);
        this.metalLidGolden.push(this.lid);

        // Leuchtfeuer: schwebt und pulsiert leicht ueber der Truhe
        const bob = 1.75 + Math.sin(time * 1.6 + golden * 0.7) * 0.07;
        chest.pointAbove(this.lid, bob);
        this.beacon.push(this.lid);
        golden += 1;
      } else {
        this.metalBodyNormal.push(this.base);
        this.metalLidNormal.push(this.lid);
      }

      this.woodLid.push(this.lid);
    }

    for (const part of this.parts) part.end();
  }
}

/**
 * Ein InstancedMesh mit wachsendem Puffer.
 *
 * `begin/push/end` halten die Matrixschreiberei zusammen: `begin` setzt den
 * Zaehler zurueck, `end` meldet der GPU die neuen Matrizen.
 */
class InstancedPart {
  public mesh: THREE.InstancedMesh | null = null;
  private capacity = 0;
  private used = 0;

  constructor(
    private readonly name: string,
    private readonly geometry: THREE.BufferGeometry,
    private readonly material: THREE.Material,
    private readonly castShadow: boolean
  ) {}

  /** Mesh beim ersten Bedarf anlegen (die Szene haengt es in ihren Wurzelknoten). */
  public create(parent: THREE.Object3D): THREE.InstancedMesh {
    if (this.mesh) return this.mesh;
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, INITIAL_CAPACITY);
    mesh.name = this.name;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = this.castShadow;
    mesh.receiveShadow = true;
    mesh.count = 0;
    mesh.frustumCulled = false;
    this.capacity = INITIAL_CAPACITY;
    this.mesh = mesh;
    parent.add(mesh);
    return mesh;
  }

  /** Puffer vergroessern, wenn mehr Truhen da sind als Plaetze. */
  public ensure(needed: number, parent: THREE.Object3D): void {
    const mesh = this.mesh ?? this.create(parent);
    if (needed <= this.capacity) return;

    let capacity = this.capacity;
    while (capacity < needed) capacity *= 2;

    const bigger = new THREE.InstancedMesh(this.geometry, this.material, capacity);
    bigger.name = this.name;
    bigger.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    bigger.castShadow = this.castShadow;
    bigger.receiveShadow = true;
    bigger.count = 0;
    bigger.frustumCulled = false;

    parent.remove(mesh);
    mesh.dispose();
    parent.add(bigger);
    this.mesh = bigger;
    this.capacity = capacity;
  }

  public begin(): void {
    this.used = 0;
  }

  public push(matrix: THREE.Matrix4): void {
    if (!this.mesh) return;
    if (this.used >= this.capacity) return;
    this.mesh.setMatrixAt(this.used, matrix);
    this.used += 1;
  }

  public end(): void {
    if (!this.mesh) return;
    this.mesh.count = this.used;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  public dispose(): void {
    this.mesh?.removeFromParent();
    this.mesh?.dispose();
    this.mesh = null;
    this.capacity = 0;
  }
}
