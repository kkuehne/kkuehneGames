/**
 * TeamConfig - Spielmodi und die beiden Teams.
 *
 * Alles, was Server und Client ueber Blau und Rot wissen muessen, steht hier:
 * Farben, Namen, das Ziel von 25 Team-Kills und die Regeln (kein Freundschaden,
 * faire Verteilung). Die Datei importiert nichts aus Three.js oder Colyseus und
 * ist damit auch in den Unit-Tests direkt nutzbar.
 */

/** Team eines Spielers. `none` = Einzelkaempfer (Modus "Jeder gegen jeden"). */
export type TeamId = 'blue' | 'red' | 'none';

/** Ein echtes Team - ohne "kein Team". */
export type MatchTeamId = 'blue' | 'red';

/** Spielmodus des Raums. */
export type GameModeId = 'ffa' | 'team';

/** Team-Wahl im Startmenue: automatisch oder fest. */
export type TeamChoice = 'auto' | MatchTeamId;

export interface TeamDefinition {
  readonly id: MatchTeamId;
  readonly name: string;
  /** Kurzform fuer das HUD ("BLAU 12 : 9 ROT") */
  readonly short: string;
  /** Three.js-/Schema-Farbe */
  readonly hex: number;
  /** CSS-Farbe fuer HUD, Namensschild und Minimap */
  readonly css: string;
  /** Abgedunkelte Variante fuer Hintergruende */
  readonly cssSoft: string;
}

export const TEAMS: Record<MatchTeamId, TeamDefinition> = {
  blue: {
    id: 'blue',
    name: 'Team Blau',
    short: 'BLAU',
    hex: 0x3b82f6,
    css: '#3b82f6',
    cssSoft: 'rgba(59, 130, 246, 0.22)',
  },
  red: {
    id: 'red',
    name: 'Team Rot',
    short: 'ROT',
    hex: 0xef4444,
    css: '#ef4444',
    cssSoft: 'rgba(239, 68, 68, 0.22)',
  },
} as const;

export const TEAM_IDS: readonly MatchTeamId[] = ['blue', 'red'];

export const TEAM_CHOICES: readonly TeamChoice[] = ['auto', 'blue', 'red'];

export interface GameModeDefinition {
  readonly id: GameModeId;
  readonly name: string;
  readonly hint: string;
}

export const GAME_MODES: Record<GameModeId, GameModeDefinition> = {
  ffa: {
    id: 'ffa',
    name: 'Jeder gegen jeden',
    hint: 'Keine Teams - jeder Abschuss zaehlt fuer dich',
  },
  team: {
    id: 'team',
    name: 'Team Blau / Team Rot',
    hint: 'Blau gegen Rot, kein Freundschaden, Sieg bei 25 Team-Kills',
  },
} as const;

export const GAME_MODE_IDS: readonly GameModeId[] = ['ffa', 'team'];

/** So viele Eliminierungen gewinnt ein Team. */
export const TEAM_KILLS_TO_WIN = 25;

/** Punkte beider Teams. */
export interface TeamScore {
  readonly blue: number;
  readonly red: number;
}

// --- Pruefungen und Normalisierung ---------------------------------------

export function isMatchTeamId(value: unknown): value is MatchTeamId {
  return value === 'blue' || value === 'red';
}

export function isTeamId(value: unknown): value is TeamId {
  return isMatchTeamId(value) || value === 'none';
}

export function isGameModeId(value: unknown): value is GameModeId {
  return value === 'ffa' || value === 'team';
}

/** Modus aus einer Nachricht/URL lesen; Unbekanntes faellt auf FFA zurueck. */
export function normalizeGameMode(value: unknown): GameModeId {
  if (typeof value !== 'string') return 'ffa';

  const key = value.trim().toLowerCase();
  if (key === 'team' || key === 'teams' || key === 'blau-vs-rot' || key === 'bv') return 'team';
  return 'ffa';
}

/** Team-Wahl aus einer Nachricht/URL lesen; Unbekanntes heisst "automatisch". */
export function normalizeTeamChoice(value: unknown): TeamChoice {
  if (typeof value !== 'string') return 'auto';

  const key = value.trim().toLowerCase();
  if (key === 'blue' || key === 'blau' || key === 'b') return 'blue';
  if (key === 'red' || key === 'rot' || key === 'r') return 'red';
  return 'auto';
}

/** Team aus dem Schema lesen - kaputte Werte werden zu "kein Team". */
export function normalizeTeamId(value: unknown): TeamId {
  return isTeamId(value) ? value : 'none';
}

// --- Farben und Namen ----------------------------------------------------

export function teamColor(team: TeamId): number {
  return isMatchTeamId(team) ? TEAMS[team].hex : 0xffffff;
}

export function teamCss(team: TeamId): string {
  return isMatchTeamId(team) ? TEAMS[team].css : '#e8eefc';
}

export function teamCssSoft(team: TeamId): string {
  return isMatchTeamId(team) ? TEAMS[team].cssSoft : 'rgba(148, 163, 184, 0.18)';
}

export function teamShort(team: TeamId): string {
  return isMatchTeamId(team) ? TEAMS[team].short : 'FFA';
}

export function teamName(team: TeamId): string {
  return isMatchTeamId(team) ? TEAMS[team].name : 'Kein Team';
}

// --- Regeln --------------------------------------------------------------

/**
 * Sind zwei Spieler Teamkameraden?
 *
 * `none` ist mit niemandem befreundet: im Modus "Jeder gegen jeden" bleibt
 * damit alles erlaubt, auch wenn ein einzelner Eintrag kein Team traegt.
 */
export function isFriendly(attacker: TeamId, victim: TeamId): boolean {
  return attacker !== 'none' && victim !== 'none' && attacker === victim;
}

/**
 * Darf dieser Angreifer dem Ziel ueberhaupt Schaden zufuegen?
 *
 * Genau eine Regel fuer Kugeln, Explosionen und Faesser - so kann kein Pfad
 * den Freundschutz umgehen.
 */
export function canDamage(attacker: TeamId, victim: TeamId): boolean {
  return !isFriendly(attacker, victim);
}

/** Das Team mit weniger Spielern bekommt den naechsten - bei Gleichstand Blau. */
export function pickBalancedTeam(blue: number, red: number): MatchTeamId {
  return blue <= red ? 'blue' : 'red';
}

/**
 * Faire Verteilung fuer eine Gruppe neuer Spieler (Bots beim Raumstart).
 *
 * `blue`/`red` sind die bereits besetzten Plaetze (z. B. Menschen im Raum).
 * Die Reihenfolge bleibt erhalten - bot-1 bekommt das kleinere Team.
 */
export function planBotTeams(
  count: number,
  blue = 0,
  red = 0
): MatchTeamId[] {
  const plan: MatchTeamId[] = [];
  let openBlue = Math.max(0, Math.floor(blue));
  let openRed = Math.max(0, Math.floor(red));

  for (let index = 0; index < Math.max(0, Math.floor(count)); index += 1) {
    const team = pickBalancedTeam(openBlue, openRed);
    plan.push(team);
    if (team === 'blue') openBlue += 1;
    else openRed += 1;
  }

  return plan;
}

/** Einen Team-Kill verbuchen (unveraendert bei "kein Team"). */
export function awardTeamKill(scores: TeamScore, killerTeam: TeamId): TeamScore {
  if (killerTeam === 'blue') return { blue: scores.blue + 1, red: scores.red };
  if (killerTeam === 'red') return { blue: scores.blue, red: scores.red + 1 };
  return { blue: scores.blue, red: scores.red };
}

/** Hat ein Team das Ziel erreicht? Bei Gleichstand gibt es keinen Sieger. */
export function winningTeam(blue: number, red: number): MatchTeamId | null {
  if (blue >= TEAM_KILLS_TO_WIN && blue > red) return 'blue';
  if (red >= TEAM_KILLS_TO_WIN && red > blue) return 'red';
  return null;
}
