// Arena3D - Client
// Three.js kommt per CDN (jsDelivr, mit unpkg als Ausweichweg).

const overlay = document.getElementById('overlay');
const overlayText = document.getElementById('overlayText');
const overlayHint = document.getElementById('overlayHint');
const scoresEl = document.getElementById('scores');
const statusEl = document.getElementById('status');
const connectionEl = document.getElementById('connection');
const hitflash = document.getElementById('hitflash');
const healthPanel = document.getElementById('healthPanel');
const healthNumber = document.getElementById('healthNumber');
const healthFill = document.getElementById('healthFill');
const deathOverlay = document.getElementById('deathOverlay');
const respawnCountdown = document.getElementById('respawnCountdown');

const MAX_HP = 100;

let THREE;
try {
  THREE = await import('three');
} catch (primaryError) {
  try {
    THREE = await import('https://unpkg.com/three@0.169.0/build/three.module.js');
  } catch (fallbackError) {
    overlayText.textContent = 'Three.js konnte nicht geladen werden';
    overlayHint.textContent = 'Diese Seite braucht Internet für das CDN.';
    throw fallbackError;
  }
}

// --- Konstanten ----------------------------------------------------------
const PLAYER_RADIUS = 0.55;
const MOVE_SPEED = 8.4;
const JUMP_SPEED = 9.6;
const GRAVITY = -26;
const CAMERA_DISTANCE = 6.2;
const MOUSE_SENSITIVITY = 0.0022;
const SHOOT_COOLDOWN_MS = 190;
const SEND_HZ = 20;
const UP = new THREE.Vector3(0, 1, 0);

// --- Netzwerk ------------------------------------------------------------
const socket = io();

let myId = null;
let arenaHalf = 28;
let spawn = { x: 0, z: 0 };

// --- Three.js Grundgerüst ------------------------------------------------
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x070d18);
scene.fog = new THREE.Fog(0x070d18, 52, 105);

const camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.1, 400);
camera.position.set(0, 5, 8);

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// --- Licht ---------------------------------------------------------------
scene.add(new THREE.HemisphereLight(0x9ec5ff, 0x0a1220, 1.1));

const sun = new THREE.DirectionalLight(0xfff1d6, 2.4);
sun.position.set(22, 34, 16);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -38;
sun.shadow.camera.right = 38;
sun.shadow.camera.top = 38;
sun.shadow.camera.bottom = -38;
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 110;
sun.shadow.bias = -0.0006;
scene.add(sun);
scene.add(sun.target);

const cyanLight = new THREE.PointLight(0x22d3ee, 90, 55, 2);
cyanLight.position.set(-20, 7, -16);
scene.add(cyanLight);

const magentaLight = new THREE.PointLight(0xf472b6, 90, 55, 2);
magentaLight.position.set(20, 7, 16);
scene.add(magentaLight);

const amberLight = new THREE.PointLight(0xfbbf24, 70, 45, 2);
amberLight.position.set(0, 9, 0);
scene.add(amberLight);

// --- Boden ---------------------------------------------------------------
const ARENA_SIZE = arenaHalf * 2;
const floorGeometry = new THREE.PlaneGeometry(ARENA_SIZE, ARENA_SIZE);
const floorMaterial = new THREE.MeshStandardMaterial({
  color: 0x16233a,
  roughness: 0.82,
  metalness: 0.22,
});
const floor = new THREE.Mesh(floorGeometry, floorMaterial);
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);

const grid = new THREE.GridHelper(ARENA_SIZE, ARENA_SIZE / 2, 0x2b4a76, 0x1a2c46);
grid.position.y = 0.01;
grid.material.transparent = true;
grid.material.opacity = 0.55;
scene.add(grid);

// Spielfeldrand als Leuchtlinie
const borderPoints = [
  new THREE.Vector3(-arenaHalf, 0.05, -arenaHalf),
  new THREE.Vector3(arenaHalf, 0.05, -arenaHalf),
  new THREE.Vector3(arenaHalf, 0.05, arenaHalf),
  new THREE.Vector3(-arenaHalf, 0.05, arenaHalf),
  new THREE.Vector3(-arenaHalf, 0.05, -arenaHalf),
];
const border = new THREE.Line(
  new THREE.BufferGeometry().setFromPoints(borderPoints),
  new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.75 })
);
scene.add(border);

// --- Kisten --------------------------------------------------------------
/** @type {Array<{x:number,z:number,w:number,d:number,h:number,y:number}>} */
let crates = [];

function buildCrates(list) {
  crates = list;
  const edgeMaterial = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.14 });

  for (const crate of list) {
    const geometry = new THREE.BoxGeometry(crate.w, crate.h, crate.d);
    const material = new THREE.MeshStandardMaterial({
      color: crate.color,
      roughness: 0.55,
      metalness: 0.18,
      emissive: crate.color,
      emissiveIntensity: 0.14,
    });

    const box = new THREE.Mesh(geometry, material);
    box.position.set(crate.x, crate.y, crate.z);
    box.castShadow = true;
    box.receiveShadow = true;
    scene.add(box);

    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geometry), edgeMaterial);
    edges.position.copy(box.position);
    scene.add(edges);
  }
}

function groundHeightAt(x, z) {
  let height = 0;
  for (const crate of crates) {
    const inX = Math.abs(x - crate.x) <= crate.w / 2 + PLAYER_RADIUS * 0.35;
    const inZ = Math.abs(z - crate.z) <= crate.d / 2 + PLAYER_RADIUS * 0.35;
    if (!inX || !inZ) continue;
    const top = crate.y + crate.h / 2;
    if (top > height) height = top;
  }
  return height;
}

function resolveCrateCollisions(position) {
  for (const crate of crates) {
    const top = crate.y + crate.h / 2;
    if (position.y >= top - 0.08) continue;

    const minX = crate.x - crate.w / 2;
    const maxX = crate.x + crate.w / 2;
    const minZ = crate.z - crate.d / 2;
    const maxZ = crate.z + crate.d / 2;

    const closestX = Math.min(maxX, Math.max(position.x, minX));
    const closestZ = Math.min(maxZ, Math.max(position.z, minZ));
    const dx = position.x - closestX;
    const dz = position.z - closestZ;
    const distanceSq = dx * dx + dz * dz;

    if (distanceSq >= PLAYER_RADIUS * PLAYER_RADIUS) continue;

    if (distanceSq > 1e-6) {
      const distance = Math.sqrt(distanceSq);
      const push = (PLAYER_RADIUS - distance) / distance;
      position.x += dx * push;
      position.z += dz * push;
    } else {
      const pushLeft = Math.abs(position.x - minX);
      const pushRight = Math.abs(position.x - maxX);
      const pushBack = Math.abs(position.z - minZ);
      const pushFront = Math.abs(position.z - maxZ);
      const smallest = Math.min(pushLeft, pushRight, pushBack, pushFront);
      if (smallest === pushLeft) position.x = minX - PLAYER_RADIUS;
      else if (smallest === pushRight) position.x = maxX + PLAYER_RADIUS;
      else if (smallest === pushBack) position.z = minZ - PLAYER_RADIUS;
      else position.z = maxZ + PLAYER_RADIUS;
    }
  }
}

// --- Spielfiguren --------------------------------------------------------
function makeFigure(color) {
  const group = new THREE.Group();

  const bodyMaterial = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.42,
    metalness: 0.3,
    emissive: color,
    emissiveIntensity: 0.18,
  });
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.42, 0.8, 8, 18), bodyMaterial);
  body.position.y = 0.98;
  body.castShadow = true;
  group.add(body);

  const visorMaterial = new THREE.MeshStandardMaterial({
    color: 0x08111f,
    emissive: 0xbfe9ff,
    emissiveIntensity: 1.6,
    roughness: 0.2,
    metalness: 0.6,
  });
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.2, 0.12), visorMaterial);
  visor.position.set(0, 1.34, -0.34);
  visor.castShadow = true;
  group.add(visor);

  const shoulderMaterial = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.5,
    metalness: 0.45,
    emissive: color,
    emissiveIntensity: 0.1,
  });
  const shoulder = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.16, 0.34), shoulderMaterial);
  shoulder.position.set(0, 1.12, 0);
  shoulder.castShadow = true;
  group.add(shoulder);

  const feetMaterial = new THREE.MeshStandardMaterial({ color: 0x101a2b, roughness: 0.7 });
  const feet = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.42, 0.14, 16), feetMaterial);
  feet.position.y = 0.07;
  feet.castShadow = true;
  group.add(feet);

  // Namensschild
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const texture = new THREE.CanvasTexture(canvas);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false }));
  sprite.scale.set(2.2, 0.55, 1);
  sprite.position.y = 2.15;
  group.add(sprite);

  // Lebensbalken ueber dem Kopf (nur bei Mitspielern sichtbar)
  const hpCanvas = document.createElement('canvas');
  hpCanvas.width = 192;
  hpCanvas.height = 40;
  const hpTexture = new THREE.CanvasTexture(hpCanvas);
  const hpBar = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: hpTexture, transparent: true, depthWrite: false, depthTest: false })
  );
  hpBar.scale.set(1.9, 0.4, 1);
  hpBar.position.y = 2.7;
  group.add(hpBar);

  const figure = {
    group,
    sprite,
    canvas,
    texture,
    hpBar,
    hpCanvas,
    hpTexture,
    lastHp: -1,
  };
  paintHpBar(figure, MAX_HP);

  return figure;
}

function paintHpBar(figure, hp) {
  const value = Math.round(hp);
  if (figure.lastHp === value) return;
  figure.lastHp = value;

  const canvas = figure.hpCanvas;
  const ctx = canvas.getContext('2d');
  const width = canvas.width;
  const height = canvas.height;

  ctx.clearRect(0, 0, width, height);

  ctx.fillStyle = 'rgba(6, 12, 22, 0.85)';
  ctx.fillRect(0, 6, width, height - 12);

  const ratio = Math.max(0, Math.min(1, value / MAX_HP));
  ctx.fillStyle = hpColor(ratio);
  ctx.fillRect(3, 9, (width - 6) * ratio, height - 18);

  ctx.strokeStyle = 'rgba(200, 225, 255, 0.6)';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 7, width - 2, height - 14);

  figure.hpTexture.needsUpdate = true;
}

function hpColor(ratio) {
  if (ratio > 0.6) return '#4ade80';
  if (ratio > 0.3) return '#facc15';
  return '#f87171';
}

function paintNameTag(figure, name, color) {
  const ctx = figure.canvas.getContext('2d');
  ctx.clearRect(0, 0, figure.canvas.width, figure.canvas.height);
  ctx.font = 'bold 30px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#' + color.toString(16).padStart(6, '0');
  ctx.fillText(name, figure.canvas.width / 2, figure.canvas.height / 2);
  figure.texture.needsUpdate = true;
}

// --- Spieler -------------------------------------------------------------
const figures = new Map(); // id -> { figure, name, color, target: Vector3, targetRy }
let me = { figure: null, name: 'Du', color: 0x38bdf8 };
let scoreboard = [];

const position = new THREE.Vector3(spawn.x, 0, spawn.z);
let velocityY = 0;
let grounded = true;
let yaw = 0;
let pitch = 0.16;
let lastShotAt = 0;
let pointerLocked = false;
let dead = false;
let respawnTimerId = null;

function updateHealth(hp) {
  const value = Math.max(0, Math.round(hp));
  const ratio = Math.max(0, Math.min(1, value / MAX_HP));
  const color = hpColor(ratio);

  healthNumber.textContent = value;
  healthNumber.style.color = color;
  healthNumber.style.textShadow = '0 0 18px ' + color + '99';
  healthFill.style.width = ratio * 100 + '%';
  healthFill.style.background = 'linear-gradient(90deg, ' + color + 'aa, ' + color + ')';
}

function startRespawnCountdown(seconds) {
  if (respawnTimerId) clearInterval(respawnTimerId);

  const total = Math.max(1, seconds);
  const startedAt = performance.now();
  respawnCountdown.textContent = 'Respawn in ' + Math.ceil(total) + '…';

  respawnTimerId = setInterval(() => {
    const elapsed = (performance.now() - startedAt) / 1000;
    const remaining = total - elapsed;

    if (remaining <= 0) {
      respawnCountdown.textContent = 'Respawn …';
      clearInterval(respawnTimerId);
      respawnTimerId = null;
      return;
    }
    respawnCountdown.textContent = 'Respawn in ' + Math.ceil(remaining) + '…';
  }, 100);
}

function addPlayer(player) {
  const figure = makeFigure(player.color);
  paintNameTag(figure, player.name, player.color);
  figure.group.position.set(player.x, player.y, player.z);
  scene.add(figure.group);

  figures.set(player.id, {
    figure,
    name: player.name,
    color: player.color,
    target: new THREE.Vector3(player.x, player.y, player.z),
    targetRy: player.ry || 0,
  });

  if (player.id === myId) {
    me = { figure, name: player.name, color: player.color };
    figure.hpBar.visible = false; // eigener Balken steht gross im HUD
    updateHealth(player.hp == null ? MAX_HP : player.hp);
  } else {
    paintHpBar(figure, player.hp == null ? MAX_HP : player.hp);
    figure.group.visible = player.alive !== false;
  }
  updateScoreboard();
}

function removePlayer(id) {
  const entry = figures.get(id);
  if (entry) {
    scene.remove(entry.figure.group);
    figures.delete(id);
  }
  if (id === myId) {
    me.figure = null;
  }
  updateScoreboard();
}

let lastScoreSignature = '';

function updateScoreboard() {
  const rows = scoreboard.length
    ? scoreboard
    : [...figures.entries()].map(([id, entry]) => ({
        id,
        name: entry.name,
        color: entry.color,
        score: 0,
      }));

  // Nur neu bauen, wenn sich wirklich etwas geaendert hat (Snapshots kommen 30x/s)
  const signature =
    rows.map((row) => row.id + ':' + row.name + ':' + row.score).join('|') + '#' + myId;
  if (signature === lastScoreSignature) return;
  lastScoreSignature = signature;

  scoresEl.innerHTML = '';
  const sorted = [...rows].sort((a, b) => b.score - a.score);
  for (const row of sorted) {
    const li = document.createElement('li');
    if (row.id === myId) li.classList.add('me');

    const swatch = document.createElement('span');
    swatch.className = 'swatch';
    swatch.style.background = '#' + row.color.toString(16).padStart(6, '0');

    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = row.name;

    const points = document.createElement('span');
    points.className = 'points';
    points.textContent = row.score;

    li.append(swatch, name, points);
    scoresEl.append(li);
  }
}

// --- Projektile & Effekte ------------------------------------------------
const projectileMeshes = new Map(); // id -> Mesh
const effects = []; // { mesh, life, maxLife }

const projectileGeometry = new THREE.SphereGeometry(0.17, 10, 10);

function impactEffect(x, y, z, color) {
  const material = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.3, 10, 10), material);
  mesh.position.set(x, y, z);
  scene.add(mesh);
  effects.push({ mesh, life: 0, maxLife: 0.42 });
}

function updateProjectiles(list) {
  const seen = new Set();

  for (const projectile of list) {
    seen.add(projectile.id);
    let mesh = projectileMeshes.get(projectile.id);

    if (!mesh) {
      const material = new THREE.MeshBasicMaterial({
        color: projectile.color,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      mesh = new THREE.Mesh(projectileGeometry, material);
      scene.add(mesh);
      projectileMeshes.set(projectile.id, mesh);
    }

    mesh.position.set(projectile.x, projectile.y, projectile.z);
  }

  for (const [id, mesh] of projectileMeshes) {
    if (seen.has(id)) continue;
    scene.remove(mesh);
    mesh.material.dispose();
    projectileMeshes.delete(id);
  }
}

// --- Eingabe -------------------------------------------------------------
const keys = new Set();

window.addEventListener('keydown', (event) => {
  if (event.code === 'Space') event.preventDefault();
  keys.add(event.code);
});

window.addEventListener('keyup', (event) => {
  keys.delete(event.code);
});

window.addEventListener('blur', () => keys.clear());

function requestLock() {
  renderer.domElement.requestPointerLock();
}

overlay.addEventListener('click', requestLock);
renderer.domElement.addEventListener('click', requestLock);

document.addEventListener('pointerlockchange', () => {
  pointerLocked = document.pointerLockElement === renderer.domElement;
  overlay.classList.toggle('hidden', pointerLocked);
  if (!pointerLocked) {
    overlayText.textContent = 'Weiterklicken zum Spielen';
    overlayHint.textContent = 'Maus wird gefangen · ESC gibt sie wieder frei';
  }
});

document.addEventListener('mousemove', (event) => {
  if (!pointerLocked) return;
  yaw -= event.movementX * MOUSE_SENSITIVITY;
  pitch = Math.min(0.85, Math.max(-0.45, pitch + event.movementY * MOUSE_SENSITIVITY * 0.8));
});

document.addEventListener('mousedown', (event) => {
  if (event.button === 0 && pointerLocked) shoot();
});

window.addEventListener('contextmenu', (event) => event.preventDefault());

function shoot() {
  if (dead) return;
  const now = performance.now();
  if (now - lastShotAt < SHOOT_COOLDOWN_MS) return;
  lastShotAt = now;

  const cameraDirection = new THREE.Vector3();
  camera.getWorldDirection(cameraDirection);

  const origin = new THREE.Vector3(position.x, position.y + 1.15, position.z);
  const aimPoint = camera.position.clone().add(cameraDirection.multiplyScalar(70));
  const direction = aimPoint.sub(origin).normalize();

  socket.emit('shoot', {
    x: origin.x,
    y: origin.y,
    z: origin.z,
    dx: direction.x,
    dy: direction.y,
    dz: direction.z,
  });

  impactEffect(origin.x + direction.x * 0.7, origin.y + direction.y * 0.7, origin.z + direction.z * 0.7, me.color);
}

// --- Netzwerk-Ereignisse -------------------------------------------------
socket.on('connect', () => {
  connectionEl.classList.add('online');
  connectionEl.classList.remove('offline');
  statusEl.textContent = 'verbunden';
});

socket.on('disconnect', () => {
  connectionEl.classList.remove('online');
  connectionEl.classList.add('offline');
  statusEl.textContent = 'Verbindung weg';
  overlayText.textContent = 'Verbindung verloren';
  overlayHint.textContent = 'Seite neu laden zum Weiterspielen';
  overlay.classList.remove('hidden');
});

socket.on('arena-full', (data) => {
  overlayText.textContent = 'Arena ist voll';
  overlayHint.textContent = 'Maximal ' + data.max + ' Spieler gleichzeitig.';
});

socket.on('welcome', (data) => {
  myId = data.youId;
  arenaHalf = data.arenaHalf;
  spawn = data.spawn;

  position.set(spawn.x, 0, spawn.z);
  velocityY = 0;

  buildCrates(data.crates);
  scoreboard = data.players;
  for (const player of data.players) addPlayer(player);
  updateScoreboard();

  statusEl.textContent = 'bereit';
});

socket.on('player-joined', (player) => {
  if (!figures.has(player.id)) addPlayer(player);
  if (!scoreboard.some((row) => row.id === player.id)) scoreboard.push(player);
  updateScoreboard();
});

socket.on('player-left', (data) => {
  removePlayer(data.id);
  scoreboard = scoreboard.filter((row) => row.id !== data.id);
  updateScoreboard();
});

socket.on('snapshot', (data) => {
  const seen = new Set();

  for (const player of data.players) {
    seen.add(player.id);

    if (player.id === myId) {
      if (!dead) updateHealth(player.hp);
      continue;
    }

    const entry = figures.get(player.id);
    if (!entry) {
      addPlayer(player);
      continue;
    }
    entry.target.set(player.x, player.y, player.z);
    entry.targetRy = player.ry;
    entry.figure.group.visible = player.alive !== false;
    paintHpBar(entry.figure, player.hp);
  }

  for (const id of [...figures.keys()]) {
    if (id === myId) continue;
    if (!seen.has(id)) removePlayer(id);
  }

  scoreboard = data.players;
  updateScoreboard();
  updateProjectiles(data.projectiles);
});

socket.on('impact', (data) => {
  impactEffect(data.x, data.y, data.z, data.color);
});

socket.on('damage', (data) => {
  const entry = figures.get(data.id);
  if (entry && data.id !== myId) paintHpBar(entry.figure, data.hp);

  if (data.id !== myId) return;

  updateHealth(data.hp);
  hitflash.classList.add('show');
  setTimeout(() => hitflash.classList.remove('show'), 90);
  healthPanel.classList.add('hurt');
  setTimeout(() => healthPanel.classList.remove('hurt'), 240);
  statusEl.textContent = 'getroffen von ' + data.byName;
});

socket.on('eliminated', (data) => {
  const entry = figures.get(data.id);
  if (entry && data.id !== myId) entry.figure.group.visible = false;

  if (data.id !== myId) {
    statusEl.textContent = data.name + ' wurde von ' + data.byName + ' eliminiert';
    return;
  }

  dead = true;
  updateHealth(0);
  deathOverlay.classList.remove('hidden');
  startRespawnCountdown(data.respawnIn || 3);
});

socket.on('respawned', (data) => {
  const entry = figures.get(data.id);
  if (entry) {
    entry.figure.group.visible = true;
    entry.figure.group.position.set(data.x, 0, data.z);
    entry.target.set(data.x, 0, data.z);
    paintHpBar(entry.figure, data.hp);
  }

  if (data.id !== myId) {
    statusEl.textContent = data.name + ' ist zurueck im Spiel';
    return;
  }

  dead = false;
  position.set(data.x, 0, data.z);
  velocityY = 0;

  if (respawnTimerId) {
    clearInterval(respawnTimerId);
    respawnTimerId = null;
  }
  deathOverlay.classList.add('hidden');
  updateHealth(data.hp);
  statusEl.textContent = 'wieder im Spiel';
});

// --- Zustand senden ------------------------------------------------------
setInterval(() => {
  if (!socket.connected || !myId) return;
  socket.emit('state', { x: position.x, y: position.y, z: position.z, ry: yaw });
}, 1000 / SEND_HZ);

// --- Hauptschleife -------------------------------------------------------
const clock = new THREE.Clock();
const moveDirection = new THREE.Vector3();

function update(delta) {
  // Bewegung relativ zur Blickrichtung
  if (!dead) {
    moveDirection.set(0, 0, 0);
    if (keys.has('KeyW') || keys.has('ArrowUp')) moveDirection.z -= 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) moveDirection.z += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) moveDirection.x -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) moveDirection.x += 1;

    if (moveDirection.lengthSq() > 0) {
      moveDirection.normalize().applyAxisAngle(UP, yaw);
      position.x += moveDirection.x * MOVE_SPEED * delta;
      position.z += moveDirection.z * MOVE_SPEED * delta;
    }

    const limit = arenaHalf - PLAYER_RADIUS;
    position.x = Math.min(limit, Math.max(-limit, position.x));
    position.z = Math.min(limit, Math.max(-limit, position.z));

    resolveCrateCollisions(position);

    // Springen und Schwerkraft
    if (keys.has('Space') && grounded) {
      velocityY = JUMP_SPEED;
      grounded = false;
    }

    velocityY += GRAVITY * delta;
    position.y += velocityY * delta;

    const ground = groundHeightAt(position.x, position.z);
    if (position.y <= ground) {
      position.y = ground;
      velocityY = 0;
      grounded = true;
    }
  }

  // Eigene Figur
  if (me.figure) {
    me.figure.group.position.set(position.x, position.y, position.z);
    me.figure.group.rotation.y = yaw;
  }

  // Entfernte Figuren weich nachziehen
  const smoothing = 1 - Math.exp(-14 * delta);
  for (const [id, entry] of figures) {
    if (id === myId) continue;
    entry.figure.group.position.lerp(entry.target, smoothing);

    const current = entry.figure.group.rotation.y;
    let difference = entry.targetRy - current;
    difference = Math.atan2(Math.sin(difference), Math.cos(difference));
    entry.figure.group.rotation.y = current + difference * smoothing;
  }

  // Kamera hinter der Figur
  const target = new THREE.Vector3(position.x, position.y + 1.35, position.z);
  const horizontal = CAMERA_DISTANCE * Math.cos(pitch);
  const desired = new THREE.Vector3(
    target.x + Math.sin(yaw) * horizontal,
    target.y + 1.1 + CAMERA_DISTANCE * Math.sin(pitch),
    target.z + Math.cos(yaw) * horizontal
  );

  camera.position.lerp(desired, 1 - Math.exp(-16 * delta));
  camera.lookAt(target);

  // Aufleuchten der Lichter für Atmosphäre
  const t = performance.now() / 1000;
  cyanLight.intensity = 78 + Math.sin(t * 1.7) * 16;
  magentaLight.intensity = 78 + Math.cos(t * 1.3) * 16;
  amberLight.intensity = 62 + Math.sin(t * 0.9) * 12;

  // Partikeleffekte
  for (let index = effects.length - 1; index >= 0; index--) {
    const effect = effects[index];
    effect.life += delta;
    const progress = effect.life / effect.maxLife;
    if (progress >= 1) {
      scene.remove(effect.mesh);
      effect.mesh.material.dispose();
      effect.mesh.geometry.dispose();
      effects.splice(index, 1);
      continue;
    }
    const scale = 1 + progress * 3.2;
    effect.mesh.scale.setScalar(scale);
    effect.mesh.material.opacity = 0.95 * (1 - progress);
  }
}

function animate() {
  requestAnimationFrame(animate);
  const delta = Math.min(clock.getDelta(), 0.05);
  update(delta);
  renderer.render(scene, camera);
}

animate();

statusEl.textContent = 'warte auf Arena …';
