/**
 * TreehouseCabinBuilder - Kabine, Dach und Fenster eines Baumhauses.
 *
 * Der Teil des Modells, der aus der Vorlage am deutlichsten spricht: warme
 * braune Holzwand mit Fachwerk, eine offene Tuer zur Dorfmitte, ein rundes
 * blau schimmerndes Bullauge an der Rueckwand, kleine blaue Fenster an den
 * Seiten und ein Schraegdach aus zwei Platten mit Firstbalken.
 *
 * Die Kabine wird um den Stamm herum gebaut: die Tuer zeigt zum
 * Dorfmittelpunkt, das Bullauge nach aussen.
 */

import * as THREE from 'three';

import type { TreehouseSite } from '@arena/shared/world/TreehouseVillage';

import type { TreehouseMaterials } from './TreehouseMaterials.ts';
import { TreehouseParts } from './TreehouseParts.ts';

const DEG = Math.PI / 180;

/** Halbe Wandstaerke. */
const WALL_HALF = 0.1;
/** Halbe Breite des Tuerdurchgangs (1,4 m). */
const DOOR_HALF = 0.7;

export class TreehouseCabinBuilder {
  constructor(
    private readonly parts: TreehouseParts,
    private readonly materials: TreehouseMaterials
  ) {}

  public build(site: TreehouseSite): void {
    this.buildWalls(site);
    this.buildPorthole(site);
    this.buildWindows(site);
    this.buildRoof(site);
  }

  /** Vier Waende mit Tuer, dazu Eckpfosten und umlaufende Balken (Fachwerk). */
  private buildWalls(site: TreehouseSite): void {
    const half = site.cabinHalf;
    const height = site.cabinHeight;
    const midY = site.deckY + height / 2;
    const sideHalf = (half - DOOR_HALF) / 2;
    const sideCenter = DOOR_HALF + sideHalf;

    this.wall(site, 0, -half, half, WALL_HALF, midY, height);
    this.wall(site, -half, 0, WALL_HALF, half, midY, height);
    this.wall(site, half, 0, WALL_HALF, half, midY, height);
    this.wall(site, -sideCenter, half, sideHalf, WALL_HALF, midY, height);
    this.wall(site, sideCenter, half, sideHalf, WALL_HALF, midY, height);

    for (const sx of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        const point = TreehouseParts.local(site, sx * half, sz * half);
        this.parts.place(
          this.parts.box(0.3, height, 0.3),
          this.materials.frame,
          point.x,
          midY,
          point.z,
          site.rotY
        );
      }
    }

    const beams: ReadonlyArray<readonly [number, number, number, number]> = [
      [0, -half, half * 2 + 0.3, 0.24],
      [-half, 0, 0.24, half * 2],
      [half, 0, 0.24, half * 2],
      [-sideCenter, half, sideHalf * 2, 0.24],
      [sideCenter, half, sideHalf * 2, 0.24],
    ];

    for (const [x, z, width, depth] of beams) {
      const point = TreehouseParts.local(site, x, z);
      this.parts.place(
        this.parts.box(width, 0.22, depth),
        this.materials.frame,
        point.x,
        site.deckY + height - 0.11,
        point.z,
        site.rotY
      );
      this.parts.place(
        this.parts.box(width, 0.16, depth),
        this.materials.frame,
        point.x,
        site.deckY + 0.08,
        point.z,
        site.rotY
      );
    }

    // Tuerrahmen und Sturz ueber dem offenen Durchgang
    for (const side of [-1, 1] as const) {
      const point = TreehouseParts.local(site, side * DOOR_HALF, half);
      this.parts.place(
        this.parts.box(0.16, 2.2, 0.26),
        this.materials.frame,
        point.x,
        site.deckY + 1.1,
        point.z,
        site.rotY
      );
    }
    const lintel = TreehouseParts.local(site, 0, half);
    this.parts.place(
      this.parts.box(DOOR_HALF * 2 + 0.2, 0.2, 0.26),
      this.materials.frame,
      lintel.x,
      site.deckY + 2.2,
      lintel.z,
      site.rotY
    );
  }

  /** Rundes Bullauge an der Rueckwand, darueber ein kleines blaues Fenster. */
  private buildPorthole(site: TreehouseSite): void {
    const point = TreehouseParts.local(site, 0, -site.cabinHalf - 0.12);
    const y = site.deckY + 1.5;
    const facing = site.rotY + 180;

    this.parts.place(new THREE.TorusGeometry(0.78, 0.11, 8, 20), this.materials.frame, point.x, y, point.z, facing);
    this.parts.place(new THREE.TorusGeometry(0.62, 0.05, 6, 18), this.materials.metal, point.x, y, point.z, facing);
    this.parts.place(new THREE.CircleGeometry(0.6, 22), this.materials.glass, point.x, y, point.z, facing);

    for (let index = 0; index < 4; index += 1) {
      const angle = (index / 4) * Math.PI * 2 + 0.78;
      this.parts.place(
        this.parts.box(0.14, 0.14, 0.1),
        this.materials.metal,
        point.x + Math.cos(angle) * 0.78,
        y + Math.sin(angle) * 0.78,
        point.z
      );
    }

    const frame = TreehouseParts.local(site, 0, -site.cabinHalf - 0.07);
    const pane = TreehouseParts.local(site, 0, -site.cabinHalf - 0.17);
    this.parts.place(
      this.parts.box(0.86, 0.52, 0.18),
      this.materials.frame,
      frame.x,
      site.deckY + 2.5,
      frame.z,
      site.rotY
    );
    this.parts.place(
      // Das Glas steht vor dem Rahmen - sonst verschwindet es in der Wand.
      this.parts.box(0.66, 0.34, 0.14),
      this.materials.pane,
      pane.x,
      site.deckY + 2.5,
      pane.z,
      site.rotY
    );
  }

  /** Kleine blaue Fenster auf beiden Seitenwaenden. */
  private buildWindows(site: TreehouseSite): void {
    const y = site.deckY + 1.62;

    for (const side of [-1, 1] as const) {
      const frame = TreehouseParts.local(site, side * (site.cabinHalf + 0.02), 0);
      const pane = TreehouseParts.local(site, side * (site.cabinHalf + 0.11), 0);
      this.parts.place(
        this.parts.box(0.2, 0.86, 1.12),
        this.materials.frame,
        frame.x,
        y,
        frame.z,
        site.rotY
      );
      this.parts.place(
        // Das Glas steht vor dem Rahmen, nicht darin: so leuchtet das Fenster
        // auch aus der Ferne blau.
        this.parts.box(0.2, 0.62, 0.86),
        this.materials.pane,
        pane.x,
        y,
        pane.z,
        site.rotY
      );
    }
  }

  /** Schraegdach mit zwei Platten und einem Firstbalken. */
  private buildRoof(site: TreehouseSite): void {
    const run = site.cabinHalf + 0.45;
    const pitch = Math.atan2(site.roofRise, run);
    const panelLength = Math.hypot(run, site.roofRise);
    const y = site.deckY + site.cabinHeight + site.roofRise / 2;

    for (const side of [-1, 1] as const) {
      const point = TreehouseParts.local(site, 0, (side * run) / 2);
      this.parts.place(
        this.parts.box(site.cabinHalf * 2 + 0.8, 0.18, panelLength),
        this.materials.roof,
        point.x,
        y,
        point.z,
        site.rotY,
        (side * pitch) / DEG
      );
    }

    const ridge = TreehouseParts.local(site, 0, 0);
    this.parts.place(
      this.parts.box(site.cabinHalf * 2 + 0.9, 0.2, 0.28),
      this.materials.frame,
      ridge.x,
      site.deckY + site.cabinHeight + site.roofRise + 0.08,
      ridge.z,
      site.rotY
    );

    this.buildGables(site);
  }

  /**
   * Giebelwaende unter dem Dach.
   *
   * Ohne sie klafft an den Stirnseiten ein Dreieck ins Leere - der First laeuft
   * ueber die Breite, die Dachplatten fallen nach beiden Seiten ab.
   */
  private buildGables(site: TreehouseSite): void {
    const shape = new THREE.Shape();
    shape.moveTo(-site.cabinHalf, 0);
    shape.lineTo(site.cabinHalf, 0);
    shape.lineTo(0, site.roofRise);
    shape.closePath();

    for (const side of [-1, 1] as const) {
      const point = TreehouseParts.local(site, side * site.cabinHalf, 0);
      this.parts.place(
        new THREE.ShapeGeometry(shape),
        this.materials.wood,
        point.x,
        site.deckY + site.cabinHeight,
        point.z,
        // Die Flaeche liegt in XY und schaut nach +Z; um 90 Grad gedreht zeigt
        // sie an die Stirnseite.
        site.rotY + 90 * side
      );
    }
  }

  private wall(
    site: TreehouseSite,
    x: number,
    z: number,
    halfX: number,
    halfZ: number,
    midY: number,
    height: number
  ): void {
    const point = TreehouseParts.local(site, x, z);
    this.parts.place(
      this.parts.box(halfX * 2, height, halfZ * 2),
      this.materials.wood,
      point.x,
      midY,
      point.z,
      site.rotY
    );
  }
}
