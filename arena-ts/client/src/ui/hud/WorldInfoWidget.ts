import { requireElement } from './dom.ts';

/**
 * WorldInfoWidget - die dezente technische Zeile oben links.
 *
 * Steht direkt unter FPS / DC und sammelt, was frueher unten in der Mitte
 * stand: Verbindungszustand, Welt-Angaben (Seed, Groesse, Festungen,
 * Sprungpads) und das aktuell gewaehlte Bauteil. Klein, grau, ohne Rahmen -
 * wer spielt, schaut nicht hin; wer prueft, findet es sofort.
 */
export class WorldInfoWidget {
  private readonly dot: HTMLElement;
  private readonly status: HTMLElement;
  private readonly buildInfo: HTMLElement;
  private readonly buildPiece: HTMLElement;
  private lastStatus = '';
  private lastConnected: boolean | null = null;
  private lastPiece = '';
  private lastBuildActive: boolean | null = null;

  public constructor() {
    this.dot = requireElement('connection');
    this.status = requireElement('status');
    this.buildInfo = requireElement('buildInfo');
    this.buildPiece = requireElement('buildHintPiece');
  }

  /** Welt-/Kartentext (kommt aus WorldSetup beim Rundenstart). */
  public setStatus(text: string): void {
    if (text === this.lastStatus) return;
    this.lastStatus = text;
    this.status.textContent = text;
    this.status.title = text;
  }

  public setConnected(connected: boolean): void {
    if (connected === this.lastConnected) return;
    this.lastConnected = connected;
    this.dot.classList.toggle('online', connected);
    this.dot.classList.toggle('offline', !connected);
  }

  /** Aktuelles Bauteil der Bau-Vorschau; `active` leuchtet beim Bauen. */
  public setBuildPiece(pieceName: string, active: boolean): void {
    if (pieceName !== this.lastPiece) {
      this.lastPiece = pieceName;
      this.buildPiece.textContent = pieceName;
    }

    if (active !== this.lastBuildActive) {
      this.lastBuildActive = active;
      this.buildInfo.classList.toggle('active', active);
    }
  }
}
