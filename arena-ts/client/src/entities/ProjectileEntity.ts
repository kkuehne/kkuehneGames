import * as THREE from 'three';

import type { ProjectileKind } from '@arena/shared/weapons/WeaponTypes';

/**
 * ProjectileEntity - Optik eines einzelnen Projektils im Client.
 *
 * Jeder Typ sieht anders aus: Sniper zieht einen weissen Tracer-Schweif, Raketen
 * sind dick und qualmen, Schrot sind kleine dunkle Kugeln, Blaster und Minigun
 * schiessen farbige Leuchtspur. Die Bewegung wird zwischen den Serverpaketen mit
 * der uebertragenen Geschwindigkeit fortgeschrieben und bei grosser Abweichung
 * auf die Serverposition gezogen.
 */

interface SmokePuff {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  velocity: THREE.Vector3;
  baseScale: number;
}

interface TrailPoint {
  position: THREE.Vector3;
  age: number;
}

const FORWARD = new THREE.Vector3(0, 0, 1);
const MAX_TRAIL_POINTS = 12;
const TRAIL_LIFETIME = 0.16;
const MAX_SMOKE = 26;

function cylinderAlongZ(radiusTop: number, radiusBottom: number, length: number, segments = 10): THREE.CylinderGeometry {
  const geometry = new THREE.CylinderGeometry(radiusTop, radiusBottom, length, segments);
  geometry.rotateX(Math.PI / 2);
  return geometry;
}

export class ProjectileEntity {
  public readonly group = new THREE.Group();

  private readonly scene: THREE.Scene;
  private readonly kind: ProjectileKind;
  private readonly ownMaterials: THREE.Material[] = [];
  private readonly ownGeometries: THREE.BufferGeometry[] = [];
  private readonly velocity = new THREE.Vector3();
  private readonly targetPosition = new THREE.Vector3();
  private readonly trail: TrailPoint[] = [];
  private readonly smoke: SmokePuff[] = [];
  private trailLine: THREE.Line | null = null;
  private trailMaterial: THREE.LineBasicMaterial | null = null;
  private smokeTimer = 0;
  private initialized = false;
  private age = 0;

  constructor(scene: THREE.Scene, kind: ProjectileKind, color: number) {
    this.scene = scene;
    this.kind = kind;
    this.build(color);
  }

  public get position(): THREE.Vector3 {
    return this.group.position;
  }

  /**
   * Ein Tick im Client. `x/y/z` ist die letzte Serverposition, `v` die
   * Geschwindigkeit in Einheiten/s.
   */
  public update(
    delta: number,
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number
  ): void {
    this.age += delta;
    this.velocity.set(vx, vy, vz);
    this.targetPosition.set(x, y, z);

    if (!this.initialized) {
      this.group.position.copy(this.targetPosition);
      this.initialized = true;
    } else {
      // zwischen den Paketen weiterfliegen, bei grosser Abweichung nachziehen
      this.group.position.addScaledVector(this.velocity, delta);
      if (this.group.position.distanceTo(this.targetPosition) > 3) {
        this.group.position.copy(this.targetPosition);
      }
    }

    const speed = this.velocity.length();
    if (speed > 1e-3) {
      const direction = this.velocity.clone().multiplyScalar(1 / speed);
      this.group.quaternion.setFromUnitVectors(FORWARD, direction);
    }

    if (this.kind === 'tracer') this.updateTrail(delta);
    if (this.kind === 'rocket') this.updateSmoke(delta);
    this.updateSmokeParticles(delta);
  }

  public dispose(): void {
    this.scene.remove(this.group);
    this.disposeObject(this.group);

    if (this.trailLine) {
      this.scene.remove(this.trailLine);
      this.trailLine.geometry.dispose();
      this.trailMaterial?.dispose();
      this.trailLine = null;
    }

    for (const puff of this.smoke) {
      this.scene.remove(puff.mesh);
      puff.mesh.geometry.dispose();
      puff.material.dispose();
    }
    this.smoke.length = 0;

    for (const material of this.ownMaterials) material.dispose();
    for (const geometry of this.ownGeometries) geometry.dispose();
  }

  // --- Aufbau -------------------------------------------------------------
  private build(color: number): void {
    switch (this.kind) {
      case 'tracer':
        this.buildTracer();
        break;
      case 'pellet':
        this.buildPellet();
        break;
      case 'plasma':
        this.buildPlasma(color);
        break;
      case 'rocket':
        this.buildRocket();
        break;
      case 'bullet':
      default:
        this.buildBullet(color);
        break;
    }
  }

  /** Pistole: kleine gluehende Kugel. */
  private buildBullet(color: number): void {
    const geometry = new THREE.SphereGeometry(0.085, 8, 8);
    const material = new THREE.MeshBasicMaterial({ color });
    const mesh = new THREE.Mesh(geometry, material);
    this.track(geometry, material);
    this.group.add(mesh);
  }

  /** Schrot: viele kleine, dunkle Kuegelchen ohne Leuchten. */
  private buildPellet(): void {
    const geometry = new THREE.SphereGeometry(0.055, 6, 6);
    const material = new THREE.MeshStandardMaterial({
      color: 0x2b2b31,
      roughness: 0.8,
      metalness: 0.6,
    });
    const mesh = new THREE.Mesh(geometry, material);
    this.track(geometry, material);
    this.group.add(mesh);
  }

  /** Blaster/Minigung: farbige Leuchtspur mit hellem Kern. */
  private buildPlasma(color: number): void {
    const coreGeometry = new THREE.SphereGeometry(0.07, 8, 8);
    const coreMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const core = new THREE.Mesh(coreGeometry, coreMaterial);
    this.track(coreGeometry, coreMaterial);
    this.group.add(core);

    const glowGeometry = new THREE.SphereGeometry(0.15, 10, 10);
    const glowMaterial = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const glow = new THREE.Mesh(glowGeometry, glowMaterial);
    this.track(glowGeometry, glowMaterial);
    this.group.add(glow);

    const tailGeometry = cylinderAlongZ(0.04, 0.09, 0.8, 8);
    const tailMaterial = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.4,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const tail = new THREE.Mesh(tailGeometry, tailMaterial);
    tail.position.z = -0.55;
    this.track(tailGeometry, tailMaterial);
    this.group.add(tail);
  }

  /** Sniper: lange, weisse Leuchtspur. */
  private buildTracer(): void {
    const geometry = cylinderAlongZ(0.02, 0.04, 2.1, 6);
    const material = new THREE.MeshBasicMaterial({
      color: 0xf8fbff,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geometry, material);
    this.track(geometry, material);
    this.group.add(mesh);

    this.trailMaterial = new THREE.LineBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const trailGeometry = new THREE.BufferGeometry();
    const trailPositions = new Float32Array(MAX_TRAIL_POINTS * 3);
    trailGeometry.setAttribute('position', new THREE.BufferAttribute(trailPositions, 3));
    trailGeometry.setDrawRange(0, 0);

    this.trailLine = new THREE.Line(trailGeometry, this.trailMaterial);
    this.trailLine.frustumCulled = false;
    this.scene.add(this.trailLine);
  }

  /** Rakete: dicker Koerper, gluehendes Heck, Rauchfahne. */
  private buildRocket(): void {
    const bodyGeometry = cylinderAlongZ(0.16, 0.16, 0.95, 10);
    const bodyMaterial = new THREE.MeshStandardMaterial({
      color: 0x4a5568,
      roughness: 0.5,
      metalness: 0.7,
    });
    const body = new THREE.Mesh(bodyGeometry, bodyMaterial);
    this.track(bodyGeometry, bodyMaterial);
    this.group.add(body);

    const noseGeometry = new THREE.ConeGeometry(0.16, 0.4, 10);
    noseGeometry.rotateX(-Math.PI / 2);
    const noseMaterial = new THREE.MeshStandardMaterial({
      color: 0xb91c1c,
      roughness: 0.4,
      metalness: 0.5,
    });
    const nose = new THREE.Mesh(noseGeometry, noseMaterial);
    nose.position.z = 0.66;
    this.track(noseGeometry, noseMaterial);
    this.group.add(nose);

    const flameGeometry = new THREE.ConeGeometry(0.14, 0.75, 8);
    flameGeometry.rotateX(Math.PI / 2);
    const flameMaterial = new THREE.MeshBasicMaterial({
      color: 0xffb347,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const flame = new THREE.Mesh(flameGeometry, flameMaterial);
    flame.position.z = -0.8;
    this.track(flameGeometry, flameMaterial);
    this.group.add(flame);
  }

  // --- Effekte ------------------------------------------------------------
  private updateTrail(delta: number): void {
    for (const point of this.trail) point.age += delta;
    while (this.trail.length > 0 && this.trail[0]!.age > TRAIL_LIFETIME) this.trail.shift();

    this.trail.push({ position: this.group.position.clone(), age: 0 });

    const line = this.trailLine;
    const attribute = line?.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!attribute) return;

    const count = Math.min(this.trail.length, MAX_TRAIL_POINTS);
    for (let index = 0; index < count; index += 1) {
      const point = this.trail[this.trail.length - count + index]!;
      attribute.setXYZ(index, point.position.x, point.position.y, point.position.z);
    }

    attribute.needsUpdate = true;
    line!.geometry.setDrawRange(0, count);

    if (this.trailMaterial) {
      const oldest = this.trail[this.trail.length - count];
      const fade = oldest ? 1 - Math.min(1, oldest.age / TRAIL_LIFETIME) : 1;
      this.trailMaterial.opacity = 0.55 * fade;
    }
  }

  private updateSmoke(delta: number): void {
    this.smokeTimer += delta;
    if (this.smokeTimer < 0.045) return;
    this.smokeTimer = 0;

    if (this.smoke.length >= MAX_SMOKE) return;

    const material = new THREE.MeshBasicMaterial({
      color: 0x9aa4b2,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
    });
    const geometry = new THREE.SphereGeometry(0.2, 6, 6);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.copy(this.group.position);

    const drift = this.velocity.clone().multiplyScalar(-0.12);
    mesh.position.add(drift);
    mesh.position.y += 0.1;

    this.scene.add(mesh);
    this.smoke.push({
      mesh,
      material,
      life: 0,
      maxLife: 0.55,
      velocity: new THREE.Vector3(
        (Math.random() - 0.5) * 0.6,
        0.35 + Math.random() * 0.5,
        (Math.random() - 0.5) * 0.6
      ),
      baseScale: 0.25 + Math.random() * 0.35,
    });
  }

  private updateSmokeParticles(delta: number): void {
    for (let index = this.smoke.length - 1; index >= 0; index -= 1) {
      const puff = this.smoke[index]!;
      puff.life += delta;

      if (puff.life >= puff.maxLife) {
        this.scene.remove(puff.mesh);
        puff.mesh.geometry.dispose();
        puff.material.dispose();
        this.smoke.splice(index, 1);
        continue;
      }

      puff.mesh.position.addScaledVector(puff.velocity, delta);
      puff.velocity.multiplyScalar(1 - delta * 1.5);

      const progress = puff.life / puff.maxLife;
      puff.material.opacity = 0.5 * (1 - progress);
      puff.mesh.scale.setScalar(puff.baseScale + progress * 1.1);
    }
  }

  private track(geometry: THREE.BufferGeometry, material: THREE.Material): void {
    this.ownGeometries.push(geometry);
    this.ownMaterials.push(material);
  }

  private disposeObject(object: THREE.Object3D): void {
    object.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      child.geometry.dispose();
    });
  }
}
