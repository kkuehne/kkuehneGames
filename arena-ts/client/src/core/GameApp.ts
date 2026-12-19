import * as THREE from 'three';

import { CAMERA, CRATES, NETWORK, PLAYER, PROJECTILE } from '@arena/shared/config/GameConfig';
import {
  BUILD_ORDER,
  getPieceConfig,
  isBuildPieceType,
  type BuildPieceType,
} from '@arena/shared/building/BuildingConfig';
import { PhysicsWorld, type CharacterHandle } from '@arena/shared/physics/PhysicsWorld';
import type { Player } from '@arena/shared/schema/GameState';
import type { GameState } from '@arena/shared/schema/GameState';
import {
  clampToArena,
  groundHeightAt,
  resolveCrateCollisions,
} from '@arena/shared/utils/ArenaMath';
import {
  DEFAULT_WEAPON_ID,
  getWeaponStats,
  isWeaponId,
  isProjectileKind,
  nextWeaponId,
  WEAPON_ORDER,
  type WeaponId,
  type WeaponStats,
} from '@arena/shared/weapons/WeaponTypes';
import {
  DEFAULT_DIFFICULTY,
  getBotDifficulty,
  isBotDifficultyId,
  nextDifficultyId,
  type BotDifficultyId,
} from '@arena/shared/ai/BotDifficulty';

import { PlayerEntity } from '../entities/PlayerEntity.ts';
import { ProjectileEntity } from '../entities/ProjectileEntity.ts';
import { TrailSystem } from '../entities/TrailSystem.ts';
import { WeaponAudio } from '../audio/WeaponAudio.ts';
import { Hud, type ActionHint } from '../ui/Hud.ts';
import { JoinOverlay } from '../ui/JoinOverlay.ts';
import { ArenaBuilder } from '../world/ArenaBuilder.ts';
import { BuildController } from '../building/BuildController.ts';
import { BuildPreview } from '../building/BuildPreview.ts';
import { BuildingView } from '../building/BuildingView.ts';
import { WeaponAttachment } from '../weapons/WeaponAttachment.ts';
import { WeaponFeel } from '../weapons/WeaponFeel.ts';
import { InputController } from './InputController.ts';
import { NetworkManager } from './NetworkManager.ts';

interface Impact {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
}

interface Spark {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  life: number;
  maxLife: number;
}

/**
 * GameApp - Orchestrierung.
 *
 * Besitzt Szene, Kamera, Renderer, Entities und den Netzwerkmanager. Rechnet die
 * eigene Bewegung voraus (damit sich nichts schwammig anfuehlt) und uebernimmt
 * Lebenspunkte, Tod und Respawn ausschliesslich aus dem Serverzustand.
 */
export class GameApp {
  private static readonly IMPACT_LIFETIME = 0.42;

  private readonly hud = new Hud();
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly arena: ArenaBuilder;
  private readonly clock = new THREE.Clock();
  /** Waffe in der Egoperspektive (haengt an der Kamera) */
  private readonly viewWeapon: WeaponAttachment;
  private firstPerson = true;

  private readonly buildingView: BuildingView;
  private readonly buildPreview: BuildPreview;
  private readonly buildController = new BuildController();
  /** Rechtsklick gehalten: Vorschau laeuft, Loslassen baut */
  private quickPreview = false;
  /** Rechtsklick waermt das Laufbuendel vor (Minigun) */
  private spinHeld = false;

  private network: NetworkManager | null = null;
  private input: InputController | null = null;

  private readonly entities = new Map<string, PlayerEntity>();
  private readonly projectiles = new Map<string, ProjectileEntity>();
  private readonly impacts: Impact[] = [];
  private readonly sparks: Spark[] = [];
  /** Leuchtspuren und Kondensstreifen (bleiben nach dem Projektil stehen) */
  private readonly trails = new TrailSystem(this.scene);
  /** Rueckstoss, Wackeln, Zoom */
  private readonly feel = new WeaponFeel();
  /** Drehwinkel und -tempo des Minigun-Laufbuendels */
  private spinAngle = 0;
  private spinSpeed = 0;
  private scoped = false;
  private readonly audio = new WeaponAudio();
  private wasOverheated = false;

  private localEntity: PlayerEntity | null = null;
  private readonly position = new THREE.Vector3();

  private physics: PhysicsWorld | null = null;
  private character: CharacterHandle | null = null;
  private readonly pieceBodies = new Map<string, ReturnType<PhysicsWorld['addBuildingPiece']>>();

  private velocityY = 0;
  private grounded = true;
  private lastShotAt = 0;
  private lastMuzzleFlashAt = 0;
  private sendAccumulator = 0;
  private wasLocked = false;

  constructor() {
    this.scene.background = new THREE.Color(0x070d18);
    this.scene.fog = new THREE.Fog(0x070d18, 52, 105);

    this.camera = new THREE.PerspectiveCamera(
      CAMERA.fov,
      window.innerWidth / window.innerHeight,
      0.1,
      400
    );
    this.camera.position.set(0, 5, 8);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    document.body.appendChild(this.renderer.domElement);

    window.addEventListener('resize', this.handleResize);

    this.arena = new ArenaBuilder(this.scene);

    // Kamera in die Szene, damit die View-Waffe als Kind mitgerendert wird
    this.camera.fov = CAMERA.firstPerson.fov;
    this.camera.updateProjectionMatrix();
    this.scene.add(this.camera);

    this.viewWeapon = new WeaponAttachment();
    this.viewWeapon.group.position.set(0.3, -0.28, -0.7);
    this.viewWeapon.group.rotation.set(0.02, 0.06, 0);
    this.viewWeapon.group.scale.setScalar(0.85);
    this.camera.add(this.viewWeapon.group);

    this.buildingView = new BuildingView(this.scene);
    this.buildPreview = new BuildPreview(this.scene);

    // Nur-Lese-Haken fuer automatisierte Pruefungen im Browser
    (window as unknown as Record<string, unknown>).__arena = {
      snapshot: () => {
        const physicsPosition = this.physics && this.character
          ? this.physics.getCharacterPosition(this.character)
          : null;

        return {
          x: this.position.x,
          y: this.position.y,
          z: this.position.z,
          grounded: this.grounded,
          buildMode: this.buildController.active,
          firstPerson: this.firstPerson,
          hasCharacter: this.character !== null,
          hasPhysics: this.physics !== null,
          physicsY: physicsPosition?.feetY ?? null,
          colliders: this.physics?.colliderCount ?? 0,
          velocityY: this.velocityY,
        };
      },
    };
  }

  public async start(): Promise<void> {
    this.arena.build();

    // Rapier ist WASM - erst laden, dann Welt bauen
    await PhysicsWorld.initialize();
    this.physics = new PhysicsWorld();
    this.physics.addArenaFloor();
    for (const crate of CRATES) this.physics.addCrate(crate);

    this.input = new InputController(this.renderer.domElement, {
      onPrimaryAction: this.primaryAction,
      onSecondaryAction: this.secondaryAction,
      onSlot: this.selectSlot,
      onCycle: this.cycleSelection,
      onBuildPiece: this.selectBuildPiece,
      onToggleBuild: this.toggleBuildMode,
      onCycleDifficulty: this.cycleDifficulty,
      onQuickBuildStart: this.quickBuildStart,
      onQuickBuildEnd: this.quickBuildEnd,
      onQuickBuildCancel: this.quickBuildCancel,
      onQuickBuildRotate: this.quickBuildRotate,
      onQuickBuildCycle: this.quickBuildCycle,
      onToggleView: this.toggleView,
    });
    this.input.setPitchLimits(CAMERA.firstPerson.pitchMin, CAMERA.firstPerson.pitchMax);
    this.hud.onOverlayClick(() => this.input?.requestLock());
    this.hud.setHealth(PLAYER.maxHp);

    this.animate();

    this.network = new NetworkManager(GameApp.resolveServerUrl());

    // Erst den Namen abfragen, dann verbinden (?name=... ueberspringt das Overlay)
    const joinOverlay = new JoinOverlay();
    const urlName = new URLSearchParams(window.location.search).get('name');
    const playerName =
      urlName && urlName.trim().length > 0
        ? urlName.trim().slice(0, 16)
        : await joinOverlay.waitForName();

    joinOverlay.hide();

    try {
      await this.network.connect(playerName, GameApp.resolveDifficulty(), GameApp.resolveBotCount());
    } catch (error) {
      console.error('Verbindung fehlgeschlagen:', error);
      this.hud.setConnected(false);
      this.hud.setStatus('Server nicht erreichbar');
      this.hud.showOverlay(
        'Server nicht erreichbar',
        `LÃ¤uft der Colyseus-Server auf Port ${NETWORK.port}?`
      );
      return;
    }

    this.hud.setConnected(true);
    this.hud.setStatus('bereit - First Person (V wechselt)');

    this.network.onHit((message) => {
      if (message.id !== this.network?.sessionId) return;
      this.hud.setHealth(message.hp);
      this.hud.flashDamage();
      this.hud.setStatus(`getroffen von ${message.byName}`);
    });

    this.network.onEliminated((message) => {
      const byBot = message.byName.startsWith('[BOT]');
      this.hud.pushKill(message.byName, message.name, byBot || message.name.startsWith('[BOT]'));

      if (message.id === this.network?.sessionId) {
        this.hud.setStatus(`eliminiert von ${message.byName}`);
        this.hud.showDeath(message.respawnIn);
      } else {
        this.hud.setStatus(`${message.name} wurde von ${message.byName} eliminiert`);
      }
    });

    this.network.onRespawned((message) => {
      if (message.id !== this.network?.sessionId) return;
      this.applyRespawn(message.x, message.z);
      this.hud.setStatus('wieder im Spiel');
    });

    this.network.onLeave(() => {
      this.hud.setConnected(false);
      this.hud.setStatus('Verbindung getrennt');
      this.hud.showOverlay('Verbindung getrennt', 'Seite neu laden zum Weiterspielen');
    });

    this.network.onBuildRejected((message) => {
      this.hud.setStatus(`Bauen abgelehnt: ${message.reason}`);
    });

    this.network.onExplosion((message) => {
      const distance = Math.hypot(
        message.x - this.position.x,
        message.y - (this.position.y + PLAYER.eyeHeight),
        message.z - this.position.z
      );

      this.feel.onExplosion(distance);
      this.spawnImpact(new THREE.Vector3(message.x, message.y, message.z), 0xffa94d, 1.5, 0.6);
      this.spawnImpact(
        new THREE.Vector3(message.x, message.y + 0.4, message.z),
        0xfbbf24,
        0.9,
        0.8
      );
    });

    this.network.onProjectileImpact((message) => {
      // Funken nur an Bauteilen, Kisten und Boden - nicht auf Spielern
      if (message.kind === 'player') return;
      this.spawnSparks(new THREE.Vector3(message.x, message.y, message.z), message.weaponId);
    });

    this.network.onDifficultyChanged((message) => {
      this.hud.setDifficulty(message.name);
      this.hud.setStatus(`KI-Schwierigkeit: ${message.name}`);
    });
  }

  // --- Hauptschleife ------------------------------------------------------
  private animate = (): void => {
    requestAnimationFrame(this.animate);

    const delta = Math.min(this.clock.getDelta(), 0.05);
    this.update(delta);
    this.renderer.render(this.scene, this.camera);
  };

  private update(delta: number): void {
    const state = this.network?.state;
    if (!state || !this.network) return;

    // Der Zustand kann in den ersten Frames noch unvollstaendig sein.
    if (!state.players || !state.projectiles) return;

    const ownId = this.network.sessionId;
    const players: Player[] = [];

    state.players.forEach((player, key) => {
      players.push(player);

      let entity = this.entities.get(key);
      if (!entity) {
        entity = new PlayerEntity(player, key === ownId);
        this.scene.add(entity.group);
        this.entities.set(key, entity);

        if (entity.isLocal) {
          this.localEntity = entity;
          this.position.set(player.x, player.y, player.z);
          entity.setLocalTransform(player.x, player.y, player.z, player.ry);

          if (!this.character && this.physics) {
            this.character = this.physics.createCharacter({
              x: player.x,
              z: player.z,
              // leicht ueber dem Boden starten, damit die Kapsel nicht steckt
              feetY: player.y + 0.05,
              ownerId: this.network?.sessionId ?? 'local',
            });
          }
        }
      }

      if (entity.isLocal) {
        this.syncLocalPlayer(entity, player);
        // eigenes Namensschild in der Egoansicht ausblenden
        entity.setNameplateVisible(!this.firstPerson);
      } else {
        entity.syncFromState(player);
        entity.interpolate(delta);
      }
    });

    for (const [key, entity] of this.entities) {
      if (players.some((player) => player.id === key)) continue;
      entity.dispose();
      this.entities.delete(key);
      if (entity === this.localEntity) this.localEntity = null;
    }

    this.hud.setScoreboard(players, ownId);
    this.hud.setDifficulty(getBotDifficulty(this.currentDifficulty()).name);
    this.updateWeaponHud();
    this.updateScope();
    this.updateActionBar();
    this.updateTrigger(delta);
    this.feel.update(delta);
    this.updateBuilding(state);
    this.updateLocalMovement(delta);
    this.updateProjectiles(delta);
    this.trails.update(delta);
    this.updateSparks(delta);
    this.updateCamera(delta);
    this.updateImpacts(delta);
    this.arena.update(performance.now() / 1000);
    this.updateOverlayState();
    this.sendState(delta);
  }

  private syncLocalPlayer(entity: PlayerEntity, player: Player): void {
    const wasAlive = entity.alive;

    entity.setHealth(player.hp);
    entity.setAlive(player.alive);
    this.hud.setHealth(player.hp);

    // In der Egoperspektive sieht man den eigenen Koerper nicht
    entity.group.visible = player.alive && !this.firstPerson;

    if (!wasAlive && player.alive) {
      this.applyRespawn(player.x, player.z);
    }

    if (player.alive) {
      this.hud.hideDeath();
    } else {
      const secondsLeft = Math.max(0, (player.respawnAt - Date.now()) / 1000);
      this.hud.showDeath(secondsLeft);
    }
  }

  private updateLocalMovement(delta: number): void {
    const entity = this.localEntity;
    const input = this.input;
    const state = this.network?.state;
    const physics = this.physics;
    const character = this.character;
    if (!entity || !input || !state) return;

    const me = state.players.get(this.network?.sessionId ?? '');
    const canMove = Boolean(me?.alive);

    if (canMove && physics && character) {
      const movement = input.movement;
      const length = Math.hypot(movement.x, movement.z);

      let desiredX = 0;
      let desiredZ = 0;

      if (length > 0) {
        const dirX = movement.x / length;
        const dirZ = movement.z / length;
        const cos = Math.cos(input.yaw);
        const sin = Math.sin(input.yaw);
        // Schwere Waffen bremsen beim Laufen (Sniper 0.8x, Minigun 0.68x)
        const step = PLAYER.moveSpeed * this.currentWeaponStats().moveSpeedMultiplier * delta;

        desiredX = (dirX * cos + dirZ * sin) * step;
        desiredZ = (-dirX * sin + dirZ * cos) * step;
      }

      if (input.jumpRequested && this.grounded) {
        this.velocityY = PLAYER.jumpSpeed;
        this.grounded = false;
      }

      // Nur in der Luft wirkt Schwerkraft - sonst wuerde die Figur bei
      // Bodenkontakt langsam in den Boden sinken.
      if (this.grounded) {
        this.velocityY = 0;
      } else {
        this.velocityY += PLAYER.gravity * delta;
      }

      // Die Physik entscheidet ueber Rampen, Waende, Kanten und Bodenkontakt
      const result = physics.moveCharacter(character, {
        x: desiredX,
        y: this.velocityY * delta,
        z: desiredZ,
      });

      this.grounded = result.grounded;
      if (result.grounded && this.velocityY <= 0) this.velocityY = 0;
      this.position.set(result.x, result.y, result.z);

      const beforeX = this.position.x;
      const beforeZ = this.position.z;
      clampToArena(this.position, PLAYER.radius);

      if (beforeX !== this.position.x || beforeZ !== this.position.z) {
        physics.setCharacterPosition(character, this.position.x, this.position.y, this.position.z);
      }
    }

    entity.setLocalTransform(this.position.x, this.position.y, this.position.z, input.yaw);

    physics?.step(delta);
  }
  private updateCamera(delta: number): void {
    const input = this.input;
    if (!input) return;

    // Zielfernrohr zieht das Blickfeld weich zusammen
    const baseFov = this.firstPerson ? CAMERA.firstPerson.fov : CAMERA.fov;
    const targetFov = this.scoped
      ? Math.max(12, this.currentWeaponStats().zoomFov)
      : baseFov;

    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, delta * 14);
      this.camera.updateProjectionMatrix();
    }

    if (this.firstPerson) {
      // Auge des Spielers, Blick direkt ueber yaw/pitch
      this.camera.position.set(
        this.position.x,
        this.position.y + CAMERA.firstPerson.eyeHeight,
        this.position.z
      );
      this.camera.rotation.order = 'YXZ';
      this.camera.rotation.y = input.yaw + this.feel.yawKick;
      this.camera.rotation.x = -(input.pitch + this.feel.pitchKick);
      this.camera.rotation.z = 0;
      this.feel.shakeOffset(this.camera.position);
      return;
    }

    const target = new THREE.Vector3(
      this.position.x,
      this.position.y + CAMERA.targetHeight,
      this.position.z
    );

    const horizontal = CAMERA.distance * Math.cos(input.pitch);
    const desired = new THREE.Vector3(
      target.x + Math.sin(input.yaw) * horizontal,
      Math.max(0.6, target.y + 1.1 + CAMERA.distance * Math.sin(input.pitch)),
      target.z + Math.cos(input.yaw) * horizontal
    );

    this.camera.position.lerp(desired, 1 - Math.exp(-CAMERA.smoothing * delta));
    this.camera.lookAt(target);
    this.feel.shakeOffset(this.camera.position);
  }

  private updateProjectiles(delta: number): void {
    const state = this.network?.state;
    if (!state || !state.projectiles) return;

    const seen = new Set<string>();

    state.projectiles.forEach((projectile, key) => {
      seen.add(key);

      let entity = this.projectiles.get(key);
      if (!entity) {
        const kind = isProjectileKind(projectile.kind) ? projectile.kind : 'bullet';
        entity = new ProjectileEntity(this.scene, kind, projectile.color, this.trails);
        this.projectiles.set(key, entity);
      }

      entity.update(
        delta,
        projectile.x,
        projectile.y,
        projectile.z,
        projectile.vx,
        projectile.vy,
        projectile.vz
      );
    });

    for (const [key, entity] of this.projectiles) {
      if (seen.has(key)) continue;
      entity.dispose();
      this.projectiles.delete(key);
    }
  }

  private updateImpacts(delta: number): void {
    for (let index = this.impacts.length - 1; index >= 0; index -= 1) {
      const impact = this.impacts[index]!;
      impact.life += delta;

      const progress = impact.life / impact.maxLife;
      if (progress >= 1) {
        this.scene.remove(impact.mesh);
        (impact.mesh.material as THREE.Material).dispose();
        impact.mesh.geometry.dispose();
        this.impacts.splice(index, 1);
        continue;
      }

      impact.mesh.scale.setScalar(1 + progress * 3.2);
      const material = impact.mesh.material as THREE.MeshBasicMaterial;
      material.opacity = 0.95 * (1 - progress);
    }
  }

  private updateOverlayState(): void {
    const input = this.input;
    if (!input) return;

    const locked = input.pointerLocked;
    if (locked === this.wasLocked) return;
    this.wasLocked = locked;

    if (locked) {
      this.hud.hideOverlay();
      return;
    }

    const me = this.network?.state?.players.get(this.network.sessionId);
    if (me && !me.alive) return; // Todesanzeige hat Vorrang

    this.hud.showOverlay('Weiterklicken zum Spielen', 'Maus wird gefangen Â· ESC gibt sie wieder frei');
  }

  private sendState(delta: number): void {
    const network = this.network;
    const input = this.input;
    if (!network || !input) return;

    this.sendAccumulator += delta;
    const interval = 1 / NETWORK.clientStateHz;
    if (this.sendAccumulator < interval) return;
    this.sendAccumulator = 0;

    network.sendState(this.position.x, this.position.y, this.position.z, input.yaw);
  }

  // --- Aktionen -----------------------------------------------------------
  private shoot = (): void => {
    const network = this.network;
    if (!network) return;

    const me = network.state?.players.get(network.sessionId);
    if (!me || !me.alive) return;

    // Feuerrate kommt aus der Waffenkonfiguration (der Server prueft zusaetzlich)
    const weaponId: WeaponId = isWeaponId(me.currentWeaponId) ? me.currentWeaponId : DEFAULT_WEAPON_ID;
    const stats = getWeaponStats(weaponId);

    const now = performance.now();
    if (now - this.lastShotAt < stats.fireRateMs) return;
    this.lastShotAt = now;

    const cameraDirection = new THREE.Vector3();
    this.camera.getWorldDirection(cameraDirection);

    const origin = new THREE.Vector3(
      this.position.x,
      this.position.y + (this.firstPerson ? CAMERA.firstPerson.eyeHeight : PLAYER.eyeHeight),
      this.position.z
    );
    const aimPoint = this.camera.position.clone().add(cameraDirection.multiplyScalar(70));
    const direction = aimPoint.sub(origin).normalize();

    // Der Server entscheidet, ob die Sniper mit Hüftschuss-Streuung fliegt
    network.sendShoot(origin, direction, this.scoped);
    this.feel.onShot(stats.recoilKick);

    // Mündungsfeuer: klein, weit vorn und gedrosselt - sonst legt sich bei
    // Dauerfeuer eine leuchtende Kugel vor die Kamera.
    const nowMs = performance.now();
    if (nowMs - this.lastMuzzleFlashAt > 90) {
      this.lastMuzzleFlashAt = nowMs;

      // Leicht nach rechts unten versetzen, damit der Blitz am Lauf sitzt
      const flashPosition = origin.clone().add(direction.clone().multiplyScalar(1.1));
      flashPosition.add(
        new THREE.Vector3(0.22, -0.14, 0).applyQuaternion(this.camera.quaternion)
      );

      this.spawnImpact(flashPosition, me.color, 0.06, 0.07);
    }
  };

  private reload = (): void => {
    this.network?.sendReload();
  };

  private switchWeapon = (weaponId: WeaponId): void => {
    this.network?.sendSwitchWeapon(weaponId);
  };

  // --- Bau-System ---------------------------------------------------------
  private updateBuilding(state: GameState): void {
    this.buildingView.sync(state.buildings);
    this.buildingView.refreshCollisionCache(state.buildings);
    this.syncPieceColliders(state);

    // Vorschau auch beim gehaltenen Rechtsklick (Schnellbau ohne Baumodus)
    const previewing = this.buildController.active || this.quickPreview;

    if (!previewing) {
      this.buildPreview.setVisible(false);
      this.hud.setBuildMode(false, this.buildController.pieceName, this.buildController.rotationY);
      return;
    }

    const target = this.buildController.computeTarget(this.position, this.input?.yaw ?? 0);
    const occupied = this.buildingView.isCellOccupied(target.gridX, target.gridY, target.gridZ);
    const valid = target.insideArena && !occupied;

    this.buildPreview.update(this.buildController.pieceType, target, valid);
    this.hud.setBuildMode(
      this.buildController.active,
      this.buildController.pieceName,
      this.buildController.rotationY
    );
  }

  /** Bauteile als echte Collider in die lokale Physik uebernehmen. */
  private syncPieceColliders(state: GameState): void {
    const physics = this.physics;
    if (!physics) return;

    const seen = new Set<string>();

    state.buildings.forEach((piece, id) => {
      seen.add(id);
      if (this.pieceBodies.has(id)) return;
      if (!isBuildPieceType(piece.type)) return;

      this.pieceBodies.set(
        id,
        physics.addBuildingPiece(id, {
          type: piece.type,
          gridX: piece.gridX,
          gridY: piece.gridY,
          gridZ: piece.gridZ,
          rotationY: piece.rotationY,
        })
      );
    });

    for (const [id, collider] of [...this.pieceBodies]) {
      if (seen.has(id)) continue;
      physics.removeCollider(collider);
      this.pieceBodies.delete(id);
    }
  }

  /** Baut das gewaehlte Teil vor der Figur. true = Auftrag ging an den Server. */
  private placeBuild = (): boolean => {
    const network = this.network;
    const me = network?.state?.players.get(network.sessionId ?? '');
    if (!network || !me || !me.alive) return false;

    const target = this.buildController.computeTarget(this.position, this.input?.yaw ?? 0);
    if (!target.insideArena) {
      this.hud.setStatus('Bauen nicht moeglich: ausserhalb der Arena');
      return false;
    }

    network.sendBuild({
      type: this.buildController.pieceType,
      gridX: target.gridX,
      gridY: target.gridY,
      gridZ: target.gridZ,
      rotationY: this.buildController.rotationY,
    });

    return true;
  };

  /**
   * Rechtsklick gedrueckt: Vorschau aufziehen, ohne den Baumodus zu wechseln.
   * Im Baumodus dreht Rechtsklick das Bauteil - gebaut wird dort mit Linksklick.
   */
  private quickBuildStart = (): void => {
    if (this.buildController.active) {
      this.buildController.rotate();
      this.hud.setBuildMode(true, this.buildController.pieceName, this.buildController.rotationY);
      this.hud.setStatus(`Baumodus: ${this.buildController.pieceName} ${this.buildController.rotationY} Grad`);
      return;
    }

    // Rechtsklick baut immer - unabhaengig von der Waffe. Zielfernrohr und
    // Vorwaermen liegen auf Shift, damit Bauen nie blockiert wird.
    this.quickPreview = true;
    this.hud.setStatus(
      `Schnellbau: ${this.buildController.pieceName} - Mausrad wechselt, R dreht, loslassen baut`
    );
  };

  /** Rechtsklick losgelassen: jetzt wird gebaut. */
  private quickBuildEnd = (): void => {
    if (!this.quickPreview) return;
    this.quickPreview = false;

    const pieceName = this.buildController.pieceName;
    const sent = this.placeBuild();

    // Bei Ablehnung steht die Begruendung schon in der Statuszeile
    if (sent) this.hud.setStatus(`Schnellbau: ${pieceName}`);
  };

  /** Rechtsklick abgebrochen (Fokus/Pointer Lock weg): nichts bauen. */
  private quickBuildCancel = (): void => {
    if (this.quickPreview) {
      this.quickPreview = false;
      this.hud.setStatus('Schnellbau abgebrochen');
    }
  };

  /** R waehrend gehaltenem Rechtsklick: drehen statt nachladen. */
  private quickBuildRotate = (): void => {
    if (!this.quickPreview) {
      this.reload();
      return;
    }
    this.buildController.rotate();
    this.hud.setStatus(
      `Schnellbau: ${this.buildController.pieceName} ${this.buildController.rotationY} Grad (R dreht weiter)`
    );
  };

  /** Mausrad waehrend gehaltenem Rechtsklick: Bauteil wechseln. */
  private quickBuildCycle = (direction: 1 | -1): void => {
    if (!this.quickPreview) return;

    const index = BUILD_ORDER.indexOf(this.buildController.pieceType);
    const next = BUILD_ORDER[(index + direction + BUILD_ORDER.length) % BUILD_ORDER.length];
    if (!next) return;

    this.buildController.choose(next);
    this.hud.setStatus(`Schnellbau: ${this.buildController.pieceName} - loslassen baut`);
  };

  private toggleBuildMode = (): void => {
    this.quickPreview = false;
    const active = this.buildController.toggle();
    this.hud.setBuildMode(active, this.buildController.pieceName, this.buildController.rotationY);
    this.hud.setStatus(active ? `Baumodus: ${this.buildController.pieceName}` : 'Waffenmodus');
  };

  private selectBuildPiece = (type: BuildPieceType): void => {
    if (this.quickPreview) {
      this.buildController.choose(type);
      this.hud.setStatus(`Schnellbau: ${this.buildController.pieceName} - loslassen baut`);
      return;
    }

    this.buildController.selectType(type);
    this.hud.setBuildMode(true, this.buildController.pieceName, this.buildController.rotationY);
    this.hud.setStatus(`Baumodus: ${this.buildController.pieceName}`);
  };

  // --- Eingaben (je nach Modus) ------------------------------------------
  private primaryAction = (): void => {
    // Erste echte Nutzer-Geste: AudioContext aufwecken
    this.audio.ensure();

    if (this.buildController.active) {
      this.placeBuild();
      return;
    }
    this.shoot();
  };

  private secondaryAction = (): void => {
    if (this.buildController.active) {
      this.buildController.rotate();
      this.hud.setBuildMode(true, this.buildController.pieceName, this.buildController.rotationY);
      return;
    }
    this.reload();
  };

  private selectSlot = (index: number): void => {
    if (this.buildController.active) {
      const type = BUILD_ORDER[index];
      if (type) this.selectBuildPiece(type);
      return;
    }

    const weaponId = WEAPON_ORDER[index];
    if (weaponId) this.switchWeapon(weaponId);
  };

  private cycleSelection = (direction: 1 | -1): void => {
    if (this.buildController.active) {
      const index = BUILD_ORDER.indexOf(this.buildController.pieceType);
      const next = BUILD_ORDER[(index + direction + BUILD_ORDER.length) % BUILD_ORDER.length];
      if (next) this.selectBuildPiece(next);
      return;
    }

    this.cycleWeapon(direction);
  };

  private cycleWeapon = (direction: 1 | -1): void => {
    const network = this.network;
    const me = network?.state?.players.get(network.sessionId);
    const current: WeaponId = me && isWeaponId(me.currentWeaponId) ? me.currentWeaponId : DEFAULT_WEAPON_ID;
    network?.sendSwitchWeapon(nextWeaponId(current, direction));
  };

  private updateWeaponHud(): void {
    const network = this.network;
    const me = network?.state?.players.get(network.sessionId);
    if (!me) return;

    const weaponId: WeaponId = isWeaponId(me.currentWeaponId) ? me.currentWeaponId : DEFAULT_WEAPON_ID;
    const stats = getWeaponStats(weaponId);

    this.hud.setWeapon({
      name: stats.name,
      ammo: me.ammo,
      magazineSize: stats.magazineSize,
      isReloading: me.isReloading,
      reloadEndsAt: me.reloadEndsAt,
      reloadDurationMs: stats.reloadTimeMs,
    });

    // View-Waffe nur in der Egoperspektive
    this.viewWeapon.setWeapon(weaponId);
    this.viewWeapon.setColor(me.color);
    this.viewWeapon.group.visible = this.firstPerson && me.alive;

    // Minigun-Hitze: Balken unter dem Fadenkreuz, gluehende Laeufe, Zischen
    const heat = me.heat ?? 0;
    const overheated = Boolean(me.isOverheated);
    this.hud.setHeat(heat, overheated);
    this.viewWeapon.setHeat(heat);

    if (overheated && !this.wasOverheated) this.audio.hiss();
    this.wasOverheated = overheated;
  }

  private currentWeaponId(): WeaponId {
    const network = this.network;
    const me = network?.state?.players.get(network.sessionId ?? '');
    return me && isWeaponId(me.currentWeaponId) ? me.currentWeaponId : DEFAULT_WEAPON_ID;
  }

  private currentWeaponStats(): WeaponStats {
    return getWeaponStats(this.currentWeaponId());
  }

  /**
   * Dauerfeuer und Minigun-Anlauf.
   *
   * Bei automatischen Waffen wird im Feuerrhythmus geschossen, solange der
   * Abzug gehalten ist. Das Laufbuendel dreht sichtbar hoch; wann wirklich ein
   * Schuss faellt (Anlaufzeit, Munition, Feuerrate), entscheidet der Server.
   */
  private updateTrigger(delta: number): void {
    const network = this.network;
    const me = network?.state?.players.get(network.sessionId ?? '');
    if (!me || !me.alive) {
      if (this.spinHeld) {
        this.spinHeld = false;
        network?.sendSpin(false);
      }
      return;
    }

    const stats = this.currentWeaponStats();
    const trigger = Boolean(this.input?.triggerHeld) && !this.buildController.active;

    // Shift waermt die Minigun vor (Rechtsklick baut jetzt immer)
    const preSpin =
      stats.spinUpMs > 0 && Boolean(this.input?.aiming) && !this.buildController.active;

    if (preSpin !== this.spinHeld) {
      this.spinHeld = preSpin;
      network?.sendSpin(preSpin);
    }

    const spinning = trigger || preSpin;

    if (stats.spinUpMs > 0) {
      const targetSpeed = spinning ? 30 : 0;
      this.spinSpeed += (targetSpeed - this.spinSpeed) * Math.min(1, delta * 9);
    } else {
      this.spinSpeed *= Math.exp(-10 * delta);
      if (this.spinSpeed < 0.2) this.spinSpeed = 0;
    }

    this.spinAngle += this.spinSpeed * delta;
    this.viewWeapon.setSpin(this.spinAngle);

    // Motordrehzahl: proportional zur Spin-Geschwindigkeit
    const motorActive =
      this.currentWeaponId() === 'minigun' && (trigger || preSpin) && !me.isOverheated;
    this.audio.setMotor(Math.min(1, this.spinSpeed / 30), motorActive);

    if (!trigger || !stats.automatic) return;
    this.shoot();
  }

  /** Zielfernrohr nur mit Sniper, in der Egoperspektive und auf Shift. */
  private updateScope(): void {
    const network = this.network;
    const me = network?.state?.players.get(network.sessionId ?? '');
    const stats = this.currentWeaponStats();
    // Shift haelt das Scope (Rechtsklick ist jetzt immer Bauen)
    const aiming = Boolean(this.input?.aiming) && !this.buildController.active;

    // Auch in der Aussenansicht, damit die Aktionsleiste nicht luegt
    const scoped = Boolean(me?.alive) && stats.zoomFov > 0 && aiming;
    if (scoped === this.scoped) return;

    this.scoped = scoped;
    this.hud.setScope(scoped);
    this.input?.setSensitivityScale(scoped ? 0.45 : 1);
  }

  /**
   * Aktionsleiste unten: zeigt die Tasten, die im aktuellen Zustand gelten.
   * Waffenmodus und Baumodus haben bewusst unterschiedliche Belegungen.
   */
  private updateActionBar(): void {
    const network = this.network;
    const me = network?.state?.players.get(network.sessionId ?? '');
    if (!me) return;

    if (this.buildController.active) {
      const current = this.buildController.pieceType;

      this.hud.setActions([
        { keys: ['1', 'Y'], label: 'Wand', active: current === 'wall' },
        { keys: ['2', 'X'], label: 'Boden', active: current === 'floor' },
        { keys: ['3', 'C'], label: 'Rampe', active: current === 'ramp' },
        { keys: ['Rechtsklick', 'R'], label: 'Drehen' },
        { keys: ['Linksklick'], label: 'Bauen' },
        { keys: ['B'], label: 'Zurück zu Waffen' },
      ]);
      return;
    }

    const stats = this.currentWeaponStats();
    const hints: ActionHint[] = [
      { keys: ['WASD'], label: 'Laufen' },
      { keys: ['Leertaste'], label: 'Springen' },
      { keys: ['1–6'], label: 'Waffe' },
      { keys: ['R'], label: 'Nachladen' },
      { keys: ['V'], label: 'Perspektive' },
      { keys: ['B'], label: 'Baumodus' },
      { keys: ['Rechtsklick'], label: 'Schnellbau' },
    ];

    if (stats.zoomFov > 0) {
      hints.push({ keys: ['Shift'], label: 'Zielfernrohr', active: this.scoped });
    }

    if (stats.spinUpMs > 0) {
      hints.push({ keys: ['Shift'], label: 'Vorwärmen', active: this.spinHeld });
    }

    this.hud.setActions(hints);
  }

  /** Schwierigkeit der KI durchschalten (Taste N). */
  private cycleDifficulty = (): void => {
    const next = nextDifficultyId(this.currentDifficulty());
    this.network?.sendSetDifficulty(next);
  };

  private currentDifficulty(): BotDifficultyId {
    const value = this.network?.state?.difficulty;
    return isBotDifficultyId(value) ? value : DEFAULT_DIFFICULTY;
  }

  /** Perspektive wechseln (Taste V). */
  private toggleView = (): void => {
    this.firstPerson = !this.firstPerson;
    this.scoped = false;
    this.hud.setScope(false);
    this.input?.setSensitivityScale(1);
    this.feel.reset();

    if (this.firstPerson) {
      this.input?.setPitchLimits(CAMERA.firstPerson.pitchMin, CAMERA.firstPerson.pitchMax);
      this.camera.fov = CAMERA.firstPerson.fov;
      this.hud.setStatus('First Person');
    } else {
      this.input?.setPitchLimits(CAMERA.pitchMin, CAMERA.pitchMax);
      this.camera.fov = CAMERA.fov;
      this.hud.setStatus('Third Person');
    }

    this.camera.updateProjectionMatrix();
  };

  private applyRespawn(x: number, z: number): void {
    this.position.set(x, 0, z);
    this.velocityY = 0;
    this.grounded = true;

    if (this.physics && this.character) {
      this.physics.setCharacterPosition(this.character, x, 0, z);
    }

    this.localEntity?.setLocalTransform(x, 0, z, this.input?.yaw ?? 0);
    this.hud.hideDeath();
    this.hud.setHealth(PLAYER.maxHp);
  }

  private spawnImpact(
    position: THREE.Vector3,
    color: number,
    radius = 0.3,
    maxLife = GameApp.IMPACT_LIFETIME
  ): void {
    const material = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 10, 10), material);
    mesh.position.copy(position);
    this.scene.add(mesh);

    this.impacts.push({ mesh, life: 0, maxLife });
  }

  /** Kleine Aufprall-Funken an Wand, Kiste oder Boden. */
  private spawnSparks(position: THREE.Vector3, weaponId: WeaponId): void {
    const plasma = weaponId === 'blaster' || weaponId === 'minigun';
    const color = plasma ? 0x9fe8ff : 0xffd08a;
    const count = weaponId === 'shotgun' ? 3 : 6;

    for (let index = 0; index < count; index += 1) {
      const geometry = new THREE.SphereGeometry(0.05, 4, 4);
      const material = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 1,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });

      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.copy(position);
      this.scene.add(mesh);

      this.sparks.push({
        mesh,
        velocity: new THREE.Vector3(
          (Math.random() - 0.5) * 7,
          Math.random() * 5 + 1,
          (Math.random() - 0.5) * 7
        ),
        life: 0,
        maxLife: 0.2 + Math.random() * 0.14,
      });
    }
  }

  private updateSparks(delta: number): void {
    for (let index = this.sparks.length - 1; index >= 0; index -= 1) {
      const spark = this.sparks[index]!;
      spark.life += delta;

      if (spark.life >= spark.maxLife) {
        this.scene.remove(spark.mesh);
        spark.mesh.geometry.dispose();
        (spark.mesh.material as THREE.Material).dispose();
        this.sparks.splice(index, 1);
        continue;
      }

      const progress = spark.life / spark.maxLife;
      spark.velocity.y -= 18 * delta;
      spark.mesh.position.addScaledVector(spark.velocity, delta);
      (spark.mesh.material as THREE.MeshBasicMaterial).opacity = 1 - progress;
      spark.mesh.scale.setScalar(1 - progress * 0.6);
    }
  }

  private handleResize = (): void => {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  };

  private static resolveDifficulty(): BotDifficultyId {
    const configured = new URLSearchParams(window.location.search).get('difficulty');
    return isBotDifficultyId(configured) ? configured : DEFAULT_DIFFICULTY;
  }

  /** Botzahl aus der URL (?bots=0 fuer Tests ohne KI). */
  private static resolveBotCount(): number | undefined {
    const configured = new URLSearchParams(window.location.search).get('bots');
    if (configured === null) return undefined;

    const parsed = Number(configured);
    return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : undefined;
  }

  private static resolveServerUrl(): string {
    const configured = import.meta.env.VITE_SERVER_URL as string | undefined;
    if (configured) return configured;

    // Test- und Sonderbetrieb: ?server=ws://127.0.0.1:2568
    const fromQuery = new URLSearchParams(window.location.search).get('server');
    if (fromQuery && /^wss?:\/\//.test(fromQuery)) return fromQuery;

    const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
    return `${protocol}://${window.location.hostname}:${NETWORK.port}`;
  }
}
