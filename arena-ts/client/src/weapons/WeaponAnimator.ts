import * as THREE from 'three';

import type { WeaponModel } from './WeaponMeshFactory.ts';

/**
 * WeaponAnimator - Kleinteile, die sich pro Frame bewegen.
 *
 * Zwei Aufgaben, beide nur fuer das Maschinengewehr relevant, aber bewusst
 * getrennt von `WeaponAttachment` (dort liegt die Mechanik der anderen Waffen:
 * Schlitten, Pumpe, Kammer, Muendungsfeuer):
 *
 * 1. **Patronengurt** pendelt. Im Stand schwingt er leicht, beim Laufen
 *    deutlich - wie ein Gurt, der an der Zufuehrung haengt. Beim Feuern
 *    verschwinden Glieder am freien Ende, der Gurt wird also kuerzer; nach dem
 *    Nachladen ist er wieder voll.
 * 2. **Ladehebel** schnappt bei jedem Schuss nach hinten und federt zurueck,
 *    die **Zielfernrohr-Linse** schimmert langsam.
 *
 * Der Animator kennt keine Weltkoordinaten und keine Huelsen - die fliegen aus
 * `WeaponAttachment` heraus, weil nur dort die Weltmatrix der Waffe liegt.
 */

/** So lange braucht der Ladehebel fuer Ruecklauf und Rueckfeder (s). */
const CHARGE_CYCLE = 0.11;
/** Mindestzahl sichtbarer Gurtglieder - der Gurt reisst nie ganz ab. */
const MIN_VISIBLE_LINKS = 1;
/** Glieder eines vollen Gurtes (siehe WeaponMeshFactory). */
const FULL_BELT_LINKS = 15;

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export class WeaponAnimator {
  private model: WeaponModel | null = null;

  /** Munitionsstand des Magazins 0..1 (bestimmt die Gurtlaenge). */
  private ammoRatio = 1;
  /** Lauftempo 0..1 (bestimmt die Pendelstaerke). */
  private motion = 0;

  private time = 0;
  private swingX = 0;
  private swingZ = 0;
  /** Kurzer Ruck nach einem Schuss (Gurt wird durchgezogen) */
  private feedKick = 0;
  private charge = 0;
  private readonly beltRest = new THREE.Vector3();
  private visibleLinks = -1;

  // --- Laufhitze und Salven -------------------------------------------------
  /** 0..1 - steigt pro Schuss, kuehlt dauerhaft wieder ab */
  private barrelHeat = 0;
  /** Schuesse in der laufenden Salve (fuer den Dampfstoß am Ende) */
  private burstShots = 0;
  private lastShotTime = Number.NEGATIVE_INFINITY;
  private burstEndPending = false;

  /** Ab so vielen Schuessen gilt eine Salve als "lang" (Dampf am Lauf). */
  private static readonly LONG_BURST_SHOTS = 8;
  /** Pause, ab der eine Salve als beendet gilt (s). */
  private static readonly BURST_PAUSE = 0.26;

  public setModel(model: WeaponModel | null): void {
    this.model = model;
    this.charge = 0;
    this.feedKick = 0;
    this.swingX = 0;
    this.swingZ = 0;
    this.visibleLinks = -1;
    this.barrelHeat = 0;
    this.burstShots = 0;
    this.burstEndPending = false;

    if (model?.belt) this.beltRest.copy(model.belt.pivot.position);

    if (model?.charge) {
      model.charge.position.z = model.chargeRestZ ?? model.charge.position.z;
    }

    // Linse auf ihren Ruhezustand zurueck (der Materialsatz wird geteilt)
    if (model?.lens) {
      model.lens.emissiveIntensity = 1.1;
      model.lens.roughness = 0.06;
    }

    // Lauf kalt starten (das Material wird je Traeger geteilt)
    if (model?.heatBarrel) {
      model.heatBarrel.emissiveIntensity = 0;
    }

    this.applyBelt();
  }

  /** Munitionsstand 0..1: leereres Magazin = kuerzerer Gurt. */
  public setAmmoRatio(ratio: number): void {
    this.ammoRatio = clamp(ratio, 0, 1);
    this.applyBelt();
  }

  /** Lauftempo 0..1: im Laufen pendelt der Gurt deutlich staerker. */
  public setMotion(ratio: number): void {
    this.motion = clamp(ratio, 0, 1);
  }

  /**
   * Ein Schuss: Ladehebel zurueck, ein Gurtglied weniger.
   *
   * `roundFraction` ist der Anteil eines Magazins, den ein Schuss kostet
   * (MG: 1/50). So wird der Gurt schon beim Feuern kuerzer, ohne auf den
   * naechsten Serverzustand zu warten.
   */
  public onShot(roundFraction = 0): void {
    this.charge = 1;
    this.feedKick = Math.min(1, this.feedKick + 0.5);
    // Dauerfeuer heizt den Lauf: nach ~18 Schuessen ist er rot
    this.barrelHeat = Math.min(1, this.barrelHeat + 0.055);
    this.burstShots += 1;
    this.lastShotTime = this.time;
    if (roundFraction > 0) this.setAmmoRatio(this.ammoRatio - roundFraction);
  }

  /** 0..1 - wie heiss der Lauf gerade ist (Tests/HUD). */
  public get heatRatio(): number {
    return this.barrelHeat;
  }

  /**
   * Einmalig true, wenn eine lange Salve gerade endet.
   *
   * Der Aufrufer (GameApp) spawnt dann Pulverdampf an der Laufspitze - der
   * Animator kennt keine Weltkoordinaten.
   */
  public consumeBurstEnd(): boolean {
    if (!this.burstEndPending) return false;
    this.burstEndPending = false;
    return true;
  }

  public update(delta: number): void {
    const dt = Math.min(delta, 0.05);
    this.time += dt;

    const model = this.model;
    if (!model) return;

    this.updateBelt(dt, model);
    this.updateCharge(dt, model);
    this.updateLens(model);
    this.updateBarrelHeat(dt, model);
    this.updateBurstEnd();
  }

  // --- Gurt ---------------------------------------------------------------

  private updateBelt(dt: number, model: WeaponModel): void {
    const belt = model.belt;
    if (!belt) return;

    // Zwei ueberlagerte Sinusse statt einer echten Pendel-Feder: stabil,
    // billig und liest sich als Gurt, der bei jedem Schritt nachschwingt.
    const activity = 0.18 + 0.82 * this.motion;
    const targetX =
      (Math.sin(this.time * 8.6) * 0.2 + Math.sin(this.time * 13.1 + 0.7) * 0.06) * activity;
    const targetZ =
      (Math.sin(this.time * 6.3 + 1.1) * 0.27 + Math.sin(this.time * 10.7 + 2.4) * 0.07) *
      activity;

    const blend = Math.min(1, dt * 12);
    this.swingX += (targetX - this.swingX) * blend;
    this.swingZ += (targetZ - this.swingZ) * blend;

    belt.pivot.rotation.x = this.swingX;
    belt.pivot.rotation.z = this.swingZ;

    // Beim Feuern wird der Gurt kurz nach oben gezogen (Zufuehrung arbeitet)
    this.feedKick = Math.max(0, this.feedKick - dt * 4.5);
    belt.pivot.position.copy(this.beltRest);
    belt.pivot.position.y += this.feedKick * 0.012;
    belt.pivot.position.z -= this.feedKick * 0.008;
  }

  /** Sichtbare Glieder: der Gurt schrumpft vom freien Ende her. */
  private applyBelt(): void {
    const belt = this.model?.belt;
    if (!belt) return;

    const total = belt.links.length || FULL_BELT_LINKS;
    const wanted = Math.max(
      MIN_VISIBLE_LINKS,
      Math.round(total * clamp(this.ammoRatio, 0, 1))
    );
    if (wanted === this.visibleLinks) return;
    this.visibleLinks = wanted;

    belt.links.forEach((link, index) => {
      link.visible = index < wanted;
    });
  }

  // --- Ladehebel ----------------------------------------------------------

  private updateCharge(dt: number, model: WeaponModel): void {
    const handle = model.charge;
    if (!handle || this.charge <= 0) return;

    this.charge = Math.max(0, this.charge - dt / CHARGE_CYCLE);
    const restZ = model.chargeRestZ ?? handle.position.z;
    const travel = model.chargeTravel ?? 0;
    // Schnell zurueck, leicht gebremst wieder vor: quadratische Kurve reicht
    handle.position.z = restZ + this.charge * this.charge * travel;
  }

  // --- Linse --------------------------------------------------------------

  private updateLens(model: WeaponModel): void {
    const lens = model.lens;
    if (!lens) return;

    // Zwei langsame Wellen: die Verguetung "wandert" ueber das Glas
    lens.emissiveIntensity = 1.05 + Math.sin(this.time * 2.1) * 0.22 + Math.sin(this.time * 6.7) * 0.06;
    lens.roughness = 0.05 + (Math.sin(this.time * 1.6 + 0.4) + 1) * 0.02;
  }

  // --- Laufhitze ----------------------------------------------------------

  /** Kuehlt den Lauf ab und schiebt die Emissive-Stufe nach. */
  private updateBarrelHeat(dt: number, model: WeaponModel): void {
    const material = model.heatBarrel;
    if (!material) return;

    this.barrelHeat = Math.max(0, this.barrelHeat - dt * 0.3);
    // bewusst dezent: der Lauf soll gluehen, nicht als Lampe wirken
    material.emissiveIntensity = this.barrelHeat * 0.5;
    // dunkelrot -> orange, ohne ins Gelb-Weisse zu kippen
    material.emissive.setRGB(0.85, 0.03 + this.barrelHeat * 0.22, 0.01);
  }

  /** Erkennt das Ende einer langen Salve (Pause nach >= 8 Schuessen). */
  private updateBurstEnd(): void {
    if (this.burstShots < WeaponAnimator.LONG_BURST_SHOTS) return;
    if (this.time - this.lastShotTime < WeaponAnimator.BURST_PAUSE) return;

    this.burstShots = 0;
    this.burstEndPending = true;
  }
}
