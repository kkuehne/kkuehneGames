/**
 * Endurance - Ausdauer von 0 bis 100.
 *
 * Dieselben Zahlen gelten auf Server und Client: der Server rechnet den Wert
 * pro Tick (er ist die Wahrheit), der Client liest ihn aus dem Schema und
 * entscheidet damit ueber Sprint und Kamera-Schwanken.
 *
 * Regeln:
 * - Sprinten kostet `sprintDrainPerSecond` (18/s).
 * - Schwere Waffen (LMG, Minigun, Sniper, Rakete) kosten im Stehen Ausdauer:
 *   Feuern `heavyFireDrainPerSecond`, Zielen `heavyZoomDrainPerSecond`.
 * - Liegen oder aufgelegt kosten Waffen **nichts**; ohne Verbrauch laeuft die
 *   Regeneration mit `regenPerSecond` (22/s).
 * - Unter `sprintBlockAt` (15 %) ist Sprinten gesperrt und schwere Waffen
 *   schwanken im Stehen deutlich staerker (`lowSwayMultiplier`).
 */

import type { WeaponId } from '../weapons/WeaponTypes.ts';

export const ENDURANCE = {
  max: 100,
  /** Sprinten kostet so viel pro Sekunde */
  sprintDrainPerSecond: 18,
  /** Feuern einer schweren Waffe im Stehen pro Sekunde */
  heavyFireDrainPerSecond: 16,
  /** Zielen/Zoomen einer schweren Waffe im Stehen pro Sekunde */
  heavyZoomDrainPerSecond: 6,
  /** Regeneration, wenn nichts verbraucht wird */
  regenPerSecond: 22,
  /** Unter diesem Wert ist Sprinten blockiert (Prozent) */
  sprintBlockAt: 15,
  /** Ab hier gelten Waffen als "ausgepowert" (Prozent) */
  lowThreshold: 15,
  /** Kamera-Schwanken im Stehen bei leerer Ausdauer */
  lowSwayMultiplier: 2.4,
  heavyWeapons: ['lmg', 'minigun', 'sniper', 'rocket'] as const,
} as const;

export type HeavyWeaponId = (typeof ENDURANCE.heavyWeapons)[number];

export function isHeavyWeapon(id: WeaponId | string | null | undefined): id is HeavyWeaponId {
  return typeof id === 'string' && (ENDURANCE.heavyWeapons as readonly string[]).includes(id);
}

export interface EnduranceActivity {
  /** Spieler haelt Shift und bewegt sich */
  sprinting?: boolean;
  /** Schwere Waffe hat gerade geschossen (kurzes Zeitfenster) */
  firingHeavy?: boolean;
  /** Schwere Waffe wird im Stehen gezielt */
  zoomingHeavy?: boolean;
  /** Liegt oder ist aufgelegt - Waffen kosten dann nichts */
  supported?: boolean;
}

/**
 * Verbrauch pro Sekunde. 0 bedeutet: es wird regeneriert.
 *
 * Sprinten zaehlt auch dann, wenn `supported` gesetzt ist (liegen und sprinten
 * geht im Spiel nicht, die Regel bleibt trotzdem eindeutig).
 */
export function enduranceDrainPerSecond(activity: EnduranceActivity = {}): number {
  let drain = activity.sprinting === true ? ENDURANCE.sprintDrainPerSecond : 0;
  if (activity.supported !== true) {
    if (activity.firingHeavy === true) drain += ENDURANCE.heavyFireDrainPerSecond;
    if (activity.zoomingHeavy === true) drain += ENDURANCE.heavyZoomDrainPerSecond;
  }
  return drain;
}

/** Neuer Ausdauerwert nach `seconds` mit dieser Taetigkeit. */
export function updateEndurance(
  current: number,
  seconds: number,
  activity: EnduranceActivity = {}
): number {
  const value = Number.isFinite(current) ? current : ENDURANCE.max;
  const dt = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const drain = enduranceDrainPerSecond(activity);
  const next = drain > 0 ? value - drain * dt : value + ENDURANCE.regenPerSecond * dt;
  return Math.max(0, Math.min(ENDURANCE.max, next));
}

/** Unter 15 % ist Sprinten blockiert. */
export function canSprint(endurance: number): boolean {
  return (Number.isFinite(endurance) ? endurance : ENDURANCE.max) >= ENDURANCE.sprintBlockAt;
}

/** Schwere Waffen schwanken im Stehen spuerbar staerker. */
export function isExhausted(endurance: number): boolean {
  return (Number.isFinite(endurance) ? endurance : ENDURANCE.max) < ENDURANCE.lowThreshold;
}
