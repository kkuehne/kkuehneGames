/**
 * BridgePlankSystem - die zerschiessbaren Planken der Baumhaus-Bruecken.
 *
 * Jede Planke ist ein eigenes Bauteil:
 *
 * - **Physik**: eigener Rapier-Collider (`kind: 'piece'`, `ownerId = Plank-ID`).
 *   Ein Schuss, ein Hieb oder eine Druckwelle trifft damit genau diese Planke.
 * - **Navigation**: die Planke macht ihre NavGrid-Zellen begehbar (Referenz-
 *   zaehlung wie bei gebauten Boeden), damit Bots ueber die Bruecke laufen.
 * - **Haltbarkeit**: `TREEHOUSE.plankHp` (120 HP, Holz). Ist sie weg, klafft
 *   eine Luecke ueber dem Abgrund - der Collider verschwindet und die Zellen
 *   sind wieder gesperrt.
 *
 * Weil die Planken nur vom Server verwaltet werden, liegen sie bewusst nicht
 * im Schema: der Client zeichnet sie aus `OpenWorld.treehouses` und entfernt
 * eine Planke auf das Ereignis `bridge-plank-destroyed` hin.
 */

import type { PhysicsWorld } from '@arena/shared/physics/PhysicsWorld';
import {
  addTreehousePlankPhysics,
  type TreehouseCollider,
} from '@arena/shared/world/TreehousePhysics';
import {
  TREEHOUSE,
  type TreehouseBridge,
  type TreehousePlank,
  type TreehouseVillage,
} from '@arena/shared/world/TreehouseVillage';

import type { NavGrid } from '../ai/NavGrid.ts';

/** So weit darf eine Zellmitte neben der Planke liegen, um begehbar zu sein. */
const WALK_MARGIN_X = 0.6;
/**
 * Laengs der Bruecke ist die Toleranz groesser: zwischen zwei Planken liegt
 * eine Luecke, und eine 2-m-Zelle muss trotzdem als Laufbahn erkannt werden.
 */
const WALK_MARGIN_Z = 1.05;
/** Zusatzkosten eines Ebenenwechsels auf der Bruecke (wie bei Rampen). */
const LAYER_STEP_COST = 2;

const DEG = Math.PI / 180;

interface PlankState {
  readonly plank: TreehousePlank;
  hp: number;
  readonly maxHp: number;
  collider: TreehouseCollider | null;
  readonly cells: number[];
  readonly layer: number;
}

export interface PlankDamageResult {
  readonly damaged: boolean;
  readonly destroyed: boolean;
}

export class BridgePlankSystem {
  private readonly planks = new Map<string, PlankState>();
  /** Ebenenwechsel je Bruecke (Zelle unten <-> Zelle oben) */
  private readonly bridgeEdges = new Map<string, [number, number][]>();
  private physics: PhysicsWorld | null = null;
  private nav: NavGrid | null = null;

  /** Wird nach dem Zerstoeren einer Planke aufgerufen (Broadcast im Raum). */
  public onDestroyed: ((id: string, byId: string) => void) | null = null;

  public get count(): number {
    return this.planks.size;
  }

  public get bridgeCount(): number {
    return this.bridgeEdges.size;
  }

  public ids(): string[] {
    return [...this.planks.keys()];
  }

  public plank(id: string): TreehousePlank | null {
    return this.planks.get(id)?.plank ?? null;
  }

  public hpOf(id: string): number {
    return this.planks.get(id)?.hp ?? 0;
  }

  public get maxHp(): number {
    return TREEHOUSE.plankHp;
  }

  /**
   * Dorf einer neuen Runde uebernehmen: Collider, Planken und Nav-Zellen.
   *
   * Muss **nach** `nav.rebuild(...)` laufen - der Neuaufbau leert die Zellen.
   */
  public reset(village: TreehouseVillage, physics: PhysicsWorld, nav: NavGrid): void {
    this.clear();
    this.physics = physics;
    this.nav = nav;

    const colliders = addTreehousePlankPhysics(physics, village);

    for (const plank of village.planks) {
      const layer = nav.layerForY(plank.y);
      const cells = BridgePlankSystem.walkCells(nav, plank, layer);
      for (const node of cells) nav.walkRefs[node] = nav.walkRefs[node]! + 1;
      nav.pieceWalk.set(plank.id, cells);

      this.planks.set(plank.id, {
        plank,
        hp: TREEHOUSE.plankHp,
        maxHp: TREEHOUSE.plankHp,
        collider: colliders.get(plank.id) ?? null,
        cells,
        layer,
      });
    }

    for (const bridge of village.bridges) this.linkBridge(bridge, nav);
  }

  /**
   * Schaden an genau einer Planke (Treffer aus Raycast oder Projektil).
   *
   * Der Aufrufer entscheidet ueber die Hoehe des Schadens; hier wird nur
   * abgezogen und bei 0 HP abgeraeumt.
   */
  public damageById(id: string, amount: number, byId = ''): PlankDamageResult {
    const state = this.planks.get(id);
    if (!state || amount <= 0) return { damaged: false, destroyed: false };

    state.hp = Math.max(0, state.hp - amount);
    if (state.hp > 0) return { damaged: true, destroyed: false };

    this.remove(id, byId);
    return { damaged: true, destroyed: true };
  }

  /**
   * Druckwelle: alle Planken im Radius reissen sofort ab.
   *
   * Gibt die Zahl der zerstoerten Planken zurueck (Tests und Log).
   */
  public damageWithin(x: number, y: number, z: number, radius: number, byId = ''): number {
    if (radius <= 0) return 0;

    let destroyed = 0;
    for (const id of this.ids()) {
      const plank = this.planks.get(id)?.plank;
      if (!plank) continue;
      if (Math.hypot(plank.x - x, plank.y - y, plank.z - z) > radius) continue;
      if (this.remove(id, byId)) destroyed += 1;
    }

    return destroyed;
  }

  /** Planke entfernen: Collider, Nav-Zellen und Ebenenkanten. */
  public remove(id: string, byId = ''): boolean {
    const state = this.planks.get(id);
    if (!state) return false;
    this.planks.delete(id);

    const nav = this.nav;
    if (nav) {
      for (const node of state.cells) {
        const next = nav.walkRefs[node]! - 1;
        nav.walkRefs[node] = next > 0 ? next : 0;
      }
      nav.pieceWalk.delete(id);
      this.dropDeadEdges(state.plank.bridgeId, nav);
    }

    if (state.collider && this.physics) this.physics.removeCollider(state.collider);
    state.collider = null;

    this.onDestroyed?.(id, byId);
    return true;
  }

  /** Zustand vergessen (Rundenwechsel, Raum zu). Die Nav kommt vom Aufrufer neu. */
  public clear(): void {
    this.planks.clear();
    this.bridgeEdges.clear();
    this.physics = null;
    this.nav = null;
  }

  // --- Intern ------------------------------------------------------------

  /**
   * Begehbare Zellen einer Planke.
   *
   * Geprueft wird im lokalen System der Planke: quer zur Laufbahn reicht die
   * halbe Brueckenbreite plus Marginalspielraum, laengs die halbe Planke plus
   * die halbe Plankendistanz. So deckt die Summe aller Planken die ganze
   * Laufbahn ab, ohne Zellen weit neben der Bruecke freizugeben.
   */
  private static walkCells(nav: NavGrid, plank: TreehousePlank, layer: number): number[] {
    const angle = plank.rotY * DEG;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const halfX = plank.halfWidth + WALK_MARGIN_X;
    const halfZ = plank.halfLength + WALK_MARGIN_Z;

    const extentX = Math.abs(cos) * halfX + Math.abs(sin) * halfZ;
    const extentZ = Math.abs(sin) * halfX + Math.abs(cos) * halfZ;

    const cells: number[] = [];

    for (
      let cz = nav.worldToCell(plank.z - extentZ);
      cz <= nav.worldToCell(plank.z + extentZ);
      cz += 1
    ) {
      for (
        let cx = nav.worldToCell(plank.x - extentX);
        cx <= nav.worldToCell(plank.x + extentX);
        cx += 1
      ) {
        const dx = nav.cellCenter(cx) - plank.x;
        const dz = nav.cellCenter(cz) - plank.z;
        const localX = dx * cos - dz * sin;
        const localZ = dx * sin + dz * cos;
        if (Math.abs(localX) > halfX || Math.abs(localZ) > halfZ) continue;

        const node = nav.node(cx, cz, layer);
        if (cells.includes(node)) continue;
        cells.push(node);
      }
    }

    return cells;
  }

  /**
   * Ebenenwechsel einer Bruecke verbinden.
   *
   * Liegen zwei benachbarte Planken auf verschiedenen Nav-Ebenen (die Bruecke
   * steigt von einer tieferen auf eine hoehere Veranda), braucht A* eine Kante -
   * genau wie bei einer Rampe.
   */
  private linkBridge(bridge: TreehouseBridge, nav: NavGrid): void {
    const edges: [number, number][] = [];
    let previous: { node: number; layer: number } | null = null;

    for (const plank of bridge.planks) {
      const state = this.planks.get(plank.id);
      if (!state || state.cells.length === 0) continue;

      const node = state.cells[0]!;
      if (previous && previous.layer !== state.layer && !nav.isBlockedNode(node)) {
        nav.addEdge(previous.node, node, LAYER_STEP_COST);
        edges.push([previous.node, node]);
      }

      previous = { node, layer: state.layer };
    }

    if (edges.length > 0) this.bridgeEdges.set(bridge.id, edges);
  }

  /** Kanten entfernen, deren eine Seite nicht mehr begehbar ist. */
  private dropDeadEdges(bridgeId: string, nav: NavGrid): void {
    const edges = this.bridgeEdges.get(bridgeId);
    if (!edges) return;

    const alive = edges.filter(([a, b]) => {
      if (!nav.isBlockedNode(a) && !nav.isBlockedNode(b)) return true;
      nav.removeEdge(a, b);
      return false;
    });

    if (alive.length > 0) this.bridgeEdges.set(bridgeId, alive);
    else this.bridgeEdges.delete(bridgeId);
  }
}
