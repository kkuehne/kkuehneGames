import {
  ACCENT_COLORS,
  ACCENT_COLOR_IDS,
  BACKPACKS,
  BACKPACK_IDS,
  DEFAULT_SKIN_CONFIG,
  SKILLS,
  SKINS,
  SKIN_IDS,
  normalizeSkinConfig,
  type AccentColorId,
  type BackpackId,
  type SkinConfig,
  type SkinId,
} from '@arena/shared/customization/SkinConfig';
import {
  GAME_MODES,
  GAME_MODE_IDS,
  TEAMS,
  normalizeGameMode,
  normalizeTeamChoice,
  type GameModeId,
  type TeamChoice,
} from '@arena/shared/teams/TeamConfig';
import {
  ROOM_NAME_MAX_LENGTH,
  ROOM_PASSWORD_MAX_LENGTH,
  roomModeLabel,
  type RoomListing,
} from '@arena/shared/lobby/RoomLobby';
import type { JoinOverlay, JoinSelection } from './JoinOverlay.ts';
import { LobbyStage } from './lobby/LobbyStage.ts';


/**
 * JoinOverlayView - Teil von JoinOverlay (ausgelagert, gleiche Logik).
 *
 * Dazu gehoert die 3D-Buehne: sie wird beim ersten Oeffnen gebaut, laeuft nur,
 * solange das Startmenue sichtbar ist, und haelt im Match an.
 */
export class JoinOverlayView {
  private stage: LobbyStage | null = null;
  private pendingLook: SkinConfig | null = null;

  constructor(private readonly overlay: JoinOverlay) {}

  /** Startmenue zeigen (auch nach "Raum verlassen") und Liste nachladen. */
  public show(): void {
    this.overlay.root.classList.remove('hidden');
    this.setError('');
    this.overlay.input.focus();
    this.overlay.input.select();
    this.ensureStage();
    this.stage?.start();
    void this.overlay.joinOverlayRooms.refreshRoomList();
    this.overlay.joinOverlayFlow.stopRefreshTimer();
    if (this.overlay.getAvailableRooms) {
      this.overlay.refreshTimer = window.setInterval(() => void this.overlay.joinOverlayRooms.refreshRoomList(), this.overlay.refreshIntervalMs);
    }
  }

  public hide(): void {
    this.overlay.root.classList.add('hidden');
    // Im Match gibt es keine Buehne: Frame-Schleife aus, kein GPU-Takt
    this.stage?.stop();
    this.overlay.joinOverlayFlow.stopRefreshTimer();
    this.overlay.joinOverlayFlow.closePasswordDialog();
  }

  /**
   * Look an die 3D-Buehne geben.
   *
   * Die Buehne entsteht erst beim ersten `show()` - bis dahin wird der Look
   * nur gemerkt und beim Aufbau nachgeholt.
   */
  public setLook(look: SkinConfig): void {
    this.pendingLook = { ...look };
    this.stage?.setLook(look);
  }

  /** Buehne beim ersten Anzeigen bauen (WebGL darf hier nicht werfen). */
  private ensureStage(): void {
    if (this.stage) return;

    const canvas = document.getElementById('lobbyStage');
    if (!(canvas instanceof HTMLCanvasElement)) return;

    try {
      this.stage = new LobbyStage(canvas);
      if (this.pendingLook) this.stage.setLook(this.pendingLook);
    } catch (error) {
      // Ohne WebGL bleibt das Menue voll bedienbar, nur ohne Figur
      console.warn('3D-Buehne nicht verfuegbar:', error);
      canvas.classList.add('hidden');
    }
  }

  /** Fehler beim Verbinden anzeigen (falsches Passwort, Server weg, ...). */
  public showError(message: string): void {
    this.setError(message);
  }

  public setError(message: string): void {
    this.overlay.error.textContent = message;
  }

  /** Wartet auf den Klick und gibt Name, Look und Raum-Wahl zurueck. */
  public waitForSelection(): Promise<JoinSelection> {
    if (this.overlay.resolveSelection) {
      return Promise.reject(new Error('JoinOverlay: Auswahl läuft bereits'));
    }

    this.overlay.input.focus();
    this.overlay.input.select();

    return new Promise((resolve) => {
      this.overlay.resolveSelection = resolve;
    });
  }

  /** Nur der Name (aeltere Aufrufer). */
  public async waitForName(): Promise<string> {
    return (await this.waitForSelection()).name;
  }
}
