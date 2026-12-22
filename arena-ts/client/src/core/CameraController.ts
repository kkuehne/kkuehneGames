import * as THREE from 'three';

import { CAMERA } from '@arena/shared/config/GameConfig';
import type { WeaponId } from '@arena/shared/weapons/WeaponTypes';

import { WeaponFeel } from '../weapons/WeaponFeel.ts';

/**
 * CameraController - Kamera in beiden Perspektiven plus Wucht.
 *
 * Setzt pro Frame Position und Blickrichtung (Ego: Auge + yaw/pitch, Third
 * Person: Orbit hinter der Figur) und legt zwei Effekte darauf:
 *
 * - **Trauma-Shake**: ein Wert 0..1, der quadratisch als Amplitude wirkt.
 *   Schwere Waffen und nahe Explosionen laden Trauma auf, es faellt gedaempft
 *   wieder ab. Dadurch wirkt der Shake nie wie ein Zufalls-Zittern, sondern
 *   wie eine Druckwelle.
 * - **FOV-Punch**: bei Shotgun, Sniper und Rakete zuckt das Sichtfeld kurz
 *   auf und faellt innerhalb von ~90 ms zurueck.
 * - **Quake**: ein anhaltendes Beben (Sekunden statt Millisekunden) fuer
 *   Bodenschlag und Luftschlag. Es klingt waehrend der Dauer ab und addiert
 *   sich auf den Trauma-Shake - so wirkt der Panzer wie ein echtes Erdbeben.
 *
 * Der Rueckstoss selbst (Blick nach oben) kommt weiterhin aus `WeaponFeel`.
 */

export interface CameraView {
  firstPerson: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  baseFov: number;
  zoomFov: number;
  scoped: boolean;
  /** Kamerahoehe ueber den Fuessen in der Egoansicht (Standard: Auge) */
  eyeHeight?: number;
  /** Zielpunkt der Aussenansicht (Standard: CAMERA.targetHeight) */
  targetHeight?: number;
  /** Scope-Schwanken 0..1 (1 = freihaendige Sniper, 0 = aufgelegt) */
  scopeSway?: number;
}

/** Wie stark die Kamera bei welcher Waffe wackelt. */
const SHOT_TRAUMA: Record<WeaponId, number> = {
  pickaxe: 0.08,
  pistol: 0.1,
  shotgun: 0.42,
  blaster: 0.07,
  lmg: 0.13,
  flamethrower: 0.08,
  sniper: 0.38,
  minigun: 0.05,
  rocket: 0.5,
};

/** FOV-Zucken (Grad) beim Schuss. */
const SHOT_FOV_PUNCH: Partial<Record<WeaponId, number>> = {
  shotgun: 4.5,
  sniper: 3.4,
  rocket: 5.5,
};

const TRAUMA_DECAY = 2.4;
const FOV_SMOOTHING = 14;
/** Dauer des FOV-Zuckens (s) */
const FOV_PUNCH_TIME = 0.09;

export class CameraController {
  private readonly feel = new WeaponFeel();

  private trauma = 0;
  /** Anhaltendes Beben 0..1 (Bodenschlag, Luftschlag) */
  private quake = 0;
  private quakeRemaining = 0;
  private quakeDuration = 0;
  private fovPunch = 0;
  private fovPunchRemaining = 0;
  private currentFov: number;
  private time = 0;

  private readonly target = new THREE.Vector3();
  private readonly desired = new THREE.Vector3();

  constructor(private readonly camera: THREE.PerspectiveCamera) {
    this.currentFov = camera.fov;
  }

  /** Rueckstoss und Wucht eines eigenen Schusses. */
  public onShot(weaponId: WeaponId, recoilKick: number, multiplier = 1): void {
    this.feel.onShot(recoilKick * multiplier);
    this.addTrauma(SHOT_TRAUMA[weaponId] ?? 0.08);

    const punch = SHOT_FOV_PUNCH[weaponId] ?? 0;
    if (punch > 0) {
      // Der staerkere Wert gewinnt, die Zeit laeuft neu
      this.fovPunch = Math.max(this.fovPunch, punch);
      this.fovPunchRemaining = FOV_PUNCH_TIME;
    }
  }

  /** Explosion in `distance` Metern - je naeher, desto staerker. */
  public onExplosion(distance: number): void {
    const strength = Math.max(0, 1 - distance / 28);
    if (strength <= 0) return;

    // Der Blick wird zusaetzlich kurz nach oben gerissen (WeaponFeel),
    // der Rest ist Druckwelle.
    this.feel.onExplosion(distance * 0.5);
    this.addTrauma(0.95 * strength);
    const punch = 3.5 * strength;
    if (punch > this.fovPunch) {
      this.fovPunch = punch;
      this.fovPunchRemaining = FOV_PUNCH_TIME;
    }
  }

  /** Zusaetzlicher Shake von aussen (Spezialangriffe, Treffer). */
  public addShake(amount: number): void {
    this.addTrauma(Math.max(0, amount));
  }

  /**
   * Anhaltendes Erdbeben (Bodenschlag, Luftschlag).
   *
   * `intensity` 0..1, `seconds` die Dauer. Waehrend der Dauer klingt der Wert
   * linear ab; danach bleibt nur der normale Trauma-Shake.
   */
  public quakeCamera(intensity: number, seconds: number): void {
    const strength = Math.max(0, Math.min(1, intensity));
    if (strength <= 0 || seconds <= 0) return;
    this.quake = Math.max(this.quake, strength);
    this.quakeRemaining = Math.max(this.quakeRemaining, seconds);
    this.quakeDuration = Math.max(this.quakeDuration, seconds);
  }

  public reset(): void {
    this.feel.reset();
    this.trauma = 0;
    this.quake = 0;
    this.quakeRemaining = 0;
    this.quakeDuration = 0;
    this.fovPunch = 0;
    this.fovPunchRemaining = 0;
  }

  public update(delta: number, view: CameraView): void {
    this.time += delta;
    this.feel.update(delta);

    const targetFov = view.scoped ? Math.max(12, view.zoomFov) : view.baseFov;
    if (Math.abs(this.currentFov - targetFov) > 0.02) {
      this.currentFov += (targetFov - this.currentFov) * Math.min(1, delta * FOV_SMOOTHING);
    } else {
      this.currentFov = targetFov;
    }

    // FOV-Zucken: linear ueber 90 ms zurueck, damit es auch bei 30 fps
    // in mehreren Frames sichtbar ist (exponentiell war es nach zwei weg).
    this.fovPunchRemaining = Math.max(0, this.fovPunchRemaining - delta);
    const punchRatio = this.fovPunchRemaining / FOV_PUNCH_TIME;
    const fov = this.currentFov + this.fovPunch * punchRatio;
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }

    if (view.firstPerson) {
      this.camera.position.set(
        view.x,
        view.y + (view.eyeHeight ?? CAMERA.firstPerson.eyeHeight),
        view.z
      );
      this.camera.rotation.order = 'YXZ';

      // Scope-Schwanken: zwei langsame, gegeneinander laufende Sinusse.
      // Es bewegt die Kamera selbst, deshalb wandert auch die Schussrichtung.
      const sway = Math.max(0, view.scopeSway ?? 0);
      const swayYaw = sway * (Math.sin(this.time * 1.3 + 0.7) + 0.5 * Math.sin(this.time * 2.9)) * 0.004;
      const swayPitch =
        sway * (Math.sin(this.time * 1.9) + 0.5 * Math.sin(this.time * 3.7 + 1.1)) * 0.0035;

      this.camera.rotation.y = view.yaw + this.feel.yawKick + swayYaw;
      this.camera.rotation.x = -(view.pitch + this.feel.pitchKick + swayPitch);
      this.camera.rotation.z = 0;
    } else {
      this.target.set(view.x, view.y + (view.targetHeight ?? CAMERA.targetHeight), view.z);

      const horizontal = CAMERA.distance * Math.cos(view.pitch);
      this.desired.set(
        this.target.x + Math.sin(view.yaw) * horizontal,
        Math.max(0.6, this.target.y + 1.1 + CAMERA.distance * Math.sin(view.pitch)),
        this.target.z + Math.cos(view.yaw) * horizontal
      );

      this.camera.position.lerp(this.desired, 1 - Math.exp(-CAMERA.smoothing * delta));
      this.camera.lookAt(this.target);
    }

    this.applyShake(delta);
  }

  // --- Druckwelle ---------------------------------------------------------

  private addTrauma(amount: number): void {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  private applyShake(delta: number): void {
    // Erdbeben zuerst abbauen: es laeuft auch, wenn kein Trauma mehr steht
    let quakeAmount = 0;
    if (this.quake > 0 && this.quakeDuration > 0) {
      this.quakeRemaining = Math.max(0, this.quakeRemaining - delta);
      const ratio = this.quakeRemaining / this.quakeDuration;
      quakeAmount = this.quake * ratio * ratio;
      if (this.quakeRemaining <= 0) {
        this.quake = 0;
        this.quakeDuration = 0;
      }
    }

    if (this.trauma <= 0 && quakeAmount <= 0) return;

    const amplitude = this.trauma * this.trauma + quakeAmount * 0.55;
    const time = this.time;

    // Drei gegeneinander laufende Sinusse wirken wie weiches Rauschen
    const shakeX = Math.sin(time * 41.3 + 1.7) * 0.5 + Math.sin(time * 27.1) * 0.5;
    const shakeY = Math.sin(time * 35.7 + 0.4) * 0.5 + Math.sin(time * 19.3 + 2.2) * 0.5;
    const shakeZ = Math.sin(time * 23.9 + 3.1) * 0.6;

    const positionAmount = 0.045 * amplitude;
    this.camera.position.x += shakeX * positionAmount;
    this.camera.position.y += shakeY * positionAmount;
    this.camera.position.z += shakeZ * positionAmount * 0.4;

    this.camera.rotation.z += shakeX * amplitude * 0.02;

    this.trauma *= Math.exp(-TRAUMA_DECAY * delta);
    if (this.trauma < 0.002) this.trauma = 0;
  }
}
