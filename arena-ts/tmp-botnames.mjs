import { Client } from 'colyseus.js';

const port = process.argv[2] ?? '2567';
const client = new Client(`ws://127.0.0.1:${port}`);

// eigener Raum, damit das laufende Spiel unberuehrt bleibt
const room = await client.create('arena', { name: 'Namenspruefer' });

await new Promise((resolve) => setTimeout(resolve, 900));

const players = [];
room.state.players.forEach((player) => {
  players.push(`${player.name}${player.isBot ? '  [bot]' : ''}`);
});

console.log(`Spieler im neuen Raum (${players.length}):`);
for (const entry of players) console.log('  ' + entry);

const bots = players.filter((entry) => entry.includes('[bot]'));
console.log('');
console.log(`Bots: ${bots.length}`);

room.leave(true);
setTimeout(() => process.exit(0), 300);
