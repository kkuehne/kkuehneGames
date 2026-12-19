import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';

import { Server } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';

import { NETWORK } from '@arena/shared/config/GameConfig';

import { GameRoom } from './rooms/GameRoom.ts';

/**
 * Einstiegspunkt des Spielservers.
 *
 * Colyseus uebernimmt den HTTP- und WebSocket-Server. `listen()` ohne Hostangabe
 * bindet an 0.0.0.0 - damit ist der Server im LAN erreichbar.
 */
const httpServer = createServer((_request, response) => {
  response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
  response.end(
    JSON.stringify({
      service: 'arena-ts',
      status: 'ok',
      room: NETWORK.roomName,
      port: NETWORK.port,
    })
  );
});

const gameServer = new Server({
  transport: new WebSocketTransport({ server: httpServer }),
});

gameServer.define(NETWORK.roomName, GameRoom);

gameServer
  .listen(NETWORK.port, NETWORK.host)
  .then(() => {
    const addresses: string[] = [];
    const interfaces = networkInterfaces();

    for (const name of Object.keys(interfaces)) {
      for (const network of interfaces[name] ?? []) {
        if (network.family === 'IPv4' && !network.internal) addresses.push(network.address);
      }
    }

    console.log('');
    console.log('  Arena TS - Colyseus-Server laeuft');
    console.log('');
    console.log(`  Raum:               ${NETWORK.roomName}`);
    console.log(`  Port:               ${NETWORK.port} (gebunden an ${NETWORK.host})`);
    console.log(`  Auf diesem Rechner: ws://localhost:${NETWORK.port}`);
    for (const address of addresses) {
      console.log(`  Im LAN:             ws://${address}:${NETWORK.port}`);
    }
    console.log('');
  })
  .catch((error: unknown) => {
    console.error('Server konnte nicht starten:', error);
    process.exit(1);
  });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    console.log('\nServer wird beendet ...');
    gameServer
      .gracefullyShutdown(false)
      .then(() => process.exit(0))
      .catch(() => process.exit(1));
  });
}
