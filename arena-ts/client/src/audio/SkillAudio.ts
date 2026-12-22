import { burstOn } from './WeaponSynth.ts';
import type { AudioManager } from './AudioManager.ts';

/**
 * SkillAudio - Klaenge der Spezialangriffe (Q).
 *
 * Aus AudioManager ausgelagert (reines Refactoring, gleiche Synthese): jeder
 * Ton wird aus Oszillatoren und Rauschen zur Laufzeit gebaut, keine Assets.
 */
export class SkillAudio {
  constructor(private readonly audio: AudioManager) {}

  /**
   * 3D-Distanz-Abschwaechung.
   *
   * 0 m = 1, 9 m = 0,5, 36 m = 0,2. Der Server schickt keine Lautstaerke -
   * nur der Client weiss, wo seine Kamera steht.
   */
  public distanceGain(distanceMeters: number): number {
    return 1 / (1 + Math.max(0, distanceMeters) / 9);
  }

  /** Eine einzelne Stimme mit Pitch-Glide und Huellkurve. */
  public tone(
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
    const ctx = this.audio.ctx;
    const master = this.audio.master;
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
    const ctx = this.audio.ctx;
    if (!ctx || !this.audio.master) return;
    const now = ctx.currentTime;

    this.audio.tone(now, { type: 'triangle', from: 1500, gain: 0.1, duration: 0.07 });
    this.audio.tone(now + 0.09, { type: 'triangle', from: 2250, gain: 0.12, duration: 0.14 });
    this.audio.noiseBurst(now, {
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
    const ctx = this.audio.ctx;
    if (!ctx || !this.audio.master) return;

    const now = ctx.currentTime;
    const gain = this.audio.distanceGain(distance);

    this.audio.tone(now, { type: 'square', from: 1480, gain: 0.06 * gain, duration: 0.06 });
    this.audio.tone(now + 0.14, { type: 'square', from: 1480, gain: 0.06 * gain, duration: 0.06 });
    this.audio.tone(now + 0.3, { type: 'square', from: 2050, gain: 0.08 * gain, duration: 0.16 });

    this.audio.tone(now + 0.28, {
      type: 'sine',
      from: 1900,
      to: 420,
      gain: 0.1 * gain,
      duration: 0.72,
      glide: 0.6,
    });
    this.audio.noiseBurst(now + 0.3, {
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
    const ctx = this.audio.ctx;
    if (!ctx || !this.audio.master) return;

    const now = ctx.currentTime;
    const gain = this.audio.distanceGain(distance);
    const depth = index > 1 ? 0.88 : 1;

    this.audio.tone(now, {
      type: 'sine',
      from: 90 * depth,
      to: 24,
      gain: 0.5 * gain,
      duration: 0.7,
      glide: 0.45,
    });
    this.audio.noiseBurst(now, {
      gain: 0.32 * gain,
      duration: 0.26,
      filter: 'lowpass',
      frequency: 900,
      q: 0.7,
    });
    this.audio.noiseBurst(now + 0.05, {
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
    const ctx = this.audio.ctx;
    if (!ctx || !this.audio.master) return;

    const now = ctx.currentTime;
    const gain = this.audio.distanceGain(distance);

    this.audio.noiseBurst(now, {
      gain: 0.28 * gain,
      duration: 0.12,
      filter: 'highpass',
      frequency: 3600,
      q: 1.4,
    });
    this.audio.tone(now, { type: 'triangle', from: 2600, to: 1500, gain: 0.12 * gain, duration: 0.28 });

    for (let index = 0; index < 3; index += 1) {
      const at = now + 0.03 + index * 0.055;
      this.audio.noiseBurst(at, {
        gain: 0.16 * gain,
        duration: 0.12,
        filter: 'bandpass',
        frequency: 3200 + index * 700,
        q: 1.6,
      });
      this.audio.tone(at, {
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
    const ctx = this.audio.ctx;
    if (!ctx || !this.audio.master) return;

    const now = ctx.currentTime;
    const gain = this.audio.distanceGain(distance);

    for (let spark = 0; spark < 5; spark += 1) {
      this.audio.noiseBurst(now + spark * 0.02, {
        gain: 0.1 * gain,
        duration: 0.03,
        filter: 'highpass',
        frequency: 4200 + Math.random() * 2000,
        q: 2,
      });
    }
    this.audio.tone(now, { type: 'square', from: 1800, to: 600, gain: 0.06 * gain, duration: 0.08 });
  }

  /**
   * Heavy: Aufladen und Donnerschlag.
   *
   * Ein tiefes mechanisches Brummen (Saegezahn 58 -> 120 Hz) leitet den
   * Einschlag ein, dann folgt der massive Sub-Bass-Donner (90 -> 24 Hz) mit
   * rollendem Erdbeben-Grollen und krachendem Gesteins-Bersten.
   */
  public skillSlam(distance: number): void {
    const ctx = this.audio.ctx;
    if (!ctx || !this.audio.master) return;

    const now = ctx.currentTime;
    const gain = this.audio.distanceGain(distance);

    this.audio.tone(now, { type: 'sawtooth', from: 58, to: 120, gain: 0.16 * gain, duration: 0.22 });
    this.audio.noiseBurst(now, {
      gain: 0.1 * gain,
      duration: 0.22,
      filter: 'lowpass',
      frequency: 400,
      q: 0.8,
    });

    this.audio.tone(now + 0.2, {
      type: 'sine',
      from: 90,
      to: 24,
      gain: 0.62 * gain,
      duration: 0.9,
      glide: 0.6,
    });
    this.audio.noiseBurst(now + 0.2, {
      gain: 0.4 * gain,
      duration: 0.32,
      filter: 'lowpass',
      frequency: 800,
      q: 0.6,
    });
    this.audio.noiseBurst(now + 0.32, {
      gain: 0.24 * gain,
      duration: 1.2,
      filter: 'lowpass',
      frequency: 160,
      q: 0.5,
    });

    for (let rock = 0; rock < 6; rock += 1) {
      this.audio.noiseBurst(now + 0.24 + rock * 0.05, {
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
    const ctx = this.audio.ctx;
    if (!ctx || !this.audio.master) return;

    const now = ctx.currentTime;
    const gain = this.audio.distanceGain(distance);

    this.audio.tone(now, { type: 'sine', from: 1800, to: 4600, gain: 0.09 * gain, duration: 0.1 });
    this.audio.noiseBurst(now + 0.09, {
      gain: 0.34 * gain,
      duration: 0.09,
      filter: 'highpass',
      frequency: 2600,
      q: 1.1,
    });
    this.audio.tone(now + 0.09, {
      type: 'sawtooth',
      from: 900,
      to: 120,
      gain: 0.22 * gain,
      duration: 0.26,
    });

    for (let crackle = 0; crackle < 7; crackle += 1) {
      this.audio.noiseBurst(now + 0.14 + crackle * 0.045, {
        gain: 0.09 * gain,
        duration: 0.04,
        filter: 'bandpass',
        frequency: 5200 + Math.random() * 2500,
        q: 6,
      });
    }
  }

  // --- Bausteine ----------------------------------------------------------

  public noiseBurst(
    at: number,
    options: {
      gain: number;
      duration: number;
      filter: BiquadFilterType;
      frequency: number;
      q: number;
    }
  ): void {
    const ctx = this.audio.ctx;
    const master = this.audio.master;
    if (!ctx || !master) return;

    burstOn(ctx, master, this.audio.getNoiseBuffer(), at, options);
  }

  /** Ein Rauschpuffer fuer alle Klaenge (1 s, weiss). */
  public getNoiseBuffer(): AudioBuffer {
    const ctx = this.audio.ctx;
    if (!ctx) throw new Error('AudioContext fehlt');
    if (this.audio.noiseBuffer) return this.audio.noiseBuffer;

    const samples = Math.floor(ctx.sampleRate * 1);
    const buffer = ctx.createBuffer(1, samples, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let index = 0; index < samples; index += 1) {
      data[index] = Math.random() * 2 - 1;
    }

    this.audio.noiseBuffer = buffer;
    return buffer;
  }
}
