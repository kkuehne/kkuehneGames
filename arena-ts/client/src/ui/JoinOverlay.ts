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
const BACKPACK_ABILITY_HINTS: Readonly<Record<string, string>> = {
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

function saveName(name: string): void {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    /* Speichern ist optional */
  }
}

function saveLook(look: SkinConfig): void {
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

function saveMode(gameMode: GameModeId, team: TeamChoice): void {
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
  private readonly root: HTMLElement;
  private readonly input: HTMLInputElement;
  private readonly button: HTMLButtonElement;
  private readonly error: HTMLElement;
  private readonly maxLength: number;

  private readonly skinRow: HTMLElement;
  private readonly accentRow: HTMLElement;
  private readonly backpackRow: HTMLElement;
  private readonly modeRow: HTMLElement;
  private readonly teamRow: HTMLElement;
  private readonly teamLine: HTMLElement;

  // --- Lobby: Raeume und eigener Raum ------------------------------------
  private readonly roomList: HTMLElement;
  private readonly roomListEmpty: HTMLElement;
  private readonly roomListError: HTMLElement;
  private readonly roomRefresh: HTMLButtonElement;
  private readonly createToggle: HTMLButtonElement;
  private readonly createForm: HTMLElement;
  private readonly createName: HTMLInputElement;
  private readonly createRoundRow: HTMLElement;
  private readonly createFriendly: HTMLButtonElement;
  private readonly createFriendlyState: HTMLElement;
  private readonly createPassword: HTMLInputElement;
  private readonly createButton: HTMLButtonElement;
  private readonly passwordDialog: HTMLElement;
  private readonly passwordRoomName: HTMLElement;
  private readonly passwordInput: HTMLInputElement;
  private readonly passwordError: HTMLElement;
  private readonly passwordCancel: HTMLButtonElement;
  private readonly passwordOk: HTMLButtonElement;

  private readonly skinButtons = new Map<SkinId, HTMLButtonElement>();
  private readonly accentButtons = new Map<AccentColorId, HTMLButtonElement>();
  private readonly backpackButtons = new Map<BackpackId, HTMLButtonElement>();
  private readonly modeButtons = new Map<GameModeId, HTMLButtonElement>();
  private readonly teamButtons = new Map<TeamChoice, HTMLButtonElement>();
  private readonly createRoundButtons = new Map<'limit' | 'endless', HTMLButtonElement>();

  private skinId: SkinId;
  private accentColor: AccentColorId;
  private backpackId: BackpackId;
  private gameMode: GameModeId;
  private team: TeamChoice;
  private createEndless = false;
  private createFriendlyFire = false;

  private readonly getAvailableRooms: (() => Promise<RoomListing[]>) | null;
  private readonly refreshIntervalMs: number;
  private rooms: RoomListing[] = [];
  private refreshTimer = 0;
  private refreshing = false;
  /** Erst nach dem ersten Abruf darf "kein Raum offen" stehen */
  private loadedOnce = false;
  private resolveSelection: ((selection: JoinSelection) => void) | null = null;

  /** Laeuft gerade ein Passwort-Dialog? (Ergebnis kommt als Promise) */
  private resolvePassword: ((password: string | null) => void) | null = null;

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

    this.buildSkinButtons();
    this.buildAccentButtons();
    this.buildBackpackButtons();
    this.buildModeButtons();
    this.buildTeamButtons();
    this.buildRoundButtons();
    this.refresh();

    this.button.addEventListener('click', () => this.submitQuickStart());
    this.input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') this.submitQuickStart();
    });

    this.roomRefresh.addEventListener('click', () => void this.refreshRoomList());
    this.createToggle.addEventListener('click', () => this.toggleCreateForm());
    this.createFriendly.addEventListener('click', () => {
      this.createFriendlyFire = !this.createFriendlyFire;
      this.refresh();
    });
    this.createButton.addEventListener('click', () => this.submitCreateRoom());
    this.createName.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        this.submitCreateRoom();
      }
    });

    this.passwordOk.addEventListener('click', () => this.answerPassword(this.passwordInput.value));
    this.passwordCancel.addEventListener('click', () => this.answerPassword(null));
    this.passwordInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        this.answerPassword(this.passwordInput.value);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        this.answerPassword(null);
      }
    });
  }

  /** Wartet auf den Klick und gibt Name, Look und Raum-Wahl zurueck. */
  public waitForSelection(): Promise<JoinSelection> {
    if (this.resolveSelection) {
      return Promise.reject(new Error('JoinOverlay: Auswahl läuft bereits'));
    }

    this.input.focus();
    this.input.select();

    return new Promise((resolve) => {
      this.resolveSelection = resolve;
    });
  }

  /** Nur der Name (aeltere Aufrufer). */
  public async waitForName(): Promise<string> {
    return (await this.waitForSelection()).name;
  }

  /** Startmenue zeigen (auch nach "Raum verlassen") und Liste nachladen. */
  public show(): void {
    this.root.classList.remove('hidden');
    this.setError('');
    this.input.focus();
    this.input.select();
    void this.refreshRoomList();
    this.stopRefreshTimer();
    if (this.getAvailableRooms) {
      this.refreshTimer = window.setInterval(() => void this.refreshRoomList(), this.refreshIntervalMs);
    }
  }

  public hide(): void {
    this.root.classList.add('hidden');
    this.stopRefreshTimer();
    this.closePasswordDialog();
  }

  /** Fehler beim Verbinden anzeigen (falsches Passwort, Server weg, ...). */
  public showError(message: string): void {
    this.setError(message);
  }

  // --- Aktionen -----------------------------------------------------------

  /** Schnellstart: der Server sucht einen offenen Raum oder oeffnet einen. */
  private submitQuickStart(): void {
    const name = this.readName();
    if (!name) return;

    this.finish({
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
  private async joinListedRoom(room: RoomListing): Promise<void> {
    const name = this.readName();
    if (!name) return;

    let password: string | undefined;
    if (room.hasPassword) {
      const entered = await this.askPassword(room.roomName);
      if (entered === null) return;
      password = entered;
    }

    this.finish({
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
  private submitCreateRoom(): void {
    const name = this.readName();
    if (!name) return;

    this.finish({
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

  /** Auswahl abschicken: merken, Overlay zu, Promise aufloesen. */
  private finish(selection: JoinSelection): void {
    saveName(selection.name);
    saveLook(selection);
    saveMode(selection.gameMode, selection.team);
    this.resolveSelection?.(selection);
    this.resolveSelection = null;
    this.hide();
  }

  /** Namen pruefen; bei leerem Feld steht der Hinweis unter dem Button. */
  private readName(): string | null {
    const name = this.input.value.trim().replace(/\s+/g, ' ').slice(0, this.maxLength);

    if (name.length === 0) {
      this.setError('Bitte einen Namen eingeben.');
      this.input.focus();
      return null;
    }

    this.setError('');
    return name;
  }

  private setError(message: string): void {
    this.error.textContent = message;
  }

  // --- Raumliste ----------------------------------------------------------

  private stopRefreshTimer(): void {
    if (this.refreshTimer !== 0) {
      window.clearInterval(this.refreshTimer);
      this.refreshTimer = 0;
    }
  }

  /**
   * Raumliste vom Server holen und zeichnen.
   *
   * Laeuft im Takt von `refreshIntervalMs`, solange das Menue offen ist -
   * man sieht also, wenn ein Freund einen Raum oeffnet oder einer voll wird.
   * Ein Fehler (Server weg) steht als Zeile in der Liste, das Menue bleibt
   * bedienbar.
   */
  private async refreshRoomList(): Promise<void> {
    if (this.refreshing) return;
    if (!this.getAvailableRooms) {
      this.rooms = [];
      this.renderRooms();
      this.roomListError.textContent = 'Raumliste nicht verfügbar.';
      this.roomListError.classList.remove('hidden');
      return;
    }

    this.refreshing = true;
    this.roomRefresh.classList.add('busy');
    try {
      this.rooms = await this.getAvailableRooms();
      this.roomListError.classList.add('hidden');
      this.roomListError.textContent = '';
    } catch (error) {
      this.rooms = [];
      this.roomListError.textContent =
        error instanceof Error ? error.message : 'Raumliste nicht abrufbar.';
      this.roomListError.classList.remove('hidden');
    } finally {
      this.refreshing = false;
      this.roomRefresh.classList.remove('busy');
      this.loadedOnce = true;
      this.renderRooms();
    }
  }

  private renderRooms(): void {
    this.roomList.replaceChildren();
    this.roomListEmpty.classList.toggle('hidden', !this.loadedOnce || this.rooms.length > 0);

    for (const room of this.rooms) {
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
      join.addEventListener('click', () => void this.joinListedRoom(room));

      row.append(main, join);
      this.roomList.append(row);
    }
  }

  private toggleCreateForm(): void {
    const open = this.createForm.classList.contains('hidden');
    this.createForm.classList.toggle('hidden', !open);
    this.createToggle.setAttribute('aria-expanded', String(open));
    this.createToggle.classList.toggle('on', open);

    if (open) {
      // Name vorschlagen: "Raum von Karsten"
      if (this.createName.value.trim().length === 0) {
        const playerName = this.input.value.trim().slice(0, this.maxLength);
        if (playerName.length > 0) this.createName.value = `Raum von ${playerName}`;
      }
      this.createName.focus();
      this.createName.select();
    }
  }

  // --- Passwort-Dialog ----------------------------------------------------

  /** Passwort abfragen; `null` heisst abgebrochen. */
  private askPassword(roomName: string): Promise<string | null> {
    // Zweiter Klick waehrend eines offenen Dialogs: der erste zaehlt.
    if (this.resolvePassword) return Promise.resolve(null);

    this.passwordRoomName.textContent = roomName;
    this.passwordInput.value = '';
    this.passwordError.textContent = '';
    this.passwordDialog.classList.remove('hidden');
    this.passwordInput.focus();

    return new Promise((resolve) => {
      this.resolvePassword = resolve;
    });
  }

  private answerPassword(password: string | null): void {
    const trimmed = password === null ? null : password.trim();
    if (trimmed !== null && trimmed.length === 0) {
      this.passwordError.textContent = 'Bitte das Passwort eingeben.';
      this.passwordInput.focus();
      return;
    }

    const resolve = this.resolvePassword;
    this.resolvePassword = null;
    this.passwordDialog.classList.add('hidden');
    resolve?.(trimmed);
  }

  private closePasswordDialog(): void {
    if (!this.resolvePassword) return;
    const resolve = this.resolvePassword;
    this.resolvePassword = null;
    this.passwordDialog.classList.add('hidden');
    resolve(null);
  }

  // --- Auswahl ------------------------------------------------------------

  private buildSkinButtons(): void {
    this.skinRow.replaceChildren();

    for (const id of SKIN_IDS) {
      const skin = SKINS[id];
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'look-chip';
      button.title = skin.tagline;
      button.dataset.skin = id;

      const name = document.createElement('strong');
      name.textContent = skin.name;
      const role = document.createElement('span');
      role.textContent = skin.role;

      // Spezialangriff auf der Karte: Name + ein Satz Wirkung (Q)
      const skill = SKILLS[skin.skill];
      const skillLine = document.createElement('em');
      skillLine.className = 'look-skill';
      skillLine.textContent = `${skill.key} · ${skill.label}`;
      const skillNote = document.createElement('span');
      skillNote.className = 'look-skill-note';
      skillNote.textContent = skill.description;
      button.title = `${skin.tagline}\n${skill.label} (${skill.key}): ${skill.description}`;

      button.append(name, role, skillLine, skillNote);
      button.addEventListener('click', () => {
        this.skinId = id;
        this.refresh();
      });

      this.skinButtons.set(id, button);
      this.skinRow.append(button);
    }
  }

  private buildAccentButtons(): void {
    this.accentRow.replaceChildren();

    for (const id of ACCENT_COLOR_IDS) {
      const accent = ACCENT_COLORS[id];
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'accent-swatch';
      button.title = accent.name;
      button.setAttribute('aria-label', `Akzentfarbe ${accent.name}`);
      button.dataset.accent = id;
      button.style.setProperty('--accent', accent.css);

      button.addEventListener('click', () => {
        this.accentColor = id;
        this.refresh();
      });

      this.accentButtons.set(id, button);
      this.accentRow.append(button);
    }
  }

  private buildBackpackButtons(): void {
    this.backpackRow.replaceChildren();

    for (const id of BACKPACK_IDS) {
      const backpack = BACKPACKS[id];
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'look-chip compact';
      button.title = `${backpack.name} - ${backpack.hint}`;
      button.dataset.backpack = id;

      const name = document.createElement('strong');
      name.textContent = backpack.short;
      const role = document.createElement('span');
      role.textContent = BACKPACK_ABILITY_HINTS[backpack.ability.kind];

      button.append(name, role);
      button.addEventListener('click', () => {
        this.backpackId = id;
        this.refresh();
      });

      this.backpackButtons.set(id, button);
      this.backpackRow.append(button);
    }
  }

  /**
   * Spielmodus: "Jeder gegen jeden" oder "Team Blau / Team Rot".
   *
   * Die Wahl steht im Spielmodus-Block oben (wie im gewohnten Startmenue) und
   * entscheidet, ob der Server Teams verteilt. Sie gilt beim Oeffnen eines
   * eigenen Raums; laufende Raeume behalten ihren Modus.
   */
  private buildModeButtons(): void {
    this.modeRow.replaceChildren();

    for (const id of GAME_MODE_IDS) {
      const mode = GAME_MODES[id];
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'look-chip';
      button.title = mode.hint;
      button.dataset.mode = id;

      const name = document.createElement('strong');
      name.textContent = mode.name;
      const detail = document.createElement('span');
      detail.textContent = id === 'team' ? 'Blau gegen Rot' : 'Ohne Teams';

      button.append(name, detail);
      button.addEventListener('click', () => {
        this.gameMode = id;
        this.refresh();
      });

      this.modeButtons.set(id, button);
      this.modeRow.append(button);
    }
  }

  /**
   * Team-Wahl im Teammodus: automatisch (Ausgleich), fest Blau oder fest Rot.
   *
   * Sie steht im gewohnten Spielmodus-Block oben und ist nur im Teammodus
   * bedienbar. Der Modus selbst gilt beim Oeffnen eines eigenen Raums -
   * laufende Raeume behalten ihren eigenen.
   */
  private buildTeamButtons(): void {
    this.teamRow.replaceChildren();

    const choices: Array<{ id: TeamChoice; label: string; accent: string }> = [
      { id: 'auto', label: 'Auto', accent: '#94a3b8' },
      { id: 'blue', label: TEAMS.blue.name, accent: TEAMS.blue.css },
      { id: 'red', label: TEAMS.red.name, accent: TEAMS.red.css },
    ];

    for (const choice of choices) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'look-chip compact';
      button.title =
        choice.id === 'auto'
          ? 'Der Server verteilt dich auf das kleinere Team'
          : `Fest in ${choice.label} spielen`;
      button.dataset.team = choice.id;
      button.style.setProperty('--accent', choice.accent);

      const name = document.createElement('strong');
      name.textContent = choice.label;
      button.append(name);

      button.addEventListener('click', () => {
        this.team = choice.id;
        this.refresh();
      });

      this.teamButtons.set(choice.id, button);
      this.teamRow.append(button);
    }
  }

  /** Formular des eigenen Raums: nur die Rundenart - Modus und Team stehen oben. */
  private buildRoundButtons(): void {
    this.createRoundRow.replaceChildren();

    const rounds: Array<{ id: 'limit' | 'endless'; label: string; detail: string; hint: string }> = [
      {
        id: 'limit',
        label: 'Kill-Limit',
        detail: 'bis 15 / 25 Kills',
        hint: 'Runde endet bei 15 bzw. 25 Kills',
      },
      {
        id: 'endless',
        label: 'Endlos',
        detail: 'kein Zeitlimit',
        hint: 'Kein Zeitlimit, die Karte bleibt stehen',
      },
    ];

    for (const round of rounds) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'look-chip';
      button.title = round.hint;
      button.dataset.round = round.id;

      const name = document.createElement('strong');
      name.textContent = round.label;
      const detail = document.createElement('span');
      detail.textContent = round.detail;

      button.append(name, detail);
      button.addEventListener('click', () => {
        this.createEndless = round.id === 'endless';
        this.refresh();
      });

      this.createRoundButtons.set(round.id, button);
      this.createRoundRow.append(button);
    }
  }

  private refresh(): void {
    for (const [id, button] of this.modeButtons) {
      JoinOverlay.setActive(button, id === this.gameMode);
    }
    for (const [id, button] of this.createRoundButtons) {
      JoinOverlay.setActive(button, (id === 'endless') === this.createEndless);
    }

    this.createFriendly.classList.toggle('on', this.createFriendlyFire);
    this.createFriendly.setAttribute('aria-pressed', String(this.createFriendlyFire));
    this.createFriendlyState.textContent = this.createFriendlyFire ? 'an' : 'aus';

    for (const [id, button] of this.teamButtons) {
      JoinOverlay.setActive(button, id === this.team);
      // Nur im Teammodus zu gebrauchen - im FFA bleibt die Reihe stumm
      button.disabled = this.gameMode !== 'team';
    }
    this.teamLine.classList.toggle('inactive', this.gameMode !== 'team');

    for (const [id, button] of this.skinButtons) {
      JoinOverlay.setActive(button, id === this.skinId);
    }
    for (const [id, button] of this.accentButtons) {
      JoinOverlay.setActive(button, id === this.accentColor);
    }
    for (const [id, button] of this.backpackButtons) {
      JoinOverlay.setActive(button, id === this.backpackId);
    }

    // Der Akzent faerbt die Chips mit, damit die Wahl sofort sichtbar ist
    const accent = ACCENT_COLORS[this.accentColor];
    this.skinRow.style.setProperty('--accent', accent.css);
    this.backpackRow.style.setProperty('--accent', accent.css);
    this.modeRow.style.setProperty('--accent', accent.css);
  }

  private static setActive(button: HTMLButtonElement, active: boolean): void {
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', active ? 'true' : 'false');
  }

  private static require(id: string): HTMLElement {
    const element = document.getElementById(id);
    if (!element) throw new Error(`JoinOverlay: #${id} fehlt im HTML`);
    return element;
  }
}
