import { boxFootprint, type ArenaMap } from '@arena/shared/map/MapTemplates';
import { normalizeTeamId, teamCss, type TeamId } from '@arena/shared/teams/TeamConfig';

/** Ein Blip auf der Minimap (Spieler, Bot, eigene Position). */
export interface MinimapPlayer {
  x: number;
  z: number;
  color: number;
  isBot: boolean;
  alive: boolean;
  isSelf: boolean;
  /** Team im Teammodus ('none' = FFA) */
  team?: TeamId;
}

/** Ein Schuss-Ping: kurzer Ring dort, wo geschossen wurde. */
export interface MinimapPing {
  x: number;
  z: number;
  /** Zeitstempel (ms) */
  at: number;
  /** true = Explosion, zeichnet einen dickeren Ring */
  strong: boolean;
}

export interface MinimapInput {
  x: number;
  z: number;
  yaw: number;
  players: readonly MinimapPlayer[];
  chests: readonly { x: number; z: number; opened: boolean }[];
  round: number;
  roundEndsAt: number;
}

/** Lebzeit eines Pings in ms. */
const PING_LIFETIME = 1400;
/** Blips weiter weg als das werden nicht gezeichnet (offene Welt: 480 m). */
const BLIP_RANGE = 200;
/** Wie oft die Karte neu gezeichnet wird (ms). */
const DRAW_INTERVAL = 50;

/**
 * Minimap - kompakte runde Uebersichtskarte im HUD.
 *
 * Zeigt die Umrisse der Bauwerke (aus der `ArenaMap`, einmal in ein
 * Offscreen-Canvas gezeichnet), die eigene Blickrichtung als Kegel, Mitspieler
 * und Bots in der Naehe sowie aktive Schuss-Pings.
 *
 * Norden ist oben: die Karte ist nordfest, nur der eigene Kegel dreht sich -
 * so kann man sich auf der 120-m-Karte wirklich orientieren.
 */
export class Minimap {
  private readonly canvas: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D;
  private readonly meta: HTMLElement | null;

  private map: ArenaMap | null = null;
  private base: HTMLCanvasElement | null = null;
  private readonly pings: MinimapPing[] = [];
  private lastDraw = 0;
  private lastMeta = '';

  constructor() {
    this.canvas = Minimap.require<HTMLCanvasElement>('minimapCanvas');
    const context = this.canvas.getContext('2d');
    if (!context) throw new Error('Minimap: Canvas-2D-Kontext fehlt');
    this.context = context;
    this.meta = document.getElementById('minimapMeta');
  }

  /** Neue Karte: statische Umrisse neu backen. */
  public setMap(map: ArenaMap): void {
    this.map = map;
    this.base = Minimap.renderBase(map);
    this.pings.length = 0;
  }

  public addPing(x: number, z: number, strong = false, now = performance.now()): void {
    if (this.pings.length > 24) this.pings.shift();
    this.pings.push({ x, z, at: now, strong });
  }

  public update(input: MinimapInput, now = performance.now()): void {
    if (!this.map || !this.base) return;
    if (now - this.lastDraw < DRAW_INTERVAL) return;
    this.lastDraw = now;

    this.drawMeta(input);
    this.draw(input, now);
  }

  // --- Zeichnen -----------------------------------------------------------

  private drawMeta(input: MinimapInput): void {
    if (!this.meta) return;

    // Ohne Zeitlimit gibt es keinen Countdown - dann steht "Endlos" da.
    if (input.roundEndsAt <= 0) {
      const endless = `Runde ${input.round} · Endlos`;
      if (endless === this.lastMeta) return;
      this.lastMeta = endless;
      this.meta.textContent = endless;
      return;
    }

    const remaining = input.roundEndsAt > 0 ? Math.max(0, input.roundEndsAt - Date.now()) : 0;
    const minutes = Math.floor(remaining / 60000);
    const seconds = Math.floor((remaining % 60000) / 1000);
    const text = `Runde ${input.round} · ${minutes}:${String(seconds).padStart(2, '0')}`;

    if (text === this.lastMeta) return;
    this.lastMeta = text;
    this.meta.textContent = text;
  }

  private draw(input: MinimapInput, now: number): void {
    const map = this.map;
    const base = this.base;
    if (!map || !base) return;

    const ctx = this.context;
    const size = this.canvas.width;
    const center = size / 2;
    const radius = center - 2;
    const scale = size / (map.halfSize * 2);

    const toScreen = (x: number, z: number): [number, number] => [
      (x + map.halfSize) * scale,
      (map.halfSize - z) * scale,
    ];

    ctx.clearRect(0, 0, size, size);

    // Kreisscheibe
    ctx.save();
    ctx.beginPath();
    ctx.arc(center, center, radius, 0, Math.PI * 2);
    ctx.clip();

    ctx.drawImage(base, 0, 0, size, size);

    // Schuss-Pings: wachsende Ringe, die verblassen
    for (let index = this.pings.length - 1; index >= 0; index -= 1) {
      const ping = this.pings[index]!;
      const age = now - ping.at;
      if (age > PING_LIFETIME) {
        this.pings.splice(index, 1);
        continue;
      }

      const progress = age / PING_LIFETIME;
      const [px, py] = toScreen(ping.x, ping.z);
      const spread = (ping.strong ? 10 : 5) + progress * (ping.strong ? 26 : 16);

      ctx.beginPath();
      ctx.arc(px, py, spread, 0, Math.PI * 2);
      ctx.strokeStyle = ping.strong
        ? `rgba(251, 146, 60, ${(1 - progress) * 0.9})`
        : `rgba(255, 236, 170, ${(1 - progress) * 0.85})`;
      ctx.lineWidth = ping.strong ? 2.5 : 1.8;
      ctx.stroke();
    }

    // Truhen (nur geschlossene - offene sind uninteressant)
    for (const chest of input.chests) {
      if (chest.opened) continue;
      const [px, py] = toScreen(chest.x, chest.z);
      ctx.beginPath();
      ctx.arc(px, py, 2.6, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(251, 191, 36, 0.9)';
      ctx.fill();
    }

    // Mitspieler und Bots in der Naehe
    for (const player of input.players) {
      if (player.isSelf || !player.alive) continue;

      const distance = Math.hypot(player.x - input.x, player.z - input.z);
      if (distance > BLIP_RANGE) continue;

      const [px, py] = toScreen(player.x, player.z);
      const team = normalizeTeamId(player.team);
      // Im Teammodus zaehlt die Teamfarbe - sonst haetten Blau und Rot auf der
      // Karte keine Bedeutung. Bots bleiben zusaetzlich am Dreieck erkennbar.
      const color =
        team !== 'none'
          ? teamCss(team)
          : player.isBot
            ? '#ef4444'
            : `#${player.color.toString(16).padStart(6, '0')}`;

      // Bots als Dreieck, Menschen als Punkt - auf einen Blick unterscheidbar
      ctx.beginPath();
      if (player.isBot) {
        ctx.moveTo(px, py - 4.2);
        ctx.lineTo(px + 3.6, py + 3.2);
        ctx.lineTo(px - 3.6, py + 3.2);
        ctx.closePath();
      } else {
        ctx.arc(px, py, 3.4, 0, Math.PI * 2);
      }
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = 'rgba(8, 12, 20, 0.85)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    // Eigene Position mit Blickkegel
    const [selfX, selfY] = toScreen(input.x, input.z);
    const coneLength = (BLIP_RANGE * 0.55) * scale;
    const spread = 0.4;
    const direction = (angle: number): [number, number] => [
      -Math.sin(angle) * coneLength,
      Math.cos(angle) * coneLength,
    ];
    const left = direction(input.yaw - spread);
    const right = direction(input.yaw + spread);

    const cone = ctx.createLinearGradient(selfX, selfY, selfX + left[0], selfY + left[1]);
    cone.addColorStop(0, 'rgba(125, 211, 252, 0.55)');
    cone.addColorStop(1, 'rgba(125, 211, 252, 0)');

    ctx.beginPath();
    ctx.moveTo(selfX, selfY);
    ctx.lineTo(selfX + left[0], selfY + left[1]);
    ctx.lineTo(selfX + right[0], selfY + right[1]);
    ctx.closePath();
    ctx.fillStyle = cone;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(selfX, selfY, 3.8, 0, Math.PI * 2);
    ctx.fillStyle = '#f8fafc';
    ctx.fill();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.95)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.restore();

    // Rand und Nordmarke (Nord = +Z, oben)
    ctx.beginPath();
    ctx.arc(center, center, radius - 1, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(148, 197, 235, 0.55)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = 'rgba(226, 240, 255, 0.85)';
    ctx.font = `${Math.round(size * 0.075)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', center, size * 0.075);
  }

  // --- Statische Karte ----------------------------------------------------

  /** Umrisse der Bauwerke einmal in ein Offscreen-Canvas zeichnen. */
  private static renderBase(map: ArenaMap): HTMLCanvasElement {
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Minimap: Offscreen-Kontext fehlt');

    const scale = size / (map.halfSize * 2);
    const toScreen = (x: number, z: number): [number, number] => [
      (x + map.halfSize) * scale,
      (map.halfSize - z) * scale,
    ];

    ctx.fillStyle = '#0b1220';
    ctx.fillRect(0, 0, size, size);

    // Laufwege als hellere Streifen - sie zeigen, wo man frei durchkommt
    ctx.fillStyle = 'rgba(56, 189, 248, 0.07)';
    for (const lane of map.lanes) {
      const [x1, y1] = toScreen(lane.minX, lane.maxZ);
      const [x2, y2] = toScreen(lane.maxX, lane.minZ);
      ctx.fillRect(x1, y1, x2 - x1, y2 - y1);
    }

    // Bauwerke: helle Flaechen fuer erhoehte Decks, dunkle fuer Bodenhindernisse
    for (const item of map.boxes) {
      if (item.role === 'decor') continue;

      const footprint = boxFootprint(item);
      const [x1, y1] = toScreen(footprint.minX, footprint.maxZ);
      const [x2, y2] = toScreen(footprint.maxX, footprint.minZ);
      const raised = item.y - item.hy > 1.2;

      ctx.fillStyle = raised ? 'rgba(148, 180, 214, 0.55)' : 'rgba(96, 118, 143, 0.65)';
      ctx.fillRect(x1, y1, Math.max(1.2, x2 - x1), Math.max(1.2, y2 - y1));
    }

    // Deckungsprops: kleine Punkte, damit die Karte nicht leer wirkt
    ctx.fillStyle = 'rgba(214, 232, 250, 0.22)';
    for (const prop of map.props) {
      if (!prop.solid) continue;
      const [px, py] = toScreen(prop.x, prop.z);
      const radius = Math.max(1, (Math.max(prop.sx, prop.sz) * scale) / 2);
      ctx.fillRect(px - radius, py - radius, radius * 2, radius * 2);
    }

    // Baumhaus-Dorf: gruener Fleck mit kleinem Baum - das Wahrzeichen soll man
    // auf der Karte sofort finden, nicht erst am Kompass.
    for (const landmark of map.landmarks) {
      if (landmark.kind !== 'treehouse') continue;

      const [px, py] = toScreen(landmark.x, landmark.z);
      const spread = Math.max(7, landmark.radius * scale * 0.55);

      ctx.beginPath();
      ctx.arc(px, py, spread, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(74, 222, 128, 0.14)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(134, 239, 172, 0.8)';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Baum-Symbol: Krone und Stamm
      ctx.fillStyle = '#4ade80';
      ctx.beginPath();
      ctx.arc(px, py - 2, 4.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(px - 1.1, py + 1.6, 2.2, 4);
    }

    return canvas;
  }

  private static require<T extends HTMLElement>(id: string): T {
    const element = document.getElementById(id);
    if (!element) throw new Error(`HUD-Element #${id} fehlt im HTML`);
    return element as T;
  }
}
