import * as THREE from 'three';

import type { VfxManager } from './VfxManager.ts';

/**
 * FlamethrowerVfx - Feuerstrom, Pilotlicht und kleine Brandnester.
 *
 * Der Strahl ist keine Textur, sondern ein Schwarm wachsender 3D-Teilchen:
 * dicht am Rohr gelb, in der Mitte orange, am Ende rot, darueber Rauch. Dazu
 * flackert ein Punktlicht aus einem festen Pool (kein Licht wird pro Schuss
 * in die Szene gehaengt - das wuerde alle Shader neu bauen).
 */
export class FlamethrowerVfx {
  /** Drei Lichter reichen: eigenes Feuer, Mitspieler, Wandbrand. */
  private readonly lights: Array<{ light: THREE.PointLight; energy: number }> = [];
  private clock = 0;

  constructor(private readonly vfx: VfxManager) {
    for (let index = 0; index < 3; index += 1) {
      const light = new THREE.PointLight(0xff8a3a, 0, 8, 2);
      light.castShadow = false;
      this.vfx.scene.add(light);
      this.lights.push({ light, energy: 0 });
    }
  }

  /**
   * Ein Feuerstoss aus der Duese.
   *
   * `origin` ist die Muendung in Weltkoordinaten, `direction` die Schussachse.
   * Pro Aufruf entstehen wenige, dafuer grosse Teilchen - bei 80 ms Takt
   * ergibt das einen dichten, zusammenhaengenden Strahl.
   */
  public jet(origin: THREE.Vector3, direction: THREE.Vector3): void {
    const forward = direction.clone();
    if (forward.lengthSq() < 1e-6) forward.set(0, 0, -1);
    forward.normalize();

    // Zwei Hilfsachsen fuer die Streuung quer zum Strahl
    const side = new THREE.Vector3(-forward.z, 0, forward.x);
    if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
    side.normalize();
    const up = new THREE.Vector3().crossVectors(side, forward).normalize();

    const colors = [0xfff0a0, 0xffc247, 0xff7a1f, 0xd93a12];

    for (let index = 0; index < 5; index += 1) {
      const spread = 0.55 + Math.random() * 0.9;
      const drift = side
        .clone()
        .multiplyScalar((Math.random() - 0.5) * spread)
        .addScaledVector(up, (Math.random() - 0.5) * spread);
      const speed = 11 + Math.random() * 6;

      this.vfx.particles.spawn({
        kind: 'flash',
        position: origin.clone().addScaledVector(forward, Math.random() * 0.12),
        velocity: forward.clone().multiplyScalar(speed).add(drift),
        size: 0.09 + Math.random() * 0.06,
        grow: 3.4,
        life: 0.32 + Math.random() * 0.26,
        // HDR: die Flammen sollen im Bloom gluehen
        color: new THREE.Color(colors[index % colors.length]).multiplyScalar(1.9),
        drag: 2.6,
      });
    }

    // Rauchfahne am Ende des Strahls: steigt auf und waechst stark
    const smokeAt = 5.5 + Math.random() * 2;
    this.vfx.particles.spawn({
      kind: 'smoke',
      position: origin
        .clone()
        .addScaledVector(forward, smokeAt)
        .add(new THREE.Vector3(
          (Math.random() - 0.5) * 0.5,
          0.15 + Math.random() * 0.35,
          (Math.random() - 0.5) * 0.5
        )),
      velocity: new THREE.Vector3(
        (Math.random() - 0.5) * 0.7,
        0.55 + Math.random() * 0.5,
        (Math.random() - 0.5) * 0.7
      ),
      size: 0.16,
      grow: 5.2,
      life: 0.9 + Math.random() * 0.6,
      color: 0x3b3a38,
      drag: 1.1,
    });

    // Einzelne gluehende Funken fliegen weiter als die Flamme
    if (Math.random() > 0.45) {
      this.vfx.particles.spawn({
        kind: 'spark',
        position: origin.clone(),
        velocity: forward
          .clone()
          .multiplyScalar(16 + Math.random() * 8)
          .add(new THREE.Vector3(
            (Math.random() - 0.5) * 1.6,
            (Math.random() - 0.5) * 1.6,
            (Math.random() - 0.5) * 1.6
          )),
        size: 0.02,
        life: 0.35 + Math.random() * 0.25,
        color: new THREE.Color(0xffd27a).multiplyScalar(2.4),
        gravity: 5,
        drag: 1.6,
      });
    }

    this.flicker(origin.clone().addScaledVector(forward, 0.35), 22);
  }

  /**
   * Kleine Flammen an einer brennenden Figur.
   *
   * Wird pro Frame aufgerufen, solange `burningUntil` laeuft. Die Groesse
   * haengt am Rest der Brenndauer, damit das Feuer sichtbar ausgeht.
   */
  public burningBody(position: THREE.Vector3, intensity = 1): void {
    if (Math.random() > 0.55) return;

    this.vfx.particles.spawn({
      kind: 'flash',
      position: position.clone().add(new THREE.Vector3(
        (Math.random() - 0.5) * 0.55,
        Math.random() * 1.2,
        (Math.random() - 0.5) * 0.55
      )),
      velocity: new THREE.Vector3(
        (Math.random() - 0.5) * 0.5,
        1.1 + Math.random() * 0.8,
        (Math.random() - 0.5) * 0.5
      ),
      size: 0.1 * intensity,
      grow: 2.4,
      life: 0.3 + Math.random() * 0.25,
      color: new THREE.Color(0xff8a2a).multiplyScalar(1.7),
    });

    if (Math.random() > 0.8) {
      this.vfx.particles.spawn({
        kind: 'smoke',
        position: position.clone().add(new THREE.Vector3(0, 1.4, 0)),
        velocity: new THREE.Vector3((Math.random() - 0.5) * 0.3, 0.8, (Math.random() - 0.5) * 0.3),
        size: 0.12,
        grow: 4,
        life: 1.1,
        color: 0x2c2a28,
      });
    }
  }

  /** Kurze Stichflamme an einer getroffenen Holzwand. */
  public woodLick(point: THREE.Vector3): void {
    for (let index = 0; index < 4; index += 1) {
      this.vfx.particles.spawn({
        kind: 'flash',
        position: point.clone().add(new THREE.Vector3(
          (Math.random() - 0.5) * 0.7,
          (Math.random() - 0.5) * 0.7,
          (Math.random() - 0.5) * 0.7
        )),
        velocity: new THREE.Vector3(
          (Math.random() - 0.5) * 0.7,
          1.4 + Math.random() * 1.2,
          (Math.random() - 0.5) * 0.7
        ),
        size: 0.12,
        grow: 2.8,
        life: 0.45 + Math.random() * 0.3,
        color: new THREE.Color(0xff6a1a).multiplyScalar(1.8),
      });
    }
    this.flicker(point.clone(), 12);
  }

  /** Loeschdampf, wenn jemand ins Wasser springt. */
  public extinguish(point: THREE.Vector3): void {
    for (let puff = 0; puff < 7; puff += 1) {
      this.vfx.particles.spawn({
        kind: 'smoke',
        position: point.clone().add(new THREE.Vector3(
          (Math.random() - 0.5) * 0.6,
          Math.random() * 0.8,
          (Math.random() - 0.5) * 0.6
        )),
        velocity: new THREE.Vector3(
          (Math.random() - 0.5) * 0.6,
          1.2 + Math.random() * 0.8,
          (Math.random() - 0.5) * 0.6
        ),
        size: 0.14,
        grow: 5,
        life: 1.2 + Math.random() * 0.5,
        color: 0xd8e2ea,
      });
    }
  }

  /** Flackerndes Licht an einer Feuerstelle (aus dem festen Pool). */
  public flicker(point: THREE.Vector3, energy: number): void {
    let slot = this.lights[0]!;
    for (const candidate of this.lights) {
      if (candidate.energy < slot.energy) slot = candidate;
    }

    slot.light.position.copy(point);
    slot.light.color.setHex(0xff8a3a);
    slot.light.distance = 9;
    slot.energy = Math.max(slot.energy, energy);
    slot.light.intensity = slot.energy;
  }

  /** Lichter abbrennen lassen (einmal pro Frame). */
  public update(delta: number): void {
    this.clock += delta;
    for (const slot of this.lights) {
      if (slot.energy <= 0) continue;
      // Schnelles Flackern plus langsames Abklingen
      const flicker = 0.82 + Math.sin(this.clock * 33 + slot.light.id) * 0.12;
      slot.energy = Math.max(0, slot.energy * Math.exp(-9 * delta));
      slot.light.intensity = slot.energy * flicker;
      if (slot.energy < 0.2) {
        slot.energy = 0;
        slot.light.intensity = 0;
      }
    }
  }

  public dispose(): void {
    for (const slot of this.lights) {
      slot.light.removeFromParent();
      slot.light.dispose();
    }
    this.lights.length = 0;
  }
}
