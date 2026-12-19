/**
 * Kanonischer Ort fuer das Spieler-Schema.
 *
 * Die Felder selbst liegen in `shared/`, damit der Client dieselben Typen liest;
 * hier steht nur der Server-Einstiegspunkt mit den Namensregeln.
 */

export { Player } from '@arena/shared/schema/GameState';

export const MAX_NAME_LENGTH = 16;

/**
 * Saemt einen Spielernamen: trimmen, Mehrfach-Leerzeichen zusammenfassen,
 * auf 16 Zeichen kuerzen. Leere Namen bekommen einen Fallback.
 */
export function sanitizePlayerName(name: unknown, fallbackIndex: number): string {
  const fallback = `Spieler ${fallbackIndex}`;
  if (typeof name !== 'string') return fallback;

  const cleaned = name.trim().replace(/\s+/g, ' ').slice(0, MAX_NAME_LENGTH);
  return cleaned.length > 0 ? cleaned : fallback;
}
