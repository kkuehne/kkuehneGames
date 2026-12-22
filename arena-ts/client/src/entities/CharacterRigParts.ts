import * as THREE from 'three';

import {
  ACCENT_COLORS,
  SKINS,
  type AccentColorId,
  type BackpackId,
  type SkinConfig,
  type SkinDefinition,
} from '@arena/shared/customization/SkinConfig';
import { backpackDefinition } from '@arena/shared/customization/BackpackConfig';
import { teamColor, type TeamId } from '@arena/shared/teams/TeamConfig';

import { RIG, armPole, poseArm } from './CharacterRig.ts';
import type { CharacterRig } from './CharacterRig.ts';


/**
 * CharacterRigParts - Teil von CharacterRig (ausgelagert, gleiche Logik).
 */
export class CharacterRigParts {
  constructor(private readonly rig: CharacterRig) {}

  public box(
    width: number,
    height: number,
    depth: number,
    material: THREE.Material,
    x: number,
    y: number,
    z: number,
    parent: THREE.Object3D
  ): THREE.Mesh {
    const geometry = new THREE.BoxGeometry(width, height, depth);
    this.rig.geometries.push(geometry);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    // Kein Schattenwurf: die Schattenkarte ist statisch (siehe RenderPipeline).
    // Ein stehendes Standbild wuerde fuer jede Figur einen eingefrorenen
    // Schatten am Startpunkt hinterlassen.
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  public cylinder(
    radiusTop: number,
    radiusBottom: number,
    height: number,
    material: THREE.Material,
    x: number,
    y: number,
    z: number,
    parent: THREE.Object3D,
    segments = 12
  ): THREE.Mesh {
    const geometry = new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments);
    this.rig.geometries.push(geometry);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  public buildPelvis(): void {
    const width = this.rig.skin.build.torsoWidth;
    const depth = this.rig.skin.build.torsoDepth;

    // Becken und Hueftguertel
    this.box(width * 1.02, 0.2, depth * 1.04, this.rig.secondary, 0, 0, 0, this.rig.hips);
    this.box(width * 1.06, 0.075, depth * 1.12, this.rig.trim, 0, 0.03, 0, this.rig.hips);
    // Guertelschnalle leuchtet im Akzent
    this.box(0.07, 0.06, 0.03, this.rig.accent, 0, 0.03, -depth * 0.56, this.rig.hips);
    // Seitliche Taschen
    this.box(0.09, 0.12, 0.1, this.rig.boots, width * 0.5, -0.04, 0.01, this.rig.hips);
    this.box(0.09, 0.12, 0.1, this.rig.boots, -width * 0.5, -0.04, 0.01, this.rig.hips);
  }

  public buildTorso(): void {
    const { torsoWidth, torsoDepth, shoulderScale } = this.rig.skin.build;
    const armor = this.rig.skin.armor;

    // Brustkorb: unten schmaler als oben
    this.box(torsoWidth, 0.44, torsoDepth, this.rig.primary, 0, 0.24, 0, this.rig.torso);
    this.box(torsoWidth * 0.86, 0.16, torsoDepth * 0.92, this.rig.secondary, 0, 0.03, 0, this.rig.torso);
    // Hueftpanzer ueber dem Guertel
    this.box(torsoWidth * 0.92, 0.1, torsoDepth * 1.02, this.rig.trim, 0, 0.03, 0, this.rig.torso);

    // Brustplatte mit Akzentleiste
    const plateDepth = 0.05 + armor * 0.05;
    this.box(torsoWidth * 0.78, 0.24, plateDepth, this.rig.metal, 0, 0.3, -torsoDepth / 2 - plateDepth / 2 + 0.01, this.rig.torso);
    this.box(torsoWidth * 0.56, 0.02, 0.012, this.rig.accent, 0, 0.34, -torsoDepth / 2 - plateDepth - 0.002, this.rig.torso);

    // Riemen ueber der Brust
    if (armor > 0.3) {
      this.box(0.055, 0.3, 0.02, this.rig.secondary, torsoWidth * 0.2, 0.36, -torsoDepth / 2 - plateDepth, this.rig.torso);
      this.box(0.055, 0.3, 0.02, this.rig.secondary, -torsoWidth * 0.2, 0.36, -torsoDepth / 2 - plateDepth, this.rig.torso);
    }

    // Bauchpanzer (nur die schweren Skins)
    if (armor > 0.7) {
      this.box(torsoWidth * 0.6, 0.1, plateDepth * 0.8, this.rig.metal, 0, 0.13, -torsoDepth / 2 - plateDepth * 0.6, this.rig.torso);
    }

    this.buildShoulders(shoulderScale);

    // Hals
    this.cylinder(0.075, 0.085, 0.08, this.rig.secondary, 0, 0.47, 0, this.rig.torso);
  }

  public buildShoulders(scale: number): void {
    const { torsoWidth, shoulderScale } = this.rig.skin.build;
    const x = torsoWidth * 0.5 + 0.02;

    for (const side of [1, -1]) {
      const px = side * x;

      switch (this.rig.skin.shoulders) {
        case 'pauldron': {
          // Zwei gestapelte Platten plus Niete - breiter Juggernaut
          const top = this.box(0.17 * scale, 0.1 * scale, 0.23 * scale, this.rig.metal, px, RIG.shoulderY + 0.07, 0, this.rig.torso);
          top.rotation.z = side * -0.18;
          const low = this.box(0.16 * scale, 0.09 * scale, 0.19 * scale, this.rig.primary, px + side * 0.03 * scale, RIG.shoulderY - 0.03, 0, this.rig.torso);
          low.rotation.z = side * -0.25;
          this.cylinder(0.018, 0.018, 0.014, this.rig.trim, px, RIG.shoulderY + 0.12, 0, this.rig.torso, 8).rotation.x =
            Math.PI / 2;
          break;
        }
        case 'fin': {
          // Angeschraegte Finne wie ein Neon-Ninja
          const fin = this.box(0.05, 0.16, 0.16, this.rig.trim, px, RIG.shoulderY + 0.03, 0, this.rig.torso);
          fin.rotation.z = side * -0.5;
          this.box(0.018, 0.12, 0.018, this.rig.accent, px + side * 0.035, RIG.shoulderY + 0.04, -0.075, this.rig.torso);
          break;
        }
        case 'pad': {
          // Kleine runde Auflage des Aufklaerers
          const pad = this.cylinder(0.1 * scale, 0.11 * scale, 0.06, this.rig.primary, px, RIG.shoulderY + 0.02, 0, this.rig.torso);
          pad.rotation.z = Math.PI / 2;
          this.box(0.02, 0.05, 0.16, this.rig.accent, px + side * 0.02, RIG.shoulderY + 0.02, 0, this.rig.torso);
          break;
        }
        case 'plate':
        default: {
          // Taktische Plattenweste
          this.box(0.16 * scale, 0.09 * scale, 0.24 * scale, this.rig.primary, px, RIG.shoulderY + 0.02, 0, this.rig.torso);
          this.box(0.03, 0.03, 0.16, this.rig.trim, px + side * 0.07 * scale, RIG.shoulderY + 0.03, 0, this.rig.torso);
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

    // Kopf bzw. Helm (bewusst kleiner als der Torso, sonst wirkt die Figur wie ein Kasten)
    this.box(width, height, depth, this.rig.primary, 0, 0.1, 0, this.rig.head);
    this.box(width * 0.92, 0.05, depth * 0.92, this.rig.secondary, 0, -0.04, 0, this.rig.head);
    // Helmkante
    this.box(width * 1.06, 0.028, depth * 1.04, this.rig.trim, 0, 0.21, 0, this.rig.head);

    switch (this.rig.skin.visor) {
      case 'slit': {
        // Juggernaut: breiter Schlitz, darueber eine Stirnplatte
        this.box(width * 0.86, 0.05, 0.02, this.rig.visor, 0, 0.12, -depth / 2 - 0.008, this.rig.head);
        this.box(width * 0.98, 0.07, 0.06, this.rig.metal, 0, 0.2, -depth / 2 - 0.02, this.rig.head);
        this.box(width * 0.5, 0.05, 0.06, this.rig.metal, 0, 0.02, -depth / 2 - 0.02, this.rig.head);
        break;
      }
      case 'goggles': {
        // Scout: zwei runde Linsen plus Antenne
        for (const side of [1, -1]) {
          const lens = this.cylinder(0.038, 0.038, 0.035, this.rig.visor, side * width * 0.22, 0.12, -depth / 2 - 0.01, this.rig.head, 14);
          lens.rotation.x = Math.PI / 2;
        }
        this.box(width * 0.94, 0.03, 0.02, this.rig.secondary, 0, 0.185, -depth / 2 - 0.004, this.rig.head);
        this.cylinder(0.006, 0.006, 0.2, this.rig.metal, width * 0.32, 0.24, 0.05, this.rig.head, 6);
        this.box(0.026, 0.026, 0.026, this.rig.accent, width * 0.32, 0.35, 0.05, this.rig.head);
        break;
      }
      case 'visor': {
        // Cyber: durchgehendes Visier mit zwei Stirnfinnen
        this.box(width * 0.98, 0.09, 0.04, this.rig.visor, 0, 0.11, -depth / 2 - 0.006, this.rig.head);
        for (const side of [1, -1]) {
          const fin = this.box(0.018, 0.1, 0.14, this.rig.trim, side * width * 0.42, 0.2, 0.02, this.rig.head);
          fin.rotation.z = side * 0.18;
        }
        this.box(width * 0.72, 0.014, 0.012, this.rig.accent, 0, 0.185, -depth / 2 - 0.004, this.rig.head);
        break;
      }
      case 'band':
      default: {
        // Ranger: schmales Visierband mit Helmrand und Seitenlampe
        this.box(width * 0.9, 0.06, 0.02, this.rig.visor, 0, 0.12, -depth / 2 - 0.008, this.rig.head);
        this.box(width * 1.02, 0.045, depth * 0.7, this.rig.trim, 0, 0.218, 0.005, this.rig.head);
        this.box(0.035, 0.035, 0.035, this.rig.accent, width * 0.46, 0.15, -0.02, this.rig.head);
        break;
      }
    }
  }

  public buildBackpack(backpackId: BackpackId): void {
    const depth = this.rig.skin.build.torsoDepth;
    const z = depth * 0.5 + 0.08;
    const definition = backpackDefinition(backpackId);
    // Eigene Leuchtfarbe je Rucksack - auf einen Blick unterscheidbar
    const glow = this.rig.material(definition.color, 0.35, 0.45, definition.color, 1.5);

    // Traegeriemen gehoeren zu jedem Rucksack
    const straps = (): void => {
      this.box(0.04, 0.28, 0.02, this.rig.secondary, 0.12, 0.3, -depth * 0.5 - 0.02, this.rig.torso);
      this.box(0.04, 0.28, 0.02, this.rig.secondary, -0.12, 0.3, -depth * 0.5 - 0.02, this.rig.torso);
    };

    switch (backpackId) {
      case 'builder_pack': {
        // Werkzeugkasten: Deckel, zwei gerollte Bauplaene, Wasserwaage
        this.box(0.32, 0.24, 0.16, this.rig.primary, 0, 0.26, z, this.rig.torso);
        this.box(0.34, 0.045, 0.18, this.rig.trim, 0, 0.39, z, this.rig.torso);
        for (const side of [1, -1]) {
          this.cylinder(0.045, 0.045, 0.3, this.rig.secondary, side * 0.13, 0.3, z + 0.09, this.rig.torso, 10);
          this.box(0.05, 0.02, 0.02, glow, side * 0.13, 0.45, z + 0.09, this.rig.torso);
        }
        // Wasserwaage mit leuchtender Libelle
        this.box(0.18, 0.03, 0.03, this.rig.metal, 0, 0.2, z + 0.1, this.rig.torso);
        this.box(0.05, 0.022, 0.012, glow, 0, 0.2, z + 0.117, this.rig.torso);
        straps();
        break;
      }

      case 'medic_pack': {
        // Helle Sanitasche mit rotem Kreuz (Kreuz in der Rucksackfarbe)
        this.box(0.3, 0.26, 0.15, this.rig.trim, 0, 0.27, z, this.rig.torso);
        this.box(0.31, 0.04, 0.16, this.rig.metal, 0, 0.405, z, this.rig.torso);
        this.box(0.16, 0.05, 0.02, glow, 0, 0.28, z + 0.08, this.rig.torso);
        this.box(0.05, 0.16, 0.02, glow, 0, 0.28, z + 0.08, this.rig.torso);
        for (const side of [1, -1]) {
          this.cylinder(0.035, 0.035, 0.12, this.rig.boots, side * 0.11, 0.16, z + 0.06, this.rig.torso, 8);
        }
        straps();
        break;
      }

      case 'glider_pack': {
        // Schmaler Rahmen mit gefalteten Tragflaechen und Gestell
        this.box(0.26, 0.24, 0.12, this.rig.secondary, 0, 0.26, z, this.rig.torso);
        this.box(0.28, 0.04, 0.14, this.rig.metal, 0, 0.39, z, this.rig.torso);
        this.box(0.16, 0.02, 0.02, glow, 0, 0.22, z + 0.07, this.rig.torso);
        for (const side of [1, -1]) {
          // Zwei Gestellstreben bis ueber die Schultern
          const rod = this.cylinder(0.014, 0.014, 0.42, this.rig.metal, side * 0.1, 0.55, z, this.rig.torso, 6);
          rod.rotation.z = side * -0.12;
        }
        this.buildGliderSail(glow);
        straps();
        break;
      }

      case 'ammo_pack':
      default: {
        // Munitionskiste mit Deckel, Gurten und Magazinen
        this.box(0.32, 0.26, 0.16, this.rig.primary, 0, 0.27, z, this.rig.torso);
        this.box(0.34, 0.04, 0.18, this.rig.trim, 0, 0.41, z, this.rig.torso);
        this.box(0.05, 0.26, 0.02, this.rig.boots, 0.09, 0.27, z + 0.085, this.rig.torso);
        this.box(0.05, 0.26, 0.02, this.rig.boots, -0.09, 0.27, z + 0.085, this.rig.torso);
        this.box(0.2, 0.1, 0.05, this.rig.secondary, 0, 0.2, z + 0.1, this.rig.torso);
        this.box(0.06, 0.03, 0.03, glow, 0, 0.41, z - 0.02, this.rig.torso);
        // Zwei Magazine als Griffbereitschaft
        this.box(0.05, 0.12, 0.04, this.rig.metal, 0.13, 0.2, z + 0.11, this.rig.torso);
        this.box(0.05, 0.12, 0.04, this.rig.metal, -0.13, 0.2, z + 0.11, this.rig.torso);
        straps();
        break;
      }
    }
  }

  /**
   * 3D-Segel des Paragleiters.
   *
   * Im Rucksack liegt es gefaltet (zwei schmale Fluegel uebereinander); im
   * Flug klappt `setGliderOpen(true)` es auf. Das Segel haengt am Torso und
   * bewegt sich damit mit dem Oberkoerper - es ist reine Optik, die Physik
   * bleibt die Rapier-Kapsel.
   */
  public buildGliderSail(material: THREE.Material): void {
    const sail = new THREE.Group();
    sail.position.set(0, 0.56, this.rig.skin.build.torsoDepth * 0.5 + 0.12);
    this.rig.torso.add(sail);

    const left = new THREE.Group();
    const right = new THREE.Group();
    sail.add(left, right);

    const span = 1.25;
    const chord = 0.95;

    // Zwei Segelfluegel, an der Mitte aufgehaengt
    this.box(span, 0.02, chord, material, -span / 2 - 0.02, 0, 0, left);
    this.box(span, 0.02, chord, material, span / 2 + 0.02, 0, 0, right);
    // Streben zum Gestell
    this.box(0.02, 0.02, chord, this.rig.metal, -0.06, -0.02, 0, left);
    this.box(0.02, 0.02, chord, this.rig.metal, 0.06, -0.02, 0, right);

    left.rotation.z = -1.4;
    right.rotation.z = 1.4;
    sail.scale.setScalar(0.22);
    sail.visible = false;

    this.rig.gliderSail = sail;
    this.rig.gliderWingLeft = left;
    this.rig.gliderWingRight = right;
  }

  public buildLegs(): void {
    for (const side of [1, -1]) {
      const hip = new THREE.Group();
      hip.position.set(side * RIG.hipSpread, -0.02, 0);
      this.rig.hips.add(hip);

      const knee = new THREE.Group();
      knee.position.y = -RIG.thigh;

      const width = this.rig.skin.build.limbWidth;
      this.box(0.17 * width, RIG.thigh, 0.19 * width, this.rig.primary, 0, -RIG.thigh / 2, 0, hip);
      this.box(0.175 * width, 0.06, 0.2 * width, this.rig.trim, 0, -0.07, 0, hip);

      hip.add(knee);
      this.box(0.155 * width, this.rig.skin.build.limbWidth > 1.1 ? 0.42 : RIG.shin, 0.165 * width, this.rig.secondary, 0, -0.2, 0, knee);
      // Schienbeinschutz mit Akzentkante
      this.box(0.1 * width, 0.22, 0.03, this.rig.metal, 0, -0.22, -0.09 * width, knee);
      this.box(0.03, 0.18, 0.012, this.rig.accent, 0, -0.22, -0.105 * width, knee);
      // Stiefel
      this.box(0.19 * width, 0.14, 0.31, this.rig.boots, 0, -0.47, -0.045, knee);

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
    const ballGeo = new THREE.SphereGeometry(0.075 * width, 10, 8);
    this.rig.geometries.push(ballGeo);
    const ball = new THREE.Mesh(ballGeo, this.rig.trim);
    ball.castShadow = false;
    sway.add(ball);

    this.box(0.115 * width, RIG.upperArm, 0.13 * width, this.rig.primary, 0, -RIG.upperArm / 2, 0, sway);

    const elbow = new THREE.Group();
    elbow.position.y = -RIG.upperArm;
    sway.add(elbow);

    this.box(0.105 * width, RIG.foreArm, 0.115 * width, this.rig.secondary, 0, -RIG.foreArm / 2, 0, elbow);
    this.box(0.11 * width, 0.06, 0.12 * width, this.rig.trim, 0, -0.04, 0, elbow);
    // Handschuh
    this.box(0.095, 0.085, 0.105, this.rig.boots, 0, -RIG.foreArm - 0.02, 0, elbow);

    poseArm(root, elbow, handTarget, armPole(side), RIG.upperArm, RIG.foreArm);
    return sway;
  }
}
