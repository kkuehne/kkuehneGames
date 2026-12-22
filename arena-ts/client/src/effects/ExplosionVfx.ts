import * as THREE from 'three';
import { DECAL_LIFETIME, MAX_DECALS, VfxManager } from './VfxManager.ts';
import type { FlashLight } from './VfxManager.ts';

/**
 * ExplosionVfx - Teil von VfxManager (ausgelagert, gleiche Logik).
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
      const material = new THREE.MeshBasicMaterial({
        color: 0x2a2f38,
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
      });
      const geometry = new THREE.SphereGeometry(0.5, 12, 12);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(
        point.x + (Math.random() - 0.5) * radius * 0.9,
        point.y + Math.random() * 0.6,
        point.z + (Math.random() - 0.5) * radius * 0.9
      );
      this.vfx.scene.add(mesh);

      this.vfx.puffs.push({
        mesh,
        material,
        velocity: new THREE.Vector3(
          (Math.random() - 0.5) * 0.8,
          1.4 + Math.random(),
          (Math.random() - 0.5) * 0.8
        ),
        life: 0,
        maxLife: 1.3 + Math.random() * 0.5,
        grow: 1.8 + Math.random() * 0.6,
        baseOpacity: 0.45,
      });
    }

    // Helle Druckwolke direkt am Zentrum
    for (let index = 0; index < 3; index += 1) {
      const material = new THREE.MeshBasicMaterial({
        color: new THREE.Color(0xffd9a0).multiplyScalar(2.2),
        transparent: true,
        opacity: 0.7,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const geometry = new THREE.SphereGeometry(0.3, 8, 8);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.copy(point);
      this.vfx.scene.add(mesh);

      this.vfx.puffs.push({
        mesh,
        material,
        velocity: new THREE.Vector3(
          (Math.random() - 0.5) * 3,
          0.6 + Math.random(),
          (Math.random() - 0.5) * 3
        ),
        life: 0,
        maxLife: 0.5,
        grow: 4,
        baseOpacity: 0.7,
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
      const material = new THREE.MeshBasicMaterial({
        // HDR: Funken sollen im Bloom kurz aufblitzen
        color: new THREE.Color(color).multiplyScalar(2.4),
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const geometry = new THREE.BoxGeometry(size, size, size * 2.2);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.copy(point);

      this.vfx.scene.add(mesh);
      this.vfx.debris.push({
        mesh,
        velocity: new THREE.Vector3(
          (Math.random() - 0.5) * speed * spread,
          Math.random() * speed * 0.9 + 1,
          (Math.random() - 0.5) * speed * spread
        ),
        spin: new THREE.Vector3(
          (Math.random() - 0.5) * 20,
          (Math.random() - 0.5) * 20,
          (Math.random() - 0.5) * 20
        ),
        life: 0,
        maxLife: 0.28 + Math.random() * 0.4,
      });
    }
  }

  /** Hochgeschleuderte Erd- und Steinbrocken (Bodenschlag). */
  public spawnRocks(point: THREE.Vector3, radius: number, count: number): void {
    for (let index = 0; index < count; index += 1) {
      const size = 0.1 + Math.random() * 0.22;
      const material = new THREE.MeshStandardMaterial({
        color: index % 3 === 0 ? 0x6b5a44 : 0x4a443c,
        roughness: 0.95,
        metalness: 0.1,
      });
      const geometry = new THREE.DodecahedronGeometry(size, 0);
      const mesh = new THREE.Mesh(geometry, material);

      const angle = Math.random() * Math.PI * 2;
      // Nicht im Zentrum: sonst steht der Werfer in seinem eigenen Geröll
      const ring = radius * (0.4 + Math.random() * 0.55);
      mesh.position.set(
        point.x + Math.cos(angle) * ring,
        point.y + 0.2 + Math.random() * 0.4,
        point.z + Math.sin(angle) * ring
      );

      this.vfx.scene.add(mesh);
      this.vfx.debris.push({
        mesh,
        velocity: new THREE.Vector3(
          Math.cos(angle) * (3 + Math.random() * 5),
          5 + Math.random() * 5,
          Math.sin(angle) * (3 + Math.random() * 5)
        ),
        spin: new THREE.Vector3(
          (Math.random() - 0.5) * 9,
          (Math.random() - 0.5) * 9,
          (Math.random() - 0.5) * 9
        ),
        life: 0,
        maxLife: 1.2 + Math.random() * 0.9,
      });
    }
  }

  /** Aufwirbelnde Staubwolken am Boden. */
  public spawnDustCloud(point: THREE.Vector3, radius: number, count: number, color = 0x9c8f7c): void {
    for (let index = 0; index < count; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const ring = radius * (0.3 + Math.random() * 0.55);
      const material = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.2,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.35, 10, 10), material);
      mesh.position.set(
        point.x + Math.cos(angle) * ring,
        point.y + 0.2 + Math.random() * 0.6,
        point.z + Math.sin(angle) * ring
      );

      this.vfx.scene.add(mesh);
      this.vfx.puffs.push({
        mesh,
        material,
        velocity: new THREE.Vector3(
          Math.cos(angle) * (1.2 + Math.random() * 2.2),
          1.1 + Math.random() * 1.4,
          Math.sin(angle) * (1.2 + Math.random() * 2.2)
        ),
        life: 0,
        maxLife: 1 + Math.random() * 0.7,
        grow: 2.2 + Math.random() * 1.1,
        baseOpacity: 0.2,
      });
    }
  }

  // --- Einschlag ----------------------------------------------------------
  public spawnDecal(point: THREE.Vector3, normal: THREE.Vector3): void {
    // Keine Doppel-Decals: 12 Schrotkugeln treffen oft dieselbe Stelle
    for (const existing of this.vfx.decals) {
      if (existing.position.distanceToSquared(point) < 0.06) return;
    }

    const group = new THREE.Group();

    const hole = new THREE.Mesh(
      new THREE.CircleGeometry(0.11, 12),
      new THREE.MeshBasicMaterial({
        color: 0x0b0d12,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      })
    );

    const rim = new THREE.Mesh(
      new THREE.RingGeometry(0.085, 0.125, 12),
      new THREE.MeshBasicMaterial({
        color: 0xffb066,
        transparent: true,
        opacity: 0.65,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );

    group.add(hole, rim);
    group.position.copy(point).addScaledVector(normal, 0.02);

    const facing = normal.lengthSq() > 1e-6 ? normal.clone().normalize() : new THREE.Vector3(0, 1, 0);
    group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), facing);

    this.vfx.scene.add(group);
    this.vfx.decals.push({ group, age: 0, position: point.clone() });

    if (this.vfx.decals.length > MAX_DECALS) {
      const oldest = this.vfx.decals.shift();
      if (oldest) this.vfx.disposeGroup(oldest.group);
    }
  }

  public spawnDebris(point: THREE.Vector3, normal: THREE.Vector3, kind: string): void {
    const color = kind === 'crate' ? 0x8a6a44 : 0x93a4bd;

    for (let index = 0; index < 6; index += 1) {
      const size = 0.05 + Math.random() * 0.07;
      const material = new THREE.MeshStandardMaterial({
        color,
        roughness: 0.7,
        metalness: 0.2,
      });
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), material);
      mesh.position.copy(point).addScaledVector(normal, 0.05);

      this.vfx.scene.add(mesh);
      this.vfx.debris.push({
        mesh,
        velocity: new THREE.Vector3(
          normal.x * 2 + (Math.random() - 0.5) * 4,
          normal.y * 2 + 1.5 + Math.random() * 2.5,
          normal.z * 2 + (Math.random() - 0.5) * 4
        ),
        spin: new THREE.Vector3(
          (Math.random() - 0.5) * 12,
          (Math.random() - 0.5) * 12,
          (Math.random() - 0.5) * 12
        ),
        life: 0,
        maxLife: 0.5 + Math.random() * 0.35,
      });
    }
  }

  public spawnDust(point: THREE.Vector3, normal: THREE.Vector3): void {
    for (let index = 0; index < 3; index += 1) {
      const material = new THREE.MeshBasicMaterial({
        color: 0xbfc5cf,
        transparent: true,
        opacity: 0.3,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 8), material);
      mesh.position.copy(point).addScaledVector(normal, 0.08);

      this.vfx.scene.add(mesh);
      this.vfx.puffs.push({
        mesh,
        material,
        velocity: new THREE.Vector3(
          normal.x * 1.6 + (Math.random() - 0.5) * 1.2,
          normal.y * 1.6 + 0.5 + Math.random(),
          normal.z * 1.6 + (Math.random() - 0.5) * 1.2
        ),
        life: 0,
        maxLife: 0.5 + Math.random() * 0.25,
        grow: 2.4,
        baseOpacity: 0.3,
      });
    }
  }

  // --- Update-Schleifen ---------------------------------------------------
  public updateDecals(delta: number): void {
    for (let index = this.vfx.decals.length - 1; index >= 0; index -= 1) {
      const decal = this.vfx.decals[index]!;
      decal.age += delta;

      if (decal.age >= DECAL_LIFETIME) {
        this.vfx.disposeGroup(decal.group);
        this.vfx.decals.splice(index, 1);
      }
    }
  }

  public updateDebris(delta: number): void {
    for (let index = this.vfx.debris.length - 1; index >= 0; index -= 1) {
      const piece = this.vfx.debris[index]!;
      piece.life += delta;

      if (piece.life >= piece.maxLife) {
        this.vfx.disposeMesh(piece.mesh);
        this.vfx.debris.splice(index, 1);
        continue;
      }

      piece.velocity.y -= 16 * delta;
      piece.mesh.position.addScaledVector(piece.velocity, delta);
      piece.mesh.rotation.x += piece.spin.x * delta;
      piece.mesh.rotation.y += piece.spin.y * delta;
      piece.mesh.rotation.z += piece.spin.z * delta;

      const fade = 1 - piece.life / piece.maxLife;
      piece.mesh.scale.setScalar(0.4 + fade * 0.6);
    }
  }

  public updatePuffs(delta: number): void {
    for (let index = this.vfx.puffs.length - 1; index >= 0; index -= 1) {
      const puff = this.vfx.puffs[index]!;
      puff.life += delta;

      if (puff.life >= puff.maxLife) {
        this.vfx.disposeMesh(puff.mesh);
        this.vfx.puffs.splice(index, 1);
        continue;
      }

      const progress = puff.life / puff.maxLife;
      puff.mesh.position.addScaledVector(puff.velocity, delta);
      puff.velocity.multiplyScalar(1 - delta * 1.2);
      puff.mesh.scale.setScalar(1 + progress * puff.grow);
      puff.material.opacity = puff.baseOpacity * (1 - progress);
    }
  }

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
