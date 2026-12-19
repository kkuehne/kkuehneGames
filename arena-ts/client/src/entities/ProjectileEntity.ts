import * as THREE from 'three';

import type { ProjectileKind } from '@arena/shared/weapons/WeaponTypes';

import type { Trail, TrailSystem } from './TrailSystem.ts';

/**
 * ProjectileEntity - Optik eines einzelnen Projektils.
 *
 * Jeder Typ hat seine eigene Form und Spur:
 * - Sniper: weisser Kondensstreifen als wachsende Linie (0,6 s Nachleuchten)
 * - Minigun/Blaster: kompakte, mitwandernde Leuchtspur
 * - Schrot: kleine dunkle Kugeln mit feiner Luftspur
 * - Rakete: 3D-Koerper mit Flamme und wachsenden Rauchwolken
 *
 * Die Bewegung wird zwischen den Serverpaketen mit der uebertragenen
 * Geschwindigkeit fortgeschrieben und bei grosser Abweichung nachgezogen.
 */

interface SmokePuff {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  velocity: THREE.Vector3;
  baseScale: number;
}

const FORWARD = new THREE.Vector3(0, 0, 1);
const MAX_SMOKE = 40;

function cylinderAlongZ(
  radiusTop: number,
  radiusBottom: number,
  length: number,
  segments = 10
): THREE.CylinderGeometry {
  const geometry = new THREE.CylinderGeometry(radiusTop, radiusBottom, length, segments);
  geometry.rotateX(Math.PI / 2);
  return geometry;
}

export class ProjectileEntity {
  public readonly group = new THREE.Group();

  private readonly scene: THREE.Scene;
  private readonly kind: ProjectileKind;
  private readonly trails: TrailSystem;
  private readonly ownMaterials: THREE.Material[] = [];
  private readonly ownGeometries: THREE.BufferGeometry[] = [];
  private readonly velocity = new THREE.Vector3();
  private readonly targetPosition = new THREE.Vector3();
  private readonly smoke: SmokePuff[] = [];

  private trail: Trail | null = null;
  private smokeTimer = 0;
  private initialized = false;

  constructor(scene: THREE.Scene, kind: ProjectileKind, color: number, trails: TrailSystem) {
    this.scene = scene;
    this.kind = kind;
    this.trails = trails;
    this.build(color);
  }

  public get position(): THREE.Vector3 {
    return this.group.position;
  }

  public update(
    delta: number,
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number
  ): void {
    this.velocity.set(vx, vy, vz);
    this.targetPosition.set(x, y, z);

    if (!this.initialized) {
      this.group.position.copy(this.targetPosition);
      this.initialized = true;
    } else {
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

    // Spur mitschreiben (Kopf der Linie laeuft mit dem Projektil)
    const pos = this.group.position;
    this.trail?.push(pos.x, pos.y, pos.z);

    if (this.kind === 'rocket') this.updateSmoke(delta);
    this.updateSmokeParticles(delta);
  }

  public dispose(): void {
    this.scene.remove(this.group);
    this.disposeObject(this.group);

    // Spur bleibt stehen und verblasst (Sniper-Kondensstreifen, Leuchtspuren)
    this.trail?.release();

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
        this.buildSniper();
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

  /** Pistole: kleine gluehende Kugel ohne Spur. */
  private buildBullet(color: number): void {
    const geometry = new THREE.SphereGeometry(0.085, 8, 8);
    const material = new THREE.MeshBasicMaterial({ color });
    const mesh = new THREE.Mesh(geometry, material);
    this.track(geometry, material);
    this.group.add(mesh);
  }

  /** Schrot: kleine dunkle Kugel mit feiner Luftspur. */
  private buildPellet(): void {
    const geometry = new THREE.SphereGeometry(0.05, 6, 6);
    const material = new THREE.MeshStandardMaterial({
      color: 0x2b2b31,
      roughness: 0.8,
      metalness: 0.6,
    });
    const mesh = new THREE.Mesh(geometry, material);
    this.track(geometry, material);
    this.group.add(mesh);

    this.trail = this.trails.create({
      color: 0xbfc7d4,
      opacity: 0.35,
      life: 0.1,
      maxPoints: 5,
      rolling: true,
    });
  }

  /** Blaster/Minigung: heller Kern, Glow und mitwandernde Leuchtspur. */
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

    const tailGeometry = cylinderAlongZ(0.035, 0.09, 1.3, 8);
    const tailMaterial = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const tail = new THREE.Mesh(tailGeometry, tailMaterial);
    tail.position.z = -0.75;
    this.track(tailGeometry, tailMaterial);
    this.group.add(tail);

    this.trail = this.trails.create({
      color,
      opacity: 0.75,
      life: 0.16,
      maxPoints: 10,
      rolling: true,
    });
  }

  /** Sniper: heller Kopf, Kondensstreifen als wachsende Linie. */
  private buildSniper(): void {
    const headGeometry = new THREE.SphereGeometry(0.06, 8, 8);
    const headMaterial = new THREE.MeshBasicMaterial({ color: 0xf8fbff });
    const head = new THREE.Mesh(headGeometry, headMaterial);
    this.track(headGeometry, headMaterial);
    this.group.add(head);

    this.trail = this.trails.create({
      color: 0xffffff,
      opacity: 0.85,
      life: 0.6,
      maxPoints: 192,
      rolling: false,
    });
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

    const flameGeometry = new THREE.ConeGeometry(0.15, 0.9, 8);
    flameGeometry.rotateX(Math.PI / 2);
    const flameMaterial = new THREE.MeshBasicMaterial({
      color: 0xffb347,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const flame = new THREE.Mesh(flameGeometry, flameMaterial);
    flame.position.z = -0.88;
    this.track(flameGeometry, flameMaterial);
    this.group.add(flame);

    this.trail = this.trails.create({
      color: 0xd9dee7,
      opacity: 0.4,
      life: 0.35,
      maxPoints: 12,
      rolling: true,
    });
  }

  // --- Effekte ------------------------------------------------------------
  private updateSmoke(delta: number): void {
    this.smokeTimer += delta;
    if (this.smokeTimer < 0.04) return;
    this.smokeTimer = 0;

    if (this.smoke.length >= MAX_SMOKE) return;

    const material = new THREE.MeshBasicMaterial({
      color: 0x9aa4b2,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    const geometry = new THREE.SphereGeometry(0.2, 6, 6);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.copy(this.group.position);

    const drift = this.velocity.clone().multiplyScalar(-0.1);
    mesh.position.add(drift);
    mesh.position.y += 0.1;

    this.scene.add(mesh);
    this.smoke.push({
      mesh,
      material,
      life: 0,
      maxLife: 0.7,
      velocity: new THREE.Vector3(
        (Math.random() - 0.5) * 0.6,
        0.35 + Math.random() * 0.5,
        (Math.random() - 0.5) * 0.6
      ),
      baseScale: 0.22 + Math.random() * 0.3,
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
      puff.velocity.multiplyScalar(1 - delta * 1.4);

      const progress = puff.life / puff.maxLife;
      puff.material.opacity = 0.55 * (1 - progress);
      // Rauch wird sichtbar groesser, waehrend er verblasst
      puff.mesh.scale.setScalar(puff.baseScale + progress * 2.4);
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
