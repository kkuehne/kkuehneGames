import * as THREE from 'three';

import { CAMERA, PLAYER } from '@arena/shared/config/GameConfig';
import { isExhausted, isHeavyWeapon } from '@arena/shared/movement/Endurance';
import { WEAPON_MOUNT } from '@arena/shared/weapons/WeaponMount';
import {
  DEFAULT_WEAPON_ID,
  getWeaponStats,
  isWeaponId,
  type WeaponId,
} from '@arena/shared/weapons/WeaponTypes';

import { LMG_LOW_AMMO } from '../audio/AudioManager.ts';
import { muzzleFlashColor, muzzleLightPeak } from './WeaponMeshFactory.ts';

import type { GameApp } from '../core/GameApp.ts';

/**
 * LocalCombat - Abzug, Schuesse und Muendungsfeuer der eigenen Waffe.
 *
 * Feuerrate, Automatik und Minigun-Anlauf liegen hier; wann wirklich ein Schuss
 * faellt, entscheidet der Server. Dazu Muendungsblitz, Rueckstoss-Faktor,
 * Nachlade-Anfrage und der sichtbare Anlauf des Laufbuendels.
 *
 * Aus GameApp ausgelagert: gleiche Logik, gleicher Aufruf pro Frame.
 */
export class LocalCombat {
  /** Letzter Schuss je Waffe - sonst blockiert die Sniper den Raketenstart */
  public readonly lastShotAt = new Map<WeaponId, number>();

  /** Shift waermt das Laufbuendel vor (Minigun) */
  public spinHeld = false;

  /** Drehwinkel und -tempo des Minigun-Laufbuendels */
  public spinAngle = 0;
  public spinSpeed = 0;
  /** Laeuft gerade das Gasbrenner-Rauschen? */
  private flameSound = false;
  /** Letzter Feuerstoss - die Zuendung kommt nur nach einer Pause */
  private lastFlameShotAt = 0;

  constructor(private readonly app: GameApp) {}

  public shoot = (): void => {
    const network = this.app.network;
    if (!network) return;

    const me = network.state?.players.get(network.sessionId);
    if (!me || !me.alive) return;
    // Siegerehrung: Waffen schweigen bis zur neuen Welt.
    if (network.state?.matchPhase === 'ended') return;
    // Leere Hand (alle Waffen abgelegt): kein Schuss, kein Muendungsfeuer
    if (!isWeaponId(me.currentWeaponId)) return;

    // Feuerrate kommt aus der Waffenkonfiguration (der Server prueft zusaetzlich)
    const weaponId: WeaponId = isWeaponId(me.currentWeaponId) ? me.currentWeaponId : DEFAULT_WEAPON_ID;
    const stats = getWeaponStats(weaponId);

    const now = performance.now();
    const lastShot = this.lastShotAt.get(weaponId) ?? 0;
    if (now - lastShot < stats.fireRateMs) return;
    this.lastShotAt.set(weaponId, now);

    const cameraDirection = new THREE.Vector3();
    this.app.camera.getWorldDirection(cameraDirection);

    const origin = new THREE.Vector3(
      this.app.body.position.x,
      this.app.body.position.y + (this.app.firstPerson ? CAMERA.firstPerson.eyeHeight : PLAYER.eyeHeight),
      this.app.body.position.z
    );
    const aimPoint = this.app.camera.position.clone().add(cameraDirection.multiplyScalar(70));
    const direction = aimPoint.sub(origin).normalize();

    const needsReload =
      !stats.infiniteAmmo && me.ammo <= 0;

    // Der Server entscheidet, ob die Sniper mit Hüftschuss-Streuung fliegt
    network.sendShoot(origin, direction, this.app.weaponViewSync.scoped);

    // Leeres Magazin: Der Server startet das Nachladen oder meldet einen
    // Trockenklick - kein Schussgeräusch, kein Mündungsfeuer.
    if (needsReload) return;

    this.app.camera3d.onShot(weaponId, stats.recoilKick, this.recoilMultiplier(weaponId));
    this.app.juice.onShot(weaponId);
    // MG: die letzten Patronen bekommen ein helleres Gurt-Klappern dazu
    this.app.audio.shot(weaponId, {
      lowAmmo: weaponId === 'lmg' && me.ammo <= LMG_LOW_AMMO,
    });
    this.flashMuzzle(weaponId);
    if (weaponId === 'flamethrower') this.lastFlameShotAt = now;
  };

  /**
   * Rueckstoss-Multiplikator: das LMG liegt mit Zweibein deutlich ruhiger
   * (-65 %). Ausgepowerte schwere Waffen schlagen dagegen staerker zurueck.
   */
  public recoilMultiplier(weaponId: WeaponId): number {
    const supported = this.app.isProne || this.app.weaponViewSync.weaponMounted;
    const me = this.app.network?.state?.players.get(this.app.network?.sessionId ?? '');
    if (weaponId === 'lmg' && supported) return WEAPON_MOUNT.recoilMultiplier;
    if (isHeavyWeapon(weaponId) && !supported && isExhausted(me?.endurance ?? 100)) {
      return WEAPON_MOUNT.exhaustedSpreadMultiplier * 0.7;
    }
    return 1;
  }

  /**
   * Muendungsfeuer und Lichtblitz am Lauf.
   *
   * In der Egoansicht sitzt das Modell an der Kamera, in der third-Person-
   * Ansicht an der eigenen Figur - beide werden bedient, sichtbar ist immer
   * nur eines.
   */
  public flashMuzzle(weaponId: WeaponId): void {
    // Nur das sichtbare Modell animieren: in der Egoansicht das Kamera-Modell,
    // in der third-Person-Ansicht das Modell an der eigenen Figur. Beide
    // gleichzeitig zu triggern erzeugte ein zweites Muendungsfeuer im Bild.
    const attachment = this.app.firstPerson
      ? this.app.viewWeapon
      : this.app.localEntity?.weapon ?? this.app.viewWeapon;

    attachment.onShot();
    if (getWeaponStats(weaponId).melee) return;
    const point = attachment.muzzleWorldPosition(new THREE.Vector3());

    // Flammenwerfer: Feuerstrom in Blickrichtung, Zuendung nur nach Pause
    if (weaponId === 'flamethrower') {
      const direction = new THREE.Vector3();
      this.app.camera.getWorldDirection(direction);
      this.app.vfx.flameJet(point, direction);
      const now = performance.now();
      if (now - this.lastFlameShotAt > 260) {
        this.app.audio.igniteFlame();
        this.lastFlameShotAt = now;
      }
      return;
    }

    // MG: sternfoermiges Feuer am Modell, dazu Gasblitze und warmes Licht
    if (weaponId === 'lmg') {
      const direction = new THREE.Vector3();
      this.app.camera.getWorldDirection(direction);
      this.app.vfx.lmgMuzzleBlast(point, direction);
      return;
    }

    this.app.vfx.muzzleFlash(point, muzzleFlashColor(weaponId), muzzleLightPeak(weaponId));
  }

  public reload = (): void => {
    this.app.network?.sendReload();
  };

  /**
   * Dauerfeuer und Minigun-Anlauf.
   *
   * Bei automatischen Waffen wird im Feuerrhythmus geschossen, solange der
   * Abzug gehalten ist. Das Laufbuendel dreht sichtbar hoch; wann wirklich ein
   * Schuss faellt (Anlaufzeit, Munition, Feuerrate), entscheidet der Server.
   */
  public updateTrigger(delta: number): void {
    const network = this.app.network;
    const me = network?.state?.players.get(network.sessionId ?? '');
    if (!me || !me.alive) {
      if (this.spinHeld) {
        this.spinHeld = false;
        network?.sendSpin(false);
      }
      return;
    }

    const stats = this.app.currentWeaponStats();
    // Linksklick feuert immer - auch waehrend rechts gebaut wird
    const trigger = Boolean(this.app.input?.triggerHeld);

    // Gasbrenner-Rauschen: an, solange der Abzug am Flammenwerfer haengt.
    const wantsFlame =
      this.app.currentWeaponId() === 'flamethrower' && trigger && !me.isReloading;
    if (wantsFlame !== this.flameSound) {
      this.flameSound = wantsFlame;
      if (wantsFlame) this.app.audio.startFlameLoop();
      else this.app.audio.stopFlameLoop();
    }

    // Shift waermt die Minigun vor (Rechtsklick baut jetzt immer)
    const preSpin = stats.spinUpMs > 0 && Boolean(this.app.input?.aiming);

    if (preSpin !== this.spinHeld) {
      this.spinHeld = preSpin;
      network?.sendSpin(preSpin);
    }

    const spinning = trigger || preSpin;

    if (stats.spinUpMs > 0) {
      const targetSpeed = spinning ? 30 : 0;
      this.spinSpeed += (targetSpeed - this.spinSpeed) * Math.min(1, delta * 9);
    } else {
      this.spinSpeed *= Math.exp(-10 * delta);
      if (this.spinSpeed < 0.2) this.spinSpeed = 0;
    }

    this.spinAngle += this.spinSpeed * delta;
    this.app.viewWeapon.setSpin(this.spinAngle);

    // Motordrehzahl: proportional zur Spin-Geschwindigkeit
    const motorActive =
      this.app.currentWeaponId() === 'minigun' && (trigger || preSpin) && !me.isOverheated;
    this.app.audio.setMotor(Math.min(1, this.spinSpeed / 30), motorActive);

    if (!trigger || !stats.automatic) return;
    this.shoot();
  }
}
