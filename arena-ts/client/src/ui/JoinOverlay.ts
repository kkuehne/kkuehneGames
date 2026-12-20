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

export interface JoinOverlayOptions {
  /** Vorbelegung (z. B. aus localStorage) */
  initialName?: string;
  maxLength?: number;
  /** Vorbelegung fuer Skin, Akzent und Rucksack */
  initialLook?: Partial<SkinConfig>;
}

/** Name plus gewaehlter Look - das schickt der Client beim Join mit. */
export interface JoinSelection extends SkinConfig {
  name: string;
}

const NAME_KEY = 'arena-ts.player-name';
const LOOK_KEY = 'arena-ts.player-look';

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

/**
 * JoinOverlay - Startbildschirm mit Name und Charakter-Auswahl.
 *
 * Unter dem Namensfeld stehen drei kompakte Reihen: Skin (4), Akzentfarbe (6)
 * und Rucksack (3). Name und Look landen in localStorage, damit der eigene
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
  private readonly skinButtons = new Map<SkinId, HTMLButtonElement>();
  private readonly accentButtons = new Map<AccentColorId, HTMLButtonElement>();
  private readonly backpackButtons = new Map<BackpackId, HTMLButtonElement>();

  private skinId: SkinId;
  private accentColor: AccentColorId;
  private backpackId: BackpackId;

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

    this.buildSkinButtons();
    this.buildAccentButtons();
    this.buildBackpackButtons();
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
    };

    saveName(name);
    saveLook(selection);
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
      button.title = backpack.hint;
      button.dataset.backpack = id;

      const name = document.createElement('strong');
      name.textContent = backpack.name;

      button.append(name);
      button.addEventListener('click', () => {
        this.backpackId = id;
        this.refresh();
      });

      this.backpackButtons.set(id, button);
      this.backpackRow.append(button);
    }
  }

  private refresh(): void {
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
