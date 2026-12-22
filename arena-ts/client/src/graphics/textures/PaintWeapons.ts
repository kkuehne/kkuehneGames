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
 * PaintWeapons - Waffen-Oberflaechen (Stahl, Polymer).
 *
 * Aus TextureFactory ausgelagert (reines Refactoring, gleiche Pixel).
 */

export interface SteelOptions {
  seed?: number;
  /** Kontrast der Schleiflinien (1 = voll) */
  contrast?: number;
  /** Grundrauheit: hoeher = matter */
  roughBase?: number;
  /** Staerke der groesseren Rauheitsflecken */
  patch?: number;
}

export function brushedSteel(options: SteelOptions = {}): SurfaceCanvases {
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
export function tacticalPolymer(): SurfaceCanvases {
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
export function darkBrushedSteel(): SurfaceCanvases {
  return brushedSteel({ seed: 0x7c4d1, contrast: 0.78, roughBase: 112, patch: 0.3 });
}


/**
 * Industrie-Lack (orange Gasflasche).
 *
 * Die Farbkarte bleibt hell und neutral - die Farbe kommt aus dem Material,
 * damit derselbe Satz Karten fuer Orange und spaeter andere Lacke reicht.
 * Die Rauheitskarte traegt den typischen Lackglanz: grosse glatte Inseln,
 * dazwischen stumpfe Kratzer und Staub.
 */
export function paintedMetal(): SurfaceCanvases {
  const rng = mulberry32(0x5eed11);
  const color = canvas();
  const height = canvas();
  const roughness = canvas();
  const ctx = context(color);
  const hctx = context(height);
  const rctx = context(roughness);

  ctx.fillStyle = '#f2f4f7';
  ctx.fillRect(0, 0, SIZE, SIZE);
  hctx.fillStyle = '#7c7c7c';
  hctx.fillRect(0, 0, SIZE, SIZE);
  rctx.fillStyle = '#8a8a8a';
  rctx.fillRect(0, 0, SIZE, SIZE);

  // Lackglanz: grosse glatte Inseln (niedrige Rauheit)
  for (let patch = 0; patch < 26; patch += 1) {
    const x = rng() * SIZE;
    const y = rng() * SIZE;
    const radius = 30 + rng() * 90;
    const gloss = rctx.createRadialGradient(x, y, 0, x, y, radius);
    gloss.addColorStop(0, 'rgba(48,48,48,0.55)');
    gloss.addColorStop(1, 'rgba(48,48,48,0)');
    rctx.fillStyle = gloss;
    rctx.beginPath();
    rctx.arc(x, y, radius, 0, Math.PI * 2);
    rctx.fill();
  }

  // Kratzer und Steinschlag: helle Kerben in Hoehe und Rauheit
  for (let scratch = 0; scratch < 70; scratch += 1) {
    const x = rng() * SIZE;
    const y = rng() * SIZE;
    const length = 6 + rng() * 46;
    const slope = (rng() - 0.5) * 2;

    ctx.strokeStyle = `rgba(214,218,224,${0.18 + rng() * 0.2})`;
    ctx.lineWidth = 0.8 + rng() * 1.2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + length, y + slope);
    ctx.stroke();

    hctx.strokeStyle = 'rgba(40,40,40,0.6)';
    hctx.lineWidth = 1;
    hctx.beginPath();
    hctx.moveTo(x, y);
    hctx.lineTo(x + length, y + slope);
    hctx.stroke();

    rctx.strokeStyle = 'rgba(210,210,210,0.45)';
    rctx.lineWidth = 1;
    rctx.beginPath();
    rctx.moveTo(x, y);
    rctx.lineTo(x + length, y + slope);
    rctx.stroke();
  }

  // Feiner Staub in den unteren Bereichen - die Flasche steht am Boden
  for (let speck = 0; speck < 1200; speck += 1) {
    const x = rng() * SIZE;
    const y = rng() * SIZE;
    ctx.fillStyle = `rgba(120,112,96,${0.02 + rng() * 0.06})`;
    ctx.fillRect(x, y, 2, 2);
    rctx.fillStyle = 'rgba(196,196,196,0.18)';
    rctx.fillRect(x, y, 2, 2);
  }

  return { color, height, roughness };
}

/**
 * Gerippter Gummischlauch.
 *
 * Ringe quer zur Schlaucherese: im Canvas sind das waagerechte Baender, die
 * ueber die V-Achse der TubeGeometry als Rippen um den Schlauch laufen.
 * Dazu eine leichte Langsnaht und Gummiporen.
 */
export function ribbedRubber(): SurfaceCanvases {
  const rng = mulberry32(0x2b91c);
  const color = canvas();
  const height = canvas();
  const roughness = canvas();
  const ctx = context(color);
  const hctx = context(height);
  const rctx = context(roughness);

  ctx.fillStyle = '#1a1c20';
  ctx.fillRect(0, 0, SIZE, SIZE);
  hctx.fillStyle = '#5a5a5a';
  hctx.fillRect(0, 0, SIZE, SIZE);
  rctx.fillStyle = '#d8d8d8';
  rctx.fillRect(0, 0, SIZE, SIZE);

  // Rippen: alle 16 px ein heller Wulst mit dunkler Kerbe
  for (let y = 0; y < SIZE; y += 16) {
    const band = hctx.createLinearGradient(0, y, 0, y + 16);
    band.addColorStop(0, 'rgba(40,40,40,0.9)');
    band.addColorStop(0.45, 'rgba(215,215,215,1)');
    band.addColorStop(0.7, 'rgba(170,170,170,1)');
    band.addColorStop(1, 'rgba(30,30,30,0.9)');
    hctx.fillStyle = band;
    hctx.fillRect(0, y, SIZE, 16);

    ctx.fillStyle = 'rgba(255,255,255,0.035)';
    ctx.fillRect(0, y + 5, SIZE, 4);
  }

  // Laengsnaht und Poren
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.fillRect(SIZE * 0.5 - 1, 0, 2, SIZE);
  hctx.fillStyle = 'rgba(20,20,20,0.6)';
  hctx.fillRect(SIZE * 0.5 - 1, 0, 2, SIZE);

  for (let pore = 0; pore < 2600; pore += 1) {
    const x = rng() * SIZE;
    const y = rng() * SIZE;
    const value = 60 + Math.round(rng() * 70);
    hctx.fillStyle = `rgba(${value},${value},${value},0.45)`;
    hctx.fillRect(x, y, 2, 2);
  }

  return { color, height, roughness };
}
