import { buildMapChests, buildMapPhysics } from '@arena/shared/map/MapGenerator';
import type { ArenaMap } from '@arena/shared/map/MapTemplates';
import { PhysicsWorld } from '@arena/shared/physics/PhysicsWorld';
import { TerrainGenerator } from '@arena/shared/terrain/TerrainGenerator';
import { generateFoliage } from '@arena/shared/terrain/FoliageGenerator';
import { generateOpenWorld, type OpenWorld } from '@arena/shared/world/WorldGenerator';

import { BarrelView } from '../entities/BarrelView.ts';
import { FoliageBuilder } from '../graphics/FoliageBuilder.ts';
import { Minimap } from '../map/Minimap.ts';
import { WorldRenderer } from '../map/WorldRenderer.ts';
import { ChunkManager } from './ChunkManager.ts';

import type { GameApp } from '../core/GameApp.ts';

/** Ab dieser Strecke zieht das Schattenfenster dem Spieler nach (Meter). */
const SHADOW_FOCUS_STEP = 40;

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
    if (!seed || seed === this.app.worldSeed) return;
    this.app.worldSeed = seed;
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
    this.app.world?.dispose();
    this.app.foliageBuilder?.dispose();
    this.app.chunks?.dispose();
    this.app.barrelsView?.dispose();

    const map: ArenaMap = world.map;
    this.app.openWorld = world;
    this.app.map = map;
    // Landschaft zuerst: Welt, Physik, Pflanzen und Bau-Vorschau brauchen
    // dieselben Hoehen (identisch zum Server, gleicher Seed).
    this.app.terrain = world.terrain;

    this.app.world = new WorldRenderer(this.app.scene, this.app.sunDirection, this.app.terrain);
    this.app.world.build(map);
    this.app.minimap.setMap(map);

    // Neue Welt, neues Schattenfenster: beim naechsten Frame einmal backen
    this.app.shadowFocus.set(Number.NaN, Number.NaN);
    this.app.shadowDirty = true;

    // Alte Collider haengen an der alten Welt - Liste leeren, nicht einzeln loeschen
    this.app.pieceBodies.clear();
    this.app.physics?.dispose();
    this.app.physics = new PhysicsWorld();
    // Landschaft kommt pro Chunk (ChunkManager), Gebaeude/Truhen global.
    buildMapPhysics(this.app.physics, map, this.app.terrain, false);
    buildMapChests(this.app.physics, map);

    // Chunks: Gelaende-Meshes, Rapier-Heightfields, Wasser und Sprungpads
    this.app.chunks = new ChunkManager(this.app.scene, map, this.app.terrain, this.app.physics, world.jumpPads);

    // Explosiv-Faesser: server-autoritativ, lokal als kinematische Zylinder
    this.app.barrelsView = new BarrelView(this.app.scene, this.app.physics);

    // Vegetation: dieselbe Liste wie der Server, inklusive Stamm-/Fels-Collidern
    this.app.foliageBuilder = new FoliageBuilder(this.app.scene);
    this.app.foliageBuilder.build(map, this.app.terrain, generateFoliage(map, this.app.terrain), this.app.physics);
    // Hohes Gras: dieselben Zonen wie auf dem Server - was man sieht, tarnt.
    this.app.foliageBuilder.buildTallGrass(world.seed, world.tallGrass.zones, this.app.terrain);

    // Bauteile setzen auf der Landschaft auf - Vorschau und echtes Teil gleich
    this.app.buildController.terrain = this.app.terrain;

    // Alles, was zur alten Karte gehoerte, verschwindet
    for (const entity of this.app.lootSync.lootEntities.values()) entity.dispose();
    this.app.lootSync.lootEntities.clear();
    for (const entity of this.app.lootSync.chestEntities.values()) entity.dispose();
    this.app.lootSync.chestEntities.clear();
    for (const entity of this.app.projectileSync.projectiles.values()) entity.dispose();
    this.app.projectileSync.projectiles.clear();
    for (const ribbon of this.app.projectileSync.ribbons) ribbon.dispose();
    this.app.projectileSync.ribbons.clear();

    const me = this.app.network?.state?.players.get(this.app.network.sessionId);
    const start = me ?? map.spawnPoints[0] ?? { x: 0, z: 0 };
    // Plateau-Startpunkte tragen ihre Deckhoehe bereits im Punkt.
    const groundY = start.y ?? this.app.terrain.getHeightAt(start.x, start.z);

    this.app.character = this.app.physics.createCharacter({
      x: start.x,
      z: start.z,
      feetY: groundY + 0.05,
      ownerId: this.app.network?.sessionId ?? 'local',
    });

    this.app.position.set(start.x, groundY, start.z);
    this.app.velocityY = 0;
    this.app.grounded = true;
    this.app.swimming = false;
    this.app.launchTime = 0;
    this.app.launchX = 0;
    this.app.launchZ = 0;
    this.app.knockTime = 0;
    this.app.knockX = 0;
    this.app.knockZ = 0;
    this.app.gliding = false;
    this.app.glideRearmAt = 0;
    this.app.padFlightUntil = 0;
    this.app.airbornePeakY = groundY;

    // Erste Chunks sofort laden, damit der Start nicht in der Luft haengt
    this.app.chunks.update(this.app.position, 0);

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
    const world = this.app.world;
    if (!world) return;

    const dx = this.app.position.x - this.app.shadowFocus.x;
    const dz = this.app.position.z - this.app.shadowFocus.y;
    if (!Number.isFinite(dx) || dx * dx + dz * dz > SHADOW_FOCUS_STEP * SHADOW_FOCUS_STEP) {
      world.setShadowFocus(this.app.position.x, this.app.position.z);
      this.app.shadowFocus.set(this.app.position.x, this.app.position.z);
      this.app.shadowDirty = true;
    }

    if (this.app.shadowDirty) {
      this.app.graphics.refreshShadows();
      this.app.shadowDirty = false;
    }
  }
}
