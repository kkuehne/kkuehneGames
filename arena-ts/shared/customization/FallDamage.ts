/**
 * FallDamage - wer stuerzt wie tief und was kostet das?
 *
 * Die Regeln liegen in `shared/`, weil beide Seiten sie brauchen: der Server
 * zieht die Lebenspunkte ab, der Client zeigt denselben Wert im HUD und
 * entscheidet, ob der Gleitschirm schon aufgehen darf. Keine Three.js-,
 * Colyseus- oder Rapier-Abhaengigkeit - damit direkt testbar.
 *
 * Grundsatz: nur die Strecke **ueber** der sicheren Fallhoehe zaehlt. Ein
 * Sprung von der Kiste (1,8 m) oder ein Sturz vom Plateau (6,5 m) bleibt
 * folgenlos; erst darueber wird es teuer.
 */

import type { BackpackId } from './BackpackConfig';
import { GLIDER } from './BackpackConfig';

export const FALL_DAMAGE = {
  /** Sichere Fallhoehe ohne Team-Gleiter (m) */
  safeHeight: 6.5,
  /** Sicheres Fallen, solange ein lebendes Teammitglied einen Gleiter traegt (m) */
  teamSafeHeight: GLIDER.teamSafeFallHeight,
  /** Schaden pro Meter ueber der sicheren Hoehe */
  damagePerMeter: 12,
  /** Restlicher Fallschaden mit aktivem Team-Gleiter */
  teamDamageScale: GLIDER.teamDamageScale,
  /** Sinkrate des Gleitschirms (m/s) */
  gliderSinkRate: GLIDER.sinkRate,
  /** Tempo-Multiplikator in der Luft */
  gliderSpeedMultiplier: GLIDER.speedMultiplier,
  /** Ab dieser Fallstrecke oeffnet Leertaste den Schirm (m) */
  gliderMinFallHeight: GLIDER.minFallHeight,
  /** Wiederbereitschaft nach einer Landung (ms) */
  gliderRearmMs: GLIDER.rearmMs,
} as const;

/** Warum ein Sturz keinen Schaden gemacht hat. */
export type FallExemption = 'glider' | 'jump_pad' | 'water' | 'built_floor' | null;

export interface FallSubject {
  /** Nur fuer den Ausschluss des Traegers selbst */
  readonly id?: string;
  readonly team: string;
  readonly alive: boolean;
  readonly backpackId: string;
}

/**
 * Traegt ein **anderes** lebendes Teammitglied einen Paragleiter?
 *
 * Der Traeger selbst zaehlt nicht: er hat seinen Gleitschirm ohnehin. Im Modus
 * "Jeder gegen jeden" gibt es keine Teams (`none`) - dort greift der Bonus
 * niemanden, weil `isFriendly` fuer `none` immer false ist.
 */
export function teamHasGliderCarrier(
  players: Iterable<FallSubject>,
  team: string,
  excludeId?: string
): boolean {
  if (team !== 'blue' && team !== 'red') return false;

  for (const player of players) {
    if (!player.alive) continue;
    if (player.team !== team) continue;
    if (excludeId !== undefined && player.id === excludeId) continue;
    if (player.backpackId === 'glider_pack') return true;
  }

  return false;
}

/** Sichere Fallhoehe - mit Team-Gleiter deutlich hoeher. */
export function safeFallHeightFor(hasTeamGlider: boolean): number {
  return hasTeamGlider ? FALL_DAMAGE.teamSafeHeight : FALL_DAMAGE.safeHeight;
}

/**
 * Schaden eines Sturzes.
 *
 * `(fallDistance - safeHeight) * 12`, mit aktivem Team-Gleiter halbiert.
 * Negative Werte gibt es nicht; gerundet wird auf ganze Lebenspunkte auf.
 */
export function fallDamageFor(fallDistance: number, hasTeamGlider = false): number {
  const safe = safeFallHeightFor(hasTeamGlider);
  const over = Math.max(0, fallDistance - safe);
  if (over <= 0) return 0;

  const raw = over * FALL_DAMAGE.damagePerMeter;
  const scaled = hasTeamGlider ? raw * FALL_DAMAGE.teamDamageScale : raw;
  return Math.ceil(scaled);
}

export interface FallLandingInput {
  /** Tiefster Punkt seit dem Verlassen des Bodens minus Landehoehe (m) */
  readonly fallDistance: number;
  /** Wurde waehrend dieses Falls der Gleitschirm benutzt? */
  readonly gliderUsed?: boolean;
  /** Kam der Sturz von einem Sprungpad? */
  readonly jumpPadFlight?: boolean;
  /** Landung im Wasser (y <= 0) */
  readonly landedInWater?: boolean;
  /** Wurde waehrend des Falls eine Bodenplatte unter dem Spieler gebaut? */
  readonly floorBuiltBelow?: boolean;
  /** Traegt ein anderes lebendes Teammitglied einen Gleiter? */
  readonly teamHasGlider?: boolean;
  /** Rucksack des Stuerzenden (nur fuer die Anzeige) */
  readonly backpackId?: BackpackId;
}

export interface FallLanding {
  readonly fallDistance: number;
  readonly safeHeight: number;
  /** Abzuziehende Lebenspunkte (0 = unversehrt) */
  readonly damage: number;
  readonly exempt: FallExemption;
}

/**
 * Ein Sturz, viele Ausnahmen.
 *
 * Reihenfolge ist wichtig: der Gleitschirm schlaegt alles (er ist der Grund,
 * warum man ueberhaupt sanft landet), danach Sprungpad, Wasser und die im Fall
 * gebaute Bodenplatte. Erst dann greift die Formel.
 */
export function resolveFallLanding(input: FallLandingInput): FallLanding {
  const fallDistance = Math.max(0, input.fallDistance);
  const hasTeamGlider = input.teamHasGlider === true;
  const safeHeight = safeFallHeightFor(hasTeamGlider);

  if (input.gliderUsed === true) {
    return { fallDistance, safeHeight, damage: 0, exempt: 'glider' };
  }
  if (input.jumpPadFlight === true) {
    return { fallDistance, safeHeight, damage: 0, exempt: 'jump_pad' };
  }
  if (input.landedInWater === true) {
    return { fallDistance, safeHeight, damage: 0, exempt: 'water' };
  }
  if (input.floorBuiltBelow === true) {
    return { fallDistance, safeHeight, damage: 0, exempt: 'built_floor' };
  }

  return {
    fallDistance,
    safeHeight,
    damage: fallDamageFor(fallDistance, hasTeamGlider),
    exempt: null,
  };
}

/**
 * Darf der Gleitschirm jetzt aufgehen?
 *
 * Nur im freien Fall, nur mit Paragleiter-Rucksack, erst ab 3,5 m Fallstrecke
 * und erst wieder nach der Landepause.
 */
export function canOpenGlider(input: {
  readonly backpackId: string;
  readonly airborne: boolean;
  readonly fallDistance: number;
  readonly rearmAt: number;
  readonly now: number;
}): boolean {
  if (input.backpackId !== 'glider_pack') return false;
  if (!input.airborne) return false;
  if (input.now < input.rearmAt) return false;
  return input.fallDistance > FALL_DAMAGE.gliderMinFallHeight;
}
