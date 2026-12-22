import { CharacterRigParts } from './CharacterRigParts.ts';
import { CharacterBackpackParts } from './CharacterBackpackParts.ts';
import * as THREE from 'three';

import {
  ACCENT_COLORS,
  SKINS,
  type SkinConfig,
  type SkinDefinition,
} from '@arena/shared/customization/SkinConfig';
import { teamColor, type TeamId } from '@arena/shared/teams/TeamConfig';

import { tintGeometry } from './rig-batch-geometry.ts';
import type { RigMaterialClass } from './RigMaterials.ts';
import type { RigBatch, RigHandle, RigPartSpec } from './RigBatch.ts';
import type { PartRotation } from './CharacterRigParts.ts';

/**
 * CharacterRig - die Spielfigur aus Einzelteilen.
 *
 * Statt einer Kapsel besteht die Figur aus gegliederten Bauteilen mit eigenen
 * Pivot-Punkten: Huefte, Torso, Kopf, Ober-/Unterschenkel mit Knie, Schultern
 * mit Ellbogen sowie einem Rucksack. Nur die Teile, die sich bewegen, sind
 * eigene Gruppen - der `CharacterAnimator` dreht sie, der Rig kennt keine
 * Animation.
 *
 * Gezeichnet wird nicht mehr je Teil: die Gelenke bleiben `THREE.Group`, die
 * Geometrien wandern in den `RigBatch` der Szene (vier Draw-Calls fuer alle
 * Figuren). Der Rig haelt dafuer nur noch seinen `RigHandle`; die Teile sind
 * je Materialklasse registriert.
 *
 * Die Rapier-Kapsel (Radius 0.42, Hoehe 1.8) bleibt unveraendert; der Rig ist
 * reine Darstellung. Gelenkpositionen sind fuer alle Skins gleich, nur die
 * Masse der Meshes unterscheiden sich - deshalb sitzen die Arme bei jedem Skin
 * gleich an der Waffe.
 */

/** Gelenkmasse (Meter) - identisch fuer alle Skins. */
export const RIG = {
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

/** Farbsinn der Figur: welche Klasse und welche Farbe ein Teil bekommt. */
export type RigTone = 'primary' | 'secondary' | 'trim' | 'boots' | 'metal' | 'visor' | 'accent';

interface ToneEntry {
  kind: RigMaterialClass;
  color: THREE.Color;
}

/** Ellbogen zeigen nach aussen, unten und leicht nach hinten. */
export function armPole(side: number): THREE.Vector3 {
  return new THREE.Vector3(side * 0.9, -0.55, 0.4);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Zwei-Knochen-IK: richtet Ober- und Unterarm so aus, dass die Hand am Ziel
 * sitzt. Der Ellbogen knickt zur `pole`-Richtung hin ab.
 */
export function poseArm(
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

  // Beugung im Ellbogen: lokale -Y nach cos(theta) oben, sin(theta) * zAxis drehen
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
  public readonly skin: SkinDefinition;
  /** Klasse und Farbe je Farbsinn (Teile fragen hier nach). */
  public readonly tones: Record<RigTone, ToneEntry>;

  /** Grundfarbe der Bodenmarkierung (Spielerfarbe) - Teamfarbe geht vor. */
  public baseColor = 0xffffff;
  public team: TeamId = 'none';
  /** Urspruengliche Ruestungsfarbe, damit "kein Team" sauber zurueckfaerbt. */
  public readonly trimHex: number;

  /** Griff beim Batch der Szene (Sichtbarkeit, Farbe, Gluehen). */
  public readonly handle: RigHandle;
  /** Quellgeometrien der Teile (der Batch haelt eigene Kopien). */
  public readonly geometries: THREE.BufferGeometry[] = [];

  // --- Gleitschirm (nur glider_pack) ------------------------------------
  public gliderSail: THREE.Group | null = null;
  public gliderWingLeft: THREE.Group | null = null;
  public gliderWingRight: THREE.Group | null = null;
  public gliderOpen = 0;
  public gliderTarget = 0;

  private readonly batch: RigBatch;
  private readonly parts: Record<RigMaterialClass, RigPartSpec[]> = {
    cloth: [],
    trim: [],
    metal: [],
    glow: [],
  };
  private readonly partsBuilder = new CharacterRigParts(this);
  private readonly backpackBuilder = new CharacterBackpackParts(this, this.partsBuilder);
  private readonly teamRing: THREE.MeshStandardMaterial;
  private readonly euler = new THREE.Euler();

  public constructor(config: SkinConfig, color: number, batch: RigBatch) {
    this.batch = batch;
    this.config = { ...config };
    this.skin = SKINS[config.skinId];
    const accent = new THREE.Color(ACCENT_COLORS[config.accentColor].hex);

    this.tones = {
      primary: { kind: 'cloth', color: new THREE.Color(this.skin.palette.primary) },
      secondary: { kind: 'cloth', color: new THREE.Color(this.skin.palette.secondary) },
      // Trim: Geometrie weiss, die Farbe kommt je Instanz (Skin oder Team).
      trim: { kind: 'trim', color: new THREE.Color(0xffffff) },
      boots: { kind: 'cloth', color: new THREE.Color(this.skin.palette.boots) },
      metal: { kind: 'metal', color: new THREE.Color(this.skin.palette.metal) },
      // Glow-Farben duerfen ueber 1.0 liegen - Bloom greift wie bisher.
      visor: { kind: 'glow', color: accent.clone().multiplyScalar(2.1) },
      accent: { kind: 'glow', color: accent.clone().multiplyScalar(1.35) },
    };
    this.trimHex = this.skin.palette.trim;

    this.teamRing = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.6,
      metalness: 0.1,
      emissive: color,
      emissiveIntensity: 1.1,
      transparent: true,
      opacity: 0.5,
    });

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

    this.partsBuilder.buildPelvis();
    this.partsBuilder.buildTorso();
    this.partsBuilder.buildHead();
    this.backpackBuilder.build(config.backpackId);
    this.partsBuilder.buildLegs();

    this.rightArmSway = this.partsBuilder.buildArm(1, HAND_RIGHT);
    this.leftArmSway = this.partsBuilder.buildArm(-1, HAND_LEFT);

    // Bodenmarkierung in der Teamfarbe (Bots bleiben so als rote Figuren lesbar)
    const ringGeometry = new THREE.TorusGeometry(0.46, 0.014, 6, 40);
    this.geometries.push(ringGeometry);
    const ring = new THREE.Mesh(ringGeometry, this.teamRing);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.02;
    this.group.add(ring);

    this.handle = batch.addRig(this.group, this.parts);
    batch.setColor(this.handle, 'trim', this.trimHex);
  }

  /**
   * Ein Teil anmelden: Geometrie, Farbe (als Vertex-Farbe) und Lage im Gelenk.
   *
   * `rotation` gehoert hierher, weil es kein Mesh mehr gibt, an dem man
   * `rotation.z` setzen koennte.
   */
  public addPart(
    kind: RigMaterialClass,
    geometry: THREE.BufferGeometry,
    color: THREE.Color,
    node: THREE.Object3D,
    x: number,
    y: number,
    z: number,
    rotation?: PartRotation
  ): void {
    tintGeometry(geometry, color);

    const local = new THREE.Matrix4();
    if (rotation) {
      this.euler.set(rotation[0], rotation[1], rotation[2]);
      local.makeRotationFromEuler(this.euler);
    }
    local.setPosition(x, y, z);

    this.geometries.push(geometry);
    this.parts[kind].push({ geometry, node, local });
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
    this.batch.setColor(this.handle, 'trim', active ? teamColor(team) : this.trimHex);
    this.applyRingColor();
  }

  public applyRingColor(): void {
    const hex = this.team !== 'none' ? teamColor(this.team) : this.baseColor;
    this.teamRing.color.setHex(hex);
    this.teamRing.emissive.setHex(hex);
  }

  /** Treffer-Zucken: Visier und Akzentleisten gluehen kurz auf. */
  public setHitGlow(amount: number): void {
    this.batch.setGlow(this.handle, clamp(amount, 0, 1));
  }

  /** Ganze Figur ein-/ausblenden (Tod, Tarnung, LOD). */
  public setVisible(visible: boolean): void {
    this.batch.setVisible(this.handle, visible);
  }

  public dispose(): void {
    this.batch.removeRig(this.handle);
    for (const geometry of this.geometries) geometry.dispose();
    this.geometries.length = 0;
    this.teamRing.dispose();
    this.group.removeFromParent();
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
}
