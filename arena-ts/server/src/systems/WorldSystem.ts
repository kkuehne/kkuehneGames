import type {
  Client,
} from '@colyseus/core';
import {
  buildMapChests,
  buildMapPhysics,
} from '@arena/shared/map/MapGenerator';
import {
  generateOpenWorld,
} from '@arena/shared/world/WorldGenerator';
import {
  addFoliageColliders,
  generateFoliage,
} from '@arena/shared/terrain/FoliageGenerator';
import {
  NavGrid,
} from '../ai/NavGrid.ts';
import {
  PhysicsWorld,
} from '@arena/shared/physics/PhysicsWorld';
import {
  addTreehouseStructurePhysics,
} from '@arena/shared/world/TreehousePhysics';
import {
  BridgePlankSystem,
} from '../building/BridgePlankSystem.ts';
import {
  BarrelSystem,
  type BarrelExplosion,
} from '../world/BarrelSystem.ts';
import { RoomSystem } from './RoomSystem.ts';
import type { GameRoom } from '../rooms/GameRoom.ts';

/**
 * WorldSystem - aus GameRoom ausgelagert (reines Refactoring, gleiche Logik).
 */
export class WorldSystem extends RoomSystem {
  /**
   * Zerschiessbare Planken der Baumhaus-Bruecken.
   *
   * Gehoert zur Welt, nicht zum Bau-System: die Planken stehen im Seed, nicht
   * im Schema, und werden mit jeder Runde neu aufgebaut.
   */
  public readonly planks = new BridgePlankSystem();

  constructor(room: GameRoom) {
    super(room);
    // Eine zerstoerte Planke muessen alle Clients sehen (Luecke in der Bruecke).
    this.planks.onDestroyed = (id, byId) =>
      this.broadcast('bridge-plank-destroyed', { id, byId });
  }

  /**
   * Baut Karte, Physik und NavGrid fuer einen Seed neu auf.
   *
   * Alte Collider und Figurenkapseln haengen an der alten Rapier-Welt und
   * werden verworfen - die Aufrufer erzeugen die Kapseln danach neu.
   */
  public rebuildWorld(seed: number): void {
    // Eine Funktion fuer Server und Client: dieselbe Welt, dieselben Hoehen,
    // dieselben Festungen. `generateOpenWorld` liefert Karte **und** Landschaft,
    // weil die Plateaus aus der Hoehenkarte kommen muessen.
    this.openWorld = generateOpenWorld(seed);
    this.map = this.openWorld.map;
    this.state.worldSeed = this.map.seed;
    // Altname fuer aeltere Clients: derselbe Wert.
    this.state.mapSeed = this.map.seed;

    this.terrain = this.openWorld.terrain;
    this.foliage = generateFoliage(this.map, this.terrain);
    this.building.setTerrain(this.terrain);

    // Sensoren der Bots zeigen auf die alte Welt
    this.bots.resetWorld();

    this.characterHandles.clear();
    this.pieceColliders.clear();
    this.physics?.dispose();

    const physics = new PhysicsWorld();
    buildMapPhysics(physics, this.map, this.terrain);
    buildMapChests(physics, this.map);
    addFoliageColliders(physics, this.foliage);
    // Stamm, Veranda, Kabine und Dach des Baumhaus-Dorfs - dieselbe Funktion
    // baut der Client, damit die Kapsel auf denselben Brettern steht.
    addTreehouseStructurePhysics(physics, this.openWorld.treehouses);
    this.physics = physics;

    // Dynamische Explosiv-Faesser: an dieselbe Physikwelt haengen. Alte
    // Koerper sind mit der alten Welt verschwunden, `reset` raeumt das Schema.
    this.barrels = new BarrelSystem(this.state, physics);
    this.barrels.onExplode = (blast: BarrelExplosion) => this.room.destruction.applyBarrelExplosion(blast);
    this.barrels.reset(this.openWorld.barrels);

    // Navigationsraster: 2-m-Zellen ueber die ganze 480-m-Welt, steile
    // Gelaendekanten und Baumstaemme als Sperren.
    //
    // Als Nav-Ebenen kommen nur die **Plateau-Terrassen** der Arena hinein
    // (`nav`-Flag aus `buildTropicalPlateau`). Die Decks der vier Festungen
    // bleiben bewusst draussen: 4 Bauwerke mit eigenen Plateaus ergaeben ueber
    // 20 Ebenen mit fast gleichen Hoehen, und `layerForY` wuerde Bots auf die
    // falsche Festung setzen.
    // Rampenkoerper sind am Boden kein Standplatz. Ohne diesen Eintrag schickt
    // A* Bots mitten durch die Schraege, wo die Physik sie festhaelt.
    // Nur Rampen ohne eigene Nav-Ebene brauchen die grobe Sperrflaeche am
    // Boden (Festungen). Die Plateau-Rampen verbindet `applyRamp()` selbst -
    // sonst wuerde eine Bruecke auf 6 m den Boden darunter sperren.
    const rampBlockers = this.map.ramps
      .filter((ramp) => !ramp.nav)
      .map((ramp) => ({
        minX: Math.min(ramp.low.x, ramp.high.x) - ramp.width / 2,
        maxX: Math.max(ramp.low.x, ramp.high.x) + ramp.width / 2,
        minZ: Math.min(ramp.low.z, ramp.high.z) - ramp.width / 2,
        maxZ: Math.max(ramp.low.z, ramp.high.z) + ramp.width / 2,
      }));

    this.nav.rebuild(this.map.crates, [...this.map.blockers, ...rampBlockers], {
      decks: this.map.decks.filter((deck) => deck.nav),
      ramps: this.map.ramps.filter((ramp) => ramp.nav),
      terrain: this.terrain,
      foliage: this.foliage,
      lanes: [],
    });

    // Nach dem Raster: Planken-Collider, begehbare Zellen und Ebenenkanten.
    this.planks.reset(this.openWorld.treehouses, physics, this.nav);

    this.awakeBots.clear();
  }
}
