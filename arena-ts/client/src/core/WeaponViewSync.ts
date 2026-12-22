import { backpackDefinition } from '@arena/shared/customization/BackpackConfig';
import { isValidMountSurface, isWeaponMounted, WEAPON_MOUNT, type WallProbe } from '@arena/shared/weapons/WeaponMount';
import {
  DEFAULT_WEAPON_ID,
  getWeaponStats,
  isWeaponId,
  type WeaponId,
} from '@arena/shared/weapons/WeaponTypes';

import { readWeaponSlots } from './weaponSlots.ts';

import type { GameApp } from './GameApp.ts';

/**
 * WeaponViewSync - alles, was die eigene Waffe pro Frame sichtbar macht.
 *
 * Waffen-HUD (Munition, Slots, Hitze, Schild), Ego-Modell samt Gurtlaenge und
 * Kammer, Zielfernrohr-Zustand und der Zweibein-Status. Aus GameApp ausgelagert:
 * gleiche Logik, gleicher Takt (HUD nur bei `writeHud`, Modell und Ton jeden Frame).
 *
 * Nicht hier: der Abzug (`GameApp.updateTrigger`) und der Schuss selbst - das ist
 * Eingabe und Spielverhalten, nicht Darstellung.
 */
export class WeaponViewSync {
  /** Zielfernrohr aktiv (nur Sniper, Egoperspektive und Shift) */
  public scoped = false;

  /** Stuetzt die aktuelle Waffe gerade auf? (Client-Messung fuer HUD/Optik) */
  public weaponMounted = false;

  /** Zuletzt gesehene Waffe - ein Wechsel bricht die Nachlade-Animation ab */
  public lastWeaponId: WeaponId | null = null;

  public wasReloading = false;
  public wasOverheated = false;

  /** 0 = steht, 1 = laeuft - fuer das Wippen der Waffe */
  public moveSpeedRatio = 0;

  constructor(private readonly app: GameApp) {}

  /**
   * Waffen-HUD.
   *
   * `writeHud` ist false, wenn in diesem Frame kein HUD-Takt faellig war:
   * Munition, Hitze und Schild werden dann nur berechnet, nicht ins DOM
   * geschrieben. Das Waffenmodell, die Nachlade-Animation und der Ton laufen
   * weiter in jedem Frame - Spielgefuehl bleibt bei 60 Hz.
   */
  public updateWeaponHud(writeHud: boolean): void {
    const network = this.app.network;
    const me = network?.state?.players.get(network.sessionId);
    if (!me) return;

    // Die Ego-Waffe haengt direkt an der Kamera. Sie wird nie aus
    // Serverkoordinaten nachgezogen - nur Sway/Bobbing bewegt sie.
    if (this.app.viewWeapon.group.parent !== this.app.camera) {
      this.app.camera.add(this.app.viewWeapon.group);
    }

    // Alle Waffen abgelegt: HUD zeigt "Keine Waffe", die Slots bleiben sichtbar
    const emptyHand = !isWeaponId(me.currentWeaponId);
    const weaponId: WeaponId = isWeaponId(me.currentWeaponId) ? me.currentWeaponId : DEFAULT_WEAPON_ID;
    const stats = getWeaponStats(weaponId);
    // Munitions-Rucksack: 175 % Magazin - dieselbe Zahl, mit der der Server laedt
    const magazineSize = Math.max(
      1,
      Math.round(stats.magazineSize * backpackDefinition(me.backpackId).maxAmmoMultiplier)
    );

    if (writeHud) {
      this.app.hud.setWeapon({
        name: emptyHand ? 'Keine Waffe' : stats.name,
        ammo: emptyHand ? 0 : me.ammo,
        reserveAmmo: emptyHand ? 0 : me.reserveAmmo ?? 0,
        magazineSize,
        infiniteAmmo: !emptyHand && stats.infiniteAmmo,
        isReloading: emptyHand ? false : me.isReloading,
        reloadEndsAt: emptyHand ? 0 : me.reloadEndsAt,
        reloadDurationMs: stats.reloadTimeMs,
      });
      this.app.hud.setWeaponSlots({
        slots: readWeaponSlots(me),
        activeSlot: Number(me.activeSlot ?? 0),
        ammo: me.ammo,
        reserveAmmo: me.reserveAmmo ?? 0,
        magazineSize,
      });
    }

    // View-Waffe nur in der Egoperspektive
    this.app.viewWeapon.setWeapon(weaponId);
    this.app.viewWeapon.setColor(me.color);
    this.app.viewWeapon.group.visible = this.app.firstPerson && me.alive && !emptyHand;
    // Gurtlaenge und Pendel: Munitionsstand und Lauftempo
    // Gurtlaenge am Grundmagazin messen - der Munitions-Rucksack (175 %)
    // wuerde den Gurt sonst schon bei vollem Magazin halb leer aussehen lassen.
    const ammoRatio =
      stats.magazineSize > 0 ? Math.max(0, Math.min(1, me.ammo / stats.magazineSize)) : 0;
    this.app.viewWeapon.setAmmoRatio(ammoRatio);
    this.app.viewWeapon.setMotion(this.moveSpeedRatio);
    this.app.localEntity?.weapon.setAmmoRatio(ammoRatio);
    this.app.localEntity?.weapon.setMotion(this.moveSpeedRatio);

    // Waffenwechsel bricht eine laufende Nachlade-Animation ab
    if (this.lastWeaponId !== weaponId) {
      this.lastWeaponId = weaponId;
      this.app.juice.cancelReload();
    }

    // Minigun-Hitze: Balken unter dem Fadenkreuz, gluehende Laeufe, Zischen
    const heat = me.heat ?? 0;
    const overheated = Boolean(me.isOverheated);
    if (writeHud) this.app.hud.setHeat(heat, overheated);
    this.app.viewWeapon.setHeat(heat);
    this.app.localEntity?.weapon.setHeat(heat);

    if (writeHud) this.app.hud.setShield(me.shield ?? 0, me.maxShield ?? 100);

    // Raketenwerfer: Sprengkopf nur mit geladener Patrone in der Muendung
    if (this.wasReloading && !me.isReloading) {
      this.app.viewWeapon.reloadFinished();
      this.app.localEntity?.weapon.reloadFinished();
    }
    if (!this.wasReloading && me.isReloading) {
      this.app.juice.startReload(stats.reloadTimeMs / 1000);
      this.app.audio.reload(weaponId);
    }
    this.wasReloading = me.isReloading;

    const chambered = me.ammo > 0 && !me.isReloading;
    this.app.viewWeapon.setChambered(chambered);
    this.app.localEntity?.weapon.setChambered(chambered);

    if (overheated && !this.wasOverheated) this.app.audio.hiss();
    this.wasOverheated = overheated;
  }

  /** Zielfernrohr nur mit Sniper, in der Egoperspektive und auf Shift. */
  public updateScope(): void {
    const network = this.app.network;
    const me = network?.state?.players.get(network.sessionId ?? '');
    const stats = this.app.currentWeaponStats();
    // Shift haelt das Scope (Rechtsklick ist jetzt immer Bauen)
    const aiming = Boolean(this.app.input?.aiming);

    // Auch in der Aussenansicht, damit die Aktionsleiste nicht luegt
    const scoped = Boolean(me?.alive) && stats.zoomFov > 0 && aiming;
    if (scoped === this.scoped) return;

    this.scoped = scoped;
    this.app.hud.setScope(scoped);
    this.app.input?.setSensitivityScale(scoped ? 0.45 : 1);
  }

  /**
   * Zweibein-Status pro Frame messen (HUD, Kamera-Schwanken, Rueckstoss).
   *
   * Die Regel selbst steht in `shared/weapons/WeaponMount.ts`; hier kommt nur
   * die Messung vor der Brust dazu. Der Server rechnet unabhaengig dieselbe
   * Entscheidung - fuer Schaden und Streuung ist seine Antwort massgeblich.
   */
  public updateMountState(): void {
    const network = this.app.network;
    const me = network?.state?.players.get(network?.sessionId ?? '');
    const weaponId = this.app.currentWeaponId();

    let mounted = false;
    if (me?.alive) {
      if (this.app.isProne) {
        mounted = isWeaponMounted({ weaponId, prone: true, zoomed: this.scoped });
      } else if (this.scoped) {
        mounted = isWeaponMounted({
          weaponId,
          prone: false,
          zoomed: true,
          probe: this.probeMountSurface(),
        });
      }
    }

    this.weaponMounted = mounted;
    this.app.hud.setWeaponMounted(mounted);
  }

  /** Kurzer Strahl vor der Brust: Kante in Reichweite und ihre Hoehe. */
  public probeMountSurface(): WallProbe | null {
    const physics = this.app.physics;
    const input = this.app.input;
    if (!physics || !input) return null;

    const direction = { x: -Math.sin(input.yaw), y: 0, z: -Math.cos(input.yaw) };
    let best: WallProbe | null = null;

    for (const height of WEAPON_MOUNT.probeHeights) {
      const origin = {
        x: this.app.body.position.x,
        y: this.app.body.position.y + height,
        z: this.app.body.position.z,
      };
      const hit = physics.raycast(
        origin,
        direction,
        WEAPON_MOUNT.maxWallDistance,
        this.app.network?.sessionId ?? 'local'
      );
      if (!hit) continue;

      const probe: WallProbe = {
        kind: hit.kind,
        distance: hit.distance,
        height: hit.y - this.app.body.position.y,
      };
      if (!isValidMountSurface(probe)) continue;
      if (!best || probe.distance < best.distance) best = probe;
    }

    return best;
  }
}
