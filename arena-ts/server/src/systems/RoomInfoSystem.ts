import {
  hasRoomPassword,
  type RoomMetadata,
} from '@arena/shared/lobby/RoomLobby';
import { RoomSystem } from './RoomSystem.ts';

/**
 * RoomInfoSystem - aus GameRoom ausgelagert (reines Refactoring, gleiche Logik).
 */
export class RoomInfoSystem extends RoomSystem {
  /** Menschen im Raum. Bots zaehlen nicht gegen `maxClients`. */
  public humanCount(): number {
    return this.clients?.length ?? 0;
  }

  /** Was der Raum im Lobby-Browser ueber sich zeigt - ohne das Passwort. */
  public roomMetadata(): RoomMetadata {
    return {
      roomName: this.roomLabel,
      gameMode: this.gameMode,
      endless: this.endless,
      friendlyFire: this.friendlyFire,
      hasPassword: hasRoomPassword(this.roomPassword),
      playerCount: this.humanCount(),
      maxClients: this.maxClients,
    };
  }

  /**
   * Metadaten neu veroeffentlichen (nach jedem Join/Leave und jedem Schalter).
   *
   * `setMetadata` schreibt in die Raumliste des MatchMakers - deshalb sieht
   * der Lobby-Browser Spielerzahl und Schalter ohne eigene Nachricht. Fehler
   * hier duerfen das Spiel nicht stoppen.
   */
  public async publishMetadata(): Promise<void> {
    try {
      await this.setMetadata(this.roomMetadata());
    } catch (error) {
      console.warn('[GameRoom] Raum-Metadaten nicht aktualisiert:', error);
    }
  }
}
