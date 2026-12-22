import { SkillAudio } from './SkillAudio.ts';
import type { WeaponId } from '@arena/shared/weapons/WeaponTypes';

import { FlamethrowerAudio } from './FlamethrowerAudio.ts';
import { UiAudio } from './UiAudio.ts';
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

import {
  LMG_LOW_AMMO,
  RELOADS,
  SHOTS,
  burstOn,
  punchOn,
  renderLmgReload,
  renderLmgShot,
  type BurstOptions,
  type Click,
  type ShotProfile,
} from './WeaponSynth.ts';

export { LMG_LOW_AMMO } from './WeaponSynth.ts';

export class AudioManager {
  public ctx: AudioContext | null = null;
  public master: GainNode | null = null;
  private readonly minigun = new WeaponAudio();
  /** Gasbrenner-Rauschen, Zuendung und Kartuschen-Zischen */
  private readonly flame = new FlamethrowerAudio();
  private readonly ui = new UiAudio(this);
  public noiseBuffer: AudioBuffer | null = null;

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
    this.flame.ensure(this.ctx, master, this.getNoiseBuffer());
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

    // Der Flammenwerfer klingt als Dauerrauschen (startFlameLoop) - ein
    // Knall je 80-ms-Takt waere nur ein Prasseln.
    if (weaponId === 'flamethrower') return;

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

    if (weaponId === 'flamethrower') {
      this.flame.reload();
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
    this.ui.pickup(rarity);
  }

  /** Truhe aufgeklappt (Holzschlag plus Metallklirren, siehe UiAudio). */
  public chestOpen(): void {
    this.ui.chestOpen();
  }

  /** Hitmarker-Ton; bei einer Elimination zwei hohe Toene. */
  public hit(kill = false): void {
    this.ui.hit(kill);
  }

  // --- Flammenwerfer ------------------------------------------------------

  /** Fauchen an: gehaltener Abzug, Dauerrauschen mit tiefem Grollen. */
  public startFlameLoop(): void {
    this.flame.setRoaring(true);
  }

  /** Fauchen aus (Abzug losgelassen, Waffe gewechselt, leer). */
  public stopFlameLoop(): void {
    this.flame.setRoaring(false);
  }

  /** Zuend-Tupfer beim ersten Stoss. */
  public igniteFlame(): void {
    this.flame.ignite();
  }

  /** Kartuschenwechsel: Zischen und Druckablass. */
  public flameReload(): void {
    this.flame.reload();
  }

  public dispose(): void {
    this.flame.dispose();
    this.minigun.dispose();
    this.master = null;
    void this.ctx?.close();
    this.ctx = null;
  }

  // --- Spezialangriffe (Taste Q) ------------------------------------------
  /** Rauschpuffer fuer alle Klaenge (delegiert an SkillAudio). */
  public getNoiseBuffer(): AudioBuffer {
    return this.skillAudio.getNoiseBuffer();
  }

  /** Kurzer Rausch-Burst (delegiert an SkillAudio). */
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
    this.skillAudio.noiseBurst(at, options);
  }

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

  private readonly skillAudio = new SkillAudio(this);

  /** Delegiert an SkillAudio. */
  public skillReady(): void {
    this.skillAudio.skillReady();
  }

  /** Delegiert an SkillAudio. */
  public skillWarning(distance: number): void {
    this.skillAudio.skillWarning(distance);
  }

  /** Delegiert an SkillAudio. */
  public skillAirStrike(distance: number, index = 1): void {
    this.skillAudio.skillAirStrike(distance, index);
  }

  /** Delegiert an SkillAudio. */
  public skillShuriken(distance: number): void {
    this.skillAudio.skillShuriken(distance);
  }

  /** Delegiert an SkillAudio. */
  public skillShurikenHit(distance: number): void {
    this.skillAudio.skillShurikenHit(distance);
  }

  /** Delegiert an SkillAudio. */
  public skillSlam(distance: number): void {
    this.skillAudio.skillSlam(distance);
  }

  /** Delegiert an SkillAudio. */
  public skillEmp(distance: number): void {
    this.skillAudio.skillEmp(distance);
  }
}
