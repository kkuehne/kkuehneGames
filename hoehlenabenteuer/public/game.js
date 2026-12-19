'use strict';

const TILE = 32;
const COLS = 24;
const ROWS = 16;

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

const statusEl = document.getElementById('status');
const heroLine = document.getElementById('heroLine');
const keyLine = document.getElementById('keyLine');
const teamEl = document.getElementById('team');
const logEl = document.getElementById('log');
const winEl = document.getElementById('win');
const spectatorEl = document.getElementById('spectator');

// sessionStorage statt localStorage: jeder Tab ist ein eigener Spieler
let token = sessionStorage.getItem('hoehle-token');
let playerId = 0;
let latest = null;
let lastVersion = -1;
let heroStatusShown = false;

const COLORS = {
  wall: '#2b3b57',
  wallTop: '#3a4d6f',
  floor: '#101a2c',
  floorAlt: '#0d1626',
  narrow: '#1b2740',
  plate: '#24344f',
  platePressed: '#3f6b3f',
  gate: '#7c2d12',
  gateOpen: '#1f3a2b',
  treasure: '#3b2d10',
};

// --- Server-Kommunikation -------------------------------------------------
async function api(pathname, body) {
  const options =
    body === undefined
      ? { method: 'GET' }
      : {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        };
  const res = await fetch(pathname, options);
  return res.json();
}

async function joinGame() {
  const result = await api('/api/join', { token: token || undefined });
  token = result.token;
  playerId = result.playerId || 0;
  sessionStorage.setItem('hoehle-token', token);

  if (result.spectator || !playerId) {
    spectatorEl.classList.remove('hidden');
    statusEl.textContent = 'Zuschauer-Modus';
  } else {
    const hero = heroLabel(playerId);
    statusEl.textContent = 'Du spielst ' + hero.name + ' – ' + hero.trait;
    statusEl.classList.add('yours');
  }
}

async function sendMove(dx, dy) {
  if (!token || !playerId || !latest || latest.won) return;
  try {
    let snap = await api('/api/move', { token, dx, dy });
    if (snap && snap.error) {
      // Held wurde neu vergeben (Tab war zu lange still) -> neu anmelden
      await joinGame();
      if (!playerId) return;
      snap = await api('/api/move', { token, dx, dy });
    }
    if (snap && !snap.error) apply(snap);
  } catch {
    /* Verbindung kurz weg – nächster Poll holt den Zustand */
  }
}

async function resetGame() {
  try {
    const snap = await api('/api/reset', {});
    apply(snap);
    winEl.classList.add('hidden');
  } catch {
    /* ignorieren */
  }
}

async function poll() {
  try {
    const snap = await api('/api/state' + (token ? '?token=' + encodeURIComponent(token) : ''));
    if (snap.version !== lastVersion) apply(snap);
  } catch {
    statusEl.textContent = 'Keine Verbindung zum Server …';
  }
}

// --- Zustand übernehmen ---------------------------------------------------
function heroLabel(id) {
  if (latest && latest.heroes && latest.heroes[id]) return latest.heroes[id];
  return { name: 'Held ' + id, color: '#94a3b8', trait: '', emoji: '🙂' };
}

function apply(snap) {
  latest = snap;
  lastVersion = snap.version;
  render(snap);
  renderPanel(snap);

  // Der Status beim Beitritt kennt die Heldennamen noch nicht (kein Spielstand da).
  // Sobald der erste Snapshot vorliegt, hier korrigieren.
  if (playerId && snap.heroes && snap.heroes[playerId] && !heroStatusShown) {
    const hero = snap.heroes[playerId];
    statusEl.textContent = 'Du spielst ' + hero.name + ' – ' + hero.trait;
    statusEl.classList.add('yours');
    heroStatusShown = true;
  }
}

function renderPanel(snap) {
  const me = snap.players.find((p) => p && p.id === playerId);

  if (me) {
    const hero = heroLabel(playerId);
    heroLine.textContent = hero.name + ' – ' + hero.trait;
    heroLine.style.color = hero.color;
  } else if (playerId) {
    heroLine.textContent = 'Noch nicht verbunden.';
  } else {
    heroLine.textContent = 'Zuschauer';
  }

  keyLine.textContent = snap.keysCollected + ' / ' + snap.keysNeeded;
  keyLine.style.color = snap.keysCollected >= snap.keysNeeded ? '#4ade80' : 'inherit';

  teamEl.innerHTML = '';
  for (const p of snap.players) {
    if (!p) continue;
    const hero = heroLabel(p.id);
    const li = document.createElement('li');
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.style.background = hero.color;
    const label = document.createElement('span');
    label.textContent = hero.name;
    if (p.id === playerId) label.className = 'you';
    li.append(dot, label);
    if (p.id === playerId) {
      const you = document.createElement('span');
      you.textContent = '(du)';
      you.style.color = 'var(--muted)';
      li.append(you);
    }
    teamEl.append(li);
  }

  logEl.innerHTML = '';
  for (const line of snap.log) {
    const li = document.createElement('li');
    li.textContent = line;
    logEl.append(li);
  }

  winEl.classList.toggle('hidden', !snap.won);
}

// --- Zeichnen -------------------------------------------------------------
function drawTile(ch, x, y, pressed) {
  const px = x * TILE;
  const py = y * TILE;

  const checker = (x + y) % 2 === 0 ? COLORS.floor : COLORS.floorAlt;
  ctx.fillStyle = checker;
  ctx.fillRect(px, py, TILE, TILE);

  if (ch === '#') {
    ctx.fillStyle = COLORS.wall;
    ctx.fillRect(px, py, TILE, TILE);
    ctx.fillStyle = COLORS.wallTop;
    ctx.fillRect(px, py, TILE, 4);
    return;
  }

  if (ch === ',') {
    ctx.fillStyle = COLORS.narrow;
    ctx.fillRect(px + 8, py, TILE - 16, TILE);
    ctx.strokeStyle = '#38bdf8';
    ctx.globalAlpha = 0.5;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(px + 16, py + 4);
    ctx.lineTo(px + 16, py + TILE - 4);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    return;
  }

  if (ch === 'P') {
    ctx.fillStyle = pressed ? COLORS.platePressed : COLORS.plate;
    ctx.beginPath();
    ctx.arc(px + 16, py + 16, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = pressed ? '#6ee7a8' : '#4a6a94';
    ctx.lineWidth = 2;
    ctx.stroke();
    return;
  }

  if (ch === 'G' || ch === 'g') {
    if (ch === 'G') {
      ctx.fillStyle = COLORS.gate;
      ctx.fillRect(px + 4, py, TILE - 8, TILE);
      ctx.strokeStyle = '#c2410c';
      ctx.lineWidth = 2;
      for (let i = 1; i < 4; i++) {
        ctx.beginPath();
        ctx.moveTo(px + 4, py + i * 8);
        ctx.lineTo(px + TILE - 4, py + i * 8);
        ctx.stroke();
      }
    } else {
      ctx.fillStyle = COLORS.gateOpen;
      ctx.fillRect(px + 4, py, TILE - 8, TILE);
    }
    return;
  }

  if (ch === 'T') {
    ctx.fillStyle = COLORS.treasure;
    ctx.fillRect(px, py, TILE, TILE);
  }
}

function drawGlyph(glyph, x, y, size) {
  ctx.font = (size || 22) + 'px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(glyph, x * TILE + TILE / 2, y * TILE + TILE / 2 + 1);
}

function render(snap) {
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const pressed = snap.crates.some((c) => {
    const ch = snap.grid[c.y][c.x];
    return ch === 'P';
  }) || snap.players.some((p) => p && snap.grid[p.y][p.x] === 'P');

  for (let y = 0; y < ROWS; y++) {
    const row = snap.grid[y] || '';
    for (let x = 0; x < COLS; x++) {
      drawTile(row[x] || '#', x, y, pressed);
    }
  }

  // Schlüssel und Schatz
  for (let y = 0; y < ROWS; y++) {
    const row = snap.grid[y] || '';
    for (let x = 0; x < COLS; x++) {
      const ch = row[x];
      if (ch === 'K') drawGlyph('🔑', x, y);
      else if (ch === 'T') drawGlyph(snap.won ? '🏆' : '🎁', x, y);
    }
  }

  // Kisten
  for (const c of snap.crates) drawGlyph('📦', c.x, c.y);

  // Schleimkugeln
  for (const s of snap.slimes) drawGlyph('🟢', s.x, s.y, 20);

  // Helden
  for (const p of snap.players) {
    if (!p) continue;
    const hero = heroLabel(p.id);
    const cx = p.x * TILE + TILE / 2;
    const cy = p.y * TILE + TILE / 2;

    ctx.beginPath();
    ctx.arc(cx, cy, 13, 0, Math.PI * 2);
    ctx.fillStyle = hero.color;
    ctx.globalAlpha = 0.85;
    ctx.fill();
    ctx.globalAlpha = 1;

    if (p.id === playerId) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }

    drawGlyph(hero.emoji || '🙂', p.x, p.y, 22);

    ctx.fillStyle = '#dbeafe';
    ctx.font = '600 10px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(hero.name, cx, p.y * TILE + TILE - 2);
  }
}

// --- Eingabe --------------------------------------------------------------
const KEYMAP = {
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  w: [0, -1],
  s: [0, 1],
  a: [-1, 0],
  d: [1, 0],
};

window.addEventListener('keydown', (event) => {
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  const mv = KEYMAP[key];
  if (!mv) return;
  event.preventDefault();
  sendMove(mv[0], mv[1]);
});

for (const button of document.querySelectorAll('#dpad .pad')) {
  const dx = Number(button.dataset.dx);
  const dy = Number(button.dataset.dy);
  const fire = (event) => {
    event.preventDefault();
    sendMove(dx, dy);
  };
  button.addEventListener('touchstart', fire, { passive: false });
  button.addEventListener('mousedown', fire);
}

document.getElementById('reset').addEventListener('click', resetGame);
document.getElementById('again').addEventListener('click', resetGame);
document.getElementById('spectatorOk').addEventListener('click', () => {
  spectatorEl.classList.add('hidden');
});

// --- Start ----------------------------------------------------------------
(async function start() {
  try {
    await joinGame();
  } catch {
    statusEl.textContent = 'Server nicht erreichbar.';
  }
  await poll();
  setInterval(poll, 250);
})();
