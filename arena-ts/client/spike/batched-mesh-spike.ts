/**
 * Spike: traegt `BatchedMesh` den Figuren-Umbau? (Schritt 0 aus
 * `docs/plan-batched-characters.md`)
 *
 * Wegwerf-Seite - keine Spiel-Anbindung. Sie beantwortet vier Fragen, die man
 * ohne Browser nur raten koennte:
 *
 * 1. Hat der headless Chrome (SwiftShader) `WEBGL_multi_draw`? Ohne die
 *    Erweiterung zeichnet three den Batch Instanz fuer Instanz - dann bringt
 *    der Umbau nichts.
 * 2. Kostet ein Batch mit 40 Instanzen und drei Geometrien wirklich **einen**
 *    Draw-Call (`renderer.info.render.calls`)?
 * 3. Faerbt `setColorAt` mit `MeshStandardMaterial` ohne `vertexColors`?
 *    (`USE_BATCHING_COLOR` statt `vertexColors`.)
 * 4. Traegt der Emissive-Trick aus Vertex-Farben (`totalEmissiveRadiance =
 *    emissive * vColor`) - inklusive Bloom im echten `RenderPipeline`?
 *
 * Ergebnis landet in `window.__spike`; `scripts/spike-batched-mesh.mjs` liest
 * es aus und macht das Vergleichsbild.
 */
import * as THREE from 'three';

import { DEFAULT_PIPELINE, RenderPipeline } from '../src/graphics/RenderPipeline.ts';

const VIEW = { width: 320, height: 120 };

type Rgb = [number, number, number];

interface PixelCase {
  label: string;
  actual: Rgb;
  ok: boolean;
  note: string;
}

interface SpikeReport {
  webgl2: boolean;
  multiDrawAvailable: boolean;
  drawCalls: { instances: number; batched: number; separate: number; geometryVariants: number };
  pixels: PixelCase[];
  glow: { today: number; batched: number; dimmed: number; ok: boolean };
  shaderErrors: string[];
  pipelineDrawCalls: number;
}

/** Shader-Fehler mitschreiben: three loggt sie nur auf der Konsole. */
const shaderErrors: string[] = [];
const consoleError = console.error.bind(console);
console.error = (...args: unknown[]) => {
  shaderErrors.push(args.map((value) => (typeof value === 'string' ? value : String(value))).join(' '));
  consoleError(...args);
};

/** HDR-Leuchtfarbe als Vertex-Farbe - Werte ueber 1.0 sind Absicht (Bloom). */
function tint(geometry: THREE.BufferGeometry, color: THREE.Color): THREE.BufferGeometry {
  const count = geometry.attributes.position!.count;
  const data = new Float32Array(count * 3);
  for (let index = 0; index < count; index += 1) {
    data[index * 3] = color.r;
    data[index * 3 + 1] = color.g;
    data[index * 3 + 2] = color.b;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(data, 3));
  return geometry;
}

/**
 * `glow`-Klasse: dunkle Grundfarbe, Emissive kommt aus der Vertex-Farbe.
 * `customProgramCacheKey` ist Pflicht - sonst teilen sich gepatchtes und
 * ungepatchtes Standardmaterial denselben Shader-Programmplatz.
 */
function glowMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    color: 0x0a1220,
    roughness: 0.35,
    metalness: 0.55,
    vertexColors: true,
    emissive: 0xffffff,
    emissiveIntensity: 1,
  });
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      'vec3 totalEmissiveRadiance = emissive;',
      'vec3 totalEmissiveRadiance = emissive * vColor;'
    );
  };
  material.customProgramCacheKey = () => 'rig-glow';
  return material;
}

const vertexCount = (geometry: THREE.BufferGeometry): number => geometry.attributes.position!.count;
const indexCount = (geometry: THREE.BufferGeometry): number =>
  geometry.index ? geometry.index.count : geometry.attributes.position!.count;

/** 1) Erweiterung und 2) Draw-Call-Zahl. */
function batchCapabilities(): SpikeReport['drawCalls'] & {
  webgl2: boolean;
  multiDraw: boolean;
} {
  const renderer = new THREE.WebGLRenderer({ antialias: false });
  renderer.setPixelRatio(1);
  renderer.setSize(VIEW.width, VIEW.height);
  const gl = renderer.getContext();
  const multiDraw = Boolean(gl.getExtension('WEBGL_multi_draw'));

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1.6, 0.1, 50);
  camera.position.set(0, 0, 8);

  const box = new THREE.BoxGeometry(0.3, 0.3, 0.3);
  const cylinder = new THREE.CylinderGeometry(0.15, 0.15, 0.3, 8);
  const sphere = new THREE.SphereGeometry(0.16, 8, 6);
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
  const materialB = new THREE.MeshStandardMaterial({ color: 0x88aaff, roughness: 1, metalness: 0 });
  const materialC = new THREE.MeshStandardMaterial({ color: 0xff8844, roughness: 1, metalness: 0 });

  const INSTANCES = 40;
  const batch = new THREE.BatchedMesh(
    INSTANCES,
    vertexCount(box) + vertexCount(cylinder) + vertexCount(sphere),
    indexCount(box) + indexCount(cylinder) + indexCount(sphere),
    material
  );
  const geometries = [box, cylinder, sphere].map((geometry) => batch.addGeometry(geometry));

  for (let index = 0; index < INSTANCES; index += 1) {
    const instance = batch.addInstance(geometries[index % 3]!);
    const matrix = new THREE.Matrix4().makeTranslation(
      ((index % 8) - 3.5) * 0.6,
      (Math.floor(index / 8) - 2) * 0.6,
      0
    );
    batch.setMatrixAt(instance, matrix);
  }
  scene.add(batch);

  const count = (): number => {
    renderer.info.autoReset = false;
    renderer.info.reset();
    renderer.render(scene, camera);
    return renderer.info.render.calls;
  };

  const batched = count();

  scene.remove(batch);
  const plain: THREE.Mesh[] = [];
  for (let index = 0; index < INSTANCES; index += 1) {
    const sources = [box, cylinder, sphere];
    const mesh = new THREE.Mesh(sources[index % 3]!, [material, materialB, materialC][index % 3]!);
    mesh.position.set(((index % 8) - 3.5) * 0.6, (Math.floor(index / 8) - 2) * 0.6, 0);
    scene.add(mesh);
    plain.push(mesh);
  }
  const separate = count();

  // Gleiche Geometrie, gleiches Material: auch dann kein Merge von allein.
  for (const mesh of plain) mesh.material = material;
  const separateSameMaterial = count();

  for (const mesh of plain) scene.remove(mesh);
  batch.dispose();
  renderer.dispose();

  return {
    instances: INSTANCES,
    batched,
    separate: Math.max(separate, separateSameMaterial),
    geometryVariants: geometries.length,
    webgl2: renderer.capabilities.isWebGL2,
    multiDraw,
  };
}

/** 3) + 4) Pixel: setColorAt, setVisibleAt, setMatrixAt, Emissive aus vColor. */
function pixelChecks(): { pixels: PixelCase[]; glow: SpikeReport['glow'] } {
  const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(VIEW.width, VIEW.height);
  renderer.toneMapping = THREE.NoToneMapping;
  const target = new THREE.WebGLRenderTarget(VIEW.width, VIEW.height, {
    type: THREE.UnsignedByteType,
  });

  const camera = new THREE.OrthographicCamera(-2, 2, 0.75, -0.75, 0.1, 20);
  camera.position.z = 5;

  const toPixel = (x: number, y: number): [number, number] => [
    Math.round(((x + 2) / 4) * VIEW.width),
    Math.round(((y + 0.75) / 1.5) * VIEW.height),
  ];

  const read = (x: number, y: number): Rgb => {
    const [px, py] = toPixel(x, y);
    const buffer = new Uint8Array(4);
    renderer.readRenderTargetPixels(target, px, py, 1, 1, buffer);
    return [buffer[0]!, buffer[1]!, buffer[2]!];
  };

  const render = (scene: THREE.Scene): void => {
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
  };

  const pixels: PixelCase[] = [];

  // --- Farbe, Sichtbarkeit, Matrix -------------------------------------
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  scene.add(new THREE.AmbientLight(0xffffff, 2.4));

  const geometry = new THREE.BoxGeometry(0.6, 0.6, 0.2);
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
  const batch = new THREE.BatchedMesh(8, vertexCount(geometry) * 8, indexCount(geometry) * 8, material);
  const geometryId = batch.addGeometry(geometry);

  const spawn = (x: number, y: number, color: THREE.Color): number => {
    const instance = batch.addInstance(geometryId);
    batch.setMatrixAt(instance, new THREE.Matrix4().makeTranslation(x, y, 0));
    batch.setColorAt(instance, color);
    return instance;
  };

  spawn(-1, 0, new THREE.Color(1, 0, 0));
  spawn(0, 0, new THREE.Color(0, 1, 0));
  spawn(1, 0, new THREE.Color(0, 0, 1));
  const hidden = spawn(1.6, 0, new THREE.Color(1, 1, 1));
  batch.setVisibleAt(hidden, false);
  spawn(-1.6, 0.45, new THREE.Color(1, 0, 1));

  batch.frustumCulled = false;
  scene.add(batch);
  render(scene);

  const dominant = ([r, g, b]: Rgb, channel: 0 | 1 | 2): boolean => {
    const value = [r, g, b][channel]!;
    const others = [r, g, b].filter((_, index) => index !== channel);
    return value > 40 && others.every((other) => value > other * 1.8);
  };

  pixels.push({
    label: 'setColorAt rot / gruen / blau (ohne vertexColors)',
    actual: read(-1, 0),
    ok: dominant(read(-1, 0), 0) && dominant(read(0, 0), 1) && dominant(read(1, 0), 2),
    note: `${JSON.stringify(read(-1, 0))} ${JSON.stringify(read(0, 0))} ${JSON.stringify(read(1, 0))}`,
  });

  const hiddenPixel = read(1.6, 0);
  pixels.push({
    label: 'setVisibleAt(false) blendet genau eine Instanz aus',
    actual: hiddenPixel,
    ok: hiddenPixel.every((value) => value < 8),
    note: `Resthelligkeit ${JSON.stringify(hiddenPixel)}`,
  });

  const movedPixel = read(-1.6, 0.45);
  const emptyPixel = read(-1.6, -0.45);
  pixels.push({
    label: 'setMatrixAt verschiebt die Instanz',
    actual: movedPixel,
    ok: movedPixel.some((value) => value > 40) && emptyPixel.every((value) => value < 8),
    note: `verschoben ${JSON.stringify(movedPixel)}, alt ${JSON.stringify(emptyPixel)}`,
  });

  renderer.dispose();
  target.dispose();
  geometry.dispose();
  material.dispose();
  batch.dispose();

  // --- Emissive aus Vertex-Farben --------------------------------------
  return { pixels, glow: glowCheck() };
}

function glowCheck(): SpikeReport['glow'] {
  const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(VIEW.width, VIEW.height);
  renderer.toneMapping = THREE.NoToneMapping;
  const target = new THREE.WebGLRenderTarget(VIEW.width, VIEW.height, { type: THREE.UnsignedByteType });

  const camera = new THREE.OrthographicCamera(-2, 2, 0.75, -0.75, 0.1, 20);
  camera.position.z = 5;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  // Nur wenig Umgebungslicht: der Glanz soll aus dem Emissive kommen.
  scene.add(new THREE.AmbientLight(0xffffff, 0.35));

  // Heute: dunkles Visier mit Emissive-Farbe und Intensity 2.1
  const today = new THREE.Mesh(
    new THREE.BoxGeometry(0.6, 0.6, 0.2),
    new THREE.MeshStandardMaterial({
      color: 0x0a1220,
      roughness: 0.35,
      metalness: 0.55,
      emissive: 0x00e5ff,
      emissiveIntensity: 2.1,
    })
  );
  today.position.x = -1;

  // Neu: gleiche Farbe als HDR-Vertex-Farbe (Akzent * 2.1)
  const bright = new THREE.BoxGeometry(0.6, 0.6, 0.2);
  tint(bright, new THREE.Color(0x00e5ff).multiplyScalar(2.1));
  const dim = new THREE.BoxGeometry(0.6, 0.6, 0.2);
  tint(dim, new THREE.Color(0x00e5ff).multiplyScalar(0.15));

  const batch = new THREE.BatchedMesh(
    4,
    vertexCount(bright) + vertexCount(dim),
    indexCount(bright) + indexCount(dim),
    glowMaterial()
  );
  const brightId = batch.addGeometry(bright);
  const dimId = batch.addGeometry(dim);
  const brightInstance = batch.addInstance(brightId);
  const dimInstance = batch.addInstance(dimId);
  batch.setMatrixAt(brightInstance, new THREE.Matrix4().makeTranslation(0, 0, 0));
  batch.setMatrixAt(dimInstance, new THREE.Matrix4().makeTranslation(1, 0, 0));
  batch.setColorAt(brightInstance, new THREE.Color(1, 1, 1));
  batch.setColorAt(dimInstance, new THREE.Color(1, 1, 1));
  batch.frustumCulled = false;

  scene.add(today, batch);

  renderer.setRenderTarget(target);
  renderer.clear();
  renderer.render(scene, camera);
  renderer.setRenderTarget(null);

  const sample = (x: number): number => {
    const px = Math.round(((x + 2) / 4) * VIEW.width);
    const py = Math.round(VIEW.height / 2);
    const buffer = new Uint8Array(4);
    renderer.readRenderTargetPixels(target, px, py, 1, 1, buffer);
    return buffer[0]! + buffer[1]! + buffer[2]!;
  };

  const todaySum = sample(-1);
  const batchedSum = sample(0);
  const dimmedSum = sample(1);

  renderer.dispose();
  target.dispose();
  batch.dispose();

  return {
    today: todaySum,
    batched: batchedSum,
    dimmed: dimmedSum,
    // Der Batch muss leuchten wie heute (Toleranz nach oben, weil vColor
    // zusaetzlich die (dunkle) Grundfarbe multipliziert) und deutlich heller
    // als die abgedunkelte Variante sein - sonst kommt das Emissive nicht
    // aus der Vertex-Farbe.
    ok: batchedSum > 120 && batchedSum > dimmedSum * 2.5,
  };
}

/** Sichtvergleich durch den echten RenderPipeline (Bloom, Tonemapping). */
function comparisonScene(): { scene: THREE.Scene; camera: THREE.PerspectiveCamera } {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x05070c);

  const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 100);
  camera.position.set(0, 1.15, 5.2);
  camera.lookAt(0, 0.95, 0);

  scene.add(new THREE.HemisphereLight(0x9fc4ff, 0x1a2030, 1.1));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(2.5, 4, 3);
  scene.add(sun);

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(30, 30),
    new THREE.MeshStandardMaterial({ color: 0x141a24, roughness: 0.95, metalness: 0 })
  );
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);

  const palette = {
    primary: 0x2b3a55,
    secondary: 0x1b2436,
    trim: 0x4a6c8f,
    boots: 0x22303f,
    metal: 0x8b98a8,
  };
  const accent = new THREE.Color(0x00e5ff);
  const visorBase = 0x0a1220;

  interface Box {
    size: [number, number, number];
    position: [number, number, number];
    color: number;
  }
  const body: Box[] = [
    { size: [0.46, 0.44, 0.28], position: [0, 1.24, 0], color: palette.primary },
    { size: [0.4, 0.16, 0.26], position: [0, 0.92, 0], color: palette.secondary },
    { size: [0.42, 0.1, 0.29], position: [0, 1.46, 0], color: palette.trim },
    { size: [0.34, 0.3, 0.3], position: [0, 1.78, 0], color: palette.primary },
    { size: [0.2, 0.09, 0.02], position: [0.28, 1.34, 0.15], color: palette.metal },
    { size: [0.18, 0.42, 0.2], position: [-0.32, 1.0, 0], color: palette.secondary },
    { size: [0.18, 0.42, 0.2], position: [0.32, 1.0, 0], color: palette.secondary },
    { size: [0.2, 0.5, 0.22], position: [-0.13, 0.5, 0], color: palette.boots },
    { size: [0.2, 0.5, 0.22], position: [0.13, 0.5, 0], color: palette.boots },
  ];
  const glowParts: Box[] = [
    { size: [0.24, 0.06, 0.02], position: [0, 1.8, 0.16], color: 0xffffff },
    { size: [0.14, 0.02, 0.01], position: [0.28, 1.36, 0.16], color: 0xffffff },
  ];

  // Links: wie heute - ein Mesh (und ein Material) je Teil.
  const today = new THREE.Group();
  today.position.x = -1.6;
  scene.add(today);
  for (const part of body) {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(...part.size),
      new THREE.MeshStandardMaterial({ color: part.color, roughness: 0.7, metalness: 0.15 })
    );
    mesh.position.set(...part.position);
    today.add(mesh);
  }
  for (const part of glowParts) {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(...part.size),
      new THREE.MeshStandardMaterial({
        color: visorBase,
        roughness: 0.35,
        metalness: 0.55,
        emissive: accent,
        emissiveIntensity: 2.1,
      })
    );
    mesh.position.set(...part.position);
    today.add(mesh);
  }

  // Rechts: drei Batches (cloth | metal | glow), Farben als Vertex-Farben.
  const right = new THREE.Group();
  right.position.x = 1.6;
  scene.add(right);

  const clothGeometry: THREE.BufferGeometry[] = [];
  const metalGeometry: THREE.BufferGeometry[] = [];
  const glowGeometry: THREE.BufferGeometry[] = [];
  const matrices: THREE.Matrix4[][] = [[], [], []];
  const buckets = [clothGeometry, metalGeometry, glowGeometry];

  const put = (bucket: number, part: Box, color: THREE.Color): void => {
    const geometry = tint(new THREE.BoxGeometry(...part.size), color);
    buckets[bucket]!.push(geometry);
    matrices[bucket]!.push(new THREE.Matrix4().makeTranslation(...part.position));
  };

  for (const part of body) {
    const metal = part.color === palette.metal;
    put(metal ? 1 : 0, part, new THREE.Color(part.color));
  }
  for (const part of glowParts) {
    put(2, part, accent.clone().multiplyScalar(2.1));
  }

  const materials = [
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, metalness: 0.1, vertexColors: true }),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.32, metalness: 0.9, vertexColors: true }),
    glowMaterial(),
  ];

  buckets.forEach((geometries, bucket) => {
    if (geometries.length === 0) return;
    const vertexTotal = geometries.reduce((sum, geometry) => sum + vertexCount(geometry), 0);
    const indexTotal = geometries.reduce((sum, geometry) => sum + indexCount(geometry), 0);
    const batch = new THREE.BatchedMesh(geometries.length, vertexTotal, indexTotal, materials[bucket]!);
    geometries.forEach((geometry, index) => {
      const instance = batch.addInstance(batch.addGeometry(geometry));
      batch.setMatrixAt(instance, matrices[bucket]![index]!);
      batch.setColorAt(instance, new THREE.Color(1, 1, 1));
    });
    batch.frustumCulled = false;
    right.add(batch);
  });

  return { scene, camera };
}

// --- Ablauf -------------------------------------------------------------

const capabilities = batchCapabilities();
const { pixels, glow } = pixelChecks();
const { scene, camera } = comparisonScene();

const pipeline = new RenderPipeline(document.body, DEFAULT_PIPELINE);

let frames = 0;
let pipelineDrawCalls = 0;

const animate = (): void => {
  pipeline.beginFrame();
  pipeline.render(scene, camera);
  pipelineDrawCalls = pipeline.drawCalls;
  frames += 1;

  if (frames === 6) {
    const report: SpikeReport = {
      webgl2: capabilities.webgl2,
      multiDrawAvailable: capabilities.multiDraw,
      drawCalls: {
        instances: capabilities.instances,
        batched: capabilities.batched,
        separate: capabilities.separate,
        geometryVariants: capabilities.geometryVariants,
      },
      pixels,
      glow,
      shaderErrors,
      pipelineDrawCalls,
    };
    const box = document.getElementById('report');
    if (box) {
      box.textContent = [
        `multi_draw: ${report.multiDrawAvailable}   webgl2: ${report.webgl2}`,
        `DC batch: ${report.drawCalls.batched}   DC einzeln: ${report.drawCalls.separate}`,
        ...pixels.map((entry) => `${entry.ok ? 'OK ' : '!! '} ${entry.label}`),
        `${glow.ok ? 'OK ' : '!! '} Emissive aus vColor: heute ${glow.today} / batch ${glow.batched} / gedimmt ${glow.dimmed}`,
        `Pipeline-DC (Vergleichsbild): ${report.pipelineDrawCalls}`,
      ].join('\n');
    }
    (window as unknown as { __spike: SpikeReport }).__spike = report;
    (window as unknown as { __spikeReady: boolean }).__spikeReady = true;
  } else {
    requestAnimationFrame(animate);
  }
};

requestAnimationFrame(animate);
