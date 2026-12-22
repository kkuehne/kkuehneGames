import * as THREE from 'three';

import { RIG, armPole, poseArm } from './CharacterRig.ts';
import type { CharacterRig, RigTone } from './CharacterRig.ts';

/** Wo ein Teil sitzt: Position im Gelenk plus optionale Drehung (XYZ). */
export type PartRotation = readonly [number, number, number];

/**
 * CharacterRigParts - baut die Figur aus registrierten Teilen.
 *
 * Frueher entstand hier je Teil ein `THREE.Mesh` mit eigenem Material (39
 * Meshes pro Figur). Jetzt entsteht nur noch die **Geometrie**; sie wird beim
 * `RigBatch` angemeldet und dort mit allen anderen Figuren in einem
 * Draw-Call je Materialklasse gezeichnet. Die Gelenke bleiben unveraendert.
 *
 * Zwei Dinge sind dadurch anders:
 *
 * - **Drehungen gehoeren in die Registrierung** (`rotation`-Parameter), weil
 *   es kein Mesh mehr gibt, an dem man `rotation.z` setzen koennte.
 * - **Farben stehen in der Geometrie** (Vertex-Farben). Was frueher ein
 *   Materialwechsel war (`setAccent`), ist jetzt ein Neuaufbau des Rigs.
 *
 * Der Rucksack liegt in `CharacterBackpackParts` (Regel 2: 400 Zeilen).
 */
export class CharacterRigParts {
  constructor(private readonly rig: CharacterRig) {}

  public box(
    width: number,
    height: number,
    depth: number,
    tone: RigTone,
    x: number,
    y: number,
    z: number,
    parent: THREE.Object3D,
    rotation?: PartRotation
  ): void {
    this.register(new THREE.BoxGeometry(width, height, depth), tone, parent, x, y, z, rotation);
  }

  public cylinder(
    radiusTop: number,
    radiusBottom: number,
    height: number,
    tone: RigTone,
    x: number,
    y: number,
    z: number,
    parent: THREE.Object3D,
    segments = 12,
    rotation?: PartRotation
  ): void {
    this.register(
      new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments),
      tone,
      parent,
      x,
      y,
      z,
      rotation
    );
  }

  /** Kugel in der gewuenschten Materialklasse (Schulterkugel am Arm). */
  public sphere(
    radius: number,
    tone: RigTone,
    x: number,
    y: number,
    z: number,
    parent: THREE.Object3D,
    segments = 10
  ): void {
    this.register(new THREE.SphereGeometry(radius, segments, 8), tone, parent, x, y, z);
  }

  /** Leuchtendes Teil mit eigener Farbe (Rucksack-Lampen, Segel). */
  public light(
    width: number,
    height: number,
    depth: number,
    color: THREE.Color,
    x: number,
    y: number,
    z: number,
    parent: THREE.Object3D
  ): void {
    this.rig.addPart('glow', new THREE.BoxGeometry(width, height, depth), color, parent, x, y, z);
  }

  public buildPelvis(): void {
    const width = this.rig.skin.build.torsoWidth;
    const depth = this.rig.skin.build.torsoDepth;
    const hips = this.rig.hips;

    // Becken und Hueftguertel
    this.box(width * 1.02, 0.2, depth * 1.04, 'secondary', 0, 0, 0, hips);
    this.box(width * 1.06, 0.075, depth * 1.12, 'trim', 0, 0.03, 0, hips);
    // Guertelschnalle leuchtet im Akzent
    this.box(0.07, 0.06, 0.03, 'accent', 0, 0.03, -depth * 0.56, hips);
    // Seitliche Taschen
    this.box(0.09, 0.12, 0.1, 'boots', width * 0.5, -0.04, 0.01, hips);
    this.box(0.09, 0.12, 0.1, 'boots', -width * 0.5, -0.04, 0.01, hips);
  }

  public buildTorso(): void {
    const { torsoWidth, torsoDepth, shoulderScale } = this.rig.skin.build;
    const armor = this.rig.skin.armor;
    const torso = this.rig.torso;

    // Brustkorb: unten schmaler als oben
    this.box(torsoWidth, 0.44, torsoDepth, 'primary', 0, 0.24, 0, torso);
    this.box(torsoWidth * 0.86, 0.16, torsoDepth * 0.92, 'secondary', 0, 0.03, 0, torso);
    // Hueftpanzer ueber dem Guertel
    this.box(torsoWidth * 0.92, 0.1, torsoDepth * 1.02, 'trim', 0, 0.03, 0, torso);

    // Brustplatte mit Akzentleiste
    const plateDepth = 0.05 + armor * 0.05;
    this.box(torsoWidth * 0.78, 0.24, plateDepth, 'metal', 0, 0.3, -torsoDepth / 2 - plateDepth / 2 + 0.01, torso);
    this.box(torsoWidth * 0.56, 0.02, 0.012, 'accent', 0, 0.34, -torsoDepth / 2 - plateDepth - 0.002, torso);

    // Riemen ueber der Brust
    if (armor > 0.3) {
      this.box(0.055, 0.3, 0.02, 'secondary', torsoWidth * 0.2, 0.36, -torsoDepth / 2 - plateDepth, torso);
      this.box(0.055, 0.3, 0.02, 'secondary', -torsoWidth * 0.2, 0.36, -torsoDepth / 2 - plateDepth, torso);
    }

    // Bauchpanzer (nur die schweren Skins)
    if (armor > 0.7) {
      this.box(torsoWidth * 0.6, 0.1, plateDepth * 0.8, 'metal', 0, 0.13, -torsoDepth / 2 - plateDepth * 0.6, torso);
    }

    this.buildShoulders(shoulderScale);

    // Hals
    this.cylinder(0.075, 0.085, 0.08, 'secondary', 0, 0.47, 0, torso);
  }

  public buildShoulders(scale: number): void {
    const { torsoWidth, shoulderScale } = this.rig.skin.build;
    const x = torsoWidth * 0.5 + 0.02;
    const torso = this.rig.torso;

    for (const side of [1, -1]) {
      const px = side * x;

      switch (this.rig.skin.shoulders) {
        case 'pauldron': {
          // Zwei gestapelte Platten plus Niete - breiter Juggernaut
          this.box(0.17 * scale, 0.1 * scale, 0.23 * scale, 'metal', px, RIG.shoulderY + 0.07, 0, torso, [
            0,
            0,
            side * -0.18,
          ]);
          this.box(
            0.16 * scale,
            0.09 * scale,
            0.19 * scale,
            'primary',
            px + side * 0.03 * scale,
            RIG.shoulderY - 0.03,
            0,
            torso,
            [0, 0, side * -0.25]
          );
          this.cylinder(0.018, 0.018, 0.014, 'trim', px, RIG.shoulderY + 0.12, 0, torso, 8, [Math.PI / 2, 0, 0]);
          break;
        }
        case 'fin': {
          // Angeschraegte Finne wie ein Neon-Ninja
          this.box(0.05, 0.16, 0.16, 'trim', px, RIG.shoulderY + 0.03, 0, torso, [0, 0, side * -0.5]);
          this.box(0.018, 0.12, 0.018, 'accent', px + side * 0.035, RIG.shoulderY + 0.04, -0.075, torso);
          break;
        }
        case 'pad': {
          // Kleine runde Auflage des Aufklaerers
          this.cylinder(0.1 * scale, 0.11 * scale, 0.06, 'primary', px, RIG.shoulderY + 0.02, 0, torso, 12, [
            0,
            0,
            Math.PI / 2,
          ]);
          this.box(0.02, 0.05, 0.16, 'accent', px + side * 0.02, RIG.shoulderY + 0.02, 0, torso);
          break;
        }
        case 'plate':
        default: {
          // Taktische Plattenweste
          this.box(0.16 * scale, 0.09 * scale, 0.24 * scale, 'primary', px, RIG.shoulderY + 0.02, 0, torso);
          this.box(0.03, 0.03, 0.16, 'trim', px + side * 0.07 * scale, RIG.shoulderY + 0.03, 0, torso);
          break;
        }
      }
    }
  }

  public buildHead(): void {
    const scale = this.rig.skin.build.headScale;
    const width = 0.23 * scale;
    const height = 0.22 * scale;
    const depth = 0.25 * scale;
    const head = this.rig.head;

    // Kopf bzw. Helm (bewusst kleiner als der Torso, sonst wirkt die Figur wie ein Kasten)
    this.box(width, height, depth, 'primary', 0, 0.1, 0, head);
    this.box(width * 0.92, 0.05, depth * 0.92, 'secondary', 0, -0.04, 0, head);
    // Helmkante
    this.box(width * 1.06, 0.028, depth * 1.04, 'trim', 0, 0.21, 0, head);

    switch (this.rig.skin.visor) {
      case 'slit': {
        // Juggernaut: breiter Schlitz, darueber eine Stirnplatte
        this.box(width * 0.86, 0.05, 0.02, 'visor', 0, 0.12, -depth / 2 - 0.008, head);
        this.box(width * 0.98, 0.07, 0.06, 'metal', 0, 0.2, -depth / 2 - 0.02, head);
        this.box(width * 0.5, 0.05, 0.06, 'metal', 0, 0.02, -depth / 2 - 0.02, head);
        break;
      }
      case 'goggles': {
        // Scout: zwei runde Linsen plus Antenne
        for (const side of [1, -1]) {
          this.cylinder(0.038, 0.038, 0.035, 'visor', side * width * 0.22, 0.12, -depth / 2 - 0.01, head, 14, [
            Math.PI / 2,
            0,
            0,
          ]);
        }
        this.box(width * 0.94, 0.03, 0.02, 'secondary', 0, 0.185, -depth / 2 - 0.004, head);
        this.cylinder(0.006, 0.006, 0.2, 'metal', width * 0.32, 0.24, 0.05, head, 6);
        this.box(0.026, 0.026, 0.026, 'accent', width * 0.32, 0.35, 0.05, head);
        break;
      }
      case 'visor': {
        // Cyber: durchgehendes Visier mit zwei Stirnfinnen
        this.box(width * 0.98, 0.09, 0.04, 'visor', 0, 0.11, -depth / 2 - 0.006, head);
        for (const side of [1, -1]) {
          this.box(0.018, 0.1, 0.14, 'trim', side * width * 0.42, 0.2, 0.02, head, [0, 0, side * 0.18]);
        }
        this.box(width * 0.72, 0.014, 0.012, 'accent', 0, 0.185, -depth / 2 - 0.004, head);
        break;
      }
      case 'band':
      default: {
        // Ranger: schmales Visierband mit Helmrand und Seitenlampe
        this.box(width * 0.9, 0.06, 0.02, 'visor', 0, 0.12, -depth / 2 - 0.008, head);
        this.box(width * 1.02, 0.045, depth * 0.7, 'trim', 0, 0.218, 0.005, head);
        this.box(0.035, 0.035, 0.035, 'accent', width * 0.46, 0.15, -0.02, head);
        break;
      }
    }
  }

  public buildLegs(): void {
    for (const side of [1, -1]) {
      const hip = new THREE.Group();
      hip.position.set(side * RIG.hipSpread, -0.02, 0);
      this.rig.hips.add(hip);

      const knee = new THREE.Group();
      knee.position.y = -RIG.thigh;

      const width = this.rig.skin.build.limbWidth;
      this.box(0.17 * width, RIG.thigh, 0.19 * width, 'primary', 0, -RIG.thigh / 2, 0, hip);
      this.box(0.175 * width, 0.06, 0.2 * width, 'trim', 0, -0.07, 0, hip);

      hip.add(knee);
      this.box(
        0.155 * width,
        this.rig.skin.build.limbWidth > 1.1 ? 0.42 : RIG.shin,
        0.165 * width,
        'secondary',
        0,
        -0.2,
        0,
        knee
      );
      // Schienbeinschutz mit Akzentkante
      this.box(0.1 * width, 0.22, 0.03, 'metal', 0, -0.22, -0.09 * width, knee);
      this.box(0.03, 0.18, 0.012, 'accent', 0, -0.22, -0.105 * width, knee);
      // Stiefel
      this.box(0.19 * width, 0.14, 0.31, 'boots', 0, -0.47, -0.045, knee);

      if (side > 0) {
        this.rig.rightHip = hip;
        this.rig.rightKnee = knee;
      } else {
        this.rig.leftHip = hip;
        this.rig.leftKnee = knee;
      }
    }
  }

  public buildArm(side: number, handTarget: THREE.Vector3): THREE.Group {
    const root = new THREE.Group();
    root.position.set(side * RIG.shoulderX, RIG.shoulderY, 0);
    this.rig.torso.add(root);

    const sway = new THREE.Group();
    root.add(sway);

    const width = this.rig.skin.build.limbWidth;
    // Schulterkugel verbindet den Arm sichtbar mit dem Torso
    this.sphere(0.075 * width, 'trim', 0, 0, 0, sway);

    this.box(0.115 * width, RIG.upperArm, 0.13 * width, 'primary', 0, -RIG.upperArm / 2, 0, sway);

    const elbow = new THREE.Group();
    elbow.position.y = -RIG.upperArm;
    sway.add(elbow);

    this.box(0.105 * width, RIG.foreArm, 0.115 * width, 'secondary', 0, -RIG.foreArm / 2, 0, elbow);
    this.box(0.11 * width, 0.06, 0.12 * width, 'trim', 0, -0.04, 0, elbow);
    // Handschuh
    this.box(0.095, 0.085, 0.105, 'boots', 0, -RIG.foreArm - 0.02, 0, elbow);

    poseArm(root, elbow, handTarget, armPole(side), RIG.upperArm, RIG.foreArm);
    return sway;
  }

  private register(
    geometry: THREE.BufferGeometry,
    tone: RigTone,
    parent: THREE.Object3D,
    x: number,
    y: number,
    z: number,
    rotation?: PartRotation
  ): void {
    const { kind, color } = this.rig.tones[tone];
    this.rig.addPart(kind, geometry, color, parent, x, y, z, rotation);
  }
}
