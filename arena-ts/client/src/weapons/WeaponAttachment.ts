import * as THREE from 'three';

import { getWeaponStats, type WeaponId } from '@arena/shared/weapons/WeaponTypes';

import {
  createWeaponModel,
  WeaponMaterials,
  type WeaponModel,
} from './WeaponMeshFactory.ts';
import { WeaponAnimator } from './WeaponAnimator.ts';
import type { WeaponBatch, WeaponBatchHandle } from './WeaponBatch.ts';

/**
 * WeaponAttachment - 3D-Waffenmodell, das an einer PlayerEntity haengt.
 *
 * Die Bauteile kommen aus der WeaponMeshFactory; hier liegt nur die Mechanik:
 * Schlitten der Pistole, Repetieren der Schrotflinte, Kammerstengel der Sniper,
 * Hitze-Gluehen der Minigun und das Muendungsfeuer.
 *
 * `update(delta)` muss pro Frame laufen, sonst bleiben die Animationen stehen.
 */

/** Dauer eines Muendungsfeuers in Sekunden (Vorgabe des Auftrags: ~45 ms). */
const FLASH_DURATION = 0.045;
/** Ruecklauf des Pistolenschlittens */
const SLIDE_CYCLE = 0.085;
/** Ein voller Pump-Zyklus (zurueck und wieder vor) */
const PUMP_CYCLE = 0.42;
/** Kammerstengel der Sniper */
const BOLT_CYCLE = 0.2;
/** Nachleuchten des Blaster-Kerns */
const CORE_CYCLE = 0.16;

export class WeaponAttachment {
  public readonly group: THREE.Group;

  private readonly materials: WeaponMaterials;
  /** Kleinteile: Gurt, Ladehebel, Linsenschimmer (Maschinengewehr) */
  private readonly animator = new WeaponAnimator();
  /** Griff auf die gebatchten Teile dieses Modells (null = nicht gebatcht). */
  private handle: WeaponBatchHandle | null = null;

  private currentWeapon: WeaponId | null = null;
  private model: WeaponModel | null = null;

  /**
   * Wohin die leeren Huelsen fliegen.
   *
   * Der Besitzer (GameApp) setzt das auf den VfxManager; bleibt es leer,
   * wirft die Waffe nur optisch aus, ohne Partikel.
   */
  public onCasing: ((position: THREE.Vector3, velocity: THREE.Vector3) => void) | null = null;

  private slideOffset = 0;
  private pumpPhase = -1;
  private boltOffset = 0;
  private corePulse = 0;
  private flashTimer = 0;
  /** Frames seit dem letzten Schuss - verhindert ein Sofort-Ausblenden. */
  private flashFrame = 0;
  /** Raketenwerfer: Sprengkopf verschossen, kommt erst nach dem Nachladen */
  private warheadSpent = false;
  /** Spitzhacke: kurzer Schwung nach dem Zuschlagen */
  private meleeSwing = 0;
  /** Lauftempo 0..1 - Schlauch und Flasche schwingen mit */
  private motionRatio = 0;
  private swayTime = 0;

  constructor(color = 0x38bdf8, private readonly batch: WeaponBatch | null = null) {
    this.group = new THREE.Group();

    // Wird rechts an der Figur getragen, deutlich ausserhalb der Kapsel
    // (Radius 0.42) und leicht nach aussen gedreht, damit der Lauf in der
    // Third-Person-Ansicht von hinten sichtbar bleibt.
    this.group.position.set(0.68, 1.1, -0.42);
    this.group.rotation.y = -0.28;

    this.materials = new WeaponMaterials(color);
  }

  public get weaponId(): WeaponId | null {
    return this.currentWeapon;
  }

  /** Bewegliches Magazin des aktuellen Modells (Nachlade-Animation). */
  public get magazine(): THREE.Object3D | null {
    return this.model?.magazine ?? null;
  }

  /** Wie weit das Magazin herausfaehrt (Meter). */
  public get magazineTravel(): number {
    return this.model?.magazineTravel ?? 0;
  }

  /** Wechselt das Modell, wenn sich die Waffe aendert. */
  public setWeapon(weaponId: WeaponId): void {
    if (this.currentWeapon === weaponId) return;
    this.currentWeapon = weaponId;

    if (this.model) {
      this.releaseBatch();
      this.group.remove(this.model.root);
      this.disposeGroup(this.model.root);
      this.model = null;
    }

    this.resetAnimation();
    this.warheadSpent = false;
    this.model = createWeaponModel(weaponId, this.materials);
    this.group.add(this.model.root);
    this.animator.setModel(this.model);
    // Statische Teile wandern in den Batch der Szene (ein Draw-Call je Material)
    this.handle = this.batch?.addModel(this.model) ?? null;
  }

  /** Munitionsstand 0..1 - steuert die Laenge des Patronengurts. */
  public setAmmoRatio(ratio: number): void {
    this.animator.setAmmoRatio(ratio);
  }

  /** Lauftempo 0..1 - der Gurt pendelt im Laufen staerker. */
  public setMotion(ratio: number): void {
    this.motionRatio = Math.max(0, Math.min(1, ratio));
    this.animator.setMotion(ratio);
  }

  /**
   * Ende einer langen MG-Salve? Einmalig true - der Aufrufer setzt dann den
   * Pulverdampf an die Laufspitze (Weltkoordinaten kennt nur er).
   */
  public consumeBurstEnd(): boolean {
    return this.animator.consumeBurstEnd();
  }

  /** Drehwinkel des Laufbuendels (Radiant). Nur die Minigun hat eines. */
  public setSpin(angle: number): void {
    if (this.model?.spin) this.model.spin.rotation.z = angle;
  }

  /** Hitze 0..1: Laeufe und Kuehlmanschetten gluehen rot-orange. */
  public setHeat(ratio: number): void {
    const heat = this.model?.heat;
    if (!heat) return;

    const value = Math.max(0, Math.min(1, ratio));
    heat.emissiveIntensity = value * 2.8;
    heat.emissive.setRGB(1, 0.12 + 0.55 * (1 - value), 0.04);
  }

  /** Ist eine Patrone/ein Sprengkopf geladen? Steuert den sichtbaren Kopf. */
  public setChambered(loaded: boolean): void {
    const warhead = this.model?.warhead;
    if (!warhead) return;
    warhead.visible = loaded && !this.warheadSpent;
  }

  /** Nach dem Nachladen sitzt wieder ein Sprengkopf in der Muendung. */
  public reloadFinished(): void {
    this.warheadSpent = false;
  }

  /** Figurfarbe auf die Waffe uebertragen. */
  public setColor(color: number): void {
    this.materials.setColor(color);
  }

  /** Laufmuendung in Weltkoordinaten (fuer Muendungslicht und Effekte). */
  public muzzleWorldPosition(target: THREE.Vector3): THREE.Vector3 {
    if (!this.model) return target.set(0, 0, 0);
    this.model.muzzle.updateWorldMatrix(true, false);
    return this.model.muzzle.getWorldPosition(target);
  }

  /** Startet die Mechanik dieser Waffe: Schlitten, Pumpe, Kammer, Blitz. */
  public onShot(): void {
    const model = this.model;
    if (!model) return;

    // Gurt kuerzer, Ladehebel schnappt zurueck - das MG zahlt pro Schuss
    // denselben Anteil seines Magazins, den auch der Server abzieht.
    const magazineSize = Math.max(1, getWeaponStats(this.currentWeapon ?? 'pickaxe').magazineSize);
    this.animator.onShot(model.belt ? 1 / magazineSize : 0);

    switch (this.currentWeapon) {
      case 'pistol':
        this.slideOffset = 1;
        break;
      case 'shotgun':
        this.pumpPhase = 0;
        break;
      case 'sniper':
        this.boltOffset = 1;
        break;
      case 'blaster':
        this.corePulse = 1;
        break;
      case 'rocket':
        // Sprengkopf ist verschossen - kommt erst nach dem Nachladen zurueck
        this.warheadSpent = true;
        if (model.warhead) model.warhead.visible = false;
        break;
      case 'pickaxe':
        this.meleeSwing = 1;
        break;
      default:
        break;
    }

    if (model.ejectPort) this.ejectCasing(model);

    // Muendungsfeuer: kurz sichtbar, zufaellig gedreht
    model.flash.visible = true;
    model.flash.rotation.z = Math.random() * Math.PI * 2;
    const jitter = 0.85 + Math.random() * 0.3;
    model.flash.scale.setScalar(model.flashScale * jitter);
    this.flashTimer = FLASH_DURATION;
    this.flashFrame = 0;
  }

  /** Animationen weiterlaufen lassen. */
  public update(delta: number): void {
    const model = this.model;
    if (!model) return;

    const dt = Math.min(delta, 0.1);
    this.animator.update(dt);
    this.updateFlamethrower(dt);

    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      const progress = 1 - Math.max(0, this.flashTimer) / FLASH_DURATION;
      // Feuer blitzt auf und zieht sich zusammen
      model.flash.scale.setScalar(model.flashScale * (1.15 - progress * 0.45));
      // Erst ausblenden, wenn der Blitz mindestens einen Frame gerendert wurde:
      // bei einem Ruckler (delta auf 0,05 s begrenzt) waere er sonst unsichtbar.
      if (this.flashTimer <= 0 && this.flashFrame >= 1) {
        this.flashTimer = 0;
        model.flash.visible = false;
      }
      this.flashFrame += 1;
    }

    if (model.slide) {
      if (this.slideOffset > 0) {
        this.slideOffset = Math.max(0, this.slideOffset - dt / SLIDE_CYCLE);
        model.slide.position.z = model.slideRestZ + this.slideOffset * model.slideTravel;
      }
    }

    if (model.pump && this.pumpPhase >= 0) {
      this.pumpPhase += dt / PUMP_CYCLE;
      if (this.pumpPhase >= 1) {
        this.pumpPhase = -1;
        model.pump.position.z = model.pumpRestZ;
      } else {
        // zurueck und wieder vor: Halbwelle
        const wave = Math.sin(this.pumpPhase * Math.PI);
        model.pump.position.z = model.pumpRestZ + wave * model.pumpTravel;
      }
    }

    if (model.bolt && this.boltOffset > 0) {
      this.boltOffset = Math.max(0, this.boltOffset - dt / BOLT_CYCLE);
      model.bolt.position.z = model.boltRestZ + this.boltOffset * model.boltTravel;
    }

    if (model.core && this.corePulse > 0) {
      this.corePulse = Math.max(0, this.corePulse - dt / CORE_CYCLE);
      model.core.emissiveIntensity = 1.4 + this.corePulse * 4.2;
    }

    if (this.currentWeapon === 'pickaxe') {
      if (this.meleeSwing > 0) {
        this.meleeSwing = Math.max(0, this.meleeSwing - dt / 0.22);
        const phase = 1 - this.meleeSwing;
        model.root.rotation.z = -0.75 * Math.sin(phase * Math.PI);
      } else {
        model.root.rotation.z = 0;
      }
    }
  }

  /** Pilotflamme flackern, Schlauch und Flasche beim Laufen mitschwingen. */
  private updateFlamethrower(dt: number): void {
    const model = this.model;
    if (!model) return;
    this.swayTime += dt;

    if (model.pilotFlame) {
      // Zwei ueberlagerte Frequenzen: kein gleichmaessiges Blinken
      const flicker =
        0.86 + Math.sin(this.swayTime * 27) * 0.08 + Math.sin(this.swayTime * 41 + 1.3) * 0.06;
      model.pilotFlame.scale.set(1, 1, flicker * (0.9 + this.motionRatio * 0.2));
      model.pilotFlame.rotation.z = Math.sin(this.swayTime * 9) * 0.1;
    }

    if (model.hose) {
      const sway = Math.sin(this.swayTime * 6.2) * (0.025 + this.motionRatio * 0.09);
      model.hose.rotation.z = sway;
      model.hose.rotation.x = Math.cos(this.swayTime * 4.1) * (0.012 + this.motionRatio * 0.04);
    }

    if (model.bottle) {
      // Die Flasche haengt am Schlauchende und laeuft leicht nach
      model.bottle.rotation.z = -Math.sin(this.swayTime * 5.4) * (0.02 + this.motionRatio * 0.05);
    }
  }

  public dispose(): void {
    this.releaseBatch();
    if (this.model) {
      this.group.remove(this.model.root);
      this.disposeGroup(this.model.root);
      this.model = null;
    }
    this.animator.setModel(null);
    this.materials.dispose();
    this.group.removeFromParent();
  }

  /** Gebatchte Teile abmelden (Waffenwechsel, Modell weg). */
  private releaseBatch(): void {
    if (!this.handle) return;
    this.batch?.removeModel(this.handle);
    this.handle = null;
  }

  /**
   * Eine leere Huelse auswerfen.
   *
   * Position kommt aus der Auswurfklappe des Modells (Weltkoordinaten),
   * Richtung aus der aktuellen Waffenlage: nach rechts, leicht nach oben und
   * ein Stueck nach hinten - wie bei einem echten Gurtwerfer.
   */
  private ejectCasing(model: WeaponModel): void {
    if (!this.onCasing || !model.ejectPort) return;

    const port = model.ejectPort;
    port.updateWorldMatrix(true, false);
    const position = port.getWorldPosition(new THREE.Vector3());

    const quaternion = this.group.getWorldQuaternion(new THREE.Quaternion());
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(quaternion);
    const back = new THREE.Vector3(0, 0, 1).applyQuaternion(quaternion);

    const velocity = right
      .multiplyScalar(1.4 + Math.random() * 0.8)
      .addScaledVector(up, 1.2 + Math.random() * 0.6)
      // leicht nach vorne: so fliegen die Huelsen nicht in die Kamera
      .addScaledVector(back, -(0.2 + Math.random() * 0.3));

    this.onCasing(position, velocity);
  }

  private resetAnimation(): void {
    this.slideOffset = 0;
    this.pumpPhase = -1;
    this.boltOffset = 0;
    this.corePulse = 0;
    this.flashTimer = 0;
    this.flashFrame = 0;
    this.meleeSwing = 0;
  }

  /** Geometrien entsorgen - die Materialien gehoeren dem Materialsatz. */
  private disposeGroup(group: THREE.Group): void {
    group.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      child.geometry.dispose();
    });
  }
}
