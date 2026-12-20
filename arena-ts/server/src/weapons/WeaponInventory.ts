import {
  DEFAULT_WEAPON_ID,
  isWeaponId,
  WEAPON_ORDER,
  type WeaponId,
} from '@arena/shared/weapons/WeaponTypes';

import type { BaseWeapon, FireContext, ShotSpec } from './BaseWeapon.ts';
import { BlasterWeapon } from './BlasterWeapon.ts';
import { MinigunWeapon } from './MinigunWeapon.ts';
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

  public get isReloading(): boolean {
    return this.current.isReloading;
  }

  public get reloadFinishedAt(): number {
    return this.current.reloadFinishedAt;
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

  private static createWeapon(id: WeaponId): BaseWeapon {
    switch (id) {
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
