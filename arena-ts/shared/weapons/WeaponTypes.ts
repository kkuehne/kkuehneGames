/**
 * Waffen-Definitionen - von Server und Client gemeinsam benutzt.
 *
 * Der Server rechnet mit diesen Werten (Schaden, Feuerrate, Munition), der Client
 * zeigt sie im HUD und begrenzt seine Klicks damit. Eine Änderung hier wirkt
 * überall.
 */

export type WeaponId = 'pistol' | 'shotgun' | 'blaster';

export interface WeaponStats {
  readonly id: WeaponId;
  /** Anzeigename im HUD */
  readonly name: string;
  /** Schaden pro Projektil */
  readonly damage: number;
  /** Mindestabstand zwischen zwei Schüssen in ms */
  readonly fireRateMs: number;
  /** Geschwindigkeit der Kugel in Einheiten/s */
  readonly projectileSpeed: number;
  /** Streuung als Radius im Bogenmaß (0 = präzise) */
  readonly spread: number;
  /** Wie viele Projektile pro Schuss entstehen */
  readonly projectilesPerShot: number;
  /** Schüsse pro Magazin */
  readonly magazineSize: number;
  /** Nachladezeit in ms */
  readonly reloadTimeMs: number;
  /** Kurzbeschreibung für HUD/Tooltip */
  readonly description: string;
}

export const WEAPONS: Readonly<Record<WeaponId, WeaponStats>> = {
  pistol: {
    id: 'pistol',
    name: 'Pistole',
    damage: 25,
    fireRateMs: 190,
    projectileSpeed: 34,
    spread: 0.012,
    projectilesPerShot: 1,
    magazineSize: 12,
    reloadTimeMs: 1200,
    description: 'Ausgewogen: 25 Schaden, präzise, 12 Schuss',
  },
  shotgun: {
    id: 'shotgun',
    name: 'Schrotflinte',
    damage: 16,
    fireRateMs: 750,
    projectileSpeed: 26,
    spread: 0.14,
    projectilesPerShot: 5,
    magazineSize: 6,
    reloadTimeMs: 1800,
    description: 'Nahkampf: 5 Projektile mit Streuung, langsam',
  },
  blaster: {
    id: 'blaster',
    name: 'Blaster',
    damage: 10,
    fireRateMs: 90,
    projectileSpeed: 46,
    spread: 0.035,
    projectilesPerShot: 1,
    magazineSize: 24,
    reloadTimeMs: 1000,
    description: 'Schnellfeuer: 24 Schuss, hohe Kadenz',
  },
};

/** Tastenbelegung 1, 2, 3 und Mausrad-Reihenfolge */
export const WEAPON_ORDER: readonly WeaponId[] = ['pistol', 'shotgun', 'blaster'];

export const DEFAULT_WEAPON_ID: WeaponId = 'pistol';

export function isWeaponId(value: unknown): value is WeaponId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(WEAPONS, value);
}

export function getWeaponStats(id: WeaponId): WeaponStats {
  return WEAPONS[id];
}

/** Nächste Waffe in der Reihenfolge (für Mausrad). */
export function nextWeaponId(current: WeaponId, direction: 1 | -1 = 1): WeaponId {
  const index = WEAPON_ORDER.indexOf(current);
  const next = (index + direction + WEAPON_ORDER.length) % WEAPON_ORDER.length;
  return WEAPON_ORDER[next] ?? DEFAULT_WEAPON_ID;
}
