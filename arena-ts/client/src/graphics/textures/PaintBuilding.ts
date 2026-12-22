import * as THREE from 'three';

import {
  SIZE,
  canvas,
  context,
  heightToNormal,
  mulberry32,
  shade,
  texture,
  type SurfaceCanvases,
} from './PaintHelpers.ts';

/**
 * PaintBuilding - Beton, Metall, Holz und Gold.
 *
 * Aus TextureFactory ausgelagert (reines Refactoring, gleiche Pixel).
 */

export function concrete(): SurfaceCanvases {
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
export function metal(): SurfaceCanvases {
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
export function wood(): SurfaceCanvases {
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
export function gold(): SurfaceCanvases {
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
