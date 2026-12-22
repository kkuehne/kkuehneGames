import type { WeaponId } from '@arena/shared/weapons/WeaponTypes';

/**
 * WeaponSynth - Klangdaten und Synthese der Schusswaffen.
 *
 * Aus AudioManager ausgelagert (reines Refactoring): je Waffe ein Profil
 * (ShotProfile), die Nachlade-Klicks (Click) und die beiden Renderschleifen
 * fuer das Maschinengewehr. Die Funktionen arbeiten nur auf dem uebergebenen
 * AudioContext - kein Zustand, keine Klassen.
 */

export interface ShotProfile {
  /** Startfrequenz des Bass-Punches (Hz) */
  bassStart: number;
  /** Endfrequenz (Hz) - der "Pitch-Drop" */
  bassEnd: number;
  /** Laenge des Basses (s) */
  bassLength: number;
  /** Bass-Lautstaerke */
  bassGain: number;
  /** Rauschanteil (Knall) */
  noiseGain: number;
  /** Filter fuer das Rauschen: tief = dumpfer Boom, hoch = Knall */
  noiseFilter: BiquadFilterType;
  noiseFrequency: number;
  noiseLength: number;
  /** metallischer Klick obendrauf */
  clickGain: number;
}

export const SHOTS: Record<WeaponId, ShotProfile> = {
  pickaxe: {
    bassStart: 150,
    bassEnd: 60,
    bassLength: 0.08,
    bassGain: 0.18,
    noiseGain: 0.2,
    noiseFilter: 'bandpass',
    noiseFrequency: 2400,
    noiseLength: 0.12,
    clickGain: 0.12,
  },
  pistol: {
    bassStart: 96,
    bassEnd: 38,
    bassLength: 0.16,
    bassGain: 0.34,
    noiseGain: 0.22,
    noiseFilter: 'bandpass',
    noiseFrequency: 1500,
    noiseLength: 0.09,
    clickGain: 0.1,
  },
  shotgun: {
    bassStart: 86,
    bassEnd: 30,
    bassLength: 0.34,
    bassGain: 0.55,
    noiseGain: 0.4,
    noiseFilter: 'lowpass',
    noiseFrequency: 900,
    noiseLength: 0.2,
    clickGain: 0.06,
  },
  blaster: {
    bassStart: 120,
    bassEnd: 46,
    bassLength: 0.14,
    bassGain: 0.26,
    noiseGain: 0.14,
    noiseFilter: 'bandpass',
    noiseFrequency: 2200,
    noiseLength: 0.1,
    clickGain: 0.12,
  },
  lmg: {
    // kurzer, trockener Knall: bei 145 ms Abstand darf nichts nachhallen
    bassStart: 105,
    bassEnd: 44,
    bassLength: 0.1,
    bassGain: 0.28,
    noiseGain: 0.24,
    noiseFilter: 'bandpass',
    noiseFrequency: 1700,
    noiseLength: 0.07,
    clickGain: 0.08,
  },
  sniper: {
    bassStart: 80,
    bassEnd: 28,
    bassLength: 0.42,
    bassGain: 0.6,
    noiseGain: 0.35,
    noiseFilter: 'highpass',
    noiseFrequency: 2600,
    noiseLength: 0.16,
    clickGain: 0.14,
  },
  minigun: {
    bassStart: 104,
    bassEnd: 44,
    bassLength: 0.11,
    bassGain: 0.2,
    noiseGain: 0.16,
    noiseFilter: 'bandpass',
    noiseFrequency: 1800,
    noiseLength: 0.06,
    clickGain: 0.08,
  },
  rocket: {
    bassStart: 74,
    bassEnd: 26,
    bassLength: 0.45,
    bassGain: 0.55,
    noiseGain: 0.42,
    noiseFilter: 'lowpass',
    noiseFrequency: 700,
    noiseLength: 0.3,
    clickGain: 0.05,
  },
};

/** Metall-Klick beim Nachladen/Repetieren. */
export interface Click {
  /** Zeitversatz ab jetzt (s) */
  at: number;
  frequency: number;
  gain: number;
  length: number;
  /** Q des Bandpasses - hoeher = metallischer */
  q?: number;
}

export const RELOADS: Record<WeaponId, Click[]> = {
  pickaxe: [],
  pistol: [
    { at: 0.08, frequency: 2100, gain: 0.16, length: 0.05, q: 6 },
    { at: 0.62, frequency: 1500, gain: 0.2, length: 0.06, q: 5 },
  ],
  shotgun: [
    { at: 0.06, frequency: 1800, gain: 0.16, length: 0.05, q: 4 },
    { at: 0.38, frequency: 2400, gain: 0.26, length: 0.07, q: 7 },
    { at: 0.62, frequency: 2300, gain: 0.22, length: 0.06, q: 7 },
  ],
  blaster: [
    { at: 0.1, frequency: 2600, gain: 0.12, length: 0.06, q: 8 },
    { at: 0.6, frequency: 1900, gain: 0.14, length: 0.05, q: 6 },
  ],
  lmg: [
    { at: 0.12, frequency: 1300, gain: 0.18, length: 0.08, q: 4 },
    { at: 1.9, frequency: 1600, gain: 0.22, length: 0.09, q: 5 },
    { at: 2.3, frequency: 1100, gain: 0.2, length: 0.1, q: 3 },
  ],
  sniper: [
    { at: 0.04, frequency: 2500, gain: 0.22, length: 0.06, q: 8 },
    { at: 0.3, frequency: 1400, gain: 0.18, length: 0.09, q: 5 },
    { at: 0.72, frequency: 2600, gain: 0.24, length: 0.06, q: 8 },
  ],
  minigun: [
    { at: 0.1, frequency: 900, gain: 0.2, length: 0.12, q: 3 },
    { at: 0.6, frequency: 700, gain: 0.18, length: 0.14, q: 3 },
  ],
  rocket: [
    { at: 0.06, frequency: 800, gain: 0.24, length: 0.12, q: 3 },
    { at: 0.7, frequency: 1200, gain: 0.18, length: 0.1, q: 4 },
  ],
};

/**
 * Ab dieser Restmunition kommt das Gurt-Klappern dazu ("low ammo").
 * Der Client liest den Munitionsstand aus dem Schema - die Schwelle liegt
 * hier, weil sie eine reine Audio-Entscheidung ist.
 */
export const LMG_LOW_AMMO = 8;

/** Rausch-Burst an einem beliebigen Kontext (auch OfflineAudioContext). */
export interface BurstOptions {
  gain: number;
  duration: number;
  filter: BiquadFilterType;
  frequency: number;
  q: number;
  /** Anstieg in s; kuerzer = knackiger */
  attack?: number;
}

export function burstOn(
  ctx: BaseAudioContext,
  destination: AudioNode,
  noise: AudioBuffer,
  at: number,
  options: BurstOptions
): void {
  const source = ctx.createBufferSource();
  source.buffer = noise;

  const filter = ctx.createBiquadFilter();
  filter.type = options.filter;
  filter.frequency.value = options.frequency;
  filter.Q.value = options.q;

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(
    Math.max(0.001, options.gain),
    at + (options.attack ?? 0.004)
  );
  gain.gain.exponentialRampToValueAtTime(0.0001, at + options.duration);

  source.connect(filter).connect(gain).connect(destination);
  source.start(at);
  source.stop(at + options.duration + 0.02);
}

/** Sinus-Punch mit Pitch-Drop (Bass-Lage eines Schusses). */
export function punchOn(
  ctx: BaseAudioContext,
  destination: AudioNode,
  at: number,
  options: { from: number; to: number; gain: number; duration: number }
): void {
  const bass = ctx.createOscillator();
  bass.type = 'sine';
  bass.frequency.setValueAtTime(options.from, at);
  bass.frequency.exponentialRampToValueAtTime(
    Math.max(20, options.to),
    at + options.duration * 0.7
  );

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(options.gain, at + 0.005);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + options.duration);

  bass.connect(gain).connect(destination);
  bass.start(at);
  bass.stop(at + options.duration + 0.02);
}

/**
 * Maschinengewehr-Schuss.
 *
 * Drei Lagen: ein tiefer Bass-Punch (110 -> 38 Hz), ein kurzer gefilterter
 * Muendungsknall und ein metallisches Verschluss-Klackern bei ~2400 Hz, das
 * zum zurueckschnappenden Ladehebel passt. Bei den letzten Patronen kommt ein
 * helleres Gurt-Klappern dazu - das Signal "Magazin fast leer" hoert man also,
 * statt es nur im HUD zu lesen.
 */
export function renderLmgShot(
  ctx: BaseAudioContext,
  destination: AudioNode,
  noise: AudioBuffer,
  lowAmmo = false,
  at = 0
): void {
  // 1. Bass-Punch 110 -> 38 Hz
  punchOn(ctx, destination, at, { from: 110, to: 38, gain: 0.52, duration: 0.13 });

  // 2. Muendungsknall: kurzes, gefiltertes Rauschen
  burstOn(ctx, destination, noise, at, {
    gain: 0.22,
    duration: 0.055,
    filter: 'bandpass',
    frequency: 1500,
    q: 0.9,
  });

  // 3. Verschluss-Klackern (Ladehebel-Animation): zwei harte Metalltipps
  burstOn(ctx, destination, noise, at + 0.012, {
    gain: 0.13,
    duration: 0.032,
    filter: 'bandpass',
    frequency: 2400,
    q: 6,
    attack: 0.002,
  });
  burstOn(ctx, destination, noise, at + 0.032, {
    gain: 0.05,
    duration: 0.02,
    filter: 'highpass',
    frequency: 3000,
    q: 0.8,
    attack: 0.002,
  });

  // 4. Gurt-Klappern, wenn nur noch wenige Patronen im Magazin sind:
  //    vier helle Metalltipps, die aus dem Knall-Ausklang herausstechen.
  if (!lowAmmo) return;

  for (let hit = 0; hit < 4; hit += 1) {
    burstOn(ctx, destination, noise, at + 0.06 + hit * 0.035, {
      gain: 0.13 - hit * 0.02,
      duration: 0.022,
      filter: 'bandpass',
      frequency: 3400 + hit * 300,
      q: 10,
      attack: 0.002,
    });
  }
}

/**
 * Maschinengewehr nachladen: drei Takte plus Huelsen-Klimpern.
 *
 * 1. Deckel auf (dumpfer Klack, kurzes Schaben)
 * 2. Gurt rasselt herein (viele kurze Klicks, 0,35-1,6 s)
 * 3. Deckel zu, dann Ladehebel durchziehen (zwei harte Metalltipps)
 * Dazu klimpern die ausgeworfenen Huelsen - die Animation wirft sie ja auch.
 */
export function renderLmgReload(
  ctx: BaseAudioContext,
  destination: AudioNode,
  noise: AudioBuffer,
  at = 0
): void {
  // 1. Gehaeusedeckel oeffnen
  //    Ein kurzer tiefer Thunk gibt dem Takt Koerper, darueber das Metall.
  punchOn(ctx, destination, at, { from: 92, to: 60, gain: 0.3, duration: 0.09 });
  burstOn(ctx, destination, noise, at, {
    gain: 0.3,
    duration: 0.06,
    filter: 'lowpass',
    frequency: 900,
    q: 0.7,
  });
  burstOn(ctx, destination, noise, at + 0.03, {
    gain: 0.16,
    duration: 0.09,
    filter: 'bandpass',
    frequency: 1800,
    q: 2.2,
  });

  // 2. Patronengurt rasselt in die Zufuehrung
  for (let link = 0; link < 14; link += 1) {
    const tickAt = at + 0.34 + link * 0.078;
    burstOn(ctx, destination, noise, tickAt, {
      gain: 0.11 + Math.random() * 0.06,
      duration: 0.022,
      filter: 'bandpass',
      frequency: 2500 + Math.random() * 900,
      q: 8,
      attack: 0.002,
    });
  }

  // 3. Deckel zuschlagen, Ladehebel durchziehen
  punchOn(ctx, destination, at + 1.9, { from: 84, to: 52, gain: 0.34, duration: 0.1 });
  burstOn(ctx, destination, noise, at + 1.92, {
    gain: 0.34,
    duration: 0.07,
    filter: 'lowpass',
    frequency: 1200,
    q: 0.6,
  });
  burstOn(ctx, destination, noise, at + 2.04, {
    gain: 0.27,
    duration: 0.04,
    filter: 'bandpass',
    frequency: 2400,
    q: 7,
    attack: 0.002,
  });
  burstOn(ctx, destination, noise, at + 2.16, {
    gain: 0.23,
    duration: 0.045,
    filter: 'bandpass',
    frequency: 2050,
    q: 6,
    attack: 0.002,
  });

  // Huelsen klimpern kurz nach dem Auswurf
  for (let casing = 0; casing < 4; casing += 1) {
    burstOn(ctx, destination, noise, at + 2.0 + casing * 0.085, {
      gain: 0.075 - casing * 0.008,
      duration: 0.055,
      filter: 'bandpass',
      frequency: 4200 + Math.random() * 2000,
      q: 12,
      attack: 0.002,
    });
  }
}
