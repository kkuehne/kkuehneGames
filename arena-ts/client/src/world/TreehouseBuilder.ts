/**
 * TreehouseBuilder - das 3D-Modell der Baumhaeuser.
 *
 * Nach der Vorlage gebaut: dicker Baumstamm mit Wurzeln, gruene Krone ueber
 * dem Dach, umlaufende Veranda mit Holzgelander, eine Aufstiegs-Rampe mit
 * Trittstufen - und die Kabine selbst (`TreehouseCabinBuilder`) mit
 * Schraegdach, offener Tuer, Bullauge und kleinen blauen Fenstern. Die goldene
 * LootChest in der Kabine kommt aus `map.chests` (ChestBatch), steht also auf
 * Server und Client an derselben Stelle.
 *
 * Alle Teile werden mit ihrer Weltmatrix in eine Gruppe gelegt und danach je
 * Material zu **einer** Geometrie verschmolzen (`mergeSiblingMeshes`). Vier
 * Baumhaeuser mit zusammen ein paar hundert Brettern kosten so rund zehn
 * Draw-Calls statt ein paar hundert.
 */

import * as THREE from 'three';

import {
  TREEHOUSE,
  type TreehouseSite,
  type TreehouseVillage,
} from '@arena/shared/world/TreehouseVillage';

import { mergeSiblingMeshes } from '../graphics/MeshMerge.ts';
import { TreehouseCabinBuilder } from './TreehouseCabinBuilder.ts';
import type { TreehouseMaterials } from './TreehouseMaterials.ts';
import { TreehouseParts } from './TreehouseParts.ts';

const DEG = Math.PI / 180;

/** Halbe Dicke des Verandabodens (Optik). */
const DECK_HALF = 0.075;
/** Anzahl der Verandasegmente. */
const SEGMENTS = 16;

export class TreehouseBuilder {
  private readonly parts: TreehouseParts;

  constructor(
    private readonly scene: THREE.Scene,
    materials: TreehouseMaterials
  ) {
    this.parts = new TreehouseParts(materials);
    this.parts.group.name = 'treehouse-village';
    this.scene.add(this.parts.group);
  }

  public build(village: TreehouseVillage): void {
    const cabin = new TreehouseCabinBuilder(this.parts, this.parts.materials);

    for (const site of village.treehouses) {
      this.buildTrunk(site);
      this.buildCrown(site);
      this.buildDeck(site);
      cabin.build(site);
      this.buildRailing(site, village);
      if (site.ramp) this.buildRamp(site);
    }

    mergeSiblingMeshes(this.parts.group);
  }

  public dispose(): void {
    this.scene.remove(this.parts.group);
    this.parts.group.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (mesh.isMesh) mesh.geometry.dispose();
    });
    this.parts.disposeGeometries();
    this.parts.group.clear();
  }

  // --- Bau eines Baumhauses ----------------------------------------------

  /** Dicker Stamm bis unter den First, dazu sechs Wurzeln am Boden. */
  private buildTrunk(site: TreehouseSite): void {
    const bottom = site.groundY - 0.4;
    const top = site.deckY + site.cabinHeight + site.roofRise * 0.4;
    const trunk = new THREE.CylinderGeometry(
      site.trunkRadius * 0.82,
      site.trunkRadius * 1.15,
      top - bottom,
      12,
      1
    );
    this.parts.place(trunk, this.parts.materials.bark, site.x, (bottom + top) / 2, site.z);

    // Wurzeln: flache Balken, die radial aus dem Stamm laufen
    for (let index = 0; index < 6; index += 1) {
      const angle = (index / 6) * Math.PI * 2 + 0.35;
      this.parts.place(
        this.parts.box(site.trunkRadius * 0.9, 0.55, 3.2),
        this.parts.materials.bark,
        site.x + Math.cos(angle) * site.trunkRadius,
        site.groundY + 0.32,
        site.z + Math.sin(angle) * site.trunkRadius,
        Math.atan2(Math.cos(angle), Math.sin(angle)) / DEG
      );
    }
  }

  /** Gruene Krone ueber dem Dach - drei Ballen, der obere heller. */
  private buildCrown(site: TreehouseSite): void {
    const baseY = site.deckY + site.cabinHeight + site.roofRise;
    const radius = TREEHOUSE.crownRadius;

    this.parts.place(
      new THREE.IcosahedronGeometry(radius, 1),
      this.parts.materials.leaf,
      site.x,
      baseY + radius * 0.55,
      site.z
    );
    this.parts.place(
      new THREE.IcosahedronGeometry(radius * 0.78, 1),
      this.parts.materials.leafLight,
      site.x + radius * 0.5,
      baseY + radius * 1.15,
      site.z - radius * 0.35
    );
    this.parts.place(
      new THREE.IcosahedronGeometry(radius * 0.7, 1),
      this.parts.materials.leaf,
      site.x - radius * 0.55,
      baseY + radius * 1.0,
      site.z + radius * 0.4
    );

    // Ein paar Aeste tragen die Krone sichtbar
    for (const side of [-1, 1] as const) {
      this.parts.place(
        this.parts.box(0.32, 2.6, 0.32),
        this.parts.materials.bark,
        site.x + side * radius * 0.42,
        baseY + radius * 0.2,
        site.z,
        0,
        side * 32
      );
    }
  }

  /** Umlaufende Veranda: ein Ring aus Brettern plus Boden unter der Kabine. */
  private buildDeck(site: TreehouseSite): void {
    const radius = site.deckRadius - TREEHOUSE.verandaWidth / 2;
    const chord = 2 * radius * Math.sin(Math.PI / SEGMENTS);

    for (let index = 0; index < SEGMENTS; index += 1) {
      const angle = (index / SEGMENTS) * Math.PI * 2;
      const material = index % 3 === 0 ? this.parts.materials.woodDark : this.parts.materials.woodWarm;
      this.parts.place(
        // Lokal X zeigt radial (Verandabreite), lokal Z tangential (Sehne).
        this.parts.box(TREEHOUSE.verandaWidth, DECK_HALF * 2, chord * 1.08),
        material,
        site.x + Math.cos(angle) * radius,
        site.deckY - DECK_HALF,
        site.z + Math.sin(angle) * radius,
        -angle / DEG
      );
    }

    // Boden unter der Kabine (der Stamm steht mittig darin)
    this.parts.place(
      this.parts.box(site.cabinHalf * 2 + 0.2, 0.14, site.cabinHalf * 2 + 0.2),
      this.parts.materials.woodDark,
      site.x,
      site.deckY - 0.07,
      site.z
    );
  }

  /**
   * Holzgelander um die Veranda.
   *
   * Wo eine Bruecke oder die Rampe ansetzt, bleibt eine Luecke - sonst steht
   * mitten im Uebergang ein Gelander.
   */
  private buildRailing(site: TreehouseSite, village: TreehouseVillage): void {
    const gaps = TreehouseBuilder.gapAngles(site, village);
    const radius = site.deckRadius - 0.09;

    const nearGap = (angle: number): boolean =>
      gaps.some((gap) => Math.abs(Math.atan2(Math.sin(angle - gap), Math.cos(angle - gap))) < 0.26);

    for (let index = 0; index < SEGMENTS; index += 1) {
      const angle = (index / SEGMENTS) * Math.PI * 2;
      if (nearGap(angle)) continue;

      this.parts.place(
        this.parts.box(0.16, TREEHOUSE.railHeight, 0.16),
        this.parts.materials.woodDark,
        site.x + Math.cos(angle) * radius,
        site.deckY + TREEHOUSE.railHeight / 2,
        site.z + Math.sin(angle) * radius
      );

      const next = ((index + 1) / SEGMENTS) * Math.PI * 2;
      if (nearGap((angle + next) / 2)) continue;

      const mid = (angle + next) / 2;
      const length = 2 * radius * Math.sin(Math.PI / SEGMENTS) + 0.14;
      for (const height of [TREEHOUSE.railHeight, TREEHOUSE.railHeight * 0.55]) {
        this.parts.place(
          this.parts.box(0.13, 0.11, length),
          height > 0.9 ? this.parts.materials.wood : this.parts.materials.woodDark,
          site.x + Math.cos(mid) * radius,
          site.deckY + height,
          site.z + Math.sin(mid) * radius,
          -mid / DEG
        );
      }
    }

    // Endpfosten an jeder Luecke: der Handlauf endet sauber, statt zu schweben.
    for (const gap of gaps) {
      for (const offset of [0.26, -0.26]) {
        this.parts.place(
          this.parts.box(0.14, TREEHOUSE.railHeight, 0.14),
          this.parts.materials.woodDark,
          site.x + Math.cos(gap + offset) * radius,
          site.deckY + TREEHOUSE.railHeight / 2,
          site.z + Math.sin(gap + offset) * radius
        );
      }
    }
  }

  /** Aufstiegs-Rampe: Trittstufen auf dem Rampenkoerper, dazu Gelander. */
  private buildRamp(site: TreehouseSite): void {
    const ramp = site.ramp;
    if (!ramp) return;

    const dx = ramp.to.x - ramp.from.x;
    const dy = ramp.to.y - ramp.from.y;
    const dz = ramp.to.z - ramp.from.z;
    const run = Math.hypot(dx, dz);
    const length = Math.hypot(run, dy);
    const yaw = Math.atan2(dx, dz) / DEG;
    const tilt = -Math.atan2(dy, run) / DEG;
    const perpX = Math.cos(yaw * DEG);
    const perpZ = -Math.sin(yaw * DEG);

    // Trittstufen: kurze Bretter quer auf der Laufbahn
    const steps = Math.max(6, Math.round(length / 0.55));
    for (let index = 1; index < steps; index += 1) {
      const t = index / steps;
      this.parts.place(
        this.parts.box(ramp.width * 0.94, 0.09, 0.2),
        this.parts.materials.woodDark,
        ramp.from.x + dx * t,
        ramp.from.y + dy * t + 0.05,
        ramp.from.z + dz * t,
        yaw,
        tilt
      );
    }

    // Zwei Gelander mit Pfosten und Handlauf
    for (const side of [-1, 1] as const) {
      const offset = side * (ramp.width / 2 + 0.06);
      const startX = ramp.from.x + perpX * offset;
      const startZ = ramp.from.z + perpZ * offset;

      this.parts.place(
        this.parts.box(0.09, 0.09, length),
        this.parts.materials.wood,
        startX + dx / 2,
        ramp.from.y + dy / 2 + TREEHOUSE.railHeight,
        startZ + dz / 2,
        yaw,
        tilt
      );

      const posts = Math.max(3, Math.round(length / 3));
      for (let index = 0; index <= posts; index += 1) {
        const t = index / posts;
        this.parts.place(
          this.parts.box(0.1, TREEHOUSE.railHeight, 0.1),
          this.parts.materials.woodDark,
          startX + dx * t,
          ramp.from.y + dy * t + TREEHOUSE.railHeight / 2,
          startZ + dz * t
        );
      }
    }
  }

  // --- Werkzeug ----------------------------------------------------------

  /** Peilungen (Radiant, Standard-Mathe) zu allen Bruecken und zur Rampe. */
  private static gapAngles(site: TreehouseSite, village: TreehouseVillage): number[] {
    const gaps: number[] = [];

    for (const bridge of village.bridges) {
      if (bridge.fromId === site.id) {
        gaps.push(Math.atan2(bridge.from.z - site.z, bridge.from.x - site.x));
      }
      if (bridge.toId === site.id) {
        gaps.push(Math.atan2(bridge.to.z - site.z, bridge.to.x - site.x));
      }
    }

    if (site.ramp) {
      gaps.push(Math.atan2(site.ramp.to.z - site.z, site.ramp.to.x - site.x));
    }

    return gaps;
  }
}
