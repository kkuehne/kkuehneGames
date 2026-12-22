import type { WeaponId } from '../weapons/WeaponTypes';

/**
 * Loot-System: Typen, Seltenheiten, Farben und Freischalt-Bits.
 *
 * Die Werte liegen in `shared/`, weil Server (Spielregeln) und Client (Optik,
 * HUD) dieselben Zahlen brauchen. Alles hier ist konstant und ohne Zustand -
 * die eigentlichen Items leben auf dem Server.
 */

/** Was beim Aufheben passiert. */
export type LootType = 'health' | 'shield' | 'weapon' | 'ammo';

/** Seltenheit bestimmt Farbe, Glow und Wertigkeit. */
export type LootRarity = 'common' | 'rare' | 'epic' | 'legendary';

export interface LootRarityStyle {
  /** Farbe als Hex-Zahl (Three.js) */
  readonly color: number;
  /** Farbe als CSS-String (HUD, Benachrichtigung) */
  readonly css: string;
  readonly label: string;
  /** Staerke des Leuchtens am Bodenring */
  readonly glow: number;
}

export const LOOT_RARITIES: Readonly<Record<LootRarity, LootRarityStyle>> = {
  common: { color: 0x9ca3af, css: '#9ca3af', label: 'Gewöhnlich', glow: 0.35 },
  rare: { color: 0x38bdf8, css: '#38bdf8', label: 'Selten', glow: 0.6 },
  epic: { color: 0xa855f7, css: '#a855f7', label: 'Episch', glow: 0.85 },
  legendary: { color: 0xfbbf24, css: '#fbbf24', label: 'Legendär', glow: 1.1 },
};

export const LOOT_RARITY_ORDER: readonly LootRarity[] = ['common', 'rare', 'epic', 'legendary'];

export function isLootRarity(value: unknown): value is LootRarity {
  return typeof value === 'string' && LOOT_RARITY_ORDER.includes(value as LootRarity);
}

export function rarityStyle(rarity: LootRarity): LootRarityStyle {
  return LOOT_RARITIES[rarity] ?? LOOT_RARITIES.common;
}

// --- Waffen als Loot ------------------------------------------------------

/** Welche Seltenheit eine Waffe beim Drop hat. */
export const WEAPON_RARITY: Readonly<Record<WeaponId, LootRarity>> = {
  pickaxe: 'common',
  pistol: 'common',
  shotgun: 'common',
  blaster: 'rare',
  lmg: 'epic',
  flamethrower: 'rare',
  sniper: 'epic',
  minigun: 'epic',
  rocket: 'legendary',
};

/**
 * Freischalt-Bits im Spieler-Schema.
 *
 * Ein Zahlenfeld statt einer Liste: Colyseus synchronisiert Zahlen ohne
 * Array-Mutationen, und ein Bitvergleich ist billig.
 */
export const WEAPON_UNLOCK_BITS: Readonly<Record<WeaponId, number>> = {
  pickaxe: 64,
  pistol: 1,
  shotgun: 2,
  blaster: 4,
  sniper: 8,
  minigun: 16,
  rocket: 32,
  lmg: 128,
  flamethrower: 256,
};

/**
 * Beim Spawn frei: nur die Spitzhacke.
 *
 * Jede Schusswaffe (auch Pistole und Schrotflinte) kommt aus Truhen, festen
 * Waffen-Spawns oder von besiegten Gegnern.
 */
export const STARTER_WEAPON_MASK = WEAPON_UNLOCK_BITS.pickaxe;

/** Alles frei (Bots und Testfaelle). */
export const ALL_WEAPON_MASK = 511;

export function isWeaponUnlocked(mask: number, id: WeaponId): boolean {
  return (mask & (WEAPON_UNLOCK_BITS[id] ?? 0)) !== 0;
}

export function unlockWeapon(mask: number, id: WeaponId): number {
  return mask | (WEAPON_UNLOCK_BITS[id] ?? 0);
}

/**
 * Waffen, die aus Truhen kommen koennen.
 *
 * Bewusst **alle** Schusswaffen: seit dem Start mit nur der Spitzhacke ist die
 * Truhe der Hauptweg zu einer Waffe. Pistole und Schrotflinte bleiben haeufig
 * (jede Truhe wuerfelt), die dicken Waffen sind seltener zu finden, weil sie
 * zusaetzlich an festen Spawns stehen.
 */
export type ChestWeaponId = Exclude<WeaponId, 'pickaxe'>;

export const CHEST_WEAPONS: readonly ChestWeaponId[] = [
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
 * Gewichte der Truhen-Waffen.
 *
 * Jede Truhe wuerfelt ihre Waffe selbst. Haeufige Waffen (Pistole, Schrot)
 * kommen oefter, die dicken Waffen seltener - ohne feste Plaetze auf der Karte.
 * Die Summe ist bewusst frei waehlbar; `rollChestWeapon` normiert sie.
 */
export const CHEST_WEAPON_WEIGHTS: Readonly<Record<ChestWeaponId, number>> = {
  pistol: 24,
  shotgun: 22,
  blaster: 18,
  lmg: 12,
  flamethrower: 14,
  sniper: 10,
  minigun: 8,
  rocket: 6,
};

/**
 * Zufaellige Waffe fuer eine Truhe.
 *
 * `random` ist injizierbar, damit Tests mit einem festen Zufallsgenerator
 * reproduzierbar pruefen koennen. Ohne Argument gilt `Math.random`.
 */
export function rollChestWeapon(random: () => number = Math.random): ChestWeaponId {
  const entries = CHEST_WEAPONS.map((id) => ({ id, weight: CHEST_WEAPON_WEIGHTS[id] }));
  const total = entries.reduce((sum, entry) => sum + entry.weight, 0);
  let roll = Math.max(0, Math.min(0.999999, random())) * total;

  for (const entry of entries) {
    if (roll < entry.weight) return entry.id;
    roll -= entry.weight;
  }

  return entries[entries.length - 1]?.id ?? 'pistol';
}

// --- Zahlen ---------------------------------------------------------------

export const LOOT = {
  /** So nah muss man an einem Item stehen, um es aufzuheben (m) */
  pickupRadius: 1.3,
  /** So nah fuer die E-Taste an einer Truhe (m) */
  chestInteractRadius: 2.5,
  /** Truhe schliesst sich wieder und bekommt neuen Loot (ms) */
  chestRespawnMs: 35_000,
  /** Wie viele Drops eine Truhe ausspuckt (Schild, Munition, hoechstens eine Waffe) */
  chestDropsMin: 2,
  chestDropsMax: 3,
  /** Lebenspunkte eines Gesundheitstropfens */
  healthAmount: 40,
  /** Schildpunkte eines Schildtropfens */
  shieldAmount: 50,
  /** Maximaler Schild */
  shieldMax: 100,
  /** Lebensdauer eines temporaeren Drops (ms) */
  itemLifetimeMs: 30_000,
  /** Ab diesem Abstand (m) faellt ein Item zu Boden (Anzeige-Y) */
  hoverHeight: 0.9,
  /** Truhe oeffnet sich, wenn sie so viel Schaden bekommt */
  chestHitPoints: 30,
  /**
   * Mindestabstand (m) zwischen zwei Waffen-Ankern auf der Karte.
   *
   * Die Anker halten die Freiflaechen frei und markieren die frueheren
   * High-Ground-Plaetze; Waffen selbst kommen zufaellig aus den Truhen.
   */
  weaponSourceSpacing: 26,
  /**
   * Ab diesem Abstand (m) gilt eine Truhe als "neben einem Waffen-Anker".
   *
   * Die Markierung `weaponFree` bleibt als Karten-Info erhalten; fuer den
   * Loot ist sie ohne Bedeutung, weil jede Truhe ihre Waffe zufaellig wuerfelt.
   */
  weaponChestSpacing: 12,
  /** Kein zweiter Waffen-Loot innerhalb dieses Umkreises (m) */
  weaponItemSpacing: 6,
  /** So weit vor dem Spieler landet eine per [G] abgelegte Waffe (m) */
  weaponDropDistance: 1.5,
} as const;

/**
 * Munitionskisten.
 *
 * Sie liegen fest auf der Karte (nicht in Truhen, die werfen eigene ab) und
 * geben `baseAmount` Schuss je Waffe. Der Munitions-Rucksack nimmt 100 %,
 * alle anderen 35 % - dieselbe Kiste ist damit fuer ihn doppelt so viel wert.
 */
export const AMMO_CRATE = {
  /** Schuss je Waffe und Kiste vor dem Rucksack-Multiplikator */
  baseAmount: 8,
  /** Etwas grosszuegiger als Loot, weil man darueber laeuft */
  pickupRadius: 1.6,
  /** Nachschub am selben Platz (ms) */
  respawnMs: 24_000,
  /** Wie viele feste Kisten die Karte bekommt */
  sitesPerMap: 12,
} as const;

/**
 * Kleines Munitionspaket, das Eliminierte fallen lassen.
 *
 * Absichtlich weniger als eine feste Kiste: nach einem langen Feuergefecht
 * gibt es Nachschub, aber kein unbegrenztes Dauerfeuer.
 */
export const KILL_AMMO_DROP = {
  baseAmount: 5,
  /** Kurze Sperre, damit der Schuetze nicht sofort im eigenen Drop steht */
  armDelayMs: 450,
  lifetimeMs: 22_000,
} as const;
