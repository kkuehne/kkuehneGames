/**
 * CharacterMotor - der Fall-Zustand eines Spielers auf dem Server.
 *
 * Der Client rechnet seine Bewegung selbst und schickt nur Positionen; der
 * Server sieht also keine Sprungbögen, sondern eine Punktfolge. Diese Klasse
 * macht daraus einen Sturz: sie merkt sich den hoechsten Punkt seit dem
 * Verlassen des Bodens und erkennt die Landung daran, dass die Figur nicht
 * mehr faellt.
 *
 * Sie entscheidet **nicht** ueber Schaden - das macht `GameRoom` mit den
 * Regeln aus `shared/customization/FallDamage.ts`. Hier steht nur, wie tief es
 * ging und welche Ausnahmen waehrend des Falls gemeldet wurden:
 *
 * - Gleitschirm benutzt (`setGliding`)
 * - Sprungpad-Flug (`markJumpPad`)
 * - Bodenplatte unter den Fuessen gebaut (`markFloorBuilt`)
 * - Landung im Wasser (y <= 0, kommt aus der Position selbst)
 */

export interface FallEvent {
  /** Vom hoechsten Punkt bis zur Landung (m) */
  readonly fallDistance: number;
  /** Wurde in diesem Fall der Gleitschirm benutzt? */
  readonly gliderUsed: boolean;
  /** Kam der Absprung von einem Sprungpad? */
  readonly jumpPadFlight: boolean;
  /** Wurde waehrend des Falls eine Bodenplatte unter dem Spieler gebaut? */
  readonly floorBuiltBelow: boolean;
  /** Landepunkt (Fussposition) */
  readonly landingY: number;
}

export interface CharacterMotorSnapshot {
  readonly airborne: boolean;
  readonly peakY: number;
  readonly lastY: number;
  readonly gliding: boolean;
  readonly fallDistance: number;
}

/** So viel Hoehenaenderung nach unten gilt als "hat den Boden verlassen". */
const AIRBORNE_EPSILON = 0.12;
/** So viel Hoehenaenderung nach oben gilt noch als "steht". */
const LANDED_EPSILON = 0.02;
/** Standarddauer eines Sprungpad-Flugs (ms) - deckt auch lange Boegen ab. */
const JUMP_PAD_FLIGHT_MS = 8000;

export class CharacterMotor {
  private lastY = 0;
  private peakY = 0;
  private airborne = false;
  private gliding = false;
  private glideUsed = false;
  private jumpPadUntil = 0;
  private floorBuiltDuringFall = false;
  /** Liege-Stellung (Taste C) - reine Haltung, kein Fall-Zustand. */
  private prone = false;

  constructor(feetY = 0) {
    this.reset(feetY);
  }

  /** Nach Respawn/Rundenwechsel: steht wieder auf dem Boden. */
  public reset(feetY: number): void {
    this.lastY = feetY;
    this.peakY = feetY;
    this.airborne = false;
    this.gliding = false;
    this.glideUsed = false;
    this.jumpPadUntil = 0;
    this.floorBuiltDuringFall = false;
    // Aufstehen gehoert zum Respawn: niemand startet liegend in die Runde.
    this.prone = false;
  }

  /** Liegt die Figur gerade? */
  public get isProne(): boolean {
    return this.prone;
  }

  /** Liege-Stellung setzen (Taste C bzw. Aufstehen). */
  public setProne(value: boolean): void {
    this.prone = value === true;
  }

  /** Umschalten und den neuen Zustand zurueckgeben. */
  public toggleProne(): boolean {
    this.prone = !this.prone;
    return this.prone;
  }

  /** Gleitschirm auf/zu. Einmal benutzt, schuetzt er den ganzen Sturz. */
  public setGliding(active: boolean): void {
    this.gliding = active;
    if (active) this.glideUsed = true;
  }

  /** Sprungpad benutzt - der Flug ist bis `now + durationMs` vom Fallschaden ausgenommen. */
  public markJumpPad(now: number, durationMs = JUMP_PAD_FLIGHT_MS): void {
    this.jumpPadUntil = Math.max(this.jumpPadUntil, now + Math.max(0, durationMs));
  }

  /**
   * Eine Bodenplatte wurde unter dem Spieler gebaut.
   *
   * Zaehlt nur, wenn die Figur gerade faellt - wer steht, braucht die Ausnahme
   * nicht, und wer spaeter springt, soll nicht dauerhaft immun sein.
   */
  public markFloorBuilt(): void {
    if (this.airborne) this.floorBuiltDuringFall = true;
  }

  /** Aktuelle Fallstrecke (0 = steht). */
  public fallDistance(feetY = this.lastY): number {
    return this.airborne ? Math.max(0, this.peakY - feetY) : 0;
  }

  public get snapshot(): CharacterMotorSnapshot {
    return {
      airborne: this.airborne,
      peakY: this.peakY,
      lastY: this.lastY,
      gliding: this.gliding,
      fallDistance: this.fallDistance(),
    };
  }

  /**
   * Neue Fussposition verarbeiten.
   *
   * Gibt genau dann ein `FallEvent` zurueck, wenn eine Landung erkannt wurde -
   * sonst `null`. Der Aufrufer wendet die Fallregeln an.
   */
  public update(feetY: number, now: number, groundedHint?: boolean): FallEvent | null {
    if (!Number.isFinite(feetY)) return null;

    // Der Raum kann per Raycast sagen, ob unter den Fuessen Boden liegt. Das
    // ist genauer als die blosse Hoehendifferenz: beim Herunterlaufen einer
    // Rampe sinkt die Figur zwar, sie faellt aber nicht.
    if (groundedHint === true) {
      const event = this.airborne ? this.land(feetY, now) : null;
      this.airborne = false;
      this.peakY = feetY;
      this.lastY = feetY;
      return event;
    }

    if (groundedHint === false) {
      if (!this.airborne) {
        this.airborne = true;
        this.peakY = feetY;
        this.glideUsed = false;
        this.floorBuiltDuringFall = false;
      }
      this.peakY = Math.max(this.peakY, feetY);
      this.lastY = feetY;
      return null;
    }

    // Ohne Hinweis (Tests, alte Aufrufer): Landung daran erkennen, dass die
    // Figur nicht mehr faellt.
    if (!this.airborne) {
      // Abstieg um mehr als die Toleranz = Boden verlassen. Der hoechste Punkt
      // ist die letzte Standposition; beim Sprung ist das praktisch der
      // Scheitel, weil der Client die Steigphase nicht als Sturz meldet.
      if (feetY < this.lastY - AIRBORNE_EPSILON) {
        this.airborne = true;
        this.peakY = this.lastY;
        this.glideUsed = false;
        this.floorBuiltDuringFall = false;
      }
      this.lastY = feetY;
      return null;
    }

    if (feetY > this.peakY) this.peakY = feetY;

    // Landung: die Figur faellt nicht mehr (gleiche Hoehe oder wieder hoch).
    // Der Client schickt 20 x pro Sekunde - ein stehender Koerper liegt exakt
    // auf derselben Zahl, eine Landung ist damit eindeutig.
    const landed = feetY >= this.lastY - LANDED_EPSILON;
    this.lastY = feetY;
    if (!landed) return null;

    return this.land(feetY, now);
  }

  /** Landung verbuchen und den Fall-Zustand zuruecksetzen. */
  private land(feetY: number, now: number): FallEvent {
    const event: FallEvent = {
      fallDistance: Math.max(0, this.peakY - feetY),
      gliderUsed: this.glideUsed,
      jumpPadFlight: now <= this.jumpPadUntil,
      floorBuiltBelow: this.floorBuiltDuringFall,
      landingY: feetY,
    };

    this.airborne = false;
    this.peakY = feetY;
    this.gliding = false;
    this.glideUsed = false;
    this.jumpPadUntil = 0;
    this.floorBuiltDuringFall = false;

    return event;
  }
}
