import type { Player } from '@arena/shared/schema/GameState';

import type { PlayerEntity } from '../entities/PlayerEntity.ts';
import type { GameApp } from './GameApp.ts';

/**
 * LocalPlayerSync - die eigene Figur aus dem Serverzustand nachziehen.
 *
 * Leben, Tod und Respawn kommen ausschliesslich vom Server; Sichtbarkeit,
 * Haltung und Namensschild kommen aus der lokalen Vorhersage, damit nichts
 * nachlaeuft. Laeuft pro Frame, aber nur fuer die eigene Entity.
 *
 * Aus GameApp ausgelagert: gleiche Logik, gleicher Aufruf pro Frame.
 */
export class LocalPlayerSync {
  constructor(private readonly app: GameApp) {}

  public sync(entity: PlayerEntity, player: Player): void {
    const wasAlive = entity.alive;

    entity.setHealth(player.hp);
    entity.setAlive(player.alive);
    this.app.hud.setHealth(player.hp);

    // In der Egoperspektive sieht man den eigenen Koerper nicht - und die
    // Drittperson-Waffe erst recht nicht (sonst ueberlagert sie die View-Waffe).
    const showBody = player.alive && !this.app.firstPerson;
    entity.firstPersonHidden = this.app.firstPerson;
    entity.setBodyVisible(showBody);
    entity.setWeaponVisible(showBody);
    // Haltung kommt aus der lokalen Vorhersage, nicht aus dem Server-Echo
    entity.setProne(this.app.isProne);

    if (!wasAlive && player.alive) {
      this.app.matchControls.applyRespawn(player.x, player.z, player.y);
      // Respawn steht immer auf - der Server setzt die Haltung zurueck.
      this.app.inputActions.setProne(false);
    }
    if (!player.alive && this.app.isProne) this.app.inputActions.setProne(false);

    if (player.alive) {
      this.app.hud.hideDeath();
    } else {
      const secondsLeft = Math.max(0, (player.respawnAt - Date.now()) / 1000);
      this.app.hud.showDeath(secondsLeft);
    }
  }
}
