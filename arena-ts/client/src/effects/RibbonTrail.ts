import * as THREE from 'three';

/**
 * RibbonTrail - zusammenhaengendes 3D-Band aus den letzten Positionen.
 *
 * Statt einzelner Punkte entsteht ein Dreiecksband (2 Vertices pro Position),
 * das zur Kamera ausgerichtet ist. Das Band verjuengt sich zur Spitze hin
 * (`taper`) und kann nach `release()` ueber `life` ausblenden und duenner
 * werden - ideal fuer Tracer und Kondensstreifen.
 */
export interface RibbonOptions {
  color: number;
  /** Breite in Weltenheiten an der Wurzel */
  width: number;
  /** Sekunden, die das Band nach dem Loslassen sichtbar bleibt */
  life: number;
  opacity?: number;
  /** 0..1: wie stark das Band zur Spitze hin duenner wird */
  taper?: number;
  /** Maximale Punktzahl (Default 12) */
  maxPoints?: number;
  /** true = erster Punkt bleibt stehen (Sniper-Strahl vom Lauf) */
  keepStart?: boolean;
}

const UP = new THREE.Vector3(0, 1, 0);

export class RibbonTrail {
  public readonly mesh: THREE.Mesh;

  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.MeshBasicMaterial;
  private readonly positions: Float32Array;
  private readonly indices: Uint16Array;
  private readonly points: THREE.Vector3[] = [];

  private readonly camera: THREE.Camera;
  private readonly maxPoints: number;
  private readonly keepStart: boolean;
  private readonly baseWidth: number;
  private readonly taper: number;
  private readonly life: number;
  private readonly baseOpacity: number;

  private released = false;
  private age = 0;
  private widthFactor = 1;

  constructor(scene: THREE.Scene, camera: THREE.Camera, options: RibbonOptions) {
    this.camera = camera;
    this.maxPoints = Math.max(2, Math.floor(options.maxPoints ?? 12));
    this.keepStart = options.keepStart ?? false;
    this.baseWidth = options.width;
    this.taper = Math.max(0, Math.min(0.95, options.taper ?? 0.6));
    this.life = Math.max(0.05, options.life);
    this.baseOpacity = options.opacity ?? 0.85;

    this.positions = new Float32Array(this.maxPoints * 2 * 3);
    this.indices = new Uint16Array((this.maxPoints - 1) * 6);

    this.geometry = new THREE.BufferGeometry();
    const positionAttribute = new THREE.BufferAttribute(this.positions, 3);
    positionAttribute.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', positionAttribute);

    const indexAttribute = new THREE.BufferAttribute(this.indices, 1);
    indexAttribute.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setIndex(indexAttribute);
    this.geometry.setDrawRange(0, 0);

    // HDR-Farbe: additive Baender sollen den Bloom sicher ausloesen
    this.material = new THREE.MeshBasicMaterial({
      color: new THREE.Color(options.color).multiplyScalar(1.8),
      transparent: true,
      opacity: this.baseOpacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }

  /** Neue Position anhaengen. */
  public push(point: THREE.Vector3): void {
    if (this.released) return;

    if (this.points.length >= this.maxPoints) {
      // Sniper behaelt den Lauf als Wurzel, sonst rollt das Band mit
      if (this.keepStart) this.points.splice(1, 1);
      else this.points.shift();
    }

    this.points.push(point.clone());
    this.rebuild();
  }

  /** Band loslassen: es waechst nicht mehr und verblasst. */
  public release(): void {
    if (this.released) return;
    this.released = true;
    this.age = 0;
  }

  /** true = noch sichtbar, false = fertig. */
  public update(delta: number): boolean {
    if (!this.released) return true;

    this.age += delta;
    if (this.age >= this.life) return false;

    const progress = this.age / this.life;
    this.material.opacity = this.baseOpacity * (1 - progress);
    this.widthFactor = 1 - progress * 0.8;
    this.rebuild();
    return true;
  }

  public dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }

  // --- Aufbau -------------------------------------------------------------
  private rebuild(): void {
    // Punkte direkt vor der Kamera ergeben kein sinnvolles Band (der Strahl
    // wuerde als breiter Kegel aus dem Bild wachsen) - ueberspringen.
    let first = 0;
    while (
      first < this.points.length - 1 &&
      this.points[first]!.distanceTo(this.camera.position) < 0.6
    ) {
      first += 1;
    }

    const points = this.points.slice(first);
    const count = points.length;
    if (count < 2) {
      this.geometry.setDrawRange(0, 0);
      return;
    }

    const cameraPosition = this.camera.position;
    const direction = new THREE.Vector3();
    const toCamera = new THREE.Vector3();
    const side = new THREE.Vector3();

    for (let index = 0; index < count; index += 1) {
      const point = points[index]!;
      const previous = points[Math.max(0, index - 1)]!;
      const next = points[Math.min(count - 1, index + 1)]!;

      direction.subVectors(next, previous);
      if (direction.lengthSq() < 1e-8) direction.set(0, 0, 1);
      direction.normalize();

      // Band zur Kamera ausrichten, damit es nie von der Kante verschwindet
      toCamera.subVectors(cameraPosition, point);
      side.crossVectors(direction, toCamera);
      if (side.lengthSq() < 1e-6) side.crossVectors(direction, UP);
      side.normalize();

      const along = count === 1 ? 0 : index / (count - 1);
      const halfWidth = this.baseWidth * this.widthFactor * (1 - this.taper * along) * 0.5;
      side.multiplyScalar(halfWidth);

      const offset = index * 6;
      this.positions[offset] = point.x + side.x;
      this.positions[offset + 1] = point.y + side.y;
      this.positions[offset + 2] = point.z + side.z;
      this.positions[offset + 3] = point.x - side.x;
      this.positions[offset + 4] = point.y - side.y;
      this.positions[offset + 5] = point.z - side.z;
    }

    let write = 0;
    for (let index = 0; index < count - 1; index += 1) {
      const base = index * 2;
      this.indices[write] = base;
      this.indices[write + 1] = base + 1;
      this.indices[write + 2] = base + 2;
      this.indices[write + 3] = base + 1;
      this.indices[write + 4] = base + 3;
      this.indices[write + 5] = base + 2;
      write += 6;
    }

    const positionAttribute = this.geometry.getAttribute('position') as THREE.BufferAttribute;
    positionAttribute.needsUpdate = true;

    const indexAttribute = this.geometry.getIndex() as THREE.BufferAttribute | null;
    if (indexAttribute) indexAttribute.needsUpdate = true;

    this.geometry.setDrawRange(0, write);
  }
}
