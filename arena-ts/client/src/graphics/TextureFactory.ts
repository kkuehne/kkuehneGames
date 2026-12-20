import * as THREE from 'three';

import type { ArenaSurface } from '@arena/shared/map/ArenaLayout';

/**
 * TextureFactory - prozedurale PBR-Oberflaechen ohne eine einzige Bilddatei.
 *
 * Jede Flaeche wird auf einem Canvas gezeichnet: eine Farbkarte, daraus
 * abgeleitet eine Normalenkarte (Sobel auf einer Hoehenkarte) und eine
 * Rauheitskarte. Die Materialien werden gecacht, damit 80 Bauwerksboxen nur
 * vier Materialsätze anfassen.
 *
 * Die Texturen sind auf Weltmasse ausgelegt: die Modelle skalieren ihre UVs in
 * `WorldRenderer` auf `WORLD_TILE` Meter pro Kachel, deshalb sieht eine 14 m
 * breite Plattform genauso aus wie ein 0,6 m Pfeiler.
 */

/** Kantenlaenge einer Texturkachel in Weltenheiten. */
export const WORLD_TILE: Readonly<Record<ArenaSurface, number>> = {
  concrete: 4,
  metal: 2.5,
  wood: 2,
  gold: 1,
};

const SIZE = 512;

interface SurfaceCanvases {
  color: HTMLCanvasElement;
  height: HTMLCanvasElement;
  roughness: HTMLCanvasElement;
}

type Rng = () => number;

function mulberry32(seed: number): Rng {
  let state = seed;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvas(width = SIZE, height = SIZE): HTMLCanvasElement {
  const element = document.createElement('canvas');
  element.width = width;
  element.height = height;
  return element;
}

function context(element: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = element.getContext('2d');
  if (!ctx) throw new Error('Canvas-2D-Kontext nicht verfuegbar');
  return ctx;
}

function shade(base: number, factor: number): number {
  return Math.max(0, Math.min(255, Math.round(base * factor)));
}

/**
 * Normalenkarte aus einer Hoehenkarte. `strength` uebertreibt die Kanten;
 * 2..3 liest sich bei 512 px gut.
 */
function heightToNormal(height: HTMLCanvasElement, strength = 2.4): HTMLCanvasElement {
  const src = context(height).getImageData(0, 0, height.width, height.height);
  const target = canvas(height.width, height.height);
  const ctx = context(target);
  const out = ctx.createImageData(height.width, height.height);

  const at = (x: number, y: number): number => {
    const cx = (x + height.width) % height.width;
    const cy = (y + height.height) % height.height;
    return src.data[(cy * height.width + cx) * 4]! / 255;
  };

  for (let y = 0; y < height.height; y += 1) {
    for (let x = 0; x < height.width; x += 1) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;

      // Tangentialbasis: (-dx, -dy, 1) normiert
      const length = Math.hypot(dx, dy, 1);
      const index = (y * height.width + x) * 4;
      out.data[index] = Math.round((-dx / length) * 127.5 + 127.5);
      out.data[index + 1] = Math.round((-dy / length) * 127.5 + 127.5);
      out.data[index + 2] = Math.round((1 / length) * 127.5 + 127.5);
      out.data[index + 3] = 255;
    }
  }

  ctx.putImageData(out, 0, 0);
  return target;
}

function texture(element: HTMLCanvasElement, colorSpace: string): THREE.CanvasTexture {
  const map = new THREE.CanvasTexture(element);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = colorSpace as THREE.ColorSpace;
  map.anisotropy = 8;
  map.needsUpdate = true;
  return map;
}

// --- Muster ---------------------------------------------------------------

/** Betonplatten: 4x4 Platten mit Faugen, Flecken und feinem Korn. */
function concrete(): SurfaceCanvases {
  const rng = mulberry32(0x51ee7);
  const color = canvas();
  const height = canvas();
  const roughness = canvas();
  const ctx = context(color);
  const hctx = context(height);
  const rctx = context(roughness);

  ctx.fillStyle = '#7d858c';
  ctx.fillRect(0, 0, SIZE, SIZE);
  hctx.fillStyle = '#b8b8b8';
  hctx.fillRect(0, 0, SIZE, SIZE);
  rctx.fillStyle = '#d8d8d8';
  rctx.fillRect(0, 0, SIZE, SIZE);

  const plates = 4;
  const cell = SIZE / plates;

  for (let py = 0; py < plates; py += 1) {
    for (let px = 0; px < plates; px += 1) {
      const tone = 0.9 + rng() * 0.18;
      ctx.fillStyle = `rgb(${shade(125, tone)},${shade(133, tone)},${shade(140, tone)})`;
      ctx.fillRect(px * cell, py * cell, cell, cell);

      hctx.fillStyle = `rgb(${shade(184, 0.92 + rng() * 0.1)},${shade(184, 0.92 + rng() * 0.1)},${shade(184, 0.92 + rng() * 0.1)})`;
      hctx.fillRect(px * cell, py * cell, cell, cell);

      // Feines Korn
      for (let dot = 0; dot < 900; dot += 1) {
        const x = px * cell + rng() * cell;
        const y = py * cell + rng() * cell;
        const light = rng() > 0.5;
        const alpha = 0.03 + rng() * 0.07;
        ctx.fillStyle = light
          ? `rgba(255,255,255,${alpha})`
          : `rgba(0,0,0,${alpha})`;
        ctx.fillRect(x, y, 1.5, 1.5);
      }

      // Oelflecken / Verwitterung
      if (rng() > 0.55) {
        const cx = px * cell + rng() * cell;
        const cy = py * cell + rng() * cell;
        const radius = 12 + rng() * 34;
        const stain = ctx.createRadialGradient(cx, cy, 2, cx, cy, radius);
        stain.addColorStop(0, 'rgba(38,44,52,0.28)');
        stain.addColorStop(1, 'rgba(38,44,52,0)');
        ctx.fillStyle = stain;
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Fugen (dunkel und vertieft)
  ctx.strokeStyle = 'rgba(28,32,38,0.85)';
  ctx.lineWidth = 5;
  hctx.strokeStyle = '#3a3a3a';
  hctx.lineWidth = 8;
  for (let i = 0; i <= plates; i += 1) {
    const p = i * cell;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, SIZE);
    ctx.moveTo(0, p);
    ctx.lineTo(SIZE, p);
    ctx.stroke();
    hctx.beginPath();
    hctx.moveTo(p, 0);
    hctx.lineTo(p, SIZE);
    hctx.moveTo(0, p);
    hctx.lineTo(SIZE, p);
    hctx.stroke();
  }

  // Rauheit: Plattenmitte glatter als die Fugen
  for (let dot = 0; dot < 5000; dot += 1) {
    const x = rng() * SIZE;
    const y = rng() * SIZE;
    const value = 190 + Math.round(rng() * 60);
    rctx.fillStyle = `rgba(${value},${value},${value},0.25)`;
    rctx.fillRect(x, y, 3, 3);
  }

  return { color, height, roughness };
}

/** Metall-Container: gewellte Wand, Rahmen, Nieten, Kratzer. */
function metal(): SurfaceCanvases {
  const rng = mulberry32(0x2b1e9);
  const color = canvas();
  const height = canvas();
  const roughness = canvas();
  const ctx = context(color);
  const hctx = context(height);
  const rctx = context(roughness);

  ctx.fillStyle = '#727d8b';
  ctx.fillRect(0, 0, SIZE, SIZE);
  hctx.fillStyle = '#909090';
  hctx.fillRect(0, 0, SIZE, SIZE);
  rctx.fillStyle = '#8c8c8c';
  rctx.fillRect(0, 0, SIZE, SIZE);

  // Senkrechte Wellung (klassische Containerwand)
  const ribWidth = 32;
  for (let x = 0; x < SIZE; x += ribWidth) {
    const gradient = ctx.createLinearGradient(x, 0, x + ribWidth, 0);
    gradient.addColorStop(0, 'rgba(0,0,0,0.22)');
    gradient.addColorStop(0.35, 'rgba(255,255,255,0.14)');
    gradient.addColorStop(0.6, 'rgba(255,255,255,0.05)');
    gradient.addColorStop(1, 'rgba(0,0,0,0.26)');
    ctx.fillStyle = gradient;
    ctx.fillRect(x, 0, ribWidth, SIZE);

    const hGradient = hctx.createLinearGradient(x, 0, x + ribWidth, 0);
    hGradient.addColorStop(0, '#5a5a5a');
    hGradient.addColorStop(0.4, '#d0d0d0');
    hGradient.addColorStop(1, '#585858');
    hctx.fillStyle = hGradient;
    hctx.fillRect(x, 0, ribWidth, SIZE);
  }

  // Rahmen oben und unten
  const frame = 46;
  for (const y of [0, SIZE - frame]) {
    ctx.fillStyle = 'rgba(30,36,44,0.75)';
    ctx.fillRect(0, y, SIZE, frame);
    hctx.fillStyle = '#e8e8e8';
    hctx.fillRect(0, y, SIZE, frame);
  }

  // Nieten
  for (const y of [frame / 2, SIZE - frame / 2]) {
    for (let x = 24; x < SIZE; x += 48) {
      const gradient = ctx.createRadialGradient(x, y, 1, x, y, 7);
      gradient.addColorStop(0, 'rgba(255,255,255,0.55)');
      gradient.addColorStop(0.6, 'rgba(120,130,145,0.5)');
      gradient.addColorStop(1, 'rgba(20,24,30,0.45)');
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.arc(x, y, 6, 0, Math.PI * 2);
      ctx.fill();

      hctx.fillStyle = '#ffffff';
      hctx.beginPath();
      hctx.arc(x, y, 6, 0, Math.PI * 2);
      hctx.fill();
    }
  }

  // Kratzer und Rostspuren
  for (let i = 0; i < 140; i += 1) {
    const x = rng() * SIZE;
    const y = rng() * SIZE;
    const length = 8 + rng() * 60;
    const down = rng() > 0.35;
    ctx.strokeStyle = rng() > 0.55 ? 'rgba(255,255,255,0.10)' : 'rgba(24,20,18,0.16)';
    ctx.lineWidth = 0.8 + rng() * 1.4;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rng() - 0.5) * 6, y + (down ? length : -length));
    ctx.stroke();
  }

  for (let i = 0; i < 26; i += 1) {
    const x = rng() * SIZE;
    const y = rng() * SIZE;
    const radius = 4 + rng() * 16;
    const rust = ctx.createRadialGradient(x, y, 0, x, y, radius);
    rust.addColorStop(0, 'rgba(122,72,38,0.35)');
    rust.addColorStop(1, 'rgba(122,72,38,0)');
    ctx.fillStyle = rust;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }

  // Rauheit: gewellte Flaeche leicht ungleichmaessig
  for (let dot = 0; dot < 3000; dot += 1) {
    const x = rng() * SIZE;
    const y = rng() * SIZE;
    const value = 110 + Math.round(rng() * 90);
    rctx.fillStyle = `rgba(${value},${value},${value},0.2)`;
    rctx.fillRect(x, y, 4, 4);
  }

  return { color, height, roughness };
}

/** Holz mit Taktik-Aufdruck: Planken, Maserung, Aestchen, Schablone. */
function wood(): SurfaceCanvases {
  const rng = mulberry32(0x7f00d);
  const color = canvas();
  const height = canvas();
  const roughness = canvas();
  const ctx = context(color);
  const hctx = context(height);
  const rctx = context(roughness);

  const planks = 5;
  const plankHeight = SIZE / planks;

  for (let index = 0; index < planks; index += 1) {
    const tone = 0.88 + rng() * 0.22;
    const y = index * plankHeight;
    ctx.fillStyle = `rgb(${shade(138, tone)},${shade(103, tone)},${shade(64, tone)})`;
    ctx.fillRect(0, y, SIZE, plankHeight);

    hctx.fillStyle = `rgb(${shade(170, tone)},${shade(170, tone)},${shade(170, tone)})`;
    hctx.fillRect(0, y, SIZE, plankHeight);

    // Maserung: viele flache Wellenlinien
    for (let line = 0; line < 22; line += 1) {
      const ly = y + 4 + rng() * (plankHeight - 8);
      ctx.strokeStyle = rng() > 0.5 ? 'rgba(70,46,22,0.22)' : 'rgba(210,170,120,0.12)';
      ctx.lineWidth = 0.7 + rng() * 1.6;
      ctx.beginPath();
      ctx.moveTo(0, ly);
      for (let x = 16; x <= SIZE; x += 16) {
        const nextY = ly + Math.sin((x / SIZE) * Math.PI * 2 * (1 + rng() * 0.2) + line) * (1.5 + rng() * 2.5);
        ctx.lineTo(x, nextY);
      }
      ctx.stroke();
    }

    // Ast
    if (rng() > 0.45) {
      const kx = rng() * SIZE;
      const ky = y + 8 + rng() * (plankHeight - 16);
      ctx.strokeStyle = 'rgba(58,36,16,0.45)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.ellipse(kx, ky, 9 + rng() * 8, 3 + rng() * 3, rng(), 0, Math.PI * 2);
      ctx.stroke();
    }

    // Fuge zwischen den Planken
    ctx.fillStyle = 'rgba(28,18,8,0.7)';
    ctx.fillRect(0, y, SIZE, 3);
    hctx.fillStyle = '#404040';
    hctx.fillRect(0, y, SIZE, 4);
  }

  // Taktische Schablone: Warnstreifen in der Mitte
  ctx.save();
  ctx.globalAlpha = 0.42;
  ctx.fillStyle = '#2f6f4f';
  ctx.fillRect(0, SIZE * 0.44, SIZE, SIZE * 0.12);
  ctx.restore();

  ctx.save();
  ctx.globalAlpha = 0.3;
  ctx.strokeStyle = '#f5f3ea';
  ctx.lineWidth = 6;
  for (let x = -SIZE; x < SIZE * 2; x += 56) {
    ctx.beginPath();
    ctx.moveTo(x, SIZE * 0.56);
    ctx.lineTo(x + 26, SIZE * 0.44);
    ctx.stroke();
  }
  ctx.restore();

  // Beschriftung
  ctx.save();
  ctx.globalAlpha = 0.28;
  ctx.fillStyle = '#f8f5e8';
  ctx.font = 'bold 46px system-ui, sans-serif';
  ctx.fillText('ARENA', 26, SIZE * 0.34);
  ctx.restore();

  // Rauheit: Holz ist matt, Fugen rauer
  for (let dot = 0; dot < 4000; dot += 1) {
    const x = rng() * SIZE;
    const y = rng() * SIZE;
    const value = 175 + Math.round(rng() * 70);
    rctx.fillStyle = `rgba(${value},${value},${value},0.22)`;
    rctx.fillRect(x, y, 3, 2);
  }

  return { color, height, roughness };
}

/** Gold: gebuerstetes Metall mit klaren Reflexen (Kanten leuchten im Bloom). */
function gold(): SurfaceCanvases {
  const rng = mulberry32(0x9a0d1);
  const color = canvas();
  const height = canvas();
  const roughness = canvas();
  const ctx = context(color);
  const hctx = context(height);
  const rctx = context(roughness);

  const base = ctx.createLinearGradient(0, 0, SIZE, SIZE);
  base.addColorStop(0, '#c99a3b');
  base.addColorStop(0.45, '#f3cf7a');
  base.addColorStop(0.7, '#c08c30');
  base.addColorStop(1, '#e9c264');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, SIZE, SIZE);

  hctx.fillStyle = '#b0b0b0';
  hctx.fillRect(0, 0, SIZE, SIZE);
  rctx.fillStyle = '#4a4a4a';
  rctx.fillRect(0, 0, SIZE, SIZE);

  // Gebuerstete Streifen
  for (let i = 0; i < 900; i += 1) {
    const y = rng() * SIZE;
    ctx.strokeStyle = rng() > 0.5 ? 'rgba(255,240,200,0.10)' : 'rgba(90,60,20,0.08)';
    ctx.lineWidth = 0.6 + rng();
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(SIZE, y + (rng() - 0.5) * 4);
    ctx.stroke();
  }

  for (let dot = 0; dot < 2000; dot += 1) {
    const value = 50 + Math.round(rng() * 50);
    rctx.fillStyle = `rgba(${value},${value},${value},0.25)`;
    rctx.fillRect(rng() * SIZE, rng() * SIZE, 3, 3);
  }

  return { color, height, roughness };
}

const BUILDERS: Record<ArenaSurface, () => SurfaceCanvases> = {
  concrete,
  metal,
  wood,
  gold,
};

/** PBR-Grundwerte je Flaeche. */
const TUNING: Record<ArenaSurface, { metalness: number; roughness: number; normalScale: number; emissive?: number; emissiveIntensity?: number }> = {
  concrete: { metalness: 0.04, roughness: 0.95, normalScale: 0.85 },
  metal: { metalness: 0.82, roughness: 0.42, normalScale: 0.75 },
  wood: { metalness: 0.06, roughness: 0.82, normalScale: 0.7 },
  gold: { metalness: 1, roughness: 0.26, normalScale: 0.35, emissive: 0xffb43a, emissiveIntensity: 0.5 },
};

export class TextureFactory {
  private static readonly materials = new Map<ArenaSurface, THREE.MeshStandardMaterial>();
  private static readonly textures: THREE.Texture[] = [];
  private static readonly canvases: HTMLCanvasElement[] = [];

  /** Material einer Flaeche - beim ersten Aufruf gebaut, danach geteilt. */
  public static material(surface: ArenaSurface): THREE.MeshStandardMaterial {
    const cached = TextureFactory.materials.get(surface);
    if (cached) return cached;

    const builder = BUILDERS[surface];
    const tuning = TUNING[surface];
    const canvases = builder();

    const map = texture(canvases.color, THREE.SRGBColorSpace);
    const normalMap = texture(heightToNormal(canvases.height, surface === 'gold' ? 1.1 : 2.6), THREE.NoColorSpace);
    // Rauheit liegt im linearen Raum - keine sRGB-Konvertierung
    const roughnessMap = texture(canvases.roughness, THREE.NoColorSpace);

    const material = new THREE.MeshStandardMaterial({
      map,
      normalMap,
      roughnessMap,
      normalScale: new THREE.Vector2(tuning.normalScale, tuning.normalScale),
      metalness: tuning.metalness,
      roughness: tuning.roughness,
      envMapIntensity: surface === 'gold' ? 1.6 : 0.9,
    });

    if (tuning.emissive !== undefined) {
      material.emissive = new THREE.Color(tuning.emissive);
      material.emissiveIntensity = tuning.emissiveIntensity ?? 0;
      // Goldene Kanten sollen auch im Schatten etwas leuchten (Bloom greift sie ab)
      material.emissiveMap = map;
    }

    TextureFactory.textures.push(map, normalMap, roughnessMap);
    TextureFactory.canvases.push(canvases.color, canvases.height, canvases.roughness);
    TextureFactory.materials.set(surface, material);

    return material;
  }

  /** Kachelgroesse einer Flaeche in Metern (fuer die UV-Skalierung). */
  public static tile(surface: ArenaSurface): number {
    return WORLD_TILE[surface];
  }

  public static dispose(): void {
    for (const material of TextureFactory.materials.values()) material.dispose();
    for (const map of TextureFactory.textures) map.dispose();
    TextureFactory.materials.clear();
    TextureFactory.textures.length = 0;
    TextureFactory.canvases.length = 0;
  }
}
