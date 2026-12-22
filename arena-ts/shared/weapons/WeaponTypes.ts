/**
 * Waffen-Definitionen - von Server und Client gemeinsam benutzt.
 *
 * Der Typ steht hier, die Werte liegen in `WeaponCatalog.ts` (die Tabelle ist
 * ausgelagert, damit diese Datei unter der 400-Zeilen-Grenze bleibt). Server
 * (Schaden, Feuerrate, Ballistik) und Client (HUD, Optik) lesen dieselben
 * Zahlen; eine Aenderung wirkt ueberall.
 */

export type WeaponId =
  | 'pickaxe'
  | 'pistol'
  | 'shotgun'
  | 'blaster'
  | 'lmg'
  | 'flamethrower'
  | 'sniper'
  | 'minigun'
  | 'rocket';

/** Aussehen und Flugverhalten eines Projektils im Client. */
/**
 * `shuriken` gehoert keinem Waffen-Loot: der Neon-Wurfstern ist der
 * Spezialangriff des Cyber (Taste Q) und traegt keine Munition.
 */
export type ProjectileKind = 'bullet' | 'pellet' | 'plasma' | 'tracer' | 'rocket' | 'shuriken';

const PROJECTILE_KINDS: readonly ProjectileKind[] = [
  'bullet',
  'pellet',
  'plasma',
  'tracer',
  'rocket',
  'shuriken',
];

export function isProjectileKind(value: unknown): value is ProjectileKind {
  return typeof value === 'string' && (PROJECTILE_KINDS as readonly string[]).includes(value);
}

export interface WeaponStats {
  readonly id: WeaponId;
  /** Anzeigename im HUD */
  readonly name: string;
  /** Schaden pro Projektil (vor Abfall auf Distanz) */
  readonly damage: number;
  /** Mindestabstand zwischen zwei Schuessen in ms */
  readonly fireRateMs: number;
  /** Startgeschwindigkeit der Kugel in Einheiten/s */
  readonly projectileSpeed: number;
  /** Streuung als Radius im Bogenmass (0 = praezise) */
  readonly spread: number;
  /** Streuung ohne Zielfernrohr (0 = gleiche Streuung wie mit Scope) */
  readonly hipfireSpread: number;
  /** Wie viele Projektile pro Schuss entstehen */
  readonly projectilesPerShot: number;
  /** Durch wie viele Bauteile ein Projektil fliegt (0 = bleibt stecken) */
  readonly pierce: number;
  /** Schuesse pro Magazin */
  readonly magazineSize: number;
  /** Maximale Reservemunition ausserhalb des Magazins */
  readonly reserveAmmo: number;
  /** true = unendlich Munition (Nahkampf-Spitzhacke) */
  readonly infiniteAmmo: boolean;
  /** true = Nahkampfwaffe ohne Projektil */
  readonly melee: boolean;
  /** Nahkampf-Reichweite in Metern (0 bei Schusswaffen) */
  readonly meleeRange: number;
  /** Schaden gegen Bauteile/Truhen im Nahkampf (0 = normaler Waffenschaden) */
  readonly structureDamage: number;
  /** Nachladezeit in ms */
  readonly reloadTimeMs: number;
  /** Kurzbeschreibung fuer HUD/Tooltip */
  readonly description: string;

  // --- Ballistik --------------------------------------------------------
  /** Anteil der Erdanziehung auf das Projektil (0 = fliegt gerade) */
  readonly gravityScale: number;
  /** Beschleunigung entlang der Flugrichtung in Einheiten/s² (Rakete) */
  readonly acceleration: number;
  /** Hoechstgeschwindigkeit; 0 = unbegrenzt */
  readonly maxSpeed: number;
  /** Ab dieser Distanz (m) sinkt der Schaden */
  readonly damageFalloffStart: number;
  /** Ab dieser Distanz (m) gilt der Mindestschaden */
  readonly damageFalloffEnd: number;
  /** Restmultiplikator am Ende des Abfalls (1 = kein Abfall) */
  readonly damageFalloffMin: number;

  // --- Gefuehl ----------------------------------------------------------
  /** Anlaufzeit in ms, bevor die Waffe schiesst (Minigun) */
  readonly spinUpMs: number;
  /** Kamera-Rueckstoss pro Schuss in Grad */
  readonly recoilKick: number;
  /** Multiplikator auf das Lauftempo, solange die Waffe getragen wird */
  readonly moveSpeedMultiplier: number;
  /** true = Dauerfeuer bei gehaltenem Abzug */
  readonly automatic: boolean;

  // --- Optik / Wirkung --------------------------------------------------
  readonly projectileKind: ProjectileKind;
  /** Radius der Explosion in m (0 = keine Explosion) */
  readonly explosionRadius: number;
  /** Zielfernrohr-Blickfeld in Grad (0 = kein Zoom) */
  readonly zoomFov: number;
}

import { WEAPONS } from './WeaponCatalog.ts';

export { WEAPONS } from './WeaponCatalog.ts';

/** Tastenbelegung 1..7 und Mausrad-Reihenfolge: Spitzhacke zuerst. */
export const WEAPON_ORDER: readonly WeaponId[] = [
  'pickaxe',
  'pistol',
  'shotgun',
  'blaster',
  'lmg',
  'flamethrower',
  'sniper',
  'minigun',
  'rocket',
];

/**
 * So viele Waffen-Slots hat ein Spieler.
 *
 * Fuenf Slots: Slot 1 startet mit der Spitzhacke, die Slots 2-5 nehmen
 * Schusswaffen auf. Dieselbe Waffe darf mehrfach in den Slots liegen - jede
 * mit eigener Munition. Auch die Spitzhacke laesst sich ablegen ([G]); dann
 * ist der Slot leer und kann neu gefuellt werden.
 */
export const WEAPON_SLOT_COUNT = 5;

/** Waffen, die in einen Slot wandern koennen (alles ausser der Spitzhacke). */
export const CARRY_WEAPONS: readonly WeaponId[] = [
  'pistol',
  'shotgun',
  'blaster',
  'lmg',
  'flamethrower',
  'sniper',
  'minigun',
  'rocket',
];

/** Kurze Anzeigenamen fuer die Waffen-Slots im HUD. */
export const WEAPON_SHORT_NAMES: Readonly<Record<WeaponId, string>> = {
  pickaxe: 'Hacke',
  pistol: 'Pistole',
  shotgun: 'Schrot',
  blaster: 'Blaster',
  lmg: 'MG',
  flamethrower: 'Flamme',
  sniper: 'Sniper',
  minigun: 'Minigun',
  rocket: 'Rakete',
};

export const DEFAULT_WEAPON_ID: WeaponId = 'pickaxe';

export function isWeaponId(value: unknown): value is WeaponId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(WEAPONS, value);
}

export function getWeaponStats(id: WeaponId): WeaponStats {
  return WEAPONS[id];
}

/** Naechste Waffe in der Reihenfolge (fuer Mausrad). */
export function nextWeaponId(current: WeaponId, direction: 1 | -1 = 1): WeaponId {
  const index = WEAPON_ORDER.indexOf(current);
  const next = (index + direction + WEAPON_ORDER.length) % WEAPON_ORDER.length;
  return WEAPON_ORDER[next] ?? DEFAULT_WEAPON_ID;
}

/**
 * Schadensmultiplikator nach Flugdistanz.
 *
 * Bis `start` voll, danach linear bis `end` auf `min`. Ist `end <= start`,
 * gibt es keinen Abfall (Blaster, Rakete).
 */
export function damageFalloffFactor(
  distance: number,
  start: number,
  end: number,
  min: number
): number {
  if (end <= start) return 1;
  if (!Number.isFinite(distance) || distance <= start) return 1;
  if (distance >= end) return min;

  const t = (distance - start) / (end - start);
  return 1 + (min - 1) * t;
}
