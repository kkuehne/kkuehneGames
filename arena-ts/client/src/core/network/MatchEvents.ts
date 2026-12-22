import { getWeaponStats } from '@arena/shared/weapons/WeaponTypes';

import type {
  BotsChangedMessage,
  BuildRejectedMessage,
  DifficultyChangedMessage,
  DryFireMessage,
  FriendlyFireChangedMessage,
  MatchEndedMessage,
  MatchStartedMessage,
  RoundModeChangedMessage,
  RoundStartedMessage,
  WeaponAutoSwitchedMessage,
} from './NetworkMessages.ts';

import type { GameApp } from '../GameApp.ts';

/** Klartext fuer die Ablehnungsgruende des Servers (Statuszeile). */
const BUILD_REJECTION_LABELS: Readonly<Record<string, string>> = {
  'kein-halt': 'kein Halt - erst Boden, Gelaende oder Bauteil darunter',
  'kein-platz': 'kein Platz - hier steht eine Figur',
  belegt: 'Feld belegt',
  ausserhalb: 'ausserhalb der Arena',
  limit: 'Bauteil-Limit erreicht',
  cooldown: 'zu schnell',
  'runde-beendet': 'Runde beendet',
  ungueltig: 'ungueltiges Feld',
  'unbekannter-typ': 'unbekanntes Bauteil',
};

/**
 * MatchEvents - Runde, Raum und Servereinstellungen.
 *
 * Meldungen, die vor allem die Statuszeile und das Siegerpodest betreffen.
 * Aus GameApp.hookRoom ausgelagert: gleiche Logik (Rumpf zeichengenau verschoben), die
 * Handler haengen weiterhin am Raum-Objekt im NetworkManager.
 */
export class MatchEvents {
  constructor(private readonly app: GameApp) {}

  // Siegerehrung: Podest mit Top 3 und Countdown bis zur neuen Welt
  public onMatchEnded(message: MatchEndedMessage): void {
    this.app.matchOverlay.show(message);
    this.app.hud.setStatus(
      `${message.winnerTitle || `${message.winner.name} gewinnt`} · ${message.winner.kills}/${
        message.target
      } - neue Welt in ${Math.round(message.durationMs / 1000)} s`
    );
  }

  // Nach dem Reset: neue Welt, Punkte und HP zurueck
  public onMatchStarted(message: MatchStartedMessage): void {
    this.app.matchOverlay.hide();
    this.app.hud.hideDeath();
    this.app.hud.setStatus(`Neue Welt wird geladen · Runde ${message.round}`);
  }

  public onLeave(): void {
    this.app.hud.setConnected(false);
    this.app.hud.setStatus('Verbindung getrennt');
    // Zurueck ins Startmenue: `playLoop` baut nach dieser Meldung den
    // Lobby-Browser auf. Der Raum hat uns verlassen ("Raum verlassen",
    // Server zu, Kick) - in allen Faellen derselbe Weg.
    this.app.endSession?.();
  }

  // Neue Runde: die Welt baut sich im naechsten Frame ueber den neuen Seed neu auf
  public onRoundStarted(message: RoundStartedMessage): void {
    this.app.matchOverlay.hide();
    this.app.hud.hideDeath();
    this.app.hud.setStatus(`Neue Karte · Runde ${message.round}`);
  }

  public onRoundModeChanged(message: RoundModeChangedMessage): void {
    this.app.hud.setStatus(
      message.endless ? 'Endlosmodus: kein Zeitlimit' : 'Rundentimer läuft wieder'
    );
  }

  public onDifficultyChanged(message: DifficultyChangedMessage): void {
    this.app.hud.setDifficulty(message.name);
    this.app.hud.setStatus(`KI-Schwierigkeit: ${message.name}`);
  }

  public onBotsChanged(message: BotsChangedMessage): void {
    this.app.hud.setStatus(`${message.count} Bots im Spiel`);
  }

  public onFriendlyFireChanged(message: FriendlyFireChangedMessage): void {
    this.app.hud.setStatus(
      message.friendlyFire
        ? 'Friendly Fire an - Teamkameraden nehmen Schaden'
        : 'Friendly Fire aus - Freundschutz aktiv'
    );
  }

  public onBuildRejected(message: BuildRejectedMessage): void {
    const label = BUILD_REJECTION_LABELS[message.reason] ?? message.reason;
    this.app.hud.setStatus(`Bauen abgelehnt: ${label}`);
  }

  public onDryFire(message: DryFireMessage): void {
    this.app.audio.dryFire();
    this.app.hud.showNoAmmo();
    this.app.hud.setStatus(`${getWeaponStats(message.weaponId).name}: KEINE MUNITION!`);
  }

  public onWeaponAutoSwitched(message: WeaponAutoSwitchedMessage): void {
    this.app.hud.setStatus(`Keine Munition - gewechselt zu ${getWeaponStats(message.weaponId).name}`);
  }
}
