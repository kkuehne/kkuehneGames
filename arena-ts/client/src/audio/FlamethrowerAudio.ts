/**
 * FlamethrowerAudio - Gasbrenner, Zuendung und Kartuschen-Zischen.
 *
 * Der Klang ist kein Schuss, sondern ein Dauerzustand: solange der Abzug
 * gehalten wird, rauscht Gas durch die Duese, darunter grollt der Druck.
 * Deshalb laeuft ein Loop, dessen Gain hoch- und runtergefahren wird -
 * 12,5 Einzelknalle pro Sekunde waeren nur ein Prasseln.
 *
 * Alles wird aus Rauschen und zwei Oszillatoren gebaut; keine Audiodatei.
 */
export class FlamethrowerAudio {
  private ctx: AudioContext | null = null;
  private destination: AudioNode | null = null;
  private noise: AudioBuffer | null = null;

  private source: AudioBufferSourceNode | null = null;
  private gasGain: GainNode | null = null;
  private rumbleOsc: OscillatorNode | null = null;
  private rumbleGain: GainNode | null = null;
  private roaring = false;

  /** Einmalig aufbauen; danach nur noch Gain fahren. */
  public ensure(ctx: AudioContext, destination: AudioNode, noise: AudioBuffer): void {
    if (this.ctx === ctx && this.source) return;
    this.dispose();

    this.ctx = ctx;
    this.destination = destination;
    this.noise = noise;

    // Rauschen als Loop durch einen Bandpass: das "Fauchen" des Gases
    const source = ctx.createBufferSource();
    source.buffer = noise;
    source.loop = true;

    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 900;
    band.Q.value = 0.55;

    const low = ctx.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.value = 2600;
    low.Q.value = 0.4;

    const gasGain = ctx.createGain();
    gasGain.gain.value = 0.0001;

    source.connect(band).connect(low).connect(gasGain).connect(destination);
    source.start();

    // Tiefes Grollen unter dem Rauschen (Druck im Tank)
    const rumble = ctx.createOscillator();
    rumble.type = 'sawtooth';
    rumble.frequency.value = 54;

    const rumbleFilter = ctx.createBiquadFilter();
    rumbleFilter.type = 'lowpass';
    rumbleFilter.frequency.value = 180;

    const rumbleGain = ctx.createGain();
    rumbleGain.gain.value = 0.0001;

    rumble.connect(rumbleFilter).connect(rumbleGain).connect(destination);
    rumble.start();

    this.source = source;
    this.gasGain = gasGain;
    this.rumbleOsc = rumble;
    this.rumbleGain = rumbleGain;
  }

  /** Fauchen an/aus - weich, damit kein Klicken entsteht. */
  public setRoaring(active: boolean): void {
    if (!this.ctx || !this.gasGain || !this.rumbleGain) return;
    if (this.roaring === active) return;
    this.roaring = active;

    const now = this.ctx.currentTime;
    const level = active ? 0.2 : 0.0001;
    const rumble = active ? 0.055 : 0.0001;

    this.gasGain.gain.cancelScheduledValues(now);
    this.gasGain.gain.setValueAtTime(Math.max(0.0001, this.gasGain.gain.value), now);
    this.gasGain.gain.exponentialRampToValueAtTime(level, now + (active ? 0.06 : 0.14));

    this.rumbleGain.gain.cancelScheduledValues(now);
    this.rumbleGain.gain.setValueAtTime(Math.max(0.0001, this.rumbleGain.gain.value), now);
    this.rumbleGain.gain.exponentialRampToValueAtTime(rumble, now + (active ? 0.08 : 0.18));
  }

  /**
   * Zuendung: kurzer Druckstoss und ein heller Funke, danach laeuft das
   * Fauchen. Der Funke ist absichtlich kurz - die Flamme ist schon da.
   */
  public ignite(): void {
    const ctx = this.ctx;
    const destination = this.destination;
    const noise = this.noise;
    if (!ctx || !destination || !noise) return;

    const now = ctx.currentTime;

    // Druckstoss (Bass)
    const punch = ctx.createOscillator();
    punch.type = 'sine';
    punch.frequency.setValueAtTime(220, now);
    punch.frequency.exponentialRampToValueAtTime(80, now + 0.1);

    const punchGain = ctx.createGain();
    punchGain.gain.setValueAtTime(0.0001, now);
    punchGain.gain.exponentialRampToValueAtTime(0.2, now + 0.006);
    punchGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);

    punch.connect(punchGain).connect(destination);
    punch.start(now);
    punch.stop(now + 0.16);

    // Funke: sehr kurzes, helles Rauschen
    const spark = ctx.createBufferSource();
    spark.buffer = noise;

    const sparkFilter = ctx.createBiquadFilter();
    sparkFilter.type = 'highpass';
    sparkFilter.frequency.value = 3200;

    const sparkGain = ctx.createGain();
    sparkGain.gain.setValueAtTime(0.0001, now);
    sparkGain.gain.exponentialRampToValueAtTime(0.22, now + 0.004);
    sparkGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);

    spark.connect(sparkFilter).connect(sparkGain).connect(destination);
    spark.start(now);
    spark.stop(now + 0.11);
  }

  /**
   * Kartuschenwechsel: Druck entweicht (Zischen), dann setzt die neue
   * Kartusche mit einem satten Klicken auf. Das Rauschen laeuft 0,9 s und
   * faellt dabei ab - wie aus einer undichten Verschraubung.
   */
  public reload(): void {
    const ctx = this.ctx;
    const destination = this.destination;
    const noise = this.noise;
    if (!ctx || !destination || !noise) return;

    const now = ctx.currentTime;

    const hiss = ctx.createBufferSource();
    hiss.buffer = noise;

    const hissFilter = ctx.createBiquadFilter();
    hissFilter.type = 'bandpass';
    hissFilter.frequency.setValueAtTime(4200, now);
    hissFilter.frequency.exponentialRampToValueAtTime(1800, now + 0.8);
    hissFilter.Q.value = 1.6;

    const hissGain = ctx.createGain();
    hissGain.gain.setValueAtTime(0.0001, now);
    hissGain.gain.exponentialRampToValueAtTime(0.16, now + 0.05);
    hissGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.9);

    hiss.connect(hissFilter).connect(hissGain).connect(destination);
    hiss.start(now);
    hiss.stop(now + 0.95);

    // Neue Kartusche aufsetzen: kurzer Bass-Thunk plus Messingklick
    const thunkAt = now + 1.55;
    const thunk = ctx.createOscillator();
    thunk.type = 'sine';
    thunk.frequency.setValueAtTime(150, thunkAt);
    thunk.frequency.exponentialRampToValueAtTime(70, thunkAt + 0.08);

    const thunkGain = ctx.createGain();
    thunkGain.gain.setValueAtTime(0.0001, thunkAt);
    thunkGain.gain.exponentialRampToValueAtTime(0.22, thunkAt + 0.006);
    thunkGain.gain.exponentialRampToValueAtTime(0.0001, thunkAt + 0.12);

    thunk.connect(thunkGain).connect(destination);
    thunk.start(thunkAt);
    thunk.stop(thunkAt + 0.14);
  }

  public dispose(): void {
    this.roaring = false;
    try {
      this.source?.stop();
    } catch {
      // schon gestoppt
    }
    try {
      this.rumbleOsc?.stop();
    } catch {
      // schon gestoppt
    }
    this.source = null;
    this.gasGain = null;
    this.rumbleOsc = null;
    this.rumbleGain = null;
    this.ctx = null;
    this.destination = null;
  }
}
