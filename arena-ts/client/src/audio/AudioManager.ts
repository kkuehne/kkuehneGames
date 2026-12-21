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

  // --- Schuss -------------------------------------------------------------

  /** Schuss mit Bass-Punch (Pitch-Drop) und Knall. */
  public shot(weaponId: WeaponId): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;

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

    const source = ctx.createBufferSource();
    source.buffer = this.getNoiseBuffer();

    const filter = ctx.createBiquadFilter();
    filter.type = options.filter;
    filter.frequency.value = options.frequency;
    filter.Q.value = options.q;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.001, options.gain), at + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + options.duration);

    source.connect(filter).connect(gain).connect(master);
    source.start(at);
    source.stop(at + options.duration + 0.02);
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
