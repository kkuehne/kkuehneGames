import type { AudioManager } from './AudioManager.ts';

/**
 * UiAudio - Aufheben, Truhe und Treffer.
 *
 * Aus AudioManager.ts ausgelagert (AGENTS.md §2). Die Klaenge gehoeren nicht
 * zu einer Waffe, sondern zur Oberflaeche und zum Treffer-Feedback; sie
 * benutzen Context, Master und Rauschpuffer des Managers.
 */
export class UiAudio {
  constructor(private readonly audio: AudioManager) {}

  public pickup(rarity: 'common' | 'rare' | 'epic' | 'legendary' = 'common'): void {
    const ctx = this.audio.ctx;
    const master = this.audio.master;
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
    const ctx = this.audio.ctx;
    const master = this.audio.master;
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

    this.audio.noiseBurst(now + 0.02, {
      gain: 0.18,
      duration: 0.18,
      filter: 'bandpass',
      frequency: 2600,
      q: 4,
    });
  }

  /** Hitmarker-Ton; bei einer Elimination zwei hohe Toene. */
  public hit(kill = false): void {
    const ctx = this.audio.ctx;
    const master = this.audio.master;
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

}
