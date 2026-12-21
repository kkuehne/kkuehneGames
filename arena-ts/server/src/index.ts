import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { networkInterfaces } from 'node:os';

import { Server } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';

import { NETWORK } from '@arena/shared/config/GameConfig';
import { PhysicsWorld } from '@arena/shared/physics/PhysicsWorld';

import { listRooms } from './lobby/RoomDirectory.ts';
import { GameRoom } from './rooms/GameRoom.ts';

/**
 * HTTP-Antwort mit CORS-Kopfzeilen.
 *
 * Der Lobby-Browser laeuft auf dem Vite-Port (5173) und fragt die Raumliste
 * hier auf 2567 ab - ohne diese Kopfzeilen blockt der Browser das JSON.
 */
function sendJson(response: ServerResponse, status: number, payload: unknown): void {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*',
    'cache-control': 'no-store',
  });
  response.end(JSON.stringify(payload));
}

/**
 * Kleine HTTP-Oberflaeche des Servers.
 *
 * `GET /rooms` ist die Raumliste fuer den Lobby-Browser (dieselbe Form wie
 * `RoomListing` in `shared/lobby/RoomLobby.ts`); `/` bleibt der Statuscheck,
 * mit dem Tests und der Startbildschirm pruefen, ob der Server laeuft.
 */
async function handleHttp(
  request: IncomingMessage,
  response: ServerResponse,
  port: number
): Promise<void> {
  const path = (request.url ?? '/').split('?')[0] ?? '/';

  if (path === '/rooms' || path === '/rooms/') {
    if (request.method === 'OPTIONS') {
      response.writeHead(204, {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET, OPTIONS',
        'access-control-allow-headers': 'content-type, accept',
      });
      response.end();
      return;
    }

    try {
      const rooms = await listRooms();
      sendJson(response, 200, { roomName: NETWORK.roomName, rooms });
    } catch (error) {
      console.error('[Server] Raumliste fehlgeschlagen:', error);
      sendJson(response, 500, { error: 'Raumliste nicht verfügbar' });
    }
    return;
  }

  sendJson(response, 200, {
    service: 'arena-ts',
    status: 'ok',
    room: NETWORK.roomName,
    port,
    physics: 'rapier3d',
  });
}

/**
 * Einstiegspunkt des Spielservers.
 *
 * Rapier ist WASM und muss vor dem Start geladen werden - deshalb steht hier
 * `await PhysicsWorld.initialize()` vor dem Aufbau des Servers.
 */
async function main(): Promise<void> {
  await PhysicsWorld.initialize();

  // Tests und Parallelbetrieb koennen einen anderen Port setzen
  const port = Number(process.env.PORT ?? NETWORK.port);

  const httpServer = createServer((request, response) => {
    // Fehler duerfen den Prozess nicht mitnehmen - der Server laeuft weiter
    void handleHttp(request, response, port).catch((error: unknown) => {
      console.error('[Server] HTTP-Anfrage fehlgeschlagen:', error);
      if (!response.headersSent) sendJson(response, 500, { error: 'interner Fehler' });
    });
  });

  const gameServer = new Server({
    transport: new WebSocketTransport({ server: httpServer }),
  });

  gameServer.define(NETWORK.roomName, GameRoom);

  await gameServer.listen(port, NETWORK.host);

  const addresses: string[] = [];
  const interfaces = networkInterfaces();

  for (const name of Object.keys(interfaces)) {
    for (const network of interfaces[name] ?? []) {
      if (network.family === 'IPv4' && !network.internal) addresses.push(network.address);
    }
  }

  console.log('');
  console.log('  Arena TS - Colyseus-Server läuft (Rapier-Physik)');
  console.log('');
  console.log(`  Raum:               ${NETWORK.roomName}`);
  console.log(`  Port:               ${port} (gebunden an ${NETWORK.host})`);
  console.log(`  Auf diesem Rechner: ws://localhost:${port}`);
  for (const address of addresses) {
    console.log(`  Im LAN:             ws://${address}:${port}`);
  }
  console.log('');

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      console.log('\nServer wird beendet ...');
      gameServer
        .gracefullyShutdown(false)
        .then(() => process.exit(0))
        .catch(() => process.exit(1));
    });
  }
}

main().catch((error: unknown) => {
  console.error('Server konnte nicht starten:', error);
  process.exit(1);
});
