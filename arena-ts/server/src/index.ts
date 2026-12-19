import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';

import { Server } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';

import { NETWORK } from '@arena/shared/config/GameConfig';
import { PhysicsWorld } from '@arena/shared/physics/PhysicsWorld';

import { GameRoom } from './rooms/GameRoom.ts';

/**
 * Einstiegspunkt des Spielservers.
 *
 * Rapier ist WASM und muss vor dem Start geladen werden - deshalb steht hier
 * `await PhysicsWorld.initialize()` vor dem Aufbau des Servers.
 */
async function main(): Promise<void> {
  await PhysicsWorld.initialize();

  const httpServer = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    response.end(
      JSON.stringify({
        service: 'arena-ts',
        status: 'ok',
        room: NETWORK.roomName,
        port: NETWORK.port,
        physics: 'rapier3d',
      })
    );
  });

  const gameServer = new Server({
    transport: new WebSocketTransport({ server: httpServer }),
  });

  gameServer.define(NETWORK.roomName, GameRoom);

  await gameServer.listen(NETWORK.port, NETWORK.host);

  const addresses: string[] = [];
  const interfaces = networkInterfaces();

  for (const name of Object.keys(interfaces)) {
    for (const network of interfaces[name] ?? []) {
      if (network.family === 'IPv4' && !network.internal) addresses.push(network.address);
    }
  }

  console.log('');
  console.log('  Arena TS - Colyseus-Server laeuft (Rapier-Physik)');
  console.log('');
  console.log(`  Raum:               ${NETWORK.roomName}`);
  console.log(`  Port:               ${NETWORK.port} (gebunden an ${NETWORK.host})`);
  console.log(`  Auf diesem Rechner: ws://localhost:${NETWORK.port}`);
  for (const address of addresses) {
    console.log(`  Im LAN:             ws://${address}:${NETWORK.port}`);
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
