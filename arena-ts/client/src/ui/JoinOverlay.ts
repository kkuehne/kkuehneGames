import {
  ACCENT_COLORS,
  ACCENT_COLOR_IDS,
  BACKPACKS,
  BACKPACK_IDS,
  DEFAULT_SKIN_CONFIG,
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
  TEAM_IDS,
  normalizeGameMode,
  normalizeTeamChoice,
  type GameModeId,
  type TeamChoice,
} from '@arena/shared/teams/TeamConfig';

export interface JoinOverlayOptions {
  /** Vorbelegung (z. B. aus localStorage) */
  initialName?: string;
  maxLength?: number;
  /** Vorbelegung fuer Skin, Akzent und Rucksack */
  initialLook?: Partial<SkinConfig>;
  /** Vorbelegung fuer Spielmodus und Team (z. B. aus der URL) */
  initialGameMode?: GameModeId;
  initialTeam?: TeamChoice;
}

/** Name plus gewaehlter Look - das schickt der Client beim Join mit. */
export interface JoinSelection extends SkinConfig {
  name: string;
  /** 'ffa' (jeder gegen jeden) oder 'team' (Blau gegen Rot) */
  gameMode: GameModeId;
  /** Team-Wahl im Teammodus: automatisch, fest blau oder fest rot */
  team: TeamChoice;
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
 * JoinOverlay - Startbildschirm mit Name und Charakter-Auswahl.
 *
 * Unter dem Namensfeld stehen drei kompakte Reihen: Skin (4), Akzentfarbe (6)
 * und Rucksack (4). Name und Look landen in localStorage, damit der eigene
 * Charakter beim naechsten Start schon eingestellt ist. `waitForSelection()`
 * loest erst beim Klick aus - der Colyseus-Join passiert also erst danach.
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
  private readonly skinButtons = new Map<SkinId, HTMLButtonElement>();
  private readonly accentButtons = new Map<AccentColorId, HTMLButtonElement>();
  private readonly backpackButtons = new Map<BackpackId, HTMLButtonElement>();
  private readonly modeButtons = new Map<GameModeId, HTMLButtonElement>();
  private readonly teamButtons = new Map<TeamChoice, HTMLButtonElement>();

  private skinId: SkinId;
  private accentColor: AccentColorId;
  private backpackId: BackpackId;
  private gameMode: GameModeId;
  private team: TeamChoice;

  private resolveSelection: ((selection: JoinSelection) => void) | null = null;

  constructor(options: JoinOverlayOptions = {}) {
    this.maxLength = options.maxLength ?? 16;

    this.root = JoinOverlay.require('joinOverlay');
    this.input = JoinOverlay.require('joinName') as HTMLInputElement;
    this.button = JoinOverlay.require('joinButton') as HTMLButtonElement;
    this.error = JoinOverlay.require('joinError');

    this.input.maxLength = this.maxLength;
    this.input.value = (options.initialName ?? loadSavedName()).slice(0, this.maxLength);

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
    this.refresh();

    this.button.addEventListener('click', () => this.submit());
    this.input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') this.submit();
    });
  }

  /** Wartet auf den Klick und gibt Name plus Look zurueck. */
  public waitForSelection(): Promise<JoinSelection> {
    if (this.resolveSelection) {
      return Promise.reject(new Error('JoinOverlay: Auswahl laeuft bereits'));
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

  public hide(): void {
    this.root.classList.add('hidden');
  }

  private submit(): void {
    const name = this.input.value.trim().replace(/\s+/g, ' ').slice(0, this.maxLength);

    if (name.length === 0) {
      this.error.textContent = 'Bitte einen Namen eingeben.';
      this.input.focus();
      return;
    }

    const selection: JoinSelection = {
      name,
      skinId: this.skinId,
      accentColor: this.accentColor,
      backpackId: this.backpackId,
      gameMode: this.gameMode,
      team: this.team,
    };

    saveName(name);
    saveLook(selection);
    saveMode(this.gameMode, this.team);
    this.resolveSelection?.(selection);
    this.resolveSelection = null;
    this.hide();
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

      button.append(name, role);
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
      button.title = `${backpack.name} · ${backpack.hint}`;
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
   * Die Wahl entscheidet, ob der Server Teams verteilt. Die Team-Reihe
   * darunter ist nur im Teammodus aktiv.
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

  /** Team-Wahl im Teammodus: automatisch (Ausgleich), fest Blau oder fest Rot. */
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

  private refresh(): void {
    for (const [id, button] of this.modeButtons) {
      JoinOverlay.setActive(button, id === this.gameMode);
    }
    for (const [id, button] of this.teamButtons) {
      JoinOverlay.setActive(button, id === this.team);
      button.disabled = this.gameMode !== 'team';
    }
    // Ohne Teammodus ist die Team-Reihe sichtbar, aber ausgegraut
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
