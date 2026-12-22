#!/usr/bin/env node
/**
 * Runner fuer die Wegwerf-Seite `client/spike/batched-mesh.html`.
 *
 * Startet headless Chrome/Edge, wartet auf `window.__spike`, druckt den
 * Messbericht und legt das Vergleichsbild (`heute` vs. `batch` durch den
 * echten RenderPipeline mit Bloom) als PNG daneben.
 *
 * Aufruf:
 *   pnpm dev:client                       # oder: pnpm dev
 *   node scripts/spike-batched-mesh.mjs   # Standard-URL http://localhost:5173/spike/batched-mesh.html
 *   node scripts/spike-batched-mesh.mjs "http://localhost:5199/spike/batched-mesh.html"
 */
import { spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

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

const URL_TO_LOAD = process.argv[2] ?? 'http://localhost:5173/spike/batched-mesh.html';
const PORT = Number(process.env.SPIKE_PORT ?? 9398);
const PAGE = (new URL(URL_TO_LOAD).pathname.split('/').pop() ?? 'spike').replace(/\.html$/, '');
const SHOT =
  process.env.SPIKE_SHOT ??
  join(dirname(fileURLToPath(import.meta.url)), '..', 'client', 'spike', `${PAGE || 'spike'}.png`);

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
    `--user-data-dir=${process.env.TEMP ?? '/tmp'}/arena-spike-batched`,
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

const consoleMessages = [];
socket.addEventListener('message', (event) => {
  const message = JSON.parse(event.data);
  if (message.method !== 'Runtime.consoleAPICalled') return;
  if (message.params.type !== 'error' && message.params.type !== 'warning') return;
  consoleMessages.push(
    `${message.params.type}: ` +
      message.params.args.map((arg) => arg.value ?? arg.description ?? '').join(' ').slice(0, 400)
  );
});

await send('Page.enable');
await send('Runtime.enable');
await send('Log.enable');
await send('Page.navigate', { url: URL_TO_LOAD });

let report = null;
for (let attempt = 0; attempt < 60; attempt += 1) {
  await sleep(500);
  try {
    report = await evaluate('window.__spikeReady ? window.__spike : null');
  } catch {
    report = null;
  }
  if (report) break;
}

if (!report) {
  console.error('Spike nicht fertig geworden. Konsole:');
  for (const line of consoleMessages.slice(-20)) console.error('  ' + line);
  socket.close();
  browser.kill();
  process.exit(1);
}

// Ein paar Frames Bloom einschwingen lassen, dann ablichten.
await sleep(600);
const shot = await send('Page.captureScreenshot', { format: 'png' });
writeFileSync(SHOT, Buffer.from(shot.data, 'base64'));

const tick = (ok) => (ok ? 'OK ' : '!! ');
console.log(`URL: ${URL_TO_LOAD}`);
console.log('');

// Die Figuren-Seite liefert nur Zeilen zum Ablesen (`lines`), der
// BatchedMesh-Spike den vollen Messbericht.
if (Array.isArray(report.lines)) {
  for (const line of report.lines) console.log(line);
} else {
  console.log(`WebGL2: ${report.webgl2}   WEBGL_multi_draw: ${report.multiDrawAvailable}`);
  console.log(
    `Draw-Calls mit ${report.drawCalls.instances} Instanzen / ${report.drawCalls.geometryVariants} Geometrien: ` +
      `Batch ${report.drawCalls.batched}  |  einzelne Meshes ${report.drawCalls.separate}`
  );
  console.log('');
  for (const entry of report.pixels) {
    console.log(`${tick(entry.ok)} ${entry.label}  ->  ${entry.note}`);
  }
  const glow = report.glow;
  console.log(
    `${tick(glow.ok)} Emissive aus Vertex-Farbe: heute ${glow.today}, Batch ${glow.batched}, ` +
      `gedimmte Vertex-Farbe ${glow.dimmed} (Summe RGB, 0-765)`
  );
  console.log(`   Pipeline-Draw-Calls im Vergleichsbild (2 Mock-Figuren): ${report.pipelineDrawCalls}`);
  if (report.shaderErrors?.length) {
    console.log('');
    console.log('Shader-/Konsolenfehler:');
    for (const line of report.shaderErrors) console.log('  ' + line.slice(0, 400));
  }
}
console.log('');
console.log(`Vergleichsbild: ${SHOT}`);

const failed = Array.isArray(report.lines)
  ? report.ok === false
  : report.pixels.some((entry) => !entry.ok) || !report.glow.ok || report.shaderErrors?.length;
socket.close();
browser.kill();
process.exit(failed ? 2 : 0);
