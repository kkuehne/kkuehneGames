/**
 * WorldEvents - Server-Ereignisse der Karte (Baumhaus-Bruecken).
 *
 * Die Planken eines Baumhaus-Dorfs stehen im Seed, nicht im Schema. Wenn eine
 * Planke zerbricht, meldet der Server das einmal mit `bridge-plank-destroyed`;
 * hier verschwinden Mesh und lokaler Collider, damit die Luecke begehbar (bzw.
 * toedlich) wird.
 *
 * Die Zuordnung Ereignis -> Handler liegt bei `GameNetworkBridge`; diese Datei
 * haengt sich direkt an den Colyseus-Raum, weil `NetworkManager` dafuer keine
 * eigene Methode hat (und die Datei an der Zeilen-Grenze steht).
 */

import type { Room } from 'colyseus.js';

import type { GameState } from '@arena/shared/schema/GameState';
import type { GameApp } from '../GameApp.ts';

export class WorldEvents {
  constructor(private readonly app: GameApp) {}

  /** Meldet der Raum eine gebrochene Brueckenplanke? */
  public hook(room: Room<GameState> | null | undefined): void {
    room?.onMessage<{ id: string; byId?: string }>('bridge-plank-destroyed', (message) =>
      this.onPlankDestroyed(message)
    );
  }

  public onPlankDestroyed(message: { id: string }): void {
    if (!message?.id) return;
    const removed = this.app.worldSetup.treehouseView?.removePlank(message.id, this.app.physics);
    // Die Schattenkarte zeigt sonst noch das alte Brett.
    if (removed) this.app.worldSetup.shadowDirty = true;
  }
}
