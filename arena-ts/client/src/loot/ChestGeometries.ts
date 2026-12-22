import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * ChestGeometries - die Truhen-Assets, einmal fuer alle Truhen.
 *
 * Frueher baute jede `ChestEntity` ihre eigenen Materialien und Geometrien;
 * bei 22 Truhen waren das weit ueber hundert Meshes und Draw-Calls. Hier
 * entstehen **sechs** verschmolzene Geometrien (Holz-Korpus, Holz-Deckel,
 * Metall-Korpus und Metall-Deckel je Stufe) plus Leuchtring und Leuchtfeuer.
 * Die Farben stecken als Vertex-Farben in der Geometrie - deshalb genuegen
 * zwei Materialien fuer alle Baender, Schloesser und Hoelzer.
 *
 * Der `ChestBatch` zeichnet diese Geometrien instanziert.
 */

/** Ein Kasten im Truhen-Raum, mit Farbe fuer die Vertex-Farben. */
interface PartSpec {
  readonly size: readonly [number, number, number];
  readonly at: readonly [number, number, number];
  readonly color: number;
  /** Zusaetzliche Drehung um X (Radiant), z. B. fuer das Schluesselloch */
  readonly rotateX?: number;
}

const WOOD = 0x8a5a33;
const DARK_WOOD = 0x6b4225;
const STEEL = 0x3f444e;
const GOLD = 0xd9a441;
const LOCK_GOLD = 0xfbbf24;
const KEYHOLE = 0x3b2b12;

/** Korpus: Holzkiste mit Metallboden und zwei Baendern. */
const BODY_WOOD: readonly PartSpec[] = [{ size: [1.1, 0.6, 0.8], at: [0, 0.3, 0], color: WOOD }];

const BODY_METAL: readonly PartSpec[] = [
  { size: [1.16, 0.08, 0.86], at: [0, 0.04, 0], color: STEEL },
  { size: [0.08, 0.62, 0.84], at: [-0.38, 0.3, 0], color: STEEL },
  { size: [0.08, 0.62, 0.84], at: [0.38, 0.3, 0], color: STEEL },
];

const LID_WOOD: readonly PartSpec[] = [{ size: [1.1, 0.16, 0.8], at: [0, 0.08, 0.4], color: DARK_WOOD }];

const LID_METAL: readonly PartSpec[] = [
  { size: [1.12, 0.05, 0.82], at: [0, 0.16, 0.4], color: STEEL },
  { size: [1.0, 0.03, 0.7], at: [0, -0.02, 0.4], color: GOLD },
  { size: [0.22, 0.2, 0.12], at: [0, -0.06, 0.84], color: LOCK_GOLD },
  { size: [0.044, 0.03, 0.044], at: [0, -0.06, 0.905], color: KEYHOLE, rotateX: Math.PI / 2 },
];

/** Baut die Teile zu einer Geometrie mit Vertex-Farben zusammen. */
function mergeParts(parts: readonly PartSpec[]): THREE.BufferGeometry {
  const pieces = parts.map((part) => {
    const geometry = new THREE.BoxGeometry(part.size[0], part.size[1], part.size[2]);
    if (part.rotateX) geometry.rotateX(part.rotateX);
    geometry.translate(part.at[0], part.at[1], part.at[2]);

    const count = (geometry.getAttribute('position') as THREE.BufferAttribute).count;
    const color = new THREE.Color(part.color);
    const colors = new Float32Array(count * 3);
    for (let index = 0; index < count; index += 1) {
      colors[index * 3] = color.r;
      colors[index * 3 + 1] = color.g;
      colors[index * 3 + 2] = color.b;
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return geometry;
  });

  const merged = mergeGeometries(pieces, false) ?? new THREE.BufferGeometry();
  for (const piece of pieces) piece.dispose();
  merged.computeBoundingSphere();
  return merged;
}

export class ChestGeometries {
  public readonly woodBody: THREE.BufferGeometry;
  public readonly woodLid: THREE.BufferGeometry;
  public readonly metalBodyNormal: THREE.BufferGeometry;
  public readonly metalBodyGolden: THREE.BufferGeometry;
  public readonly metalLidNormal: THREE.BufferGeometry;
  public readonly metalLidGolden: THREE.BufferGeometry;
  public readonly ring: THREE.BufferGeometry;
  public readonly beacon: THREE.BufferGeometry;

  public readonly woodMaterial: THREE.MeshStandardMaterial;
  public readonly metalMaterial: THREE.MeshStandardMaterial;
  public readonly ringMaterial: THREE.MeshBasicMaterial;
  public readonly beaconMaterial: THREE.MeshBasicMaterial;

  private readonly all: Array<THREE.BufferGeometry | THREE.Material> = [];

  constructor() {
    this.woodBody = this.keep(mergeParts(BODY_WOOD));
    this.woodLid = this.keep(mergeParts(LID_WOOD));
    this.metalBodyNormal = this.keep(mergeParts(BODY_METAL));
    this.metalBodyGolden = this.keep(mergeParts(recolor(BODY_METAL, STEEL, GOLD)));
    this.metalLidNormal = this.keep(mergeParts(LID_METAL));
    this.metalLidGolden = this.keep(mergeParts(recolor(LID_METAL, STEEL, GOLD)));

    // Weicher Goldschein am Boden (zeigt: hier gibt es etwas)
    const ring = new THREE.RingGeometry(0.55, 0.78, 24);
    ring.rotateX(-Math.PI / 2);
    ring.translate(0, 0.02, 0);
    this.ring = this.keep(ring);

    // Leuchtfeuer ueber der goldenen Truhe (im Bloom gut sichtbar)
    const beacon = new THREE.TorusGeometry(0.42, 0.035, 8, 32);
    beacon.rotateX(Math.PI / 2);
    this.beacon = this.keep(beacon);

    this.woodMaterial = this.keep(
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.05 })
    ) as THREE.MeshStandardMaterial;
    this.metalMaterial = this.keep(
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.85 })
    ) as THREE.MeshStandardMaterial;
    this.ringMaterial = this.keep(
      new THREE.MeshBasicMaterial({
        color: LOCK_GOLD,
        transparent: true,
        opacity: 0.28,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    ) as THREE.MeshBasicMaterial;
    this.beaconMaterial = this.keep(
      new THREE.MeshBasicMaterial({
        // Knapp ueber 1.0: bleibt golden und laeuft nicht in Weiss aus
        color: new THREE.Color(LOCK_GOLD).multiplyScalar(1.15),
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    ) as THREE.MeshBasicMaterial;
  }

  public dispose(): void {
    for (const item of this.all) item.dispose();
    this.all.length = 0;
  }

  private keep<T extends THREE.BufferGeometry | THREE.Material>(item: T): T {
    this.all.push(item);
    return item;
  }
}

/** Kopie der Teile mit ersetzter Metallfarbe (goldene Stufe). */
function recolor(parts: readonly PartSpec[], from: number, to: number): readonly PartSpec[] {
  return parts.map((part) => (part.color === from ? { ...part, color: to } : part));
}
