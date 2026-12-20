/**
 * WeaponAudio - Web-Audio fuer die Minigun.
 *
 * Der Motor ist ein Sawtooth-Oszillator durch einen Tiefpass; seine Frequenz
 * steigt proportional zur Drehzahl. Beim Ueberhitzen zischt es kurz (Rauschen
 * durch einen Hochpass). Der AudioContext wird erst bei einer echten
 * Nutzer-Geste erzeugt (Browser-Autoplay-Regel).
 */
export class WeaponAudio {
  private ctx: AudioContext | null;
  private motorOsc: OscillatorNode | null = null;
  private motorGain: GainNode | null = null;

  /**
   * `sharedContext` erlaubt es dem AudioManager, den einen AudioContext der
   * Seite weiterzugeben - zwei Contexts wuerden nur Latenz und Arbeit kosten.
   */
  constructor(sharedContext: AudioContext | null = null) {
    this.ctx = sharedContext;
  }

  /** Bei der ersten Geste aufrufen (Klick/Pointer Lock). */
  public ensure(external?: AudioContext): void {
    if (external) {
      this.ctx = external;
      return;
    }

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
    }
  }

  /** Motordrehzahl setzen: 0 = aus, 1 = voller Anlauf. */
  public setMotor(ratio: number, active: boolean): void {
    if (!this.ctx) return;
    const value = Math.max(0, Math.min(1, ratio));

    if (!active) {
      this.motorGain?.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
      return;
    }

    if (!this.motorOsc) this.createMotor();
    if (!this.motorOsc || !this.motorGain) return;

    const frequency = 55 + value * 165;
    this.motorOsc.frequency.setTargetAtTime(frequency, this.ctx.currentTime, 0.05);
    this.motorGain.gain.setTargetAtTime(0.015 + value * 0.03, this.ctx.currentTime, 0.08);
  }

  /** Kurzes Zischen beim Ueberhitzen. */
  public hiss(): void {
    const ctx = this.ctx;
    if (!ctx) return;

    const duration = 0.55;
    const samples = Math.floor(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(1, samples, ctx.sampleRate);
    const data = buffer.getChannelData(0);

    for (let index = 0; index < samples; index += 1) {
      const fade = 1 - index / samples;
      data[index] = (Math.random() * 2 - 1) * fade;
    }

    const source = ctx.createBufferSource();
    source.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 2400;

    const gain = ctx.createGain();
    gain.gain.value = 0.09;

    source.connect(filter).connect(gain).connect(ctx.destination);
    source.start();
    source.stop(ctx.currentTime + duration);
  }

  public dispose(): void {
    try {
      this.motorOsc?.stop();
    } catch {
      /* schon gestoppt */
    }
    this.motorOsc = null;
    this.motorGain = null;
    void this.ctx?.close();
    this.ctx = null;
  }

  private createMotor(): void {
    const ctx = this.ctx;
    if (!ctx) return;

    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = 55;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 900;
    filter.Q.value = 0.7;

    const gain = ctx.createGain();
    gain.gain.value = 0;

    osc.connect(filter).connect(gain).connect(ctx.destination);
    osc.start();

    this.motorOsc = osc;
    this.motorGain = gain;
  }
}
