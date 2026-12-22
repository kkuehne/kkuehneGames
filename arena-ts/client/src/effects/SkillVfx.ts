import * as THREE from 'three';
import {
  RibbonTrail,
} from './RibbonTrail.ts';
import { VfxManager } from './VfxManager.ts';

/**
 * SkillVfx - Teil von VfxManager (ausgelagert, gleiche Logik).
 */
export class SkillVfx {
  constructor(private readonly vfx: VfxManager) {}

  /**
   * Ranger: pulsierende Bodenmarkierung mit Fadenkreuz und Leitstrahl.
   *
   * `warningSeconds` ist die echte Vorwarnzeit des Servers - Markierung und
   * herabstuermende Raketen haengen daran, nicht an einer Client-Schaetzung.
   */
  public airStrikeWarning(point: THREE.Vector3, radius: number, warningSeconds: number): void {
    const group = new THREE.Group();
    group.position.set(point.x, point.y + 0.06, point.z);

    const ringMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xff5a24).multiplyScalar(2.1),
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(radius * 0.86, radius, 64), ringMaterial);
    ring.rotation.x = -Math.PI / 2;
    group.add(ring);

    const outerMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xffb066).multiplyScalar(1.4),
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const outer = new THREE.Mesh(new THREE.RingGeometry(radius * 1.08, radius * 1.16, 64), outerMaterial);
    outer.rotation.x = -Math.PI / 2;
    group.add(outer);

    const crossMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xff7a2a).multiplyScalar(1.8),
      transparent: true,
      opacity: 0.7,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const cross = new THREE.Group();
    const barA = new THREE.Mesh(new THREE.BoxGeometry(radius * 1.9, 0.02, 0.12), crossMaterial);
    const barB = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.02, radius * 1.9), crossMaterial);
    const center = new THREE.Mesh(new THREE.RingGeometry(0.22, 0.5, 24), crossMaterial);
    center.rotation.x = -Math.PI / 2;
    center.position.y = 0.01;
    cross.add(barA, barB, center);
    group.add(cross);

    // Leitstrahl vom Himmel auf den markierten Punkt
    const beamMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xff8a3d).multiplyScalar(1.1),
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.34, 44, 8, 1, true), beamMaterial);
    beam.position.y = 22;
    group.add(beam);

    this.vfx.addTimed(
      group,
      warningSeconds,
      (_group, progress, delta) => {
        const pulse = 0.55 + 0.45 * Math.abs(Math.sin(progress * Math.PI * 5));
        ringMaterial.opacity = 0.85 * pulse * (1 - progress * 0.25);
        outerMaterial.opacity = 0.5 * (1 - progress);
        crossMaterial.opacity = 0.7 * pulse;
        beamMaterial.opacity = 0.24 * (0.5 + 0.5 * pulse);

        cross.rotation.y += delta * 2.6;
        const tighten = 1 - progress * 0.12;
        ring.scale.setScalar(tighten + Math.sin(progress * Math.PI * 6) * 0.03);
        outer.scale.setScalar(1 + progress * 0.5);
      }
    );

    this.airStrikeRockets(point, radius, warningSeconds);
  }

  /** Drei Raketen, die waehrend der Vorwarnzeit steil vom Himmel fallen. */
  public airStrikeRockets(point: THREE.Vector3, radius: number, warningSeconds: number): void {
    const count = 3;
    const travel = 0.42;

    for (let index = 0; index < count; index += 1) {
      const delay = Math.max(0.08, warningSeconds - travel * 1.2 + index * 0.13);
      const angle = (Math.PI * 2 * index) / count;
      const target = new THREE.Vector3(
        point.x + Math.cos(angle) * Math.min(1.4, radius * 0.35),
        point.y,
        point.z + Math.sin(angle) * Math.min(1.4, radius * 0.35)
      );
      const from = target.clone().add(
        new THREE.Vector3(1.4 + index * 0.5, 38 + index * 2, 0.9 - index * 0.7)
      );

      const group = new THREE.Group();
      const bodyMaterial = new THREE.MeshStandardMaterial({
        color: 0x3a3f47,
        metalness: 0.8,
        roughness: 0.35,
        emissive: 0x180a04,
        emissiveIntensity: 1,
      });
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 1.1, 8), bodyMaterial);
      body.rotation.x = Math.PI / 2;
      group.add(body);

      const tipMaterial = new THREE.MeshBasicMaterial({
        color: new THREE.Color(0xffb066).multiplyScalar(2.4),
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.34, 8), tipMaterial);
      tip.rotation.x = -Math.PI / 2;
      tip.position.z = 0.66;
      group.add(tip);

      // Flamme hinten: pulsierender Kegel in HDR-Orange
      const flameMaterial = new THREE.MeshBasicMaterial({
        color: new THREE.Color(0xff7a1a).multiplyScalar(2.6),
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const flame = new THREE.Mesh(new THREE.ConeGeometry(0.16, 1.1, 8), flameMaterial);
      flame.rotation.x = Math.PI / 2;
      flame.position.z = -0.9;
      group.add(flame);

      const trail = new RibbonTrail(this.vfx.scene, this.vfx.camera, {
        color: 0xff8a3d,
        width: 0.55,
        life: 0.32,
        opacity: 0.8,
        taper: 0.35,
        maxPoints: 14,
      });
      this.vfx.beams.add(trail);

      const direction = target.clone().sub(from).normalize();
      group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), direction);
      group.visible = false;

      this.vfx.addTimed(
        group,
        delay + travel + 0.05,
        (rocket, progress, _delta) => {
          const elapsed = progress * (delay + travel + 0.05);
          if (elapsed < delay) {
            rocket.visible = false;
            return;
          }

          rocket.visible = true;
          const flight = Math.min(1, (elapsed - delay) / travel);
          // Beschleunigter Sturz: quadratisch nach unten
          rocket.position.lerpVectors(from, target, flight * flight);
          flame.scale.setScalar(0.8 + Math.random() * 0.5);
          trail.push(rocket.position);
        },
        () => trail.release()
      );
    }
  }

  /**
   * Ranger: Einschlag.
   *
   * Nutzt den vorhandenen Explosionspfad (Feuerball, Ring, Rauch) und legt
   * Funkenregen, eine zweite weite Ringwelle und einen grellen Lichtblitz
   * darueber. `index` staffelt Groesse und Helligkeit der drei Einschlaege.
   */
  public airStrikeImpact(point: THREE.Vector3, radius: number, index = 1): void {
    this.vfx.explosionVfx.explosion(point, radius);
    this.vfx.weaponVfx.muzzleFlash(point, 0xffd9a0, 26 + index * 3, 0.5);
    this.vfx.explosionVfx.spawnSparks(point, 0xffc46a, 22 + index * 6, 12, 1.2);
    this.vfx.explosionVfx.spawnDustCloud(point, radius * 1.1, 6, 0x6f665a);

    const group = new THREE.Group();
    group.position.set(point.x, point.y + 0.12, point.z);
    const material = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xffb066).multiplyScalar(2),
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.85, 1, 64), material);
    ring.rotation.x = -Math.PI / 2;
    group.add(ring);

    this.vfx.addTimed(group, 0.65, (_group, progress) => {
      const scale = radius * (0.5 + progress * 1.9) + 0.4;
      ring.scale.setScalar(scale);
      material.opacity = 0.85 * (1 - progress);
    });
  }

  /**
   * Cyber: Wurf-Ausbruch an der Hand.
   *
   * Die Wurfsterne selbst sind echte Projektile (`ProjectileEntity`); hier
   * gibt es nur den kurzen Neonblitz und die Funken beim Abwurf.
   */
  public shurikenCast(from: THREE.Vector3, rays: Array<{ x: number; y: number; z: number }>): void {
    this.vfx.weaponVfx.muzzleFlash(from, 0x38e8ff, 12, 0.14);
    this.vfx.explosionVfx.spawnSparks(from, 0xff4fd8, 10, 6);

    for (const ray of rays) {
      const end = from.clone().add(new THREE.Vector3(ray.x, ray.y, ray.z).multiplyScalar(2.4));
      const trail = new RibbonTrail(this.vfx.scene, this.vfx.camera, {
        color: 0x38e8ff,
        width: 0.12,
        life: 0.16,
        opacity: 0.7,
        taper: 0.4,
        maxPoints: 4,
      });
      trail.push(from);
      trail.push(end);
      trail.release();
      this.vfx.beams.add(trail);
    }
  }

  /** Cyber: elektrisches Zerstieben beim Aufschlag. */
  public shurikenHit(point: THREE.Vector3): void {
    this.vfx.explosionVfx.spawnSparks(point, 0x38e8ff, 14, 8);
    this.vfx.explosionVfx.spawnSparks(point, 0xff4fd8, 8, 5.5);
    this.vfx.weaponVfx.muzzleFlash(point, 0x7ef1ff, 7, 0.12);
  }
}
