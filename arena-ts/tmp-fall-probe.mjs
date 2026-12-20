#!/usr/bin/env node
/** Einmalige Diagnose: faellt ein Bot aus der Welt? Wer stirbt ohne Meldung? */
import { Client } from 'colyseus.js';

const PORT = Number(process.env.PORT ?? 2567);
const client = new Client(`ws://127.0.0.1:${PORT}`);
const room = await client.joinOrCreate('arena', { name: 'FallProbe', bots: 3 });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const lowest = new Map();
const deaths = [];
let eliminations = 0;

room.onMessage('player-eliminated', () => {
  eliminations += 1;
});

const started = Date.now();
while (Date.now() - started < 20000) {
  await sleep(200);
  room.state.players.forEach((player) => {
    if (!player.isBot) return;

    const record = lowest.get(player.id) ?? { y: 99, x: 0, z: 0, dead: 0 };
    if (player.y < record.y) {
      record.y = player.y;
      record.x = player.x;
      record.z = player.z;
    }
    if (!player.alive && player.hp === 0) record.dead += 1;

    lowest.set(player.id, record);
  });
}

console.log('Eliminierungs-Meldungen:', eliminations);
for (const [id, record] of lowest) {
  console.log(id, 'tiefstes y', record.y.toFixed(2), 'bei', record.x.toFixed(1), record.z.toFixed(1), '| tot gesehen', record.dead);
}

await room.leave(true);
process.exit(0);
