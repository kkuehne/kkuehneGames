'use strict';

/**
 * Arena3D - 3D-Multiplayer-Arena im LAN.
 * Server ist die Wahrheit fuer Kisten, Projektile und Treffer.
 * Die Bewegung der Spieler rechnet jeder Client selbst und schickt sie 20x/s.
 */

const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const { Server } = require('socket.io');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

const ARENA_HALF = 28; // Arena ist 56 x 56 Einheiten
const MAX_HP = 100;
const DAMAGE_PER_HIT = 25;
const RESPAWN_DELAY_MS = 3000;
const PROJECTILE_SPEED = 34;
const PROJECTILE_TTL_MS = 2600;
const SHOOT_COOLDOWN_MS = 190;
const MAX_PLAYERS = 12;
const SNAPSHOT_HZ = 30;
const PHYSICS_HZ = 60;

const COLORS = [
  0x38bdf8, 0xf97316, 0x4ade80, 0xf472b6, 0xfacc15, 0xa78bfa,
  0x2dd4bf, 0xfb7185, 0x60a5fa, 0xe879f9, 0x34d399, 0xfbbf24,
];

const SPAWNS = [
  { x: 0, z: 0 },
  { x: 22, z: 22 }, { x: -22, z: 22 }, { x: 22, z: -22 }, { x: -22, z: -22 },
  { x: 26, z: 0 }, { x: -26, z: 0 }, { x: 0, z: 26 }, { x: 0, z: -26 },
];

// --- Kisten: reproduzierbar erzeugt, damit die Arena bei jedem Start gleich ist
function mulberry32(seed) {
  let a = seed;
  return function random() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CRATE_COLORS = [0xef4444, 0x22d3ee, 0xa3e635, 0xf59e0b, 0xd946ef, 0x60a5fa, 0xfb7185, 0x14b8a6];

const CRATE_LAYOUT = [
  [-18, -18], [18, -18], [-18, 18], [18, 18],
  [-9, -15], [9, -15], [-9, 15], [9, 15],
  [-21, -6], [-21, 6], [21, -6], [21, 6],
  [-6, -6], [6, -6], [-6, 6], [6, 6],
  [-13, 2], [13, -2], [2, -12], [-2, 12],
  [-24, -14], [24, 14], [-15, 10], [15, -10],
];

function buildCrates() {
  const random = mulberry32(20260819);
  return CRATE_LAYOUT.map(([x, z]) => {
    const w = 2 + Math.round(random() * 2.5);
    const d = 2 + Math.round(random() * 2.5);
    const h = 1.4 + random() * 2.6;
    return {
      x,
      z,
      w,
      d,
      h,
      y: h / 2,
      color: CRATE_COLORS[Math.floor(random() * CRATE_COLORS.length)],
    };
  });
}

const CRATES = buildCrates();

// --- Zustand -------------------------------------------------------------
/** @type {Map<string, any>} */
const players = new Map();
/** @type {Map<number, any>} */
const projectiles = new Map();

let nextProjectileId = 1;
let nextPlayerNumber = 1;
let nextSpawnIndex = 0;

const round = (value) => Math.round(value * 100) / 100;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const isNum = (value) => typeof value === 'number' && Number.isFinite(value);

function publicPlayer(player) {
  return {
    id: player.id,
    name: player.name,
    color: player.color,
    x: round(player.x),
    y: round(player.y),
    z: round(player.z),
    ry: round(player.ry),
    score: player.score,
    hp: round(player.hp),
    alive: player.alive,
  };
}

function spawnPoint() {
  const spawn = SPAWNS[nextSpawnIndex % SPAWNS.length];
  nextSpawnIndex += 1;
  return spawn;
}

function removeProjectile(id) {
  projectiles.delete(id);
}

// --- Express + Socket.io -------------------------------------------------
const app = express();
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
});

io.on('connection', (socket) => {
  if (players.size >= MAX_PLAYERS) {
    socket.emit('arena-full', { max: MAX_PLAYERS });
    socket.disconnect(true);
    return;
  }

  const number = nextPlayerNumber++;
  const spawn = spawnPoint();
  const player = {
    id: socket.id,
    name: 'Spieler ' + number,
    color: COLORS[(number - 1) % COLORS.length],
    x: spawn.x,
    y: 0,
    z: spawn.z,
    ry: 0,
    score: 0,
    hp: MAX_HP,
    alive: true,
    respawnAt: 0,
    lastShot: 0,
  };
  players.set(socket.id, player);

  socket.emit('welcome', {
    youId: socket.id,
    arenaHalf: ARENA_HALF,
    crates: CRATES,
    spawn: { x: spawn.x, z: spawn.z },
    players: [...players.values()].map(publicPlayer),
  });

  socket.broadcast.emit('player-joined', publicPlayer(player));

  socket.on('state', (data) => {
    if (!data || !players.has(socket.id)) return;
    if (!player.alive) return; // Eliminierte bewegen sich nicht
    if (isNum(data.x)) player.x = clamp(data.x, -ARENA_HALF, ARENA_HALF);
    if (isNum(data.y)) player.y = clamp(data.y, 0, 20);
    if (isNum(data.z)) player.z = clamp(data.z, -ARENA_HALF, ARENA_HALF);
    if (isNum(data.ry)) player.ry = data.ry;
  });

  socket.on('shoot', (data) => {
    if (!data || !players.has(socket.id)) return;
    if (!player.alive) return; // Eliminierte schiessen nicht

    const now = Date.now();
    if (now - player.lastShot < SHOOT_COOLDOWN_MS) return;
    player.lastShot = now;

    if (!isNum(data.x) || !isNum(data.y) || !isNum(data.z)) return;
    if (!isNum(data.dx) || !isNum(data.dy) || !isNum(data.dz)) return;

    const length = Math.hypot(data.dx, data.dy, data.dz);
    if (!Number.isFinite(length) || length < 0.0001) return;

    const id = nextProjectileId++;
    projectiles.set(id, {
      id,
      ownerId: socket.id,
      color: player.color,
      x: data.x,
      y: data.y,
      z: data.z,
      dx: data.dx / length,
      dy: data.dy / length,
      dz: data.dz / length,
      bornAt: now,
    });
  });

  socket.on('disconnect', () => {
    players.delete(socket.id);
    for (const projectile of [...projectiles.values()]) {
      if (projectile.ownerId === socket.id) removeProjectile(projectile.id);
    }
    io.emit('player-left', { id: socket.id });
  });
});

// --- Projektile & Treffer ------------------------------------------------
function insideCrate(x, y, z, crate) {
  return (
    Math.abs(x - crate.x) <= crate.w / 2 &&
    Math.abs(z - crate.z) <= crate.d / 2 &&
    y >= crate.y - crate.h / 2 &&
    y <= crate.y + crate.h / 2
  );
}

function hitPlayer(projectile) {
  for (const player of players.values()) {
    if (player.id === projectile.ownerId) continue;
    if (!player.alive) continue; // Eliminierte sind nicht treffbar
    const dx = projectile.x - player.x;
    const dz = projectile.z - player.z;
    const withinHeight = projectile.y > player.y - 0.3 && projectile.y < player.y + 2.3;
    if (withinHeight && dx * dx + dz * dz < 1.05) return player;
  }
  return null;
}

// --- Schaden, Eliminierung, Respawn --------------------------------------
function applyDamage(victim, shooter, projectile) {
  victim.hp = Math.max(0, victim.hp - DAMAGE_PER_HIT);

  io.emit('damage', {
    id: victim.id,
    hp: victim.hp,
    by: shooter ? shooter.id : null,
    byName: shooter ? shooter.name : 'Unbekannt',
    x: round(projectile.x),
    y: round(projectile.y),
    z: round(projectile.z),
  });

  if (victim.hp > 0 || !victim.alive) return;

  victim.alive = false;
  victim.respawnAt = Date.now() + RESPAWN_DELAY_MS;

  io.emit('eliminated', {
    id: victim.id,
    name: victim.name,
    by: shooter ? shooter.id : null,
    byName: shooter ? shooter.name : 'Unbekannt',
    respawnIn: RESPAWN_DELAY_MS / 1000,
  });
}

function respawnPlayer(player) {
  const spawn = SPAWNS[Math.floor(Math.random() * SPAWNS.length)];
  player.x = spawn.x;
  player.y = 0;
  player.z = spawn.z;
  player.hp = MAX_HP;
  player.alive = true;
  player.respawnAt = 0;

  io.emit('respawned', {
    id: player.id,
    name: player.name,
    x: spawn.x,
    z: spawn.z,
    hp: MAX_HP,
  });
}

const physicsTick = 1000 / PHYSICS_HZ;const physicsTimer = setInterval(() => {
  const now = Date.now();
  const step = (physicsTick / 1000) * PROJECTILE_SPEED;

  for (const projectile of [...projectiles.values()]) {
    if (now - projectile.bornAt > PROJECTILE_TTL_MS) {
      removeProjectile(projectile.id);
      continue;
    }

    projectile.x += projectile.dx * step;
    projectile.y += projectile.dy * step;
    projectile.z += projectile.dz * step;

    let impact = null;

    if (
      Math.abs(projectile.x) > ARENA_HALF ||
      Math.abs(projectile.z) > ARENA_HALF ||
      projectile.y < 0 ||
      projectile.y > 24
    ) {
      impact = { type: 'wand', player: null };
    }

    if (!impact) {
      for (const crate of CRATES) {
        if (insideCrate(projectile.x, projectile.y, projectile.z, crate)) {
          impact = { type: 'kiste', player: null };
          break;
        }
      }
    }

    if (!impact) {
      const victim = hitPlayer(projectile);
      if (victim) impact = { type: 'treffer', player: victim };
    }

    if (!impact) continue;

    removeProjectile(projectile.id);
    io.emit('impact', {
      x: round(projectile.x),
      y: round(projectile.y),
      z: round(projectile.z),
      color: projectile.color,
      type: impact.type,
    });

    if (impact.player) {
      const shooter = players.get(projectile.ownerId);
      if (shooter) shooter.score += 1;
      applyDamage(impact.player, shooter, projectile);
    }
  }

  // Eliminierte nach Ablauf der Wartezeit zurueckholen
  for (const player of players.values()) {
    if (player.alive || !player.respawnAt) continue;
    if (now < player.respawnAt) continue;
    respawnPlayer(player);
  }
}, physicsTick);

// --- Snapshots -----------------------------------------------------------
const snapshotTimer = setInterval(() => {
  io.emit('snapshot', {
    t: Date.now(),
    players: [...players.values()].map(publicPlayer),
    projectiles: [...projectiles.values()].map((projectile) => ({
      id: projectile.id,
      x: round(projectile.x),
      y: round(projectile.y),
      z: round(projectile.z),
      color: projectile.color,
    })),
  });
}, 1000 / SNAPSHOT_HZ);

server.listen(PORT, HOST, () => {
  const addresses = [];
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const network of interfaces[name] || []) {
      if (network.family === 'IPv4' && !network.internal) addresses.push(network.address);
    }
  }

  console.log('');
  console.log('  \u{1F3AF}  Arena3D laeuft!');
  console.log('');
  console.log('  Auf diesem Rechner:  http://localhost:' + PORT + '/');
  for (const address of addresses) {
    console.log('  Im LAN:              http://' + address + ':' + PORT + '/');
  }
  console.log('');
  console.log('  ' + MAX_PLAYERS + ' Spieler maximal, ' + CRATES.length + ' Kisten als Deckung.');
  console.log('  Beenden mit Strg + C');
  console.log('');
});

function shutdown() {
  clearInterval(physicsTimer);
  clearInterval(snapshotTimer);
  server.close(() => process.exit(0));
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
