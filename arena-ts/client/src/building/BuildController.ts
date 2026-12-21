import * as THREE from 'three';

import {
  BUILD_ORDER,
  GRID_SIZE,
  buildBaseOffset,
  getPieceConfig,
  gridBase,
  gridCenter,
  normalizeRotation,
  type BuildPieceType,
} from '@arena/shared/building/BuildingConfig';
import {
  BUILD_AIM_DISTANCE,
  RAMP_DESCEND_DEG,
  dominantBuildDirection,
  snapBuildTarget,
  type BuildAim,
  type BuildNeighbourhood,
} from '@arena/shared/building/BuildSnapping';
import { pieceGroundHeight, type TerrainGenerator } from '@arena/shared/terrain/TerrainGenerator';

/** Schluessel der zuletzt gewaehlten Bauteil-Art im Browser-Speicher. */
export const BUILD_PIECE_STORAGE_KEY = 'arena.buildPiece';

/** Start-Teil: eine Wand ist die schnellste Deckung. */
export const DEFAULT_BUILD_PIECE: BuildPieceType = 'wall';

export interface BuildTarget {
  gridX: number;
  gridY: number;
  gridZ: number;
  /** Drehung, mit der gebaut wird (Wand quer, Rampe in Lauf-/Fallrichtung) */
  rotationY: number;
  /** Gelaendehoehe unter dem Feld (0 auf flachem Grund) */
  baseY: number;
  insideArena: boolean;
  /** true = Rampe rastet eine Etage tiefer ein (Blick steil nach unten) */
  rampDown: boolean;
  /** true = Teil haengt eine Etage tiefer an der Kante (Runterbauen) */
  descend: boolean;
  /** Blickdaten, mit denen dieses Feld gerechnet wurde (fuer die Baunachricht) */
  aim: BuildAim;
}

/** So lange bleibt eine frisch gebaute Zelle (und die Etage darueber) gesperrt. */
export const BUILD_PLACE_LOCK_MS = 180;

/** Abstand zwischen zwei Turbo-Teilen (ms) - erster Auftrag sofort. */
export const TURBO_REPEAT_MS = 85;

/** Gespeicherte Auswahl lesen - Unbekanntes wird zur Wand. */
export function loadSavedBuildPiece(): BuildPieceType {
  try {
    const saved = window.localStorage.getItem(BUILD_PIECE_STORAGE_KEY);
    if (saved === 'wall' || saved === 'floor' || saved === 'ramp') return saved;
  } catch {
    // Privater Modus / kein Speicher: dann eben ohne Gedaechtnis
  }
  return DEFAULT_BUILD_PIECE;
}

function saveBuildPiece(type: BuildPieceType): void {
  try {
    window.localStorage.setItem(BUILD_PIECE_STORAGE_KEY, type);
  } catch {
    // Speichern ist Komfort, kein Muss
  }
}

/**
 * BuildController - Zustand des Maus-Baus.
 *
 * Es gibt keinen Baumodus mehr: **Rechtsklick baut immer** das zuletzt
 * gewaehlte Teil, **Linksklick schiesst immer**. Hier liegt nur, *welches* Teil
 * das ist (Start: Wand, dauerhaft im Browser gespeichert) und wie daraus aus
 * Spielerposition und Blickrichtung das Rasterfeld vor der Figur wird.
 *
 * Ob das Feld frei ist, entscheidet der Aufrufer (GameApp kennt den
 * Serverzustand). Das Einrasten selbst liegt in
 * `shared/building/BuildSnapping.ts` - dieselbe Funktion benutzt der Server,
 * damit Vorschau und Bauteil nicht auseinanderlaufen.
 */
export class BuildController {
  /** Zuletzt gewaehltes Teil - bleibt ueber Sitzungen hinweg erhalten. */
  public pieceType: BuildPieceType = loadSavedBuildPiece();
  /** Landschaft der aktuellen Karte - fuer die Standhoehe der Vorschau */
  public terrain: TerrainGenerator | null = null;
  /**
   * Steht die Figur auf festem Grund? (wird von GameApp gesetzt)
   *
   * Nur dann baut ein steiler Blick nach unten eine Etage tiefer - im Fall
   * faengt eine Platte den Sturz auf der eigenen Etage ab.
   */
  public grounded = true;
  /**
   * Runterbauen an/aus, mit **Hysterese**.
   *
   * Ohne sie springt die Vorschau bei jedem Grad um die 30-Grad-Schwelle
   * zwischen zwei Etagen ("zittern"). An geht es ab 36 Grad Blick nach unten,
   * aus erst wieder unter 24 Grad - und nur auf festem Grund.
   */
  private descendLatch = false;
  /** Blick nach unten (rad), ab dem runtergebaut wird */
  private static readonly DESCEND_ON_RAD = (36 * Math.PI) / 180;
  /** Blick nach unten (rad), unter dem das Runterbauen wieder aufhoert */
  private static readonly DESCEND_OFF_RAD = (24 * Math.PI) / 180;
  /**
   * So lange muss ein Wechsel anhalten, bevor er greift (ms).
   *
   * Ohne diese Haltezeit flackert die Vorschau, wenn der Bodenkontakt an einer
   * Kante fuer einen Frame wegfaellt: der Wunsch kippt dann jeden Frame
   * zwischen zwei Etagen ("zittern").
   */
  private static readonly DESCEND_HOLD_MS = 140;
  /** Wunsch, der gerade auf seine Haltezeit wartet */
  private pendingDescend: boolean | null = null;
  private pendingSince = 0;
  /** Blick nach unten in rad (positiv nach unten, wie im InputController) */
  private pitchDown = 0;
  /** Zuletzt gesehene Blickrichtung (fuer die Haupt-Baurichtung im Zug) */
  private yaw = 0;
  /** Laeuft gerade ein Zug (rechte Maustaste gedrueckt)? */
  private strokeActive = false;
  /**
   * Wurde waehrend der gehaltenen rechten Maustaste am Mausrad gedreht?
   *
   * Nur eine Information fuer HUD/Tests: gebaut wird beim Loslassen trotzdem -
   * und zwar das zuletzt gewaehlte Teil.
   */
  private scrolledWhileRightHeld = false;
  /** Naechster Turbo-Takt (performance.now); 0 = noch keiner gelaufen */
  private turboNextAt = 0;
  /** Im Zug eingefrorener Runterbau-Wunsch */
  private strokeDescend = false;
  /** Im Zug eingefrorene Haupt-Baurichtung (eine Achse) */
  private strokeDirection: { x: number; z: number } | null = null;
  /** Zelle der letzten Vorschau (Raster-Hysterese) */
  private lastCell: { gridX: number; gridZ: number } | null = null;
  /** Sperre je Zelle nach dem Platzieren: Zellschluessel -> Zeitpunkt (ms) */
  private readonly placeLocks = new Map<string, number>();

  /**
   * Standkontakt und Blickneigung melden (einmal pro Frame).
   *
   * `pitch` kommt aus dem `InputController` und zaehlt **positiv nach unten**.
   */
  public updateBuildState(
    grounded: boolean,
    pitch: number,
    yaw = this.yaw,
    now = performance.now()
  ): void {
    this.grounded = grounded;
    this.yaw = yaw;
    this.pitchDown = pitch;

    // Wunsch von diesem Frame: an nur auf festem Grund und steil genug,
    // aus bei flachem Blick oder ohne Grund - dazwischen bleibt es, wie es ist.
    let want = this.descendLatch;
    if (!grounded) want = false;
    else if (pitch >= BuildController.DESCEND_ON_RAD) want = true;
    else if (pitch <= BuildController.DESCEND_OFF_RAD) want = false;

    if (want === this.descendLatch) {
      this.pendingDescend = null;
      return;
    }

    if (this.pendingDescend !== want) {
      this.pendingDescend = want;
      this.pendingSince = now;
      return;
    }

    if (now - this.pendingSince >= BuildController.DESCEND_HOLD_MS) {
      this.descendLatch = want;
      this.pendingDescend = null;
    }
  }

  /**
   * Rechte Maustaste gedrueckt: **Bau-Strich-Sperre** setzen.
   *
   * Ab hier bleiben Runterbau-Wunsch und Haupt-Baurichtung fest, bis die Taste
   * wieder losgelassen wird. Sonst kippt eine Rampe mitten im Zug zwischen
   * "nach oben" und "nach unten" und man baut zwei Teile ineinander.
   */
  public beginStroke(now = performance.now()): void {
    this.strokeActive = true;
    // Jeder neue Zug startet ohne Mausrad-Drehung: erst dann darf gebaut werden
    this.scrolledWhileRightHeld = false;
    this.turboNextAt = now;
    this.freezeStroke();
  }

  /** Sperren (Richtung, Runterbauen) fuer den laufenden Zug neu setzen. */
  private freezeStroke(): void {
    // Immer aus dem **aktuellen** Blick neu entscheiden - nicht aus dem
    // gehysteresten Wunsch. Sonst friert ein alter Zustand ein und die Rampe
    // baut beim Runterschauen nach oben.
    this.strokeDescend =
      this.pieceType === 'ramp'
        ? this.pitchDown >= (RAMP_DESCEND_DEG * Math.PI) / 180
        : this.descendLatch;
    this.strokeDirection = dominantBuildDirection(this.yaw);
    this.lastCell = null;
  }

  /** Wurde in diesem Zug am Mausrad gedreht? Dann wird nichts gebaut. */
  public get didScrollWhileRightHeld(): boolean {
    return this.scrolledWhileRightHeld;
  }

  /** Rechte Maustaste losgelassen (oder Zug abgebrochen). */
  public endStroke(): void {
    this.strokeActive = false;
    this.scrolledWhileRightHeld = false;
    this.turboNextAt = 0;
    this.strokeDirection = null;
    this.lastCell = null;
  }

  /** Mausrad im Zug: neues Teil, neuer Zug - Sperre neu setzen. */
  public restartStroke(): void {
    if (!this.strokeActive) return;
    this.freezeStroke();
  }

  /**
   * Mausrad bei gehaltener rechter Maustaste: **nur Auswahl**.
   *
   * Ab hier wird nichts mehr gebaut, bis die Taste losgelassen und neu
   * gedrueckt wird. Das Teil wechselt sofort (Wand -> Boden -> Rampe).
   */
  public cyclePiece(direction: 1 | -1): BuildPieceType {
    if (this.strokeActive) this.scrolledWhileRightHeld = true;
    this.cycle(direction);
    this.restartStroke();
    return this.pieceType;
  }

  /**
   * Beim Loslassen der rechten Maustaste bauen?
   *
   * Immer - und zwar das **aktuell gewaehlte** Teil. Wer waehrend des Haltens
   * am Mausrad dreht, sieht das neue Teil live in der Vorschau und baut es beim
   * Loslassen. (`didScrollWhileRightHeld` bleibt nur als Info erhalten.)
   */
  public shouldBuildOnRelease(): boolean {
    return this.strokeActive;
  }

  /** Mittlere Maustaste gedrueckt: Turbo-Bau, erster Auftrag sofort. */
  public beginTurbo(now = performance.now()): void {
    this.beginStroke(now);
    this.turboNextAt = now;
  }

  /**
   * Ist jetzt ein Turbo-Auftrag faellig?
   *
   * Erster Aufruf nach `beginTurbo`: **sofort** `true`, danach alle
   * `intervalMs` (Standard 85 ms). Der Aufrufer fragt das pro Frame und baut
   * bei `true` - ein `true` ist genau ein Bau-Befehl.
   */
  public turboWantsBuild(now = performance.now(), intervalMs = TURBO_REPEAT_MS): boolean {
    if (!this.strokeActive) return false;
    if (now < this.turboNextAt) return false;

    this.turboNextAt = now + intervalMs;
    return true;
  }

  /** Mittlere Maustaste losgelassen (oder abgebrochen). */
  public endTurbo(): void {
    this.endStroke();
  }

  /**
   * Frisch gebaute Zelle sperren (und die Etage darueber).
   *
   * Turbo-Building zieht so eine saubere Treppe, statt auf der Stelle zwei
   * Rampen ineinander zu setzen.
   */
  public rememberBuild(gridX: number, gridY: number, gridZ: number, now = performance.now()): void {
    const until = now + BUILD_PLACE_LOCK_MS;
    this.placeLocks.set(`${gridX},${gridY},${gridZ}`, until);
    this.placeLocks.set(`${gridX},${gridY + 1},${gridZ}`, until);

    // Alte Eintraege wegräumen - die Map soll nicht wachsen
    for (const [key, expiry] of this.placeLocks) {
      if (expiry <= now) this.placeLocks.delete(key);
    }
  }

  /** Ist diese Zelle gerade gesperrt (eben erst gebaut)? */
  public isBuildLocked(gridX: number, gridY: number, gridZ: number, now = performance.now()): boolean {
    return (this.placeLocks.get(`${gridX},${gridY},${gridZ}`) ?? 0) > now;
  }

  /** Teil direkt waehlen (Rechtsklick + Mausrad, Tastatur, Startwert). */
  public choose(type: BuildPieceType): void {
    if (type === this.pieceType) return;
    this.pieceType = type;
    saveBuildPiece(type);
  }

  /** Rechtsklick + Mausrad: Wand -> Boden -> Rampe -> Wand. */
  public cycle(direction: 1 | -1): BuildPieceType {
    const index = BUILD_ORDER.indexOf(this.pieceType);
    const next = BUILD_ORDER[(index + direction + BUILD_ORDER.length) % BUILD_ORDER.length];
    if (next) this.choose(next);
    return this.pieceType;
  }

  /**
   * Zifferntaste im Bau-Zug: 0 = Wand, 1 = Boden, 2 = Rampe.
   *
   * Gibt das gewaehlte Teil zurueck oder `null`, wenn die Taste kein Bauteil
   * ist - dann bleibt sie eine Waffen-Taste.
   */
  public selectPieceByIndex(index: number): BuildPieceType | null {
    const type = BUILD_ORDER[index];
    if (!type) return null;

    this.choose(type);
    this.restartStroke();
    return type;
  }

  public get pieceName(): string {
    return getPieceConfig(this.pieceType).name;
  }

  /**
   * Blickdaten fuer das Snapping.
   *
   * `pitch` kommt aus dem InputController und zaehlt dort positiv nach unten;
   * die gemeinsame Funktion rechnet positiv nach oben.
   */
  public computeAim(position: THREE.Vector3, yaw: number, pitch: number): BuildAim {
    // Rampen richten sich direkt am Blick aus (ab 25 Grad geht es hinunter),
    // Boden und Wand behalten die Hysterese gegen das Zittern.
    const rampDown = pitch >= (RAMP_DESCEND_DEG * Math.PI) / 180;
    const freeDescend = this.pieceType === 'ramp' ? rampDown : this.descendLatch;

    return {
      feetX: position.x,
      feetY: position.y,
      feetZ: position.z,
      yaw,
      pitchUp: -pitch,
      grounded: this.grounded,
      // Im Zug bleibt die Entscheidung vom Druecken stehen
      descend: this.strokeActive ? this.strokeDescend : freeDescend,
      strokeDirection: this.strokeActive ? this.strokeDirection ?? undefined : undefined,
      snapFrom: this.lastCell ?? undefined,
    };
  }

  /** Rasterfeld, in das gebaut werden wuerde (Vorschau und Bauteil). */
  public computeTarget(
    position: THREE.Vector3,
    yaw: number,
    pitch = 0,
    /** Bau-Reichweite in Metern (Bau-Rucksack: +2 m) */
    reach: number = BUILD_AIM_DISTANCE,
    /** Rampen in der Naehe (fuer das Einrasten am oberen Rampenende) */
    neighbourhood?: BuildNeighbourhood
  ): BuildTarget {
    const aim = this.computeAim(position, yaw, pitch);
    const snapped = snapBuildTarget(this.pieceType, aim, reach, neighbourhood);
    // Fuer die naechste Berechnung merken (Raster-Hysterese)
    this.lastCell = { gridX: snapped.gridX, gridZ: snapped.gridZ };
    // Das Einrasten bringt die Drehung mit: Wand quer, Rampe in Lauf- oder
    // Fallrichtung. Ohne Vorschlag bleibt es bei 0 (Boden).
    const rotationY = normalizeRotation(snapped.rotationY ?? 0);
    // Standhoehe **innerhalb** der Etage: die Etage selbst steckt schon in
    // `gridY`. Gebaut wird auf dem hoeheren von Gelaende und Spielerebene -
    // so sitzt das Teil auf Plateaus und auf eigenen Bauwerken satt auf.
    const groundY = this.terrain
      ? pieceGroundHeight(this.terrain, this.pieceType, snapped.gridX, snapped.gridZ, rotationY)
      : 0;
    // Runterbauen: das Teil haengt an der Kante des Spielers - seine Oberkante
    // (bei der Rampe die hohe Kante) endet genau auf dessen Ebene. Sonst
    // haengt es am Turm in der Luft und man kommt nicht runter. Am Gelaende
    // (Kante mit Boden darunter) gewinnt der Boden, weil `max` ihn nimmt.
    const standY = snapped.descend
      ? Math.max(groundY, position.y - GRID_SIZE)
      : position.y;
    // Die Rampen-Kette bringt ihre Standhoehe mit (buendig auf der vorigen
    // Rampe); sonst gilt Gelaende bzw. Spielerebene.
    const baseY = snapped.baseY ?? buildBaseOffset(snapped.gridY, groundY, standY);

    return {
      gridX: snapped.gridX,
      gridY: snapped.gridY,
      gridZ: snapped.gridZ,
      rotationY,
      baseY,
      insideArena: snapped.insideArena,
      rampDown: snapped.rampDown,
      descend: snapped.descend,
      aim,
    };
  }

  /** Weltkoordinate des Feldmittelpunkts (fuer Anzeige/Debug). */
  public static centerOf(gridX: number, gridY: number, gridZ: number, baseY = 0): THREE.Vector3 {
    return new THREE.Vector3(gridCenter(gridX), gridBase(gridY) + baseY, gridCenter(gridZ));
  }
}
