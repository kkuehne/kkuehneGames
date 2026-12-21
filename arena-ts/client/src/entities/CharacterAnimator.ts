import { PLAYER } from '@arena/shared/config/GameConfig';

import type { CharacterRig } from './CharacterRig.ts';

/**
 * CharacterAnimator - prozedurale Bewegung der Figur.
 *
 * Es gibt keine Keyframe-Dateien: Alles entsteht aus der tatsaechlichen
 * Geschwindigkeit, dem Bodenkontakt und der Blickneigung. Dadurch laufen
 * eigene Figur und Mitspieler mit demselben Code, ohne dass Animationen
 * synchronisiert werden muessten.
 *
 * Der Animator setzt nur Rotationen (und das Wippen des Koerpers); die
 * Grundpose der Arme am Griff bleibt unangetastet.
 */

export interface CharacterMotion {
  /** Horizontale Geschwindigkeit in m/s */
  speed: number;
  grounded: boolean;
  /** Vertikale Geschwindigkeit in m/s (positiv = steigt) */
  verticalSpeed: number;
  /** Blickneigung: positiv = nach unten (wie InputController.pitch) */
  pitch: number;
  alive: boolean;
  /** Liegt die Figur? (Taste C) */
  prone?: boolean;
}

/** Dauer des Treffer-Zuckens in Sekunden */
const FLINCH_TIME = 0.32;
/** Laengster Schritt in Metern - bestimmt die Schrittfrequenz */
const STRIDE = 1.55;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export class CharacterAnimator {
  private readonly rig: CharacterRig;

  /** Lauf-Zyklus in Radiant */
  private phase = 0;
  /** 0 = steht, 1 = laeuft mit normalem Tempo (weich uebergeblendet) */
  private runBlend = 0;
  /** 0 = am Boden, 1 = in der Luft */
  private airBlend = 0;
  /** Vorbeugen beim Sprinten (weich uebergeblendet) */
  private lean = 0;
  private flinchTimer = 0;
  private time = 0;
  /** 0 = steht, 1 = liegt (weich uebergeblendet) */
  private proneBlend = 0;

  constructor(rig: CharacterRig) {
    this.rig = rig;
  }

  /** Kurzes Zucken beim Treffer. */
  public flinch(strength = 1): void {
    this.flinchTimer = FLINCH_TIME;
    this.rig.setHitGlow(clamp(strength, 0, 1));
  }

  public update(delta: number, motion: CharacterMotion): void {
    this.time += delta;
    const rig = this.rig;

    if (!motion.alive) {
      // Eliminierte stehen ruhig da - nur das Zucken laeuft aus
      this.flinchTimer = Math.max(0, this.flinchTimer - delta);
      this.rig.setHitGlow(this.flinchTimer / FLINCH_TIME);
      return;
    }

    const gait = clamp(motion.speed / PLAYER.moveSpeed, 0, 1.6);
    const moving = motion.speed > 0.25 && motion.grounded ? 1 : 0;

    this.runBlend += (moving - this.runBlend) * Math.min(1, delta * 9);
    this.airBlend += ((motion.grounded ? 0 : 1) - this.airBlend) * Math.min(1, delta * 8);

    // Schrittfrequenz folgt der Geschwindigkeit: schneller laufen = schnellere Schritte
    if (motion.grounded) {
      this.phase += delta * (1.6 + motion.speed * 1.9);
    } else {
      this.phase += delta * 0.8;
    }
    if (this.phase > Math.PI * 200) this.phase -= Math.PI * 200;

    const swing = Math.sin(this.phase);
    const amp = (0.34 + 0.24 * Math.min(gait, 1.2)) * this.runBlend;
    const ground = 1 - this.airBlend;

    // --- Beine ----------------------------------------------------------
    const leftHipWalk = swing * amp;
    const rightHipWalk = -swing * amp;
    const leftKneeWalk = -Math.max(0, -Math.sin(this.phase - 0.6)) * (0.55 + 0.45 * gait) * this.runBlend;
    const rightKneeWalk =
      -Math.max(0, Math.sin(this.phase - 0.6)) * (0.55 + 0.45 * gait) * this.runBlend;

    // Sprung: vorderes Bein anziehen, hinteres nachziehen, Knie gebeugt
    const airHip = clamp(motion.verticalSpeed * 0.02, -0.35, 0.4);
    rig.leftHip.rotation.x = mix(leftHipWalk, 0.5 + airHip, this.airBlend);
    rig.rightHip.rotation.x = mix(rightHipWalk, 0.16 + airHip * 0.5, this.airBlend);
    rig.leftKnee.rotation.x = mix(leftKneeWalk, -0.95, this.airBlend);
    rig.rightKnee.rotation.x = mix(rightKneeWalk, -0.55, this.airBlend);

    // --- Huefte und Koerper ------------------------------------------------
    // Wippen: zwei kleine Ausschlaege pro Schrittzyklus, beim Stehen fast weg
    const bob = Math.sin(this.phase * 2) * 0.022 * this.runBlend;
    rig.body.position.y = bob - 0.012 * this.runBlend * ground;
    rig.hips.rotation.z = Math.sin(this.phase) * 0.045 * this.runBlend;
    rig.hips.rotation.y = Math.sin(this.phase) * 0.07 * this.runBlend;

    // --- Oberkoerper ------------------------------------------------------
    // Sprint: deutlicher nach vorn, beim Gehen nur leicht
    const sprint = clamp((gait - 1) * 2.2, 0, 1);
    const leanTarget = this.runBlend * (0.055 + 0.16 * sprint) * ground;
    this.lean += (leanTarget - this.lean) * Math.min(1, delta * 6);

    // Blickneigung: positiv = nach unten -> Torso kippt nach vorn (negative X-Rotation)
    const look = clamp(motion.pitch, -0.9, 0.9);

    let twist = 0;
    let roll = 0;
    if (this.flinchTimer > 0) {
      this.flinchTimer = Math.max(0, this.flinchTimer - delta);
      const t = 1 - this.flinchTimer / FLINCH_TIME;
      const kick = Math.sin(t * Math.PI * 3) * (1 - t);
      twist = kick * 0.16;
      roll = kick * 0.1;
    }

    rig.torso.rotation.x = -(this.lean + look * 0.24);
    rig.torso.rotation.y = -Math.sin(this.phase) * 0.06 * this.runBlend + twist * 0.4;
    rig.torso.rotation.z =
      Math.sin(this.time * 1.7) * 0.006 * (1 - this.runBlend) + roll;

    // Kopf gleicht einen Teil der Neigung aus, damit der Blick oben bleibt
    rig.head.rotation.x = -look * 0.4 - this.lean * 0.35;
    rig.head.rotation.y = -rig.torso.rotation.y * 0.45;
    rig.head.rotation.z = -roll * 0.5;

    // --- Arme -------------------------------------------------------------
    // Die Haende halten die Waffe; nur ein kleines Mitschwingen, damit die
    // Waffe nicht wie festgeschraubt wirkt.
    const armSwing = Math.sin(this.phase) * 0.035 * this.runBlend;
    rig.leftArmSway.rotation.x = mix(-armSwing, -0.14, this.airBlend);
    rig.rightArmSway.rotation.x = mix(armSwing, -0.1, this.airBlend);
    rig.leftArmSway.rotation.z = mix(0, -0.05, this.airBlend);
    rig.rightArmSway.rotation.z = mix(0, 0.05, this.airBlend);

    // --- Liege-Pose -------------------------------------------------------
    // Der ganze Koerper kippt um die Fuesse nach vorn auf den Bauch; die
    // Knie bleiben gestreckt, der Kopf hebt sich leicht, die Waffe dreht
    // gegen, damit der Lauf waagerecht bleibt. Alles weich ueberblendet,
    // damit Hinlegen und Aufstehen nicht springt.
    const proneTarget = motion.prone === true ? 1 : 0;
    this.proneBlend += (proneTarget - this.proneBlend) * Math.min(1, delta * 7);
    const prone = this.proneBlend;
    if (prone > 0.001) {
      // Beim Kriechen bleiben die Beine ruhiger - sonst "schwimmt" die Figur.
      const limbDamp = 1 - 0.75 * prone;
      rig.leftHip.rotation.x *= limbDamp;
      rig.rightHip.rotation.x *= limbDamp;
      rig.leftKnee.rotation.x *= limbDamp;
      rig.rightKnee.rotation.x *= limbDamp;
      rig.body.rotation.x = -1.35 * prone;
      rig.body.position.y += 0.02 * prone;
      rig.head.rotation.x += 1.05 * prone;
      rig.weaponMount.rotation.x = 1.25 * prone;
      // Beine leicht auseinander, damit die Figur nicht wie ein Brett liegt
      rig.leftHip.rotation.z = 0.08 * prone;
      rig.rightHip.rotation.z = -0.08 * prone;
    } else {
      rig.body.rotation.x = 0;
      rig.weaponMount.rotation.x = 0;
      rig.leftHip.rotation.z = 0;
      rig.rightHip.rotation.z = 0;
    }

    this.rig.setHitGlow(this.flinchTimer / FLINCH_TIME);
  }

  /** Alles in die Ruhepose zuruecksetzen (Respawn, Perspektivwechsel). */
  public reset(): void {
    this.phase = 0;
    this.runBlend = 0;
    this.airBlend = 0;
    this.lean = 0;
    this.flinchTimer = 0;
    this.proneBlend = 0;

    const rig = this.rig;
    rig.body.position.y = 0;
    rig.body.rotation.set(0, 0, 0);
    rig.weaponMount.rotation.x = 0;
    rig.hips.rotation.set(0, 0, 0);
    rig.torso.rotation.set(0, 0, 0);
    rig.head.rotation.set(0, 0, 0);
    rig.leftHip.rotation.x = 0;
    rig.rightHip.rotation.x = 0;
    rig.leftKnee.rotation.x = 0;
    rig.rightKnee.rotation.x = 0;
    rig.leftArmSway.rotation.set(0, 0, 0);
    rig.rightArmSway.rotation.set(0, 0, 0);
    rig.setHitGlow(0);
  }
}
