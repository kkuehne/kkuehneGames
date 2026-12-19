#!/usr/bin/env node
'use strict';

/**
 * Hoehlenabenteuer - Koop-Browserspiel fuer zwei Spieler im LAN.
 * Kein einziger npm-Paket-Import: laeuft mit purem Node.js.
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT || 4711);
const PUBLIC_DIR = path.join(__dirname, 'public');

const MOVE_COOLDOWN_MS = 120;
const SLIME_TICK_MS = 750;

// --- Kartensymbole -------------------------------------------------------
const FLOOR = '.';
const WALL = '#';
const NARROW = ','; // nur Flink passt hindurch
const GATE_CLOSED = 'G';
const GATE_OPEN = 'g';
const PLATE = 'P'; // Druckplatte
const KEY = 'K';
const TREASURE = 'T';

const MAP = [
  '########################',
  '#.....#...#...##.......#',
  '#.....#...#.K.##.....K.#',
  '#.f.b.#...#...##.......#',
  '#.....#...##,###.......#',
  '#.....#........#.......#',
  '#.....#........#.......#',
  '#..............G.......#',
  '#..............G.......#',
  '#.....#........#.......#',
  '#.....#..C..P..#.......#',
  '#.....#........#...T...#',
  '#.....#........#.......#',
  '#.....#........#.......#',
  '#.....#........#.......#',
  '########################',
];

const HEROES = {
  1: { name: 'Flink', emoji: '\u{1F9DD}', color: '#38bdf8', trait: 'schluepft durch enge Spalten' },
  2: { name: 'Brumm', emoji: '\u{1F9D4}', color: '#f97316', trait: 'schiebt schwere Kisten' },
};

const SLIME_SPAWNS = [
  { x: 11, y: 6 },
  { x: 18, y: 4 },
  { x: 20, y: 12 },
];

// --- Spielzustand --------------------------------------------------------
const state = {
  version: 0,
  grid: [],
  crates: [],
  slimes: [],
  players: [],
  gates: [],
  plates: [],
  spawns: {},
  crateSpawns: [],
  keysCollected: 0,
  keysNeeded: 0,
  won: false,
  log: [],
};

const tokens = new Map(); // token -> { playerId, lastSeen }
const TOKEN_STALE_MS = 60000;

function touchToken(token) {
  const info = tokens.get(token);
  if (info) info.lastSeen = Date.now();
}

function pruneStaleTokens() {
  const now = Date.now();
  for (const [token, info] of tokens) {
    if (now - info.lastSeen > TOKEN_STALE_MS) tokens.delete(token);
  }
}

// --- Levelaufbau ---------------------------------------------------------
function buildLevel() {
  const grid = [];
  const gates = [];
  const plates = [];
  const crateSpawns = [];
  const spawns = {};
  let keys = 0;

  for (let y = 0; y < MAP.length; y++) {
    const row = [];
    for (let x = 0; x < MAP[y].length; x++) {
      let ch = MAP[y][x];
      if (ch === 'f') {
        spawns[1] = { x, y };
        ch = FLOOR;
      } else if (ch === 'b') {
        spawns[2] = { x, y };
        ch = FLOOR;
      } else if (ch === 'C') {
        crateSpawns.push({ x, y });
        ch = FLOOR;
      } else if (ch === GATE_CLOSED) {
        gates.push({ x, y });
      } else if (ch === PLATE) {
        plates.push({ x, y });
      } else if (ch === KEY) {
        keys++;
      }
      row.push(ch);
    }
    grid.push(row);
  }

  state.grid = grid;
  state.gates = gates;
  state.plates = plates;
  state.crateSpawns = crateSpawns;
  state.spawns = spawns;
  state.keysNeeded = keys;
}

function resetLevel() {
  buildLevel();
  state.crates = state.crateSpawns.map((c) => ({ x: c.x, y: c.y }));
  state.slimes = SLIME_SPAWNS.map((s) => ({ x: s.x, y: s.y }));
  state.keysCollected = 0;
  state.won = false;
  state.log = ['Die Hoehle liegt vor euch. Findet beide Schluessel!'];
  for (const p of state.players) {
    if (!p) continue;
    p.x = state.spawns[p.id].x;
    p.y = state.spawns[p.id].y;
    p.lastMove = 0;
  }
  updateGates();
  state.version++;
}

// --- Helfer --------------------------------------------------------------
function tileAt(x, y) {
  if (y < 0 || y >= state.grid.length) return WALL;
  const row = state.grid[y];
  if (x < 0 || x >= row.length) return WALL;
  return row[x];
}

function playerAt(x, y) {
  return state.players.find((p) => p && p.x === x && p.y === y) || null;
}

function crateAt(x, y) {
  return state.crates.find((c) => c.x === x && c.y === y) || null;
}

function slimeAt(x, y) {
  return state.slimes.find((s) => s.x === x && s.y === y) || null;
}

function say(msg) {
  state.log.push(msg);
  if (state.log.length > 40) state.log.shift();
  state.version++;
}

function updateGates() {
  const pressed = state.plates.some((pt) => crateAt(pt.x, pt.y) || playerAt(pt.x, pt.y));
  for (const g of state.gates) {
    const occupied = playerAt(g.x, g.y) || crateAt(g.x, g.y);
    state.grid[g.y][g.x] = pressed || occupied ? GATE_OPEN : GATE_CLOSED;
  }
}

function checkSlimeHit(pl) {
  if (!slimeAt(pl.x, pl.y)) return;
  const sp = state.spawns[pl.id];
  pl.x = sp.x;
  pl.y = sp.y;
  say('\u{1F7E2} Eine Schleimkugel erwischt ' + pl.name + '! Zurueck zum Start.');
}

// --- Bewegung ------------------------------------------------------------
function move(pid, dx, dy) {
  const pl = state.players[pid];
  if (!pl || !state.spawns[pid]) return;
  if (state.won) return;
  if (Math.abs(dx) + Math.abs(dy) !== 1) return;

  const now = Date.now();
  if (now - pl.lastMove < MOVE_COOLDOWN_MS) return;
  pl.lastMove = now;

  const nx = pl.x + dx;
  const ny = pl.y + dy;
  const t = tileAt(nx, ny);

  if (t === WALL) return;
  if (t === GATE_CLOSED) {
    say(pl.name + ': Das Tor ist zu. Etwas muss die Druckplatte halten.');
    return;
  }
  if (t === NARROW && pl.id !== 1) {
    say(pl.name + ' passt nicht durch die enge Spalte - nur Flink schluepft hindurch.');
    return;
  }

  const crate = crateAt(nx, ny);
  if (crate) {
    if (pl.id !== 2) {
      say(pl.name + ' kann die Kiste nicht bewegen - Brumm ist der Starke.');
      return;
    }
    const bx = nx + dx;
    const by = ny + dy;
    const bt = tileAt(bx, by);
    if (bt === WALL || bt === GATE_CLOSED) {
      say('Die Kiste klemmt an der Wand.');
      return;
    }
    if (bt === NARROW) {
      say('Die Kiste passt nicht durch die enge Spalte.');
      return;
    }
    if (crateAt(bx, by)) {
      say('Da steht schon eine Kiste.');
      return;
    }
    if (playerAt(bx, by)) {
      say('Da steht jemand im Weg.');
      return;
    }
    crate.x = bx;
    crate.y = by;
    say('Brumm schiebt die Kiste.');
  }

  if (playerAt(nx, ny)) return;

  pl.x = nx;
  pl.y = ny;

  if (t === KEY) {
    state.grid[ny][nx] = FLOOR;
    state.keysCollected++;
    say('\u{1F511} Schluessel gefunden! (' + state.keysCollected + '/' + state.keysNeeded + ')');
  } else if (t === TREASURE) {
    if (state.keysCollected >= state.keysNeeded) {
      state.won = true;
      say('\u{1F3C6} Geschafft! Ihr habt den Schatz gefunden!');
    } else {
      const missing = state.keysNeeded - state.keysCollected;
      say('Die Truhe ist verschlossen. Es fehlen noch ' + missing + ' Schluessel.');
    }
  }

  updateGates();
  checkSlimeHit(pl);
  state.version++;
}

// --- Schleimkugeln -------------------------------------------------------
function tickSlimes() {
  if (state.won) return;
  let changed = false;
  for (const s of state.slimes) {
    const dirs = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ].sort(() => Math.random() - 0.5);

    for (const [dx, dy] of dirs) {
      const nx = s.x + dx;
      const ny = s.y + dy;
      const t = tileAt(nx, ny);
      if (t === WALL || t === GATE_CLOSED) continue;
      if (slimeAt(nx, ny)) continue;

      const victim = playerAt(nx, ny);
      s.x = nx;
      s.y = ny;
      changed = true;

      if (victim) {
        const sp = state.spawns[victim.id];
        victim.x = sp.x;
        victim.y = sp.y;
        say('\u{1F7E2} Eine Schleimkugel erwischt ' + victim.name + '! Zurueck zum Start.');
      }
      break;
    }
  }
  if (changed) state.version++;
}

// --- Spieler / Tokens ----------------------------------------------------
function join(token) {
  const existing = typeof token === 'string' ? token : null;
  const known = existing ? tokens.get(existing) : null;
  if (known) {
    known.lastSeen = Date.now();
    return { token: existing, playerId: known.playerId };
  }

  pruneStaleTokens();

  const used = new Set([...tokens.values()].map((info) => info.playerId));
  let playerId = 0;
  for (const id of [1, 2]) {
    if (!used.has(id)) {
      playerId = id;
      break;
    }
  }

  if (!playerId) {
    return { token: existing || crypto.randomUUID(), playerId: 0, spectator: true };
  }

  const newToken = existing || crypto.randomUUID();
  tokens.set(newToken, { playerId, lastSeen: Date.now() });
  return { token: newToken, playerId };
}

function snapshot() {
  return {
    version: state.version,
    grid: state.grid.map((row) => row.join('')),
    crates: state.crates,
    slimes: state.slimes,
    players: state.players
      .filter(Boolean)
      .map((p) => ({ id: p.id, name: p.name, x: p.x, y: p.y })),
    keysCollected: state.keysCollected,
    keysNeeded: state.keysNeeded,
    won: state.won,
    log: state.log.slice(-8),
    heroes: HEROES,
  };
}

// --- HTTP ----------------------------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

function sendJson(res, obj, status = 200) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 4096) req.destroy();
    });
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  const pathname = url.pathname;

  if (pathname === '/api/state') {
    const token = url.searchParams.get('token');
    if (token) touchToken(token);
    return sendJson(res, snapshot());
  }

  if (pathname === '/api/join' && req.method === 'POST') {
    const body = await readBody(req);
    return sendJson(res, join(body.token));
  }

  if (pathname === '/api/move' && req.method === 'POST') {
    const body = await readBody(req);
    const info = tokens.get(body.token);
    if (!info) return sendJson(res, { error: 'unbekanntes Token' }, 403);
    info.lastSeen = Date.now();
    const dx = Number(body.dx) || 0;
    const dy = Number(body.dy) || 0;
    move(info.playerId, dx, dy);
    return sendJson(res, snapshot());
  }

  if (pathname === '/api/reset' && req.method === 'POST') {
    resetLevel();
    return sendJson(res, snapshot());
  }

  const relative = path.normalize(pathname === '/' ? 'index.html' : pathname.replace(/^[/\\]+/, ''));
  const abs = path.join(PUBLIC_DIR, relative);
  if (!abs.startsWith(PUBLIC_DIR)) return sendJson(res, { error: 'verboten' }, 403);

  fs.readFile(abs, (err, data) => {
    if (err) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      return res.end('Nicht gefunden');
    }
    res.writeHead(200, {
      'content-type': MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-store',
    });
    res.end(data);
  });
});

// --- Start ---------------------------------------------------------------
function lanAddresses() {
  const out = [];
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const ni of interfaces[name] || []) {
      if (ni.family === 'IPv4' && !ni.internal) out.push(ni.address);
    }
  }
  return out;
}

buildLevel();
for (const id of [1, 2]) {
  state.players[id] = {
    id,
    name: HEROES[id].name,
    x: state.spawns[id].x,
    y: state.spawns[id].y,
    lastMove: 0,
  };
}
resetLevel();

setInterval(tickSlimes, SLIME_TICK_MS);

server.listen(PORT, '0.0.0.0', () => {
  console.log('');
  console.log('  \u{1F56F}\u{FE0F}  Hoehlenabenteuer laeuft!');
  console.log('');
  console.log('  Auf diesem Rechner:  http://localhost:' + PORT + '/');
  for (const ip of lanAddresses()) {
    console.log('  Im LAN:              http://' + ip + ':' + PORT + '/');
  }
  console.log('');
  console.log('  Zwei Spieler, zwei Browser. Viel Spass!');
  console.log('  Beenden mit Strg + C');
  console.log('');
});
