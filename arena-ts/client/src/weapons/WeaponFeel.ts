import * as THREE from 'three';

/**
 * WeaponFeel - Kamera-Rueckstoss, Wackeln und Zoom-Gefuehl.
 *
 * Der Rueckstoss wird nicht auf die Eingabe addiert (sonst wuerde die Maus
 * dagegen arbeiten), sondern als eigener Versatz auf die Kamera gelegt und
 * exponentiel abgebaut. Explosionen in der Naehe wackeln die Kamera kurz.
 */
export class WeaponFeel {
  private kickPitch = 0;
  private kickYaw = 0;
  private shake = 0;

  /** Rückstoss eines Schusses; `recoilKick` kommt in Grad aus den WeaponStats. */
  public onShot(recoilKick: number): void {
    const radians = (recoilKick * Math.PI) / 180;

    this.kickPitch += radians * (0.7 + Math.random() * 0.3);
    this.kickYaw += (Math.random() - 0.5) * radians * 0.4;
  }

  /** Explosion in `distance` Metern Entfernung. */
  public onExplosion(distance: number): void {
    const strength = Math.max(0, 1 - distance / 28);
    if (strength <= 0) return;

    this.shake = Math.min(1.6, this.shake + strength * 1.1);
  }

  public update(delta: number): void {
    const pitchDamping = Math.exp(-8.5 * delta);
    const yawDamping = Math.exp(-6.5 * delta);

    this.kickPitch *= pitchDamping;
    this.kickYaw *= yawDamping;
    this.shake *= Math.exp(-3.4 * delta);

    if (Math.abs(this.kickPitch) < 1e-5) this.kickPitch = 0;
    if (Math.abs(this.kickYaw) < 1e-5) this.kickYaw = 0;
    if (this.shake < 1e-3) this.shake = 0;
  }

  /** Zusaetzlicher Blickwinkel nach oben (Radiant). */
  public get pitchKick(): number {
    return this.kickPitch;
  }

  /** Seitlicher Versatz durch den Rueckstoss (Radiant). */
  public get yawKick(): number {
    return this.kickYaw;
  }

  public get shakeAmount(): number {
    return this.shake;
  }

  /** Zufaelliger Kamera-Versatz fuer das Wackeln (Weltkoordinaten). */
  public shakeOffset(target: THREE.Vector3): THREE.Vector3 {
    if (this.shake <= 0) return target;

    const amount = this.shake * 0.16;
    target.x += (Math.random() - 0.5) * amount;
    target.y += (Math.random() - 0.5) * amount;
    target.z += (Math.random() - 0.5) * amount;
    return target;
  }

  public reset(): void {
    this.kickPitch = 0;
    this.kickYaw = 0;
    this.shake = 0;
  }
}
