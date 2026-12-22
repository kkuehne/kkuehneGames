import * as THREE from 'three';

import { CAMERA, NETWORK, PLAYER } from '@arena/shared/config/GameConfig';
import { PhysicsWorld, type CharacterHandle } from '@arena/shared/physics/PhysicsWorld';
import { explosionImpulseAt, EXPLOSION_FEEL } from '@arena/shared/physics/ExplosionImpulse';
import type { Player } from '@arena/shared/schema/GameState';
import type { ArenaMap } from '@arena/shared/map/MapTemplates';
import { TerrainGenerator } from '@arena/shared/terrain/TerrainGenerator';
import { canSprint, isExhausted, isHeavyWeapon } from '@arena/shared/movement/Endurance';
import { MOVEMENT } from '@arena/shared/movement/MovementConfig';

import type { OpenWorld } from '@arena/shared/world/WorldGenerator';
import { FoliageBuilder } from '../graphics/FoliageBuilder.ts';
import { ChunkManager } from '../world/ChunkManager.ts';
import { WorldSetup } from '../world/WorldSetup.ts';
import { BarrelView } from '../entities/BarrelView.ts';
import { CompassHUD } from '../ui/CompassHUD.ts';
import {
  DEFAULT_WEAPON_ID,
  getWeaponStats,
  isWeaponId,
  isProjectileKind,
  type WeaponId,
  type WeaponStats,
} from '@arena/shared/weapons/WeaponTypes';
import {
  DEFAULT_DIFFICULTY,
  isBotDifficultyId,
  nextDifficultyId,
  type BotDifficultyId,
} from '@arena/shared/ai/BotDifficulty';

import { PlayerEntity } from '../entities/PlayerEntity.ts';
import { ProjectileEntity } from '../entities/ProjectileEntity.ts';
import { RibbonTrail } from '../effects/RibbonTrail.ts';
import { VfxManager } from '../effects/VfxManager.ts';
import { AudioManager } from '../audio/AudioManager.ts';
import { Hud } from '../ui/Hud.ts';
import { MatchEndOverlay } from '../ui/MatchEndOverlay.ts';
import { JoinOverlay, loadSavedLook } from '../ui/JoinOverlay.ts';
import { WorldRenderer } from '../map/WorldRenderer.ts';
import { Minimap } from '../map/Minimap.ts';
import { DEFAULT_ENVIRONMENT, EnvironmentBuilder } from '../graphics/EnvironmentBuilder.ts';
import { RenderPipeline } from '../graphics/RenderPipeline.ts';
import { BuildController } from '../building/BuildController.ts';
import { BuildPlacement } from '../building/BuildPlacement.ts';
import { BuildSync } from '../building/BuildSync.ts';
import { BuildPreview } from '../building/BuildPreview.ts';
import { BuildingView } from '../building/BuildingView.ts';
import { WeaponAttachment } from '../weapons/WeaponAttachment.ts';
import { muzzleFlashColor, muzzleLightPeak } from '../weapons/WeaponMeshFactory.ts';
import { WeaponJuice } from '../weapons/WeaponJuice.ts';
import { skillForPlayer } from '@arena/shared/customization/SkinConfig';
import {
  backpackDefinition,
  type BackpackDefinition,
} from '@arena/shared/customization/BackpackConfig';
import { BUILD_AIM_DISTANCE } from '@arena/shared/building/BuildSnapping';
import { isFriendly, normalizeTeamId, type GameModeId, type TeamChoice } from '@arena/shared/teams/TeamConfig';
import { CameraController } from './CameraController.ts';
import { resolveGameMode, resolveLook, resolveServerUrl, resolveTeam } from './StartupOptions.ts';
import { GameLoop } from './GameLoop.ts';
import { GameNetworkBridge } from './GameNetworkBridge.ts';
import { GameUiBridge } from './GameUiBridge.ts';
import { LocalMovement } from './LocalMovement.ts';
import { WeaponViewSync } from './WeaponViewSync.ts';
import { InputController } from './InputController.ts';
import { RoomFlow } from './RoomFlow.ts';
import { LootSync } from '../loot/LootSync.ts';
import { LocalCombat } from '../weapons/LocalCombat.ts';
import type { ChestEntity } from '../entities/ChestEntity.ts';
import type { LootEntity } from '../entities/LootEntity.ts';
import { NetworkManager } from './NetworkManager.ts';

/**
 * Sichtweite in Metern.
 *
 * `camera.far` und das Nebelende sind **dieselbe** Zahl: was geclippt wird,
 * ist vorher schon vollstaendig in Nebelfarbe verschwunden. Alles jenseits von
 * 240 m muss die GPU also gar nicht erst zeichnen - auf einem Laptop der
 * groesste Einzelposten.
 */
const VIEW_FAR = 240;
const FOG_NEAR = 150;
const FOG_FAR = 240;

/** Klartext fuer die Ablehnungsgruende des Servers steht in `network/MatchEvents.ts`. */

/**
 * GameApp - Orchestrierung.
 *
 * Besitzt Szene, Kamera, Renderer, Entities und den Netzwerkmanager. Rechnet die
 * eigene Bewegung voraus (damit sich nichts schwammig anfuehlt) und uebernimmt
 * Lebenspunkte, Tod und Respawn ausschliesslich aus dem Serverzustand.
 */
export class GameApp {
  public readonly hud = new Hud();

  /** Siegerpodest zwischen zwei Runden (Top 3, 10 s) */
  public readonly matchOverlay = new MatchEndOverlay();

  /** Kompass-Leiste oben: Himmelsrichtungen, Mitspieler, Festungen */
  public readonly compass = new CompassHUD();

  public readonly scene = new THREE.Scene();

  public readonly camera: THREE.PerspectiveCamera;

  /** Renderer, EffectComposer (Bloom) und ACES-Tonemapping */
  public readonly graphics: RenderPipeline;

  /** Himmel, gebackene Environment-Map und Distanznebel */
  public readonly environment: EnvironmentBuilder;

  /** Richtung zur Sonne - wird beim Bau jeder neuen Karte gebraucht */
  public readonly sunDirection: THREE.Vector3;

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

  public foliageBuilder: FoliageBuilder | null = null;

  /** Karte, aus der Welt, Physik, Minimap und Loot-Positionen kommen */
  public map: ArenaMap | null = null;

  public worldSeed = -1;

  public readonly minimap = new Minimap();

  /** Mittelpunkt des aktuellen Schattenfensters (x, z) - NaN = noch nie gesetzt */
  public readonly shadowFocus = new THREE.Vector2(Number.NaN, Number.NaN);

  /** true = die statische Schattenkarte muss im naechsten Frame neu gebacken werden */
  public shadowDirty = true;

  /** Waffe in der Egoperspektive (haengt an der Kamera) */
  public readonly viewWeapon: WeaponAttachment;

  public firstPerson = true;

  public readonly buildingView: BuildingView;

  public readonly buildPreview: BuildPreview;

  public readonly buildController = new BuildController();

  /** Rechte Maustaste gehalten: Vorschau laeuft, Turbo-Bau baut nach */
  public buildHeld = false;

  /** Naechster Turbo-Bau (gehaltene rechte Maustaste) - performance.now() */
  public turboBuildAt = 0;

  /** Naechste Pruefung "stecke ich in einem Bauteil?" - performance.now() */
  public rescueCheckAt = 0;

  /** Shift waermt das Laufbuendel vor (Minigun) */
  public spinHeld = false;

  public network: NetworkManager | null = null;

  /** Startmenue mit Name, Charakter und Lobby-Browser */
  public joinOverlay: JoinOverlay | null = null;

  /** Wird aufgeloest, wenn der aktuelle Raum endet ("Raum verlassen", Abbruch) */
  public endSession: (() => void) | null = null;

  /** `?name=` springt nur beim ersten Durchlauf direkt in einen Raum */
  public urlQuickStartUsed = false;

  public input: InputController | null = null;

  public readonly entities = new Map<string, PlayerEntity>();

  public readonly projectiles = new Map<string, ProjectileEntity>();

  /** Schusszaehler je Schuetze fuer den hellen MG-Tracer (jeder 3. Schuss) */
  public readonly lmgShotCounters = new Map<string, number>();

  /** Loot-Items und Truhen aus dem Serverzustand */
  public readonly lootEntities = new Map<string, LootEntity>();
  public readonly chestEntities = new Map<string, ChestEntity>();
  public lootTime = 0;
  /** Naechste geschlossene Truhe in Reichweite (fuer [E]) */
  public nearestChestId: string | null = null;
  /** Waffe am Boden in Reichweite, waehrend die Slots voll sind (fuer [G]/[E]) */
  public nearestWeaponLootId: string | null = null;
  /** 3D-Baender (Tracer, Kondensstreifen) - leben nach dem Projektil weiter */
  public readonly ribbons = new Set<RibbonTrail>();
  public readonly vfx: VfxManager;
  /** Rueckstoss, Druckwellen-Wackeln, FOV-Punch */
  public readonly camera3d: CameraController;
  /** Physische Wucht des Waffenmodells in der Hand */
  public readonly juice: WeaponJuice;
  /** Drehwinkel und -tempo des Minigun-Laufbuendels */
  public spinAngle = 0;
  public spinSpeed = 0;
  public scoped = false;
  /** Liege-Stellung (Taste C) - der Server spiegelt sie ins Schema */
  public isProne = false;
  /** Stuetzt die aktuelle Waffe gerade auf? (Client-Messung fuer HUD/Optik) */
  public weaponMounted = false;
  /** Nach dem Aufstehen kurz gesperrt, damit Leertaste nicht sofort springt */
  public jumpBlockedUntil = 0;
  /** Leertaste war beim Aufstehen noch gehalten - erst loslassen, dann springen */
  public jumpLocked = false;
  public readonly audio = new AudioManager();
  public wasOverheated = false;
  public wasReloading = false;
  public lastWeaponId: WeaponId | null = null;
  public lastYaw = 0;
  public lastPitch = 0;
  /** 0 = steht, 1 = laeuft - fuer das Wippen der Waffe */
  public moveSpeedRatio = 0;

  public localEntity: PlayerEntity | null = null;

  /**
   * Modus- und Team-Wahl aus dem Startmenue.
   *
   * Der Raum entscheidet, welcher Modus gilt - die Wahl gilt nur, wenn dieser
   * Client den Raum erstellt. Weicht sie ab, sagt `announceRoomMode()` es
   * einmal deutlich.
   */
  public joinChoice: { gameMode: GameModeId; team: TeamChoice } | null = null;
  public joinNoticeShown = false;
  public readonly position = new THREE.Vector3();

  public physics: PhysicsWorld | null = null;
  public character: CharacterHandle | null = null;
  public readonly pieceBodies = new Map<string, ReturnType<PhysicsWorld['addBuildingPiece']>>();

  public velocityY = 0;
  public grounded = true;
  /** Schwimmzustand - unter Wasser laeuft die Figur langsamer */
  public swimming = false;
  /** Nach einem Sprungpad: waagerechter Schub und reduzierte Schwerkraft */
  public launchX = 0;
  public launchZ = 0;
  public launchTime = 0;
  /** Wegstoss einer Explosion (Rocket-Jump) */
  public knockX = 0;
  public knockZ = 0;
  public knockTime = 0;
  public padCooldownAt = 0;
  /** Bis wann der Sprungpad-Flug als "Pad" gemeldet wird (Fallschutz) */
  public padFlightUntil = 0;
  /** Gleitschirm offen? (nur Paragleiter) */
  public gliding = false;
  /** Nach der Landung: so lange bleibt der Schirm zu (ms, performance.now) */
  public glideRearmAt = 0;
  /** Hoechster Punkt seit dem Verlassen des Bodens (fuer die 3,5-m-Regel) */
  public airbornePeakY = 0;
  /** Letzter Schuss je Waffe - sonst blockiert die Sniper den Raketenstart */
  public readonly lastShotAt = new Map<WeaponId, number>();
  public sendAccumulator = 0;
  public wasLocked = false;

  constructor() {
    this.camera = new THREE.PerspectiveCamera(
      CAMERA.fov,
      window.innerWidth / window.innerHeight,
      0.1,
      // 240 m reichen bei diesem Nebel: dahinter ist ohnehin alles Horizontfarbe
      VIEW_FAR
    );
    this.camera.position.set(0, 5, 8);
    this.vfx = new VfxManager(this.scene, this.camera);

    // Renderer + EffectComposer (RenderPass, Bloom, OutputPass mit ACES)
    this.graphics = new RenderPipeline(document.body);

    // Himmel und Umgebungslicht backen, Sonnenrichtung fuer den Schattenwurf.
    // Nebel und Sichtweite enden auf derselben Distanz (240 m), damit der
    // Uebergang in den Himmel nirgends als harte Kante auffaellt.
    this.environment = new EnvironmentBuilder(this.graphics.renderer, this.scene, {
      ...DEFAULT_ENVIRONMENT,
      fogNear: FOG_NEAR,
      fogFar: FOG_FAR,
    });
    const { sunDirection } = this.environment.build();
    this.sunDirection = sunDirection;

    window.addEventListener('resize', this.handleResize);

    // Kamera in die Szene, damit die View-Waffe als Kind mitgerendert wird
    this.camera.fov = CAMERA.firstPerson.fov;
    this.camera.updateProjectionMatrix();
    this.scene.add(this.camera);

    this.viewWeapon = new WeaponAttachment();
    this.viewWeapon.group.position.set(0.3, -0.28, -0.7);
    this.viewWeapon.group.rotation.set(0.02, 0.06, 0);
    this.viewWeapon.group.scale.setScalar(0.85);
    // Leere Huelsen landen im VfxManager (nur das MG hat eine Auswurfklappe)
    this.viewWeapon.onCasing = (position, velocity) => {
      this.vfx.ejectCasing(position, velocity);
      // winziger Rauch-Puff am Auswurf
      this.vfx.casingPuff(position);
    };
    this.camera.add(this.viewWeapon.group);

    this.camera3d = new CameraController(this.camera);
    // Liest die eben gesetzte Ruhepose als Ausgangslage
    this.juice = new WeaponJuice(this.viewWeapon);

    this.buildingView = new BuildingView(this.scene);
    this.buildPreview = new BuildPreview(this.scene);

    // Nur-Lese-Haken fuer automatisierte Pruefungen im Browser
    (window as unknown as Record<string, unknown>).__arena = {
      /** Das Ego-Waffenmodell - nur fuer optische Pruefungen (Winkel/Framing). */
      viewWeapon: this.viewWeapon.group,
      /** Szene und Kamera fuer Bildpruefungen (nur lesen). */
      scene: this.scene,
      camera: this.camera,
      /** Sehr leichter Zustand fuer hochfrequente Pruefungen (keine Allokationen) */
      metrics: () => ({
        fov: this.camera.fov,
        yaw: this.input?.yaw ?? 0,
        pitch: this.input?.pitch ?? 0,
        x: this.position.x,
        y: this.position.y,
        z: this.position.z,
        grounded: this.grounded,
        velocityY: this.velocityY,
        gliding: this.gliding,
      }),
      snapshot: () => {
        const physicsPosition = this.physics && this.character
          ? this.physics.getCharacterPosition(this.character)
          : null;

        return {
          x: this.position.x,
          y: this.position.y,
          z: this.position.z,
          grounded: this.grounded,
          mapSeed: this.worldSeed,
          mapSize: this.map ? this.map.halfSize * 2 : 0,
          round: this.network?.state?.round ?? 0,
          roundEndsAt: this.network?.state?.roundEndsAt ?? 0,
          roomId: this.network?.roomId ?? null,
          building: this.buildHeld,
          buildPiece: this.buildController.pieceType,
          firstPerson: this.firstPerson,
          hasCharacter: this.character !== null,
          hasPhysics: this.physics !== null,
          physicsY: physicsPosition?.feetY ?? null,
          colliders: this.physics?.colliderCount ?? 0,
          velocityY: this.velocityY,
          fov: this.camera.fov,
          yaw: this.input?.yaw ?? 0,
          selfId: this.network?.sessionId ?? null,
          shield: this.network?.state?.players.get(this.network.sessionId ?? '')?.shield ?? 0,
          weaponMask:
            this.network?.state?.players.get(this.network.sessionId ?? '')?.weaponMask ?? 0,
          currentWeapon:
            this.network?.state?.players.get(this.network.sessionId ?? '')?.currentWeaponId ?? '',
          chests: this.network?.state?.chests
            ? [...this.network.state.chests.values()].map((chest) => ({
                id: chest.id,
                x: chest.x,
                y: chest.y,
                z: chest.z,
                opened: chest.isOpened,
              }))
            : [],
          loot: this.network?.state?.loot
            ? [...this.network.state.loot.values()].map((item) => ({
                id: item.id,
                kind: item.kind,
                weaponId: item.weaponId,
                x: item.x,
                y: item.y,
                z: item.z,
              }))
            : [],
          // Nur fuer automatisierte Pruefungen (Zielen, Positionen)
          players:
            this.network?.state?.players
              ? [...this.network.state.players.values()].map((player) => ({
                  id: player.id,
                  name: player.name,
                  x: player.x,
                  y: player.y,
                  z: player.z,
                  hp: player.hp,
                  alive: player.alive,
                  isBot: player.isBot,
                }))
              : [],
        };
      },
    };
  }

  public async start(): Promise<void> {
    // Rapier ist WASM - vor dem ersten Weltaufbau laden. Die Welt selbst
    // entsteht erst, wenn der Server seinen Karten-Seed geschickt hat.
    await PhysicsWorld.initialize();

    this.input = new InputController(this.graphics.domElement, {
      onPrimaryAction: this.primaryAction,
      onSecondaryAction: this.secondaryAction,
      onSlot: this.selectSlot,
      onCycle: this.cycleWeapon,
      onToggleProne: this.toggleProne,
      onCycleDifficulty: this.cycleDifficulty,
      onBuildStart: this.buildStart,
      onBuildEnd: this.buildEnd,
      onBuildCancel: this.buildCancel,
      onBuildCycle: this.buildCycle,
      onTurboStart: this.turboStart,
      onTurboEnd: this.turboEnd,
      onTurboCancel: this.turboCancel,
      onToggleView: this.toggleView,
      onInteract: this.lootSync.interact,
      onDropWeapon: this.lootSync.dropWeapon,
      onBotCount: this.changeBotCount,
      onToggleEndless: this.toggleEndless,
      onAbility: this.useAbility,
      onSkill: this.useCharacterSkill,
    });
    this.input.setPitchLimits(CAMERA.firstPerson.pitchMin, CAMERA.firstPerson.pitchMax);
    this.hud.onOverlayClick(() => this.input?.requestLock());
    this.hud.onDebug({
      onBotDelta: this.changeBotCount,
      onToggleEndless: this.toggleEndless,
      onToggleFriendlyFire: this.toggleFriendlyFire,
      // "Raum verlassen": Verbindung trennen, danach steht wieder das Startmenue
      onLeaveRoom: () => this.roomFlow.leaveCurrentRoom(),
    });
    this.hud.setHealth(PLAYER.maxHp);

    this.loop.start();

    this.network = new NetworkManager(resolveServerUrl());

    // Startmenue: Name, Charakter und Raum-Wahl (laufende Raeume oder eigener
    // Raum). `?name=` springt beim ersten Durchlauf direkt hinein.
    this.joinOverlay = new JoinOverlay({
      initialLook: resolveLook(loadSavedLook()),
      initialGameMode: resolveGameMode(),
      initialTeam: resolveTeam(),
      getAvailableRooms: () => this.network?.getAvailableRooms() ?? Promise.resolve([]),
    });

    await this.roomFlow.playLoop();
  }

  /**
   * Zuordnung Server-Ereignis -> Handler (Combat/Match/Loot/Skill).
   */
  public readonly networkBridge = new GameNetworkBridge(this);

  /**
   * Alle Server-Nachrichten anhaengen.
   *
   * Laeuft nach jedem Beitritt erneut: die Handler haengen am Raum-Objekt im
   * `NetworkManager`, und nach "Raum verlassen" ist das ein neues. Die Handler
   * selbst liegen nach Domaene getrennt in `core/network/`.
   */
  public hookRoom(): void {
    this.networkBridge.hookRoom();
  }

  /**
   * Taktgeber: requestAnimationFrame, Delta-Klemme, Rendern, FPS und HUD-Takt.
   *
   * Die Schleife ruft `update(delta)` auf; alles andere (Uhr, Zaehler,
   * Drosselung) liegt in GameLoop.
   */
  public readonly loop = new GameLoop(this);

  /**
   * Ein Simulationsschritt. Wird von der GameLoop pro Frame aufgerufen.
   */
  public update(delta: number): void {
    const state = this.network?.state;
    if (!state || !this.network) return;

    // Der Zustand kann in den ersten Frames noch unvollstaendig sein.
    if (!state.players || !state.projectiles) return;

    // Neue Welt (erster Frame oder Runden-Reset): Welt, Physik und Minimap
    // `worldSeed` ist die aktuelle Quelle; `mapSeed` bleibt als Altname lesbar.
    this.worldSetup.ensureWorld(state.worldSeed || state.mapSeed);

    const ownId = this.network.sessionId;
    const ownTeam = normalizeTeamId(state.players.get(ownId)?.team);
    const players: Player[] = [];

    // Laeuft der Raum anders als gewaehlt, einmal deutlich sagen.
    this.roomFlow.announceRoomMode(state);

    // Wind der hohen Grasbueschel weiterdrehen (ein gemeinsamer Uniform-Wert)
    this.foliageBuilder?.update(delta);

    state.players.forEach((player, key) => {
      players.push(player);

      let entity = this.entities.get(key);
      if (!entity) {
        entity = new PlayerEntity(player, key === ownId);
        this.scene.add(entity.group);
        this.entities.set(key, entity);
        // Huelsen anderer Spieler nur in der Naehe - sonst regnet es Messing
        // am ganzen Horizont.
        entity.weapon.onCasing = (position, velocity) => {
          if (position.distanceToSquared(this.position) > 45 * 45) return;
          this.vfx.ejectCasing(position, velocity);
          this.vfx.casingPuff(position);
        };

        if (entity.isLocal) {
          this.localEntity = entity;
          this.position.set(player.x, player.y, player.z);
          entity.setLocalTransform(player.x, player.y, player.z, player.ry);
          // Startblick vom Server uebernehmen (zeigt zur Arenamitte)
          if (this.input) this.input.yaw = player.ry;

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

      // Tarnung: im hohen Gras verschwinden Namensschild und Lebensbalken fuer
      // Gegner. Teamkameraden sehen einander weiter - und die eigene Figur
      // blendet sich ohnehin selbst aus.
      if (!entity.isLocal) {
        entity.setConcealed(
          player.concealed === true && !isFriendly(ownTeam, normalizeTeamId(player.team))
        );
      }

      // Animation aus der tatsaechlichen Bewegung; eigene Werte kommen direkt
      // aus der Steuerung, damit Sprung und Blickneigung sofort stimmen.
      if (entity.isLocal) {
        entity.update(delta, {
          grounded: this.grounded,
          verticalSpeed: this.velocityY,
          pitch: this.input?.pitch ?? 0,
        });
      } else {
        entity.update(delta);
      }
    });

    for (const [key, entity] of this.entities) {
      if (players.some((player) => player.id === key)) continue;
      entity.dispose();
      this.entities.delete(key);
      if (entity === this.localEntity) this.localEntity = null;
    }

    // Alles, was DOM oder 2D-Canvas kostet, laeuft mit 12,5 Hz statt pro Frame
    const hudDue = this.loop.hudDue(delta);

    this.ui.updateMatchHud(state, ownId, players, hudDue);
    this.weaponViewSync.updateWeaponHud(hudDue);
    this.weaponViewSync.updateScope();
    this.weaponViewSync.updateMountState();
    if (hudDue) this.ui.updateActionBar();
    this.localCombat.updateTrigger(delta);
    this.viewWeapon.update(delta);

    // Ende einer langen MG-Salve: leichter Pulverdampf an der Laufspitze
    const smokeSource = this.firstPerson
      ? this.viewWeapon
      : this.localEntity?.weapon ?? this.viewWeapon;
    if (smokeSource.consumeBurstEnd()) {
      this.vfx.powderSmoke(smokeSource.muzzleWorldPosition(new THREE.Vector3()));
    }

    // Waffenwucht: Traegheit beim Umsehen, Wippen beim Laufen
    const input = this.input;
    if (input) {
      const yawDelta = GameApp.wrapAngle(input.yaw - this.lastYaw);
      const pitchDelta = input.pitch - this.lastPitch;
      this.juice.onLook(yawDelta, pitchDelta);
      this.lastYaw = input.yaw;
      this.lastPitch = input.pitch;
    }
    this.juice.setMovement(this.moveSpeedRatio);
    this.juice.update(delta);
    this.buildSync.updateBuilding(state, delta);
    this.buildSync.updateTurboBuild();
    this.lootSync.updateLoot(state, delta);
    this.lootSync.updateChests(state, delta);
    this.ui.updateInteractHint();
    this.localMovement.update(delta);
    // Chunks folgen dem Spieler: laden, was in Sicht kommt, entladen, was weg ist.
    // Neue Chunks veraendern den Schattenwurf, deshalb fordern sie ein neues
    // Standbild der Schattenkarte an.
    if (this.chunks?.update(this.position, delta)) this.shadowDirty = true;
    // Wolken ziehen langsam ueber den Himmel (und reisen mit der Kamera)
    this.environment.update(delta, this.camera);
    // Faesser: Schema -> Darstellung und lokale Kollisionskoerper
    this.barrelsView?.update(state, delta);
    this.updateProjectiles(delta);
    this.updateRibbons(delta);
    this.vfx.update(delta);
    // Team-Pakete: Schema -> leuchtende Kisten (nur Optik, Server ist autoritativ)
    if (state.teamPacks) this.vfx.syncTeamPacks(state.teamPacks.values(), delta);
    this.updateCamera(delta);
    this.world?.update(performance.now() / 1000);
    // Schattenfenster nachziehen (selten) und die statische Karte neu backen
    this.worldSetup.updateShadowFocus();
    this.ui.updateWorldHud(state, hudDue);
    this.ui.updateOverlayState();
    this.sendState(delta);
  }

  public syncLocalPlayer(entity: PlayerEntity, player: Player): void {
    const wasAlive = entity.alive;

    entity.setHealth(player.hp);
    entity.setAlive(player.alive);
    this.hud.setHealth(player.hp);

    // In der Egoperspektive sieht man den eigenen Koerper nicht
    entity.group.visible = player.alive && !this.firstPerson;
    // Haltung kommt aus der lokalen Vorhersage, nicht aus dem Server-Echo
    entity.setProne(this.isProne);

    if (!wasAlive && player.alive) {
      this.applyRespawn(player.x, player.z, player.y);
      // Respawn steht immer auf - der Server setzt die Haltung zurueck.
      this.setProne(false);
    }
    if (!player.alive && this.isProne) this.setProne(false);

    if (player.alive) {
      this.hud.hideDeath();
    } else {
      const secondsLeft = Math.max(0, (player.respawnAt - Date.now()) / 1000);
      this.hud.showDeath(secondsLeft);
    }
  }

  /**
   * Druckwelle auf die eigene Figur.
   *
   * Der Server meldet nur Ort und Radius; die Bewegung rechnet der Client -
   * wie seine uebrige Bewegung - selbst. Dadurch fuehlt sich ein Rocket-Jump
   * sofort an und nicht erst nach einem Netzwerk-Roundtrip.
   */
  public applyExplosionImpulse(
    x: number,
    y: number,
    z: number,
    radius: number,
    power: number = EXPLOSION_FEEL.rocketPlayer
  ): void {
    const me = this.network?.state?.players.get(this.network.sessionId ?? '');
    if (!me || !me.alive) return;

    const impulse = explosionImpulseAt(
      { x, y, z },
      { x: this.position.x, y: this.position.y + PLAYER.eyeHeight * 0.5, z: this.position.z },
      radius,
      power,
      { upBias: 0.85, minimumUp: 0.6 }
    );

    if (impulse.magnitude < 0.4) return;

    this.velocityY += impulse.y;
    this.knockX += impulse.x;
    this.knockZ += impulse.z;
    this.knockTime = Math.max(this.knockTime, 0.6);
    this.grounded = false;
  }

  public updateCamera(delta: number): void {
    const input = this.input;
    if (!input) return;

    const network = this.network;
    const me = network?.state?.players.get(network?.sessionId ?? '');
    const supported = this.isProne || this.weaponMounted;
    const exhausted = isExhausted(me?.endurance ?? 100);
    const heavy = isHeavyWeapon(this.currentWeaponId());

    // Scope-Schwanken: freihaendige Sniper zittert im Zoom, ausgepowerte
    // schwere Waffen im Stehen deutlich staerker. Aufgelegt ist es weg.
    let scopeSway = 0;
    if (this.scoped && !supported) {
      if (this.currentWeaponId() === 'sniper') {
        scopeSway = exhausted ? 2.2 : 1;
      } else if (heavy && exhausted) {
        scopeSway = 1.6;
      }
    }

    this.camera3d.update(delta, {
      firstPerson: this.firstPerson,
      x: this.position.x,
      y: this.position.y,
      z: this.position.z,
      yaw: input.yaw,
      pitch: input.pitch,
      baseFov: this.firstPerson ? CAMERA.firstPerson.fov : CAMERA.fov,
      zoomFov: this.currentWeaponStats().zoomFov,
      scoped: this.scoped,
      eyeHeight: this.isProne ? MOVEMENT.prone.eyeHeight : CAMERA.firstPerson.eyeHeight,
      targetHeight: this.isProne ? 0.75 : CAMERA.targetHeight,
      scopeSway,
    });
  }

  public updateProjectiles(delta: number): void {
    const state = this.network?.state;
    if (!state || !state.projectiles) return;

    const seen = new Set<string>();

    state.projectiles.forEach((projectile, key) => {
      seen.add(key);

      let entity = this.projectiles.get(key);
      if (!entity) {
        const kind = isProjectileKind(projectile.kind) ? projectile.kind : 'bullet';
        // MG-Geschosse bekommen eine gold-orange Leuchtspur; jeder dritte
        // Schuss eines Schuetzen ist besonders hell.
        const lmg = projectile.weaponId === 'lmg';
        let bright = false;
        if (lmg) {
          const count = (this.lmgShotCounters.get(projectile.ownerId) ?? 0) + 1;
          this.lmgShotCounters.set(projectile.ownerId, count);
          bright = count % 3 === 0;
        }
        entity = new ProjectileEntity(
          this.scene,
          kind,
          projectile.color,
          this.camera,
          this.ribbons,
          { lmg, bright }
        );
        // Ohne diesen Schritt haengt die Gruppe in keiner Szene und nur die
        // Leuchtbaender waeren zu sehen (Kugeln/Tracer blieben unsichtbar).
        this.scene.add(entity.group);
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

  public sendState(delta: number): void {
    const network = this.network;
    const input = this.input;
    if (!network || !input) return;

    this.sendAccumulator += delta;
    const interval = 1 / NETWORK.clientStateHz;
    if (this.sendAccumulator < interval) return;
    this.sendAccumulator = 0;

    network.sendState(this.position.x, this.position.y, this.position.z, input.yaw, {
      gliding: this.gliding,
      pad: performance.now() < this.padFlightUntil,
      prone: this.isProne,
      sprint:
        input.sprinting &&
        !this.isProne &&
        canSprint(this.network?.state?.players.get(this.network.sessionId)?.endurance ?? 100),
      zoom: this.scoped,
    });
  }

  /**
   * Rechtsklick gedrueckt: **nur** die Vorschau aufziehen.
   *
   * Gebaut wird beim Loslassen (`buildEnd`) - und nur, wenn in der Zwischenzeit
   * nicht am Mausrad gedreht wurde. Turbo-Bauen liegt auf der mittleren
   * Maustaste (`turboStart`).
   */
  public buildStart = (): void => {
    this.audio.ensure();
    // Bau-Strich-Sperre: Runterbau-Wunsch und Hauptrichtung einfrieren
    this.buildController.beginStroke();
    this.buildHeld = true;
    this.turboBuildAt = 0;
    this.hud.setBuildHint(this.buildController.pieceName, true);
  };

  /**
   * Rechtsklick losgelassen: **jetzt** wird gebaut - genau ein Teil.
   *
   * Wurde am Mausrad gedreht, bleibt es bei der Vorwahl: nichts wird gesetzt.
   */
  public buildEnd = (): void => {
    if (this.buildHeld && this.buildController.shouldBuildOnRelease()) {
      this.buildPlacement.placeBuild(true);
    }

    this.buildController.endStroke();
    this.turboBuildAt = 0;

    // Vorschau bleibt an, solange die Mitteltaste noch turbo-baut
    this.buildHeld = this.input?.turboHeld === true;
    this.hud.setBuildHint(this.buildController.pieceName, this.buildHeld);
  };

  /** Rechtsklick abgebrochen (Fokus/Pointer Lock weg): Vorschau aus, kein Fehlklick. */
  public buildCancel = (): void => {
    this.buildController.endStroke();
    this.turboBuildAt = 0;
    this.buildHeld = this.input?.turboHeld === true;
    this.hud.setBuildHint(this.buildController.pieceName, this.buildHeld);
  };

  /**
   * Mittlere Maustaste (Mausrad-Klick) gedrueckt: Turbo-Bau **sofort**.
   *
   * Der erste Auftrag geht in diesem Frame raus, danach alle 85 ms, solange
   * die Taste haelt (`updateTurboBuild`). Vorschau ist dabei an.
   */
  public turboStart = (): void => {
    this.audio.ensure();
    this.buildController.beginTurbo();
    this.buildHeld = true;
    this.hud.setBuildHint(this.buildController.pieceName, true);

    // Erster Auftrag ohne Verzoegerung
    if (this.buildController.turboWantsBuild()) this.buildPlacement.placeBuild(true);
    this.turboBuildAt = performance.now();
  };

  /** Mittlere Maustaste losgelassen: Turbo aus, Vorschau nur bei Rechtsklick. */
  public turboEnd = (): void => {
    this.buildController.endTurbo();
    this.turboBuildAt = 0;
    this.buildHeld = this.input?.previewHeld === true;
    this.hud.setBuildHint(this.buildController.pieceName, this.buildHeld);
  };

  /** Mittlere Maustaste abgebrochen (Fokus/Pointer Lock weg): nichts bauen. */
  public turboCancel = (): void => {
    this.buildController.endTurbo();
    this.turboBuildAt = 0;
    this.buildHeld = this.input?.previewHeld === true;
    this.hud.setBuildHint(this.buildController.pieceName, this.buildHeld);
  };

  /**
   * Mausrad bei gehaltenem Rechtsklick: Wand -> Boden -> Rampe -> Wand.
   *
   * Die Wahl bleibt gespeichert (auch im Browser), der naechste Rechtsklick
   * baut sie sofort. Ohne Rechtsklick wechselt dasselbe Rad die Waffe.
   */
  public buildCycle = (direction: 1 | -1): void => {
    // Mausrad im Zug = reine Auswahl: Teil wechseln, aber nichts bauen, bis die
    // rechte Maustaste neu gedrueckt wird.
    this.buildController.cyclePiece(direction);
    this.hud.setBuildHint(this.buildController.pieceName, this.buildHeld);
    this.hud.setBuildSlots(this.buildHeld ? this.buildController.pieceType : null);
    this.hud.setStatus(`Bauen: ${this.buildController.pieceName}`);
  };

  /** Taste C: Hinlegen/Aufstehen (Bauen hat keine Tasten mehr). */
  public toggleProne = (): void => {
    const network = this.network;
    const me = network?.state?.players.get(network?.sessionId ?? '');
    if (!me?.alive) return;

    this.setProne(!this.isProne);
  };

  /** Liege-Stellung umschalten: Kapsel, Kamera und Statuszeile ziehen mit. */
  public setProne(value: boolean): void {
    if (value === this.isProne) return;
    this.isProne = value;
    this.localEntity?.setProne(value);
    // Eigene Figur bleibt in der Egoansicht unsichtbar (auch nach dem Umschalten).
    if (this.localEntity) this.localEntity.group.visible = !this.firstPerson;

    const character = this.character;
    const physics = this.physics;
    if (character && physics) {
      physics.setCharacterHeight(
        character,
        value ? MOVEMENT.prone.capsuleHeight : 1.8
      );
      physics.setCharacterPosition(
        character,
        this.position.x,
        this.position.y,
        this.position.z
      );
    }

    // Aufstehen sperrt den Sprung kurz - sonst huepft Leertaste sofort los.
    this.jumpBlockedUntil = value
      ? 0
      : performance.now() + MOVEMENT.prone.standUpCooldownMs;
    this.jumpLocked = !value;

    this.hud.setStatus(
      value ? 'Hinlegen - C oder Leertaste steht auf' : 'Aufgestanden'
    );
  }

  /**
   * Linksklick: schiessen - immer und ohne Ausnahme.
   *
   * Fuer den Bau gibt es nur noch die rechte Taste, damit mitten im Gefecht
   * niemand versehentlich Deckung statt Blei bekommt.
   */
  public primaryAction = (): void => {
    // Erste echte Nutzer-Geste: AudioContext aufwecken
    this.audio.ensure();
    this.localCombat.shoot();
  };

  /** R: nachladen - Bauen hat keine Tasten mehr. */
  public secondaryAction = (): void => {
    this.localCombat.reload();
  };

  public selectSlot = (index: number): void => {
    // Waehrend der Bau-Vorschau waehlen 1-3 das Bauteil - nicht die Waffe
    const building = Boolean(this.input?.previewHeld) || Boolean(this.input?.turboHeld);
    if (building) {
      const type = this.buildController.selectPieceByIndex(index);
      if (type) {
        this.hud.setBuildSlots(type);
        this.hud.setStatus(`Bauen: ${this.buildController.pieceName}`);
        return;
      }
    }

    // Der Slot ist die Identitaet (doppelte Waffen erlaubt) - nicht die Art
    this.network?.sendSwitchSlot(index);
  };

  /**
   * Mausrad: zum naechsten belegten Slot.
   *
   * Die Slots kommen aus dem Schema (`player.weapons`), nicht aus einer festen
   * Waffenreihenfolge - leere Slots werden uebersprungen, doppelte Waffen sind
   * eigene Stationen.
   */
  public cycleWeapon = (direction: 1 | -1): void => {
    const network = this.network;
    const me = network?.state?.players.get(network.sessionId);
    if (!me || !me.weapons || me.weapons.length === 0) return;

    const count = me.weapons.length;
    const active = Number(me.activeSlot ?? 0);

    for (let step = 1; step <= count; step += 1) {
      const index = (((active + direction * step) % count) + count) % count;
      const slot = me.weapons[index];
      if (!slot || !slot.weaponId) continue;
      if (index === active) return;
      network?.sendSwitchSlot(index);
      return;
    }
  };

  public currentWeaponId(): WeaponId {
    const network = this.network;
    const me = network?.state?.players.get(network.sessionId ?? '');
    return me && isWeaponId(me.currentWeaponId) ? me.currentWeaponId : DEFAULT_WEAPON_ID;
  }

  public currentWeaponStats(): WeaponStats {
    return getWeaponStats(this.currentWeaponId());
  }

  /** Rucksack des eigenen Spielers (aus dem Zustand, sonst Standard). */
  public ownBackpack(): BackpackDefinition {
    const me = this.network?.state?.players.get(this.network.sessionId ?? '');
    return backpackDefinition(me?.backpackId ?? 'ammo_pack');
  }

  /** Bau-Reichweite inklusive Bau-Rucksack (+2 m). */
  public buildReach(): number {
    return BUILD_AIM_DISTANCE + this.ownBackpack().buildReachBonus;
  }

  /**
   * F-Taste: aktive Rucksack-Faehigkeit.
   *
   * Der Server entscheidet ueber Cooldown und Wirkung; der Client schickt nur
   * den Wunsch. Bauen liegt auf der rechten Maustaste und kommt F nie in die
   * Quere.
   */
  public useAbility = (): void => {
    const me = this.network?.state?.players.get(this.network.sessionId ?? '');
    if (!me || !me.alive) return;

    this.network?.sendAbility();
  };

  /**
   * Q-Taste: Spezialangriff des Charakters.
   *
   * Der Client schickt nur Ziel und Blickrichtung mit - Schaden, Radius und
   * Abklingzeit rechnet der Server (`server/skills/CharacterSkillSystem.ts`).
   */
  public useCharacterSkill = (): void => {
    const me = this.network?.state?.players.get(this.network.sessionId ?? '');
    if (!me || !me.alive) return;

    const skill = skillForPlayer(me);
    this.network?.sendCharacterSkill(this.characterSkillAim(skill.range));
  };

  /**
   * Zielhinweis fuer den Spezialangriff aus der Kamera.
   *
   * `x/y/z` ist der Punkt in Blickrichtung auf Reichweite (Ranger markiert
   * dort den Boden), `dx/dy/dz` die normierte Blickrichtung (Scout-Laser).
   */
  public characterSkillAim(range: number): {
    x: number;
    y: number;
    z: number;
    dx: number;
    dy: number;
    dz: number;
  } {
    const yaw = this.input?.yaw ?? 0;
    const pitch = this.input?.pitch ?? 0;
    const cos = Math.cos(pitch);
    const dx = -Math.sin(yaw) * cos;
    const dy = -Math.sin(pitch);
    const dz = -Math.cos(yaw) * cos;
    const originY = this.position.y + PLAYER.eyeHeight;

    return {
      x: this.position.x + dx * range,
      y: originY + dy * range,
      z: this.position.z + dz * range,
      dx,
      dy,
      dz,
    };
  }

  /** Schwierigkeit der KI durchschalten (Taste N). */
  public cycleDifficulty = (): void => {
    const next = nextDifficultyId(this.currentDifficulty());
    this.network?.sendSetDifficulty(next);
  };

  /**
   * Bot-Zahl live aendern (-/+).
   *
   * Der Server legt Bots nach oder nimmt sie heraus; die Zahl steht im
   * Zustand, damit auch Mitspieler sie sehen.
   */
  public changeBotCount = (delta: number): void => {
    const current = this.network?.state?.bots ?? 0;
    const next = Math.max(0, Math.min(24, current + delta));
    if (next === current) return;

    this.network?.sendSetBots(next);
    this.hud.setStatus(`Bots: ${next}`);
  };

  /** Endlosmodus umschalten (Taste T): kein Rundentimer, Karte bleibt stehen. */
  public toggleEndless = (): void => {
    const current = Boolean(this.network?.state?.endless);
    this.network?.sendSetEndless(!current);
    this.hud.setStatus(!current ? 'Endlosmodus an - kein Zeitlimit' : 'Rundentimer an');
  };

  /**
   * Freundschutz im Teammodus umschalten.
   *
   * Im FFA gibt es keine Teams - dort bleibt der Schalter gesperrt. Der
   * Server entscheidet, der Client schickt nur den Wunsch.
   */
  public toggleFriendlyFire = (): void => {
    if (this.network?.state?.gameMode !== 'team') return;
    const current = Boolean(this.network.state.friendlyFire);
    this.network.sendSetFriendlyFire(!current);
    this.hud.setStatus(
      !current
        ? 'Friendly Fire an - Teamkameraden nehmen Schaden'
        : 'Friendly Fire aus - Freundschutz aktiv'
    );
  };

  public currentDifficulty(): BotDifficultyId {
    const value = this.network?.state?.difficulty;
    return isBotDifficultyId(value) ? value : DEFAULT_DIFFICULTY;
  }

  /** Perspektive wechseln (Taste V). */
  public toggleView = (): void => {
    this.firstPerson = !this.firstPerson;
    this.scoped = false;
    this.hud.setScope(false);
    this.input?.setSensitivityScale(1);
    this.camera3d.reset();
    this.juice.reset();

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

  public applyRespawn(x: number, z: number, y?: number): void {
    // Plateau-Spawns tragen ihre Deckhoehe im Punkt. Ohne diesen Wert wuerde
    // die Kapsel auf der Gelaendehoehe unter dem Deck stehen und im Solid
    // feststecken - genau der "nach Respawn bewegt sich nichts"-Fehler.
    const groundY =
      typeof y === 'number' && Number.isFinite(y)
        ? y
        : this.terrain
          ? this.terrain.getHeightAt(x, z)
          : 0;
    this.position.set(x, groundY, z);
    this.velocityY = 0;
    this.grounded = true;
    this.swimming = false;
    this.launchTime = 0;
    this.launchX = 0;
    this.launchZ = 0;
    this.gliding = false;
    this.glideRearmAt = 0;
    this.padFlightUntil = 0;
    this.airbornePeakY = groundY;

    if (this.physics && this.character) {
      this.physics.setCharacterPosition(this.character, x, groundY + 0.05, z);
    }

    this.localEntity?.setLocalTransform(x, groundY, z, this.input?.yaw ?? 0);
    this.hud.hideDeath();
    this.hud.setHealth(PLAYER.maxHp);
  }

  /** Fertige Baender entsorgen (sie leben laenger als ihr Projektil). */
  public updateRibbons(delta: number): void {
    for (const ribbon of [...this.ribbons]) {
      if (ribbon.update(delta)) continue;
      this.ribbons.delete(ribbon);
      ribbon.dispose();
    }
  }

  public handleResize = (): void => {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.graphics.resize(window.innerWidth, window.innerHeight);
    this.compass.resize();
  };

  /** Winkel auf -PI..PI normieren (yaw springt sonst beim Uebergang). */
  public static wrapAngle(angle: number): number {
    return Math.atan2(Math.sin(angle), Math.cos(angle));
  }

  /** Botzahl aus der URL (?bots=0 fuer Tests ohne KI). */

  /**
   * Alles, was der Frame ins HUD schreibt (Punkte, Karten, Overlays).
   */
  public readonly ui = new GameUiBridge(this);

  public readonly weaponViewSync = new WeaponViewSync(this);

  public readonly localMovement = new LocalMovement(this);

  public readonly buildSync = new BuildSync(this);

  public readonly buildPlacement = new BuildPlacement(this);

  public readonly lootSync = new LootSync(this);

  public readonly worldSetup = new WorldSetup(this);

  private readonly roomFlow = new RoomFlow(this);
  private readonly localCombat = new LocalCombat(this);

}
