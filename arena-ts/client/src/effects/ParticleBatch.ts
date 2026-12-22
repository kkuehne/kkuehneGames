import * as THREE from 'three';

/**
 * Partikelarten des Spiels.
 *
 * Jede Art hat **eine** Geometrie und **ein** Material in der ganzen Szene.
 * Vorher bekam jeder Funke, jeder Staubkloß und jeder Truemmerbrocken ein
 * eigenes Mesh mit eigenem Material - nach einer Minute Gefecht standen
 * mehrere hundert davon in der Szene und damit mehrere hundert Draw-Calls.
 */
export type ParticleKind = 'smoke' | 'flash' | 'spark' | 'chunk' | 'rock' | 'casing';

export interface ParticleOptions {
  kind: ParticleKind;
  position: THREE.Vector3;
  velocity?: THREE.Vector3;
  /** Startgroesse: Radius (Kugel) bzw. halbe Kantenlaenge (Quader) */
  size: number;
  /** Wachstum ueber die Lebenszeit (1 = bleibt gleich) */
  grow?: number;
  /** Lebensdauer in Sekunden */
  life: number;
  /** Farbe; Werte ueber 1 gluehen im Bloom */
  color: THREE.ColorRepresentation;
  /** Fallbeschleunigung in m/s² (Truemmer, Huelsen) */
  gravity?: number;
  /** Luftwiderstand pro Sekunde (0 = keiner) */
  drag?: number;
  /** Drall in rad/s (Truemmer, Huelsen) */
  spin?: number;
}

interface Slot {
  active: boolean;
  age: number;
  life: number;
  size: number;
  grow: number;
  gravity: number;
  drag: number;
  spin: number;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  rotation: THREE.Vector3;
  color: THREE.Color;
}

interface Archetype {
  readonly kind: ParticleKind;
  readonly mesh: THREE.InstancedMesh;
  readonly slots: Slot[];
  /** Naechster freier Platz; wird als Ring benutzt, wenn alles belegt ist */
  cursor: number;
  active: number;
}

/** Startgroessen je Art: mehr braucht kein Gefecht gleichzeitig. */
const CAPACITY: Record<ParticleKind, number> = {
  smoke: 240,
  flash: 96,
  spark: 240,
  chunk: 180,
  rock: 96,
  casing: 48,
};

/**
 * ParticleBatch - alle kurzlebigen Effektteilchen als sechs InstancedMesh.
 *
 * Ein Draw-Call je Art statt einer je Teilchen. Die Daten liegen in festen
 * Slots (Position, Geschwindigkeit, Groesse, Farbe); pro Frame werden die
 * Matrizen der lebenden Slots dicht geschrieben und `count` gesetzt. Ist der
 * Puffer voll, ueberschreibt der Ringpuffer den aeltesten Platz - es gibt
 * also nie ein Anwachsen ueber die Kapazitaet hinaus.
 *
 * Die Farbe kommt je Instanz (`setColorAt`), deshalb funktionieren HDR-Farben
 * fuer Funken und Blitze weiter: das Material ist weiss, die Instanzfarbe
 * multipliziert.
 */
export class ParticleBatch {
  private readonly root = new THREE.Group();
  private readonly archetypes = new Map<ParticleKind, Archetype>();
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly matrix = new THREE.Matrix4();
  private readonly scale = new THREE.Vector3();
  private readonly quaternion = new THREE.Quaternion();
  private readonly euler = new THREE.Euler();
  private readonly tint = new THREE.Color();

  public constructor(parent: THREE.Object3D) {
    this.root.name = 'particles';
    parent.add(this.root);
  }

  /** Ein Teilchen anfordern. Ohne freien Platz wird der aelteste ersetzt. */
  public spawn(options: ParticleOptions): void {
    const archetype = this.archetype(options.kind);
    const slot = this.takeSlot(archetype);

    slot.active = true;
    slot.age = 0;
    slot.life = Math.max(0.02, options.life);
    slot.size = options.size;
    slot.grow = options.grow ?? 1;
    slot.gravity = options.gravity ?? 0;
    slot.drag = options.drag ?? 0;
    slot.spin = options.spin ?? 0;
    slot.position.copy(options.position);
    slot.velocity.copy(options.velocity ?? ZERO);
    slot.rotation.set(
      Math.random() * Math.PI,
      Math.random() * Math.PI,
      Math.random() * Math.PI
    );
    slot.color.set(options.color);
  }

  /** Position, Geschwindigkeit und Lebenszeit fortschreiben (einmal pro Frame). */
  public update(delta: number): void {
    for (const archetype of this.archetypes.values()) {
      this.updateArchetype(archetype, delta);
    }
  }

  /** Wie viele Teilchen gerade leben (Debug, Tests). */
  public get liveCount(): number {
    let total = 0;
    for (const archetype of this.archetypes.values()) total += archetype.active;
    return total;
  }

  public dispose(): void {
    for (const archetype of this.archetypes.values()) {
      archetype.mesh.removeFromParent();
      archetype.mesh.dispose();
    }
    this.archetypes.clear();
    for (const geometry of this.geometries) geometry.dispose();
    for (const material of this.materials) material.dispose();
    this.geometries.length = 0;
    this.materials.length = 0;
    this.root.removeFromParent();
    this.root.clear();
  }

  // --- intern ------------------------------------------------------------

  private updateArchetype(archetype: Archetype, delta: number): void {
    const mesh = archetype.mesh;
    let write = 0;

    for (const slot of archetype.slots) {
      if (!slot.active) continue;

      slot.age += delta;
      if (slot.age >= slot.life) {
        slot.active = false;
        continue;
      }

      const progress = slot.age / slot.life;

      if (slot.gravity !== 0) slot.velocity.y -= slot.gravity * delta;
      if (slot.drag > 0) slot.velocity.multiplyScalar(Math.max(0, 1 - slot.drag * delta));
      slot.position.addScaledVector(slot.velocity, delta);

      if (slot.spin !== 0) {
        slot.rotation.x += slot.spin * delta;
        slot.rotation.y += slot.spin * 0.7 * delta;
        slot.rotation.z += slot.spin * 0.4 * delta;
      }

      // Groesse: Rauch waechst, Truemmer schrumpft am Ende weich auf 0
      const grown = slot.size * (1 + progress * (slot.grow - 1));
      const shrink = progress > 0.75 ? (1 - progress) / 0.25 : 1;
      const size = archetype.kind === 'smoke' || archetype.kind === 'flash'
        ? grown
        : grown * (0.4 + 0.6 * shrink);

      this.euler.set(slot.rotation.x, slot.rotation.y, slot.rotation.z);
      this.quaternion.setFromEuler(this.euler);
      this.scale.setScalar(Math.max(0.0001, size));
      this.matrix.compose(slot.position, this.quaternion, this.scale);
      mesh.setMatrixAt(write, this.matrix);
      mesh.setColorAt(write, slot.color);
      write += 1;
    }

    archetype.active = write;
    mesh.count = write;
    mesh.visible = write > 0;
    if (write > 0) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  private takeSlot(archetype: Archetype): Slot {
    const slots = archetype.slots;

    for (let offset = 0; offset < slots.length; offset += 1) {
      const index = (archetype.cursor + offset) % slots.length;
      const slot = slots[index]!;
      if (slot.active) continue;
      archetype.cursor = (index + 1) % slots.length;
      return slot;
    }

    // Alles belegt: der aelteste Platz wird ueberschrieben
    const index = archetype.cursor;
    archetype.cursor = (index + 1) % slots.length;
    return slots[index]!;
  }

  private archetype(kind: ParticleKind): Archetype {
    const existing = this.archetypes.get(kind);
    if (existing) return existing;

    const capacity = CAPACITY[kind];
    const mesh = new THREE.InstancedMesh(this.geometry(kind), this.material(kind), capacity);
    mesh.name = `particles-${kind}`;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.count = 0;
    mesh.visible = false;
    this.root.add(mesh);

    const slots: Slot[] = [];
    for (let index = 0; index < capacity; index += 1) {
      slots.push({
        active: false,
        age: 0,
        life: 1,
        size: 0.1,
        grow: 1,
        gravity: 0,
        drag: 0,
        spin: 0,
        position: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        rotation: new THREE.Vector3(),
        color: new THREE.Color(1, 1, 1),
      });
    }

    const archetype: Archetype = { kind, mesh, slots, cursor: 0, active: 0 };
    this.archetypes.set(kind, archetype);
    return archetype;
  }

  private geometry(kind: ParticleKind): THREE.BufferGeometry {
    let geometry: THREE.BufferGeometry;

    switch (kind) {
      case 'smoke':
      case 'flash':
        geometry = new THREE.SphereGeometry(1, 10, 8);
        break;
      case 'rock':
        geometry = new THREE.DodecahedronGeometry(1, 0);
        break;
      case 'casing':
        geometry = new THREE.CylinderGeometry(1, 1, 3.4, 6);
        break;
      default:
        geometry = new THREE.BoxGeometry(2, 2, 2);
        break;
    }

    this.geometries.push(geometry);
    return geometry;
  }

  private material(kind: ParticleKind): THREE.Material {
    let material: THREE.Material;

    switch (kind) {
      case 'smoke':
        material = new THREE.MeshBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0.34,
          depthWrite: false,
        });
        break;
      case 'flash':
      case 'spark':
        material = new THREE.MeshBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0.92,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        break;
      case 'rock':
        material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0.1 });
        break;
      default:
        material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, metalness: 0.2 });
        break;
    }

    this.materials.push(material);
    return material;
  }
}

const ZERO = new THREE.Vector3();
