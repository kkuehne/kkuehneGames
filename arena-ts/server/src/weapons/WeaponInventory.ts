import {
  DEFAULT_WEAPON_ID,
  WEAPON_SLOT_COUNT,
  isWeaponId,
  type WeaponId,
} from '@arena/shared/weapons/WeaponTypes';
import { WEAPON_UNLOCK_BITS } from '@arena/shared/loot/LootTypes';

import type { BaseWeapon, FireContext, FireResult, ShotSpec } from './BaseWeapon.ts';
import { BlasterWeapon } from './BlasterWeapon.ts';
import { LmgWeapon } from './LmgWeapon.ts';
import { MinigunWeapon } from './MinigunWeapon.ts';
import { PickaxeWeapon } from './PickaxeWeapon.ts';
import { PistolWeapon } from './PistolWeapon.ts';
import { RocketWeapon } from './RocketWeapon.ts';
import { ShotgunWeapon } from './ShotgunWeapon.ts';
import { SniperWeapon } from './SniperWeapon.ts';

/** Ergebnis einer Waffenaufnahme. */
export interface WeaponPickup {
  /** true = die Waffe liegt jetzt in einem Slot */
  ok: boolean;
  /** Slot, in den sie kam (-1 = nirgends) */
  slot: number;
  /** Grund, wenn es nicht geklappt hat */
  reason?: 'voll' | 'unbekannt';
}

/** Was beim Ablegen der aktiven Waffe zurueckkommt (fuer den Loot am Boden). */
export interface DroppedWeapon {
  /** Waffenart */
  id: WeaponId;
  /** Munition im Magazin zum Zeitpunkt des Ablegens */
  ammo: number;
  /** Reservemunition zum Zeitpunkt des Ablegens */
  reserve: number;
  /** Slot, aus dem sie kam */
  slot: number;
}

/**
 * WeaponInventory - fuenf Waffen-Slots plus die aktive Auswahl.
 *
 * Slot 0 startet mit der Spitzhacke, die Slots 1-4 nehmen Schusswaffen auf -
 * **dieselbe Waffe darf mehrfach liegen**, jede mit eigener Munition und
 * eigenem Nachladezustand. Der Slot ist damit die Identitaet der Waffe, nicht
 * ihre Art. Auch die Spitzhacke ist ablegbar ([G]): dann ist ihr Slot leer und
 * steht fuer Beute zur Verfuegung.
 *
 * Beim Spawn und nach jedem Respawn liegt **nur die Spitzhacke** im Gepaeck:
 * Schusswaffen kommen aus Truhen, festen Karten-Spawns oder von besiegten
 * Gegnern. Ist alles voll, bleibt eine neue Waffe liegen - oder man legt per
 * [G] die Waffe in der Hand ab und macht Platz.
 *
 * Der Raum fragt nur noch diese Klasse: "will dieser Spieler schiessen?" und
 * "welche Waffe hat er?". Munition und Nachladen bleiben hier gekapselt.
 */
export class WeaponInventory {
  private readonly slots: Array<BaseWeapon | null>;
  private activeIndex = 0;
  /** Munitions-Rucksack: 1.75 vergroessert jedes Magazin */
  private ammoMultiplier = 1;
  /**
   * Sichere Rueckfallwaffe fuer Lesezugriffe (`current`), wenn alle Slots leer
   * sind. Sie liegt **nicht** in den Slots und kann nicht schiessen - sobald
   * der letzte Slot leer ist, blockt `tryFire`.
   */
  private readonly fallback = new PickaxeWeapon();

  constructor() {
    this.slots = new Array<BaseWeapon | null>(WEAPON_SLOT_COUNT).fill(null);
    this.slots[0] = new PickaxeWeapon();
    // Start-Loadout: nur die Spitzhacke. Jede Schusswaffe muss gefunden werden.
  }

  // --- Slots --------------------------------------------------------------

  public get slotCount(): number {
    return WEAPON_SLOT_COUNT;
  }

  public get activeSlot(): number {
    return this.activeIndex;
  }

  /** Waffenart in einem Slot; `null` = leer. */
  public slotId(index: number): WeaponId | null {
    return this.slots[index]?.id ?? null;
  }

  /** Belegung aller Slots (fuer Schema, HUD und Tests). */
  public slotIds(): Array<WeaponId | null> {
    return this.slots.map((weapon) => weapon?.id ?? null);
  }

  /** Ist kein Platz mehr fuer eine weitere Waffe? */
  public isFull(): boolean {
    return this.slots.every((weapon) => weapon !== null);
  }

  /** Wie viele Slots sind noch frei? */
  public freeSlots(): number {
    return this.slots.reduce((count, weapon) => (weapon === null ? count + 1 : count), 0);
  }

  /** Hat der Spieler ueberhaupt eine Waffe in der Hand? */
  public get isEmpty(): boolean {
    return this.slots.every((weapon) => weapon === null);
  }

  /** Traegt der Spieler diese Waffe in irgendeinem Slot? */
  public has(id: WeaponId): boolean {
    return this.slots.some((weapon) => weapon?.id === id);
  }

  /** Erster Slot mit dieser Waffe (-1 = nicht vorhanden). */
  public slotOf(id: WeaponId): number {
    return this.slots.findIndex((weapon) => weapon?.id === id);
  }

  /** Bitmaske der getragenen Waffen (Schema, HUD-Graustufen, Tests). */
  public get mask(): number {
    let mask = 0;
    for (const weapon of this.slots) {
      if (!weapon) continue;
      mask |= WEAPON_UNLOCK_BITS[weapon.id] ?? 0;
    }
    return mask;
  }

  // --- Aktive Waffe -------------------------------------------------------

  public get current(): BaseWeapon {
    return this.slots[this.activeIndex] ?? this.slots[0] ?? this.fallback;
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

  // --- Wechseln -----------------------------------------------------------

  /**
   * Auf die erste Waffe dieser Art wechseln.
   * Gibt zurueck, ob sich wirklich etwas geaendert hat.
   */
  public switchTo(id: unknown, now: number): boolean {
    if (!isWeaponId(id)) return false;
    const index = this.slotOf(id);
    if (index < 0) return false;
    return this.switchToSlot(index, now);
  }

  /** Direkt auf einen Slot wechseln (HUD-Tasten 1-5). */
  public switchToSlot(index: number, now: number): boolean {
    if (!Number.isInteger(index) || index < 0 || index >= this.slots.length) return false;
    if (!this.slots[index]) return false;
    if (index === this.activeIndex) return false;

    this.activeIndex = index;
    this.current.update(now);
    return true;
  }

  /** Naechster belegter Slot in Richtung (Mausrad). */
  public cycleSlot(direction: 1 | -1, now: number): boolean {
    const count = this.slots.length;
    for (let step = 1; step <= count; step += 1) {
      const index = (((this.activeIndex + direction * step) % count) + count) % count;
      if (!this.slots[index]) continue;
      return this.switchToSlot(index, now);
    }
    return false;
  }

  // --- Aufnehmen ----------------------------------------------------------

  /**
   * Waffe aufheben: landet im ersten freien Slot.
   *
   * Bei vollen Slots bleibt die Waffe liegen (`ok: false, reason: 'voll'`) -
   * automatisch etwas wegwerfen waere ueberraschend. Dieselbe Waffe mehrfach
   * aufzunehmen ist ausdruecklich erlaubt und belegt dann einen zweiten Slot.
   *
   * `ammo`/`reserve` kommen von einer am Boden liegenden Waffe (per [G]
   * abgelegt): dann startet sie mit genau diesem Munitionsstand statt voll.
   */
  public pickup(id: WeaponId, now: number, ammo?: number, reserve?: number): WeaponPickup {
    if (!isWeaponId(id)) {
      return { ok: false, slot: -1, reason: 'unbekannt' };
    }

    // Jeder freie Slot zaehlt - auch Slot 0, denn die Spitzhacke ist ablegbar
    // und kann als Beute wieder aufgehoben werden.
    const free = this.slots.findIndex((weapon) => weapon === null);
    if (free < 0) return { ok: false, slot: -1, reason: 'voll' };

    const weapon = WeaponInventory.createWeapon(id);
    weapon.setAmmoMultiplier(this.ammoMultiplier);
    if (ammo !== undefined || reserve !== undefined) {
      weapon.setAmmoState(ammo ?? 0, reserve ?? 0);
    }
    this.slots[free] = weapon;
    this.activeIndex = free;
    weapon.update(now);
    return { ok: true, slot: free };
  }

  /**
   * Aktuelle Waffe wegwerfen ([G]).
   *
   * Auch die Spitzhacke (Slot 0) darf weg - dann bleibt der Spieler ohne
   * Waffe, bis er etwas aufhebt. Danach ist der Slot leer und die Auswahl
   * springt auf die naechste belegte Waffe (im Zweifel bleibt sie auf 0).
   * Zurueck kommen Art und Munitionsstand, damit der Raum daraus ein
   * `WeaponLoot` vor dem Spieler bauen kann.
   */
  public dropActive(now: number): DroppedWeapon | null {
    const weapon = this.slots[this.activeIndex];
    if (!weapon) return null;

    const dropped: DroppedWeapon = {
      id: weapon.id,
      ammo: weapon.ammo,
      reserve: weapon.reserve,
      slot: this.activeIndex,
    };

    this.slots[this.activeIndex] = null;
    // Zurueck auf die naechste belegte Waffe; gibt es keine, bleibt der Index
    // auf einem leeren Slot (die Hand ist dann leer).
    const next = this.slots.findIndex((entry) => entry !== null);
    this.activeIndex = next >= 0 ? next : this.activeIndex;
    this.current.update(now);
    return dropped;
  }

  // --- Schiessen und Nachladen -------------------------------------------

  /** Schuss mit der aktiven Waffe. */
  public tryFire(now: number, context: Omit<FireContext, 'weaponId'>): boolean {
    // Leere Hand: kein Schuss, kein Trockenklick
    if (this.isEmpty) return false;
    return this.current.tryFire(now, { ...context, weaponId: this.current.id });
  }

  /** Nachladen der aktiven Waffe. */
  public reload(now: number): boolean {
    if (this.isEmpty) return false;
    return this.current.reload(now);
  }

  /** Vorwaermen ohne Schuss (Minigun per Rechtsklick). */
  public setSpinHeld(held: boolean, now: number): void {
    this.current.setSpinHeld(held, now);
  }

  // --- Munition -----------------------------------------------------------

  /**
   * Rucksack-Multiplikator auf alle Waffen (Munitions-Rucksack: 1.75).
   * Gilt auch fuer Bots und fuer Waffen, die spaeter aufgenommen werden.
   */
  public setAmmoMultiplier(multiplier: number): void {
    this.ammoMultiplier = multiplier;
    for (const weapon of this.slots) weapon?.setAmmoMultiplier(multiplier);
  }

  /**
   * Munition fuer alle getragenen Waffen nachfuellen.
   *
   * Jeder Slot zaehlt einzeln: zwei Schrotflinten bekommen beide ihre Portion.
   */
  public addAmmo(amount: number): number {
    let added = 0;
    for (const weapon of this.slots) {
      if (!weapon || weapon.stats.infiniteAmmo) continue;
      added += weapon.addAmmo(amount);
    }
    return added;
  }

  /** Anteil der Magazingroesse aller getragenen Waffen (Munitionspaket). */
  public addAmmoFraction(fraction: number): number {
    let added = 0;
    for (const weapon of this.slots) {
      if (!weapon || weapon.stats.infiniteAmmo) continue;
      added += weapon.addAmmo(Math.ceil(weapon.maxReserve * Math.max(0, fraction)));
    }
    return added;
  }

  /** Ist in irgendeinem Slot noch Platz fuer Munition? */
  public hasAmmoRoom(): boolean {
    return this.slots.some(
      (weapon) => weapon !== null && !weapon.stats.infiniteAmmo && weapon.reserve < weapon.maxReserve
    );
  }

  // --- Zustand ------------------------------------------------------------

  /** Zyklisch aufrufen, damit Nachladevorgaenge abschliessen. */
  public update(now: number): void {
    for (const weapon of this.slots) weapon?.update(now);
  }

  /**
   * Loadout zuruecksetzen: nur die Spitzhacke, alle Waffen-Slots leer.
   *
   * Passiert beim Spawn, beim Respawn und bei einer neuen Runde - wer eben
   * gestorben ist, faengt wieder ohne Schusswaffe an und muss neu looten.
   */
  public reset(): void {
    for (let index = 1; index < this.slots.length; index += 1) this.slots[index] = null;
    this.slots[0] = new PickaxeWeapon();
    for (const weapon of this.slots) {
      weapon?.setAmmoMultiplier(this.ammoMultiplier);
      weapon?.reset();
    }
    this.activeIndex = 0;
  }

  /**
   * Test- und Bot-Loadout: genau diese Waffen in die Slots legen.
   *
   * Reihenfolge bleibt erhalten; mehr als `WEAPON_SLOT_COUNT - 1` Waffen
   * werden abgeschnitten. Die letzte Waffe wird aktiv.
   */
  public setLoadout(ids: readonly WeaponId[], active?: WeaponId): void {
    for (let index = 1; index < this.slots.length; index += 1) this.slots[index] = null;

    let slot = 1;
    for (const id of ids) {
      if (slot >= this.slots.length) break;
      if (!isWeaponId(id) || id === DEFAULT_WEAPON_ID) continue;
      const weapon = WeaponInventory.createWeapon(id);
      weapon.setAmmoMultiplier(this.ammoMultiplier);
      this.slots[slot] = weapon;
      slot += 1;
    }

    const activeIndex = active ? this.slotOf(active) : -1;
    this.activeIndex = activeIndex >= 0 ? activeIndex : Math.max(0, slot - 1);
  }

  /** Waffe in einem Slot auffuellen (Munition auf Anschlag). */
  public refillSlot(index: number): void {
    this.slots[index]?.reset();
  }

  /**
   * Waffe in einen Slot legen und dabei ersetzen, was dort lag.
   *
   * Nur fuer Test- und Bot-Loadouts gedacht - im Spiel wird nichts ersetzt,
   * solange ein Slot frei ist (`pickup`), und bei vollen Slots bleibt die
   * Waffe liegen.
   */
  public replaceSlot(index: number, id: WeaponId, now: number): boolean {
    if (!Number.isInteger(index) || index <= 0 || index >= this.slots.length) return false;
    if (!isWeaponId(id) || id === DEFAULT_WEAPON_ID) return false;

    const weapon = WeaponInventory.createWeapon(id);
    weapon.setAmmoMultiplier(this.ammoMultiplier);
    this.slots[index] = weapon;
    this.activeIndex = index;
    weapon.update(now);
    return true;
  }

  /** Waffe einer Art auffuellen (alle Slots dieser Art). */
  public refill(id: WeaponId): void {
    for (const weapon of this.slots) {
      if (weapon?.id === id) weapon.reset();
    }
  }

  /** Munition einer bestimmten Waffe (Tests, HUD-Anzeige). */
  public ammoOf(id: WeaponId): number {
    return this.slots[this.slotOf(id)]?.ammo ?? 0;
  }

  /** Reservemunition einer bestimmten Waffe (Tests, Auto-Switch). */
  public reserveOf(id: WeaponId): number {
    return this.slots[this.slotOf(id)]?.reserve ?? 0;
  }

  /** Hat diese Waffe noch Magazin oder Reserve? Spitzhacke immer. */
  public hasAmmo(id: WeaponId): boolean {
    return this.hasAmmoAt(this.slotOf(id));
  }

  /** Hat der Slot noch Magazin oder Reserve? */
  public hasAmmoAt(index: number): boolean {
    const weapon = this.slots[index];
    if (!weapon) return false;
    return weapon.stats.infiniteAmmo || weapon.ammo > 0 || weapon.reserve > 0;
  }

  /**
   * Slot fuer den automatischen Wechsel nach einem Trockenklick.
   *
   * Zuerst ein anderer Slot mit geladenem Magazin, dann einer mit Reserve,
   * sonst die immer verfuegbare Spitzhacke (Slot 0).
   */
  public fallbackSlot(): number {
    for (let index = 1; index < this.slots.length; index += 1) {
      if (index === this.activeIndex) continue;
      const weapon = this.slots[index];
      if (weapon && weapon.ammo > 0) return index;
    }

    for (let index = 1; index < this.slots.length; index += 1) {
      if (index === this.activeIndex) continue;
      const weapon = this.slots[index];
      if (weapon && weapon.reserve > 0) return index;
    }

    return 0;
  }

  private static createWeapon(id: WeaponId): BaseWeapon {
    switch (id) {
      case 'pickaxe':
        return new PickaxeWeapon();
      case 'shotgun':
        return new ShotgunWeapon();
      case 'blaster':
        return new BlasterWeapon();
      case 'lmg':
        return new LmgWeapon();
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
