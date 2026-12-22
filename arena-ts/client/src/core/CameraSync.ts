import { CAMERA } from '@arena/shared/config/GameConfig';
import { MOVEMENT } from '@arena/shared/movement/MovementConfig';
import { isExhausted, isHeavyWeapon } from '@arena/shared/movement/Endurance';

import type { GameApp } from './GameApp.ts';

/**
 * CameraSync - die Kamera pro Frame.
 *
 * Kamera-Controller fuettern (Blick, Rueckstoss-Trauma, Zielen) und danach das
 * Ego-Modell an die Kamera haengen. Aus GameApp ausgelagert: gleiche Logik,
 * gleicher Aufruf pro Frame.
 */
export class CameraSync {
  constructor(private readonly app: GameApp) {}

  public updateCamera(delta: number): void {
    const input = this.app.input;
    if (!input) return;

    const network = this.app.network;
    const me = network?.state?.players.get(network?.sessionId ?? '');
    const supported = this.app.isProne || this.app.weaponViewSync.weaponMounted;
    const exhausted = isExhausted(me?.endurance ?? 100);
    const heavy = isHeavyWeapon(this.app.currentWeaponId());

    // Scope-Schwanken: freihaendige Sniper zittert im Zoom, ausgepowerte
    // schwere Waffen im Stehen deutlich staerker. Aufgelegt ist es weg.
    let scopeSway = 0;
    if (this.app.weaponViewSync.scoped && !supported) {
      if (this.app.currentWeaponId() === 'sniper') {
        scopeSway = exhausted ? 2.2 : 1;
      } else if (heavy && exhausted) {
        scopeSway = 1.6;
      }
    }

    this.app.camera3d.update(delta, {
      firstPerson: this.app.firstPerson,
      x: this.app.body.position.x,
      y: this.app.body.position.y,
      z: this.app.body.position.z,
      yaw: input.yaw,
      pitch: input.pitch,
      baseFov: this.app.firstPerson ? CAMERA.firstPerson.fov : CAMERA.fov,
      zoomFov: this.app.currentWeaponStats().zoomFov,
      scoped: this.app.weaponViewSync.scoped,
      eyeHeight: this.app.isProne ? MOVEMENT.prone.eyeHeight : CAMERA.firstPerson.eyeHeight,
      targetHeight: this.app.isProne ? 0.75 : CAMERA.targetHeight,
      scopeSway,
    });
  }
}
