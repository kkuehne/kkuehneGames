import * as THREE from 'three';

import {
  indexCount,
  vertexCount,
  type BatchCapacity,
} from '../entities/rig-batch-geometry.ts';
import { isNodeVisible } from '../graphics/NodeVisibility.ts';
import { flashColorOf, type WeaponModel } from './mesh/WeaponModel.ts';
import { sharedWeaponMaterials, type SharedWeaponMaterials } from './mesh/WeaponMaterials.ts';

/**
 * WeaponBatch - zeichnet die statischen Waffenteile aller Traeger gebuendelt.
 *
 * Eine Waffe bestand bisher aus 4-28 eigenen Meshes (LMG inklusive 30
 * Gurtgliedern: 80). Hier wandern alle Teile, deren Material **geteilt** ist
 * (`steel`, `gunmetal`, `polymer`, `rubber`, `wood`, `brass`, `flash`), in
 * einen `BatchedMesh` je Material - fuer alle Spieler zusammen. Sieben
 * Draw-Calls statt 4-28 je Figur.
 *
 * Die Animation bleibt am Modell: Schlitten, Magazin, Kammer, Vorderschaft,
 * Ladehebel, Laufbuendel, Gurt und Muendungsfeuer bleiben Knoten; ihre
 * Geometrie liegt im Batch, die Matrix kommt pro Frame aus dem Knoten. Genauso
 * kommt die Sichtbarkeit aus den Knoten (Gurtglieder werden beim Feuern
 * ausgeblendet, das Muendungsfeuer blitzt kurz auf, der Sprengkopf
 * verschwindet nach dem Schuss).
 *
 * **Nicht** gebatcht werden die traeger-eigenen Materialien (`accent`, `lens`,
 * `core`, `heat`, `barrelGlow`, `warhead`): die werden je Modell animiert
 * (Linsenschimmer, Glut des Laufs) oder tragen die Spielerfarbe. Das sind je
 * Waffe ein bis drei Meshes.
 */

export type WeaponBatchClass =
  | 'steel'
  | 'gunmetal'
  | 'polymer'
  | 'rubber'
  | 'wood'
  | 'brass'
  | 'flash';

export const WEAPON_BATCH_CLASSES: readonly WeaponBatchClass[] = [
  'steel',
  'gunmetal',
  'polymer',
  'rubber',
  'wood',
  'brass',
  'flash',
];

export interface WeaponBatchHandle {
  readonly key: number;
}

interface Usage {
  instances: number;
  vertices: number;
  indices: number;
}

interface ClassBatch {
  mesh: THREE.BatchedMesh;
  geometryIds: Map<THREE.BufferGeometry, number>;
  capacity: BatchCapacity;
  used: Usage;
}

interface PartRecord {
  cls: WeaponBatchClass;
  geometry: THREE.BufferGeometry;
  node: THREE.Object3D;
  local: THREE.Matrix4;
  instanceId: number;
  /** Instanzfarbe fuer das Muendungsfeuer (sonst null = weiss). */
  color: THREE.Color | null;
}

interface ModelRecord {
  root: THREE.Object3D;
  parts: PartRecord[];
  geometries: THREE.BufferGeometry[];
}

/**
 * Startgroessen. Der Gurt des MGs ist der Ausreisser: 15 Glieder mit je zwei
 * Teilen pro Figur. Acht Figuren mit LMG passen in `brass` ohne Nachbestellung.
 */
const DEFAULT_CAPACITY: Record<WeaponBatchClass, BatchCapacity> = {
  steel: { instances: 256, vertices: 32_000, indices: 64_000 },
  gunmetal: { instances: 256, vertices: 32_000, indices: 64_000 },
  polymer: { instances: 128, vertices: 16_000, indices: 32_000 },
  rubber: { instances: 128, vertices: 8_000, indices: 16_000 },
  wood: { instances: 64, vertices: 8_000, indices: 16_000 },
  brass: { instances: 512, vertices: 48_000, indices: 96_000 },
  flash: { instances: 128, vertices: 16_000, indices: 32_000 },
};

export interface WeaponBatchOptions {
  capacity?: Partial<Record<WeaponBatchClass, Partial<BatchCapacity>>>;
}

export class WeaponBatch {
  public readonly root = new THREE.Group();

  private readonly shared: SharedWeaponMaterials;
  private readonly batches: Record<WeaponBatchClass, ClassBatch>;
  private readonly models = new Map<number, ModelRecord>();
  private readonly matrix = new THREE.Matrix4();
  private readonly tint = new THREE.Color();
  private readonly visibility = new Map<THREE.Object3D, boolean>();
  private nextKey = 1;

  public constructor(parent: THREE.Object3D, options: WeaponBatchOptions = {}) {
    this.root.name = 'weapon-batches';
    parent.add(this.root);
    this.shared = sharedWeaponMaterials();

    this.batches = {
      steel: this.createBatch('steel', this.capacityFor('steel', options)),
      gunmetal: this.createBatch('gunmetal', this.capacityFor('gunmetal', options)),
      polymer: this.createBatch('polymer', this.capacityFor('polymer', options)),
      rubber: this.createBatch('rubber', this.capacityFor('rubber', options)),
      wood: this.createBatch('wood', this.capacityFor('wood', options)),
      brass: this.createBatch('brass', this.capacityFor('brass', options)),
      flash: this.createBatch('flash', this.capacityFor('flash', options)),
    };
  }

  /**
   * Modell anmelden: alle Blatt-Meshes mit geteiltem Material wandern in die
   * Batches und verschwinden aus dem Baum. Animierte Knoten bleiben stehen.
   */
  public addModel(model: WeaponModel): WeaponBatchHandle {
    const key = this.nextKey;
    this.nextKey += 1;

    const flashColor = new THREE.Color(flashColorOf(model));
    const keep = keepSet(model);
    const found: Array<{ mesh: THREE.Mesh; cls: WeaponBatchClass; parent: THREE.Object3D }> = [];

    model.root.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (!mesh.isMesh || mesh.children.length > 0) return;
      if (Array.isArray(mesh.material)) return;
      if (keep.has(mesh)) return;
      const cls = this.classOf(mesh.material);
      const parent = mesh.parent;
      if (!cls || !parent) return;
      mesh.updateMatrix();
      found.push({ mesh, cls, parent });
    });

    const record: ModelRecord = { root: model.root, parts: [], geometries: [] };
    this.models.set(key, record);

    for (const { mesh, cls, parent } of found) {
      const geometry = prepareWeaponGeometry(mesh.geometry);
      if (geometry !== mesh.geometry) mesh.geometry.dispose();
      const need: Usage = {
        instances: this.batches[cls].used.instances + 1,
        vertices: this.batches[cls].used.vertices + vertexCount(geometry),
        indices: this.batches[cls].used.indices + indexCount(geometry),
      };
      this.ensureCapacity(cls, need);

      const batch = this.batches[cls];
      const instanceId = this.addInstance(batch, geometry);
      const local = mesh.matrix.clone();
      record.parts.push({
        cls,
        geometry,
        node: parent,
        local,
        instanceId,
        color: cls === 'flash' ? flashColor : null,
      });
      record.geometries.push(geometry);
      if (cls === 'flash') batch.mesh.setColorAt(instanceId, flashColor);

      mesh.removeFromParent();
    }

    return { key };
  }

  /** Modell abmelden (Waffenwechsel, Spieler weg) und Geometrien freigeben. */
  public removeModel(handle: WeaponBatchHandle): void {
    const record = this.models.get(handle.key);
    if (!record) return;

    for (const part of record.parts) {
      const batch = this.batches[part.cls];
      batch.mesh.deleteInstance(part.instanceId);
      batch.used.instances -= 1;
    }
    for (const geometry of record.geometries) geometry.dispose();

    this.models.delete(handle.key);
  }

  /** Matrizen und Sichtbarkeit aller Waffenteile schreiben - einmal pro Frame. */
  public writeMatrices(): void {
    this.visibility.clear();

    for (const record of this.models.values()) {
      record.root.updateWorldMatrix(true, true);

      for (const part of record.parts) {
        const batch = this.batches[part.cls];
        this.matrix.multiplyMatrices(part.node.matrixWorld, part.local);
        batch.mesh.setMatrixAt(part.instanceId, this.matrix);
        batch.mesh.setVisibleAt(
          part.instanceId,
          isNodeVisible(part.node, this.root, this.visibility)
        );
      }
    }

    // Leere Klassen (z. B. Messing ohne MG) kosten sonst einen Draw-Call
    for (const cls of WEAPON_BATCH_CLASSES) {
      const batch = this.batches[cls];
      batch.mesh.visible = batch.used.instances > 0;
    }
  }

  /** Batch einer Klasse (Debug, Tests, Messungen). */
  public batch(cls: WeaponBatchClass): THREE.BatchedMesh {
    return this.batches[cls].mesh;
  }

  public get stats(): { models: number; instances: Record<WeaponBatchClass, number> } {
    return {
      models: this.models.size,
      instances: {
        steel: this.batches.steel.used.instances,
        gunmetal: this.batches.gunmetal.used.instances,
        polymer: this.batches.polymer.used.instances,
        rubber: this.batches.rubber.used.instances,
        wood: this.batches.wood.used.instances,
        brass: this.batches.brass.used.instances,
        flash: this.batches.flash.used.instances,
      },
    };
  }

  public dispose(): void {
    for (const cls of WEAPON_BATCH_CLASSES) {
      const batch = this.batches[cls];
      batch.mesh.removeFromParent();
      batch.mesh.dispose();
    }
    for (const record of this.models.values()) {
      for (const geometry of record.geometries) geometry.dispose();
    }
    this.models.clear();
    this.visibility.clear();
    this.root.removeFromParent();
    this.root.clear();
  }

  // --- intern ------------------------------------------------------------

  private capacityFor(cls: WeaponBatchClass, options: WeaponBatchOptions): BatchCapacity {
    return { ...DEFAULT_CAPACITY[cls], ...options.capacity?.[cls] };
  }

  private createBatch(cls: WeaponBatchClass, capacity: BatchCapacity): ClassBatch {
    const mesh = new THREE.BatchedMesh(
      capacity.instances,
      capacity.vertices,
      capacity.indices,
      this.shared[cls]
    );
    mesh.name = `weapon-batch-${cls}`;
    // Wie bei den Figuren wirft nur das Standbild der Schattenkarte Schatten.
    mesh.castShadow = true;
    mesh.receiveShadow = false;
    // Objektweite Bounding-Sphere bleibt veraltet - Instanz-Culling reicht.
    mesh.frustumCulled = false;
    mesh.perObjectFrustumCulled = true;
    // Additives Muendungsfeuer braucht keine Sortierung.
    mesh.sortObjects = false;
    this.root.add(mesh);

    return {
      mesh,
      geometryIds: new Map(),
      capacity,
      used: { instances: 0, vertices: 0, indices: 0 },
    };
  }

  private classOf(material: THREE.Material): WeaponBatchClass | null {
    for (const cls of WEAPON_BATCH_CLASSES) {
      if (this.shared[cls] === material) return cls;
    }
    return null;
  }

  private addInstance(batch: ClassBatch, geometry: THREE.BufferGeometry): number {
    let geometryId = batch.geometryIds.get(geometry);
    if (geometryId === undefined) {
      geometryId = batch.mesh.addGeometry(geometry);
      batch.geometryIds.set(geometry, geometryId);
      batch.used.vertices += vertexCount(geometry);
      batch.used.indices += indexCount(geometry);
    }
    batch.used.instances += 1;
    return batch.mesh.addInstance(geometryId);
  }

  private ensureCapacity(cls: WeaponBatchClass, need: Usage): void {
    const batch = this.batches[cls];
    const fits =
      need.instances <= batch.capacity.instances &&
      need.vertices <= batch.capacity.vertices &&
      need.indices <= batch.capacity.indices;
    if (fits) return;

    const capacity = { ...batch.capacity };
    while (
      need.instances > capacity.instances ||
      need.vertices > capacity.vertices ||
      need.indices > capacity.indices
    ) {
      capacity.instances *= 2;
      capacity.vertices *= 2;
      capacity.indices *= 2;
    }
    this.rebuild(cls, capacity);
  }

  /** Klasse neu aufbauen - alle Modelle dieser Klasse neu eintragen. */
  private rebuild(cls: WeaponBatchClass, capacity: BatchCapacity): void {
    const old = this.batches[cls];
    old.mesh.removeFromParent();
    old.mesh.dispose();
    this.batches[cls] = this.createBatch(cls, capacity);

    const batch = this.batches[cls];
    for (const record of this.models.values()) {
      for (const part of record.parts) {
        if (part.cls !== cls) continue;
        part.instanceId = this.addInstance(batch, part.geometry);
        if (part.color) batch.mesh.setColorAt(part.instanceId, this.tint.copy(part.color));
        batch.mesh.setVisibleAt(part.instanceId, record.root.visible);
      }
    }
  }
}

/**
 * Knoten, die die Animation direkt anfasst - ihre Meshes bleiben stehen.
 *
 * Alles andere sind Blatt-Meshes (Gehaeuse, Laeufe, Schrauben, Schienen); sie
 * bewegen sich nur mit ihrem Elternteil und duerfen in den Batch.
 */
function keepSet(model: WeaponModel): Set<THREE.Object3D> {
  const keep = new Set<THREE.Object3D>();
  const add = (object: THREE.Object3D | null | undefined): void => {
    if (object) keep.add(object);
  };

  add(model.slide);
  add(model.pump);
  add(model.bolt);
  add(model.warhead);
  add(model.magazine);
  add(model.charge);
  add(model.spin);
  add(model.muzzle);
  add(model.ejectPort);
  add(model.hose);
  add(model.pilotFlame);

  return keep;
}

/**
 * Geometrie fuer den Batch vorbereiten.
 *
 * `BatchedMesh` verlangt, dass **alle** Geometrien einer Klasse gleich
 * indiziert sind und dieselben Attribute besitzen. Die Waffenmodelle mischen
 * indizierte (Box, Zylinder) und nicht indizierte (Extrude, gemergte Quader);
 * deshalb wird alles auf "nicht indiziert" gebracht. Etwas mehr Vertices,
 * dafuer ein Draw-Call.
 */
function prepareWeaponGeometry(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const normalized = geometry.index ? geometry.toNonIndexed() : geometry;
  if (!normalized.getAttribute('uv')) {
    const count = normalized.getAttribute('position').count;
    normalized.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  return normalized;
}
