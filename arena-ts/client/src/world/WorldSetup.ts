import * as THREE from 'three';

import { buildMapChests, buildMapPhysics } from '@arena/shared/map/MapGenerator';
import type { ArenaMap } from '@arena/shared/map/MapTemplates';
import { PhysicsWorld } from '@arena/shared/physics/PhysicsWorld';
import { generateFoliage } from '@arena/shared/terrain/FoliageGenerator';
import { generateOpenWorld, type OpenWorld } from '@arena/shared/world/WorldGenerator';
import { addTreehouseStructurePhysics } from '@arena/shared/world/TreehousePhysics';

import type { TerrainGenerator } from '@arena/shared/terrain/TerrainGenerator';

import { BarrelView } from '../entities/BarrelView.ts';
import { FoliageBuilder } from '../graphics/FoliageBuilder.ts';
import { WorldRenderer } from '../map/WorldRenderer.ts';
import { ChunkManager } from './ChunkManager.ts';
import { TreehouseView } from './TreehouseView.ts';

import type { GameApp } from '../core/GameApp.ts';

/** Ab dieser Strecke zieht das Schattenfenster dem Spieler nach (Meter). */
const SHADOW_FOCUS_STEP = 40;

/**
 * Mindestabstand zwischen zwei Backvorgaengen der Schattenkarte (ms).
 *
 * Ein Backvorgang zeichnet die ganze Szene ein zweites Mal. Bauen acht Bots
 * gleichzeitig, waere der Bestand vorher *jeden* Frame schmutzig - die
 * Schattenkarte wurde also dauerhaft neu gerechnet. 200 ms sind bei einem
 * Standbild, das ohnehin nur bei Aenderungen wandert, nicht zu sehen.
 */
const SHADOW_BAKE_INTERVAL = 200;

/**
 * WorldSetup - Welt, Gelaende und Schattenfenster der aktuellen Runde.
 *
 * Baut aus dem Karten-Seed die offene Welt (Terrain, Festungen, Truhen,
 * Sprungpads), haengt Renderer, Chunks, Faesser und Vegetation ein und zieht das
 * Schattenfenster nach. Laeuft einmal pro Runde - nicht pro Frame.
 *
 * Aus GameApp ausgelagert: gleiche Logik.
 */
export class WorldSetup {
  /** Welt-Renderer der aktuellen Karte (wird pro Runde neu gebaut) */
  public world: WorldRenderer | null = null;

  /** Generierte offene Welt der aktuellen Runde */
  public openWorld: OpenWorld | null = null;

  /** Landschaft der aktuellen Karte (Hoehenkarte fuer Mesh, Physik und Bauen) */
  public terrain: TerrainGenerator | null = null;

  /** Chunk-Loader: Gelaende, Heightfields, Wasser und Sprungpads */
  public chunks: ChunkManager | null = null;

  /** Explosiv-Faesser aus dem Server-Schema */
  public barrelsView: BarrelView | null = null;

  /** Baumhaus-Dorf der aktuellen Runde (Modelle, Planken, Collider) */
  public treehouseView: TreehouseView | null = null;

  public foliageBuilder: FoliageBuilder | null = null;

  /** Karte, aus der Welt, Physik, Minimap und Loot-Positionen kommen */
  public map: ArenaMap | null = null;

  public worldSeed = -1;

  /** Mittelpunkt des aktuellen Schattenfensters (x, z) - NaN = noch nie gesetzt */
  public readonly shadowFocus = new THREE.Vector2(Number.NaN, Number.NaN);

  /** true = die statische Schattenkarte muss im naechsten Frame neu gebacken werden */
  public shadowDirty = true;

  /** Zeitpunkt des letzten Backvorgangs (performance.now) */
  private lastShadowBake = 0;

  constructor(private readonly app: GameApp) {}

  /**
   * Baut die Welt auf, wenn der Server einen neuen Welt-Seed meldet.
   *
   * Der Seed steht im Zustand - dadurch klappt es auch, wenn das Ereignis
   * `round-started` verloren geht. Ein neuer Seed bedeutet immer eine
   * vollstaendig neu generierte Open World (Terrain, Festungen, Truhen,
   * Pflanzen, Chunks, Minimap).
   */
  public ensureWorld(seed: number): void {
    if (!seed || seed === this.worldSeed) return;
    this.worldSeed = seed;
    this.applyWorld(generateOpenWorld(seed));
  }

  /**
   * Komplette Welt neu aufbauen: Renderer, Chunks, Physik, Entity-Caches, Figur.
   *
   * Die generierte Welt ist auf Server und Client identisch, deshalb stehen
   * hier exakt dieselben Collider wie dort. Die Landschaft kommt als
   * Chunk-Heightfields (`ChunkManager`) - das globale Heightfield des Servers
   * waere fuer einen Client unnoetig teuer.
   */
  public applyWorld(world: OpenWorld): void {
    this.world?.dispose();
    this.foliageBuilder?.dispose();
    this.chunks?.dispose();
    this.barrelsView?.dispose();
    this.treehouseView?.dispose();
    this.treehouseView = null;

    const map: ArenaMap = world.map;
    this.openWorld = world;
    this.map = map;
    // Landschaft zuerst: Welt, Physik, Pflanzen und Bau-Vorschau brauchen
    // dieselben Hoehen (identisch zum Server, gleicher Seed).
    this.terrain = world.terrain;

    this.world = new WorldRenderer(this.app.scene, this.app.sunDirection, this.terrain);
    this.world.build(map);
    this.app.minimap.setMap(map);

    // Neue Welt, neues Schattenfenster: beim naechsten Frame einmal backen
    this.shadowFocus.set(Number.NaN, Number.NaN);
    this.shadowDirty = true;

    // Alte Collider haengen an der alten Welt - Liste leeren, nicht einzeln loeschen
    this.app.pieceBodies.clear();
    this.app.physics?.dispose();
    this.app.physics = new PhysicsWorld();
    // Landschaft kommt pro Chunk (ChunkManager), Gebaeude/Truhen global.
    buildMapPhysics(this.app.physics, map, this.terrain, false);
    buildMapChests(this.app.physics, map);

    // Baumhaus-Dorf: dieselben Collider wie auf dem Server (Stamm, Veranda,
    // Kabine); die Planken liegen als ein InstancedMesh darueber.
    addTreehouseStructurePhysics(this.app.physics, world.treehouses);
    this.treehouseView = new TreehouseView(this.app.scene);
    this.treehouseView.build(world.treehouses, this.app.physics);

    // Chunks: Gelaende-Meshes, Rapier-Heightfields, Wasser und Sprungpads
    this.chunks = new ChunkManager(this.app.scene, map, this.terrain, this.app.physics, world.jumpPads);

    // Explosiv-Faesser: server-autoritativ, lokal als kinematische Zylinder
    this.barrelsView = new BarrelView(this.app.scene, this.app.physics);

    // Vegetation: dieselbe Liste wie der Server, inklusive Stamm-/Fels-Collidern
    this.foliageBuilder = new FoliageBuilder(this.app.scene);
    this.foliageBuilder.build(map, this.terrain, generateFoliage(map, this.terrain), this.app.physics);
    // Hohes Gras: dieselben Zonen wie auf dem Server - was man sieht, tarnt.
    this.foliageBuilder.buildTallGrass(world.seed, world.tallGrass.zones, this.terrain);

    // Bauteile setzen auf der Landschaft auf - Vorschau und echtes Teil gleich
    this.app.buildController.terrain = this.terrain;

    // Alles, was zur alten Karte gehoerte, verschwindet
    for (const entity of this.app.lootSync.lootEntities.values()) entity.dispose();
    this.app.lootSync.lootEntities.clear();
    this.app.lootSync.chests.clear();
    for (const entity of this.app.projectileSync.projectiles.values()) entity.dispose();
    this.app.projectileSync.projectiles.clear();
    for (const ribbon of this.app.projectileSync.ribbons) ribbon.dispose();
    this.app.projectileSync.ribbons.clear();

    const me = this.app.network?.state?.players.get(this.app.network.sessionId);
    const start = me ?? map.spawnPoints[0] ?? { x: 0, z: 0 };
    // Plateau-Startpunkte tragen ihre Deckhoehe bereits im Punkt.
    const groundY = start.y ?? this.terrain.getHeightAt(start.x, start.z);

    this.app.body.character = this.app.physics.createCharacter({
      x: start.x,
      z: start.z,
      feetY: groundY + 0.05,
      ownerId: this.app.network?.sessionId ?? 'local',
    });

    this.app.body.position.set(start.x, groundY, start.z);
    this.app.body.velocityY = 0;
    this.app.body.grounded = true;
    this.app.body.swimming = false;
    this.app.body.launchTime = 0;
    this.app.body.launchX = 0;
    this.app.body.launchZ = 0;
    this.app.body.knockTime = 0;
    this.app.body.knockX = 0;
    this.app.body.knockZ = 0;
    this.app.body.gliding = false;
    this.app.body.glideRearmAt = 0;
    this.app.body.padFlightUntil = 0;
    this.app.body.airbornePeakY = groundY;

    // Erste Chunks sofort laden, damit der Start nicht in der Luft haengt
    this.chunks.update(this.app.body.position, 0);

    this.app.hud.setStatus(
      `Welt ${map.seed} · ${map.halfSize * 2} × ${map.halfSize * 2} m · ` +
        `${world.sites.length} Festungen · ${world.jumpPads.length} Sprungpads`
    );
  }

  /**
   * Schattenfenster nachziehen und die statische Schattenkarte erneuern.
   *
   * `renderer.shadowMap.autoUpdate` ist aus: die Schattenkarte wird nicht mehr
   * in jedem Frame gezeichnet, sondern nur, wenn sich die Welt geaendert hat -
   * neue Karte, gebautes oder zerstoertes Bauteil, geladener Chunk (`shadowDirty`)
   * oder wenn das Fenster dem Spieler nachwandert.
   */
  public updateShadowFocus(): void {
    const world = this.world;
    if (!world) return;

    const dx = this.app.body.position.x - this.shadowFocus.x;
    const dz = this.app.body.position.z - this.shadowFocus.y;
    if (!Number.isFinite(dx) || dx * dx + dz * dz > SHADOW_FOCUS_STEP * SHADOW_FOCUS_STEP) {
      world.setShadowFocus(this.app.body.position.x, this.app.body.position.z);
      this.shadowFocus.set(this.app.body.position.x, this.app.body.position.z);
      this.shadowDirty = true;
    }

    if (this.shadowDirty && performance.now() - this.lastShadowBake >= SHADOW_BAKE_INTERVAL) {
      this.app.graphics.refreshShadows();
      this.lastShadowBake = performance.now();
      this.shadowDirty = false;
    }
  }
}
