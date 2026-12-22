/**
 * CompassHUD - Kompass-Leiste oben im HUD.
 *
 * Zeigt drei Dinge gleichzeitig, ohne die Karte zu verdecken:
 *
 * 1. **Himmelsrichtungen** - N/O/S/W mit Gradstrichen, relativ zur Blickrichtung.
 * 2. **Mitspieler** - Punkte in ihrer Farbe; Bots rot, Menschen in Teamfarbe.
 * 3. **Festungen** - goldene Rauten mit Entfernung, am Rand festgeklemmt, wenn
 *    das Ziel ausserhalb des sichtbaren Winkels liegt.
 *
 * Norden ist -Z (wie auf der Minimap). Die Leiste ist 120 Grad breit; alles
 * ausserhalb rutscht an den Rand und zeigt mit einem Pfeil dorthin.
 */

export interface CompassMarker {
  /** Weltposition */
  readonly x: number;
  readonly z: number;
  /** Farbe als Hex-Zahl (0xrrggbb) */
  readonly color: number;
  readonly kind: 'player' | 'bot' | 'fortress' | 'pad' | 'landmark';
  readonly label?: string;
}

export interface CompassInput {
  readonly x: number;
  readonly z: number;
  /** Blickrichtung aus der Steuerung (Radiant) */
  readonly yaw: number;
  readonly markers: readonly CompassMarker[];
}

/** Ein Textlabel, das erst nach allen Symbolen kollisionsfrei gesetzt wird. */
export interface CompassLabel {
  readonly x: number;
  readonly y: number;
  readonly text: string;
  readonly distance: number;
  readonly color: string;
}

/** Ergebnis der Label-Platzierung: geklemmte Position und belegtes Rechteck. */
export interface CompassLabelPlacement {
  readonly label: CompassLabel;
  readonly x: number;
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

/**
 * Setzt Kompass-Labels kollisionsfrei.
 *
 * Alle Symbole bleiben sichtbar; nur der Text weicht. Sortiert nach
 * Entfernung gewinnt der **naechste** Marker, wenn sich zwei Textrechtecke
 * ueberlappen. Der Text wird an den Canvas-Rand geklemmt, damit am Rand
 * nichts abgeschnitten wird. `measure` kommt vom Canvas (oder aus einem Test).
 */
export function layoutCompassLabels(
  labels: readonly CompassLabel[],
  canvasWidth: number,
  measure: (text: string) => number
): CompassLabelPlacement[] {
  const occupied: CompassLabelPlacement[] = [];
  const sorted = [...labels].sort((a, b) => a.distance - b.distance);

  for (const label of sorted) {
    const textWidth = measure(label.text);
    const x = Math.max(textWidth / 2 + 4, Math.min(canvasWidth - textWidth / 2 - 4, label.x));
    const placement: CompassLabelPlacement = {
      label,
      x,
      left: x - textWidth / 2 - 3,
      right: x + textWidth / 2 + 3,
      top: label.y - 7,
      bottom: label.y + 7,
    };

    const collides = occupied.some(
      (other) =>
        placement.left < other.right &&
        placement.right > other.left &&
        placement.top < other.bottom &&
        placement.bottom > other.top
    );
    if (collides) continue;

    occupied.push(placement);
  }

  return occupied;
}

/** Sichtbarer Winkel der Leiste in Grad. */
const SPAN_DEG = 120;
/** Wie viele Grad eine Bildschirmbreite abdeckt (fuer die Randklemmung). */
const HALF_SPAN = SPAN_DEG / 2;

const DIRECTION_LABELS: readonly { deg: number; text: string; major: boolean }[] = [
  { deg: 0, text: 'N', major: true },
  { deg: 45, text: 'NO', major: false },
  { deg: 90, text: 'O', major: true },
  { deg: 135, text: 'SO', major: false },
  { deg: 180, text: 'S', major: true },
  { deg: 225, text: 'SW', major: false },
  { deg: 270, text: 'W', major: true },
  { deg: 315, text: 'NW', major: false },
];

/** Richtung in Grad von Norden (-Z) im Uhrzeigersinn nach Osten (+X). */
function bearingOf(dx: number, dz: number): number {
  return (Math.atan2(dx, -dz) * 180) / Math.PI;
}

/** Peilung der Blickrichtung: vorne ist -Z bei yaw = 0. */
function viewBearing(yaw: number): number {
  return bearingOf(-Math.sin(yaw), -Math.cos(yaw));
}

function wrapDegrees(value: number): number {
  let angle = value % 360;
  if (angle > 180) angle -= 360;
  if (angle < -180) angle += 360;
  return angle;
}

function hex(color: number): string {
  return `#${(color >>> 0).toString(16).padStart(6, '0')}`;
}

export class CompassHUD {
  private readonly canvas: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D;
  private width = 0;
  private height = 0;
  private lastDraw = 0;

  constructor() {
    // Die Leiste gehoert in die Top-Center-Zone; #hud ist nur der Fallback
    const host = document.getElementById('hudTopCenter') ?? document.getElementById('hud');
    if (!host) throw new Error('CompassHUD: #hudTopCenter fehlt');

    const frame = document.createElement('section');
    frame.id = 'compass';

    this.canvas = document.createElement('canvas');
    this.canvas.id = 'compassCanvas';
    this.canvas.setAttribute('aria-label', 'Kompass');
    frame.append(this.canvas);
    // Vor dem Team-Punktestand einfuegen: Kompass oben, Punkte darunter
    host.insertBefore(frame, host.firstChild);

    const context = this.canvas.getContext('2d');
    if (!context) throw new Error('CompassHUD: Canvas-2D-Kontext fehlt');
    this.context = context;
    this.resize();
  }

  public resize(): void {
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    // Breite folgt der Top-Center-Zone, damit Kompass und Nachbarn sich
    // auch bei 1280 px nicht beruehren.
    const host = this.canvas.parentElement?.parentElement;
    const available = host?.clientWidth ?? 0;
    const fallback = Math.min(560, Math.max(300, window.innerWidth * 0.46));
    const cssWidth = Math.max(260, Math.min(560, available > 0 ? available - 2 : fallback));
    const cssHeight = 72; // 72 statt 62: Labels sassen sonst ausserhalb des Canvas

    this.canvas.style.width = `${cssWidth}px`;
    this.canvas.style.height = `${cssHeight}px`;
    this.canvas.width = Math.round(cssWidth * ratio);
    this.canvas.height = Math.round(cssHeight * ratio);

    this.context.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.width = cssWidth;
    this.height = cssHeight;
  }

  public update(input: CompassInput, now = performance.now()): void {
    // 30 Hz reichen fuer eine Leiste, die sich mit der Maus dreht
    if (now - this.lastDraw < 33) return;
    this.lastDraw = now;

    const ctx = this.context;
    const width = this.width;
    const height = this.height;
    const center = width / 2;
    const view = viewBearing(input.yaw);

    ctx.clearRect(0, 0, width, height);

    // Hintergrund: dunkles Band mit weichem Rand
    const gradient = ctx.createLinearGradient(0, 0, width, 0);
    gradient.addColorStop(0, 'rgba(8, 14, 24, 0)');
    gradient.addColorStop(0.12, 'rgba(8, 14, 24, 0.72)');
    gradient.addColorStop(0.88, 'rgba(8, 14, 24, 0.72)');
    gradient.addColorStop(1, 'rgba(8, 14, 24, 0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);

    const perDegree = width / SPAN_DEG;

    // --- Gradstriche und Himmelsrichtungen ------------------------------
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (let deg = -180; deg < 180; deg += 15) {
      const offset = wrapDegrees(deg - view);
      if (Math.abs(offset) > HALF_SPAN) continue;

      const x = center + offset * perDegree;
      const normalized = ((deg % 360) + 360) % 360;
      const label = DIRECTION_LABELS.find((entry) => entry.deg === normalized);
      const major = deg % 45 === 0;

      ctx.strokeStyle = major ? 'rgba(255, 255, 255, 0.65)' : 'rgba(255, 255, 255, 0.25)';
      ctx.lineWidth = major ? 2 : 1;
      ctx.beginPath();
      ctx.moveTo(x, height - 18);
      ctx.lineTo(x, major ? height - 30 : height - 25);
      ctx.stroke();

      if (label) {
        ctx.fillStyle = label.major ? 'rgba(255, 255, 255, 0.95)' : 'rgba(255, 255, 255, 0.6)';
        ctx.font = label.major ? '600 15px system-ui, sans-serif' : '500 11px system-ui, sans-serif';
        ctx.fillText(label.text, x, height - 40);
      }
    }

    // --- Fadenkreuz der Blickrichtung ------------------------------------
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.9)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(center, height - 26);
    ctx.lineTo(center, height - 8);
    ctx.stroke();

    // --- Markierungen -----------------------------------------------------
    // Festungen und Pads zuerst (flach), Mitspieler darueber.
    const sorted = [...input.markers].sort((a, b) => {
      const rank = (kind: CompassMarker['kind']): number =>
        kind === 'landmark' ? 0 : kind === 'fortress' ? 1 : kind === 'pad' ? 2 : 3;
      return rank(a.kind) - rank(b.kind);
    });
    const labels: CompassLabel[] = [];

    for (const marker of sorted) {
      const dx = marker.x - input.x;
      const dz = marker.z - input.z;
      const distance = Math.hypot(dx, dz);
      if (distance < 0.5) continue;

      const bearing = bearingOf(dx, dz);
      const offset = wrapDegrees(bearing - view);
      const clamped = Math.max(-HALF_SPAN, Math.min(HALF_SPAN, offset));
      const x = center + clamped * perDegree;
      const offscreen = Math.abs(offset) > HALF_SPAN;

      if (marker.kind === 'landmark') {
        this.drawLandmark(x, height - 46, marker.color, offscreen, offset < 0);
        labels.push({
          x,
          y: height - 46 - 13,
          text: `${marker.label ?? 'Felsbogen'} ${Math.round(distance)} m`,
          distance,
          color: 'rgba(255, 236, 190, 0.95)',
        });
        continue;
      }

      if (marker.kind === 'fortress') {
        this.drawFortress(x, height - 46, marker.color, offscreen, offset < 0);
        labels.push({
          x,
          y: height - 46 - 13,
          text: `${Math.round(distance)} m`,
          distance,
          color: 'rgba(255, 240, 200, 0.9)',
        });
        continue;
      }

      if (marker.kind === 'pad') {
        this.drawDot(x, height - 20, 3.4, marker.color, 0.75);
        continue;
      }

      // Mitspieler/Bots: Punkt mit kurzer Linie nach unten
      this.drawDot(x, height - 20, marker.kind === 'bot' ? 4 : 4.4, marker.color, 1);
      ctx.strokeStyle = `${hex(marker.color)}88`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, height - 24);
      ctx.lineTo(x, height - 30);
      ctx.stroke();
    }

    // Text zuletzt: bei eng stehenden Markern gewinnt der naechste, damit
    // "Felsbogen 124 m" und "118 m" nicht uebereinander liegen.
    this.drawLabels(labels);

    // Rahmen
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, width - 1, height - 1);
  }

  private drawDot(x: number, y: number, radius: number, color: number, alpha: number): void {
    const ctx = this.context;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = hex(color);
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  private drawFortress(
    x: number,
    y: number,
    color: number,
    offscreen: boolean,
    left: boolean
  ): void {
    const ctx = this.context;
    const size = 6;

    ctx.fillStyle = hex(color);
    ctx.beginPath();
    ctx.moveTo(x, y - size);
    ctx.lineTo(x + size, y);
    ctx.lineTo(x, y + size);
    ctx.lineTo(x - size, y);
    ctx.closePath();
    ctx.fill();

    if (!offscreen) return;

    // Pfeil zum Rand, damit man weiss, in welche Richtung es weitergeht
    ctx.fillStyle = hex(color);
    ctx.beginPath();
    if (left) {
      ctx.moveTo(x - size - 3, y);
      ctx.lineTo(x - size - 9, y - 4);
      ctx.lineTo(x - size - 9, y + 4);
    } else {
      ctx.moveTo(x + size + 3, y);
      ctx.lineTo(x + size + 9, y - 4);
      ctx.lineTo(x + size + 9, y + 4);
    }
    ctx.closePath();
    ctx.fill();
  }

  /**
   * Felsbogen-Wahrzeichen: offener Ring mit Label und Entfernung.
   * Der Ring ist bewusst kein Punkt - man erkennt das Monument sofort.
   */
  private drawLandmark(
    x: number,
    y: number,
    color: number,
    offscreen: boolean,
    left: boolean
  ): void {
    const ctx = this.context;
    const radius = 6.5;

    ctx.strokeStyle = hex(color);
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.stroke();

    // kleines Goldstueck in der Mitte: die Truhe auf der Krone
    ctx.fillStyle = '#ffd27a';
    ctx.beginPath();
    ctx.arc(x, y, 1.8, 0, Math.PI * 2);
    ctx.fill();

    if (!offscreen) return;

    ctx.fillStyle = hex(color);
    ctx.beginPath();
    if (left) {
      ctx.moveTo(x - radius - 3, y);
      ctx.lineTo(x - radius - 10, y - 4);
      ctx.lineTo(x - radius - 10, y + 4);
    } else {
      ctx.moveTo(x + radius + 3, y);
      ctx.lineTo(x + radius + 10, y - 4);
      ctx.lineTo(x + radius + 10, y + 4);
    }
    ctx.closePath();
    ctx.fill();
  }

  /**
   * Labels kollisionsfrei setzen.
   *
   * Alle Symbole bleiben sichtbar. Bei zwei eng beieinanderliegenden Texten
   * gewinnt der **naechste** Marker; der weiter entfernte laesst seinen Text
   * weg, statt ihn ueber den anderen zu malen. Der Text wird zusaetzlich an
   * den Canvas-Rand geklemmt, damit am Rand nichts abgeschnitten wird.
   */
  private drawLabels(labels: readonly CompassLabel[]): void {
    if (labels.length === 0) return;

    const ctx = this.context;
    ctx.font = '700 10px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const placements = layoutCompassLabels(
      labels,
      this.width,
      (text) => ctx.measureText(text).width
    );

    for (const placement of placements) {
      ctx.fillStyle = 'rgba(8, 14, 24, 0.55)';
      ctx.fillRect(
        placement.left,
        placement.top,
        placement.right - placement.left,
        placement.bottom - placement.top
      );
      ctx.fillStyle = placement.label.color;
      ctx.fillText(placement.label.text, placement.x, placement.label.y);
    }
  }
}
