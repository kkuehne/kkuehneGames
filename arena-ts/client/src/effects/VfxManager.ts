import * as THREE from 'three';
import {
  RibbonTrail,
} from './RibbonTrail.ts';
import { WeaponVfx } from './WeaponVfx.ts';
import { ExplosionVfx } from './ExplosionVfx.ts';
import { SkillVfx } from './SkillVfx.ts';
import { UltimateVfx } from './UltimateVfx.ts';
import { TeamVfx } from './TeamVfx.ts';

/**
 * VfxManager - wuchtige 3D-Effekte fuer Einschlaege und Explosionen.
 *
 * - Einschuss-Decals auf Waenden und Kisten (Pool von max. 60, 10 s sichtbar)
 * - 3D-Truemmer (rotierende Quader in der Farbe des Materials) plus Staubwolke
 * - Raketenexplosion: Lichtblitz, Feuerball, Schockwellen-Ring, dunkle Rauchsaeulen
 *
 * Alles laeuft in einer Update-Schleife; keine Texturen, keine externen Assets.
 */

export interface Decal {
  group: THREE.Group;
  age: number;
  position: THREE.Vector3;
}

export interface Debris {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  spin: THREE.Vector3;
  life: number;
  maxLife: number;
}

/** Eine leere Patronenhuelse (Maschinengewehr) mit Flug und Drall. */
export interface Casing {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  spin: THREE.Vector3;
  life: number;
  maxLife: number;
}

export interface Puff {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  velocity: THREE.Vector3;
  life: number;
  maxLife: number;
  grow: number;
  baseOpacity: number;
}

export interface Blast {
  fireball: THREE.Mesh;
  fireballMaterial: THREE.MeshBasicMaterial;
  ring: THREE.Mesh;
  ringMaterial: THREE.MeshBasicMaterial;
  age: number;
  life: number;
  radius: number;
}

/** Eine abgeworfene Team-Kiste (Munition oder Bau) auf dem Boden. */
export interface TeamPackView {
  group: THREE.Group;
  material: THREE.MeshStandardMaterial;
  ringMaterial: THREE.MeshBasicMaterial;
  phase: number;
}

/**
 * Ein Lichtblitz aus dem festen Pool.
 *
 * Lichter werden NICHT pro Schuss in die Szene gehaengt: jede Aenderung der
 * Lichtanzahl laesst Three.js die Shader aller Materialien neu bauen - bei
 * Dauerfeuer waere das ein Ruckeln pro Kugel. Der Pool liegt dauerhaft in der
 * Szene und wird nur auf Intensitaet 0 heruntergefahren.
 */
export interface FlashLight {
  light: THREE.PointLight;
  age: number;
  life: number;
  peak: number;
}

export const DECAL_LIFETIME = 10;
export const MAX_DECALS = 60;
export const FLASH_LIGHT_COUNT = 4;
/** Gleichzeitig fliegende Huelsen (Dauerfeuer!) */
export const MAX_CASINGS = 48;
/** Lebensdauer einer Huelse in Sekunden */
export const CASING_LIFETIME = 1.2;

/**
 * Ein Effekt mit eigener Lebenszeit.
 *
 * Spezialangriffe brauchen keine Physik und keine Kollision - nur eine
 * Gruppe, eine Dauer und eine Funktion, die pro Frame damit rechnet. Alles
 * wird beim Ablauf automatisch aus Szene und Speicher geraeumt.
 */
export interface TimedEffect {
  group: THREE.Group;
  age: number;
  life: number;
  tick: (group: THREE.Group, progress: number, delta: number) => void;
  onDone?: () => void;
}

export class VfxManager {
  public readonly decals: Decal[] = [];
  public readonly debris: Debris[] = [];
  public readonly casings: Casing[] = [];
  public readonly puffs: Puff[] = [];
  public readonly blasts: Blast[] = [];
  public readonly beams = new Set<RibbonTrail>();
  public readonly flashLights: FlashLight[] = [];
  public readonly teamPacks = new Map<string, TeamPackView>();
  /** Laufende Spezialangriff-Effekte (Markierung, Raketen, Strahl, Schockwelle) */
  public readonly timed: TimedEffect[] = [];
  public packTime = 0;
  /** Geometrie und Material der Huelsen werden geteilt, nicht je Schuss neu */
  public casingGeometry: THREE.CylinderGeometry | null = null;
  public casingMaterial: THREE.MeshStandardMaterial | null = null;

  public readonly weaponVfx = new WeaponVfx(this);
  public readonly explosionVfx = new ExplosionVfx(this);
  public readonly skillVfx = new SkillVfx(this);
  public readonly ultimateVfx = new UltimateVfx(this);
  public readonly teamVfx = new TeamVfx(this);

  /** Delegiert an WeaponVfx. */
  public muzzleFlash(point: THREE.Vector3, color: number, peak: number, life = 0.045): void {
    this.weaponVfx.muzzleFlash(point, color, peak, life);
  }

  /** Delegiert an WeaponVfx. */
  public beam(from: THREE.Vector3, to: THREE.Vector3): void {
    this.weaponVfx.beam(from, to);
  }

  /** Delegiert an WeaponVfx. */
  public impact(point: THREE.Vector3, normal: THREE.Vector3, kind: string): void {
    this.weaponVfx.impact(point, normal, kind);
  }

  /** Delegiert an WeaponVfx. */
  public lmgMuzzleBlast(point: THREE.Vector3, direction: THREE.Vector3): void {
    this.weaponVfx.lmgMuzzleBlast(point, direction);
  }

  /** Delegiert an WeaponVfx. */
  public powderSmoke(point: THREE.Vector3): void {
    this.weaponVfx.powderSmoke(point);
  }

  /** Delegiert an WeaponVfx. */
  public casingPuff(point: THREE.Vector3): void {
    this.weaponVfx.casingPuff(point);
  }

  /** Delegiert an WeaponVfx. */
  public ejectCasing(position: THREE.Vector3, velocity: THREE.Vector3): void {
    this.weaponVfx.ejectCasing(position, velocity);
  }

  /** Delegiert an ExplosionVfx. */
  public explosion(point: THREE.Vector3, radius: number): void {
    this.explosionVfx.explosion(point, radius);
  }

  /** Delegiert an SkillVfx. */
  public airStrikeWarning(point: THREE.Vector3, radius: number, warningSeconds: number): void {
    this.skillVfx.airStrikeWarning(point, radius, warningSeconds);
  }

  /** Delegiert an SkillVfx. */
  public airStrikeImpact(point: THREE.Vector3, radius: number, index = 1): void {
    this.skillVfx.airStrikeImpact(point, radius, index);
  }

  /** Delegiert an SkillVfx. */
  public shurikenCast(from: THREE.Vector3, rays: Array<{ x: number; y: number; z: number }>): void {
    this.skillVfx.shurikenCast(from, rays);
  }

  /** Delegiert an SkillVfx. */
  public shurikenHit(point: THREE.Vector3): void {
    this.skillVfx.shurikenHit(point);
  }

  /** Delegiert an UltimateVfx. */
  public seismicSlam(point: THREE.Vector3, radius: number): void {
    this.ultimateVfx.seismicSlam(point, radius);
  }

  /** Delegiert an UltimateVfx. */
  public empBeam(from: THREE.Vector3, to: THREE.Vector3): void {
    this.ultimateVfx.empBeam(from, to);
  }

  /** Delegiert an UltimateVfx. */
  public revealMarker(point: THREE.Vector3,
    seconds = 4,
    follow?: () => THREE.Vector3 | null): void {
    this.ultimateVfx.revealMarker(point, seconds, follow);
  }

  /** Delegiert an TeamVfx. */
  public syncTeamPacks(packs: Iterable<{ id: string; kind: string; x: number; y: number; z: number }>,
    delta: number): void {
    this.teamVfx.syncTeamPacks(packs, delta);
  }

  /** Delegiert an TeamVfx. */
  public medicBeam(from: THREE.Vector3, to: THREE.Vector3): void {
    this.teamVfx.medicBeam(from, to);
  }

  /** Delegiert an TeamVfx. */
  public healPulse(point: THREE.Vector3): void {
    this.teamVfx.healPulse(point);
  }

  constructor(
    public readonly scene: THREE.Scene,
    public readonly camera: THREE.Camera
  ) {
    for (let index = 0; index < FLASH_LIGHT_COUNT; index += 1) {
      const light = new THREE.PointLight(0xffffff, 0, 10, 2);
      light.castShadow = false;
      this.scene.add(light);
      this.flashLights.push({ light, age: 0, life: 1, peak: 0 });
    }
  }

  public update(delta: number): void {
    this.explosionVfx.updateDecals(delta);
    this.explosionVfx.updateDebris(delta);
    this.weaponVfx.updateCasings(delta);
    this.explosionVfx.updatePuffs(delta);
    this.explosionVfx.updateBlasts(delta);
    this.weaponVfx.updateFlashLights(delta);
    this.updateTimed(delta);

    for (const beam of [...this.beams]) {
      if (beam.update(delta)) continue;
      this.beams.delete(beam);
      beam.dispose();
    }
  }

  /** Effekt mit Lebenszeit anmelden (Szene, Tick, Aufraeumen). */
  public addTimed(
    group: THREE.Group,
    life: number,
    tick: (group: THREE.Group, progress: number, delta: number) => void,
    onDone?: () => void
  ): void {
    this.scene.add(group);
    this.timed.push({ group, age: 0, life: Math.max(0.05, life), tick, onDone });
  }

  public updateTimed(delta: number): void {
    for (let index = this.timed.length - 1; index >= 0; index -= 1) {
      const effect = this.timed[index]!;
      effect.age += delta;
      const progress = Math.min(1, effect.age / effect.life);
      effect.tick(effect.group, progress, delta);
      if (progress < 1) continue;

      this.disposeGroup(effect.group);
      effect.onDone?.();
      this.timed.splice(index, 1);
    }
  }

  public dispose(): void {
    for (const decal of this.decals) this.disposeGroup(decal.group);
    for (const piece of this.debris) this.disposeMesh(piece.mesh);
    for (const casing of this.casings) this.scene.remove(casing.mesh);
    for (const puff of this.puffs) this.disposeMesh(puff.mesh);
    for (const blast of this.blasts) {
      this.disposeMesh(blast.fireball);
      this.disposeMesh(blast.ring);
    }
    for (const pack of this.teamPacks.values()) this.disposeGroup(pack.group);
    this.teamPacks.clear();
    for (const effect of this.timed) this.disposeGroup(effect.group);
    this.timed.length = 0;

    this.decals.length = 0;
    this.debris.length = 0;
    this.casings.length = 0;
    this.puffs.length = 0;
    this.blasts.length = 0;
    this.casingGeometry?.dispose();
    this.casingMaterial?.dispose();
    this.casingGeometry = null;
    this.casingMaterial = null;
    for (const beam of this.beams) beam.dispose();
    this.beams.clear();
  }

  public disposeMesh(mesh: THREE.Mesh): void {
    mesh.removeFromParent();
    mesh.geometry.dispose();
    (mesh.material as THREE.Material).dispose();
  }

  public disposeGroup(group: THREE.Group): void {
    group.removeFromParent();
    group.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      child.geometry.dispose();
      (child.material as THREE.Material).dispose();
    });
  }
}
