import type {
  Player,
} from '@arena/shared/schema/GameState';
import {
  TEAM_KILLS_TO_WIN,
  normalizeTeamId,
  teamCss,
  type GameModeId,
} from '@arena/shared/teams/TeamConfig';
import { requireElement } from './dom.ts';
import type { DebugState } from './HudTypes.ts';

/**
 * TopMatchWidget - Teil des HUD (aus Hud.ts ausgelagert, gleiche Logik).
 */
export class TopMatchWidget {
  private readonly botCountValue: HTMLElement;
  private readonly botsMinus: HTMLButtonElement;
  private readonly botsPlus: HTMLButtonElement;
  private readonly endlessToggle: HTMLButtonElement;
  private readonly endlessState: HTMLElement;
  private readonly friendlyFireToggle: HTMLButtonElement;
  private readonly friendlyFireState: HTMLElement;
  private readonly leaveRoomButton: HTMLButtonElement;
  private lastDebugSignature = '';
  private readonly teamScore: HTMLElement;
  private readonly teamScoreBlue: HTMLElement;
  private readonly teamScoreValue: HTMLElement;
  private readonly teamScoreRed: HTMLElement;
  private readonly teamScoreGoal: HTMLElement;
  private lastTeamScore = '';
  private readonly scoreList: HTMLElement;
  private lastScoreSignature = '';
  private readonly killsList: HTMLElement;
  private readonly kills: Array<{ killer: string; victim: string; bot: boolean }> = [];
  private killsSignature = '';
  private readonly difficultyLine: HTMLElement;
  private lastDifficulty = '';
  private readonly fpsElement: HTMLElement;
  private lastFpsText = '';

  constructor() {
    this.botCountValue = requireElement('botCountValue');
    this.botsMinus = requireElement('botsMinus') as HTMLButtonElement;
    this.botsPlus = requireElement('botsPlus') as HTMLButtonElement;
    this.endlessToggle = requireElement('endlessToggle') as HTMLButtonElement;
    this.endlessState = requireElement('endlessState');
    this.friendlyFireToggle = requireElement('friendlyFireToggle') as HTMLButtonElement;
    this.friendlyFireState = requireElement('friendlyFireState');
    this.leaveRoomButton = requireElement('leaveRoom') as HTMLButtonElement;
    this.teamScore = requireElement('teamScore');
    this.teamScoreBlue = requireElement('teamScoreBlue');
    this.teamScoreValue = requireElement('teamScoreValue');
    this.teamScoreRed = requireElement('teamScoreRed');
    this.teamScoreGoal = requireElement('teamScoreGoal');
    this.scoreList = requireElement('scores');
    this.killsList = requireElement('kills');
    this.difficultyLine = requireElement('difficultyLine');
    this.fpsElement = requireElement('fps');
  }

  /** Bot-Zahl, Endlosmodus und Freundschutz anzeigen. */
  public setDebugState(info: DebugState): void {
    const signature = `${info.bots}|${info.endless ? 1 : 0}|${info.friendlyFire ? 1 : 0}|${info.teamMode ? 1 : 0}`;
    if (signature === this.lastDebugSignature) return;
    this.lastDebugSignature = signature;

    this.botCountValue.textContent = String(info.bots);

    this.endlessToggle.classList.toggle('on', info.endless);
    this.endlessToggle.setAttribute('aria-pressed', String(info.endless));
    this.endlessState.textContent = info.endless ? 'an' : 'aus';

    // Ohne Teams gibt es keinen Freundschutz - der Schalter ist dann stumm.
    this.friendlyFireToggle.disabled = !info.teamMode;
    this.friendlyFireToggle.classList.toggle('on', info.friendlyFire && info.teamMode);
    this.friendlyFireToggle.setAttribute(
      'aria-pressed',
      String(info.friendlyFire && info.teamMode)
    );
    this.friendlyFireState.textContent = info.teamMode ? (info.friendlyFire ? 'an' : 'aus') : 'FFA';
  }

  /**
   * Debug-/Match-Steuerung oben links.
   *
   * Die Buttons liegen im HUD, das selbst `pointer-events: none` hat -
   * deshalb bekommen nur sie per CSS `pointer-events: auto`.
   */
  public onDebug(handlers: {
    onBotDelta: (delta: number) => void;
    onToggleEndless: () => void;
    onToggleFriendlyFire: () => void;
    /** "Raum verlassen": trennt die Verbindung und zeigt wieder das Startmenue */
    onLeaveRoom?: () => void;
  }): void {
    this.botsMinus.addEventListener('click', () => handlers.onBotDelta(-1));
    this.botsPlus.addEventListener('click', () => handlers.onBotDelta(1));
    this.endlessToggle.addEventListener('click', () => handlers.onToggleEndless());
    this.friendlyFireToggle.addEventListener('click', () => handlers.onToggleFriendlyFire());

    const leave = handlers.onLeaveRoom;
    if (leave) this.leaveRoomButton.addEventListener('click', () => leave());
    else this.leaveRoomButton.classList.add('hidden');
  }

  /**
   * Teammodus-Punktestand oben in der Mitte: "BLAU 12 : 9 ROT".
   *
   * Im Modus "Jeder gegen jeden" ist die Leiste ausgeblendet - dort zaehlen
   * nur die Einzelpunkte in der Rangliste.
   */
  public setTeamScore(mode: GameModeId, blue: number, red: number): void {
    const visible = mode === 'team';
    this.teamScore.classList.toggle('hidden', !visible);
    if (!visible) return;

    const signature = `${blue}:${red}`;
    if (signature === this.lastTeamScore) return;
    this.lastTeamScore = signature;

    const blueValue = Math.max(0, Math.round(blue));
    const redValue = Math.max(0, Math.round(red));
    this.teamScoreValue.textContent = `${blueValue} : ${redValue}`;
    this.teamScoreGoal.textContent = `bis ${TEAM_KILLS_TO_WIN}`;

    // Fuehrendes Team hervorheben, Gleichstand bleibt neutral
    this.teamScoreBlue.classList.toggle('leading', blueValue > redValue);
    this.teamScoreRed.classList.toggle('leading', redValue > blueValue);
  }

  /** Eintrag im Abschuss-Feed (neueste oben, maximal drei). */
  public pushKill(killer: string, victim: string, involvesBot = false): void {
    this.kills.unshift({ killer, victim, bot: involvesBot });
    if (this.kills.length > 3) this.kills.pop();

    this.killsList.replaceChildren(
      ...this.kills.map((entry) => {
        const item = document.createElement('li');
        if (entry.bot) item.classList.add('bot');

        const killer = document.createElement('span');
        killer.className = 'killer';
        killer.textContent = entry.killer;

        const arrow = document.createElement('span');
        arrow.className = 'arrow';
        arrow.textContent = '✖';

        const victim = document.createElement('span');
        victim.className = 'victim';
        victim.textContent = entry.victim;

        item.append(killer, arrow, victim);
        return item;
      })
    );
  }

  /** Schwierigkeit der KI anzeigen. */
  public setDifficulty(name: string): void {
    if (name === this.lastDifficulty) return;
    this.lastDifficulty = name;
    this.difficultyLine.textContent = `KI: ${name}`;
  }

  public setScoreboard(players: Player[], ownId: string): void {
    const rows = players
      .map(
        (player) =>
          `${player.id}:${player.name}:${player.score}:${player.alive}:${normalizeTeamId(player.team)}`
      )
      .join('|') + `#${ownId}`;

    if (rows === this.lastScoreSignature) return;
    this.lastScoreSignature = rows;

    const sorted = [...players].sort((a, b) => b.score - a.score).slice(0, 5);
    this.scoreList.replaceChildren(
      ...sorted.map((player) => {
        const item = document.createElement('li');
        if (player.id === ownId) item.classList.add('me');

        const team = normalizeTeamId(player.team);
        if (team !== 'none') item.classList.add('team-tag', `team-${team}`);

        const swatch = document.createElement('span');
        swatch.className = 'swatch';
        // Im Teammodus zeigt der Punkt die Teamfarbe, sonst die Spielerfarbe
        swatch.style.background =
          team === 'none' ? `#${player.color.toString(16).padStart(6, '0')}` : teamCss(team);

        const name = document.createElement('span');
        name.className = 'name';
        if (player.isBot) name.classList.add('bot');
        name.textContent = player.alive ? player.name : `${player.name} ✝`;

        const points = document.createElement('span');
        points.className = 'points';
        points.textContent = String(player.score);

        item.append(swatch, name, points);
        return item;
      })
    );
  }

  /**
   * Kleine FPS-Anzeige oben links (Erfolgskontrolle der Optimierung).
   *
   * Neben den Bildern pro Sekunde stehen die Draw-Calls des letzten Frames -
   * daran sieht man direkt, ob das Verschmelzen der Bauwerke wirkt.
   */
  public setFps(fps: number, drawCalls = 0): void {
    const value = Math.max(0, Math.round(fps));
    const text = `${value} FPS · ${drawCalls} DC`;
    if (text === this.lastFpsText) return;
    this.lastFpsText = text;

    this.fpsElement.textContent = text;
    // Unter 40 fps wird die Anzeige rot - dann lohnt ein Blick auf die Regler
    this.fpsElement.classList.toggle('low', value < 40);
  }
}
