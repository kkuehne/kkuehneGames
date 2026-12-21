#!/usr/bin/env node
/**
 * Live-Blick ins Bauen: Position eines Spielers und seine Bauteile.
 *
 * Tritt dem ersten offenen Raum als stiller Zuschauer bei, liest Position,
 * Etage und die naechsten Bauteile (Zelle, Etage, Drehung, Unter-/Oberkante)
 * und geht wieder. **Nur lesen** - es wird nichts gesendet oder gebaut.
 *
 * Aufruf: pnpm inspect:pieces            (Spieler "Karsten")
 *         pnpm inspect:pieces <Name>     (anderer Spielername)
 */
import { Client } from 'colyseus.js';
import { getPieceConfig, gridBase, gridCenter } from '../shared/building/BuildingConfig.ts';

const ENDPOINT = 'ws://127.0.0.1:2567';
const WANTED = process.argv[2] ?? 'Karsten';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const listing = await (await fetch(`${ENDPOINT.replace(/^ws/, 'http')}/rooms`)).json();
const roomInfo = listing.rooms?.[0];
if (!roomInfo) {
  console.log('Kein Raum offen.');
  process.exit(0);
}

const client = new Client(ENDPOINT);
const room = await client.joinById(roomInfo.roomId, { name: 'Reihencheck' });
while (!(room.state?.players?.size > 0 && room.state.mapSeed > 0)) await sleep(60);
await sleep(500);

const state = room.state;
const karsten = [...state.players.values()].find(
  (p) => p.name.toLowerCase().includes(WANTED.toLowerCase()) && !p.isBot
);
if (!karsten) {
  console.log(`Kein Spieler "${WANTED}" im Raum.`);
  await room.leave();
  process.exit(0);
}

console.log(
  `Karsten: x=${karsten.x.toFixed(2)} y=${karsten.y.toFixed(2)} z=${karsten.z.toFixed(2)} ` +
    `ry=${karsten.ry.toFixed(2)} · Zelle ${Math.round(karsten.x / 4)}/${Math.floor(karsten.y / 4)}/${Math.round(karsten.z / 4)}`
);
console.log(`Bauteile: ${state.buildings.size}`);
console.log('');

const pieces = [...state.buildings.values()]
  .map((piece) => ({
    piece,
    d: Math.hypot(gridCenter(piece.gridX) - karsten.x, gridCenter(piece.gridZ) - karsten.z),
  }))
  .sort((a, b) => a.d - b.d);

for (const { piece, d } of pieces.slice(0, 24)) {
  const config = getPieceConfig(piece.type);
  const bottom = gridBase(piece.gridY) + piece.baseY;
  console.log(
    `  ${piece.type.padEnd(5)} ${String(piece.gridX).padStart(4)}/${String(piece.gridY).padStart(2)}/${String(piece.gridZ).padStart(4)} ` +
      `rot ${String(piece.rotationY).padStart(3)}°  unten ${bottom.toFixed(2)}  oben ${(bottom + config.height).toFixed(2)}  d=${d.toFixed(1)}`
  );
}

await room.leave();
process.exit(0);
