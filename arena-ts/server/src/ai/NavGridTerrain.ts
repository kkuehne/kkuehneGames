import {
  TERRAIN,
} from '@arena/shared/terrain/TerrainGenerator';
import {
  foliageBlockRadius,
  type FoliageInstance,
} from '@arena/shared/terrain/FoliageGenerator';
import { NavGrid } from './NavGrid.ts';

/**
 * NavGridTerrain - Teil von NavGrid (ausgelagert, gleiche Logik).
 */
export class NavGridTerrain {
  constructor(private readonly grid: NavGrid) {}

  /**
   * Steile Gelaendekanten sperren.
   *
   * Alles ueber 45 Grad ist fuer Bots eine Wand - sie laufen aussen herum,
   * statt am Hang zu kleben. Der Spieler kommt mit 50 Grad Kletterwinkel
   * weiterhin hoch; das Raster ist bewusst etwas vorsichtiger.
   */
  public applyTerrain(): void {
    const terrain = this.grid.terrain;
    if (!terrain) return;

    for (let cz = 0; cz < this.grid.rows; cz += 1) {
      for (let cx = 0; cx < this.grid.cols; cx += 1) {
        const node = this.grid.node(cx, cz, 0);
        if (this.grid.staticBlocked[node] === 1) continue;
        if (this.grid.staticWalk[node] !== 1 && this.grid.walkRefs[node] === 0) continue;
        if (this.isOnLane(this.grid.cellCenter(cx), this.grid.cellCenter(cz))) continue;

        const slope = terrain.getSlopeAt(this.grid.cellCenter(cx), this.grid.cellCenter(cz));
        if (slope > TERRAIN.cliffSlope) this.grid.staticBlocked[node] = 1;
      }
    }
  }

  /** Liegt die Zelle in einem garantierten Laufweg? */
  public isOnLane(x: number, z: number): boolean {
    for (const lane of this.grid.lanes) {
      if (x >= lane.minX && x <= lane.maxX && z >= lane.minZ && z <= lane.maxZ) return true;
    }
    return false;
  }

  /** Baumstaemme und grosse Felsen blockieren ihre Zellen am Boden. */
  public applyFoliage(foliage: readonly FoliageInstance[]): void {
    for (const item of foliage) {
      const radius = foliageBlockRadius(item);
      if (radius <= 0) continue;

      // Pflanzen auf einer Plateau-Ebene sperren ihre Etage, nicht den Boden
      // darunter. Sonst wuerde eine Palme auf 6 m die Wiese unter der Klippe
      // blockieren. Liegt an der Stelle keine Deck-Flaeche, bleibt es beim
      // Boden - ein Baum im Tal darf keine Terrasse in der Naehe sperren.
      const cx = this.grid.worldToCell(item.x);
      const cz = this.grid.worldToCell(item.z);
      let layer = this.grid.layerForY(item.y + 0.2);
      if (!this.grid.isWalkableNode(this.grid.node(cx, cz, layer))) layer = 0;
      this.grid.navGridPieces.markBlockedCenters(
        item.x - radius,
        item.x + radius,
        item.z - radius,
        item.z + radius,
        layer
      );
    }
  }
}
