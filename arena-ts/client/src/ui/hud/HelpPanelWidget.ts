import { requireElement } from './dom.ts';

/** Eine Zeile der Hilfe: Tasten und was sie tun. */
interface HelpEntry {
  keys: string;
  text: string;
}

/**
 * Die vollstaendige Belegung - hier und nur hier.
 *
 * Die schmale Zeile unten zeigt sechs Tasten; alles andere (Springen,
 * Nachladen, Slots, Truhe, Ablegen, KI-Stufe, Endlos) steht in dieser Liste,
 * die [H] auf- und zuklappt.
 */
const HELP_ENTRIES: readonly HelpEntry[] = [
  { keys: 'W A S D', text: 'Laufen' },
  { keys: 'Maus', text: 'Umsehen' },
  { keys: 'Shift', text: 'Sprint (kostet Ausdauer)' },
  { keys: 'Leertaste', text: 'Springen · Gleitschirm im Fall' },
  { keys: 'C', text: 'Hinlegen und aufstehen' },
  { keys: 'V', text: 'Perspektive (Ego / Schulter)' },
  { keys: 'Linksklick', text: 'Schiessen' },
  { keys: 'R', text: 'Nachladen' },
  { keys: '1 – 5', text: 'Waffen-Slot waehlen' },
  { keys: 'Mausrad', text: 'Waffe wechseln · mit Rechts: Bauteil' },
  { keys: 'Rechtsklick', text: 'Bau-Vorschau, Bau beim Loslassen' },
  { keys: 'Mittlere Taste', text: 'Turbo-Bau (halten)' },
  { keys: 'E', text: 'Truhe oeffnen / Waffe tauschen' },
  { keys: 'G', text: 'Waffe in der Hand ablegen' },
  { keys: 'F', text: 'Rucksack-Faehigkeit · Zielfernrohr' },
  { keys: 'Q', text: 'Spezialangriff des Charakters' },
  { keys: 'N', text: 'KI-Stufe durchschalten' },
  { keys: 'T', text: 'Endlosmodus umschalten' },
  { keys: 'H', text: 'Diese Hilfe auf- und zuklappen' },
];

/**
 * HelpPanelWidget - die Kurz-Hilfe hinter [H].
 *
 * Baut die Liste einmal aus `HELP_ENTRIES` und blendet sie danach nur noch
 * ein und aus. Kein Zustand ausser "offen oder zu".
 */
export class HelpPanelWidget {
  private readonly panel: HTMLElement;
  private open = false;

  public constructor() {
    this.panel = requireElement('helpPanel');

    const list = requireElement('helpList');
    list.replaceChildren(
      ...HELP_ENTRIES.map((entry) => {
        const term = document.createElement('dt');
        term.textContent = entry.keys;

        const detail = document.createElement('dd');
        detail.textContent = entry.text;

        const row = document.createElement('div');
        row.className = 'help-row';
        row.append(term, detail);
        return row;
      })
    );
  }

  public get isOpen(): boolean {
    return this.open;
  }

  /** Umschalten; Rueckgabe ist der neue Zustand. */
  public toggle(): boolean {
    this.setOpen(!this.open);
    return this.open;
  }

  public setOpen(open: boolean): void {
    this.open = open;
    this.panel.classList.toggle('hidden', !open);
  }
}
