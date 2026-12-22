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

import { JoinOverlay, saveName, saveLook, saveMode } from './JoinOverlay.ts';
import type { JoinSelection } from './JoinOverlay.ts';


/**
 * JoinOverlayFlow - Teil von JoinOverlay (ausgelagert, gleiche Logik).
 */
export class JoinOverlayFlow {
  constructor(private readonly overlay: JoinOverlay) {}

  public refresh(): void {
    for (const [id, button] of this.overlay.modeButtons) {
      JoinOverlay.setActive(button, id === this.overlay.gameMode);
    }
    for (const [id, button] of this.overlay.createRoundButtons) {
      JoinOverlay.setActive(button, (id === 'endless') === this.overlay.createEndless);
    }

    this.overlay.createFriendly.classList.toggle('on', this.overlay.createFriendlyFire);
    this.overlay.createFriendly.setAttribute('aria-pressed', String(this.overlay.createFriendlyFire));
    this.overlay.createFriendlyState.textContent = this.overlay.createFriendlyFire ? 'an' : 'aus';

    for (const [id, button] of this.overlay.teamButtons) {
      JoinOverlay.setActive(button, id === this.overlay.team);
      // Nur im Teammodus zu gebrauchen - im FFA bleibt die Reihe stumm
      button.disabled = this.overlay.gameMode !== 'team';
    }
    this.overlay.teamLine.classList.toggle('inactive', this.overlay.gameMode !== 'team');

    for (const [id, button] of this.overlay.skinButtons) {
      JoinOverlay.setActive(button, id === this.overlay.skinId);
    }
    for (const [id, button] of this.overlay.accentButtons) {
      JoinOverlay.setActive(button, id === this.overlay.accentColor);
    }
    for (const [id, button] of this.overlay.backpackButtons) {
      JoinOverlay.setActive(button, id === this.overlay.backpackId);
    }

    // Der Akzent faerbt die Chips mit, damit die Wahl sofort sichtbar ist
    const accent = ACCENT_COLORS[this.overlay.accentColor];
    this.overlay.skinRow.style.setProperty('--accent', accent.css);
    this.overlay.backpackRow.style.setProperty('--accent', accent.css);
    this.overlay.modeRow.style.setProperty('--accent', accent.css);

    // Info-Box und 3D-Buehne zeigen denselben Stand wie die Chips
    this.overlay.joinOverlayPanels.updateCharacterInfo();
  }

  public toggleCreateForm(): void {
    const open = this.overlay.createForm.classList.contains('hidden');
    this.overlay.createForm.classList.toggle('hidden', !open);
    this.overlay.createToggle.setAttribute('aria-expanded', String(open));
    this.overlay.createToggle.classList.toggle('on', open);

    if (open) {
      // Name vorschlagen: "Raum von Karsten"
      if (this.overlay.createName.value.trim().length === 0) {
        const playerName = this.overlay.input.value.trim().slice(0, this.overlay.maxLength);
        if (playerName.length > 0) this.overlay.createName.value = `Raum von ${playerName}`;
      }
      this.overlay.createName.focus();
      this.overlay.createName.select();
    }
  }

  /** Passwort abfragen; `null` heisst abgebrochen. */
  public askPassword(roomName: string): Promise<string | null> {
    // Zweiter Klick waehrend eines offenen Dialogs: der erste zaehlt.
    if (this.overlay.resolvePassword) return Promise.resolve(null);

    this.overlay.passwordRoomName.textContent = roomName;
    this.overlay.passwordInput.value = '';
    this.overlay.passwordError.textContent = '';
    this.overlay.passwordDialog.classList.remove('hidden');
    this.overlay.passwordInput.focus();

    return new Promise((resolve) => {
      this.overlay.resolvePassword = resolve;
    });
  }

  public answerPassword(password: string | null): void {
    const trimmed = password === null ? null : password.trim();
    if (trimmed !== null && trimmed.length === 0) {
      this.overlay.passwordError.textContent = 'Bitte das Passwort eingeben.';
      this.overlay.passwordInput.focus();
      return;
    }

    const resolve = this.overlay.resolvePassword;
    this.overlay.resolvePassword = null;
    this.overlay.passwordDialog.classList.add('hidden');
    resolve?.(trimmed);
  }

  public closePasswordDialog(): void {
    if (!this.overlay.resolvePassword) return;
    const resolve = this.overlay.resolvePassword;
    this.overlay.resolvePassword = null;
    this.overlay.passwordDialog.classList.add('hidden');
    resolve(null);
  }

  public stopRefreshTimer(): void {
    if (this.overlay.refreshTimer !== 0) {
      window.clearInterval(this.overlay.refreshTimer);
      this.overlay.refreshTimer = 0;
    }
  }

  /** Auswahl abschicken: merken, Overlay zu, Promise aufloesen. */
  public finish(selection: JoinSelection): void {
    saveName(selection.name);
    saveLook(selection);
    saveMode(selection.gameMode, selection.team);
    this.overlay.resolveSelection?.(selection);
    this.overlay.resolveSelection = null;
    this.overlay.joinOverlayView.hide();
  }

  /** Namen pruefen; bei leerem Feld steht der Hinweis unter dem Button. */
  public readName(): string | null {
    const name = this.overlay.input.value.trim().replace(/\s+/g, ' ').slice(0, this.overlay.maxLength);

    if (name.length === 0) {
      this.overlay.joinOverlayView.setError('Bitte einen Namen eingeben.');
      this.overlay.input.focus();
      return null;
    }

    this.overlay.joinOverlayView.setError('');
    return name;
  }
}
