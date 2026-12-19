import type { Vec3Like } from '@arena/shared/config/GameConfig';

import type { NavGrid } from './NavGrid.ts';

/** Ein Rasterschritt eines Blueprints oder Pfades. */
export interface CellPos {
  cx: number;
  cz: number;
}

const NEIGHBOURS: readonly [number, number][] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/**
 * Binaerer Min-Heap fuer die offene Liste des A*.
 *
 * Bewusst selbst geschrieben: kein npm-Paket, keine Objektallokation pro
 * Knoten. Die Knotenindizes sind Zahlen, der f-Wert steht parallel dazu.
 */
class MinHeap {
  private readonly nodes: number[] = [];
  private readonly keys: number[] = [];

  public get size(): number {
    return this.nodes.length;
  }

  public push(node: number, key: number): void {
    this.nodes.push(node);
    this.keys.push(key);
    this.bubbleUp(this.nodes.length - 1);
  }

  public pop(): number | null {
    const count = this.nodes.length;
    if (count === 0) return null;

    const top = this.nodes[0]!;
    const lastNode = this.nodes.pop()!;
    const lastKey = this.keys.pop()!;

    if (count > 1) {
      this.nodes[0] = lastNode;
      this.keys[0] = lastKey;
      this.sinkDown(0);
    }

    return top;
  }

  private bubbleUp(start: number): void {
    let index = start;
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (this.keys[parent]! <= this.keys[index]!) break;
      this.swap(parent, index);
      index = parent;
    }
  }

  private sinkDown(start: number): void {
    const count = this.nodes.length;
    let index = start;

    for (;;) {
      const left = index * 2 + 1;
      const right = left + 1;
      let smallest = index;

      if (left < count && this.keys[left]! < this.keys[smallest]!) smallest = left;
      if (right < count && this.keys[right]! < this.keys[smallest]!) smallest = right;
      if (smallest === index) break;

      this.swap(index, smallest);
      index = smallest;
    }
  }

  private swap(a: number, b: number): void {
    const node = this.nodes[a]!;
    this.nodes[a] = this.nodes[b]!;
    this.nodes[b] = node;

    const key = this.keys[a]!;
    this.keys[a] = this.keys[b]!;
    this.keys[b] = key;
  }
}

/**
 * Pathfinder - A* auf dem NavGrid.
 *
 * 4-Nachbarn, Manhattan-Heuristik. Start- und Zielzelle werden auf freie Zellen
 * gezogen; liegt das Ziel in einer Sperre, wird die naechste freie Zelle genom-
 * men (sonst waere "hinter der Kiste" grundsaetzlich unerreichbar).
 */
export function findPath(nav: NavGrid, from: Vec3Like, to: Vec3Like): Vec3Like[] | null {
  const startCell = nearestFreeCell(nav, nav.worldToCell(from.x), nav.worldToCell(from.z));
  const goalCell = nearestFreeCell(nav, nav.worldToCell(to.x), nav.worldToCell(to.z));
  if (!startCell || !goalCell) return null;

  const startIndex = nav.index(startCell.cx, startCell.cz);
  const goalIndex = nav.index(goalCell.cx, goalCell.cz);
  if (startIndex === goalIndex) return [];

  const total = nav.cols * nav.rows;
  const gScore = new Float32Array(total).fill(Infinity);
  const cameFrom = new Int32Array(total).fill(-1);
  const closed = new Uint8Array(total);
  const open = new MinHeap();

  gScore[startIndex] = 0;
  open.push(startIndex, heuristic(startCell, goalCell));

  let found = false;
  let guard = 0;

  while (open.size > 0 && guard <= total) {
    guard += 1;
    const current = open.pop()!;
    if (closed[current] === 1) continue;
    closed[current] = 1;

    if (current === goalIndex) {
      found = true;
      break;
    }

    const cx = current % nav.cols;
    const cz = Math.floor(current / nav.cols);
    const baseCost = gScore[current]!;

    for (const [dx, dz] of NEIGHBOURS) {
      const nx = cx + dx;
      const nz = cz + dz;
      if (!nav.isInside(nx, nz)) continue;
      if (nav.isBlocked(nx, nz)) continue;

      const neighbour = nav.index(nx, nz);
      if (closed[neighbour] === 1) continue;

      const tentative = baseCost + 1;
      if (tentative >= gScore[neighbour]!) continue;

      gScore[neighbour] = tentative;
      cameFrom[neighbour] = current;
      open.push(neighbour, tentative + heuristic({ cx: nx, cz: nz }, goalCell));
    }
  }

  if (!found) return null;

  // Pfad rueckwaerts einsammeln, Startzelle weglassen (dort steht der Bot schon)
  const cells: CellPos[] = [];
  let cursor = goalIndex;
  while (cursor !== -1 && cursor !== startIndex) {
    cells.push({ cx: cursor % nav.cols, cz: Math.floor(cursor / nav.cols) });
    cursor = cameFrom[cursor]!;
  }
  cells.reverse();

  const points = cells.map((cell) => ({
    x: nav.cellCenter(cell.cx),
    y: 0,
    z: nav.cellCenter(cell.cz),
  }));

  return simplify(points);
}

/**
 * Naechste freie Zelle. Sucht in Ringen nach aussen, damit ein Ziel knapp hinter
 * einer Wand trotzdem erreichbar bleibt.
 */
export function nearestFreeCell(nav: NavGrid, cx: number, cz: number): CellPos | null {
  const startX = Math.max(0, Math.min(nav.cols - 1, cx));
  const startZ = Math.max(0, Math.min(nav.rows - 1, cz));
  if (!nav.isBlocked(startX, startZ)) return { cx: startX, cz: startZ };

  const maxRadius = 4;

  for (let radius = 1; radius <= maxRadius; radius += 1) {
    let best: CellPos | null = null;
    let bestDistance = Infinity;

    for (let dz = -radius; dz <= radius; dz += 1) {
      for (let dx = -radius; dx <= radius; dx += 1) {
        // nur den Ring pruefen, nicht das ganze Quadrat
        if (Math.abs(dx) !== radius && Math.abs(dz) !== radius) continue;

        const nx = cx + dx;
        const nz = cz + dz;
        if (!nav.isInside(nx, nz)) continue;
        if (nav.isBlocked(nx, nz)) continue;

        const distance = dx * dx + dz * dz;
        if (distance < bestDistance) {
          bestDistance = distance;
          best = { cx: nx, cz: nz };
        }
      }
    }

    if (best) return best;
  }

  return null;
}

/** Kollineare Zwischenpunkte entfernen - sonst laeuft der Bot im Zickzack. */
export function simplify(points: Vec3Like[]): Vec3Like[] {
  if (points.length <= 2) return points;

  const result: Vec3Like[] = [points[0]!];

  for (let i = 1; i < points.length - 1; i += 1) {
    const previous = result[result.length - 1]!;
    const current = points[i]!;
    const next = points[i + 1]!;

    const inX = Math.sign(current.x - previous.x);
    const inZ = Math.sign(current.z - previous.z);
    const outX = Math.sign(next.x - current.x);
    const outZ = Math.sign(next.z - current.z);

    if (inX !== outX || inZ !== outZ) result.push(current);
  }

  result.push(points[points.length - 1]!);
  return result;
}

function heuristic(a: CellPos, b: CellPos): number {
  return Math.abs(a.cx - b.cx) + Math.abs(a.cz - b.cz);
}
