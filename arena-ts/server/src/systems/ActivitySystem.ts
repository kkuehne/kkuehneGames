import { ROOM } from '@arena/shared/config/GameConfig';
import type { Player } from '@arena/shared/schema/GameState';

import { WORLD_ACTIVITY } from './RoomContracts.ts';
import { RoomSystem } from './RoomSystem.ts';

/**
 * ActivitySystem - wer rechnet gerade, und wie viel kostet das.
 *
 * Aus GameRoom ausgelagert (reines Refactoring): die Bot-Naehe entscheidet,
 * welche Bots wach sind, und alle 10 s geht eine Zeile Last ins Log.
 */
export class ActivitySystem extends RoomSystem {
  /**
   * Bots in der Naehe eines Menschen aufwecken.
   *
   * Bots bleiben stehen - ihre Schema-Werte aendern sich nicht, der Client
   * merkt keinen Unterschied, bis jemand in ihre Naehe kommt. Die Pruefung
   * laeuft mit 10 Hz, das reicht fuer einen Radius von 130 m spielend.
   */
  public updateActivity(now: number): void {
    if (now - this.lastActivityAt < WORLD_ACTIVITY.refreshMs) return;
    this.lastActivityAt = now;

    this.awakeBots.clear();

    const humans: Player[] = [];
    this.state.players.forEach((player) => {
      if (!player.isBot && player.alive) humans.push(player);
    });

    // Kein Mensch im Raum: alle Bots pausieren. Ihr Zustandsautomat, die
    // Sensorik und die Wegfindung stehen still, die Physik faellt in
    // `physicsNeeded()` ebenfalls aus. Der Raum selbst schliesst sich ueber
    // `autoDispose`, sobald der letzte Mensch gegangen ist - ein leerer
    // Lobby-Raum rechnet also nichts mehr.
    if (humans.length === 0) return;

    for (const bot of this.bots.controllers) {
      const player = bot.player;
      if (!player.alive) continue;

      if (this.allBotsActive) {
        this.awakeBots.add(player.id);
        continue;
      }

      const near = humans.some(
        (human) => Math.hypot(human.x - player.x, human.z - player.z) <= WORLD_ACTIVITY.botRadius
      );
      if (near) this.awakeBots.add(player.id);
    }
  }

  /** Alle 10 s ein kurzer Blick auf die Last - ohne Log-Spam. */
  public logStats(now: number): void {
    if (now - this.lastStatsAt < WORLD_ACTIVITY.statsMs) return;
    this.lastStatsAt = now;

    let humans = 0;
    let bots = 0;
    this.state.players.forEach((player) => {
      if (player.isBot) bots += 1;
      else humans += 1;
    });

    console.log(
      `[GameRoom] ${ROOM.simulationHz} Hz · ${humans} Spieler · ` +
        `${this.awakeBots.size}/${bots} Bots aktiv · ` +
        `${this.state.projectiles.size} Projektile · ${this.physics?.colliderCount ?? 0} Collider`
    );
  }
}
