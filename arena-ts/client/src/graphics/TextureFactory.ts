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
  cliff: 4,
  grass: 4,
  rope: 0.5,
};

const SIZE = 512;

/**
 * Oberflaechen der Handwaffen.
 *
 * Die Welt-Texturen sind auf Meter ausgelegt; Waffen sind deutlich kleiner und
 * bekommen eigene, feinere Karten (Schleiflinien, Griffkoernung).
 */
export type WeaponSurface = 'steel' | 'darkSteel' | 'polymer';

/** Fertige Karten einer Waffenoberflaeche (geteilt, nicht je Waffe neu). */
export interface WeaponSurfaceMaps {
  readonly map: THREE.CanvasTexture;
  readonly bumpMap: THREE.CanvasTexture;
  readonly roughnessMap: THREE.CanvasTexture;
  /** Reliefstaerke, die zu dieser Koernung passt */
  readonly bumpScale: number;
}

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

/**
 * Braune Schachbrett-Klippe.
 *
 * 4 x 4 Erdbloecke in zwei warmen Brauntoenen, dazwischen tiefe Fugen. Die
 * Hoehenkarte haelt die Bloecke oben und die Fugen unten; daraus entstehen
 * Normalenkarte **und** eine leichte Fugen-BumpMap. So liest sich jede
 * Klippenwand als gestapelter Stein, auch wenn sie nur eine Box ist.
 */
function cliff(): SurfaceCanvases {
  const rng = mulberry32(0xc11ff);
  const color = canvas();
  const height = canvas();
  const roughness = canvas();
  const ctx = context(color);
  const hctx = context(height);
  const rctx = context(roughness);

  const blocks = 4;
  const cell = SIZE / blocks;

  ctx.fillStyle = '#4a2f1c';
  ctx.fillRect(0, 0, SIZE, SIZE);
  hctx.fillStyle = '#303030';
  hctx.fillRect(0, 0, SIZE, SIZE);
  rctx.fillStyle = '#e4e4e4';
  rctx.fillRect(0, 0, SIZE, SIZE);

  for (let py = 0; py < blocks; py += 1) {
    for (let px = 0; px < blocks; px += 1) {
      const light = (px + py) % 2 === 0;
      const tone = 0.9 + rng() * 0.2;
      const base = light ? [185, 127, 74] : [141, 92, 52];
      const x = px * cell;
      const y = py * cell;

      ctx.fillStyle = `rgb(${shade(base[0]!, tone)},${shade(base[1]!, tone)},${shade(base[2]!, tone)})`;
      ctx.fillRect(x, y, cell, cell);

      // Abgeschraegte Blockkante: oben links hell, unten rechts dunkel
      ctx.fillStyle = 'rgba(255,226,180,0.16)';
      ctx.fillRect(x, y, cell, 5);
      ctx.fillRect(x, y, 5, cell);
      ctx.fillStyle = 'rgba(42,24,12,0.24)';
      ctx.fillRect(x, y + cell - 6, cell, 6);
      ctx.fillRect(x + cell - 6, y, 6, cell);

      const blockHeight = 190 + Math.round(rng() * 45);
      hctx.fillStyle = `rgb(${blockHeight},${blockHeight},${blockHeight})`;
      hctx.fillRect(x + 3, y + 3, cell - 6, cell - 6);

      // Steiniges Korn
      for (let dot = 0; dot < 700; dot += 1) {
        const dx = x + 5 + rng() * (cell - 10);
        const dy = y + 5 + rng() * (cell - 10);
        const alpha = 0.03 + rng() * 0.09;
        ctx.fillStyle = rng() > 0.5 ? `rgba(255,232,196,${alpha})` : `rgba(52,30,16,${alpha})`;
        ctx.fillRect(dx, dy, 1.6, 1.6);
      }

      // Risse und Verwitterung
      if (rng() > 0.35) {
        ctx.strokeStyle = 'rgba(54,32,18,0.4)';
        ctx.lineWidth = 1 + rng();
        ctx.beginPath();
        let crackX = x + 12 + rng() * (cell - 24);
        let crackY = y + 8;
        ctx.moveTo(crackX, crackY);
        for (let step = 0; step < 4; step += 1) {
          crackX += (rng() - 0.5) * 16;
          crackY += cell / 5;
          ctx.lineTo(crackX, crackY);
        }
        ctx.stroke();
      }

      // Moos in der Fuge? Nur ganz dezent an der Oberkante
      if (rng() > 0.7) {
        ctx.fillStyle = 'rgba(92,132,54,0.16)';
        ctx.fillRect(x + 4, y + 4, cell - 8, 6);
      }
    }
  }

  // Fugen: dunkel und in der Hoehe abgesenkt
  ctx.strokeStyle = 'rgba(48,29,16,0.92)';
  ctx.lineWidth = 7;
  hctx.strokeStyle = '#282828';
  hctx.lineWidth = 11;
  for (let index = 0; index <= blocks; index += 1) {
    const p = index * cell;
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

  for (let dot = 0; dot < 3200; dot += 1) {
    const value = 205 + Math.round(rng() * 45);
    rctx.fillStyle = `rgba(${value},${value},${value},0.2)`;
    rctx.fillRect(rng() * SIZE, rng() * SIZE, 3, 3);
  }

  return { color, height, roughness };
}

/**
 * Satter, leuchtend gruener Rasen.
 *
 * Viele kurze Halme in drei Gruentoenen, ein paar hellere Flecken und eine
 * weiche Hoehenkarte. Die Oberseiten der Plateaus bekommen dadurch dieselbe
 * tropische Farbe wie das Gelaende, nur kraeftiger und dichter.
 */
function grass(): SurfaceCanvases {
  const rng = mulberry32(0x6a55e);
  const color = canvas();
  const height = canvas();
  const roughness = canvas();
  const ctx = context(color);
  const hctx = context(height);
  const rctx = context(roughness);

  ctx.fillStyle = '#3f8f2f';
  ctx.fillRect(0, 0, SIZE, SIZE);
  hctx.fillStyle = '#8a8a8a';
  hctx.fillRect(0, 0, SIZE, SIZE);
  rctx.fillStyle = '#f0f0f0';
  rctx.fillRect(0, 0, SIZE, SIZE);

  // Flecken: feuchte dunkle und sonnige helle Stellen
  for (let patch = 0; patch < 34; patch += 1) {
    const x = rng() * SIZE;
    const y = rng() * SIZE;
    const radius = 26 + rng() * 70;
    const light = rng() > 0.5;
    const gradient = ctx.createRadialGradient(x, y, 2, x, y, radius);
    gradient.addColorStop(0, light ? 'rgba(126,200,74,0.28)' : 'rgba(36,98,40,0.3)');
    gradient.addColorStop(1, 'rgba(60,140,48,0)');
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }

  // Halme: kurze, leicht gebogene Striche
  for (let blade = 0; blade < 9000; blade += 1) {
    const x = rng() * SIZE;
    const y = rng() * SIZE;
    const length = 4 + rng() * 13;
    const lean = (rng() - 0.5) * 5;
    const tone = rng();
    ctx.strokeStyle =
      tone > 0.72
        ? `rgba(150,225,86,${0.35 + rng() * 0.35})`
        : tone > 0.3
          ? `rgba(92,176,60,${0.3 + rng() * 0.3})`
          : `rgba(42,112,42,${0.3 + rng() * 0.28})`;
    ctx.lineWidth = 0.8 + rng() * 0.9;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + lean * 0.5, y - length * 0.55, x + lean, y - length);
    ctx.stroke();
  }

  // Hoehe: feines Rauschen, keine harten Kanten
  for (let dot = 0; dot < 12000; dot += 1) {
    const value = 110 + Math.round(rng() * 90);
    hctx.fillStyle = `rgba(${value},${value},${value},0.35)`;
    hctx.fillRect(rng() * SIZE, rng() * SIZE, 2, 2);
  }

  for (let dot = 0; dot < 4000; dot += 1) {
    const value = 228 + Math.round(rng() * 25);
    rctx.fillStyle = `rgba(${value},${value},${value},0.25)`;
    rctx.fillRect(rng() * SIZE, rng() * SIZE, 3, 2);
  }

  return { color, height, roughness };
}

/** Gedrehtes Hanfseil fuer die Gelaender der Holzbruecken. */
function rope(): SurfaceCanvases {
  const rng = mulberry32(0x50e1);
  const color = canvas();
  const height = canvas();
  const roughness = canvas();
  const ctx = context(color);
  const hctx = context(height);
  const rctx = context(roughness);

  ctx.fillStyle = '#b08a55';
  ctx.fillRect(0, 0, SIZE, SIZE);
  hctx.fillStyle = '#b8b8b8';
  hctx.fillRect(0, 0, SIZE, SIZE);
  rctx.fillStyle = '#f2f2f2';
  rctx.fillRect(0, 0, SIZE, SIZE);

  for (let x = -SIZE; x < SIZE * 2; x += 14) {
    ctx.strokeStyle = rng() > 0.5 ? 'rgba(90,62,30,0.35)' : 'rgba(238,210,160,0.3)';
    ctx.lineWidth = 3 + rng() * 3;
    ctx.beginPath();
    ctx.moveTo(x, -10);
    ctx.lineTo(x + SIZE * 0.5, SIZE + 10);
    ctx.stroke();

    hctx.strokeStyle = rng() > 0.5 ? '#7a7a7a' : '#e0e0e0';
    hctx.lineWidth = 4;
    hctx.beginPath();
    hctx.moveTo(x, -10);
    hctx.lineTo(x + SIZE * 0.5, SIZE + 10);
    hctx.stroke();
  }

  for (let dot = 0; dot < 2200; dot += 1) {
    const value = 230 + Math.round(rng() * 25);
    rctx.fillStyle = `rgba(${value},${value},${value},0.3)`;
    rctx.fillRect(rng() * SIZE, rng() * SIZE, 2, 3);
  }

  return { color, height, roughness };
}

/**
 * Grasbueschel mit Alpha-Ausschnitt.
 *
 * Anders als die Rasen-Textur der Plateaus ist das hier **kein** flaechiges
 * Material, sondern eine Silhouette: transparenter Hintergrund, viele einzelne
 * Halme, die von dunkelgruen am Boden (y = 0 der Karte) nach leuchtend
 * saftig-gruen an den Spitzen verlaufen. Der Client setzt sie als Textur auf
 * gekreuzte Ebenen und schneidet alles unter `alphaTest` weg - dadurch sieht
 * ein Bueschel aus jeder Richtung nach Gras aus, ohne Transparenz-Sortierung.
 */
function grassTuft(): HTMLCanvasElement {
  const rng = mulberry32(0x6a551);
  const size = 256;
  const element = canvas(size, size);
  const ctx = context(element);

  ctx.clearRect(0, 0, size, size);

  // Wurzelkissen: ein paar kurze, sehr dunkle Halme am unteren Rand. Es gibt
  // dem Bueschel Stand und verhindert, dass die Kanten "schweben".
  for (let blade = 0; blade < 40; blade += 1) {
    const x = size * (0.12 + rng() * 0.76);
    const bottom = size * (0.985 + rng() * 0.015);
    const top = size * (0.72 + rng() * 0.2);
    ctx.strokeStyle = `rgba(${28 + Math.round(rng() * 26)},${64 + Math.round(rng() * 30)},${22 + Math.round(rng() * 18)},1)`;
    ctx.lineWidth = 2.5 + rng() * 2.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, bottom);
    ctx.quadraticCurveTo(x + (rng() - 0.5) * 10, (bottom + top) / 2, x + (rng() - 0.5) * 16, top);
    ctx.stroke();
  }

  // Hauptblätter: Farbverlauf von dunkel am Boden zu leuchtend an der Spitze.
  for (let blade = 0; blade < 130; blade += 1) {
    const x = size * (0.08 + rng() * 0.84);
    const bottom = size * (0.97 + rng() * 0.03);
    const height = size * (0.42 + rng() * 0.55);
    const top = bottom - height;
    const lean = (rng() - 0.5) * size * (0.1 + rng() * 0.22);
    const bend = (rng() - 0.5) * size * 0.12;

    const gradient = ctx.createLinearGradient(0, bottom, 0, top);
    gradient.addColorStop(0, '#173c12');
    gradient.addColorStop(0.35, '#2f7422');
    gradient.addColorStop(0.72, '#5bad34');
    gradient.addColorStop(1, '#b6f26a');

    ctx.strokeStyle = gradient;
    ctx.lineWidth = 2.2 + rng() * 3.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, bottom);
    ctx.quadraticCurveTo(x + bend, bottom - height * 0.55, x + lean, top);
    ctx.stroke();

    // Spitze aufhellen - die Halme glühen im Gegenlicht der Sonne
    if (rng() > 0.55) {
      ctx.strokeStyle = 'rgba(198, 255, 138, 0.85)';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(x + lean * 0.75, top + height * 0.22);
      ctx.lineTo(x + lean, top);
      ctx.stroke();
    }
  }

  return element;
}

// --- Waffen ---------------------------------------------------------------

/**
 * Gebuersteter Waffenstahl.
 *
 * Die Farbkarte bleibt fast weiss - die Waffenfarbe kommt aus dem Material,
 * die Karte liefert nur Struktur. Feine waagerechte Schleiflinien (die
 * Buerstrich-Richtung), ein paar breitere Buendel und stumpfe
 * Gebrauchsspuren in Hoehe und Rauheit.
 */
interface SteelOptions {
  seed?: number;
  /** Kontrast der Schleiflinien (1 = voll) */
  contrast?: number;
  /** Grundrauheit: hoeher = matter */
  roughBase?: number;
  /** Staerke der groesseren Rauheitsflecken */
  patch?: number;
}

function brushedSteel(options: SteelOptions = {}): SurfaceCanvases {
  const rng = mulberry32(options.seed ?? 0x51a7e);
  const contrast = options.contrast ?? 1;
  const roughBase = options.roughBase ?? 92;
  const patchStrength = options.patch ?? 0.22;
  const color = canvas();
  const height = canvas();
  const roughness = canvas();
  const ctx = context(color);
  const hctx = context(height);
  const rctx = context(roughness);

  ctx.fillStyle = '#f3f6f9';
  ctx.fillRect(0, 0, SIZE, SIZE);
  hctx.fillStyle = '#808080';
  hctx.fillRect(0, 0, SIZE, SIZE);
  rctx.fillStyle = `rgb(${roughBase},${roughBase},${roughBase})`;
  rctx.fillRect(0, 0, SIZE, SIZE);

  // Zeile fuer Zeile eine feine Schleiflinie - heller oder dunkler,
  // dazu passend die Hoehe und ein leicht anderer Rauheitswert.
  for (let y = 0; y < SIZE; y += 1) {
    const tone = rng();
    const lineColor = Math.round(118 + tone * 100);
    hctx.fillStyle = `rgba(${lineColor},${lineColor},${lineColor},0.55)`;
    hctx.fillRect(0, y, SIZE, 1);

    const shift = (0.03 + rng() * 0.06) * contrast;
    ctx.fillStyle = tone > 0.5 ? `rgba(255,255,255,${shift})` : `rgba(52,62,76,${shift})`;
    ctx.fillRect(0, y, SIZE, 1);

    const rough = roughBase - 20 + Math.round(rng() * 46);
    rctx.fillStyle = `rgba(${rough},${rough},${rough},0.4)`;
    rctx.fillRect(0, y, SIZE, 1);
  }

  // Breitere Buendel: dort liegt der Buerststrich dichter
  for (let band = 0; band < 24; band += 1) {
    const y = rng() * SIZE;
    const heightPx = 2 + rng() * 7;
    ctx.fillStyle = 'rgba(255,255,255,0.05)';
    ctx.fillRect(0, y, SIZE, heightPx);
    hctx.fillStyle = 'rgba(196,196,196,0.28)';
    hctx.fillRect(0, y, SIZE, heightPx);
  }

  // Gebrauchsspuren: stumpfe Flecken (Handschuhe, Abrieb)
  for (let spot = 0; spot < 42; spot += 1) {
    const x = rng() * SIZE;
    const y = rng() * SIZE;
    const radius = 6 + rng() * 26;

    const smudge = ctx.createRadialGradient(x, y, 0, x, y, radius);
    smudge.addColorStop(0, 'rgba(120,130,145,0.16)');
    smudge.addColorStop(1, 'rgba(120,130,145,0)');
    ctx.fillStyle = smudge;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();

    rctx.fillStyle = 'rgba(158,158,158,0.12)';
    rctx.beginPath();
    rctx.arc(x, y, radius, 0, Math.PI * 2);
    rctx.fill();
  }

  // Feine Kratzer, quer zur Schleifrichtung
  for (let scratch = 0; scratch < 90; scratch += 1) {
    const x = rng() * SIZE;
    const y = rng() * SIZE;
    const length = 4 + rng() * 40;
    const slope = (rng() - 0.5) * 1.5;

    ctx.strokeStyle = `rgba(255,255,255,${0.05 + rng() * 0.08})`;
    ctx.lineWidth = 0.6 + rng() * 0.8;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + length, y + slope);
    ctx.stroke();

    hctx.strokeStyle = 'rgba(214,214,214,0.4)';
    hctx.lineWidth = 1;
    hctx.beginPath();
    hctx.moveTo(x, y);
    hctx.lineTo(x + length, y + slope);
    hctx.stroke();
  }

  // Groessere Rauheits-Flecken: polierte und stumpfe Zonen.
  //
  // Auf zwei Meter Abstand sieht man keine 1-px-Linie mehr, aber sehr wohl,
  // dass eine Flaeche ungleichmaessig reflektiert. Das macht den Stahl
  // "benutzt" statt "plastikgleich".
  for (let patch = 0; patch < 34; patch += 1) {
    const x = rng() * SIZE;
    const y = rng() * SIZE;
    const radius = 24 + rng() * 70;
    const polished = rng() > 0.45;

    const blur = rctx.createRadialGradient(x, y, 0, x, y, radius);
    blur.addColorStop(
      0,
      polished
        ? `rgba(26,26,26,${patchStrength})`
        : `rgba(190,190,190,${patchStrength * 0.82})`
    );
    blur.addColorStop(1, 'rgba(0,0,0,0)');
    rctx.fillStyle = blur;
    rctx.beginPath();
    rctx.arc(x, y, radius, 0, Math.PI * 2);
    rctx.fill();
  }

  return { color, height, roughness };
}

/**
 * Strukturiertes Taktik-Polymer.
 *
 * Feine Griffkoernung (Stipple), leichte Formnaehte und Riefen. Die Koernung
 * liegt in allen drei Karten: Farbe (minimal), Hoehe (Relief) und Rauheit
 * (mattes, griffiges Licht).
 */
function tacticalPolymer(): SurfaceCanvases {
  const rng = mulberry32(0x9c31b);
  const color = canvas();
  const height = canvas();
  const roughness = canvas();
  const ctx = context(color);
  const hctx = context(height);
  const rctx = context(roughness);

  ctx.fillStyle = '#f4f6f8';
  ctx.fillRect(0, 0, SIZE, SIZE);
  hctx.fillStyle = '#6e6e6e';
  hctx.fillRect(0, 0, SIZE, SIZE);
  rctx.fillStyle = '#b8b8b8';
  rctx.fillRect(0, 0, SIZE, SIZE);

  // Griffkoernung: viele kleine Punkte mit wechselnder Hoehe
  for (let grain = 0; grain < 9000; grain += 1) {
    const x = rng() * SIZE;
    const y = rng() * SIZE;
    // 2-4 px: die Koernung soll auch aus einem Meter noch als Struktur lesen
    const size = 2 + rng() * 2;
    const bright = rng() > 0.5;

    ctx.fillStyle = bright ? 'rgba(255,255,255,0.10)' : 'rgba(38,44,52,0.10)';
    ctx.fillRect(x, y, size, size);

    const h = 88 + Math.round(rng() * 84);
    hctx.fillStyle = `rgba(${h},${h},${h},0.6)`;
    hctx.fillRect(x, y, size, size);

    const r = 140 + Math.round(rng() * 44);
    rctx.fillStyle = `rgba(${r},${r},${r},0.35)`;
    rctx.fillRect(x, y, size, size);
  }

  // Formnaehte (Werkzeugtrennung) und feine Riefen
  for (const x of [0, SIZE / 2]) {
    ctx.fillStyle = 'rgba(40,46,54,0.14)';
    ctx.fillRect(x, 0, 2, SIZE);
    hctx.fillStyle = 'rgba(40,40,40,0.55)';
    hctx.fillRect(x, 0, 2, SIZE);
    rctx.fillStyle = 'rgba(150,150,150,0.3)';
    rctx.fillRect(x, 0, 2, SIZE);
  }

  for (let groove = 0; groove < 60; groove += 1) {
    const y = rng() * SIZE;
    const length = 24 + rng() * 90;
    const x = rng() * SIZE;

    ctx.fillStyle = 'rgba(30,36,44,0.07)';
    ctx.fillRect(x, y, length, 1);
    hctx.fillStyle = 'rgba(60,60,60,0.35)';
    hctx.fillRect(x, y, length, 1);
  }

  return { color, height, roughness };
}

/**
 * Dunkler Waffenstahl: dieselbe Buerstung, aber feiner im Kontrast, matter
 * und mit staerkeren Gebrauchsspuren. Fuer Gehaeuse und Laufmantel, die im
 * Spiel fast schwarz sind - dort braucht es mehr Struktur, damit die
 * abgerundeten Flaechen nicht zu einer Flaeche verschwimmen.
 */
function darkBrushedSteel(): SurfaceCanvases {
  return brushedSteel({ seed: 0x7c4d1, contrast: 0.78, roughBase: 112, patch: 0.3 });
}

const BUILDERS: Record<ArenaSurface, () => SurfaceCanvases> = {
  concrete,
  metal,
  wood,
  gold,
  cliff,
  grass,
  rope,
};

/** PBR-Grundwerte je Flaeche. */
const TUNING: Record<
  ArenaSurface,
  {
    metalness: number;
    roughness: number;
    normalScale: number;
    /** Fugen-BumpMap aus derselben Hoehenkarte (Klippen) */
    bumpScale?: number;
    emissive?: number;
    emissiveIntensity?: number;
  }
> = {
  concrete: { metalness: 0.04, roughness: 0.95, normalScale: 0.85 },
  metal: { metalness: 0.82, roughness: 0.42, normalScale: 0.75 },
  wood: { metalness: 0.06, roughness: 0.82, normalScale: 0.7 },
  gold: { metalness: 1, roughness: 0.26, normalScale: 0.35, emissive: 0xffb43a, emissiveIntensity: 0.5 },
  cliff: { metalness: 0.02, roughness: 0.94, normalScale: 1.05, bumpScale: 0.55 },
  grass: { metalness: 0, roughness: 0.96, normalScale: 0.5 },
  rope: { metalness: 0, roughness: 0.98, normalScale: 0.8 },
};

export class TextureFactory {
  private static readonly materials = new Map<ArenaSurface, THREE.MeshStandardMaterial>();
  private static readonly weaponMaterials = new Map<WeaponSurface, WeaponSurfaceMaps>();
  private static readonly textures: THREE.Texture[] = [];
  private static readonly canvases: HTMLCanvasElement[] = [];
  private static tuftMap: THREE.CanvasTexture | null = null;

  /**
   * Feine PBR-Karten fuer Waffenstahl und Taktik-Polymer.
   *
   * Einmal gezeichnet, danach von allen Waffenmaterialien geteilt: die
   * `WeaponMaterials` je Traeger erzeugen nur eigene Materialien, keine
   * eigenen Texturen. `bumpScale` gehoert zum Muster (Stahl feiner als
   * Griffkoernung) und wird von den Materialien uebernommen.
   */
  public static weaponMaps(kind: WeaponSurface): WeaponSurfaceMaps {
    const cached = TextureFactory.weaponMaterials.get(kind);
    if (cached) return cached;

    const canvases =
      kind === 'polymer'
        ? tacticalPolymer()
        : kind === 'darkSteel'
          ? darkBrushedSteel()
          : brushedSteel();
    const map = texture(canvases.color, THREE.SRGBColorSpace);
    const bumpMap = texture(canvases.height, THREE.NoColorSpace);
    const roughnessMap = texture(canvases.roughness, THREE.NoColorSpace);

    // Die Schleiflinien sollen auch schraeg noch ruhig aussehen
    map.anisotropy = 8;
    bumpMap.anisotropy = 4;
    roughnessMap.anisotropy = 4;

    const maps: WeaponSurfaceMaps = {
      map,
      bumpMap,
      roughnessMap,
      bumpScale:
        kind === 'polymer' ? 0.05 : kind === 'darkSteel' ? 0.016 : 0.02,
    };

    TextureFactory.textures.push(map, bumpMap, roughnessMap);
    TextureFactory.canvases.push(canvases.color, canvases.height, canvases.roughness);
    TextureFactory.weaponMaterials.set(kind, maps);
    return maps;
  }

  /**
   * Textur eines hohen Grasbueschels (Alpha-Ausschnitt, gekreuzte Ebenen).
   *
   * Wird nur einmal gezeichnet und von allen Gras-Instanzen geteilt. Die
   * Kanten bleiben hart (`ClampToEdge`, `alphaTest`), damit die Halme auch in
   * der Ferne als Silhouette stehen und nicht zu einem grünen Schleier
   * verschmieren.
   */
  public static tallGrassMap(): THREE.CanvasTexture {
    if (TextureFactory.tuftMap) return TextureFactory.tuftMap;

    const map = new THREE.CanvasTexture(grassTuft());
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = THREE.ClampToEdgeWrapping;
    map.wrapT = THREE.ClampToEdgeWrapping;
    map.anisotropy = 4;
    map.needsUpdate = true;

    TextureFactory.textures.push(map);
    TextureFactory.tuftMap = map;
    return map;
  }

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
    // Klippen bekommen zusaetzlich die Hoehenkarte als BumpMap: die Fugen
    // liegen tiefer und brechen das Licht an der Kante, ohne teures Relief.
    const bumpMap = tuning.bumpScale === undefined ? null : texture(canvases.height, THREE.NoColorSpace);

    const material = new THREE.MeshStandardMaterial({
      map,
      normalMap,
      roughnessMap,
      ...(bumpMap ? { bumpMap, bumpScale: tuning.bumpScale } : {}),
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
    if (bumpMap) TextureFactory.textures.push(bumpMap);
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
    TextureFactory.tuftMap = null;
    TextureFactory.materials.clear();
    TextureFactory.weaponMaterials.clear();
    TextureFactory.textures.length = 0;
    TextureFactory.canvases.length = 0;
  }
}
