import * as THREE from 'three';
import {
  RibbonTrail,
} from './RibbonTrail.ts';
import { MAX_CASINGS, CASING_LIFETIME, VfxManager } from './VfxManager.ts';
import type { Puff, FlashLight } from './VfxManager.ts';

/**
 * WeaponVfx - Teil von VfxManager (ausgelagert, gleiche Logik).
 */
export class WeaponVfx {
  constructor(private readonly vfx: VfxManager) {}

  /**
   * Kurzer Lichtblitz an einer Laufmuendung (oder Explosion).
   *
   * `life` ist die Dauer in Sekunden, `peak` die Startintensitaet.
   */
  public muzzleFlash(point: THREE.Vector3, color: number, peak: number, life = 0.045): void {
    const slot = this.takeFlashLight();

    slot.light.position.copy(point);
    slot.light.color.setHex(color);
    slot.light.distance = Math.max(7, peak * 0.55);
    slot.light.intensity = peak;
    slot.age = 0;
    slot.life = Math.max(0.02, life);
    slot.peak = peak;
  }

  /** Freien (oder am laengsten fertigen) Platz im Licht-Pool nehmen. */
  public takeFlashLight(): FlashLight {
    let best = this.vfx.flashLights[0]!;
    let bestProgress = -1;

    for (const slot of this.vfx.flashLights) {
      const progress = slot.peak <= 0 ? 2 : slot.age / slot.life;
      if (progress > bestProgress) {
        best = slot;
        bestProgress = progress;
      }
    }

    return best;
  }

  public updateFlashLights(delta: number): void {
    for (const slot of this.vfx.flashLights) {
      if (slot.peak <= 0) continue;

      slot.age += delta;
      const rest = 1 - slot.age / slot.life;
      if (rest <= 0) {
        slot.peak = 0;
        slot.light.intensity = 0;
        continue;
      }

      slot.light.intensity = slot.peak * rest * rest;
    }
  }

  /**
   * Strahl vom Lauf zum Einschlag (Sniper): weisser Kern, hellblaue Aura,
   * verblasst ueber 0,8 s. Zwei Punkte reichen - die Flugbahn ist gerade.
   */
  public beam(from: THREE.Vector3, to: THREE.Vector3): void {
    // Startpunkt vor die Kamera ziehen - direkt an der Linse entsteht kein Band
    const direction = to.clone().sub(from);
    if (direction.lengthSq() < 1e-6) return;
    direction.normalize();

    const start = from.clone().addScaledVector(direction, 1.2);
    if (start.distanceToSquared(to) < 0.5) return;

    const layers: Array<{ color: number; width: number; opacity: number }> = [
      { color: 0x9fe8ff, width: 0.3, opacity: 0.28 },
      { color: 0xffffff, width: 0.08, opacity: 0.95 },
    ];

    for (const layer of layers) {
      const trail = new RibbonTrail(this.vfx.scene, this.vfx.camera, {
        color: layer.color,
        width: layer.width,
        life: 0.8,
        opacity: layer.opacity,
        taper: 0.85,
        maxPoints: 4,
      });

      trail.push(start);
      trail.push(to);
      trail.release();
      this.vfx.beams.add(trail);
    }
  }

  /** Einschlag an Wand, Kiste oder Boden. `normal` zeigt aus der Flaeche. */
  public impact(point: THREE.Vector3, normal: THREE.Vector3, kind: string): void {
    if (kind === 'player') return;

    this.vfx.explosionVfx.spawnDecal(point, normal);

    if (kind === 'piece' || kind === 'crate') {
      this.vfx.explosionVfx.spawnDebris(point, normal, kind);
      this.vfx.explosionVfx.spawnDust(point, normal);
    }
  }

  /**
   * Muendungsblitz des MGs (Weltkoordinaten).
   *
   * Ein warmes Licht aus dem Pool beleuchtet den runden Kuehlmantel von aussen,
   * dazu zwei kurze Gasblitze quer zur Schussrichtung - genau dort sitzen die
   * Auslassschlitze der Muendungsbremse. Der Stern selbst steckt als Mesh am
   * Waffenmodell (`buildLmgFlash`) und dreht sich mit jedem Schuss zufaellig.
   */
  public lmgMuzzleBlast(point: THREE.Vector3, direction: THREE.Vector3): void {
    this.muzzleFlash(point, 0xffb066, 26, 0.07);

    const side = new THREE.Vector3(-direction.z, 0, direction.x);
    if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
    side.normalize();

    for (const sign of [-1, 1] as const) {
      const material = new THREE.MeshBasicMaterial({
        // HDR: die Gasblitze sollen im Bloom kurz aufleuchten
        color: new THREE.Color(0xffb46a).multiplyScalar(2.2),
        transparent: true,
        opacity: 0.8,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 6), material);
      mesh.position.copy(point).addScaledVector(side, sign * 0.12);
      this.vfx.scene.add(mesh);

      this.vfx.puffs.push({
        mesh,
        material,
        velocity: side.clone().multiplyScalar(sign * 2.4).setY(0.6),
        life: 0,
        maxLife: 0.15,
        grow: 3.4,
        baseOpacity: 0.8,
      });
    }
  }

  /**
   * Leichter Pulverdampf an der Laufspitze.
   *
   * Kommt, wenn eine lange Salve endet: fuenf kleine Schwaden steigen langsam
   * auf, wachsen und verblassen - heisser Lauf, der ausdampft.
   */
  public powderSmoke(point: THREE.Vector3): void {
    for (let puff = 0; puff < 5; puff += 1) {
      const material = new THREE.MeshBasicMaterial({
        color: 0xeef2f7,
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), material);
      mesh.position
        .copy(point)
        .add(
          new THREE.Vector3(
            (Math.random() - 0.5) * 0.1,
            (Math.random() - 0.5) * 0.06,
            (Math.random() - 0.5) * 0.1
          )
        );
      this.vfx.scene.add(mesh);

      this.vfx.puffs.push({
        mesh,
        material,
        velocity: new THREE.Vector3(
          (Math.random() - 0.5) * 0.35,
          0.5 + Math.random() * 0.45,
          (Math.random() - 0.5) * 0.35
        ),
        life: 0,
        maxLife: 1.4 + Math.random() * 0.7,
        grow: 2.2,
        baseOpacity: 0.14,
      });
    }
  }

  /** Winziger weisser Rauch-Puff beim Auswurf einer Messinghuelse. */
  public casingPuff(point: THREE.Vector3): void {
    const material = new THREE.MeshBasicMaterial({
      color: 0xeef2f8,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.03, 6, 5), material);
    mesh.position.copy(point);
    this.vfx.scene.add(mesh);

    this.vfx.puffs.push({
      mesh,
      material,
      velocity: new THREE.Vector3(
        (Math.random() - 0.5) * 0.3,
        0.25 + Math.random() * 0.2,
        (Math.random() - 0.5) * 0.3
      ),
      life: 0,
      maxLife: 0.38,
      grow: 3,
      baseOpacity: 0.3,
    });
  }

  /**
   * Leere Patronenhuelse auswerfen (Maschinengewehr).
   *
   * Kleine Messinghuelse mit Schwerkraft, Drall und Luftwiderstand. Geometrie
   * und Material sind geteilt - bei 6,9 Schuss pro Sekunde waere ein eigenes
   * Material pro Huelse reine Verschwendung. Der Pool ist gedeckelt: kommt eine
   * dazu, fliegt die aelteste raus.
   */
  public ejectCasing(position: THREE.Vector3, velocity: THREE.Vector3): void {
    const geometry = (this.vfx.casingGeometry ??= new THREE.CylinderGeometry(0.011, 0.011, 0.038, 6));
    const material = (this.vfx.casingMaterial ??= new THREE.MeshStandardMaterial({
      color: 0xd9a441,
      metalness: 1,
      roughness: 0.3,
      emissive: 0x2a1500,
      emissiveIntensity: 0.35,
    }));

    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.copy(position);
    mesh.rotation.set(
      Math.random() * Math.PI,
      Math.random() * Math.PI,
      Math.random() * Math.PI
    );
    mesh.castShadow = false;
    this.vfx.scene.add(mesh);

    this.vfx.casings.push({
      mesh,
      velocity: velocity.clone(),
      spin: new THREE.Vector3(
        (Math.random() - 0.5) * 16,
        (Math.random() - 0.5) * 10,
        (Math.random() - 0.5) * 18
      ),
      life: 0,
      maxLife: CASING_LIFETIME * (0.8 + Math.random() * 0.4),
    });

    while (this.vfx.casings.length > MAX_CASINGS) {
      const oldest = this.vfx.casings.shift()!;
      this.vfx.scene.remove(oldest.mesh);
    }
  }

  public updateCasings(delta: number): void {
    for (let index = this.vfx.casings.length - 1; index >= 0; index -= 1) {
      const casing = this.vfx.casings[index]!;
      casing.life += delta;

      if (casing.life >= casing.maxLife) {
        this.vfx.scene.remove(casing.mesh);
        this.vfx.casings.splice(index, 1);
        continue;
      }

      casing.velocity.y -= 15 * delta;
      // Luftwiderstand: die Huelse wird schnell langsamer und taumelt
      casing.velocity.multiplyScalar(Math.max(0, 1 - 1.1 * delta));
      casing.mesh.position.addScaledVector(casing.velocity, delta);
      casing.mesh.rotation.x += casing.spin.x * delta;
      casing.mesh.rotation.y += casing.spin.y * delta;
      casing.mesh.rotation.z += casing.spin.z * delta;

      // Kurz vor dem Ende schrumpft sie - kein harter Knall beim Verschwinden
      const fade = 1 - casing.life / casing.maxLife;
      casing.mesh.scale.setScalar(0.55 + fade * 0.45);
    }
  }
}
