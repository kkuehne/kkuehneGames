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

/**
 * CharacterRig - die Spielfigur aus Einzelteilen.
 *
 * Statt einer Kapsel besteht die Figur aus gegliederten Bauteilen mit eigenen
 * Pivot-Punkten: Huefte, Torso, Kopf, Ober-/Unterschenkel mit Knie, Schultern
 * mit Ellbogen sowie einem Rucksack. Nur die Teile, die sich bewegen, sind
 * eigene Gruppen - der `CharacterAnimator` dreht sie, der Rig kennt keine
 * Animation.
 *
 * Die Rapier-Kapsel (Radius 0.42, Hoehe 1.8) bleibt unveraendert; der Rig ist
 * reine Darstellung. Gelenkpositionen sind fuer alle Skins gleich, nur die
 * Masse der Meshes unterscheiden sich - deshalb sitzen die Arme bei jedem Skin
 * gleich an der Waffe.
 */

/** Gelenkmasse (Meter) - identisch fuer alle Skins. */
const RIG = {
  hipY: 0.98,
  torsoY: 1.02,
  shoulderY: 0.38,
  shoulderX: 0.2,
  headY: 0.52,
  upperArm: 0.33,
  foreArm: 0.31,
  thigh: 0.42,
  shin: 0.4,
  hipSpread: 0.13,
} as const;

/** Wo die Waffe im Torso-Raum haengt (relativ zum Torsogelenk). */
export const WEAPON_MOUNT = { x: 0.12, y: 0.06, z: -0.38, yaw: -0.04 } as const;

/** Handpositionen (Torso-Raum): rechte Hand am Griff, linke am Vorderschaft. */
const HAND_RIGHT = new THREE.Vector3(0.1, 0.02, -0.3);
const HAND_LEFT = new THREE.Vector3(0.05, 0.1, -0.5);

/** Ellbogen zeigen nach aussen, unten und leicht nach hinten. */
function armPole(side: number): THREE.Vector3 {
  return new THREE.Vector3(side * 0.9, -0.55, 0.4);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Zwei-Knochen-IK: richtet Ober- und Unterarm so aus, dass die Hand am Ziel
 * sitzt. Der Ellbogen knickt zur `pole`-Richtung hin ab.
 */
function poseArm(
  shoulder: THREE.Group,
  elbow: THREE.Group,
  target: THREE.Vector3,
  pole: THREE.Vector3,
  upper: number,
  fore: number
): void {
  const delta = target.clone().sub(shoulder.position);
  const reach = clamp(delta.length(), Math.abs(upper - fore) + 0.02, (upper + fore) * 0.995);
  const dir = delta.lengthSq() > 1e-8 ? delta.normalize() : new THREE.Vector3(0, 0, -1);

  // Dreieck Schulter-Ellbogen-Hand: Winkel an der Schulter
  const cosA = clamp((upper * upper + reach * reach - fore * fore) / (2 * upper * reach), -1, 1);
  const angle = Math.acos(cosA);

  const normal = new THREE.Vector3().crossVectors(dir, pole);
  if (normal.lengthSq() < 1e-6) normal.set(1, 0, 0);
  normal.normalize();

  // Komponente der Pole-Richtung senkrecht zur Zielrichtung: dorthin knickt der Ellbogen
  const bend = new THREE.Vector3().crossVectors(normal, dir).normalize();
  const elbowOffset = dir
    .clone()
    .multiplyScalar(upper * Math.cos(angle))
    .addScaledVector(bend, upper * Math.sin(angle));

  const upperDir = elbowOffset.clone().normalize();
  const end = dir.clone().multiplyScalar(reach);
  const foreDir = end.clone().sub(elbowOffset).normalize();

  // Lokale -Y-Achse zeigt zum Ellbogen, lokale +X-Achse ist die Knicknormale
  const yAxis = upperDir.clone().negate();
  const zAxis = new THREE.Vector3().crossVectors(normal, yAxis).normalize();
  const xAxis = new THREE.Vector3().crossVectors(yAxis, zAxis).normalize();

  shoulder.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis));

  // Beugung im Ellbogen: lokale -Y nach cos(θ)·oben − sin(θ)·zAxis drehen
  const cosTheta = clamp(upperDir.dot(foreDir), -1, 1);
  const sinTheta = -zAxis.dot(foreDir);
  elbow.rotation.set(Math.atan2(sinTheta, cosTheta), 0, 0);
}

export class CharacterRig {
  /** Wurzel am Boden (Fussposition der Kapsel). */
  public readonly group: THREE.Group;
  /** Innerer Koerper - traegt das Wippen beim Laufen. */
  public readonly body: THREE.Group;
  public readonly hips: THREE.Group;
  public readonly torso: THREE.Group;
  public readonly head: THREE.Group;
  /** Anhaengepunkt der Waffe (an der Brust, bewegt sich mit dem Torso). */
  public readonly weaponMount: THREE.Group;

  public leftHip!: THREE.Group;
  public rightHip!: THREE.Group;
  public leftKnee!: THREE.Group;
  public rightKnee!: THREE.Group;
  /** Zwischengelenk fuer das Mitschwingen der Arme (Basispose bleibt unberuehrt). */
  public readonly leftArmSway: THREE.Group;
  public readonly rightArmSway: THREE.Group;

  public readonly config: SkinConfig;
  private readonly skin: SkinDefinition;

  private readonly primary: THREE.MeshStandardMaterial;
  private readonly secondary: THREE.MeshStandardMaterial;
  private readonly trim: THREE.MeshStandardMaterial;
  private readonly boots: THREE.MeshStandardMaterial;
  private readonly metal: THREE.MeshStandardMaterial;
  private readonly visor: THREE.MeshStandardMaterial;
  private readonly accent: THREE.MeshStandardMaterial;
  private readonly teamRing: THREE.MeshStandardMaterial;

  /** Grundfarbe der Bodenmarkierung (Spielerfarbe) - Teamfarbe geht vor. */
  private baseColor = 0xffffff;
  private team: TeamId = 'none';
  /** Urspruengliche Ruestungsfarbe, damit "kein Team" sauber zurueckfaerbt. */
  private readonly trimHex: number;

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  // --- Gleitschirm (nur glider_pack) ------------------------------------
  private gliderSail: THREE.Group | null = null;
  private gliderWingLeft: THREE.Group | null = null;
  private gliderWingRight: THREE.Group | null = null;
  private gliderOpen = 0;
  private gliderTarget = 0;

  constructor(config: SkinConfig, color: number) {
    this.config = { ...config };
    this.skin = SKINS[config.skinId];
    const accentHex = ACCENT_COLORS[config.accentColor].hex;

    this.primary = this.material(this.skin.palette.primary, 0.55, 0.45);
    this.secondary = this.material(this.skin.palette.secondary, 0.78, 0.2);
    this.trim = this.material(this.skin.palette.trim, 0.42, 0.7);
    this.trimHex = this.skin.palette.trim;
    this.boots = this.material(this.skin.palette.boots, 0.7, 0.35);
    this.metal = this.material(this.skin.palette.metal, 0.32, 0.9);
    this.visor = this.material(0x0a1220, 0.22, 0.55, accentHex, 2.1);
    this.accent = this.material(accentHex, 0.35, 0.6, accentHex, 1.35);
    this.teamRing = this.material(color, 0.6, 0.1, color, 1.1);
    this.teamRing.transparent = true;
    this.teamRing.opacity = 0.5;

    this.group = new THREE.Group();
    this.body = new THREE.Group();
    this.group.add(this.body);

    this.hips = new THREE.Group();
    this.hips.position.y = RIG.hipY;
    this.body.add(this.hips);

    this.torso = new THREE.Group();
    this.torso.position.y = RIG.torsoY - RIG.hipY;
    this.hips.add(this.torso);

    this.head = new THREE.Group();
    this.head.position.y = RIG.headY;
    this.torso.add(this.head);

    this.weaponMount = new THREE.Group();
    this.weaponMount.position.set(WEAPON_MOUNT.x, WEAPON_MOUNT.y, WEAPON_MOUNT.z);
    this.weaponMount.rotation.y = WEAPON_MOUNT.yaw;
    this.torso.add(this.weaponMount);

    this.buildPelvis();
    this.buildTorso();
    this.buildHead();
    this.buildBackpack(config.backpackId);
    this.buildLegs();

    this.rightArmSway = this.buildArm(1, HAND_RIGHT);
    this.leftArmSway = this.buildArm(-1, HAND_LEFT);

    // Bodenmarkierung in der Teamfarbe (Bots bleiben so als rote Figuren lesbar)
    const ringGeometry = new THREE.TorusGeometry(0.46, 0.014, 6, 40);
    this.geometries.push(ringGeometry);
    const ring = new THREE.Mesh(ringGeometry, this.teamRing);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.02;
    this.group.add(ring);
  }

  /** Akzentfarbe wechseln (Visier, Leisten, Duesen) ohne Neuaufbau. */
  public setAccent(accentColor: AccentColorId): void {
    const hex = ACCENT_COLORS[accentColor].hex;
    this.config.accentColor = accentColor;

    this.visor.color.setHex(0x0a1220);
    this.visor.emissive.setHex(hex);
    this.accent.color.setHex(hex);
    this.accent.emissive.setHex(hex);
  }

  /** Teamfarbe (Spielerfarbe aus dem Schema) auf die Bodenmarkierung. */
  public setColor(color: number): void {
    this.baseColor = color;
    this.applyRingColor();
  }

  /**
   * Teamfarbe auf Ruestung und Bodenmarkierung.
   *
   * Im Teammodus leuchten Helmrand, Guertel und Schulterleisten in Blau oder
   * Rot - zusammen mit dem Namensschild ist damit sofort klar, wer Freund und
   * wer Gegner ist. `none` stellt die Skin-Farben wieder her.
   */
  public setTeam(team: TeamId): void {
    if (team === this.team) return;
    this.team = team;

    const active = team !== 'none';
    const hex = active ? teamColor(team) : this.trimHex;
    this.trim.color.setHex(hex);
    this.trim.emissive.setHex(active ? hex : 0x000000);
    this.trim.emissiveIntensity = active ? 0.3 : 0;

    this.applyRingColor();
  }

  private applyRingColor(): void {
    const hex = this.team !== 'none' ? teamColor(this.team) : this.baseColor;
    this.teamRing.color.setHex(hex);
    this.teamRing.emissive.setHex(hex);
  }

  /** Treffer-Zucken: Visier und Akzentleisten gluehen kurz auf. */
  public setHitGlow(amount: number): void {
    const glow = clamp(amount, 0, 1);
    this.visor.emissiveIntensity = 2.1 + glow * 2.6;
    this.accent.emissiveIntensity = 1.35 + glow * 1.4;
  }

  public dispose(): void {
    for (const geometry of this.geometries) geometry.dispose();
    for (const material of this.materials) material.dispose();
    this.geometries.length = 0;
    this.materials.length = 0;
    this.group.removeFromParent();
  }

  // --- Bau ---------------------------------------------------------------

  private material(
    color: number,
    roughness: number,
    metalness: number,
    emissive = 0x000000,
    emissiveIntensity = 0
  ): THREE.MeshStandardMaterial {
    const material = new THREE.MeshStandardMaterial({
      color,
      roughness,
      metalness,
      emissive,
      emissiveIntensity,
    });
    this.materials.push(material);
    return material;
  }

  private box(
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
    this.geometries.push(geometry);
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

  private cylinder(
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
    this.geometries.push(geometry);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  private buildPelvis(): void {
    const width = this.skin.build.torsoWidth;
    const depth = this.skin.build.torsoDepth;

    // Becken und Hueftguertel
    this.box(width * 1.02, 0.2, depth * 1.04, this.secondary, 0, 0, 0, this.hips);
    this.box(width * 1.06, 0.075, depth * 1.12, this.trim, 0, 0.03, 0, this.hips);
    // Guertelschnalle leuchtet im Akzent
    this.box(0.07, 0.06, 0.03, this.accent, 0, 0.03, -depth * 0.56, this.hips);
    // Seitliche Taschen
    this.box(0.09, 0.12, 0.1, this.boots, width * 0.5, -0.04, 0.01, this.hips);
    this.box(0.09, 0.12, 0.1, this.boots, -width * 0.5, -0.04, 0.01, this.hips);
  }

  private buildTorso(): void {
    const { torsoWidth, torsoDepth, shoulderScale } = this.skin.build;
    const armor = this.skin.armor;

    // Brustkorb: unten schmaler als oben
    this.box(torsoWidth, 0.44, torsoDepth, this.primary, 0, 0.24, 0, this.torso);
    this.box(torsoWidth * 0.86, 0.16, torsoDepth * 0.92, this.secondary, 0, 0.03, 0, this.torso);
    // Hueftpanzer ueber dem Guertel
    this.box(torsoWidth * 0.92, 0.1, torsoDepth * 1.02, this.trim, 0, 0.03, 0, this.torso);

    // Brustplatte mit Akzentleiste
    const plateDepth = 0.05 + armor * 0.05;
    this.box(torsoWidth * 0.78, 0.24, plateDepth, this.metal, 0, 0.3, -torsoDepth / 2 - plateDepth / 2 + 0.01, this.torso);
    this.box(torsoWidth * 0.56, 0.02, 0.012, this.accent, 0, 0.34, -torsoDepth / 2 - plateDepth - 0.002, this.torso);

    // Riemen ueber der Brust
    if (armor > 0.3) {
      this.box(0.055, 0.3, 0.02, this.secondary, torsoWidth * 0.2, 0.36, -torsoDepth / 2 - plateDepth, this.torso);
      this.box(0.055, 0.3, 0.02, this.secondary, -torsoWidth * 0.2, 0.36, -torsoDepth / 2 - plateDepth, this.torso);
    }

    // Bauchpanzer (nur die schweren Skins)
    if (armor > 0.7) {
      this.box(torsoWidth * 0.6, 0.1, plateDepth * 0.8, this.metal, 0, 0.13, -torsoDepth / 2 - plateDepth * 0.6, this.torso);
    }

    this.buildShoulders(shoulderScale);

    // Hals
    this.cylinder(0.075, 0.085, 0.08, this.secondary, 0, 0.47, 0, this.torso);
  }

  private buildShoulders(scale: number): void {
    const { torsoWidth, shoulderScale } = this.skin.build;
    const x = torsoWidth * 0.5 + 0.02;

    for (const side of [1, -1]) {
      const px = side * x;

      switch (this.skin.shoulders) {
        case 'pauldron': {
          // Zwei gestapelte Platten plus Niete - breiter Juggernaut
          const top = this.box(0.17 * scale, 0.1 * scale, 0.23 * scale, this.metal, px, RIG.shoulderY + 0.07, 0, this.torso);
          top.rotation.z = side * -0.18;
          const low = this.box(0.16 * scale, 0.09 * scale, 0.19 * scale, this.primary, px + side * 0.03 * scale, RIG.shoulderY - 0.03, 0, this.torso);
          low.rotation.z = side * -0.25;
          this.cylinder(0.018, 0.018, 0.014, this.trim, px, RIG.shoulderY + 0.12, 0, this.torso, 8).rotation.x =
            Math.PI / 2;
          break;
        }
        case 'fin': {
          // Angeschraegte Finne wie ein Neon-Ninja
          const fin = this.box(0.05, 0.16, 0.16, this.trim, px, RIG.shoulderY + 0.03, 0, this.torso);
          fin.rotation.z = side * -0.5;
          this.box(0.018, 0.12, 0.018, this.accent, px + side * 0.035, RIG.shoulderY + 0.04, -0.075, this.torso);
          break;
        }
        case 'pad': {
          // Kleine runde Auflage des Aufklaerers
          const pad = this.cylinder(0.1 * scale, 0.11 * scale, 0.06, this.primary, px, RIG.shoulderY + 0.02, 0, this.torso);
          pad.rotation.z = Math.PI / 2;
          this.box(0.02, 0.05, 0.16, this.accent, px + side * 0.02, RIG.shoulderY + 0.02, 0, this.torso);
          break;
        }
        case 'plate':
        default: {
          // Taktische Plattenweste
          this.box(0.16 * scale, 0.09 * scale, 0.24 * scale, this.primary, px, RIG.shoulderY + 0.02, 0, this.torso);
          this.box(0.03, 0.03, 0.16, this.trim, px + side * 0.07 * scale, RIG.shoulderY + 0.03, 0, this.torso);
          break;
        }
      }
    }
  }

  private buildHead(): void {
    const scale = this.skin.build.headScale;
    const width = 0.23 * scale;
    const height = 0.22 * scale;
    const depth = 0.25 * scale;

    // Kopf bzw. Helm (bewusst kleiner als der Torso, sonst wirkt die Figur wie ein Kasten)
    this.box(width, height, depth, this.primary, 0, 0.1, 0, this.head);
    this.box(width * 0.92, 0.05, depth * 0.92, this.secondary, 0, -0.04, 0, this.head);
    // Helmkante
    this.box(width * 1.06, 0.028, depth * 1.04, this.trim, 0, 0.21, 0, this.head);

    switch (this.skin.visor) {
      case 'slit': {
        // Juggernaut: breiter Schlitz, darueber eine Stirnplatte
        this.box(width * 0.86, 0.05, 0.02, this.visor, 0, 0.12, -depth / 2 - 0.008, this.head);
        this.box(width * 0.98, 0.07, 0.06, this.metal, 0, 0.2, -depth / 2 - 0.02, this.head);
        this.box(width * 0.5, 0.05, 0.06, this.metal, 0, 0.02, -depth / 2 - 0.02, this.head);
        break;
      }
      case 'goggles': {
        // Scout: zwei runde Linsen plus Antenne
        for (const side of [1, -1]) {
          const lens = this.cylinder(0.038, 0.038, 0.035, this.visor, side * width * 0.22, 0.12, -depth / 2 - 0.01, this.head, 14);
          lens.rotation.x = Math.PI / 2;
        }
        this.box(width * 0.94, 0.03, 0.02, this.secondary, 0, 0.185, -depth / 2 - 0.004, this.head);
        this.cylinder(0.006, 0.006, 0.2, this.metal, width * 0.32, 0.24, 0.05, this.head, 6);
        this.box(0.026, 0.026, 0.026, this.accent, width * 0.32, 0.35, 0.05, this.head);
        break;
      }
      case 'visor': {
        // Cyber: durchgehendes Visier mit zwei Stirnfinnen
        this.box(width * 0.98, 0.09, 0.04, this.visor, 0, 0.11, -depth / 2 - 0.006, this.head);
        for (const side of [1, -1]) {
          const fin = this.box(0.018, 0.1, 0.14, this.trim, side * width * 0.42, 0.2, 0.02, this.head);
          fin.rotation.z = side * 0.18;
        }
        this.box(width * 0.72, 0.014, 0.012, this.accent, 0, 0.185, -depth / 2 - 0.004, this.head);
        break;
      }
      case 'band':
      default: {
        // Ranger: schmales Visierband mit Helmrand und Seitenlampe
        this.box(width * 0.9, 0.06, 0.02, this.visor, 0, 0.12, -depth / 2 - 0.008, this.head);
        this.box(width * 1.02, 0.045, depth * 0.7, this.trim, 0, 0.218, 0.005, this.head);
        this.box(0.035, 0.035, 0.035, this.accent, width * 0.46, 0.15, -0.02, this.head);
        break;
      }
    }
  }

  private buildBackpack(backpackId: BackpackId): void {
    const depth = this.skin.build.torsoDepth;
    const z = depth * 0.5 + 0.08;
    const definition = backpackDefinition(backpackId);
    // Eigene Leuchtfarbe je Rucksack - auf einen Blick unterscheidbar
    const glow = this.material(definition.color, 0.35, 0.45, definition.color, 1.5);

    // Traegeriemen gehoeren zu jedem Rucksack
    const straps = (): void => {
      this.box(0.04, 0.28, 0.02, this.secondary, 0.12, 0.3, -depth * 0.5 - 0.02, this.torso);
      this.box(0.04, 0.28, 0.02, this.secondary, -0.12, 0.3, -depth * 0.5 - 0.02, this.torso);
    };

    switch (backpackId) {
      case 'builder_pack': {
        // Werkzeugkasten: Deckel, zwei gerollte Bauplaene, Wasserwaage
        this.box(0.32, 0.24, 0.16, this.primary, 0, 0.26, z, this.torso);
        this.box(0.34, 0.045, 0.18, this.trim, 0, 0.39, z, this.torso);
        for (const side of [1, -1]) {
          this.cylinder(0.045, 0.045, 0.3, this.secondary, side * 0.13, 0.3, z + 0.09, this.torso, 10);
          this.box(0.05, 0.02, 0.02, glow, side * 0.13, 0.45, z + 0.09, this.torso);
        }
        // Wasserwaage mit leuchtender Libelle
        this.box(0.18, 0.03, 0.03, this.metal, 0, 0.2, z + 0.1, this.torso);
        this.box(0.05, 0.022, 0.012, glow, 0, 0.2, z + 0.117, this.torso);
        straps();
        break;
      }

      case 'medic_pack': {
        // Helle Sanitasche mit rotem Kreuz (Kreuz in der Rucksackfarbe)
        this.box(0.3, 0.26, 0.15, this.trim, 0, 0.27, z, this.torso);
        this.box(0.31, 0.04, 0.16, this.metal, 0, 0.405, z, this.torso);
        this.box(0.16, 0.05, 0.02, glow, 0, 0.28, z + 0.08, this.torso);
        this.box(0.05, 0.16, 0.02, glow, 0, 0.28, z + 0.08, this.torso);
        for (const side of [1, -1]) {
          this.cylinder(0.035, 0.035, 0.12, this.boots, side * 0.11, 0.16, z + 0.06, this.torso, 8);
        }
        straps();
        break;
      }

      case 'glider_pack': {
        // Schmaler Rahmen mit gefalteten Tragflaechen und Gestell
        this.box(0.26, 0.24, 0.12, this.secondary, 0, 0.26, z, this.torso);
        this.box(0.28, 0.04, 0.14, this.metal, 0, 0.39, z, this.torso);
        this.box(0.16, 0.02, 0.02, glow, 0, 0.22, z + 0.07, this.torso);
        for (const side of [1, -1]) {
          // Zwei Gestellstreben bis ueber die Schultern
          const rod = this.cylinder(0.014, 0.014, 0.42, this.metal, side * 0.1, 0.55, z, this.torso, 6);
          rod.rotation.z = side * -0.12;
        }
        this.buildGliderSail(glow);
        straps();
        break;
      }

      case 'ammo_pack':
      default: {
        // Munitionskiste mit Deckel, Gurten und Magazinen
        this.box(0.32, 0.26, 0.16, this.primary, 0, 0.27, z, this.torso);
        this.box(0.34, 0.04, 0.18, this.trim, 0, 0.41, z, this.torso);
        this.box(0.05, 0.26, 0.02, this.boots, 0.09, 0.27, z + 0.085, this.torso);
        this.box(0.05, 0.26, 0.02, this.boots, -0.09, 0.27, z + 0.085, this.torso);
        this.box(0.2, 0.1, 0.05, this.secondary, 0, 0.2, z + 0.1, this.torso);
        this.box(0.06, 0.03, 0.03, glow, 0, 0.41, z - 0.02, this.torso);
        // Zwei Magazine als Griffbereitschaft
        this.box(0.05, 0.12, 0.04, this.metal, 0.13, 0.2, z + 0.11, this.torso);
        this.box(0.05, 0.12, 0.04, this.metal, -0.13, 0.2, z + 0.11, this.torso);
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
  private buildGliderSail(material: THREE.Material): void {
    const sail = new THREE.Group();
    sail.position.set(0, 0.56, this.skin.build.torsoDepth * 0.5 + 0.12);
    this.torso.add(sail);

    const left = new THREE.Group();
    const right = new THREE.Group();
    sail.add(left, right);

    const span = 1.25;
    const chord = 0.95;

    // Zwei Segelfluegel, an der Mitte aufgehaengt
    this.box(span, 0.02, chord, material, -span / 2 - 0.02, 0, 0, left);
    this.box(span, 0.02, chord, material, span / 2 + 0.02, 0, 0, right);
    // Streben zum Gestell
    this.box(0.02, 0.02, chord, this.metal, -0.06, -0.02, 0, left);
    this.box(0.02, 0.02, chord, this.metal, 0.06, -0.02, 0, right);

    left.rotation.z = -1.4;
    right.rotation.z = 1.4;
    sail.scale.setScalar(0.22);
    sail.visible = false;

    this.gliderSail = sail;
    this.gliderWingLeft = left;
    this.gliderWingRight = right;
  }

  /** Segel auf- oder zuklappen (Zielzustand, wird weich nachgezogen). */
  public setGliderOpen(open: boolean): void {
    this.gliderTarget = open ? 1 : 0;
  }

  /** Weiches Auf-/Zuklappen - einmal pro Frame aufrufen. */
  public updateGlider(delta: number): void {
    const sail = this.gliderSail;
    const left = this.gliderWingLeft;
    const right = this.gliderWingRight;
    if (!sail || !left || !right) return;

    const step = Math.min(1, delta * 8);
    this.gliderOpen += (this.gliderTarget - this.gliderOpen) * step;
    const amount = Math.max(0, Math.min(1, this.gliderOpen));

    sail.visible = amount > 0.02;
    sail.scale.setScalar(0.22 + amount * 0.78);
    left.rotation.z = -1.4 + amount * 1.28;
    right.rotation.z = 1.4 - amount * 1.28;
  }

  private buildLegs(): void {
    for (const side of [1, -1]) {
      const hip = new THREE.Group();
      hip.position.set(side * RIG.hipSpread, -0.02, 0);
      this.hips.add(hip);

      const knee = new THREE.Group();
      knee.position.y = -RIG.thigh;

      const width = this.skin.build.limbWidth;
      this.box(0.17 * width, RIG.thigh, 0.19 * width, this.primary, 0, -RIG.thigh / 2, 0, hip);
      this.box(0.175 * width, 0.06, 0.2 * width, this.trim, 0, -0.07, 0, hip);

      hip.add(knee);
      this.box(0.155 * width, this.skin.build.limbWidth > 1.1 ? 0.42 : RIG.shin, 0.165 * width, this.secondary, 0, -0.2, 0, knee);
      // Schienbeinschutz mit Akzentkante
      this.box(0.1 * width, 0.22, 0.03, this.metal, 0, -0.22, -0.09 * width, knee);
      this.box(0.03, 0.18, 0.012, this.accent, 0, -0.22, -0.105 * width, knee);
      // Stiefel
      this.box(0.19 * width, 0.14, 0.31, this.boots, 0, -0.47, -0.045, knee);

      if (side > 0) {
        this.rightHip = hip;
        this.rightKnee = knee;
      } else {
        this.leftHip = hip;
        this.leftKnee = knee;
      }
    }
  }

  private buildArm(side: number, handTarget: THREE.Vector3): THREE.Group {
    const root = new THREE.Group();
    root.position.set(side * RIG.shoulderX, RIG.shoulderY, 0);
    this.torso.add(root);

    const sway = new THREE.Group();
    root.add(sway);

    const width = this.skin.build.limbWidth;
    // Schulterkugel verbindet den Arm sichtbar mit dem Torso
    const ballGeo = new THREE.SphereGeometry(0.075 * width, 10, 8);
    this.geometries.push(ballGeo);
    const ball = new THREE.Mesh(ballGeo, this.trim);
    ball.castShadow = false;
    sway.add(ball);

    this.box(0.115 * width, RIG.upperArm, 0.13 * width, this.primary, 0, -RIG.upperArm / 2, 0, sway);

    const elbow = new THREE.Group();
    elbow.position.y = -RIG.upperArm;
    sway.add(elbow);

    this.box(0.105 * width, RIG.foreArm, 0.115 * width, this.secondary, 0, -RIG.foreArm / 2, 0, elbow);
    this.box(0.11 * width, 0.06, 0.12 * width, this.trim, 0, -0.04, 0, elbow);
    // Handschuh
    this.box(0.095, 0.085, 0.105, this.boots, 0, -RIG.foreArm - 0.02, 0, elbow);

    poseArm(root, elbow, handTarget, armPole(side), RIG.upperArm, RIG.foreArm);
    return sway;
  }
}
