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
  /** Mausrad ohne Rechtsklick: Waffe durchschalten */
  onCycle: (direction: 1 | -1) => void;
  /** C: Hinlegen/Aufstehen */
  onToggleProne: () => void;
  /** N: Schwierigkeit der KI durchschalten */
  onCycleDifficulty: () => void;
  /** Rechtsklick gedrueckt: sofort bauen, Vorschau an */
  onBuildStart: () => void;
  /** Rechtsklick losgelassen: Turbo-Bau endet */
  onBuildEnd: () => void;
  /** Rechtsklick abgebrochen (Fokus oder Pointer Lock weg) */
  onBuildCancel: () => void;
  /** Mausrad waehrend Rechtsklick: Wand -> Boden -> Rampe */
  onBuildCycle: (direction: 1 | -1) => void;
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
}

/**
 * InputController - Tastatur, Maus und Pointer Lock.
 *
 * Haelt nur den Eingabezustand. Was daraus folgt (Bewegung, Schuesse), entscheidet
 * GameApp.
 *
 * Die Maus ist strikt getrennt: **links schiessen, rechts bauen**. Die linke
 * Taste loest nie einen Bauauftrag aus, die rechte nie einen Schuss - damit man
 * mitten im Feuergefecht mit einem Klick Deckung ziehen kann, ohne die Waffe
 * wegzulegen. Bau-Tasten (B, Q) gibt es nicht mehr; **V** bleibt fuer die
 * Perspektive frei.
 */
export class InputController {
  public yaw = 0;
  public pitch = 0;

  /** Blickbereich, wird je nach Perspektive gesetzt */
  public pitchMin: number = CAMERA.pitchMin;
  public pitchMax: number = CAMERA.pitchMax;

  private readonly keys = new Set<string>();
  private locked = false;
  /** Rechtsklick gehalten -> Bauen laeuft (Vorschau + Turbo) */
  private rightDown = false;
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
    // Fallback: manche Browser schlucken das mouseup der rechten Taste im
    // Pointer Lock - dann beendet der pointerup den Bau.
    window.addEventListener('pointerup', this.handlePointerUp);
    this.canvas.addEventListener('click', this.requestLock);
    this.canvas.addEventListener('wheel', this.handleWheel, { passive: false });
    window.addEventListener('contextmenu', this.preventContextMenu);
  }

  public get pointerLocked(): boolean {
    return this.locked;
  }

  /** Abzug gehalten? Fuer Waffen mit Dauerfeuer und Minigun-Anlauf. */
  public get triggerHeld(): boolean {
    return this.leftDown;
  }

  /** Rechte Maustaste gehalten? Dann laeuft der Turbo-Bau. */
  public get buildHeld(): boolean {
    return this.rightDown;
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

    // R laedt immer nach - gedreht wird beim Bauen nicht mehr, das Einrasten
    // richtet Wand und Rampe selbst aus.
    if (event.code === 'KeyR') {
      this.handlers.onSecondaryAction();
      return;
    }

    // C legt sich hin. (Frueher waehlte C im Baumodus die Rampe; den Baumodus
    // gibt es nicht mehr, also ist C wieder eindeutig.)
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

    // V bleibt frei fuer die Perspektive - B und Q sind ersatzlos weg.
    if (event.code === 'KeyV') {
      this.handlers.onToggleView();
      return;
    }

    if (event.code === 'KeyE') {
      this.handlers.onInteract();
      return;
    }

    // G legt die Waffe in der Hand ab - der schnellste Weg, Platz fuer eine
    // gefundene Waffe zu machen, ohne ins HUD zu schauen.
    if (event.code === 'KeyG') {
      this.handlers.onDropWeapon();
      return;
    }

    // F loest die Rucksack-Faehigkeit aus. Gehalten bleibt F weiterhin
    // Zielfernrohr (Sniper) bzw. Vorwaermen (Minigun).
    if (event.code === 'KeyF') {
      this.handlers.onAbility();
      return;
    }

    // Bot-Zahl live: - nimmt einen weg, + legt einen nach.
    // `event.key` statt `event.code`: auf deutschem QWERTZ liegt + auf
    // BracketRight und - auf Slash - die US-Codes Equal/Minus wuerden dort
    // ins Leere greifen.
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
  };

  private handlePointerLockChange = (): void => {
    this.locked = document.pointerLockElement === this.canvas;
    if (!this.locked) {
      this.leftDown = false;
      this.cancelBuild();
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

    // Rechtsklick gedrueckt: sofort bauen, danach Turbo-Takt
    if (event.button === 2) {
      event.preventDefault();
      this.rightDown = true;
      this.handlers.onBuildStart();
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
    }
  };

  private handlePointerUp = (event: PointerEvent): void => {
    if (event.button !== 2 || !this.rightDown) return;
    this.rightDown = false;
    this.handlers.onBuildEnd();
  };

  private cancelBuild(): void {
    if (!this.rightDown) return;
    this.rightDown = false;
    this.handlers.onBuildCancel();
  }

  private preventContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
  };
}
