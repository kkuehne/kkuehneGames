import * as THREE from 'three';
import {
  RibbonTrail,
} from './RibbonTrail.ts';
import { CASING_LIFETIME, VfxManager } from './VfxManager.ts';
import type { FlashLight } from './VfxManager.ts';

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
      this.vfx.particles.spawn({
        kind: 'flash',
        position: point.clone().addScaledVector(side, sign * 0.12),
        velocity: side.clone().multiplyScalar(sign * 2.4).setY(0.6),
        size: 0.08,
        grow: 4.2,
        life: 0.15,
        // HDR: die Gasblitze sollen im Bloom kurz aufleuchten
        color: new THREE.Color(0xffb46a).multiplyScalar(2.2),
        drag: 1.2,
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
      this.vfx.particles.spawn({
        kind: 'smoke',
        position: point.clone().add(
          new THREE.Vector3(
            (Math.random() - 0.5) * 0.1,
            (Math.random() - 0.5) * 0.06,
            (Math.random() - 0.5) * 0.1
          )
        ),
        velocity: new THREE.Vector3(
          (Math.random() - 0.5) * 0.35,
          0.5 + Math.random() * 0.45,
          (Math.random() - 0.5) * 0.35
        ),
        size: 0.05,
        grow: 3.2,
        life: 1.4 + Math.random() * 0.7,
        color: 0xeef2f7,
        drag: 1.2,
      });
    }
  }

  /** Winziger weisser Rauch-Puff beim Auswurf einer Messinghuelse. */
  public casingPuff(point: THREE.Vector3): void {
    this.vfx.particles.spawn({
      kind: 'smoke',
      position: point.clone(),
      velocity: new THREE.Vector3(
        (Math.random() - 0.5) * 0.3,
        0.25 + Math.random() * 0.2,
        (Math.random() - 0.5) * 0.3
      ),
      size: 0.03,
      grow: 4,
      life: 0.38,
      color: 0xeef2f8,
      drag: 1.2,
    });
  }

  /**
   * Leere Patronenhuelse auswerfen (Maschinengewehr).
   *
   * Kleine Messinghuelse mit Schwerkraft, Drall und Luftwiderstand. Geometrie
   * und Material sind geteilt und instanziert - bei 6,9 Schuss pro Sekunde
   * waere ein eigenes Mesh pro Huelse reine Verschwendung. Der Puffer ist
   * gedeckelt: kommt eine dazu, fliegt die aelteste raus.
   */
  public ejectCasing(position: THREE.Vector3, velocity: THREE.Vector3): void {
    this.vfx.particles.spawn({
      kind: 'casing',
      position: position.clone(),
      velocity: velocity.clone(),
      // Geometrie ist 1 : 3.4 - die Huelse ist gut 4 cm lang
      size: 0.011,
      life: CASING_LIFETIME * (0.8 + Math.random() * 0.4),
      color: 0xd9a441,
      gravity: 15,
      drag: 1.1,
      spin: 16,
    });
  }
}
