import { requireElement } from './dom.ts';

/** Was die Zeile hervorheben soll - alles andere bleibt ruhig. */
export interface ControlState {
  sprinting: boolean;
  prone: boolean;
  building: boolean;
  turbo: boolean;
}

/**
 * ControlRowWidget - die eine schmale Tasten-Zeile unten in der Mitte.
 *
 * Vorher lagen dort zwei Kaesten uebereinander (`#buildHint` mit der
 * Bauanleitung und `#actionBar` mit den dynamischen Tasten). Jetzt gibt es
 * genau eine Zeile mit sechs Eintraegen: Sprint, Liegen, Sicht, Bauen, Turbo
 * und der Hilfe-Schalter. Die Taste leuchtet, solange sie wirkt; alles
 * Weitere (Bauteil, Welt, Verbindung) steht dezent oben links.
 */
export class ControlRowWidget {
  private readonly row: HTMLElement;
  private readonly helpToggle: HTMLButtonElement;
  private readonly items = new Map<string, HTMLElement>();
  private lastSignature = '';

  public constructor(onHelp: () => void) {
    this.row = requireElement('controlRow');
    this.helpToggle = requireElement('helpToggle') as HTMLButtonElement;

    for (const item of [...this.row.querySelectorAll<HTMLElement>('[data-control]')]) {
      const key = item.dataset.control;
      if (key) this.items.set(key, item);
    }

    this.helpToggle.addEventListener('click', onHelp);
  }

  /** Tasten hervorheben, die gerade wirken. DOM nur bei echter Aenderung. */
  public setState(state: ControlState): void {
    const signature = `${state.sprinting ? 1 : 0}${state.prone ? 1 : 0}${state.building ? 1 : 0}${state.turbo ? 1 : 0}`;
    if (signature === this.lastSignature) return;
    this.lastSignature = signature;

    this.items.get('sprint')?.classList.toggle('active', state.sprinting);
    this.items.get('prone')?.classList.toggle('active', state.prone);
    this.items.get('build')?.classList.toggle('active', state.building);
    this.items.get('turbo')?.classList.toggle('active', state.turbo);
  }

  /** Hilfe-Schalter: gedrueckt sieht er aus wie eine aktive Taste. */
  public setHelpOpen(open: boolean): void {
    this.helpToggle.classList.toggle('active', open);
    this.helpToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
}
