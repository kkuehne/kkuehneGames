#!/usr/bin/env node
/**
 * Draw-Call-Audit im echten Browser.
 *
 * Startet einen headless Chrome/Edge gegen den laufenden Client, liest
 * `window.__arena.metrics().drawCalls` (das ist `renderer.info` ueber alle
 * Composer-Durchgaenge) und zaehlt zusaetzlich die Meshes je Szene-Teil.
 *
 * Warum nicht raten: die Zahl haengt an Sichtfeld, Bots und Gebautem. Dieses
 * Skript liefert dieselbe Kennzahl wie die FPS-Box im Spiel - nur ohne
 * Screenshot und ohne Handarbeit.
 *
 * Aufruf:
 *   pnpm dev                      # in einem zweiten Fenster
 *   pnpm audit:drawcalls          # Standard: http://localhost:5173/?name=Audit
 *   node scripts/draw-call-audit.mjs "http://localhost:5173/?name=Audit&bots=8"
 *   CHROME_PATH="C:\Pfad\chrome.exe" node scripts/draw-call-audit.mjs
 *
 * Voraussetzung: Chrome oder Edge ist installiert (Pfad wird gesucht).
 */
import { spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const BROWSERS = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];

const URL_TO_LOAD = process.argv[2] ?? 'http://localhost:5173/?name=Audit';
const PORT = Number(process.env.AUDIT_PORT ?? 9399);
const SAMPLES = Number(process.env.AUDIT_SAMPLES ?? 24);

const browserPath = BROWSERS.find((candidate) => candidate && existsSync(candidate));
if (!browserPath) {
  console.error('Kein Chrome/Edge gefunden. Pfad ueber CHROME_PATH setzen.');
  process.exit(1);
}

const browser = spawn(
  browserPath,
  [
    '--headless=new',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${process.env.TEMP ?? '/tmp'}/arena-draw-audit`,
    '--disable-gpu',
    '--enable-unsafe-swiftshader',
    '--use-gl=swiftshader',
    '--window-size=1600,900',
    '--no-first-run',
    '--no-default-browser-check',
    'about:blank',
  ],
  { stdio: 'ignore' }
);

async function pageTarget() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = list.find((entry) => entry.type === 'page');
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {
      /* Browser startet noch */
    }
    await sleep(500);
  }
  throw new Error('DevTools-Protokoll nicht erreichbar');
}

const socket = new WebSocket(await pageTarget());
let nextId = 1;
const pending = new Map();

socket.addEventListener('message', (event) => {
  const message = JSON.parse(event.data);
  if (!message.id || !pending.has(message.id)) return;
  const { resolve, reject } = pending.get(message.id);
  pending.delete(message.id);
  if (message.error) reject(new Error(JSON.stringify(message.error)));
  else resolve(message.result);
});

await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true });
  socket.addEventListener('error', reject, { once: true });
});

function send(method, params = {}) {
  const id = (nextId += 1);
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression) {
  const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description ?? 'Auswertung fehlgeschlagen');
  }
  return result.result.value;
}

await send('Page.enable');
await send('Runtime.enable');
await send('Page.navigate', { url: URL_TO_LOAD });

let ready = false;
for (let attempt = 0; attempt < 90; attempt += 1) {
  await sleep(1000);
  try {
    ready = await evaluate('Boolean(window.__arena?.scene)');
  } catch {
    ready = false;
  }
  if (ready) break;
}

if (!ready) {
  console.error('Das Spiel ist nicht gestartet. Laeuft `pnpm dev`? URL:', URL_TO_LOAD);
  socket.close();
  browser.kill();
  process.exit(1);
}

// Welt fertig bauen lassen (Chunks, Vegetation, Truhen, Bots)
await sleep(Number(process.env.AUDIT_WARMUP ?? 12000));

const census = await evaluate(`(() => {
  const scene = window.__arena.scene;
  const count = (node) => {
    let meshes = 0;
    let instanced = 0;
    node.traverse((child) => {
      if (!(child.isMesh || child.isInstancedMesh || child.isSprite || child.isPoints || child.isLine)) return;
      meshes += 1;
      if (child.isInstancedMesh) instanced += child.count;
    });
    return { meshes, instanced };
  };
  const rows = [];
  scene.children.forEach((child, index) => {
    const info = count(child);
    if (info.meshes === 0) return;
    rows.push({ name: child.name || child.type + ' #' + index, ...info });
  });
  return rows.sort((a, b) => b.meshes - a.meshes);
})()`);

const totals = await evaluate(`(() => {
  const scene = window.__arena.scene;
  let meshes = 0;
  let singleMeshGroups = 0;
  scene.traverse((child) => {
    if (child.isMesh || child.isInstancedMesh || child.isSprite) meshes += 1;
  });
  scene.children.forEach((child) => {
    if (child.children.length === 1 && child.children[0].isMesh) singleMeshGroups += 1;
  });
  return { meshes, singleMeshGroups, topLevel: scene.children.length };
})()`);

const samples = await evaluate(`(async () => {
  const values = [];
  for (let index = 0; index < ${SAMPLES}; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    values.push(window.__arena.metrics().drawCalls);
  }
  return values;
})()`);

const sorted = [...samples].sort((a, b) => a - b);
const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
const mean = Math.round(samples.reduce((sum, value) => sum + value, 0) / samples.length);

console.log(`URL: ${URL_TO_LOAD}`);
console.log('');
console.log('Meshes je Szene-Teil (jedes Mesh ist ein potenzieller Draw-Call):');
for (const row of census.slice(0, 12)) {
  const instances = row.instanced > 0 ? ` (${row.instanced} Instanzen)` : '';
  console.log('  ' + String(row.meshes).padStart(4) + '  ' + row.name + instances);
}
console.log('');
console.log(
  `Gesamt: ${totals.meshes} Meshes in ${totals.topLevel} Wurzelknoten ` +
    `(${totals.singleMeshGroups} Ein-Mesh-Gruppen - typisch fuer Bauteile)`
);
console.log('');
console.log(`Draw-Calls  Median ${median}   Mittel ${mean}   p95 ${p95}   min ${sorted[0]}   max ${sorted[sorted.length - 1]}`);
console.log('(p95/max enthalten Frames, in denen die statische Schattenkarte neu gebacken wird.)');
if (process.env.AUDIT_VERBOSE) console.log(`Proben: ${samples.join(' ')}`);

// Optionaler Screenshot ohne HUD (`AUDIT_SHOT=pfad.png`) - die Figuren sollen
// ohne Overlays beurteilt werden.
const shotPath = process.env.AUDIT_SHOT;
if (shotPath) {
  await evaluate(`(() => {
    const style = document.createElement('style');
    // !important: die HUD-Regeln in index.html haengen an IDs und gewinnen sonst.
    style.textContent = 'body > *:not(canvas){display:none !important}';
    document.head.appendChild(style);
    return true;
  })()`);
  await sleep(600);
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(shotPath, Buffer.from(shot.data, 'base64'));
  console.log(`Screenshot: ${shotPath}`);
}

socket.close();
browser.kill();
