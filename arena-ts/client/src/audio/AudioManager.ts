import type { WeaponId } from '@arena/shared/weapons/WeaponTypes';

import { WeaponAudio } from './WeaponAudio.ts';

/**
 * AudioManager - alle Web-Audio-Klaenge des Clients, komplett synthetisiert.
 *
 * Keine Audiodateien: Schuesse, Nachladen und Treffer werden aus Oszillatoren
 * und Rauschpuffern gebaut. Der Minigun-Motor und das Ueberhitzungs-Zischen
 * stecken weiterhin in `WeaponAudio`, das den Context von hier bekommt.
 *
 * Der AudioContext entsteht erst bei der ersten echten Nutzer-Geste
 * (Browser-Autoplay-Regel), deshalb `ensure()`.
 */

interface ShotProfile {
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

const SHOTS: Record<WeaponId, ShotProfile> = {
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
interface Click {
  /** Zeitversatz ab jetzt (s) */
  at: number;
  frequency: number;
  gain: number;
  length: number;
  /** Q des Bandpasses - hoeher = metallischer */
  q?: number;
}

const RELOADS: Record<WeaponId, Click[]> = {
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
interface BurstOptions {
  gain: number;
  duration: number;
  filter: BiquadFilterType;
  frequency: number;
  q: number;
  /** Anstieg in s; kuerzer = knackiger */
  attack?: number;
}

function burstOn(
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
function punchOn(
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

export class AudioManager {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private readonly minigun = new WeaponAudio();
  private noiseBuffer: AudioBuffer | null = null;

  /** Bei der ersten Nutzer-Geste aufrufen. */
  public ensure(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }

    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;

    try {
      this.ctx = new Ctor();
    } catch {
      this.ctx = null;
      return;
    }

    // Kompressor: Bass-Punch und Knall sollen nicht uebersteuern
    const compressor = this.ctx.createDynamicsCompressor();
    compressor.threshold.value = -14;
    compressor.knee.value = 12;
    compressor.ratio.value = 5;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.18;

    const master = this.ctx.createGain();
    master.gain.value = 0.55;
    master.connect(compressor).connect(this.ctx.destination);
    this.master = master;

    this.minigun.ensure(this.ctx);
  }

  // --- Minigun ------------------------------------------------------------

  public setMotor(ratio: number, active: boolean): void {
    this.minigun.setMotor(ratio, active);
  }

  public hiss(): void {
    this.minigun.hiss();
  }

  // --- Maschinengewehr ----------------------------------------------------

  /**
   * Schuss des MGs: Bass-Punch, Knall, Verschluss-Klackern - und bei den
   * letzten Patronen das hellere Gurt-Klappern (siehe `renderLmgShot`).
   */
  public playLmgShot(lowAmmo = false): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;

    renderLmgShot(ctx, master, this.getNoiseBuffer(), lowAmmo, ctx.currentTime);
  }

  /** Nachladen des MGs: Deckel, Gurt-Rasseln, Deckel zu, Huelsen-Klimpern. */
  public playLmgReload(): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;

    renderLmgReload(ctx, master, this.getNoiseBuffer(), ctx.currentTime);
  }

  // --- Schuss -------------------------------------------------------------

  /** Schuss mit Bass-Punch (Pitch-Drop) und Knall. */
  public shot(weaponId: WeaponId, options?: { lowAmmo?: boolean }): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;

    // Das MG hat ein eigenes, dreilagiges Profil
    if (weaponId === 'lmg') {
      this.playLmgShot(options?.lowAmmo === true);
      return;
    }

    const profile = SHOTS[weaponId] ?? SHOTS.pistol;
    const now = ctx.currentTime;

    // Bass: Sinus faellt von bassStart auf bassEnd - das "Wummern" im Bauch
    const bass = ctx.createOscillator();
    bass.type = 'sine';
    bass.frequency.setValueAtTime(profile.bassStart, now);
    bass.frequency.exponentialRampToValueAtTime(
      Math.max(20, profile.bassEnd),
      now + profile.bassLength * 0.75
    );

    const bassGain = ctx.createGain();
    bassGain.gain.setValueAtTime(0.0001, now);
    bassGain.gain.exponentialRampToValueAtTime(profile.bassGain, now + 0.006);
    bassGain.gain.exponentialRampToValueAtTime(0.0001, now + profile.bassLength);

    bass.connect(bassGain).connect(master);
    bass.start(now);
    bass.stop(now + profile.bassLength + 0.02);

    // Knall: gefiltertes Rauschen
    this.noiseBurst(now, {
      gain: profile.noiseGain,
      duration: profile.noiseLength,
      filter: profile.noiseFilter,
      frequency: profile.noiseFrequency,
      q: profile.noiseFilter === 'bandpass' ? 1.2 : 0.7,
    });

    // metallischer Klick auf dem ersten Sample
    if (profile.clickGain > 0) {
      this.noiseBurst(now, {
        gain: profile.clickGain,
        duration: 0.02,
        filter: 'highpass',
        frequency: 3200,
        q: 0.9,
      });
    }
  }

  // --- Nachladen / Repetieren ---------------------------------------------

  /** Typisches Nachlade-Geraeusch der Waffe (metallisches Klacken usw.). */
  public reload(weaponId: WeaponId): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;

    if (weaponId === 'lmg') {
      this.playLmgReload();
      return;
    }

    const clicks = RELOADS[weaponId] ?? RELOADS.pistol;
    const now = ctx.currentTime;

    for (const click of clicks) {
      this.noiseBurst(now + click.at, {
        gain: click.gain,
        duration: click.length,
        filter: 'bandpass',
        frequency: click.frequency,
        q: click.q ?? 5,
      });
    }
  }

  /**
   * Trockenklick: zwei kurze, trockene Metallklicks ohne Bass.
   * Wird gespielt, wenn Magazin und Reserve leer sind.
   */
  public dryFire(): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;

    const now = ctx.currentTime;
    this.noiseBurst(now, {
      gain: 0.24,
      duration: 0.035,
      filter: 'highpass',
      frequency: 2800,
      q: 0.9,
    });
    this.noiseBurst(now + 0.07, {
      gain: 0.11,
      duration: 0.025,
      filter: 'bandpass',
      frequency: 1900,
      q: 5,
    });
  }

  // --- Treffer ------------------------------------------------------------

  /** Aufheben: heller Ton, je seltener desto hoeher und lauter. */
  public pickup(rarity: 'common' | 'rare' | 'epic' | 'legendary' = 'common'): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;

    const steps: Record<string, { frequency: number; gain: number }> = {
      common: { frequency: 620, gain: 0.12 },
      rare: { frequency: 820, gain: 0.14 },
      epic: { frequency: 1040, gain: 0.16 },
      legendary: { frequency: 1320, gain: 0.19 },
    };
    const step = steps[rarity] ?? steps.common!;
    const now = ctx.currentTime;

    // Zwei kurze Toene (Quinte) - klingt wie "aufgesammelt"
    for (const [index, ratio] of [1, 1.5].entries()) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(step.frequency * ratio, now + index * 0.06);

      const gain = ctx.createGain();
      const start = now + index * 0.06;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(step.gain, start + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.14);

      osc.connect(gain).connect(master);
      osc.start(start);
      osc.stop(start + 0.16);
    }
  }

  /** Truhe aufgeklappt: dumpfer Holzschlag plus metallisches Klirren. */
  public chestOpen(): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;

    const now = ctx.currentTime;

    const thud = ctx.createOscillator();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(120, now);
    thud.frequency.exponentialRampToValueAtTime(46, now + 0.22);

    const thudGain = ctx.createGain();
    thudGain.gain.setValueAtTime(0.0001, now);
    thudGain.gain.exponentialRampToValueAtTime(0.28, now + 0.008);
    thudGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);

    thud.connect(thudGain).connect(master);
    thud.start(now);
    thud.stop(now + 0.28);

    this.noiseBurst(now + 0.02, {
      gain: 0.18,
      duration: 0.18,
      filter: 'bandpass',
      frequency: 2600,
      q: 4,
    });
  }

  /** Hitmarker-Ton; bei einer Elimination zwei hohe Toene. */
  public hit(kill = false): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;

    const now = ctx.currentTime;
    const tones: Array<{ frequency: number; at: number; gain: number }> = kill
      ? [
          { frequency: 1500, at: 0, gain: 0.16 },
          { frequency: 2100, at: 0.05, gain: 0.18 },
        ]
      : [{ frequency: 1250, at: 0, gain: 0.14 }];

    for (const tone of tones) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(tone.frequency, now + tone.at);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now + tone.at);
      gain.gain.exponentialRampToValueAtTime(tone.gain, now + tone.at + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + tone.at + 0.08);

      osc.connect(gain).connect(master);
      osc.start(now + tone.at);
      osc.stop(now + tone.at + 0.1);
    }
  }

  public dispose(): void {
    this.minigun.dispose();
    this.master = null;
    void this.ctx?.close();
    this.ctx = null;
  }

  // --- Spezialangriffe (Taste Q) ------------------------------------------

  /**
   * 3D-Distanz-Abschwaechung.
   *
   * 0 m = 1, 9 m = 0,5, 36 m = 0,2. Der Server schickt keine Lautstaerke -
   * nur der Client weiss, wo seine Kamera steht.
   */
  private distanceGain(distanceMeters: number): number {
    return 1 / (1 + Math.max(0, distanceMeters) / 9);
  }

  /** Eine einzelne Stimme mit Pitch-Glide und Huellkurve. */
  private tone(
    at: number,
    options: {
      type: OscillatorType;
      from: number;
      to?: number;
      gain: number;
      duration: number;
      /** Zeit bis zum Ziel-Pitch (Standard: volle Dauer) */
      glide?: number;
    }
  ): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;

    const osc = ctx.createOscillator();
    osc.type = options.type;
    osc.frequency.setValueAtTime(Math.max(20, options.from), at);
    if (options.to !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(
        Math.max(20, options.to),
        at + Math.max(0.01, options.glide ?? options.duration)
      );
    }

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.001, options.gain), at + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + options.duration);

    osc.connect(gain).connect(master);
    osc.start(at);
    osc.stop(at + options.duration + 0.02);
  }

  /** Kurzer Bestaetigungs-Klick, wenn [Q] wieder bereit ist. */
  public skillReady(): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const now = ctx.currentTime;

    this.tone(now, { type: 'triangle', from: 1500, gain: 0.1, duration: 0.07 });
    this.tone(now + 0.09, { type: 'triangle', from: 2250, gain: 0.12, duration: 0.14 });
    this.noiseBurst(now, {
      gain: 0.06,
      duration: 0.02,
      filter: 'highpass',
      frequency: 4200,
      q: 0.9,
    });
  }

  /**
   * Ranger: Zielerfassung.
   *
   * Beep-Beep-Lock aus zwei Rechteck-Piepsern, danach das pfeifende Heulen
   * der drei herabstuermenden Raketen (Sinus 1900 -> 420 Hz).
   */
  public skillWarning(distance: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;

    const now = ctx.currentTime;
    const gain = this.distanceGain(distance);

    this.tone(now, { type: 'square', from: 1480, gain: 0.06 * gain, duration: 0.06 });
    this.tone(now + 0.14, { type: 'square', from: 1480, gain: 0.06 * gain, duration: 0.06 });
    this.tone(now + 0.3, { type: 'square', from: 2050, gain: 0.08 * gain, duration: 0.16 });

    this.tone(now + 0.28, {
      type: 'sine',
      from: 1900,
      to: 420,
      gain: 0.1 * gain,
      duration: 0.72,
      glide: 0.6,
    });
    this.noiseBurst(now + 0.3, {
      gain: 0.12 * gain,
      duration: 0.66,
      filter: 'bandpass',
      frequency: 1300,
      q: 2,
    });
  }

  /**
   * Ranger: ein Raketeneinschlag.
   *
   * Tiefe Sub-Bass-Explosion (90 -> 24 Hz), Knall und ein kurzes Grollen.
   * `index` staffelt die drei Einschlaege: der letzte sitzt am tiefsten.
   */
  public skillAirStrike(distance: number, index = 1): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;

    const now = ctx.currentTime;
    const gain = this.distanceGain(distance);
    const depth = index > 1 ? 0.88 : 1;

    this.tone(now, {
      type: 'sine',
      from: 90 * depth,
      to: 24,
      gain: 0.5 * gain,
      duration: 0.7,
      glide: 0.45,
    });
    this.noiseBurst(now, {
      gain: 0.32 * gain,
      duration: 0.26,
      filter: 'lowpass',
      frequency: 900,
      q: 0.7,
    });
    this.noiseBurst(now + 0.05, {
      gain: 0.18 * gain,
      duration: 0.55,
      filter: 'lowpass',
      frequency: 220,
      q: 0.6,
    });
  }

  /**
   * Cyber: Klingen-Ziehen und drei Luft-Zischer.
   *
   * Das "Sching!" ist ein hartes Hochpass-Rauschen mit nachfallendem
   * Dreieckston; die drei Whooshes sitzen 55 ms auseinander und steigen an -
   * sie klingen wie ein Faecher, nicht wie ein einzelner Wurf.
   */
  public skillShuriken(distance: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;

    const now = ctx.currentTime;
    const gain = this.distanceGain(distance);

    this.noiseBurst(now, {
      gain: 0.28 * gain,
      duration: 0.12,
      filter: 'highpass',
      frequency: 3600,
      q: 1.4,
    });
    this.tone(now, { type: 'triangle', from: 2600, to: 1500, gain: 0.12 * gain, duration: 0.28 });

    for (let index = 0; index < 3; index += 1) {
      const at = now + 0.03 + index * 0.055;
      this.noiseBurst(at, {
        gain: 0.16 * gain,
        duration: 0.12,
        filter: 'bandpass',
        frequency: 3200 + index * 700,
        q: 1.6,
      });
      this.tone(at, {
        type: 'sine',
        from: 2600 + index * 320,
        to: 900,
        gain: 0.05 * gain,
        duration: 0.1,
      });
    }
  }

  /** Cyber: elektrisches Funken-Knacken beim Treffer. */
  public skillShurikenHit(distance: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;

    const now = ctx.currentTime;
    const gain = this.distanceGain(distance);

    for (let spark = 0; spark < 5; spark += 1) {
      this.noiseBurst(now + spark * 0.02, {
        gain: 0.1 * gain,
        duration: 0.03,
        filter: 'highpass',
        frequency: 4200 + Math.random() * 2000,
        q: 2,
      });
    }
    this.tone(now, { type: 'square', from: 1800, to: 600, gain: 0.06 * gain, duration: 0.08 });
  }

  /**
   * Heavy: Aufladen und Donnerschlag.
   *
   * Ein tiefes mechanisches Brummen (Saegezahn 58 -> 120 Hz) leitet den
   * Einschlag ein, dann folgt der massive Sub-Bass-Donner (90 -> 24 Hz) mit
   * rollendem Erdbeben-Grollen und krachendem Gesteins-Bersten.
   */
  public skillSlam(distance: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;

    const now = ctx.currentTime;
    const gain = this.distanceGain(distance);

    this.tone(now, { type: 'sawtooth', from: 58, to: 120, gain: 0.16 * gain, duration: 0.22 });
    this.noiseBurst(now, {
      gain: 0.1 * gain,
      duration: 0.22,
      filter: 'lowpass',
      frequency: 400,
      q: 0.8,
    });

    this.tone(now + 0.2, {
      type: 'sine',
      from: 90,
      to: 24,
      gain: 0.62 * gain,
      duration: 0.9,
      glide: 0.6,
    });
    this.noiseBurst(now + 0.2, {
      gain: 0.4 * gain,
      duration: 0.32,
      filter: 'lowpass',
      frequency: 800,
      q: 0.6,
    });
    this.noiseBurst(now + 0.32, {
      gain: 0.24 * gain,
      duration: 1.2,
      filter: 'lowpass',
      frequency: 160,
      q: 0.5,
    });

    for (let rock = 0; rock < 6; rock += 1) {
      this.noiseBurst(now + 0.24 + rock * 0.05, {
        gain: 0.1 * gain,
        duration: 0.06,
        filter: 'bandpass',
        frequency: 2200 + Math.random() * 1500,
        q: 3,
      });
    }
  }

  /**
   * Scout: Kondensator-Fiepen, Ionen-Knall und Hochspannungs-Brutzeln.
   *
   * Das Fiepen ist absichtlich nur 0,1 s lang - der Strahl ist sofort da.
   */
  public skillEmp(distance: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;

    const now = ctx.currentTime;
    const gain = this.distanceGain(distance);

    this.tone(now, { type: 'sine', from: 1800, to: 4600, gain: 0.09 * gain, duration: 0.1 });
    this.noiseBurst(now + 0.09, {
      gain: 0.34 * gain,
      duration: 0.09,
      filter: 'highpass',
      frequency: 2600,
      q: 1.1,
    });
    this.tone(now + 0.09, {
      type: 'sawtooth',
      from: 900,
      to: 120,
      gain: 0.22 * gain,
      duration: 0.26,
    });

    for (let crackle = 0; crackle < 7; crackle += 1) {
      this.noiseBurst(now + 0.14 + crackle * 0.045, {
        gain: 0.09 * gain,
        duration: 0.04,
        filter: 'bandpass',
        frequency: 5200 + Math.random() * 2500,
        q: 6,
      });
    }
  }

  // --- Bausteine ----------------------------------------------------------

  private noiseBurst(
    at: number,
    options: {
      gain: number;
      duration: number;
      filter: BiquadFilterType;
      frequency: number;
      q: number;
    }
  ): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;

    burstOn(ctx, master, this.getNoiseBuffer(), at, options);
  }

  /** Ein Rauschpuffer fuer alle Klaenge (1 s, weiss). */
  private getNoiseBuffer(): AudioBuffer {
    const ctx = this.ctx;
    if (!ctx) throw new Error('AudioContext fehlt');
    if (this.noiseBuffer) return this.noiseBuffer;

    const samples = Math.floor(ctx.sampleRate * 1);
    const buffer = ctx.createBuffer(1, samples, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let index = 0; index < samples; index += 1) {
      data[index] = Math.random() * 2 - 1;
    }

    this.noiseBuffer = buffer;
    return buffer;
  }
}
