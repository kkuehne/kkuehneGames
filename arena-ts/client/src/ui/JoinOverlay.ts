import { JoinOverlayFlow } from './JoinOverlayFlow.ts';
import { JoinOverlayPanels } from './JoinOverlayPanels.ts';
import { JoinOverlayRooms } from './JoinOverlayRooms.ts';
import { JoinOverlayView } from './JoinOverlayView.ts';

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

/**
 * Wohin der Klick fuehren soll.
 *
 * Das Startmenue entscheidet nicht mehr selbst ueber `joinOrCreate`, sondern
 * gibt die Wahl weiter: Schnellstart (findet oder oeffnet einen Raum), Beitritt
 * in einen gelisteten Raum oder ein eigener Raum mit Name und Passwort.
 */
export type RoomChoice =
  | { kind: 'quick' }
  | { kind: 'join'; roomId: string; password?: string }
  | {
      kind: 'create';
      roomName: string;
      gameMode: GameModeId;
      endless: boolean;
      friendlyFire: boolean;
      password?: string;
    };

export interface JoinOverlayOptions {
  /** Vorbelegung (z. B. aus localStorage) */
  initialName?: string;
  maxLength?: number;
  /** Vorbelegung fuer Skin, Akzent und Rucksack */
  initialLook?: Partial<SkinConfig>;
  /** Vorbelegung fuer Spielmodus und Team (z. B. aus der URL) */
  initialGameMode?: GameModeId;
  initialTeam?: TeamChoice;
  /** Raumliste vom Server (`NetworkManager.getAvailableRooms`) */
  getAvailableRooms?: () => Promise<RoomListing[]>;
  /** Nachlade-Takt der Raumliste, solange das Menue offen ist (ms) */
  refreshIntervalMs?: number;
}

/** Name, Look und Raum-Wahl - das schickt der Client beim Join mit. */
export interface JoinSelection extends SkinConfig {
  name: string;
  /** 'ffa' (jeder gegen jeden) oder 'team' (Blau gegen Rot) */
  gameMode: GameModeId;
  /** Team-Wahl im Teammodus: automatisch, fest blau oder fest rot */
  team: TeamChoice;
  /** Wohin es geht: Schnellstart, gelisteter Raum oder eigener Raum */
  room: RoomChoice;
}

const NAME_KEY = 'arena-ts.player-name';
const LOOK_KEY = 'arena-ts.player-look';
const MODE_KEY = 'arena-ts.player-mode';

/** Kurzzeile unter dem Rucksack-Chip. */
export const BACKPACK_ABILITY_HINTS: Readonly<Record<string, string>> = {
  drop_ammo: 'Team-Paket',
  drop_build: 'Baupaket',
  heal: 'Heilung',
  passive_glider: 'Gleitschirm',
};

/** Gemerkter Name aus localStorage (oder leer). */
export function loadSavedName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
}

/** Gemerkter Look aus localStorage; fehlende Felder kommen aus dem Standard. */
export function loadSavedLook(): SkinConfig {
  try {
    const raw = localStorage.getItem(LOOK_KEY);
    if (!raw) return { ...DEFAULT_SKIN_CONFIG };
    return normalizeSkinConfig(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_SKIN_CONFIG };
  }
}

export function saveName(name: string): void {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    /* Speichern ist optional */
  }
}

export function saveLook(look: SkinConfig): void {
  try {
    localStorage.setItem(LOOK_KEY, JSON.stringify(look));
  } catch {
    /* Speichern ist optional */
  }
}

/** Gemerkter Spielmodus samt Team-Wahl (localStorage, sonst FFA/auto). */
export function loadSavedMode(): { gameMode: GameModeId; team: TeamChoice } {
  try {
    const raw = localStorage.getItem(MODE_KEY);
    if (!raw) return { gameMode: 'ffa', team: 'auto' };

    const parsed = JSON.parse(raw) as { gameMode?: unknown; team?: unknown };
    return {
      gameMode: normalizeGameMode(parsed.gameMode),
      team: normalizeTeamChoice(parsed.team),
    };
  } catch {
    return { gameMode: 'ffa', team: 'auto' };
  }
}

export function saveMode(gameMode: GameModeId, team: TeamChoice): void {
  try {
    localStorage.setItem(MODE_KEY, JSON.stringify({ gameMode, team }));
  } catch {
    /* Speichern ist optional */
  }
}

/**
 * JoinOverlay - Startbildschirm mit Name, Charakter und Raum-Wahl.
 *
 * Aufbau von oben nach unten:
 *
 * 1. Name
 * 2. Spielmodus und Team - im gewohnten Block wie frueher: Modus-Chips
 *    ("Jeder gegen jeden" / "Team Blau / Team Rot"), darunter die Team-Wahl
 *    (Auto / Team Blau / Team Rot). Jede Auswahl gibt es genau **einmal**.
 * 3. Charakter: Skin, Akzentfarbe, Rucksack
 * 4. **Laufende Raeume** - automatisch aktualisierte Liste aus dem Server
 *    (Name, Modus-Badge, Spielerzahl, Schloss, Beitreten-Button)
 * 5. **Neuen Raum oeffnen** - Formular mit Name, Rundenart, Friendly Fire und
 *    optionalem Passwort. Modus und Team stehen oben und gelten beim Oeffnen.
 * 6. Schnellstart: findet einen offenen Raum oder oeffnet einen
 *
 * `waitForSelection()` loest erst beim Klick aus - der Colyseus-Join passiert
 * also erst danach. Name und Look landen in localStorage.
 */
export class JoinOverlay {
  public readonly root: HTMLElement;
  public readonly input: HTMLInputElement;
  public readonly button: HTMLButtonElement;
  public readonly error: HTMLElement;
  public readonly maxLength: number;

  public readonly skinRow: HTMLElement;
  public readonly accentRow: HTMLElement;
  public readonly backpackRow: HTMLElement;
  public readonly modeRow: HTMLElement;
  public readonly teamRow: HTMLElement;
  public readonly teamLine: HTMLElement;

  // --- Lobby: Raeume und eigener Raum ------------------------------------
  public readonly roomList: HTMLElement;
  public readonly roomListEmpty: HTMLElement;
  public readonly roomListError: HTMLElement;
  public readonly roomRefresh: HTMLButtonElement;
  public readonly createToggle: HTMLButtonElement;
  public readonly createForm: HTMLElement;
  public readonly createName: HTMLInputElement;
  public readonly createRoundRow: HTMLElement;
  public readonly createFriendly: HTMLButtonElement;
  public readonly createFriendlyState: HTMLElement;
  public readonly createPassword: HTMLInputElement;
  public readonly createButton: HTMLButtonElement;
  public readonly passwordDialog: HTMLElement;
  public readonly passwordRoomName: HTMLElement;
  public readonly passwordInput: HTMLInputElement;
  public readonly passwordError: HTMLElement;
  public readonly passwordCancel: HTMLButtonElement;
  public readonly passwordOk: HTMLButtonElement;

  public readonly skinButtons = new Map<SkinId, HTMLButtonElement>();
  public readonly accentButtons = new Map<AccentColorId, HTMLButtonElement>();
  public readonly backpackButtons = new Map<BackpackId, HTMLButtonElement>();
  public readonly modeButtons = new Map<GameModeId, HTMLButtonElement>();
  public readonly teamButtons = new Map<TeamChoice, HTMLButtonElement>();
  public readonly createRoundButtons = new Map<'limit' | 'endless', HTMLButtonElement>();

  public skinId: SkinId;
  public accentColor: AccentColorId;
  public backpackId: BackpackId;
  public gameMode: GameModeId;
  public team: TeamChoice;
  public createEndless = false;
  public createFriendlyFire = false;

  public readonly getAvailableRooms: (() => Promise<RoomListing[]>) | null;
  public readonly refreshIntervalMs: number;
  public rooms: RoomListing[] = [];
  public refreshTimer = 0;
  public refreshing = false;
  /** Erst nach dem ersten Abruf darf "kein Raum offen" stehen */
  public loadedOnce = false;
  public resolveSelection: ((selection: JoinSelection) => void) | null = null;

  /** Laeuft gerade ein Passwort-Dialog? (Ergebnis kommt als Promise) */
  public resolvePassword: ((password: string | null) => void) | null = null;

  constructor(options: JoinOverlayOptions = {}) {
    this.maxLength = options.maxLength ?? 16;
    this.getAvailableRooms = options.getAvailableRooms ?? null;
    this.refreshIntervalMs = options.refreshIntervalMs ?? 3000;

    this.root = JoinOverlay.require('joinOverlay');
    this.input = JoinOverlay.require('joinName') as HTMLInputElement;
    this.button = JoinOverlay.require('joinButton') as HTMLButtonElement;
    this.error = JoinOverlay.require('joinError');

    this.roomList = JoinOverlay.require('roomList');
    this.roomListEmpty = JoinOverlay.require('roomListEmpty');
    this.roomListError = JoinOverlay.require('roomListError');
    this.roomRefresh = JoinOverlay.require('roomRefresh') as HTMLButtonElement;
    this.createToggle = JoinOverlay.require('createRoomToggle') as HTMLButtonElement;
    this.createForm = JoinOverlay.require('createRoomForm');
    this.createName = JoinOverlay.require('newRoomName') as HTMLInputElement;
    this.createRoundRow = JoinOverlay.require('newRoomRound');
    this.createFriendly = JoinOverlay.require('newRoomFriendly') as HTMLButtonElement;
    this.createFriendlyState = JoinOverlay.require('newRoomFriendlyState');
    this.createPassword = JoinOverlay.require('newRoomPassword') as HTMLInputElement;
    this.createButton = JoinOverlay.require('createRoomButton') as HTMLButtonElement;
    this.passwordDialog = JoinOverlay.require('passwordDialog');
    this.passwordRoomName = JoinOverlay.require('passwordRoomName');
    this.passwordInput = JoinOverlay.require('passwordInput') as HTMLInputElement;
    this.passwordError = JoinOverlay.require('passwordError');
    this.passwordCancel = JoinOverlay.require('passwordCancel') as HTMLButtonElement;
    this.passwordOk = JoinOverlay.require('passwordOk') as HTMLButtonElement;

    this.input.maxLength = this.maxLength;
    this.input.value = (options.initialName ?? loadSavedName()).slice(0, this.maxLength);
    this.createName.maxLength = ROOM_NAME_MAX_LENGTH;
    this.createPassword.maxLength = ROOM_PASSWORD_MAX_LENGTH;

    const saved = normalizeSkinConfig({ ...loadSavedLook(), ...options.initialLook });
    this.skinId = saved.skinId;
    this.accentColor = saved.accentColor;
    this.backpackId = saved.backpackId;

    this.skinRow = JoinOverlay.require('skinChoices');
    this.accentRow = JoinOverlay.require('accentChoices');
    this.backpackRow = JoinOverlay.require('backpackChoices');
    this.modeRow = JoinOverlay.require('modeChoices');
    this.teamRow = JoinOverlay.require('teamChoices');
    this.teamLine = JoinOverlay.require('teamChoiceLine');

    const savedMode = loadSavedMode();
    this.gameMode = normalizeGameMode(options.initialGameMode ?? savedMode.gameMode);
    this.team = normalizeTeamChoice(options.initialTeam ?? savedMode.team);

    this.joinOverlayPanels.buildSkinButtons();
    this.joinOverlayPanels.buildAccentButtons();
    this.joinOverlayPanels.buildBackpackButtons();
    this.joinOverlayPanels.buildModeButtons();
    this.joinOverlayPanels.buildTeamButtons();
    this.joinOverlayPanels.buildRoundButtons();
    this.joinOverlayFlow.refresh();

    this.button.addEventListener('click', () => this.submitQuickStart());
    this.input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') this.submitQuickStart();
    });

    this.roomRefresh.addEventListener('click', () => void this.joinOverlayRooms.refreshRoomList());
    this.createToggle.addEventListener('click', () => this.joinOverlayFlow.toggleCreateForm());
    this.createFriendly.addEventListener('click', () => {
      this.createFriendlyFire = !this.createFriendlyFire;
      this.joinOverlayFlow.refresh();
    });
    this.createButton.addEventListener('click', () => this.submitCreateRoom());
    this.createName.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        this.submitCreateRoom();
      }
    });

    this.passwordOk.addEventListener('click', () => this.joinOverlayFlow.answerPassword(this.passwordInput.value));
    this.passwordCancel.addEventListener('click', () => this.joinOverlayFlow.answerPassword(null));
    this.passwordInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        this.joinOverlayFlow.answerPassword(this.passwordInput.value);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        this.joinOverlayFlow.answerPassword(null);
      }
    });
  }

  /** Schnellstart: der Server sucht einen offenen Raum oder oeffnet einen. */
  public submitQuickStart(): void {
    const name = this.joinOverlayFlow.readName();
    if (!name) return;

    this.joinOverlayFlow.finish({
      name,
      skinId: this.skinId,
      accentColor: this.accentColor,
      backpackId: this.backpackId,
      gameMode: this.gameMode,
      team: this.team,
      room: { kind: 'quick' },
    });
  }

  /** Beitritt in einen Raum aus der Liste - mit Passwort-Abfrage, falls noetig. */
  public async joinListedRoom(room: RoomListing): Promise<void> {
    const name = this.joinOverlayFlow.readName();
    if (!name) return;

    let password: string | undefined;
    if (room.hasPassword) {
      const entered = await this.joinOverlayFlow.askPassword(room.roomName);
      if (entered === null) return;
      password = entered;
    }

    this.joinOverlayFlow.finish({
      name,
      skinId: this.skinId,
      accentColor: this.accentColor,
      backpackId: this.backpackId,
      gameMode: this.gameMode,
      team: this.team,
      room: { kind: 'join', roomId: room.roomId, password },
    });
  }

  /** Eigener Raum mit Name, Modus, Rundenart, Friendly Fire und Passwort. */
  public submitCreateRoom(): void {
    const name = this.joinOverlayFlow.readName();
    if (!name) return;

    this.joinOverlayFlow.finish({
      name,
      skinId: this.skinId,
      accentColor: this.accentColor,
      backpackId: this.backpackId,
      gameMode: this.gameMode,
      team: this.team,
      room: {
        kind: 'create',
        roomName: this.createName.value,
        gameMode: this.gameMode,
        endless: this.createEndless,
        friendlyFire: this.createFriendlyFire,
        password: this.createPassword.value,
      },
    });
  }

  public static setActive(button: HTMLButtonElement, active: boolean): void {
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', active ? 'true' : 'false');
  }

  public static require(id: string): HTMLElement {
    const element = document.getElementById(id);
    if (!element) throw new Error(`JoinOverlay: #${id} fehlt im HTML`);
    return element;
  }

  public readonly joinOverlayPanels = new JoinOverlayPanels(this);
  public readonly joinOverlayRooms = new JoinOverlayRooms(this);
  public readonly joinOverlayFlow = new JoinOverlayFlow(this);
  public readonly joinOverlayView = new JoinOverlayView(this);

  /** Delegiert an JoinOverlayView. */
  public show(): void {
    this.joinOverlayView.show();
  }

  /** Delegiert an JoinOverlayView. */
  public hide(): void {
    this.joinOverlayView.hide();
  }

  /** Delegiert an JoinOverlayView. */
  public showError(message: string): void {
    this.joinOverlayView.showError(message);
  }

  /** Delegiert an JoinOverlayView. */
  public waitForSelection(): Promise<JoinSelection> {
    return this.joinOverlayView.waitForSelection();
  }

  /** Delegiert an JoinOverlayView. */
  public waitForName(): Promise<string> {
    return this.joinOverlayView.waitForName();
  }
}
