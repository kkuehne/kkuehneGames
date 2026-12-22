import * as THREE from 'three';
import { VfxManager } from './VfxManager.ts';

/**
 * ExplosionVfx - Teil des VfxManagers (aus VfxManager ausgelagert).
 *
 * Zwei Ebenen:
 *
 * 1. **Die Explosion selbst** (Feuerball und Schockwellen-Ring): ein
 *    einzelnes, grosses Effektpaar mit eigener Lebenszeit. Das kommt selten -
 *    dafuer lohnt kein Pool.
 * 2. **Alles, was spritzt**: Truemmer, Funken, Gestein, Staub, Rauch. Das
 *    laeuft ueber `ParticleBatch` - ein InstancedMesh je Art, damit nach einem
 *    Gefecht nicht hunderte Einzel-Meshes in der Szene stehen.
 */
export class ExplosionVfx {
  constructor(private readonly vfx: VfxManager) {}

  /** Raketenexplosion mit Blitz, Feuerball, Ring und Rauch. */
  public explosion(point: THREE.Vector3, radius: number): void {
    // Blitz aus dem Pool - kein neues Licht in der Szene (siehe FlashLight)
    this.vfx.weaponVfx.muzzleFlash(point, 0xffffff, 18, 0.4);

    const fireballMaterial = new THREE.MeshBasicMaterial({
      // HDR: die Feuerkugel soll im Bloom ausbrennen
      color: new THREE.Color(0xff6a00).multiplyScalar(2.4),
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const fireball = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 24), fireballMaterial);
    fireball.position.copy(point);
    fireball.scale.setScalar(0.35);
    this.vfx.scene.add(fireball);

    const ringMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xffcc88).multiplyScalar(2.0),
      transparent: true,
      opacity: 0.8,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.7, 0.95, 32), ringMaterial);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(point.x, 0.06, point.z);
    this.vfx.scene.add(ring);

    this.vfx.blasts.push({
      fireball,
      fireballMaterial,
      ring,
      ringMaterial,
      age: 0,
      life: 0.75,
      radius,
    });

    // Dunkle Rauchsaeulen steigen auf
    for (let index = 0; index < 5; index += 1) {
      this.vfx.particles.spawn({
        kind: 'smoke',
        position: new THREE.Vector3(
          point.x + (Math.random() - 0.5) * radius * 0.9,
          point.y + Math.random() * 0.6,
          point.z + (Math.random() - 0.5) * radius * 0.9
        ),
        velocity: new THREE.Vector3(
          (Math.random() - 0.5) * 0.8,
          1.4 + Math.random(),
          (Math.random() - 0.5) * 0.8
        ),
        size: 0.5,
        grow: 2.4,
        life: 1.3 + Math.random() * 0.5,
        color: 0x2a2f38,
        drag: 1.2,
      });
    }

    // Helle Druckwolke direkt am Zentrum
    for (let index = 0; index < 3; index += 1) {
      this.vfx.particles.spawn({
        kind: 'flash',
        position: point.clone(),
        velocity: new THREE.Vector3(
          (Math.random() - 0.5) * 3,
          0.6 + Math.random(),
          (Math.random() - 0.5) * 3
        ),
        size: 0.3,
        grow: 4.5,
        life: 0.5,
        color: new THREE.Color(0xffd9a0).multiplyScalar(2.2),
      });
    }
  }

  /** Gluehende Splitter (Funkenregen) mit Schwerkraft und Drall. */
  public spawnSparks(
    point: THREE.Vector3,
    color: number,
    count: number,
    speed: number,
    spread = 1
  ): void {
    for (let index = 0; index < count; index += 1) {
      const size = 0.03 + Math.random() * 0.05;
      this.vfx.particles.spawn({
        kind: 'spark',
        position: point.clone(),
        velocity: new THREE.Vector3(
          (Math.random() - 0.5) * speed * spread,
          Math.random() * speed * 0.9 + 1,
          (Math.random() - 0.5) * speed * spread
        ),
        size,
        life: 0.28 + Math.random() * 0.4,
        // HDR: Funken sollen im Bloom kurz aufblitzen
        color: new THREE.Color(color).multiplyScalar(2.4),
        gravity: 16,
        spin: (Math.random() - 0.5) * 20,
      });
    }
  }

  /** Hochgeschleuderte Erd- und Steinbrocken (Bodenschlag). */
  public spawnRocks(point: THREE.Vector3, radius: number, count: number): void {
    for (let index = 0; index < count; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      // Nicht im Zentrum: sonst steht der Werfer in seinem eigenen Geroell
      const ring = radius * (0.4 + Math.random() * 0.55);

      this.vfx.particles.spawn({
        kind: 'rock',
        position: new THREE.Vector3(
          point.x + Math.cos(angle) * ring,
          point.y + 0.2 + Math.random() * 0.4,
          point.z + Math.sin(angle) * ring
        ),
        velocity: new THREE.Vector3(
          Math.cos(angle) * (3 + Math.random() * 5),
          5 + Math.random() * 5,
          Math.sin(angle) * (3 + Math.random() * 5)
        ),
        size: 0.1 + Math.random() * 0.22,
        life: 1.2 + Math.random() * 0.9,
        color: index % 3 === 0 ? 0x6b5a44 : 0x4a443c,
        gravity: 16,
        spin: (Math.random() - 0.5) * 9,
      });
    }
  }

  /** Aufwirbelnde Staubwolken am Boden. */
  public spawnDustCloud(point: THREE.Vector3, radius: number, count: number, color = 0x9c8f7c): void {
    for (let index = 0; index < count; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const ring = radius * (0.3 + Math.random() * 0.55);

      this.vfx.particles.spawn({
        kind: 'smoke',
        position: new THREE.Vector3(
          point.x + Math.cos(angle) * ring,
          point.y + 0.2 + Math.random() * 0.6,
          point.z + Math.sin(angle) * ring
        ),
        velocity: new THREE.Vector3(
          Math.cos(angle) * (1.2 + Math.random() * 2.2),
          1.1 + Math.random() * 1.4,
          Math.sin(angle) * (1.2 + Math.random() * 2.2)
        ),
        size: 0.35,
        grow: 3.2,
        life: 1 + Math.random() * 0.7,
        color,
        drag: 1.2,
      });
    }
  }

  // --- Einschlag ----------------------------------------------------------
  public spawnDecal(point: THREE.Vector3, normal: THREE.Vector3): void {
    // Keine Doppel-Decals: 12 Schrotkugeln treffen oft dieselbe Stelle
    if (this.vfx.decals.hasNear(point)) return;
    this.vfx.decals.add(point, normal);
  }

  public spawnDebris(point: THREE.Vector3, normal: THREE.Vector3, kind: string): void {
    const color = kind === 'crate' ? 0x8a6a44 : 0x93a4bd;

    for (let index = 0; index < 6; index += 1) {
      this.vfx.particles.spawn({
        kind: 'chunk',
        position: point.clone().addScaledVector(normal, 0.05),
        velocity: new THREE.Vector3(
          normal.x * 2 + (Math.random() - 0.5) * 4,
          normal.y * 2 + 1.5 + Math.random() * 2.5,
          normal.z * 2 + (Math.random() - 0.5) * 4
        ),
        size: 0.05 + Math.random() * 0.07,
        life: 0.5 + Math.random() * 0.35,
        color,
        gravity: 16,
        spin: (Math.random() - 0.5) * 12,
      });
    }
  }

  public spawnDust(point: THREE.Vector3, normal: THREE.Vector3): void {
    for (let index = 0; index < 3; index += 1) {
      this.vfx.particles.spawn({
        kind: 'smoke',
        position: point.clone().addScaledVector(normal, 0.08),
        velocity: new THREE.Vector3(
          normal.x * 1.6 + (Math.random() - 0.5) * 1.2,
          normal.y * 1.6 + 0.5 + Math.random(),
          normal.z * 1.6 + (Math.random() - 0.5) * 1.2
        ),
        size: 0.16,
        grow: 3.4,
        life: 0.5 + Math.random() * 0.25,
        color: 0xbfc5cf,
        drag: 1.2,
      });
    }
  }

  // --- Update -------------------------------------------------------------
  public updateBlasts(delta: number): void {
    for (let index = this.vfx.blasts.length - 1; index >= 0; index -= 1) {
      const blast = this.vfx.blasts[index]!;
      blast.age += delta;

      const progress = Math.min(1, blast.age / blast.life);
      const growth = Math.min(1, progress * 2.2);

      blast.fireball.scale.setScalar(0.35 + growth * blast.radius * 0.75);
      blast.fireballMaterial.opacity = 0.95 * (1 - progress);

      blast.ring.scale.setScalar(1 + progress * blast.radius * 1.7);
      blast.ringMaterial.opacity = 0.8 * (1 - progress);

      if (progress >= 1) {
        this.vfx.disposeMesh(blast.fireball);
        this.vfx.disposeMesh(blast.ring);
        this.vfx.blasts.splice(index, 1);
      }
    }
  }
}
