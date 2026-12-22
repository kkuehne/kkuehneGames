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

import type { JoinOverlay } from './JoinOverlay.ts';


/**
 * JoinOverlayRooms - Teil von JoinOverlay (ausgelagert, gleiche Logik).
 */
export class JoinOverlayRooms {
  constructor(private readonly overlay: JoinOverlay) {}

  /**
   * Raumliste vom Server holen und zeichnen.
   *
   * Laeuft im Takt von `refreshIntervalMs`, solange das Menue offen ist -
   * man sieht also, wenn ein Freund einen Raum oeffnet oder einer voll wird.
   * Ein Fehler (Server weg) steht als Zeile in der Liste, das Menue bleibt
   * bedienbar.
   */
  public async refreshRoomList(): Promise<void> {
    if (this.overlay.refreshing) return;
    if (!this.overlay.getAvailableRooms) {
      this.overlay.rooms = [];
      this.renderRooms();
      this.overlay.roomListError.textContent = 'Raumliste nicht verfügbar.';
      this.overlay.roomListError.classList.remove('hidden');
      return;
    }

    this.overlay.refreshing = true;
    this.overlay.roomRefresh.classList.add('busy');
    try {
      this.overlay.rooms = await this.overlay.getAvailableRooms();
      this.overlay.roomListError.classList.add('hidden');
      this.overlay.roomListError.textContent = '';
    } catch (error) {
      this.overlay.rooms = [];
      this.overlay.roomListError.textContent =
        error instanceof Error ? error.message : 'Raumliste nicht abrufbar.';
      this.overlay.roomListError.classList.remove('hidden');
    } finally {
      this.overlay.refreshing = false;
      this.overlay.roomRefresh.classList.remove('busy');
      this.overlay.loadedOnce = true;
      this.renderRooms();
    }
  }

  public renderRooms(): void {
    this.overlay.roomList.replaceChildren();
    this.overlay.roomListEmpty.classList.toggle('hidden', !this.overlay.loadedOnce || this.overlay.rooms.length > 0);

    for (const room of this.overlay.rooms) {
      const row = document.createElement('li');
      row.className = 'room-row';
      row.dataset.roomId = room.roomId;

      const main = document.createElement('div');
      main.className = 'room-main';

      const name = document.createElement('strong');
      name.className = 'room-name';
      name.textContent = room.roomName;

      const meta = document.createElement('div');
      meta.className = 'room-meta';

      const badge = document.createElement('span');
      badge.className = `room-badge ${room.gameMode}`;
      badge.textContent = roomModeLabel(room);
      meta.append(badge);

      const count = document.createElement('span');
      count.className = 'room-count';
      count.textContent = `${room.playerCount} / ${room.maxClients}`;
      meta.append(count);

      if (room.hasPassword) {
        const lock = document.createElement('span');
        lock.className = 'room-lock';
        lock.textContent = '🔒';
        lock.title = 'Mit Passwort geschützt';
        meta.append(lock);
      }

      main.append(name, meta);

      const join = document.createElement('button');
      join.type = 'button';
      join.className = 'room-join';
      join.textContent = 'Beitreten';
      join.title = room.hasPassword
        ? `${room.roomName} betreten (Passwort noetig)`
        : `${room.roomName} betreten`;
      join.addEventListener('click', () => void this.overlay.joinListedRoom(room));

      row.append(main, join);
      this.overlay.roomList.append(row);
    }
  }
}
