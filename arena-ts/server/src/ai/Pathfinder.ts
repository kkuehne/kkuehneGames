import type { Vec3Like } from '@arena/shared/config/GameConfig';

import type { NavGrid } from './NavGrid.ts';

/** Ein Rasterschritt eines Blueprints oder Pfades. */
export interface CellPos {
  cx: number;
  cz: number;
  /** Nav-Ebene (0 = Boden, 1 = Deck, 2 = Spitze) */
  layer?: number;
}

const NEIGHBOURS: readonly [number, number][] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/** Kosten einer Rampe gegenueber einem flachen Zellschritt. */
const LAYER_STEP_COST = 2;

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
 * Pathfinder - A* auf dem mehrstufigen NavGrid.
 *
 * 4-Nachbarn je Ebene, Manhattan-Heuristik plus Ebenen-Abstand. Rampen sind
 * zusaetzliche Kanten zwischen zwei Ebenen: nur so findet ein Bot den Weg
 * ueber eine Bruecke oder auf das Turmdeck, statt unten durchzulaufen.
 */
export function findPath(nav: NavGrid, from: Vec3Like, to: Vec3Like): Vec3Like[] | null {
  const fromLayer = nav.layerForY(from.y);
  const toLayer = nav.layerForY(to.y);

  const startCell = nearestFreeCell(nav, nav.worldToCell(from.x), nav.worldToCell(from.z), fromLayer);
  const goalCell = nearestFreeCell(nav, nav.worldToCell(to.x), nav.worldToCell(to.z), toLayer);
  if (!startCell || !goalCell) return null;

  const startIndex = nav.node(startCell.cx, startCell.cz, startCell.layer ?? 0);
  const goalIndex = nav.node(goalCell.cx, goalCell.cz, goalCell.layer ?? 0);
  if (startIndex === goalIndex) return [];

  const total = nav.nodeTotal;
  const gScore = new Float32Array(total).fill(Infinity);
  const cameFrom = new Int32Array(total).fill(-1);
  const closed = new Uint8Array(total);
  const open = new MinHeap();

  gScore[startIndex] = 0;
  open.push(startIndex, heuristic(nav, startCell, goalCell));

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

    const cell = nav.cellOfNode(current);
    const baseCost = gScore[current]!;

    for (const [dx, dz] of NEIGHBOURS) {
      const nx = cell.cx + dx;
      const nz = cell.cz + dz;
      if (!nav.isInside(nx, nz)) continue;
      if (nav.isBlockedAt(nx, nz, cell.layer)) continue;

      const neighbour = nav.node(nx, nz, cell.layer);
      if (closed[neighbour] === 1) continue;

      const tentative = baseCost + 1;
      if (tentative >= gScore[neighbour]!) continue;

      gScore[neighbour] = tentative;
      cameFrom[neighbour] = current;
      open.push(neighbour, tentative + heuristic(nav, { cx: nx, cz: nz }, goalCell));
    }

    // Rampen: Kanten auf eine andere Ebene
    for (const edge of nav.neighbours(current)) {
      if (closed[edge.node] === 1) continue;
      if (nav.isBlockedNode(edge.node)) continue;

      const tentative = baseCost + edge.cost;
      if (tentative >= gScore[edge.node]!) continue;

      gScore[edge.node] = tentative;
      cameFrom[edge.node] = current;
      open.push(edge.node, tentative + heuristic(nav, nav.cellOfNode(edge.node), goalCell));
    }
  }

  if (!found) return null;

  // Pfad rueckwaerts einsammeln, Startzelle weglassen (dort steht der Bot schon)
  const nodes: number[] = [];
  let cursor = goalIndex;
  while (cursor !== -1 && cursor !== startIndex) {
    nodes.push(cursor);
    cursor = cameFrom[cursor]!;
  }
  nodes.reverse();

  const kept = simplifyCells(nodes.map((node) => nav.cellOfNode(node)));

  // Die Hoehe kommt aus dem NavGrid: auf dem Boden ist das die Landschaft,
  // auf Decks die Deckhoehe. So laeuft der Bot wirklich auf dem Huegel.
  return kept.map((cell) => ({
    x: nav.cellCenter(cell.cx),
    y: nav.heightAt(cell.cx, cell.cz, cell.layer),
    z: nav.cellCenter(cell.cz),
  }));
}

/**
 * Naechste freie Zelle. Sucht in Ringen nach aussen, damit ein Ziel knapp hinter
 * einer Wand trotzdem erreichbar bleibt.
 */
export function nearestFreeCell(
  nav: NavGrid,
  cx: number,
  cz: number,
  layer = 0
): CellPos | null {
  const startX = Math.max(0, Math.min(nav.cols - 1, cx));
  const startZ = Math.max(0, Math.min(nav.rows - 1, cz));
  if (!nav.isBlockedAt(startX, startZ, layer)) return { cx: startX, cz: startZ, layer };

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
        if (nav.isBlockedAt(nx, nz, layer)) continue;

        const distance = dx * dx + dz * dz;
        if (distance < bestDistance) {
          bestDistance = distance;
          best = { cx: nx, cz: nz, layer };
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

    // Ein Ebenenwechsel ist immer ein Wegpunkt, auch wenn X/Z gleich bleiben.
    if (previous.y !== current.y || current.y !== next.y) {
      result.push(current);
      continue;
    }

    const inX = Math.sign(current.x - previous.x);
    const inZ = Math.sign(current.z - previous.z);
    const outX = Math.sign(next.x - current.x);
    const outZ = Math.sign(next.z - current.z);

    if (inX !== outX || inZ !== outZ) result.push(current);
  }

  result.push(points[points.length - 1]!);
  return result;
}

/**
 * Dasselbe fuer Zellpositionen: kollineare Zwischenpunkte fallen weg, ein
 * Ebenenwechsel bleibt immer erhalten. Die Hoehe wird erst danach eingesetzt -
 * eine Huegelkante ist kein Ebenenwechsel und soll den Pfad nicht aufblaehen.
 */
function simplifyCells(
  cells: readonly { cx: number; cz: number; layer: number }[]
): { cx: number; cz: number; layer: number }[] {
  if (cells.length <= 2) return [...cells];

  const result = [cells[0]!];

  for (let index = 1; index < cells.length - 1; index += 1) {
    const previous = result[result.length - 1]!;
    const current = cells[index]!;
    const next = cells[index + 1]!;

    if (previous.layer !== current.layer || current.layer !== next.layer) {
      result.push(current);
      continue;
    }

    const inX = Math.sign(current.cx - previous.cx);
    const inZ = Math.sign(current.cz - previous.cz);
    const outX = Math.sign(next.cx - current.cx);
    const outZ = Math.sign(next.cz - current.cz);

    if (inX !== outX || inZ !== outZ) result.push(current);
  }

  result.push(cells[cells.length - 1]!);
  return result;
}

function heuristic(nav: NavGrid, a: CellPos, b: CellPos): number {
  const layerA = a.layer ?? 0;
  const layerB = b.layer ?? 0;
  return Math.abs(a.cx - b.cx) + Math.abs(a.cz - b.cz) + Math.abs(layerA - layerB) * LAYER_STEP_COST;
}
