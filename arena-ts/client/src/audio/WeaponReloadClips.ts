import type { WeaponId } from '@arena/shared/weapons/WeaponTypes';

/**
 * WeaponReloadClips - die Klickfolgen beim Nachladen.
 *
 * Aus WeaponSynth.ts ausgelagert (AGENTS.md §2): reine Daten, damit die
 * Synthesefunktionen dort Platz behalten.
 */

export interface Click {
  /** Zeitversatz ab jetzt (s) */
  at: number;
  frequency: number;
  gain: number;
  length: number;
  /** Q des Bandpasses - hoeher = metallischer */
  q?: number;
}

export const RELOADS: Record<WeaponId, Click[]> = {
  pickaxe: [],
  pistol: [
    { at: 0.08, frequency: 2100, gain: 0.16, length: 0.05, q: 6 },
    { at: 0.62, frequency: 1500, gain: 0.2, length: 0.06, q: 5 },
  ],
  shotgun: [
    { at: 0.06, frequency: 1800, gain: 0.16, length: 0.05, q: 4 },
    { at: 0.38, frequency: 2400, gain: 0.26, length: 0.07, q: 7 },
    { at: 0.62, frequency: 2300, gain: 0.22, length: 0.06, q: 7 },
  ],
  blaster: [
    { at: 0.1, frequency: 2600, gain: 0.12, length: 0.06, q: 8 },
    { at: 0.6, frequency: 1900, gain: 0.14, length: 0.05, q: 6 },
  ],
  lmg: [
    { at: 0.12, frequency: 1300, gain: 0.18, length: 0.08, q: 4 },
    { at: 1.9, frequency: 1600, gain: 0.22, length: 0.09, q: 5 },
    { at: 2.3, frequency: 1100, gain: 0.2, length: 0.1, q: 3 },
  ],
  flamethrower: [
    // Ventil zu, Kartusche ab, neue Kartusche aufsetzen, Ventil auf
    { at: 0.2, frequency: 1500, gain: 0.16, length: 0.06, q: 5 },
    { at: 1.55, frequency: 700, gain: 0.14, length: 0.1, q: 3 },
    { at: 1.95, frequency: 1100, gain: 0.18, length: 0.08, q: 4 },
    { at: 2.3, frequency: 1800, gain: 0.12, length: 0.05, q: 6 },
  ],
  sniper: [
    { at: 0.04, frequency: 2500, gain: 0.22, length: 0.06, q: 8 },
    { at: 0.3, frequency: 1400, gain: 0.18, length: 0.09, q: 5 },
    { at: 0.72, frequency: 2600, gain: 0.24, length: 0.06, q: 8 },
  ],
  minigun: [
    { at: 0.1, frequency: 900, gain: 0.2, length: 0.12, q: 3 },
    { at: 0.6, frequency: 700, gain: 0.18, length: 0.14, q: 3 },
  ],
  rocket: [
    { at: 0.06, frequency: 800, gain: 0.24, length: 0.12, q: 3 },
    { at: 0.7, frequency: 1200, gain: 0.18, length: 0.1, q: 4 },
  ],
};
