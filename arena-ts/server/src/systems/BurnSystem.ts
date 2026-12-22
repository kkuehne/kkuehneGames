import { OPEN_WORLD } from '@arena/shared/config/GameConfig';
import { BURN_TICK_MS, burnTickDamage } from '@arena/shared/weapons/FlamethrowerConfig';

import type { Player } from '../schema/GameState.ts';
import { RoomSystem } from './RoomSystem.ts';

/**
 * BurnSystem - Brandschaden ueber Zeit.
 *
 * Der Flammenwerfer setzt `burningUntil` (3 s). Dieses System tickt alle
 * 250 ms 1 HP (4 HP/s) auf den Verursacher-Kredit und loescht den Brand
 * sofort, wenn die Figur ins Wasser springt (y <= 0) oder stirbt.
 *
 * Der Zustand liegt im Spieler-Schema (`burningUntil`, `burnedBy`), damit der
 * Client kleine Flammen zeichnen kann und ein Reconnect nichts verliert.
 */
export class BurnSystem extends RoomSystem {
  /** Naechster Brand-Tick je Spieler (ms). */
  private readonly nextTickAt = new Map<string, number>();

  /** Brand starten oder verlaengern. */
  public arm(playerId: string, now: number): void {
    if (!this.nextTickAt.has(playerId)) {
      this.nextTickAt.set(playerId, now + BURN_TICK_MS);
    }
  }

  /** Brand sofort loeschen (Wasser, Tod, Rundenwechsel). */
  public extinguish(player: Player): void {
    if (player.burningUntil <= 0 && player.burnedBy === '') return;

    player.burningUntil = 0;
    player.burnedBy = '';
    this.nextTickAt.delete(player.id);

  }

  /** Einmal pro Simulationstakt aufrufen. */
  public update(now: number): void {
    for (const player of this.state.players.values()) {
      if (player.burningUntil <= 0 && player.burnedBy === '') continue;

      if (!player.alive) {
        this.extinguish(player);
        continue;
      }

      // Sprung ins Wasser loescht den Brand sofort - nicht erst beim Ablauf.
      if (player.y <= OPEN_WORLD.waterLevel) {
        this.extinguish(player);
        continue;
      }

      const due = this.nextTickAt.get(player.id);
      if (due === undefined) {
        this.nextTickAt.set(player.id, now + BURN_TICK_MS);
        continue;
      }

      const tickDue = now >= due;
      // Abgelaufen ohne faelligen Tick: Brand loeschen (der letzte Tick darf
      // genau auf dem Ablaufzeitpunkt liegen - 3 s = 12 x 1 HP).
      if (now >= player.burningUntil && !tickDue) {
        this.extinguish(player);
        continue;
      }
      if (!tickDue) continue;

      this.nextTickAt.set(player.id, now + BURN_TICK_MS);
      this.damage.applyDamage(player, player.burnedBy, burnTickDamage(), 'weapon');
      if (!player.alive || now >= player.burningUntil) this.extinguish(player);
    }
  }

  /** Brennt dieser Spieler gerade? (Tests und Debug) */
  public isBurning(player: Player, now: number): boolean {
    return player.burningUntil > now && player.y > OPEN_WORLD.waterLevel && player.alive;
  }
}
