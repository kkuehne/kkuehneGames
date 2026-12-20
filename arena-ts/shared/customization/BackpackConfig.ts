/**
 * BackpackConfig - die vier Rucksaecke als feste Wahl im Startmenue.
 *
 * Ein Rucksack ist **keine** Beute: er wird vor dem Beitritt gewaehlt und gilt
 * fuer die ganze Runde. Deshalb steht hier alles, was Server (Munition,
 * Bau-HP, Heilung, Fallschaden) und Client (Modelle, HUD, Cooldowns) ueber
 * einen Rucksack wissen muessen - an einer Stelle, ohne Three.js und ohne
 * Colyseus.
 *
 * Die Datei enthaelt bewusst nur Zahlen und reine Funktionen: `pnpm test:backpack`
 * prueft damit Multiplikatoren, Abklingzeiten und die Team-Faehigkeiten ohne
 * Server und ohne Browser.
 */

export type BackpackId = 'ammo_pack' | 'builder_pack' | 'medic_pack' | 'glider_pack';

/** Was die F-Taste mit diesem Rucksack ausloest. */
export type BackpackAbilityKind = 'drop_ammo' | 'drop_build' | 'heal' | 'passive_glider';

/** Was ein abgeworfenes Paket ist. */
export type PackDropKind = 'ammo' | 'build';

export const BACKPACK_IDS: readonly BackpackId[] = [
  'ammo_pack',
  'builder_pack',
  'medic_pack',
  'glider_pack',
];

export interface BackpackAbilityDefinition {
  readonly kind: BackpackAbilityKind;
  /** Taste im Spiel */
  readonly key: 'F';
  readonly label: string;
  /** Volle Abklingzeit nach einem Einsatz (ms) */
  readonly cooldownMs: number;
  /**
   * Kuerzere Abklingzeit, wenn die Faehigkeit niemanden im Team erreicht hat
   * und nur auf den Traeger selbst wirkt (Sani: Selbst-Heilimpuls).
   */
  readonly fallbackCooldownMs: number;
  /** Reiner Passiv-Rucksack - F hat keine aktive Wirkung. */
  readonly passiveOnly: boolean;
}

export interface SelfHealDefinition {
  /** Lebenspunkte pro Sekunde */
  readonly hpPerSecond: number;
  /** Obergrenze der langsamen Selbstheilung */
  readonly cap: number;
  /** So lange darf kein Schaden kommen, bevor die Heilung startet (ms) */
  readonly delayMs: number;
}

export interface BackpackDefinition {
  readonly id: BackpackId;
  /** Anzeigename im Startmenue und HUD */
  readonly name: string;
  /** Kurzform fuer den Chip im Startmenue */
  readonly short: string;
  /** Ein Satz zur Rolle */
  readonly hint: string;
  /** Kurzzeile fuer das HUD: was der Rucksack passiv tut */
  readonly passive: string;
  /** Farbe des 3D-Modells, der Team-Kisten und des HUD-Balkens */
  readonly color: number;
  readonly css: string;

  // --- Passiv -----------------------------------------------------------
  /** Magazingroesse aller Waffen (1 = unveraendert) */
  readonly maxAmmoMultiplier: number;
  /** Anteil, den Munitionskisten fuer diesen Traeger liefern (1 = voll) */
  readonly ammoPickupMultiplier: number;
  /** Zusatz-HP fuer eigene Waende/Boeden/Rampen (1 = unveraendert) */
  readonly structureHpMultiplier: number;
  /** Zusaetzliche Bau-Reichweite in Metern */
  readonly buildReachBonus: number;
  /** Wirkung von Health- und Shield-Loot (1 = unveraendert) */
  readonly healMultiplier: number;
  /** Langsame Selbstheilung (nur Sani) */
  readonly selfHeal: SelfHealDefinition | null;
  /** Oeffnet im freien Fall einen 3D-Gleitschirm (nur Paragleiter) */
  readonly hasGlider: boolean;

  readonly ability: BackpackAbilityDefinition;
}

/**
 * Munitions-Rucksack: 175 % Magazin und volle Munitionskisten, dafuer kein
 * Bau-, Heilungs- oder Gleit-Bonus. Sein Wurf versorgt das ganze Team.
 */
const AMMO_ABILITY: BackpackAbilityDefinition = {
  kind: 'drop_ammo',
  key: 'F',
  label: 'Team-Munitionspaket',
  cooldownMs: 22_000,
  fallbackCooldownMs: 22_000,
  passiveOnly: false,
};

const BUILDER_ABILITY: BackpackAbilityDefinition = {
  kind: 'drop_build',
  key: 'F',
  label: 'Team-Baupaket',
  cooldownMs: 22_000,
  fallbackCooldownMs: 22_000,
  passiveOnly: false,
};

const MEDIC_ABILITY: BackpackAbilityDefinition = {
  kind: 'heal',
  key: 'F',
  label: 'Teamkamerad heilen',
  cooldownMs: 25_000,
  fallbackCooldownMs: 14_000,
  passiveOnly: false,
};

const GLIDER_ABILITY: BackpackAbilityDefinition = {
  kind: 'passive_glider',
  key: 'F',
  label: 'Gleitschirm (Leertaste im Fall)',
  cooldownMs: 0,
  fallbackCooldownMs: 0,
  passiveOnly: true,
};

export const BACKPACKS: Readonly<Record<BackpackId, BackpackDefinition>> = {
  ammo_pack: {
    id: 'ammo_pack',
    name: 'Munitions-Rucksack',
    short: 'Munition',
    hint: '175 % Magazin · volle Munitionskisten · [F] Team-Munitionspaket',
    passive: '175 % Magazin · Munitionskisten 100 %',
    color: 0xffb347,
    css: '#ffb347',
    maxAmmoMultiplier: 1.75,
    ammoPickupMultiplier: 1,
    structureHpMultiplier: 1,
    buildReachBonus: 0,
    healMultiplier: 1,
    selfHeal: null,
    hasGlider: false,
    ability: AMMO_ABILITY,
  },
  builder_pack: {
    id: 'builder_pack',
    name: 'Bau-Rucksack',
    short: 'Bau',
    hint: '+30 % HP auf eigene Bauteile · +2 m Reichweite · [F] Team-Baupaket',
    passive: '+30 % Bauteil-HP · +2 m Reichweite · Munition 35 %',
    color: 0x7dff9a,
    css: '#7dff9a',
    maxAmmoMultiplier: 1,
    ammoPickupMultiplier: 0.35,
    structureHpMultiplier: 1.3,
    buildReachBonus: 2,
    healMultiplier: 1,
    selfHeal: null,
    hasGlider: false,
    ability: BUILDER_ABILITY,
  },
  medic_pack: {
    id: 'medic_pack',
    name: 'Sani-Rucksack',
    short: 'Sani',
    hint: '+40 % Loot-Heilung · Selbstheilung bis 50 HP · [F] Team-Heilung',
    passive: '+40 % Loot-Heilung · +3 HP/s bis 50 HP',
    color: 0x7dd3fc,
    css: '#7dd3fc',
    maxAmmoMultiplier: 1,
    ammoPickupMultiplier: 0.35,
    structureHpMultiplier: 1,
    buildReachBonus: 0,
    healMultiplier: 1.4,
    selfHeal: { hpPerSecond: 3, cap: 50, delayMs: 6000 },
    hasGlider: false,
    ability: MEDIC_ABILITY,
  },
  glider_pack: {
    id: 'glider_pack',
    name: 'Paragleiter-Rucksack',
    short: 'Gleiter',
    hint: 'Leertaste im Fall: Gleitschirm · Team-Bonus 11 m sichere Fallhoehe',
    passive: 'Leertaste im Fall: Gleitschirm · Team 11 m sicher',
    color: 0xc4a2ff,
    css: '#c4a2ff',
    maxAmmoMultiplier: 1,
    ammoPickupMultiplier: 0.35,
    structureHpMultiplier: 1,
    buildReachBonus: 0,
    healMultiplier: 1,
    selfHeal: null,
    hasGlider: true,
    ability: GLIDER_ABILITY,
  },
};

/** Standard-Rucksack (auch fuer alte Clients und Bots ohne Angabe). */
export const DEFAULT_BACKPACK_ID: BackpackId = 'ammo_pack';

/**
 * Abgeworfene Team-Pakete.
 *
 * Ein Spieler hat hoechstens **ein** aktives Paket: wer ein neues wirft,
 * laesst das alte verschwinden. So bleibt die Welt uebersichtlich und die
 * Faehigkeit ist eine taktische Entscheidung, kein Dauerregen.
 */
export const PACK_DROP = {
  /** Lebensdauer eines Pakets in ms */
  lifetimeMs: 30_000,
  /** Aufsammel-Radius in Metern */
  radius: 1.9,
  /** So weit vor dem Werfer landet das Paket */
  forwardDistance: 1.4,
  /** Hoechstens ein aktives Paket je Spieler */
  maxActivePerPlayer: 1,
  /** Kurze Sperre nach dem Werfen (ms) - niemand hebt es im selben Moment auf */
  armDelayMs: 700,
  /** Munitionspaket: Anteil der Magazingroesse aller Waffen */
  ammoFraction: 0.5,
  /** Baupaket: Dauer des Buffs */
  buildBuffMs: 15_000,
  /** Baupaket: zusaetzliche Bauteil-HP waehrend des Buffs */
  buildBuffHpBonus: 0.3,
  /** Baupaket: Faktor auf den Bau-Takt (0.55 = 45 % schneller) */
  buildBuffCooldownScale: 0.55,
} as const;

/** Sani-Faehigkeit. */
export const MEDIC_HEAL = {
  /** Heilung an einem Teamkameraden */
  allyAmount: 35,
  /** Radius um den Sani */
  allyRadius: 5,
  /** Selbst-Heilimpuls, wenn niemand in Reichweite ist */
  selfAmount: 20,
} as const;

/** Paragleiter. */
export const GLIDER = {
  /** Sinkrate mit offenem Schirm (m/s) */
  sinkRate: 3.5,
  /** Tempo-Multiplikator in der Luft */
  speedMultiplier: 1.25,
  /** Mindest-Fallstrecke, bevor der Schirm aufgeht (m) */
  minFallHeight: 3.5,
  /** Wiederbereitschaft nach einer Landung (ms) */
  rearmMs: 3000,
  /** Sichere Fallhoehe, solange ein Teamkamerad einen Gleiter traegt (m) */
  teamSafeFallHeight: 11,
  /** Restlicher Fallschaden bei aktivem Team-Gleiter */
  teamDamageScale: 0.5,
} as const;

/** Normaler Bau-Takt in ms (das Baupaket verkuerzt ihn). */
export const BUILD_INTERVAL_MS = 180;

export function isBackpackId(value: unknown): value is BackpackId {
  return typeof value === 'string' && (BACKPACK_IDS as readonly string[]).includes(value);
}

/** Rucksack aus einer Nachricht/URL lesen - Unbekanntes wird zum Standard. */
export function normalizeBackpackId(
  value: unknown,
  fallback: BackpackId = DEFAULT_BACKPACK_ID
): BackpackId {
  return isBackpackId(value) ? value : fallback;
}

export function backpackDefinition(id: unknown): BackpackDefinition {
  return BACKPACKS[normalizeBackpackId(id)];
}

/**
 * Munition aus einer Kiste fuer diesen Rucksack.
 *
 * `baseAmount` ist der Wert der Kiste; der Munitions-Rucksack nimmt 100 %,
 * alle anderen 35 %. Gerundet wird kaufmaennisch - 8 * 0.35 = 3.
 */
export function ammoPickupAmount(backpackId: unknown, baseAmount: number): number {
  const multiplier = backpackDefinition(backpackId).ammoPickupMultiplier;
  return Math.max(0, Math.round(Math.max(0, baseAmount) * multiplier));
}

/**
 * HP-Multiplikator fuer ein neues Bauteil.
 *
 * Bau-Rucksack (+30 %) und aktiver Baupaket-Buff (+30 %) addieren sich -
 * 1.6 ist das Maximum, nicht 1.69. Wer beides hat, baut die haertesten Waende.
 */
export function buildHpMultiplier(backpackId: unknown, hasBuildBuff = false): number {
  const definition = backpackDefinition(backpackId);
  const passive = definition.structureHpMultiplier;
  return Number((passive + (hasBuildBuff ? PACK_DROP.buildBuffHpBonus : 0)).toFixed(3));
}

/** Bau-Takt in ms - mit Baupaket deutlich schneller. */
export function buildIntervalMs(hasBuildBuff = false): number {
  return hasBuildBuff
    ? Math.round(BUILD_INTERVAL_MS * PACK_DROP.buildBuffCooldownScale)
    : BUILD_INTERVAL_MS;
}

/** Heilmenge eines Loots fuer diesen Rucksack (Sani: +40 %). */
export function lootHealAmount(backpackId: unknown, baseAmount: number): number {
  const multiplier = backpackDefinition(backpackId).healMultiplier;
  return Math.max(0, Math.round(Math.max(0, baseAmount) * multiplier));
}

/** Hat dieser Rucksack ueberhaupt eine aktive F-Faehigkeit? */
export function hasActiveAbility(backpackId: unknown): boolean {
  return !backpackDefinition(backpackId).ability.passiveOnly;
}
