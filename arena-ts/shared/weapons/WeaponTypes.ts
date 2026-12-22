/**
 * Waffen-Definitionen - von Server und Client gemeinsam benutzt.
 *
 * Der Server rechnet mit diesen Werten (Schaden, Feuerrate, Ballistik), der Client
 * zeigt sie im HUD, begrenzt seine Klicks damit und baut daraus die Optik.
 * Eine Aenderung hier wirkt ueberall.
 */

export type WeaponId =
  | 'pickaxe'
  | 'pistol'
  | 'shotgun'
  | 'blaster'
  | 'lmg'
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

export const WEAPONS: Readonly<Record<WeaponId, WeaponStats>> = {
  pickaxe: {
    id: 'pickaxe',
    name: 'Spitzhacke',
    damage: 35,
    fireRateMs: 450,
    projectileSpeed: 0,
    spread: 0,
    hipfireSpread: 0,
    projectilesPerShot: 0,
    pierce: 0,
    magazineSize: 1,
    reserveAmmo: 0,
    infiniteAmmo: true,
    melee: true,
    meleeRange: 2.6,
    structureDamage: 60,
    reloadTimeMs: 0,
    description: 'Nahkampf: 35 Spieler, 60 Bauwerke, unendlich',
    gravityScale: 0,
    acceleration: 0,
    maxSpeed: 0,
    damageFalloffStart: 0,
    damageFalloffEnd: 0,
    damageFalloffMin: 1,
    spinUpMs: 0,
    recoilKick: 0.6,
    moveSpeedMultiplier: 1.08,
    automatic: false,
    projectileKind: 'bullet',
    explosionRadius: 0,
    zoomFov: 0,
  },
  pistol: {
    id: 'pistol',
    name: 'Pistole',
    damage: 13,
    fireRateMs: 240,
    projectileSpeed: 55,
    spread: 0.018,
    hipfireSpread: 0,
    projectilesPerShot: 1,
    magazineSize: 12,
    reserveAmmo: 60,
    infiniteAmmo: false,
    melee: false,
    meleeRange: 0,
    structureDamage: 0,
    pierce: 0,
    reloadTimeMs: 1400,
    description: 'Notnagel: 13 Schaden, acht Treffer pro Abschuss',
    gravityScale: 0.45,
    acceleration: 0,
    maxSpeed: 0,
    damageFalloffStart: 14,
    damageFalloffEnd: 30,
    damageFalloffMin: 0.65,
    spinUpMs: 0,
    recoilKick: 1,
    moveSpeedMultiplier: 1,
    automatic: false,
    projectileKind: 'bullet',
    explosionRadius: 0,
    zoomFov: 0,
  },
  shotgun: {
    id: 'shotgun',
    name: 'Schrotflinte',
    damage: 12,
    fireRateMs: 900,
    projectileSpeed: 30,
    spread: 0.085,
    hipfireSpread: 0,
    projectilesPerShot: 12,
    pierce: 0,
    magazineSize: 6,
    reserveAmmo: 24,
    infiniteAmmo: false,
    melee: false,
    meleeRange: 0,
    structureDamage: 0,
    reloadTimeMs: 1800,
    description: 'Nahkampf: 12 Schrote, unter 5 m toedlich, ab 16 m wirkungslos',
    gravityScale: 1.8,
    acceleration: 0,
    maxSpeed: 0,
    damageFalloffStart: 5,
    damageFalloffEnd: 16,
    damageFalloffMin: 0.15,
    spinUpMs: 0,
    recoilKick: 3.4,
    moveSpeedMultiplier: 1.06,
    automatic: false,
    projectileKind: 'pellet',
    explosionRadius: 0,
    zoomFov: 0,
  },
  blaster: {
    id: 'blaster',
    name: 'Blaster',
    damage: 12,
    fireRateMs: 100,
    projectileSpeed: 46,
    spread: 0.035,
    hipfireSpread: 0,
    projectilesPerShot: 1,
    magazineSize: 24,
    reserveAmmo: 120,
    infiniteAmmo: false,
    melee: false,
    meleeRange: 0,
    structureDamage: 0,
    pierce: 0,
    reloadTimeMs: 1000,
    description: 'Schnellfeuer: 24 Schuss, hohe Kadenz',
    gravityScale: 0,
    acceleration: 0,
    maxSpeed: 0,
    damageFalloffStart: 0,
    damageFalloffEnd: 0,
    damageFalloffMin: 1,
    spinUpMs: 0,
    recoilKick: 0.4,
    moveSpeedMultiplier: 1.02,
    automatic: true,
    projectileKind: 'plasma',
    explosionRadius: 0,
    zoomFov: 0,
  },
  lmg: {
    id: 'lmg',
    name: 'Maschinengewehr',
    damage: 15,
    // 145 ms: schnelles Dauerfeuer, deutlich langsamer als der Blaster
    fireRateMs: 145,
    projectileSpeed: 82,
    spread: 0.032,
    hipfireSpread: 0,
    projectilesPerShot: 1,
    pierce: 0,
    magazineSize: 50,
    reserveAmmo: 150,
    infiniteAmmo: false,
    melee: false,
    meleeRange: 0,
    structureDamage: 0,
    reloadTimeMs: 2600,
    description: 'Dauerfeuer: 15 Schaden, 50-Schuss-Gurt, leichtes Visier',
    gravityScale: 0.35,
    acceleration: 0,
    maxSpeed: 0,
    damageFalloffStart: 34,
    damageFalloffEnd: 64,
    damageFalloffMin: 0.7,
    // Kein Anlauf: das MG ist sofort feuerbereit
    spinUpMs: 0,
    recoilKick: 1.1,
    moveSpeedMultiplier: 0.94,
    automatic: true,
    projectileKind: 'bullet',
    explosionRadius: 0,
    zoomFov: 52,
  },
  sniper: {
    id: 'sniper',
    name: 'Scharfschuetze',
    damage: 105,
    fireRateMs: 1450,
    projectileSpeed: 120,
    spread: 0.001,
    hipfireSpread: 0.045,
    projectilesPerShot: 1,
    magazineSize: 5,
    reserveAmmo: 20,
    infiniteAmmo: false,
    melee: false,
    meleeRange: 0,
    structureDamage: 0,
    pierce: 0,
    reloadTimeMs: 2400,
    description: 'Aufgelegt One-Shot (105), freihaendig 65 und mehr Streuung',
    gravityScale: 1.1,
    acceleration: 0,
    maxSpeed: 120,
    damageFalloffStart: 55,
    damageFalloffEnd: 110,
    damageFalloffMin: 0.85,
    spinUpMs: 0,
    recoilKick: 7,
    moveSpeedMultiplier: 0.8,
    automatic: false,
    projectileKind: 'tracer',
    explosionRadius: 0,
    zoomFov: 28,
  },
  minigun: {
    id: 'minigun',
    name: 'Minigun',
    damage: 9,
    fireRateMs: 55,
    projectileSpeed: 80,
    spread: 0.04,
    hipfireSpread: 0,
    projectilesPerShot: 1,
    magazineSize: 200,
    reserveAmmo: 400,
    infiniteAmmo: false,
    melee: false,
    meleeRange: 0,
    structureDamage: 0,
    pierce: 1,
    reloadTimeMs: 3000,
    description: 'Trommelfeuer: 18 Schuss/s mit Durchschlag, 450 ms Anlauf',
    gravityScale: 0.3,
    acceleration: 0,
    maxSpeed: 80,
    damageFalloffStart: 35,
    damageFalloffEnd: 65,
    damageFalloffMin: 0.6,
    spinUpMs: 450,
    recoilKick: 0.5,
    moveSpeedMultiplier: 0.72,
    automatic: true,
    projectileKind: 'plasma',
    explosionRadius: 0,
    zoomFov: 0,
  },
  rocket: {
    id: 'rocket',
    name: 'Raketenwerfer',
    damage: 125,
    fireRateMs: 1600,
    projectileSpeed: 20,
    spread: 0.008,
    hipfireSpread: 0,
    projectilesPerShot: 1,
    magazineSize: 3,
    reserveAmmo: 9,
    infiniteAmmo: false,
    melee: false,
    meleeRange: 0,
    structureDamage: 0,
    pierce: 0,
    reloadTimeMs: 2800,
    description: 'Ein Treffer toetet: 125 Schaden, Explosion mit 5,5 m Radius',
    gravityScale: 0.6,
    acceleration: 55,
    maxSpeed: 60,
    damageFalloffStart: 0,
    damageFalloffEnd: 0,
    damageFalloffMin: 1,
    spinUpMs: 0,
    recoilKick: 6,
    moveSpeedMultiplier: 0.72,
    automatic: false,
    projectileKind: 'rocket',
    explosionRadius: 5.5,
    zoomFov: 0,
  },
};

/** Tastenbelegung 1..7 und Mausrad-Reihenfolge: Spitzhacke zuerst. */
export const WEAPON_ORDER: readonly WeaponId[] = [
  'pickaxe',
  'pistol',
  'shotgun',
  'blaster',
  'lmg',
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
