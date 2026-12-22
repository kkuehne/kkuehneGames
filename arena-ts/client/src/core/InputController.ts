import { CAMERA } from '@arena/shared/config/GameConfig';

export interface MovementInput {
  x: number;
  z: number;
}

export interface InputHandlers {
  /** Linksklick: schiessen (immer) */
  onPrimaryAction: () => void;
  /** R: nachladen */
  onSecondaryAction: () => void;
  /** Tasten 1..9: Waffen-Slot */
  onSlot: (index: number) => void;
  /** Mausrad ohne rechte Maustaste: Waffe durchschalten */
  onCycle: (direction: 1 | -1) => void;
  /** C: Hinlegen/Aufstehen */
  onToggleProne: () => void;
  /** N: Schwierigkeit der KI durchschalten */
  onCycleDifficulty: () => void;
  /** Rechtsklick gedrueckt: nur Vorschau, noch kein Bau */
  onBuildStart: () => void;
  /** Rechtsklick losgelassen: Einzelbau (nur wenn nicht gescrollt) */
  onBuildEnd: () => void;
  /** Rechtsklick abgebrochen (Fokus oder Pointer Lock weg) */
  onBuildCancel: () => void;
  /** Mausrad waehrend Rechtsklick: Wand -> Boden -> Rampe */
  onBuildCycle: (direction: 1 | -1) => void;
  /** Mittlere Maustaste (Mausrad-Klick) gedrueckt: Turbo-Bau startet sofort */
  onTurboStart: () => void;
  /** Mittlere Maustaste losgelassen: Turbo-Bau endet */
  onTurboEnd: () => void;
  /** Mittlere Maustaste abgebrochen (Fokus/Pointer Lock weg) */
  onTurboCancel: () => void;
  /** V: Perspektive */
  onToggleView: () => void;
  /** E: Loot-Truhe oeffnen */
  onInteract: () => void;
  /** G: Waffe in der Hand ablegen */
  onDropWeapon: () => void;
  /** + / -: Bot-Zahl erhoehen bzw. senken */
  onBotCount: (delta: number) => void;
  /** T: Endlosmodus (kein Rundentimer) umschalten */
  onToggleEndless: () => void;
  /** F: aktive Rucksack-Faehigkeit (Halten bleibt Zielfernrohr/Vorwaermen) */
  onAbility: () => void;
  /** Q: Spezialangriff des Charakters */
  onSkill: () => void;
  /** H: Hilfe auf- und zuklappen */
  onToggleHelp: () => void;
}

/**
 * InputController - Tastatur, Maus und Pointer Lock.
 *
 * Haelt nur den Eingabezustand. Was daraus folgt (Bewegung, Schuesse), entscheidet
 * GameApp.
 *
 * Die Maustasten sind strikt getrennt:
 * - **links** schiesst (immer),
 * - **rechts** zeigt nur die Bauvorschau und baut beim Loslassen ein Teil,
 * - **Mitte (Mausrad-Klick)** baut sofort im Turbo-Takt, solange sie haelt.
 *
 * Bauen liegt komplett auf der Maus; **Q** ist der Spezialangriff des
 * Charakters, **V** bleibt fuer die Perspektive.
 */
export class InputController {
  public yaw = 0;
  public pitch = 0;

  /** Blickbereich, wird je nach Perspektive gesetzt */
  public pitchMin: number = CAMERA.pitchMin;
  public pitchMax: number = CAMERA.pitchMax;

  private readonly keys = new Set<string>();
  private locked = false;
  /** Rechtsklick gehalten -> nur Vorschau, Bau beim Loslassen */
  private rightDown = false;
  /** Mittlere Taste gehalten -> Turbo-Bau */
  private middleDown = false;
  /** Linksklick gehalten -> Dauerfeuer moeglich */
  private leftDown = false;
  /** Maus-Empfindlichkeit (Zielfernrohr zoomt runter) */
  private sensitivityScale = 1;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly handlers: InputHandlers
  ) {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    document.addEventListener('pointerlockchange', this.handlePointerLockChange);
    document.addEventListener('mousemove', this.handleMouseMove);
    document.addEventListener('mousedown', this.handleMouseDown);
    window.addEventListener('mouseup', this.handleMouseUp);
    // Fallback: manche Browser schlucken das mouseup im Pointer Lock - dann
    // beendet der pointerup den Zug.
    window.addEventListener('pointerup', this.handlePointerUp);
    this.canvas.addEventListener('click', this.requestLock);
    this.canvas.addEventListener('wheel', this.handleWheel, { passive: false });
    // Mittlere Taste nicht als Autoscroll schlucken lassen
    this.canvas.addEventListener('auxclick', this.preventContextMenu);
    window.addEventListener('contextmenu', this.preventContextMenu);
  }

  public get pointerLocked(): boolean {
    return this.locked;
  }

  /** Abzug gehalten? Fuer Waffen mit Dauerfeuer und Minigun-Anlauf. */
  public get triggerHeld(): boolean {
    return this.leftDown;
  }

  /** Rechtsklick gehalten? Dann laeuft die Bauvorschau. */
  public get previewHeld(): boolean {
    return this.rightDown;
  }

  /** Mittlere Maustaste gehalten? Dann laeuft der Turbo-Bau. */
  public get turboHeld(): boolean {
    return this.middleDown;
  }

  /** Shift gehalten? Sprint - schneller laufen (nur mit Bewegung). */
  public get sprinting(): boolean {
    return this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
  }

  /** F gehalten? Zielfernrohr (Sniper) bzw. Vorwaermen (Minigun). */
  public get aiming(): boolean {
    return this.keys.has('KeyF');
  }

  /** Empfindlichkeit skalieren (1 = normal, 0.45 = Zielfernrohr). */
  public setSensitivityScale(scale: number): void {
    this.sensitivityScale = Math.max(0.1, Math.min(3, scale));
  }

  public get movement(): MovementInput {
    let x = 0;
    let z = 0;

    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) z -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) z += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) x -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) x += 1;

    return { x, z };
  }

  public get jumpRequested(): boolean {
    return this.keys.has('Space');
  }

  public requestLock = (): void => {
    this.canvas.requestPointerLock();
  };

  /** Grenzen fuer den Blickwinkel setzen (First/Third Person unterscheiden sich). */
  public setPitchLimits(min: number, max: number): void {
    this.pitchMin = min;
    this.pitchMax = max;
    this.pitch = Math.min(max, Math.max(min, this.pitch));
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    document.removeEventListener('pointerlockchange', this.handlePointerLockChange);
    document.removeEventListener('mousemove', this.handleMouseMove);
    document.removeEventListener('mousedown', this.handleMouseDown);
    window.removeEventListener('mouseup', this.handleMouseUp);
    window.removeEventListener('pointerup', this.handlePointerUp);
    this.canvas.removeEventListener('click', this.requestLock);
    this.canvas.removeEventListener('wheel', this.handleWheel);
    this.canvas.removeEventListener('auxclick', this.preventContextMenu);
    window.removeEventListener('contextmenu', this.preventContextMenu);
  }

  private handleKeyDown = (event: KeyboardEvent): void => {
    if (event.code === 'Space') event.preventDefault();
    this.keys.add(event.code);

    if (event.repeat) return;

    // Slots 1-5: immer Waffe - Bauen hat keine Tasten mehr
    const digit = /^Digit([1-9])$/.exec(event.code);
    if (digit) {
      this.handlers.onSlot(Number(digit[1]) - 1);
      return;
    }

    if (event.code === 'KeyR') {
      this.handlers.onSecondaryAction();
      return;
    }

    if (event.code === 'KeyC') {
      this.handlers.onToggleProne();
      return;
    }

    if (event.code === 'KeyN') {
      this.handlers.onCycleDifficulty();
      return;
    }

    if (event.code === 'KeyT') {
      this.handlers.onToggleEndless();
      return;
    }

    // V bleibt frei fuer die Perspektive - B ist ersatzlos weg, Q der Skill.
    if (event.code === 'KeyV') {
      this.handlers.onToggleView();
      return;
    }

    if (event.code === 'KeyE') {
      this.handlers.onInteract();
      return;
    }

    if (event.code === 'KeyG') {
      this.handlers.onDropWeapon();
      return;
    }

    if (event.code === 'KeyF') {
      this.handlers.onAbility();
      return;
    }

    if (event.code === 'KeyQ') {
      this.handlers.onSkill();
      return;
    }

    // H zeigt die vollstaendige Belegung - im Spiel ist die Zeile unten kurz
    if (event.code === 'KeyH') {
      this.handlers.onToggleHelp();
      return;
    }

    // Bot-Zahl live: - nimmt einen weg, + legt einen nach.
    if (event.key === '-' || event.code === 'NumpadSubtract') {
      this.handlers.onBotCount(-1);
      return;
    }

    if (event.key === '+' || event.code === 'NumpadAdd') {
      this.handlers.onBotCount(1);
    }
  };

  private handleWheel = (event: WheelEvent): void => {
    if (!this.locked) return;
    event.preventDefault();
    const direction = event.deltaY > 0 ? 1 : -1;

    // Rechtsklick gehalten: Bauteil wechseln. Sonst wie gewohnt die Waffe.
    if (this.rightDown) this.handlers.onBuildCycle(direction);
    else this.handlers.onCycle(direction);
  };

  private handleKeyUp = (event: KeyboardEvent): void => {
    this.keys.delete(event.code);
  };

  private handleBlur = (): void => {
    this.keys.clear();
    this.leftDown = false;
    this.cancelBuild();
    this.cancelTurbo();
  };

  private handlePointerLockChange = (): void => {
    this.locked = document.pointerLockElement === this.canvas;
    if (!this.locked) {
      this.leftDown = false;
      this.cancelBuild();
      this.cancelTurbo();
    }
  };

  private handleMouseMove = (event: MouseEvent): void => {
    if (!this.locked) return;

    this.yaw -= event.movementX * CAMERA.mouseSensitivity * this.sensitivityScale;
    const nextPitch =
      this.pitch + event.movementY * CAMERA.mouseSensitivity * 0.8 * this.sensitivityScale;
    this.pitch = Math.min(this.pitchMax, Math.max(this.pitchMin, nextPitch));
  };

  private handleMouseDown = (event: MouseEvent): void => {
    if (!this.locked) return;

    if (event.button === 0) {
      this.leftDown = true;
      this.handlers.onPrimaryAction();
      return;
    }

    // Rechtsklick gedrueckt: nur Vorschau, gebaut wird beim Loslassen
    if (event.button === 2) {
      event.preventDefault();
      this.rightDown = true;
      this.handlers.onBuildStart();
      return;
    }

    // Mittlere Taste gedrueckt: Turbo-Bau laeuft sofort
    if (event.button === 1) {
      event.preventDefault();
      this.middleDown = true;
      this.handlers.onTurboStart();
    }
  };

  private handleMouseUp = (event: MouseEvent): void => {
    if (event.button === 0) {
      this.leftDown = false;
      return;
    }

    if (event.button === 2 && this.rightDown) {
      this.rightDown = false;
      this.handlers.onBuildEnd();
      return;
    }

    if (event.button === 1 && this.middleDown) {
      // Auch beim Loslassen unterdruecken (Auto-Scroll des Browsers)
      event.preventDefault();
      this.middleDown = false;
      this.handlers.onTurboEnd();
    }
  };

  private handlePointerUp = (event: PointerEvent): void => {
    if (event.button === 2 && this.rightDown) {
      this.rightDown = false;
      this.handlers.onBuildEnd();
      return;
    }

    if (event.button === 1 && this.middleDown) {
      this.middleDown = false;
      this.handlers.onTurboEnd();
    }
  };

  private cancelBuild(): void {
    if (!this.rightDown) return;
    this.rightDown = false;
    this.handlers.onBuildCancel();
  }

  private cancelTurbo(): void {
    if (!this.middleDown) return;
    this.middleDown = false;
    this.handlers.onTurboCancel();
  }

  private preventContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
  };
}
