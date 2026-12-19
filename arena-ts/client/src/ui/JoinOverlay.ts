export interface JoinOverlayOptions {
  /** Vorbelegung (z. B. aus localStorage) */
  initialName?: string;
  maxLength?: number;
}

const STORAGE_KEY = 'arena-ts.player-name';

/** Gemerkter Name aus localStorage (oder leer). */
export function loadSavedName(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

function saveName(name: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, name);
  } catch {
    /* Speichern ist optional */
  }
}

/**
 * JoinOverlay - Startbildschirm mit Namenseingabe.
 *
 * Der Name wird in localStorage gemerkt, damit man ihn nicht bei jedem Start neu
 * tippen muss. `waitForName()` loest erst aus, wenn der Button gedrueckt wurde -
 * der Colyseus-Join passiert also erst danach.
 */
export class JoinOverlay {
  private readonly root: HTMLElement;
  private readonly input: HTMLInputElement;
  private readonly button: HTMLButtonElement;
  private readonly error: HTMLElement;
  private readonly maxLength: number;

  constructor(options: JoinOverlayOptions = {}) {
    this.maxLength = options.maxLength ?? 16;

    this.root = JoinOverlay.require('joinOverlay');
    this.input = JoinOverlay.require('joinName') as HTMLInputElement;
    this.button = JoinOverlay.require('joinButton') as HTMLButtonElement;
    this.error = JoinOverlay.require('joinError');

    this.input.maxLength = this.maxLength;
    this.input.value = (options.initialName ?? loadSavedName()).slice(0, this.maxLength);
  }

  /** Wartet auf den Klick und gibt den bereinigten Namen zurueck. */
  public waitForName(): Promise<string> {
    return new Promise((resolve) => {
      const submit = () => {
        const name = this.input.value.trim().replace(/\s+/g, ' ').slice(0, this.maxLength);

        if (name.length === 0) {
          this.error.textContent = 'Bitte einen Namen eingeben.';
          this.input.focus();
          return;
        }

        saveName(name);
        this.hide();
        resolve(name);
      };

      this.button.addEventListener('click', submit);
      this.input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') submit();
      });

      this.input.focus();
      this.input.select();
    });
  }

  public hide(): void {
    this.root.classList.add('hidden');
  }

  private static require(id: string): HTMLElement {
    const element = document.getElementById(id);
    if (!element) throw new Error(`JoinOverlay: #${id} fehlt im HTML`);
    return element;
  }
}
