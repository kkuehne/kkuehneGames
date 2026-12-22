import * as THREE from 'three';

import type { WeaponId } from '@arena/shared/weapons/WeaponTypes';

import type { WeaponAttachment } from './WeaponAttachment.ts';

/**
 * WeaponJuice - physische Wucht des Waffenmodells in der Hand.
 *
 * Das Modell haengt an der Kamera; diese Klasse legt pro Frame einen Versatz
 * auf die Ruhepose:
 *
 * - Rueckstoss beim Schuss (zurueck in die Schulter, Lauf schlaegt hoch)
 * - Traegheit beim Umsehen (das Modell zieht nach, statt starr zu kleben)
 * - Absacken beim Landen nach einem Sprung
 * - Nachlade-Kippen samt heraus- und wieder hineinfahrendem Magazin
 *
 * Alle Bewegungen laufen ueber kleine Federn (Wert + Geschwindigkeit), damit
 * nichts linear wirkt. `update()` muss jeden Frame laufen.
 */

interface KickProfile {
  /** zurueck in die Schulter (Meter) */
  back: number;
  /** Hochschlagen des Laufs (Radiant) */
  rise: number;
  /** seitliches Verdrehen (Radiant) */
  roll: number;
  /** Impuls auf die Feder */
  impulse: number;
}

const KICKS: Record<WeaponId, KickProfile> = {
  pickaxe: { back: 0.06, rise: 0.16, roll: 0.08, impulse: 8 },
  pistol: { back: 0.05, rise: 0.12, roll: 0.07, impulse: 11 },
  shotgun: { back: 0.15, rise: 0.34, roll: 0.2, impulse: 18 },
  blaster: { back: 0.055, rise: 0.1, roll: 0.06, impulse: 10 },
  lmg: { back: 0.07, rise: 0.14, roll: 0.09, impulse: 12 },
  flamethrower: { back: 0.03, rise: 0.05, roll: 0.03, impulse: 6 },
  sniper: { back: 0.17, rise: 0.38, roll: 0.18, impulse: 19 },
  minigun: { back: 0.035, rise: 0.06, roll: 0.04, impulse: 6 },
  rocket: { back: 0.2, rise: 0.42, roll: 0.24, impulse: 21 },
};

/** Feder fuer den Rueckstoss: steif und gut gedaempft. */
const KICK_STIFFNESS = 170;
const KICK_DAMPING = 21;

/** Traegheit beim Umsehen - weicher, damit sie nachschwingt. */
const SWAY_STIFFNESS = 95;
const SWAY_DAMPING = 13;

/** Absacken beim Landen */
const DIP_STIFFNESS = 130;
const DIP_DAMPING = 19;

export class WeaponJuice {
  private readonly basePosition = new THREE.Vector3();
  private readonly baseRotation = new THREE.Euler();

  private kick = 0;
  private kickVelocity = 0;
  private profile: KickProfile = KICKS.pistol;

  private swayX = 0;
  private swayY = 0;
  private swayVelocityX = 0;
  private swayVelocityY = 0;

  private dip = 0;
  private dipVelocity = 0;

  private reloadPhase = -1;
  private reloadDuration = 1;

  private bobPhase = 0;
  private movement = 0;

  private magazine: THREE.Object3D | null = null;
  private magazineRestY = 0;

  constructor(private readonly attachment: WeaponAttachment) {
    this.basePosition.copy(attachment.group.position);
    this.baseRotation.copy(attachment.group.rotation);
  }

  /** Rueckstoss ausloesen. */
  public onShot(weaponId: WeaponId): void {
    this.profile = KICKS[weaponId] ?? KICKS.pistol;
    this.kickVelocity += this.profile.impulse;
  }

  /**
   * Umsehen: das Modell bleibt kurz zurueck.
   * `yawDelta`/`pitchDelta` in Radiant pro Frame.
   */
  public onLook(yawDelta: number, pitchDelta: number): void {
    // Riesige Spruenge (Respawn, Kamerawechsel) ignorieren, schnelle
    // Mausbewegungen (0,8 rad in einem Frame) muessen aber ankommen.
    if (Math.abs(yawDelta) > 1.2 || Math.abs(pitchDelta) > 1.2) return;

    this.swayVelocityX -= yawDelta * 26;
    this.swayVelocityY -= pitchDelta * 26;
  }

  /** Landung: `impact` ist die Aufwaertsgeschwindigkeit beim Aufprall (m/s). */
  public onLand(impact: number): void {
    const strength = Math.min(1, Math.max(0, impact / 14));
    if (strength <= 0.02) return;
    this.dipVelocity += strength * 2.4;
  }

  /** Nachladen starten (Dauer in Sekunden). */
  public startReload(duration: number): void {
    this.reloadDuration = Math.max(0.25, duration);
    this.reloadPhase = 0;
  }

  public cancelReload(): void {
    this.reloadPhase = -1;
    this.restoreMagazine();
  }

  /** Laufverhaeltnis 0..1 fuer das leichte Wippen beim Gehen. */
  public setMovement(ratio: number): void {
    this.movement = Math.max(0, Math.min(1, ratio));
  }

  public reset(): void {
    this.kick = 0;
    this.kickVelocity = 0;
    this.swayX = 0;
    this.swayY = 0;
    this.swayVelocityX = 0;
    this.swayVelocityY = 0;
    this.dip = 0;
    this.dipVelocity = 0;
    this.reloadPhase = -1;
    this.restoreMagazine();
    this.attachment.group.position.copy(this.basePosition);
    this.attachment.group.rotation.copy(this.baseRotation);
  }

  /** Ruhepose neu uebernehmen (z. B. nach Kamerawechsel). */
  public rebase(): void {
    this.basePosition.copy(this.attachment.group.position);
    this.baseRotation.copy(this.attachment.group.rotation);
  }

  public update(delta: number): void {
    // In kleinen Schritten rechnen, damit die Federn bei 30 fps stabil bleiben
    const steps = Math.max(1, Math.ceil(delta / 0.02));
    const step = delta / steps;

    for (let index = 0; index < steps; index += 1) {
      this.stepSprings(step);
    }

    this.bobPhase += delta * (4 + this.movement * 9);

    this.applyPose();
    this.animateMagazine(delta);
  }

  private stepSprings(dt: number): void {
    // Rueckstoss
    this.kickVelocity += (-KICK_STIFFNESS * this.kick - KICK_DAMPING * this.kickVelocity) * dt;
    this.kick += this.kickVelocity * dt;

    // Traegheit
    this.swayVelocityX += (-SWAY_STIFFNESS * this.swayX - SWAY_DAMPING * this.swayVelocityX) * dt;
    this.swayVelocityY += (-SWAY_STIFFNESS * this.swayY - SWAY_DAMPING * this.swayVelocityY) * dt;
    this.swayX += this.swayVelocityX * dt;
    this.swayY += this.swayVelocityY * dt;
    this.swayX = Math.max(-0.12, Math.min(0.12, this.swayX));
    this.swayY = Math.max(-0.1, Math.min(0.1, this.swayY));

    // Absacken
    this.dipVelocity += (-DIP_STIFFNESS * this.dip - DIP_DAMPING * this.dipVelocity) * dt;
    this.dip += this.dipVelocity * dt;
    this.dip = Math.max(-0.05, Math.min(0.22, this.dip));

    // Nachlade-Zyklus
    if (this.reloadPhase >= 0) {
      this.reloadPhase += dt / this.reloadDuration;
      if (this.reloadPhase >= 1) {
        this.reloadPhase = -1;
        this.restoreMagazine();
      }
    }
  }

  private applyPose(): void {
    const group = this.attachment.group;
    const profile = this.profile;

    const kickBack = this.kick * profile.back;
    const kickRise = this.kick * profile.rise;
    const kickRoll = this.kick * profile.roll;

    const reload = this.reloadPhase >= 0 ? Math.sin(Math.PI * this.reloadPhase) : 0;

    const bobAmount = this.movement * 0.014;
    const bobX = Math.sin(this.bobPhase * 0.5) * bobAmount * 0.6;
    const bobY = Math.abs(Math.sin(this.bobPhase)) * bobAmount;

    group.position.set(
      this.basePosition.x + this.swayX * 0.55 + bobX,
      this.basePosition.y + this.swayY * 0.5 - this.dip * 0.5 - bobY - reload * 0.07,
      this.basePosition.z + kickBack
    );

    group.rotation.set(
      this.baseRotation.x + kickRise + this.swayY * 0.9 - this.dip * 0.55,
      this.baseRotation.y + this.swayX * 1.1 + reload * 0.16,
      this.baseRotation.z + kickRoll + this.swayX * 0.45 + reload * 0.42
    );
  }

  private animateMagazine(delta: number): void {
    void delta;

    const magazine = this.attachment.magazine;
    if (magazine !== this.magazine) {
      this.magazine = magazine;
      this.magazineRestY = magazine ? magazine.position.y : 0;
    }

    if (!magazine) return;

    if (this.reloadPhase < 0) return;

    const travel = this.attachment.magazineTravel;
    if (travel <= 0) return;

    // 0..1: erst heraus (15-45 %), kurz halten, dann wieder hinein (55-85 %)
    const phase = this.reloadPhase;
    let out = 0;
    if (phase < 0.15) out = 0;
    else if (phase < 0.45) out = (phase - 0.15) / 0.3;
    else if (phase < 0.55) out = 1;
    else if (phase < 0.85) out = 1 - (phase - 0.55) / 0.3;
    else out = 0;

    magazine.position.y = this.magazineRestY - out * travel;
  }

  private restoreMagazine(): void {
    if (!this.magazine) return;
    this.magazine.position.y = this.magazineRestY;
  }
}
