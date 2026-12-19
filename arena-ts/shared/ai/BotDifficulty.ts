/**
 * Schwierigkeitsstufen der KI-Gegner.
 *
 * Alle Stellschrauben an einem Ort - Server nutzt sie fuer das Verhalten, der
 * Client zeigt Name und Stufe im HUD an.
 */

export type BotDifficultyId = 'easy' | 'normal' | 'hard';

export interface BotDifficultyPreset {
  readonly id: BotDifficultyId;
  readonly name: string;
  /** Reaktionszeit, bevor ein neu erkanntes Ziel beschossen wird (ms) */
  readonly reactionMs: number;
  /** Zusaetzlicher Zielfehler in Radiant (0 = perfekt) */
  readonly aimError: number;
  /** Wie schnell die Ziellinie nachgezogen wird (Radiant pro Sekunde) */
  readonly turnRate: number;
  /** Ab dieser Entfernung wird nicht mehr geschossen */
  readonly shootRange: number;
  /** Ab dieser Entfernung wird ein Ziel ueberhaupt bemerkt */
  readonly sightRange: number;
  /** Tempo-Faktor auf das Spielertempo */
  readonly moveFactor: number;
  /** Wunschabstand zum Ziel */
  readonly keepDistance: number;
  /** Wechselintervall beim Wandern (ms) */
  readonly turnIntervalMs: readonly [number, number];
  /** Kurzbeschreibung fuer HUD/Tooltip */
  readonly description: string;
}

export const BOT_DIFFICULTIES: Readonly<Record<BotDifficultyId, BotDifficultyPreset>> = {
  easy: {
    id: 'easy',
    name: 'Leicht',
    reactionMs: 1100,
    aimError: 0.22,
    turnRate: 1.8,
    shootRange: 14,
    sightRange: 20,
    moveFactor: 0.55,
    keepDistance: 9,
    turnIntervalMs: [1800, 3600],
    description: 'Bemerkt spaet, zielt ungenau, bleibt auf Abstand',
  },
  normal: {
    id: 'normal',
    name: 'Normal',
    reactionMs: 650,
    aimError: 0.11,
    turnRate: 3.0,
    shootRange: 20,
    sightRange: 26,
    moveFactor: 0.72,
    keepDistance: 7,
    turnIntervalMs: [1200, 2800],
    description: 'Ausgewogen: faire Reaktion, kleine Zielabweichung',
  },
  hard: {
    id: 'hard',
    name: 'Schwer',
    reactionMs: 300,
    aimError: 0.05,
    turnRate: 5.0,
    shootRange: 26,
    sightRange: 32,
    moveFactor: 0.92,
    keepDistance: 5,
    turnIntervalMs: [800, 1800],
    description: 'Reagiert schnell, trifft gut, rueckt nah heran',
  },
};

export const DIFFICULTY_ORDER: readonly BotDifficultyId[] = ['easy', 'normal', 'hard'];

export const DEFAULT_DIFFICULTY: BotDifficultyId = 'normal';

export function isBotDifficultyId(value: unknown): value is BotDifficultyId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(BOT_DIFFICULTIES, value);
}

export function getBotDifficulty(id: BotDifficultyId): BotDifficultyPreset {
  return BOT_DIFFICULTIES[id];
}

/** Naechste Stufe im Kreislauf (Taste N im Spiel). */
export function nextDifficultyId(current: BotDifficultyId): BotDifficultyId {
  const index = DIFFICULTY_ORDER.indexOf(current);
  const next = (index + 1) % DIFFICULTY_ORDER.length;
  return DIFFICULTY_ORDER[next] ?? DEFAULT_DIFFICULTY;
}
