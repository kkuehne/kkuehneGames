import { NETWORK } from '@arena/shared/config/GameConfig';
import type { GameState } from '@arena/shared/schema/GameState';
import { normalizeTeamId, teamCss, teamName, type GameModeId } from '@arena/shared/teams/TeamConfig';
import type { Room } from 'colyseus.js';

import { loadSavedLook, loadSavedMode, type JoinSelection } from '../ui/JoinOverlay.ts';

import {
  resolveBotCount,
  resolveDifficulty,
  resolveEndless,
  resolveGameMode,
  resolveLook,
  resolveSeed,
  resolveTeam,
  resolveUnlockAll,
} from './StartupOptions.ts';

import type { GameApp } from './GameApp.ts';

/**
 * RoomFlow - Startmenue, Raum-Beitritt und Rueckkehr ins Menue.
 *
 * Der Zyklus laeuft, bis der Browser die Seite schliesst: Raum waehlen,
 * beitreten, warten bis der Raum endet ("Raum verlassen", Kick, Fehler), dann
 * zurueck in den Lobby-Browser. Dazu die Klartexte fuer Beitrittsfehler und der
 * Hinweis, wenn ein Raum anders laeuft als gewaehlt.
 *
 * Aus GameApp ausgelagert: gleiche Logik.
 */
export class RoomFlow {
  constructor(private readonly app: GameApp) {}

  /**
   * Startmenue -> Raum -> zurueck ins Startmenue.
   *
   * Der Zyklus laeuft, bis der Browser die Seite schliesst: "Raum verlassen"
   * im HUD trennt die Verbindung sauber, danach steht wieder der Lobby-Browser.
   * Auch ein Abbruch durch den Server landet hier - kein toter Bildschirm.
   */
  public async playLoop(): Promise<void> {
    for (;;) {
      const selection = await this.chooseRoom();
      if (!selection) return;

      const joined = await this.enterRoom(selection);
      if (!joined) continue;

      // Warten, bis der Raum endet: "Raum verlassen", Verbindungsabbruch oder
      // ein Fehler - `onLeave` loest in allen Faellen dieselbe Anzeige aus.
      await new Promise<void>((resolve) => {
        this.app.endSession = resolve;
      });
      this.app.endSession = null;

      this.prepareLobby();
    }
  }

  /** Auf die Wahl im Startmenue warten (beim ersten Mal ggf. der URL-Schnellstart). */
  public async chooseRoom(): Promise<JoinSelection | null> {
    const urlName = new URLSearchParams(window.location.search).get('name');

    if (urlName && urlName.trim().length > 0 && !this.app.urlQuickStartUsed) {
      this.app.urlQuickStartUsed = true;
      const savedMode = loadSavedMode();
      return {
        name: urlName.trim().slice(0, 16),
        ...resolveLook(loadSavedLook()),
        gameMode: resolveGameMode() ?? savedMode.gameMode,
        team: resolveTeam() ?? savedMode.team,
        room: { kind: 'quick' },
      };
    }

    this.app.joinOverlay?.show();
    return (await this.app.joinOverlay?.waitForSelection()) ?? null;
  }

  /**
   * Raum betreten: Schnellstart, gelisteter Raum oder eigener Raum.
   *
   * Schlaegt der Beitritt fehl (falsches Passwort, Server weg), steht die
   * Meldung im Startmenue - das Menue bleibt offen, ein neuer Versuch ist
   * jederzeit moeglich.
   */
  public async enterRoom(selection: JoinSelection): Promise<boolean> {
    const network = this.app.network;
    if (!network) return false;

    const common = {
      name: selection.name,
      difficulty: resolveDifficulty(),
      bots: resolveBotCount(),
      unlockAll: resolveUnlockAll(),
      seed: resolveSeed(),
      endless: resolveEndless(),
      skinId: selection.skinId,
      accentColor: selection.accentColor,
      backpackId: selection.backpackId,
      team: selection.team,
    };

    // Der Raum selbst wird fuer Ereignisse gebraucht, die keine eigene
    // NetworkManager-Methode haben (Baumhaus-Bruecken).
    let room: Room<GameState> | null = null;

    try {
      if (selection.room.kind === 'create') {
        // Eigener Raum: Name, Modus, Rundenart, Friendly Fire und Passwort
        room = await network.createRoom({
          ...common,
          roomName: selection.room.roomName,
          gameMode: selection.room.gameMode,
          endless: selection.room.endless || resolveEndless() === true,
          friendlyFire: selection.room.friendlyFire,
          password: selection.room.password,
        });
      } else if (selection.room.kind === 'join') {
        // Gelisteter Raum - ein Passwort geht nur mit, wenn eines noetig ist
        room = await network.joinRoom(selection.room.roomId, {
          ...common,
          gameMode: selection.gameMode,
          password: selection.room.password,
        });
      } else {
        // Schnellstart: findet einen offenen Raum oder oeffnet einen
        room = await network.connect(
          selection.name,
          resolveDifficulty(),
          resolveBotCount(),
          resolveUnlockAll(),
          resolveSeed(),
          resolveEndless(),
          {
            skinId: selection.skinId,
            accentColor: selection.accentColor,
            backpackId: selection.backpackId,
          },
          {
            gameMode: selection.gameMode,
            team: selection.team,
          }
        );
      }
    } catch (error) {
      console.error('Verbindung fehlgeschlagen:', error);
      this.app.hud.setConnected(false);
      this.app.hud.setStatus('Verbindung fehlgeschlagen');
      this.app.joinOverlay?.show();
      this.app.joinOverlay?.showError(RoomFlow.joinErrorMessage(error));
      return false;
    }

    this.app.joinOverlay?.hide();

    // Eigene Wahl merken: der Raum kann bereits mit einem anderen Modus laufen.
    this.app.joinChoice = { gameMode: selection.gameMode, team: selection.team };
    this.app.joinNoticeShown = false;
    // Der vorige Raum hatte seine eigene Karte - auch bei gleichem Seed wird
    // die Welt neu aufgebaut (`ensureWorld`).
    this.app.worldSetup.worldSeed = -1;

    this.app.hud.setConnected(true);
    this.app.hud.setStatus('bereit - First Person (V wechselt)');

    // `?bots=` wirkt auch beim Beitritt in einen bestehenden Raum: der Server
    // legt fehlende Bots nach bzw. nimmt ueberzaehlige heraus.
    const requestedBots = resolveBotCount();
    if (requestedBots !== undefined) network.sendSetBots(requestedBots);

    // `?endless=1` wirkt auch beim Beitritt in einen bestehenden Raum
    if (resolveEndless()) network.sendSetEndless(true);

    this.app.hookRoom(room ?? undefined);
    return true;
  }

  /**
   * Nach dem Verlassen eines Raums: zurueck ins Startmenue.
   *
   * Die alte Welt bleibt als Standbild hinter dem Menue stehen; der naechste
   * Raum baut ueber seinen Welt-Seed alles neu auf (`worldSeed = -1`).
   */
  public prepareLobby(): void {
    this.app.matchOverlay.hide();
    this.app.hud.hideDeath();
    this.app.hud.hideOverlay();
    this.app.hud.setConnected(false);
    this.app.hud.setStatus('nicht verbunden');
    this.app.worldSetup.worldSeed = -1;
    this.app.joinOverlay?.show();
  }

  /**
   * "Raum verlassen" im HUD: Verbindung sauber trennen.
   *
   * `leave(true)` meldet den Abschied an den Server (kein Reconnect-Fenster);
   * die Ankunft im Startmenue erledigt `onLeave` -> `playLoop`.
   */
  public leaveCurrentRoom(): void {
    if (!this.app.network?.connected) return;
    this.app.hud.setStatus('Raum wird verlassen ...');
    // Maus freigeben, damit das Startmenue bedienbar ist
    if (document.pointerLockElement) document.exitPointerLock();
    this.app.network.disconnect();
  }

  /** Lesbare Meldung fuer ein abgelehntes Passwort bzw. einen Join-Fehler. */
  public static joinErrorMessage(error: unknown): string {
    const code = (error as { code?: number } | null)?.code;
    const message = (error as { message?: string } | null)?.message ?? '';

    if (code === 4001 || /passwort/i.test(message)) {
      return 'Passwort falsch - bitte erneut versuchen.';
    }
    if (/full|maxClients|invalid_room_id/i.test(message)) {
      return 'Der Raum ist voll oder existiert nicht mehr.';
    }
    if (/ECONNREFUSED|Failed to fetch|NetworkError|network/i.test(message)) {
      return `Server nicht erreichbar - läuft Colyseus auf Port ${NETWORK.port}?`;
    }
    return message.length > 0 ? message : 'Beitritt fehlgeschlagen.';
  }

  /**
   * Hinweis, wenn der laufende Raum einen anderen Modus hat als die eigene Wahl.
   *
   * Ein Raum hat genau **einen** Modus: der erste Beitritt legt ihn fest
   * (`joinOrCreate`). Wer spaeter mit einer anderen Wahl dazukommt, spielt
   * trotzdem den Modus des Raums - das soll nicht stillschweigend passieren.
   * Der Hinweis kommt genau einmal pro Verbindung, direkt nach dem ersten
   * Zustand mit der eigenen Figur.
   */
  public announceRoomMode(state: GameState): void {
    if (this.app.joinNoticeShown || !this.app.joinChoice) return;

    const me = state.players.get(this.app.network?.sessionId ?? '');
    if (!me) return;
    this.app.joinNoticeShown = true;

    const roomMode: GameModeId = state.gameMode === 'team' ? 'team' : 'ffa';
    if (roomMode === this.app.joinChoice.gameMode) return;

    if (roomMode === 'team') {
      const team = normalizeTeamId(me.team);
      this.app.hud.showPickup(`Raum: ${teamName(team)}`, teamCss(team));
      this.app.hud.setStatus(
        `Dieser Raum läuft im Teammodus - du bist ${teamName(team)}.`
      );
      return;
    }

    this.app.hud.showPickup('Raum: Jeder gegen jeden', '#9ca3af');
    this.app.hud.setStatus(
      'Dieser Raum läuft im Modus Jeder gegen jeden - die Team-Wahl gilt erst in einem neuen Raum.'
    );
  }
}
