/**
 * MatchManager - der geschlossene Runden-Loop.
 *
 * Eine Runde hat genau zwei Phasen:
 *
 * ```
 * playing ──(Siegbedingung)──► ended ──(10 s Podest)──► playing + Arena-Reset
 * ```
 *
 * Siegbedingung: **15 Kills** im FFA (ein Spieler) bzw. **25 Team-Kills** im
 * Teammodus. Danach steht 10 Sekunden lang das Siegerpodest mit den Top 3, und
 * anschliessend setzt der Raum die Arena sauber zurueck.
 *
 * Die Klasse kennt weder Colyseus noch Rapier: sie bekommt schlanke
 * Spieler-Snapshots und gibt ein Ergebnis zurueck. Dadurch ist der Loop auch
 * ohne Server testbar (`pnpm test:turbo`), und die Welt (Bauteile, Truhen,
 * Physik) raeumt weiterhin der Raum auf - hier liegt nur die Entscheidung.
 */

import {
  TEAM_KILLS_TO_WIN,
  TEAMS,
  winningTeam,
  type GameModeId,
  type MatchTeamId,
  type TeamId,
} from '@arena/shared/teams/TeamConfig';

export const MATCH = {
  /** FFA: so viele Eliminierungen gewinnen die Runde */
  ffaKillsToWin: 15,
  /** Teammodus: so viele Team-Kills gewinnen die Runde */
  teamKillsToWin: TEAM_KILLS_TO_WIN,
  /** So lange steht das Siegerpodest, bevor die Arena zurueckgesetzt wird (ms) */
  podiumMs: 10_000,
  /** So viele Plaetze zeigt das Podest */
  podiumSize: 3,
} as const;

export type MatchPhase = 'playing' | 'ended';

/**
 * Kill-Limit des Modus. 15 im FFA, 25 im Teammodus (die Team-Kills zaehlen,
 * nicht die Kills eines einzelnen Spielers).
 */
export function killLimitFor(mode: GameModeId): number {
  return mode === 'team' ? MATCH.teamKillsToWin : MATCH.ffaKillsToWin;
}

/**
 * Beendet das Erreichen des Kill-Limits die Runde?
 *
 * Im Endlosmodus nicht - dort wechselt nur `new-round` oder der Rundentimer
 * die Welt. Beide Seiten (GameRoom und Tests) benutzen dieselbe Antwort.
 */
export function killsEndRound(endless: boolean): boolean {
  return !endless;
}

/**
 * Naechster Welt-Seed fuer den Runden-Reset.
 *
 * Immer eine andere uint32 als der bisherige Seed - auch wenn `Math.random`
 * (Tests, schlechter Zufall) denselben Wert liefert. Damit ist garantiert,
 * dass der Client den Wechsel an `state.worldSeed` erkennt und die Welt
 * wirklich neu baut.
 */
export function nextWorldSeed(previous: number, random: () => number = Math.random): number {
  const before = previous >>> 0;
  // Einmal wuerfeln reicht in der Praxis; die Schleife faengt Pech auf.
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const candidate = Math.floor(random() * 0xffffffff) >>> 0;
    if (candidate !== 0 && candidate !== before) return candidate;
  }
  return ((before + 0x9e3779b9) >>> 0) || 1;
}

/** Titel des Rundensiegers fuer Schema und Overlay. */
export function winnerTitleFor(mode: GameModeId, winner: MatchWinner): string {
  return mode === 'team' ? `Team-Sieg: ${winner.name}` : `Rundensieg: ${winner.name}`;
}

/** Was der Raum aus dem Schema an den MatchManager gibt. */
export interface MatchPlayerSnapshot {
  readonly id: string;
  readonly name: string;
  readonly isBot: boolean;
  readonly team: TeamId;
  readonly score: number;
  readonly deaths: number;
  /** Support-Punkte (Assists, Heilung, Team-Pakete) */
  readonly support?: number;
}

/** Ein Podestplatz. */
export interface MatchStanding {
  readonly rank: number;
  readonly id: string;
  readonly name: string;
  readonly isBot: boolean;
  readonly team: TeamId;
  readonly kills: number;
  readonly deaths: number;
  /** Support-Punkte: Assists, Heilungen, aufgehobene Team-Pakete */
  readonly support: number;
}

/** Wer hat gewonnen? Ein Spieler (FFA) oder ein Team (Blau/Rot). */
export interface MatchWinner {
  readonly kind: 'player' | 'team';
  /** Spieler-ID bzw. Team-ID */
  readonly id: string;
  readonly name: string;
  readonly team: TeamId;
  readonly kills: number;
}

export interface MatchResult {
  readonly mode: GameModeId;
  readonly winner: MatchWinner;
  /** Anzeigetitel des Siegers ("Anna gewinnt die Runde") */
  readonly winnerTitle: string;
  /** Top 3 nach Kills (bei Gleichstand weniger Tode zuerst) */
  readonly standings: readonly MatchStanding[];
  /** Ziel, das erreicht wurde (15 bzw. 25) */
  readonly target: number;
  readonly endedAt: number;
  readonly restartAt: number;
  readonly durationMs: number;
}

export interface TeamScoreSnapshot {
  readonly blue: number;
  readonly red: number;
}

/**
 * Podestliste: nach Kills absteigend, bei Gleichstand nach Toden aufsteigend.
 * Spieler mit 0 Kills stehen trotzdem da - das Podest soll nie leer sein.
 */
export function rankStandings(
  players: Iterable<MatchPlayerSnapshot>,
  size: number = MATCH.podiumSize
): MatchStanding[] {
  const list = [...players]
    .filter((player) => Number.isFinite(player.score))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.deaths !== b.deaths) return a.deaths - b.deaths;
      const supportA = a.support ?? 0;
      const supportB = b.support ?? 0;
      if (supportB !== supportA) return supportB - supportA;
      return a.name.localeCompare(b.name);
    })
    .slice(0, Math.max(0, Math.floor(size)));

  return list.map((player, index) => ({
    rank: index + 1,
    id: player.id,
    name: player.name,
    isBot: player.isBot,
    team: player.team,
    kills: Math.max(0, Math.round(player.score)),
    deaths: Math.max(0, Math.round(player.deaths)),
    support: Math.max(0, Math.round(player.support ?? 0)),
  }));
}

/** Bester Einzelspieler (FFA) - oder null bei leerem Raum. */
function bestPlayer(players: Iterable<MatchPlayerSnapshot>): MatchPlayerSnapshot | null {
  let best: MatchPlayerSnapshot | null = null;

  for (const player of players) {
    if (!best || player.score > best.score) best = player;
  }

  return best;
}

export class MatchManager {
  private currentPhase: MatchPhase = 'playing';
  private restartAt = 0;
  private lastResult: MatchResult | null = null;

  public get phase(): MatchPhase {
    return this.currentPhase;
  }

  public get result(): MatchResult | null {
    return this.lastResult;
  }

  /** Zeitstempel (ms), an dem der Arena-Reset faellig ist; 0 = kein Ende offen. */
  public get endsAt(): number {
    return this.restartAt;
  }

  public isPlaying(): boolean {
    return this.currentPhase === 'playing';
  }

  public isEnded(): boolean {
    return this.currentPhase === 'ended';
  }

  /** Restzeit des Podests in ms (0, wenn keine Pause laeuft). */
  public remainingMs(now: number): number {
    if (this.currentPhase !== 'ended') return 0;
    return Math.max(0, this.restartAt - now);
  }

  /**
   * Nach jedem Abschuss aufrufen.
   *
   * Gibt das Ergebnis zurueck, wenn gerade jemand gewonnen hat - sonst null.
   * Der Aufrufer entscheidet, wann er `begin()` ruft (und meldet es allen).
   */
  public evaluate(
    now: number,
    mode: GameModeId,
    players: Iterable<MatchPlayerSnapshot>,
    teamScore: TeamScoreSnapshot
  ): MatchResult | null {
    if (this.currentPhase !== 'playing') return null;

    const snapshots = [...players];
    if (snapshots.length === 0) return null;

    const standings = rankStandings(snapshots);

    if (mode === 'team') {
      const winnerTeam: MatchTeamId | null = winningTeam(teamScore.blue, teamScore.red);
      if (!winnerTeam) return null;

      return {
        mode,
        winner: {
          kind: 'team',
          id: winnerTeam,
          name: TEAMS[winnerTeam].name,
          team: winnerTeam,
          kills: winnerTeam === 'blue' ? teamScore.blue : teamScore.red,
        },
        winnerTitle: winnerTitleFor(mode, {
          kind: 'team',
          id: winnerTeam,
          name: TEAMS[winnerTeam].name,
          team: winnerTeam,
          kills: winnerTeam === 'blue' ? teamScore.blue : teamScore.red,
        }),
        standings,
        target: MATCH.teamKillsToWin,
        endedAt: now,
        restartAt: now + MATCH.podiumMs,
        durationMs: MATCH.podiumMs,
      };
    }

    const best = bestPlayer(snapshots);
    if (!best || best.score < MATCH.ffaKillsToWin) return null;

    return {
      mode,
      winner: {
        kind: 'player',
        id: best.id,
        name: best.name,
        team: best.team,
        kills: best.score,
      },
      winnerTitle: winnerTitleFor(mode, {
        kind: 'player',
        id: best.id,
        name: best.name,
        team: best.team,
        kills: best.score,
      }),
      standings,
      target: MATCH.ffaKillsToWin,
      endedAt: now,
      restartAt: now + MATCH.podiumMs,
      durationMs: MATCH.podiumMs,
    };
  }

  /** Ergebnis annehmen: Phase `ended`, Podest laeuft ab jetzt. */
  public begin(result: MatchResult): void {
    this.currentPhase = 'ended';
    this.lastResult = result;
    this.restartAt = result.restartAt;
  }

  /** Ist der Arena-Reset faellig? */
  public shouldReset(now: number): boolean {
    return this.currentPhase === 'ended' && now >= this.restartAt && this.restartAt > 0;
  }

  /** Zurueck auf `playing` - nach dem Arena-Reset. */
  public reset(): void {
    this.currentPhase = 'playing';
    this.restartAt = 0;
    this.lastResult = null;
  }
}
