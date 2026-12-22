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
 * PaintNature - Klippe, Gras, Seil und Grasbueschel.
 *
 * Aus TextureFactory ausgelagert (reines Refactoring, gleiche Pixel).
 */

export function cliff(): SurfaceCanvases {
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
export function grass(): SurfaceCanvases {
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
export function rope(): SurfaceCanvases {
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
export function grassTuft(): HTMLCanvasElement {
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
