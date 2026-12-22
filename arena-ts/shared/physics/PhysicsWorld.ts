/**
 * PhysicsWorld - kapselt eine Rapier-3D-Welt.
 *
 * Wird von Server UND Client benutzt: der Server ist fuer Bots und Projektile
 * autoritativ, der Client rechnet seine eigene Figur voraus (Client-Side-Prediction).
 * Beide bauen dieselben statischen Hindernisse ein, deshalb kommt dieselbe Bewegung
 * heraus.
 *
 * Vor dem ersten Zugriff muss `await PhysicsWorld.initialize()` laufen - Rapier ist
 * WASM und muss erst geladen werden.
 */

import RAPIER from '@dimforge/rapier3d-compat';

import { ARENA, PLAYER, type CrateDefinition } from '../config/GameConfig';
import { FLOOR_THICKNESS, GRID_SIZE, RAMP_PLATE_THICKNESS, RAMP_SURFACE_OFFSET, getPieceConfig, gridBase, gridCenter, normalizeRotation, type BuildPieceType } from '../building/BuildingConfig';
import { piecePlacementOffset } from '../building/BuildingMath';
import type { TerrainGenerator } from '../terrain/TerrainGenerator';
import { explosionImpulseAt } from './ExplosionImpulse';

export type PhysicsBodyKind = 'arena' | 'crate' | 'piece' | 'player' | 'barrel';

export interface BoxOptions {
  /** Mittelpunkt der Box */
  x: number;
  y: number;
  z: number;
  halfX: number;
  halfY: number;
  halfZ: number;
  /** Drehung um Y in Grad */
  rotationYDeg?: number;
  /** Drehung um X in Grad (fuer Rampen) */
  rotationXDeg?: number;
  kind: PhysicsBodyKind;
  ownerId?: string;
}

export interface CylinderOptions {
  /** Mittelpunkt des Zylinders */
  x: number;
  y: number;
  z: number;
  radius: number;
  /** halbe Hoehe */
  halfHeight: number;
  kind: PhysicsBodyKind;
  ownerId?: string;
}

export interface CharacterHandle {
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  /** Kapselmasse, damit der Aufrufer Fuesse/Hoehe umrechnen kann */
  halfHeight: number;
  radius: number;
}

export interface CharacterMoveResult {
  x: number;
  y: number;
  z: number;
  grounded: boolean;
  /** Wie viel der gewuenschten Bewegung tatsaechlich stattfand (0..1) */
  horizontalRatio: number;
}

/** Ein dynamischer Koerper (z. B. ein Explosiv-Fass). */
export interface DynamicBodyHandle {
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
}

export interface DynamicCylinderOptions {
  x: number;
  y: number;
  z: number;
  radius: number;
  /** halbe Hoehe */
  halfHeight: number;
  kind: PhysicsBodyKind;
  ownerId?: string;
  /** Dichte in kg/m^3 (Standard: 420 - ein leichtes Blechfass) */
  density?: number;
}

export interface RaycastHit {
  kind: PhysicsBodyKind;
  ownerId: string | null;
  distance: number;
  x: number;
  y: number;
  z: number;
  /** Flaechennormale am Trefferpunkt (fuer Einschuss-Decals) */
  nx: number;
  ny: number;
  nz: number;
  colliderHandle: number;
}

interface ColliderMeta {
  kind: PhysicsBodyKind;
  ownerId: string | null;
}

const DEG = Math.PI / 180;

/** Hamilton-Produkt zweier Quaternionen (a * b). */
function multiplyQuaternions(
  a: { x: number; y: number; z: number; w: number },
  b: { x: number; y: number; z: number; w: number }
): { x: number; y: number; z: number; w: number } {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

export class PhysicsWorld {
  private static initialized = false;

  /** Muss vor dem Erzeugen einer Welt aufgerufen werden. */
  public static async initialize(): Promise<void> {
    if (PhysicsWorld.initialized) return;
    await RAPIER.init();
    PhysicsWorld.initialized = true;
  }

  public static get isInitialized(): boolean {
    return PhysicsWorld.initialized;
  }

  private readonly world: RAPIER.World;
  private readonly controller: RAPIER.KinematicCharacterController;
  private readonly meta = new Map<number, ColliderMeta>();
  /** Alle dynamischen Koerper mit ihrem primaeren Collider (Faesser usw.) */
  private readonly dynamicBodies = new Map<RAPIER.RigidBody, RAPIER.Collider>();
  /** Nach strukturellen Aenderungen muss die Abfrage-Pipeline einmal laufen */
  private queriesDirty = true;

  constructor(gravityY: number = PLAYER.gravity) {
    if (!PhysicsWorld.initialized) {
      throw new Error('PhysicsWorld.initialize() muss vor dem Erzeugen aufgerufen werden');
    }

    this.world = new RAPIER.World({ x: 0, y: gravityY, z: 0 });

    this.controller = this.world.createCharacterController(0.02);
    this.controller.setMaxSlopeClimbAngle(50 * DEG);
    this.controller.setMinSlopeSlideAngle(55 * DEG);
    this.controller.enableSnapToGround(0.5);
    this.controller.enableAutostep(0.5, 0.2, true);
  }

  // --- Statische Hindernisse ---------------------------------------------
  /**
   * Arena-Boden als dicke Platte unter y = 0.
   * `halfSize` ist die halbe Kantenlaenge - die gespielte Welt ist 60 (120 m).
   */
  public addArenaFloor(halfSize: number = ARENA.halfSize): RAPIER.Collider {
    return this.addBox({
      x: 0,
      y: -0.5,
      z: 0,
      halfX: halfSize,
      halfY: 0.5,
      halfZ: halfSize,
      kind: 'arena',
    });
  }

  /**
   * Landschaft als Rapier-Heightfield.
   *
   * Die Stuetzdaten kommen unveraendert aus `TerrainGenerator` (65 x 65), die
   * Kantenlaenge ist die volle Kartenbreite. Rapier legt den Index als
   * `i + j * samples` ab (i entlang X, j entlang Z) - genau die Reihenfolge der
   * Hoehenkarte, deshalb steht das Gelaende auf Server und Client gleich.
   */
  public addTerrain(terrain: TerrainGenerator): RAPIER.Collider {
    const divisions = terrain.samples - 1;
    const size = terrain.halfSize * 2;

    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    const collider = this.world.createCollider(
      RAPIER.ColliderDesc.heightfield(divisions, divisions, terrain.getHeightfieldSamples(), {
        x: size,
        y: 1,
        z: size,
      }),
      body
    );

    this.meta.set(collider.handle, { kind: 'arena', ownerId: null });
    this.queriesDirty = true;
    return collider;
  }

  /**
   * Heightfield fuer **einen Ausschnitt** der Landschaft (Client-Chunks).
   *
   * Der Client laedt nur die Chunks um den Spieler und baut fuer jeden ein
   * eigenes Heightfield. Die Stuetzpunkte liegen auf demselben 2-m-Raster wie
   * die globale Karte des Servers, deshalb trifft ein Raycast hier genau so
   * wie dort. `nrows` laeuft entlang Z, `ncols` entlang X - dieselbe
   * Reihenfolge, die `addTerrain` fuer die ganze Karte benutzt.
   */
  public addTerrainRegion(
    terrain: TerrainGenerator,
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number
  ): RAPIER.Collider {
    const width = Math.max(terrain.cellSize, maxX - minX);
    const depth = Math.max(terrain.cellSize, maxZ - minZ);
    const cols = Math.max(1, Math.round(width / terrain.cellSize));
    const rows = Math.max(1, Math.round(depth / terrain.cellSize));
    const stride = rows + 1;
    const samples = new Float32Array(stride * (cols + 1));

    for (let ix = 0; ix <= cols; ix += 1) {
      const x = minX + (width * ix) / cols;
      for (let iz = 0; iz <= rows; iz += 1) {
        const z = minZ + (depth * iz) / rows;
        samples[iz + ix * stride] = terrain.getHeightAt(x, z);
      }
    }

    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation((minX + maxX) / 2, 0, (minZ + maxZ) / 2)
    );
    const collider = this.world.createCollider(
      RAPIER.ColliderDesc.heightfield(rows, cols, samples, {
        x: width,
        y: 1,
        z: depth,
      }),
      body
    );

    this.meta.set(collider.handle, { kind: 'arena', ownerId: null });
    this.queriesDirty = true;
    return collider;
  }

  /** Kisten aus der Arena-Konfiguration. */
  public addCrate(crate: CrateDefinition): RAPIER.Collider {
    return this.addBox({
      x: crate.x,
      y: crate.y,
      z: crate.z,
      halfX: crate.w / 2,
      halfY: crate.h / 2,
      halfZ: crate.d / 2,
      kind: 'crate',
    });
  }

  /**
   * Bauteil als echte 3D-Box - exakt mit den Maßen und Drehungen des Modells.
   * Rampen sind eine um 45 Grad gekippte Platte.
   */
  public addBuildingPiece(
    pieceId: string,
    piece: { type: BuildPieceType; gridX: number; gridY: number; gridZ: number; rotationY: number },
    /** Standhoehe des Gelaendes unter dem Feld (0 auf flachem Grund) */
    groundY = 0
  ): RAPIER.Collider {
    const config = getPieceConfig(piece.type);
    const cx = gridCenter(piece.gridX);
    const cz = gridCenter(piece.gridZ);
    const base = gridBase(piece.gridY) + groundY;
    const rotationY = normalizeRotation(piece.rotationY);

    if (piece.type === 'ramp') {
      return this.addBox({
        x: cx,
        y: base + GRID_SIZE / 2 - RAMP_SURFACE_OFFSET,
        z: cz,
        halfX: GRID_SIZE / 2,
        halfY: RAMP_PLATE_THICKNESS / 2,
        halfZ: (GRID_SIZE * Math.SQRT2) / 2,
        rotationXDeg: 45,
        rotationYDeg: rotationY,
        kind: 'piece',
        ownerId: pieceId,
      });
    }

    const offset = piecePlacementOffset(piece.type, rotationY);
    return this.addBox({
      x: cx + offset.x, y: base + config.height / 2, z: cz + offset.z,
      // Wand: Laenge in X, Dicke in Z (die Drehung legt sie auf die Zellkante).
      halfX: config.depth / 2, halfY: config.height / 2, halfZ: config.width / 2,
      rotationYDeg: rotationY, kind: 'piece', ownerId: pieceId,
    });
  }

  public addBox(options: BoxOptions): RAPIER.Collider {    const rotation = multiplyQuaternions(
      { x: 0, y: Math.sin(((options.rotationYDeg ?? 0) * DEG) / 2), z: 0, w: Math.cos(((options.rotationYDeg ?? 0) * DEG) / 2) },
      { x: Math.sin(((options.rotationXDeg ?? 0) * DEG) / 2), y: 0, z: 0, w: Math.cos(((options.rotationXDeg ?? 0) * DEG) / 2) }
    );

    const bodyDesc = RAPIER.RigidBodyDesc.fixed()
      .setTranslation(options.x, options.y, options.z)
      .setRotation(rotation);

    const body = this.world.createRigidBody(bodyDesc);
    const collider = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(options.halfX, options.halfY, options.halfZ),
      body
    );

    this.meta.set(collider.handle, {
      kind: options.kind,
      ownerId: options.ownerId ?? null,
    });

    // Neue Collider sind fuer Raycasts erst nach einem Schritt sichtbar
    this.queriesDirty = true;

    return collider;
  }

  /** Zylinder-Collider (Baumstaemme). */
  public addCylinder(options: CylinderOptions): RAPIER.Collider {
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(options.x, options.y, options.z)
    );
    const collider = this.world.createCollider(
      RAPIER.ColliderDesc.cylinder(options.halfHeight, options.radius),
      body
    );

    this.meta.set(collider.handle, {
      kind: options.kind,
      ownerId: options.ownerId ?? null,
    });

    this.queriesDirty = true;
    return collider;
  }

  public removeCollider(collider: RAPIER.Collider): void {
    this.meta.delete(collider.handle);
    this.world.removeCollider(collider, true);
    this.queriesDirty = true;
  }

  // --- Dynamische Koerper ------------------------------------------------
  /**
   * Dynamischer Zylinder - die Basis fuer Explosiv-Faesser.
   *
   * Der Koerper ist vollwertig simuliert (Schwerkraft, Rollen, Stoss). Der
   * Server haelt ihn autoritativ, der Client spiegelt die Transform-Werte.
   */
  public addDynamicCylinder(options: DynamicCylinderOptions): DynamicBodyHandle {
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(options.x, options.y + options.halfHeight, options.z)
        .setLinearDamping(0.15)
        .setAngularDamping(0.35)
        .setCcdEnabled(true)
    );

    const collider = this.world.createCollider(
      RAPIER.ColliderDesc.cylinder(options.halfHeight, options.radius)
        .setDensity(options.density ?? 420)
        .setFriction(0.75)
        .setRestitution(0.18),
      body
    );

    this.meta.set(collider.handle, {
      kind: options.kind,
      ownerId: options.ownerId ?? null,
    });

    this.dynamicBodies.set(body, collider);
    this.queriesDirty = true;
    return { body, collider };
  }

  /** Dynamische Box (fuer spaetere Physik-Objekte, gleiche Mechanik). */
  public addDynamicBox(options: BoxOptions & { density?: number }): DynamicBodyHandle {
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(options.x, options.y, options.z)
        .setLinearDamping(0.1)
        .setAngularDamping(0.3)
        .setCcdEnabled(true)
    );

    const collider = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(options.halfX, options.halfY, options.halfZ)
        .setDensity(options.density ?? 420)
        .setFriction(0.7)
        .setRestitution(0.1),
      body
    );

    this.meta.set(collider.handle, {
      kind: options.kind,
      ownerId: options.ownerId ?? null,
    });

    this.dynamicBodies.set(body, collider);
    this.queriesDirty = true;
    return { body, collider };
  }

  /**
   * Kinematischer Zylinder fuer Client-Spiegelungen (z. B. Faesser).
   *
   * Er bewegt sich nur, wenn der Client `moveKinematicBody` aufruft, und
   * blockiert die lokale Spielfigur trotzdem wie ein echter Koerper.
   */
  public addKinematicCylinder(options: DynamicCylinderOptions): DynamicBodyHandle {
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(
        options.x,
        options.y + options.halfHeight,
        options.z
      )
    );
    const collider = this.world.createCollider(
      RAPIER.ColliderDesc.cylinder(options.halfHeight, options.radius),
      body
    );

    this.meta.set(collider.handle, {
      kind: options.kind,
      ownerId: options.ownerId ?? null,
    });

    this.queriesDirty = true;
    return { body, collider };
  }

  public moveKinematicBody(handle: DynamicBodyHandle, x: number, y: number, z: number): void {
    handle.body.setNextKinematicTranslation({ x, y, z });
  }

  public removeBody(handle: DynamicBodyHandle): void {
    this.dynamicBodies.delete(handle.body);
    this.meta.delete(handle.collider.handle);
    this.world.removeRigidBody(handle.body);
    this.queriesDirty = true;
  }

  public getBodyTransform(handle: DynamicBodyHandle): {
    x: number;
    y: number;
    z: number;
    qx: number;
    qy: number;
    qz: number;
    qw: number;
  } {
    const translation = handle.body.translation();
    const rotation = handle.body.rotation();
    return {
      x: translation.x,
      y: translation.y,
      z: translation.z,
      qx: rotation.x,
      qy: rotation.y,
      qz: rotation.z,
      qw: rotation.w,
    };
  }

  /** Impuls in Geschwindigkeitsaenderung umrechnen und anwenden. */
  public applyBodyImpulse(handle: DynamicBodyHandle, impulse: { x: number; y: number; z: number }): void {
    const mass = Math.max(0.01, handle.body.mass());
    handle.body.wakeUp();
    handle.body.applyImpulse(
      { x: impulse.x * mass, y: impulse.y * mass, z: impulse.z * mass },
      true
    );
  }

  /**
   * Druckwelle auf alle dynamischen Koerper.
   *
   * `power` ist die Geschwindigkeit im Zentrum (m/s); am Radiusrand bleibt
   * nichts uebrig. Gibt die Anzahl der bewegten Koerper zurueck.
   */
  public applyRadialImpulse(
    center: { x: number; y: number; z: number },
    radius: number,
    power: number,
    options: { upBias?: number; skip?: readonly DynamicBodyHandle[] } = {}
  ): number {
    if (this.dynamicBodies.size === 0) return 0;

    let moved = 0;
    const skip = new Set(options.skip?.map((handle) => handle.body) ?? []);

    for (const [body, collider] of this.dynamicBodies) {
      if (skip.has(body)) continue;
      const translation = body.translation();
      const impulse = explosionImpulseAt(
        center,
        { x: translation.x, y: translation.y, z: translation.z },
        radius,
        power,
        { upBias: options.upBias ?? 0.45 }
      );

      if (impulse.magnitude < 0.2) continue;
      const handle: DynamicBodyHandle = { body, collider };
      this.applyBodyImpulse(handle, impulse);
      moved += 1;
    }

    return moved;
  }

  // --- Figuren -----------------------------------------------------------
  /**
   * Kinematische Kapsel mit Character-Controller.
   * `feetY` ist die Fussohle; der Koerpermittelpunkt wird passend gesetzt.
   */
  public createCharacter(options: {
    x: number;
    z: number;
    feetY: number;
    radius?: number;
    height?: number;
    ownerId?: string;
  }): CharacterHandle {
    const radius = options.radius ?? PLAYER.radius;
    const height = options.height ?? 1.8;
    const halfHeight = Math.max(0.05, (height - radius * 2) / 2);

    const bodyDesc = RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(
      options.x,
      options.feetY + radius + halfHeight,
      options.z
    );

    const body = this.world.createRigidBody(bodyDesc);
    const collider = this.world.createCollider(
      RAPIER.ColliderDesc.capsule(halfHeight, radius),
      body
    );

    this.meta.set(collider.handle, {
      kind: 'player',
      ownerId: options.ownerId ?? null,
    });

    this.queriesDirty = true;
    return { body, collider, halfHeight, radius };
  }

  /** Figur versetzen (z. B. Respawn oder Server folgt der Clientposition). */
  public setCharacterPosition(handle: CharacterHandle, x: number, feetY: number, z: number): void {
    handle.body.setTranslation({ x, y: feetY + handle.radius + handle.halfHeight, z }, true);
  }

  /**
   * Kapselhoehe aendern und die Fuesse an derselben Stelle lassen.
   *
   * Liegen (Taste C) braucht eine flachere Kapsel: sonst waere die Figur fuer
   * Projektile weiter ein 1,8 m hohes Ziel. Die Hoehe gilt ab der Fussohle,
   * der Koerpermittelpunkt rutscht entsprechend nach.
   */
  public setCharacterHeight(handle: CharacterHandle, height: number): void {
    const feet = this.getCharacterPosition(handle);
    const nextHeight = Number.isFinite(height) ? Math.max(0.3, height) : 1.8;
    const halfHeight = Math.max(0.05, (nextHeight - handle.radius * 2) / 2);

    handle.collider.setHalfHeight(halfHeight);
    handle.halfHeight = halfHeight;
    this.setCharacterPosition(handle, feet.x, feet.feetY, feet.z);
    this.queriesDirty = true;
  }

  public getCharacterPosition(handle: CharacterHandle): { x: number; feetY: number; z: number } {
    const translation = handle.body.translation();
    return {
      x: translation.x,
      feetY: translation.y - handle.radius - handle.halfHeight,
      z: translation.z,
    };
  }

  /**
   * Bewegt die Figur mit Kollisionsauflösung (Rampen, Waende, Kanten).
   * Die gewuenschte Bewegung kommt vom Aufrufer - dort sitzen Schwerkraft und Sprung.
   */
  public moveCharacter(
    handle: CharacterHandle,
    desired: { x: number; y: number; z: number }
  ): CharacterMoveResult {
    this.controller.computeColliderMovement(handle.collider, desired);

    const corrected = this.controller.computedMovement();
    const current = handle.body.translation();
    const next = {
      x: current.x + corrected.x,
      y: current.y + corrected.y,
      z: current.z + corrected.z,
    };

    handle.body.setNextKinematicTranslation(next);

    const desiredHorizontal = Math.hypot(desired.x, desired.z);
    const actualHorizontal = Math.hypot(corrected.x, corrected.z);

    return {
      x: next.x,
      y: next.y - handle.radius - handle.halfHeight,
      z: next.z,
      grounded: this.controller.computedGrounded(),
      horizontalRatio: desiredHorizontal < 1e-6 ? 1 : actualHorizontal / desiredHorizontal,
    };
  }

  // --- Abfragen ----------------------------------------------------------
  /**
   * Strahl gegen die Welt. `ignoreOwnerId` blendet die eigene Kapsel aus
   * (der Schuetze soll sich nicht selbst treffen).
   */
  public raycast(
    origin: { x: number; y: number; z: number },
    direction: { x: number; y: number; z: number },
    maxDistance: number,
    ignoreOwnerId?: string
  ): RaycastHit | null {
    // Rapier braucht einen Simulationsschritt, bevor Abfragen neue Collider sehen
    this.ensureQueries();

    const ray = new RAPIER.Ray(origin, direction);

    const hit = this.world.castRayAndGetNormal(
      ray,
      maxDistance,
      true,
      undefined,
      undefined,
      undefined,
      undefined,
      (collider: RAPIER.Collider) => {
        if (!ignoreOwnerId) return true;
        const meta = this.meta.get(collider.handle);
        // nur die eigene Spielerkapsel ausblenden, eigene Bauteile bleiben treffbar
        return !(meta && meta.kind === 'player' && meta.ownerId === ignoreOwnerId);
      }
    );

    if (!hit) return null;

    const meta = this.meta.get(hit.collider.handle) ?? { kind: 'arena' as PhysicsBodyKind, ownerId: null };

    return {
      kind: meta.kind,
      ownerId: meta.ownerId,
      distance: hit.timeOfImpact,
      x: origin.x + direction.x * hit.timeOfImpact,
      y: origin.y + direction.y * hit.timeOfImpact,
      z: origin.z + direction.z * hit.timeOfImpact,
      nx: hit.normal.x,
      ny: hit.normal.y,
      nz: hit.normal.z,
      colliderHandle: hit.collider.handle,
    };
  }

  /** Ein Simulationsschritt. */
  public step(deltaSeconds: number): void {
    this.world.timestep = Math.min(0.05, Math.max(0.001, deltaSeconds));
    this.world.step();
    this.queriesDirty = false;
  }

  /** Abfrage-Pipeline nach strukturellen Aenderungen einmal aktualisieren. */
  private ensureQueries(): void {
    if (!this.queriesDirty) return;
    this.world.step();
    this.queriesDirty = false;
  }

  public get colliderCount(): number {
    return this.world.colliders.len();
  }

  public dispose(): void {
    this.world.free();
    this.meta.clear();
  }
}

/** Bodenstärke wird hier nur fuer die Doku referenziert. */
export const PHYSICS_FLOOR_THICKNESS = FLOOR_THICKNESS;
