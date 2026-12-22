import * as THREE from 'three';

import { createRigMaterials, RIG_MATERIAL_CLASSES, type RigMaterialClass } from './RigMaterials.ts';
import {
  DEFAULT_CAPACITY,
  prepareGeometry,
  vertexCount,
  indexCount,
  type BatchCapacity,
  type RigBatchCapacity,
} from './rig-batch-geometry.ts';

/**
 * RigBatch - zeichnet die Teile aller Figuren in vier Draw-Calls.
 *
 * Eine Figur besteht aus ~39 Teilen an beweglichen Gelenken (Huefte, Torso,
 * Kopf, Arme mit IK, Knie, Rucksack). Jedes Teil war bisher ein eigenes Mesh,
 * also ein eigener Draw-Call - bei acht Bots ueber 300. Hier wandern die
 * Teile in ein `BatchedMesh` je Materialklasse; die Gelenke bleiben
 * `THREE.Group`, `CharacterAnimator`, `poseArm()` und `updateGlider()`
 * funktionieren unveraendert.
 *
 * `CharacterRigParts` registriert Parts { geometry, node, local }; hier wird
 * pro Frame `node.matrixWorld * local` geschrieben. Gemessen (Spike
 * `client/spike/batched-mesh.html`): 40 Instanzen mit drei Geometrien kosten
 * **einen** Draw-Call (einzeln: 40), `setColorAt` faerbt ohne `vertexColors`
 * (`USE_BATCHING_COLOR`), `setVisibleAt` und `setMatrixAt` wirken je Instanz.
 *
 * Fallstricke, die hier behandelt sind:
 *
 * - **Feste Puffergroessen.** `BatchedMesh` waechst nicht; passt eine Figur
 *   nicht mehr, wird die Klasse mit doppelter Groesse neu aufgebaut - inklusive
 *   aller schon registrierten Rigs (Farbe und Sichtbarkeit inklusive).
 * - **`matrixWorld` muss aktuell sein.** `writeMatrices` ruft vorher
 *   `updateWorldMatrix(true, true)` auf; der Renderer aktualisiert sonst erst
 *   nach unserem Schreiben.
 * - **Objekt-Culling ist veraltet.** `BatchedMesh` berechnet seine objektweite
 *   Bounding-Sphere einmal und nie wieder - deshalb `frustumCulled = false`.
 *   Das Culling je Instanz (`perObjectFrustumCulled`) bleibt an und rechnet
 *   mit den frischen Matrizen.
 * - **Die Batches haengen in der Szene**, nicht in der Figur: sonst wuerde
 *   `matrixWorld` die Figur doppelt anwenden.
 */

/** Ein Teil einer Figur: Geometrie plus Lage in seinem Gelenk. */
export interface RigPartSpec {
  /** Geometrie des Teils (wird beim ersten Mal in den Batch kopiert). */
  geometry: THREE.BufferGeometry;
  /** Gelenk, an dem das Teil haengt - liefert die Weltmatrix. */
  node: THREE.Object3D;
  /** Lage des Teils im Gelenk (ersetzt vorher `mesh.position/rotation/scale`). */
  local: THREE.Matrix4;
}

/** Teile einer Figur, nach Materialklasse sortiert. */
export type RigPartSet = Partial<Record<RigMaterialClass, readonly RigPartSpec[]>>;

/** Griff auf eine registrierte Figur. */
export interface RigHandle {
  readonly key: number;
  readonly root: THREE.Object3D;
}

export interface RigBatchOptions {
  /** Startgroessen ueberschreiben (Tests, Extremfaelle). */
  capacity?: Partial<Record<RigMaterialClass, Partial<BatchCapacity>>>;
}

/** Belegte Plaetze einer Klasse (fuer die Nachbestellung). */
interface Usage {
  instances: number;
  vertices: number;
  indices: number;
}

interface ClassBatch {
  mesh: THREE.BatchedMesh;
  /** Geometrie -> Geometrie-Slot im Batch (gleiche Geometrie nur einmal). */
  geometryIds: Map<THREE.BufferGeometry, number>;
  capacity: BatchCapacity;
  used: Usage;
}

interface RigPartRecord {
  kind: RigMaterialClass;
  spec: RigPartSpec;
  instanceId: number;
  /** Instanzfarbe (Teamfarbe, Schadensstufe) - muss `rebuild` ueberleben. */
  color: THREE.Color | null;
}

interface RigRecord {
  root: THREE.Object3D;
  parts: RigPartRecord[];
  visible: boolean;
  /** Zuletzt geschriebenes Treffer-Gluehen (spart Textur-Uploads pro Frame). */
  glow: number;
}

export class RigBatch {
  /** Wurzel der Batches - haengt in der Szene, nicht in einer Figur. */
  public readonly root = new THREE.Group();
  /** Ein Material je Klasse, geteilt von allen Figuren. */
  public readonly materials: Record<RigMaterialClass, THREE.MeshStandardMaterial>;

  private readonly batches: Record<RigMaterialClass, ClassBatch>;
  private readonly rigs = new Map<number, RigRecord>();
  private readonly matrix = new THREE.Matrix4();
  private readonly tint = new THREE.Color();
  private readonly visibility = new Map<THREE.Object3D, boolean>();
  private nextKey = 1;

  public constructor(parent: THREE.Object3D, options: RigBatchOptions = {}) {
    this.root.name = 'rig-batches';
    parent.add(this.root);

    this.materials = createRigMaterials();
    this.batches = {
      cloth: this.createBatch('cloth', this.capacityFor('cloth', options)),
      trim: this.createBatch('trim', this.capacityFor('trim', options)),
      metal: this.createBatch('metal', this.capacityFor('metal', options)),
      glow: this.createBatch('glow', this.capacityFor('glow', options)),
    };
  }

  /** Figur anmelden. Die Teile werden sofort in die Batches kopiert. */
  public addRig(root: THREE.Object3D, parts: RigPartSet): RigHandle {
    const key = this.nextKey;
    this.nextKey += 1;
    const record: RigRecord = { root, parts: [], visible: true, glow: 0 };

    for (const kind of RIG_MATERIAL_CLASSES) {
      const specs = parts[kind];
      if (!specs || specs.length === 0) continue;

      const batch = this.batches[kind];
      const need: Usage = {
        instances: batch.used.instances + specs.length,
        vertices: batch.used.vertices,
        indices: batch.used.indices,
      };
      for (const spec of specs) {
        if (batch.geometryIds.has(spec.geometry)) continue;
        prepareGeometry(spec.geometry);
        need.vertices += vertexCount(spec.geometry);
        need.indices += indexCount(spec.geometry);
      }
      this.ensureCapacity(kind, need);

      const target = this.batches[kind];
      for (const spec of specs) {
        record.parts.push({
          kind,
          spec,
          instanceId: this.addInstance(target, spec),
          color: null,
        });
      }
    }

    this.rigs.set(key, record);
    return { key, root };
  }

  /** Figur abmelden und ihre Instanzen freigeben (Gaps sammelt `optimize()`). */
  public removeRig(handle: RigHandle): void {
    const rig = this.rigs.get(handle.key);
    if (!rig) return;

    for (const part of rig.parts) {
      const batch = this.batches[part.kind];
      batch.mesh.deleteInstance(part.instanceId);
      batch.used.instances -= 1;
    }
    this.rigs.delete(handle.key);
  }

  /**
   * Matrizen aller Figuren schreiben - einmal pro Frame, vor dem Rendern.
   *
   * Sichtbarkeit kommt aus zwei Quellen: `setVisible` (tot, getarnt, LOD) und
   * den Gelenken selbst (`node.visible`, z. B. das zusammengeklappte
   * Gleitschirmsegel).
   */
  public writeMatrices(): void {
    this.visibility.clear();

    for (const rig of this.rigs.values()) {
      rig.root.updateWorldMatrix(true, true);

      for (const part of rig.parts) {
        const batch = this.batches[part.kind];
        this.matrix.multiplyMatrices(part.spec.node.matrixWorld, part.spec.local);
        batch.mesh.setMatrixAt(part.instanceId, this.matrix);
        batch.mesh.setVisibleAt(
          part.instanceId,
          rig.visible && this.isVisible(part.spec.node, rig.root)
        );
      }
    }
  }

  /** Ganze Figur ein-/ausblenden (Tod, Tarnung, LOD). Wirkt im naechsten Frame. */
  public setVisible(handle: RigHandle, visible: boolean): void {
    const rig = this.rigs.get(handle.key);
    if (rig) rig.visible = visible;
  }

  /** Instanzfarbe einer Klasse setzen (Teamfarbe, Schadensstufe). */
  public setColor(handle: RigHandle, kind: RigMaterialClass, color: THREE.ColorRepresentation): void {
    const rig = this.rigs.get(handle.key);
    if (!rig) return;

    const batch = this.batches[kind];
    this.tint.set(color);
    for (const part of rig.parts) {
      if (part.kind !== kind) continue;
      part.color = part.color ?? new THREE.Color();
      part.color.copy(this.tint);
      batch.mesh.setColorAt(part.instanceId, this.tint);
    }
  }

  /**
   * Treffer-Gluehen einer Figur (0 = aus, 1 = voll).
   *
   * Ein geteiltes Material kann seine `emissiveIntensity` nicht je Figur
   * aendern - deshalb skaliert die Instanzfarbe der `glow`-Teile die
   * (HDR-)Vertex-Farbe. Der Faktor ist bewusst **grau** (nicht die
   * Basisfarbe): die Instanzfarbe multipliziert die Vertex-Farbe, sonst
   * waere das Ergebnis quadriert. Nur die Instanzen des getroffenen Spielers
   * werden geschrieben.
   */
  public setGlow(handle: RigHandle, amount: number): void {
    const rig = this.rigs.get(handle.key);
    if (!rig) return;

    const value = Math.max(0, Math.min(1, amount));
    // Der Animator ruft das jeden Frame - ohne Aenderung nichts schreiben.
    if (Math.abs(value - rig.glow) < 1e-3) return;
    rig.glow = value;

    this.tint.setScalar(1 + value * 1.3);
    const batch = this.batches.glow;
    for (const part of rig.parts) {
      if (part.kind !== 'glow') continue;
      part.color = part.color ?? new THREE.Color();
      part.color.copy(this.tint);
      batch.mesh.setColorAt(part.instanceId, this.tint);
    }
  }

  /** Batch einer Klasse (Debug, Tests, Messungen). */
  public batch(kind: RigMaterialClass): THREE.BatchedMesh {
    return this.batches[kind].mesh;
  }

  public get stats(): { rigs: number; instances: Record<RigMaterialClass, number> } {
    return {
      rigs: this.rigs.size,
      instances: {
        cloth: this.batches.cloth.used.instances,
        trim: this.batches.trim.used.instances,
        metal: this.batches.metal.used.instances,
        glow: this.batches.glow.used.instances,
      },
    };
  }

  public dispose(): void {
    for (const kind of RIG_MATERIAL_CLASSES) {
      const batch = this.batches[kind];
      batch.mesh.removeFromParent();
      batch.mesh.dispose();
      this.materials[kind].dispose();
    }
    this.rigs.clear();
    this.visibility.clear();
    this.root.removeFromParent();
    this.root.clear();
  }

  // --- intern ------------------------------------------------------------

  private capacityFor(kind: RigMaterialClass, options: RigBatchOptions): BatchCapacity {
    const overrides = options.capacity?.[kind];
    const capacity: RigBatchCapacity = DEFAULT_CAPACITY;
    return { ...capacity[kind], ...overrides };
  }

  private createBatch(kind: RigMaterialClass, capacity: BatchCapacity): ClassBatch {
    const mesh = new THREE.BatchedMesh(
      capacity.instances,
      capacity.vertices,
      capacity.indices,
      this.materials[kind]
    );
    mesh.name = `rig-batch-${kind}`;
    // Figuren werfen keinen Schatten (die Schattenkarte ist statisch).
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    // Objektweite Bounding-Sphere von BatchedMesh wird nur einmal berechnet -
    // ein bewegter Batch wuerde sonst falsch weggecullt.
    mesh.frustumCulled = false;
    // Instanz-Culling bleibt an, Sortieren spart Arbeit (keine Transparenz).
    mesh.perObjectFrustumCulled = true;
    mesh.sortObjects = false;
    this.root.add(mesh);

    return {
      mesh,
      geometryIds: new Map(),
      capacity,
      used: { instances: 0, vertices: 0, indices: 0 },
    };
  }

  private addInstance(batch: ClassBatch, spec: RigPartSpec): number {
    const geometry = prepareGeometry(spec.geometry);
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

  /** Puffer verdoppeln, wenn die naechste Figur nicht mehr hineinpasst. */
  private ensureCapacity(kind: RigMaterialClass, need: Usage): void {
    const batch = this.batches[kind];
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
    this.rebuild(kind, capacity);
  }

  /** Klasse neu aufbauen - Geometrien und Instanzen aller Rigs neu eintragen. */
  private rebuild(kind: RigMaterialClass, capacity: BatchCapacity): void {
    const old = this.batches[kind];
    old.mesh.removeFromParent();
    old.mesh.dispose();
    this.batches[kind] = this.createBatch(kind, capacity);

    const batch = this.batches[kind];
    for (const rig of this.rigs.values()) {
      for (const part of rig.parts) {
        if (part.kind !== kind) continue;
        part.instanceId = this.addInstance(batch, part.spec);
        if (part.color) batch.mesh.setColorAt(part.instanceId, part.color);
        batch.mesh.setVisibleAt(part.instanceId, rig.visible);
      }
    }
  }

  /** Sichtbarkeit eines Gelenks inklusive aller Vorfahren bis zur Figur. */
  private isVisible(node: THREE.Object3D, root: THREE.Object3D): boolean {
    const chain: THREE.Object3D[] = [];
    let current: THREE.Object3D | null = node;
    let visible = true;

    while (current) {
      const cached = this.visibility.get(current);
      if (cached !== undefined) {
        visible = cached;
        break;
      }
      chain.push(current);
      if (current === root) break;
      current = current.parent;
    }

    for (let index = chain.length - 1; index >= 0; index -= 1) {
      const object = chain[index]!;
      visible = visible && object.visible;
      this.visibility.set(object, visible);
    }
    return visible;
  }
}
