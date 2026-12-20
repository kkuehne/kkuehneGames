#!/usr/bin/env node
/** Einmalige Diagnose: wer bekommt den Punkt fuer einen Bot-Abschuss? */
import { Client } from 'colyseus.js';

const PORT = Number(process.env.PORT ?? 2567);
const client = new Client(`ws://127.0.0.1:${PORT}`);
const room = await client.joinOrCreate('arena', { name: 'KillProbe', bots: 3 });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
await sleep(800);

room.onMessage('player-hit', (message) => {
  console.log('HIT', message.byName, '->', message.id, 'hp', message.hp);
});
room.onMessage('player-eliminated', (message) => {
  console.log('ELIMINATED', message.name, 'by', message.byName, `(${message.byId})`);
});

const victim = [...room.state.players.values()].find((player) => player.isBot);
console.log('victim', victim.id, victim.name, 'at', victim.x.toFixed(1), victim.z.toFixed(1));

const before = room.state.players.get(room.sessionId).score;

for (let attempt = 0; attempt < 24 && victim.hp > 0; attempt += 1) {
  room.send('state', { x: victim.x, y: 0, z: victim.z + 1.8, ry: 0 });
  await sleep(60);
  room.send('shoot', { x: victim.x, y: 1.15, z: victim.z + 1.8, dx: 0, dy: 0, dz: -1 });
  await sleep(240);
  const me = room.state.players.get(room.sessionId);
  if (me.ammo === 0) {
    room.send('reload', {});
    await sleep(900);
  }
}

await sleep(1200);
const me = room.state.players.get(room.sessionId);
console.log('score', before, '->', me.score, '| victim alive', victim.alive, 'hp', victim.hp);
console.log('bots', [...room.state.players.values()].filter((p) => p.isBot).map((p) => `${p.name}:${p.score}`).join(', '));
await room.leave(true);
process.exit(0);
