import {
  DEFAULT_WEAPON_ID,
  isWeaponId,
  WEAPON_ORDER,
  type WeaponId,
} from '@arena/shared/weapons/WeaponTypes';
import { WEAPON_UNLOCK_BITS } from '@arena/shared/loot/LootTypes';

import type { BaseWeapon, FireContext, FireResult, ShotSpec } from './BaseWeapon.ts';
import { BlasterWeapon } from './BlasterWeapon.ts';
import { MinigunWeapon } from './MinigunWeapon.ts';
import { PickaxeWeapon } from './PickaxeWeapon.ts';
import { PistolWeapon } from './PistolWeapon.ts';
import { RocketWeapon } from './RocketWeapon.ts';
import { ShotgunWeapon } from './ShotgunWeapon.ts';
import { SniperWeapon } from './SniperWeapon.ts';

/**
 * WeaponInventory - alle Waffen eines Spielers plus die aktive Auswahl.
 *
 * Der Raum fragt nur noch diese Klasse: "will dieser Spieler schiessen?" und
 * "welche Waffe hat er?". Munition und Nachladen bleiben hier gekapselt.
 */
export class WeaponInventory {
  private readonly weapons = new Map<WeaponId, BaseWeapon>();
  private activeId: WeaponId = DEFAULT_WEAPON_ID;

  constructor() {
    for (const id of WEAPON_ORDER) {
      this.weapons.set(id, WeaponInventory.createWeapon(id));
    }
    this.activeId = DEFAULT_WEAPON_ID;
  }

  public get current(): BaseWeapon {
    return this.weapons.get(this.activeId) ?? this.weapons.get(DEFAULT_WEAPON_ID)!;
  }

  public get currentId(): WeaponId {
    return this.current.id;
  }

  public get ammo(): number {
    return this.current.ammo;
  }

  /** Reservemunition der aktiven Waffe. */
  public get reserve(): number {
    return this.current.reserve;
  }

  /** Ergebnis des letzten Abdrueckens (fired, dry, reloading, ...). */
  public get lastFireResult(): FireResult {
    return this.current.lastFireResult;
  }

  /** Einmalig true nach einem Trockenklick (kein Schuss, keine Reserve). */
  public consumeDryFire(): boolean {
    return this.current.consumeDryFire();
  }

  public get isReloading(): boolean {
    return this.current.isReloading;
  }

  public get reloadFinishedAt(): number {
    return this.current.reloadFinishedAt;
  }

  /** Magazingroesse der aktiven Waffe inklusive Rucksack-Bonus. */
  public get magazineSize(): number {
    return this.current.capacity;
  }

  /** Hitze der aktiven Waffe (0..1) */
  public get heat(): number {
    return this.current.heat;
  }

  public get isOverheated(): boolean {
    return this.current.isOverheated;
  }

  /** Waffe wechseln. Gibt zurueck, ob sich wirklich etwas geaendert hat. */
  public switchTo(id: unknown, now: number): boolean {
    if (!isWeaponId(id)) return false;
    if (id === this.activeId) return false;

    this.activeId = id;
    this.current.update(now);
    return true;
  }

  /** Schuss mit der aktiven Waffe. */
  public tryFire(now: number, context: Omit<FireContext, 'weaponId'>): boolean {
    return this.current.tryFire(now, { ...context, weaponId: this.current.id });
  }

  /** Nachladen der aktiven Waffe. */
  public reload(now: number): boolean {
    return this.current.reload(now);
  }

  /**
   * Rucksack-Multiplikator auf alle Waffen (Munitions-Rucksack: 1.75).
   * Gilt auch fuer Bots - deren Inventar haengt am selben Look.
   */
  public setAmmoMultiplier(multiplier: number): void {
    for (const weapon of this.weapons.values()) weapon.setAmmoMultiplier(multiplier);
  }

  /**
   * Munition fuer alle freigeschalteten Waffen nachfuellen.
   *
   * `amount` ist Munition je Waffe; gesperrte Waffen bleiben aussen vor, damit
   * eine Kiste keine Truhen-Waffe vorwegnimmt.
   */
  public addAmmo(amount: number, weaponMask: number): number {
    let added = 0;
    for (const [id, weapon] of this.weapons) {
      const bit = WEAPON_UNLOCK_BITS[id];
      if (bit !== 0 && (weaponMask & bit) === 0) continue;
      added += weapon.addAmmo(amount);
    }
    return added;
  }

  /** Anteil der Magazingroesse aller freigeschalteten Waffen (Munitionspaket). */
  public addAmmoFraction(fraction: number, weaponMask: number): number {
    let added = 0;
    for (const [id, weapon] of this.weapons) {
      const bit = WEAPON_UNLOCK_BITS[id];
      if (bit !== 0 && (weaponMask & bit) === 0) continue;
      added += weapon.addAmmo(Math.ceil(weapon.maxReserve * Math.max(0, fraction)));
    }
    return added;
  }

  /** Ist in irgendeiner freigeschalteten Waffe noch Platz fuer Munition? */
  public hasAmmoRoom(weaponMask: number): boolean {
    for (const [id, weapon] of this.weapons) {
      const bit = WEAPON_UNLOCK_BITS[id];
      if (bit !== 0 && (weaponMask & bit) === 0) continue;
      if (weapon.reserve < weapon.maxReserve) return true;
    }
    return false;
  }

  /** Vorwaermen ohne Schuss (Minigun per Rechtsklick). */
  public setSpinHeld(held: boolean, now: number): void {
    this.current.setSpinHeld(held, now);
  }

  /** Zyklisch aufrufen, damit Nachladevorgaenge abschliessen. */
  public update(now: number): void {
    for (const weapon of this.weapons.values()) weapon.update(now);
  }

  /** Alles auffuellen (z. B. nach Respawn). */
  public reset(): void {
    for (const weapon of this.weapons.values()) weapon.reset();
    this.activeId = DEFAULT_WEAPON_ID;
  }

  /** Einzelne Waffe auffuellen (Loot: Munition fuer eine freigeschaltete Waffe). */
  public refill(id: WeaponId): void {
    this.weapons.get(id)?.reset();
  }

  /** Munition einer bestimmten Waffe (Tests, HUD-Anzeige). */
  public ammoOf(id: WeaponId): number {
    return this.weapons.get(id)?.ammo ?? 0;
  }

  /** Reservemunition einer bestimmten Waffe (Tests, Auto-Switch). */
  public reserveOf(id: WeaponId): number {
    return this.weapons.get(id)?.reserve ?? 0;
  }

  /** Hat diese Waffe noch Magazin oder Reserve? Spitzhacke immer. */
  public hasAmmo(id: WeaponId): boolean {
    const weapon = this.weapons.get(id);
    if (!weapon) return false;
    return weapon.stats.infiniteAmmo || weapon.ammo > 0 || weapon.reserve > 0;
  }

  /**
   * Waffe fuer den automatischen Wechsel nach einem Trockenklick.
   *
   * Zuerst die naechste freigeschaltete Schusswaffe mit Magazin oder Reserve,
   * sonst die immer verfuegbare Spitzhacke. Die aktuelle Waffe wird
   * uebersprungen - sie ist ja leer.
   */
  public fallbackWeapon(weaponMask: number): WeaponId {
    // Zuerst eine Waffe mit geladenem Magazin, dann eine mit Reserve.
    for (const id of WEAPON_ORDER) {
      if (id === 'pickaxe' || id === this.activeId) continue;
      const bit = WEAPON_UNLOCK_BITS[id];
      if (bit !== 0 && (weaponMask & bit) === 0) continue;
      if ((this.weapons.get(id)?.ammo ?? 0) > 0) return id;
    }

    for (const id of WEAPON_ORDER) {
      if (id === 'pickaxe' || id === this.activeId) continue;
      const bit = WEAPON_UNLOCK_BITS[id];
      if (bit !== 0 && (weaponMask & bit) === 0) continue;
      if ((this.weapons.get(id)?.reserve ?? 0) > 0) return id;
    }
    return 'pickaxe';
  }

  private static createWeapon(id: WeaponId): BaseWeapon {
    switch (id) {
      case 'pickaxe':
        return new PickaxeWeapon();
      case 'shotgun':
        return new ShotgunWeapon();
      case 'blaster':
        return new BlasterWeapon();
      case 'sniper':
        return new SniperWeapon();
      case 'minigun':
        return new MinigunWeapon();
      case 'rocket':
        return new RocketWeapon();
      case 'pistol':
      default:
        return new PistolWeapon();
    }
  }
}

export type { FireContext, ShotSpec };
