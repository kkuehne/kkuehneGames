import * as THREE from 'three';

export const SIZE = 512;

/**
 * PaintHelpers - Werkzeug fuer die prozeduralen Texturen.
 *
 * Aus TextureFactory ausgelagert (reines Refactoring): Canvas, Zufall, Farbton
 * und Hoehenkarte-zu-Normalmap.
 */

export interface SurfaceCanvases {
  color: HTMLCanvasElement;
  height: HTMLCanvasElement;
  roughness: HTMLCanvasElement;
}

type Rng = () => number;

export function mulberry32(seed: number): Rng {
  let state = seed;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function canvas(width = SIZE, height = SIZE): HTMLCanvasElement {
  const element = document.createElement('canvas');
  element.width = width;
  element.height = height;
  return element;
}

export function context(element: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = element.getContext('2d');
  if (!ctx) throw new Error('Canvas-2D-Kontext nicht verfuegbar');
  return ctx;
}

export function shade(base: number, factor: number): number {
  return Math.max(0, Math.min(255, Math.round(base * factor)));
}

/**
 * Normalenkarte aus einer Hoehenkarte. `strength` uebertreibt die Kanten;
 * 2..3 liest sich bei 512 px gut.
 */
export function heightToNormal(height: HTMLCanvasElement, strength = 2.4): HTMLCanvasElement {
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

export function texture(element: HTMLCanvasElement, colorSpace: string): THREE.CanvasTexture {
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
