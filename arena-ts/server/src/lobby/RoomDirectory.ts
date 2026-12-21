/**
 * RoomDirectory - die Raumliste fuer den Lobby-Browser.
 *
 * Colyseus 0.16 liefert die Liste ueber den MatchMaker (`matchMaker.query`),
 * nicht mehr ueber `client.getAvailableRooms()`. Der Server reicht sie unter
 * `GET /rooms` als JSON heraus - in der Form, die `shared/lobby/RoomLobby.ts`
 * beschreibt (`RoomListing`), damit Client und Tests dieselben Felder lesen.
 *
 * Veroeffentlicht werden nur die Metadaten, die der Raum selbst per
 * `setMetadata` freigibt - das Passwort ist nicht dabei.
 */

import { matchMaker } from '@colyseus/core';

import { NETWORK, ROOM } from '@arena/shared/config/GameConfig';
import { toRoomListing, type RoomCacheLike, type RoomListing } from '@arena/shared/lobby/RoomLobby';

/**
 * Alle Raeume dieser Spielart, die noch Plaetze frei haben.
 *
 * Volle Raeume bleiben draussen: der Browser soll nur zeigen, was man auch
 * betreten kann. Sortiert nach Spielerzahl (voller zuerst), damit man schnell
 * jemanden zum Mitspielen findet.
 */
export async function listRooms(roomName: string = NETWORK.roomName): Promise<RoomListing[]> {
  const rooms = await matchMaker.query({ name: roomName });

  return rooms
    .map((room) => toRoomListing(room as unknown as RoomCacheLike, ROOM.maxClients))
    .filter((room) => room.roomId.length > 0 && room.open)
    .sort((left, right) => right.playerCount - left.playerCount);
}
