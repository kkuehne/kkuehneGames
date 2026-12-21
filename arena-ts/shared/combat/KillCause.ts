/**
 * Todesursachen - damit im Kill-Feed und im Todes-Banner **nie** "Unbekannt"
 * steht.
 *
 * Jeder Schaden kommt mit einer Ursache an (Kugel, Explosion, Fass, Sturz,
 * Einsturz, Umwelt). Gibt es keinen fremden Verursacher - oder hat sich der
 * Spieler selbst erwischt - zeigt der Name die Ursache im Klartext.
 */

export type KillCause =
  | 'weapon'
  | 'explosion'
  | 'barrel'
  | 'fall'
  | 'collapse'
  | 'environment';

export const KILL_CAUSES: readonly KillCause[] = [
  'weapon',
  'explosion',
  'barrel',
  'fall',
  'collapse',
  'environment',
];

/** Klartext-Ursache (ohne Verursachernamen). */
export function killCauseLabel(cause: KillCause, selfInflicted = false): string {
  switch (cause) {
    case 'fall':
      return 'Fallschaden';
    case 'collapse':
      return 'Einsturz';
    case 'barrel':
      return selfInflicted ? 'Eigene Explosion' : 'Explosiv-Fass';
    case 'explosion':
      return selfInflicted ? 'Eigene Explosion' : 'Explosion';
    case 'weapon':
      return selfInflicted ? 'Eigener Schuss' : 'Umweltschaden';
    default:
      return 'Umweltschaden';
  }
}

/**
 * Anzeigename fuer Kill-Feed und Todes-Banner.
 *
 * - fremder Schuetze -> sein Name
 * - kein Schuetze oder Selbstschuss -> die Ursache im Klartext
 * Nie ein leerer Text, nie "Unbekannt".
 */
export function eliminationDisplayName(params: {
  cause: KillCause;
  victimId: string;
  shooterId?: string | null;
  shooterName?: string | null;
}): string {
  const selfInflicted =
    Boolean(params.shooterId) && params.shooterId === params.victimId;
  const name = params.shooterName?.trim() ?? '';

  if (!selfInflicted && name.length > 0) return name;
  return killCauseLabel(params.cause, selfInflicted);
}
