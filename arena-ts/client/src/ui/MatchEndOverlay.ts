import {
  normalizeTeamId,
  teamCss,
  type GameModeId,
  type TeamId,
} from '@arena/shared/teams/TeamConfig';

/** Ein Podestplatz, wie ihn der Server schickt (`match-ended`). */
export interface MatchEndStanding {
  rank: number;
  id: string;
  name: string;
  isBot: boolean;
  team: TeamId;
  kills: number;
  deaths: number;
  /** Support-Punkte: Assists, Heilungen, Team-Pakete */
  support?: number;
}

export interface MatchEndWinner {
  kind: 'player' | 'team';
  id: string;
  name: string;
  team: TeamId;
  kills: number;
}

/** Nutzlast des `match-ended`-Ereignisses aus `MatchManager`. */
export interface MatchEndPayload {
  mode: GameModeId;
  winner: MatchEndWinner;
  /** Anzeigetitel des Siegers ("Rundensieg: Anna") */
  winnerTitle?: string;
  standings: MatchEndStanding[];
  /** Erreichtes Ziel: 15 (FFA) bzw. 25 (Team) */
  target: number;
  /** Zeitstempel des Sieges (ms) */
  endedAt?: number;
  /** Zeitstempel des Arena-Resets (ms) - Serveruhr */
  restartAt: number;
  /** Dauer des Podests in ms */
  durationMs: number;
}

/**
 * MatchEndOverlay - die Siegerehrung zwischen zwei Runden.
 *
 * Zeigt 10 Sekunden lang den Sieger, das Siegerteam (Teammodus) und die Top 3
 * in Gold/Silber/Bronze mit Kills, Toden und Support-Punkten. Darunter laeuft
 * der Countdown "Neue Welt wird generiert in Xs ...". Das Overlay baut sein
 * DOM selbst und liegt ueber dem HUD, faengt aber keine Mausklicks ab.
 */
export class MatchEndOverlay {
  private readonly root: HTMLElement;
  private readonly title: HTMLElement;
  private readonly subtitle: HTMLElement;
  private readonly podium: HTMLElement;
  private readonly countdown: HTMLElement;
  private timer = 0;
  private restartAt = 0;
  private shown = false;

  constructor() {
    this.root = document.createElement('div');
    this.root.id = 'matchOverlay';
    this.root.className = 'match-overlay hidden';
    this.root.setAttribute('aria-live', 'polite');

    const box = document.createElement('div');
    box.className = 'match-box';

    const kicker = document.createElement('p');
    kicker.className = 'match-kicker';
    kicker.textContent = 'Runde beendet';

    this.title = document.createElement('h1');
    this.title.className = 'match-title';

    this.subtitle = document.createElement('p');
    this.subtitle.className = 'match-subtitle';

    this.podium = document.createElement('div');
    this.podium.className = 'match-podium';

    this.countdown = document.createElement('p');
    this.countdown.className = 'match-countdown';

    box.append(kicker, this.title, this.subtitle, this.podium, this.countdown);
    this.root.append(box);
    document.body.append(this.root);
  }

  public get visible(): boolean {
    return this.shown;
  }

  /** Siegerehrung einblenden (idempotent - ein zweites Ereignis aktualisiert nur). */
  public show(payload: MatchEndPayload): void {
    const team = normalizeTeamId(payload.winner.team);
    const color = payload.winner.kind === 'team' ? teamCss(team) : '#facc15';

    this.title.textContent = payload.winnerTitle || `${payload.winner.name} gewinnt`;
    this.title.style.color = color;
    this.title.style.textShadow = `0 0 28px ${color}99`;

    const goal =
      payload.mode === 'team'
        ? `Siegerteam ${payload.winner.name} · ${payload.winner.kills} Team-Kills (Ziel ${payload.target})`
        : `${payload.winner.kills} Kills (Ziel ${payload.target})`;
    this.subtitle.textContent = goal;

    this.renderPodium(payload.standings ?? []);

    this.restartAt = payload.restartAt;
    this.root.classList.remove('hidden');
    this.shown = true;

    this.updateCountdown();
    window.clearInterval(this.timer);
    this.timer = window.setInterval(() => this.updateCountdown(), 200);
  }

  public hide(): void {
    if (!this.shown) return;
    this.shown = false;
    this.root.classList.add('hidden');
    window.clearInterval(this.timer);
    this.timer = 0;
  }

  public dispose(): void {
    window.clearInterval(this.timer);
    this.root.remove();
  }

  /**
   * Podest in der Reihenfolge 2 - 1 - 3 aufbauen, damit der Sieger in der Mitte
   * steht. Fehlende Plaetze bleiben als leere Saeule stehen.
   */
  private renderPodium(standings: readonly MatchEndStanding[]): void {
    const byRank = (rank: number): MatchEndStanding | null =>
      standings.find((entry) => entry.rank === rank) ?? null;

    const order = [2, 1, 3];
    const columns = order.map((rank) => {
      const entry = byRank(rank);
      const column = document.createElement('div');
      column.className = `match-step rank-${rank}`;
      if (!entry) column.classList.add('empty');

      const place = document.createElement('div');
      place.className = 'match-place';
      place.textContent = entry ? String(entry.rank) : '–';

      const name = document.createElement('div');
      name.className = 'match-name';
      name.textContent = entry ? entry.name : 'frei';
      if (entry) {
        const team = normalizeTeamId(entry.team);
        name.style.color = team === 'none' ? '#e8eefc' : teamCss(team);
        if (entry.isBot) name.classList.add('bot');
      }

      const stats = document.createElement('div');
      stats.className = 'match-stats';
      if (entry) {
        const support = Math.max(0, Math.round(entry.support ?? 0));
        stats.textContent = `${entry.kills} K · ${entry.deaths} T · ${support} S`;
      }

      column.append(place, name, stats);
      return column;
    });

    this.podium.replaceChildren(...columns);
  }

  private updateCountdown(): void {
    const remaining = Math.max(0, this.restartAt - Date.now());
    const seconds = Math.ceil(remaining / 1000);
    this.countdown.textContent =
      seconds > 0
        ? `Neue Welt wird generiert in ${seconds}s...`
        : 'Neue Welt wird generiert …';
  }
}
