import * as THREE from 'three';

import { CAMERA, NETWORK, PLAYER, WORLD } from '@arena/shared/config/GameConfig';
import {
  GRID_HEIGHT,
  TURBO_BUILD_INTERVAL_MS,
  getPieceConfig,
  gridBase,
  gridCenter,
  groundLevelBase,
  isBuildPieceType,
  type BuildPieceType,
} from '@arena/shared/building/BuildingConfig';
import { capsuleInsidePiece } from '@arena/shared/building/BuildingMath';
import { PhysicsWorld, type CharacterHandle } from '@arena/shared/physics/PhysicsWorld';
import { explosionImpulseAt, EXPLOSION_FEEL } from '@arena/shared/physics/ExplosionImpulse';
import type { Player } from '@arena/shared/schema/GameState';
import type { GameState } from '@arena/shared/schema/GameState';
import { clampToArena } from '@arena/shared/utils/ArenaMath';
import { buildMapChests, buildMapPhysics } from '@arena/shared/map/MapGenerator';
import type { ArenaMap } from '@arena/shared/map/MapTemplates';
import { TerrainGenerator, pieceGroundHeight } from '@arena/shared/terrain/TerrainGenerator';
import { generateFoliage } from '@arena/shared/terrain/FoliageGenerator';
import {
  MOVEMENT,
  isInWater,
  moveSpeedFactor,
  swimVerticalSpeed,
} from '@arena/shared/movement/MovementConfig';
import { jumpPadAt, jumpPadLaunch } from '@arena/shared/movement/JumpPads';
import { canSprint, isExhausted, isHeavyWeapon } from '@arena/shared/movement/Endurance';
import {
  isValidMountSurface,
  isWeaponMounted,
  WEAPON_MOUNT,
  type WallProbe,
} from '@arena/shared/weapons/WeaponMount';
import { generateOpenWorld, type OpenWorld } from '@arena/shared/world/WorldGenerator';
import { FoliageBuilder } from '../graphics/FoliageBuilder.ts';
import { ChunkManager } from '../world/ChunkManager.ts';
import { BarrelView } from '../entities/BarrelView.ts';
import { CompassHUD, type CompassMarker } from '../ui/CompassHUD.ts';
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
  getBotDifficulty,
  isBotDifficultyId,
  nextDifficultyId,
  type BotDifficultyId,
} from '@arena/shared/ai/BotDifficulty';

import { PlayerEntity } from '../entities/PlayerEntity.ts';
import { ProjectileEntity } from '../entities/ProjectileEntity.ts';
import { LootEntity } from '../entities/LootEntity.ts';
import { ChestEntity } from '../entities/ChestEntity.ts';
import { RibbonTrail } from '../effects/RibbonTrail.ts';
import { VfxManager } from '../effects/VfxManager.ts';
import { AudioManager, LMG_LOW_AMMO } from '../audio/AudioManager.ts';
import { Hud, type ActionHint } from '../ui/Hud.ts';
import { MatchEndOverlay } from '../ui/MatchEndOverlay.ts';
import {
  JoinOverlay,
  loadSavedLook,
  loadSavedMode,
  type JoinSelection,
} from '../ui/JoinOverlay.ts';
import { WorldRenderer } from '../map/WorldRenderer.ts';
import { Minimap, type MinimapPlayer } from '../map/Minimap.ts';
import { DEFAULT_ENVIRONMENT, EnvironmentBuilder } from '../graphics/EnvironmentBuilder.ts';
import { RenderPipeline } from '../graphics/RenderPipeline.ts';
import { BuildController, type BuildTarget } from '../building/BuildController.ts';
import { BuildPreview } from '../building/BuildPreview.ts';
import { BuildingView } from '../building/BuildingView.ts';
import { WeaponAttachment } from '../weapons/WeaponAttachment.ts';
import { muzzleFlashColor, muzzleLightPeak } from '../weapons/WeaponMeshFactory.ts';
import { WeaponJuice } from '../weapons/WeaponJuice.ts';
import { LOOT, isWeaponUnlocked, rarityStyle, type LootRarity } from '@arena/shared/loot/LootTypes';
import {
  skillForPlayer,
  normalizeSkinConfig,
  type SkinConfig,
} from '@arena/shared/customization/SkinConfig';
import {
  backpackDefinition,
  hasActiveAbility,
  type BackpackDefinition,
} from '@arena/shared/customization/BackpackConfig';
import {
  FALL_DAMAGE,
  canOpenGlider,
  teamHasGliderCarrier,
} from '@arena/shared/customization/FallDamage';
import { BUILD_AIM_DISTANCE } from '@arena/shared/building/BuildSnapping';
import {
  SUPPORT_OVERLAP_TOLERANCE,
  findSupport,
  supportProbePoints,
  type SupportKind,
} from '@arena/shared/building/BuildSupport';
import {
  isFriendly,
  normalizeGameMode,
  normalizeTeamChoice,
  normalizeTeamId,
  teamCss,
  teamName,
  type GameModeId,
  type TeamChoice,
} from '@arena/shared/teams/TeamConfig';
import { CameraController } from './CameraController.ts';
import { InputController } from './InputController.ts';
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

/**
 * Ab dieser Strecke zieht das Schattenfenster dem Spieler nach.
 *
 * Die Schattenkarte ist statisch (`shadowMap.autoUpdate = false`) - sie wird
 * nur neu gebacken, wenn sich etwas geaendert hat. Ein Fenster von 155 m
 * Radius deckt 40 m Wanderung locker ab, deshalb ist ein Nachziehen selten.
 */
const SHADOW_FOCUS_STEP = 40;

/**
 * Taktrate fuer alles, was DOM oder 2D-Canvas kostet (12,5 Hz).
 *
 * Minimap, Kompass, Punkte-Liste, Munition und Aktionsleiste aendern sich
 * hoechstens ein paar Mal pro Sekunde. Bei 60 Hz waren das 60 Layout- und
 * Canvas-Durchlaeufe fuer Zahlen, die stillstanden.
 */
const HUD_INTERVAL = 0.08;

/** Klartext fuer die Ablehnungsgruende des Servers (Statuszeile). */
const BUILD_REJECTION_LABELS: Readonly<Record<string, string>> = {
  'kein-halt': 'kein Halt - erst Boden, Gelaende oder Bauteil darunter',
  'kein-platz': 'kein Platz - hier steht eine Figur',
  belegt: 'Feld belegt',
  ausserhalb: 'ausserhalb der Arena',
  limit: 'Bauteil-Limit erreicht',
  cooldown: 'zu schnell',
  'runde-beendet': 'Runde beendet',
  ungueltig: 'ungueltiges Feld',
  'unbekannter-typ': 'unbekanntes Bauteil',
};

/**
 * GameApp - Orchestrierung.
 *
 * Besitzt Szene, Kamera, Renderer, Entities und den Netzwerkmanager. Rechnet die
 * eigene Bewegung voraus (damit sich nichts schwammig anfuehlt) und uebernimmt
 * Lebenspunkte, Tod und Respawn ausschliesslich aus dem Serverzustand.
 */
export class GameApp {
  private readonly hud = new Hud();
  /** Siegerpodest zwischen zwei Runden (Top 3, 10 s) */
  private readonly matchOverlay = new MatchEndOverlay();
  /** Kompass-Leiste oben: Himmelsrichtungen, Mitspieler, Festungen */
  private readonly compass = new CompassHUD();
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  /** Renderer, EffectComposer (Bloom) und ACES-Tonemapping */
  private readonly graphics: RenderPipeline;
  /** Himmel, gebackene Environment-Map und Distanznebel */
  private readonly environment: EnvironmentBuilder;
  /** Richtung zur Sonne - wird beim Bau jeder neuen Karte gebraucht */
  private readonly sunDirection: THREE.Vector3;
  /** Welt-Renderer der aktuellen Karte (wird pro Runde neu gebaut) */
  private world: WorldRenderer | null = null;
  /** Generierte offene Welt der aktuellen Runde */
  private openWorld: OpenWorld | null = null;
  /** Landschaft der aktuellen Karte (Hoehenkarte fuer Mesh, Physik und Bauen) */
  private terrain: TerrainGenerator | null = null;
  /** Chunk-Loader: Gelaende, Heightfields, Wasser und Sprungpads */
  private chunks: ChunkManager | null = null;
  /** Explosiv-Faesser aus dem Server-Schema */
  private barrelsView: BarrelView | null = null;
  private foliageBuilder: FoliageBuilder | null = null;
  /** Karte, aus der Welt, Physik, Minimap und Loot-Positionen kommen */
  private map: ArenaMap | null = null;
  private worldSeed = -1;
  private readonly minimap = new Minimap();
  private readonly clock = new THREE.Clock();
  /** Mittelpunkt des aktuellen Schattenfensters (x, z) - NaN = noch nie gesetzt */
  private readonly shadowFocus = new THREE.Vector2(Number.NaN, Number.NaN);
  /** true = die statische Schattenkarte muss im naechsten Frame neu gebacken werden */
  private shadowDirty = true;
  /** Sammelzeit fuer den HUD-Takt (siehe HUD_INTERVAL) */
  private hudTick = 0;
  /** FPS-Messung: gezaehlte Frames und verstrichene Zeit */
  private fpsFrames = 0;
  private fpsTime = 0;
  /** Waffe in der Egoperspektive (haengt an der Kamera) */
  private readonly viewWeapon: WeaponAttachment;
  private firstPerson = true;

  private readonly buildingView: BuildingView;
  private readonly buildPreview: BuildPreview;
  private readonly buildController = new BuildController();
  /** Rechte Maustaste gehalten: Vorschau laeuft, Turbo-Bau baut nach */
  private buildHeld = false;
  /** Naechster Turbo-Bau (gehaltene rechte Maustaste) - performance.now() */
  private turboBuildAt = 0;
  /** Naechste Pruefung "stecke ich in einem Bauteil?" - performance.now() */
  private rescueCheckAt = 0;
  /** Shift waermt das Laufbuendel vor (Minigun) */
  private spinHeld = false;

  private network: NetworkManager | null = null;
  /** Startmenue mit Name, Charakter und Lobby-Browser */
  private joinOverlay: JoinOverlay | null = null;
  /** Wird aufgeloest, wenn der aktuelle Raum endet ("Raum verlassen", Abbruch) */
  private endSession: (() => void) | null = null;
  /** `?name=` springt nur beim ersten Durchlauf direkt in einen Raum */
  private urlQuickStartUsed = false;
  private input: InputController | null = null;

  private readonly entities = new Map<string, PlayerEntity>();
  private readonly projectiles = new Map<string, ProjectileEntity>();
  /** Schusszaehler je Schuetze fuer den hellen MG-Tracer (jeder 3. Schuss) */
  private readonly lmgShotCounters = new Map<string, number>();
  /** Loot-Items und Truhen aus dem Serverzustand */
  private readonly lootEntities = new Map<string, LootEntity>();
  private readonly chestEntities = new Map<string, ChestEntity>();
  private lootTime = 0;
  /** Naechste geschlossene Truhe in Reichweite (fuer [E]) */
  private nearestChestId: string | null = null;
  /** Waffe am Boden in Reichweite, waehrend die Slots voll sind (fuer [G]/[E]) */
  private nearestWeaponLootId: string | null = null;
  /** 3D-Baender (Tracer, Kondensstreifen) - leben nach dem Projektil weiter */
  private readonly ribbons = new Set<RibbonTrail>();
  private readonly vfx: VfxManager;
  /** Rueckstoss, Druckwellen-Wackeln, FOV-Punch */
  private readonly camera3d: CameraController;
  /** Physische Wucht des Waffenmodells in der Hand */
  private readonly juice: WeaponJuice;
  /** Drehwinkel und -tempo des Minigun-Laufbuendels */
  private spinAngle = 0;
  private spinSpeed = 0;
  private scoped = false;
  /** Liege-Stellung (Taste C) - der Server spiegelt sie ins Schema */
  private isProne = false;
  /** Stuetzt die aktuelle Waffe gerade auf? (Client-Messung fuer HUD/Optik) */
  private weaponMounted = false;
  /** Nach dem Aufstehen kurz gesperrt, damit Leertaste nicht sofort springt */
  private jumpBlockedUntil = 0;
  /** Leertaste war beim Aufstehen noch gehalten - erst loslassen, dann springen */
  private jumpLocked = false;
  private readonly audio = new AudioManager();
  private wasOverheated = false;
  private wasReloading = false;
  private lastWeaponId: WeaponId | null = null;
  private lastYaw = 0;
  private lastPitch = 0;
  /** 0 = steht, 1 = laeuft - fuer das Wippen der Waffe */
  private moveSpeedRatio = 0;

  private localEntity: PlayerEntity | null = null;

  /**
   * Modus- und Team-Wahl aus dem Startmenue.
   *
   * Der Raum entscheidet, welcher Modus gilt - die Wahl gilt nur, wenn dieser
   * Client den Raum erstellt. Weicht sie ab, sagt `announceRoomMode()` es
   * einmal deutlich.
   */
  private joinChoice: { gameMode: GameModeId; team: TeamChoice } | null = null;
  private joinNoticeShown = false;
  private readonly position = new THREE.Vector3();

  private physics: PhysicsWorld | null = null;
  private character: CharacterHandle | null = null;
  private readonly pieceBodies = new Map<string, ReturnType<PhysicsWorld['addBuildingPiece']>>();

  private velocityY = 0;
  private grounded = true;
  /** Schwimmzustand - unter Wasser laeuft die Figur langsamer */
  private swimming = false;
  /** Nach einem Sprungpad: waagerechter Schub und reduzierte Schwerkraft */
  private launchX = 0;
  private launchZ = 0;
  private launchTime = 0;
  /** Wegstoss einer Explosion (Rocket-Jump) */
  private knockX = 0;
  private knockZ = 0;
  private knockTime = 0;
  private padCooldownAt = 0;
  /** Bis wann der Sprungpad-Flug als "Pad" gemeldet wird (Fallschutz) */
  private padFlightUntil = 0;
  /** Gleitschirm offen? (nur Paragleiter) */
  private gliding = false;
  /** Nach der Landung: so lange bleibt der Schirm zu (ms, performance.now) */
  private glideRearmAt = 0;
  /** Hoechster Punkt seit dem Verlassen des Bodens (fuer die 3,5-m-Regel) */
  private airbornePeakY = 0;
  /** Letzter Schuss je Waffe - sonst blockiert die Sniper den Raketenstart */
  private readonly lastShotAt = new Map<WeaponId, number>();
  private sendAccumulator = 0;
  private wasLocked = false;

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
      onInteract: this.interact,
      onDropWeapon: this.dropWeapon,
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
      onLeaveRoom: () => this.leaveCurrentRoom(),
    });
    this.hud.setHealth(PLAYER.maxHp);

    this.animate();

    this.network = new NetworkManager(GameApp.resolveServerUrl());

    // Startmenue: Name, Charakter und Raum-Wahl (laufende Raeume oder eigener
    // Raum). `?name=` springt beim ersten Durchlauf direkt hinein.
    this.joinOverlay = new JoinOverlay({
      initialLook: GameApp.resolveLook(loadSavedLook()),
      initialGameMode: GameApp.resolveGameMode(),
      initialTeam: GameApp.resolveTeam(),
      getAvailableRooms: () => this.network?.getAvailableRooms() ?? Promise.resolve([]),
    });

    await this.playLoop();
  }

  // --- Lobby und Raumsitzung ---------------------------------------------

  /**
   * Startmenue -> Raum -> zurueck ins Startmenue.
   *
   * Der Zyklus laeuft, bis der Browser die Seite schliesst: "Raum verlassen"
   * im HUD trennt die Verbindung sauber, danach steht wieder der Lobby-Browser.
   * Auch ein Abbruch durch den Server landet hier - kein toter Bildschirm.
   */
  private async playLoop(): Promise<void> {
    for (;;) {
      const selection = await this.chooseRoom();
      if (!selection) return;

      const joined = await this.enterRoom(selection);
      if (!joined) continue;

      // Warten, bis der Raum endet: "Raum verlassen", Verbindungsabbruch oder
      // ein Fehler - `onLeave` loest in allen Faellen dieselbe Anzeige aus.
      await new Promise<void>((resolve) => {
        this.endSession = resolve;
      });
      this.endSession = null;

      this.prepareLobby();
    }
  }

  /** Auf die Wahl im Startmenue warten (beim ersten Mal ggf. der URL-Schnellstart). */
  private async chooseRoom(): Promise<JoinSelection | null> {
    const urlName = new URLSearchParams(window.location.search).get('name');

    if (urlName && urlName.trim().length > 0 && !this.urlQuickStartUsed) {
      this.urlQuickStartUsed = true;
      const savedMode = loadSavedMode();
      return {
        name: urlName.trim().slice(0, 16),
        ...GameApp.resolveLook(loadSavedLook()),
        gameMode: GameApp.resolveGameMode() ?? savedMode.gameMode,
        team: GameApp.resolveTeam() ?? savedMode.team,
        room: { kind: 'quick' },
      };
    }

    this.joinOverlay?.show();
    return (await this.joinOverlay?.waitForSelection()) ?? null;
  }

  /**
   * Raum betreten: Schnellstart, gelisteter Raum oder eigener Raum.
   *
   * Schlaegt der Beitritt fehl (falsches Passwort, Server weg), steht die
   * Meldung im Startmenue - das Menue bleibt offen, ein neuer Versuch ist
   * jederzeit moeglich.
   */
  private async enterRoom(selection: JoinSelection): Promise<boolean> {
    const network = this.network;
    if (!network) return false;

    const common = {
      name: selection.name,
      difficulty: GameApp.resolveDifficulty(),
      bots: GameApp.resolveBotCount(),
      unlockAll: GameApp.resolveUnlockAll(),
      seed: GameApp.resolveSeed(),
      endless: GameApp.resolveEndless(),
      skinId: selection.skinId,
      accentColor: selection.accentColor,
      backpackId: selection.backpackId,
      team: selection.team,
    };

    try {
      if (selection.room.kind === 'create') {
        // Eigener Raum: Name, Modus, Rundenart, Friendly Fire und Passwort
        await network.createRoom({
          ...common,
          roomName: selection.room.roomName,
          gameMode: selection.room.gameMode,
          endless: selection.room.endless || GameApp.resolveEndless() === true,
          friendlyFire: selection.room.friendlyFire,
          password: selection.room.password,
        });
      } else if (selection.room.kind === 'join') {
        // Gelisteter Raum - ein Passwort geht nur mit, wenn eines noetig ist
        await network.joinRoom(selection.room.roomId, {
          ...common,
          gameMode: selection.gameMode,
          password: selection.room.password,
        });
      } else {
        // Schnellstart: findet einen offenen Raum oder oeffnet einen
        await network.connect(
          selection.name,
          GameApp.resolveDifficulty(),
          GameApp.resolveBotCount(),
          GameApp.resolveUnlockAll(),
          GameApp.resolveSeed(),
          GameApp.resolveEndless(),
          {
            skinId: selection.skinId,
            accentColor: selection.accentColor,
            backpackId: selection.backpackId,
          },
          {
            gameMode: selection.gameMode,
            team: selection.team,
          }
        );
      }
    } catch (error) {
      console.error('Verbindung fehlgeschlagen:', error);
      this.hud.setConnected(false);
      this.hud.setStatus('Verbindung fehlgeschlagen');
      this.joinOverlay?.show();
      this.joinOverlay?.showError(GameApp.joinErrorMessage(error));
      return false;
    }

    this.joinOverlay?.hide();

    // Eigene Wahl merken: der Raum kann bereits mit einem anderen Modus laufen.
    this.joinChoice = { gameMode: selection.gameMode, team: selection.team };
    this.joinNoticeShown = false;
    // Der vorige Raum hatte seine eigene Karte - auch bei gleichem Seed wird
    // die Welt neu aufgebaut (`ensureWorld`).
    this.worldSeed = -1;

    this.hud.setConnected(true);
    this.hud.setStatus('bereit - First Person (V wechselt)');

    // `?bots=` wirkt auch beim Beitritt in einen bestehenden Raum: der Server
    // legt fehlende Bots nach bzw. nimmt ueberzaehlige heraus.
    const requestedBots = GameApp.resolveBotCount();
    if (requestedBots !== undefined) network.sendSetBots(requestedBots);

    // `?endless=1` wirkt auch beim Beitritt in einen bestehenden Raum
    if (GameApp.resolveEndless()) network.sendSetEndless(true);

    this.hookRoom();
    return true;
  }

  /**
   * Nach dem Verlassen eines Raums: zurueck ins Startmenue.
   *
   * Die alte Welt bleibt als Standbild hinter dem Menue stehen; der naechste
   * Raum baut ueber seinen Welt-Seed alles neu auf (`worldSeed = -1`).
   */
  private prepareLobby(): void {
    this.matchOverlay.hide();
    this.hud.hideDeath();
    this.hud.hideOverlay();
    this.hud.setConnected(false);
    this.hud.setStatus('nicht verbunden');
    this.worldSeed = -1;
    this.joinOverlay?.show();
  }

  /**
   * "Raum verlassen" im HUD: Verbindung sauber trennen.
   *
   * `leave(true)` meldet den Abschied an den Server (kein Reconnect-Fenster);
   * die Ankunft im Startmenue erledigt `onLeave` -> `playLoop`.
   */
  private leaveCurrentRoom(): void {
    if (!this.network?.connected) return;
    this.hud.setStatus('Raum wird verlassen ...');
    // Maus freigeben, damit das Startmenue bedienbar ist
    if (document.pointerLockElement) document.exitPointerLock();
    this.network.disconnect();
  }

  /** Lesbare Meldung fuer ein abgelehntes Passwort bzw. einen Join-Fehler. */
  private static joinErrorMessage(error: unknown): string {
    const code = (error as { code?: number } | null)?.code;
    const message = (error as { message?: string } | null)?.message ?? '';

    if (code === 4001 || /passwort/i.test(message)) {
      return 'Passwort falsch - bitte erneut versuchen.';
    }
    if (/full|maxClients|invalid_room_id/i.test(message)) {
      return 'Der Raum ist voll oder existiert nicht mehr.';
    }
    if (/ECONNREFUSED|Failed to fetch|NetworkError|network/i.test(message)) {
      return `Server nicht erreichbar - läuft Colyseus auf Port ${NETWORK.port}?`;
    }
    return message.length > 0 ? message : 'Beitritt fehlgeschlagen.';
  }

  /**
   * Alle Server-Nachrichten anhaengen.
   *
   * Laeuft nach jedem Beitritt erneut: die Handler haengen am Raum-Objekt im
   * `NetworkManager`, und nach "Raum verlassen" ist das ein neues.
   */
  private hookRoom(): void {
    const network = this.network;
    if (!network) return;

    network.onHit((message) => {
      const ownId = this.network?.sessionId;

      // Hitmarker: nur wenn der Treffer von uns kommt
      if (message.byId === ownId && message.id !== ownId) {
        this.hud.showHitmarker(false);
        this.audio.hit(false);
      }

      if (message.id !== ownId) return;
      this.hud.setHealth(message.hp);
      if (typeof message.shield === 'number') this.hud.setShield(message.shield);
      this.hud.flashDamage();
      // Bei einer Ursache (Sturz, Fass) steht der Klartext ohne "von"
      const hitByPlayer =
        message.byId.length > 0 && message.byId !== message.id;
      this.hud.setStatus(
        hitByPlayer ? `getroffen von ${message.byName}` : message.byName
      );

      // Treffer-Zucken an der Figur (in der Egoansicht unsichtbar, aber fuer
      // Mitspieler und die Aussenansicht wichtig)
      this.entities.get(message.id)?.flinch();
    });

    network.onEliminated((message) => {
      // Nie "Unbekannt": fehlt der Name (alter Server), steht die Ursache da
      const killer =
        message.byName && message.byName.trim().length > 0 && message.byName !== 'Unbekannt'
          ? message.byName
          : 'Umweltschaden';
      const byBot = killer.startsWith('[BOT]');
      this.hud.pushKill(killer, message.name, byBot || message.name.startsWith('[BOT]'));

      // Eigener Abschuss: roter Hitmarker
      if (message.byId === this.network?.sessionId && message.id !== this.network?.sessionId) {
        this.hud.showHitmarker(true);
        this.audio.hit(true);
      }

      if (message.id === this.network?.sessionId) {
        // Bei einer Umwelt-Ursache steht dort "Fallschaden" statt "von Fallschaden"
        const killedByPlayer =
          message.byId.length > 0 && message.byId !== message.id;
        this.hud.setStatus(
          killedByPlayer ? `eliminiert von ${killer}` : killer
        );
        this.hud.showDeath(message.respawnIn);
      } else {
        this.hud.setStatus(`${message.name} wurde von ${killer} eliminiert`);
      }
    });

    network.onRespawned((message) => {
      if (message.id !== this.network?.sessionId) return;
      this.applyRespawn(message.x, message.z, message.y);
      this.hud.setStatus('wieder im Spiel');
    });

    // Siegerehrung: Podest mit Top 3 und Countdown bis zur neuen Welt
    network.onMatchEnded((message) => {
      this.matchOverlay.show(message);
      this.hud.setStatus(
        `${message.winnerTitle || `${message.winner.name} gewinnt`} · ${message.winner.kills}/${
          message.target
        } - neue Welt in ${Math.round(message.durationMs / 1000)} s`
      );
    });

    // Nach dem Reset: neue Welt, Punkte und HP zurueck
    network.onMatchStarted((message) => {
      this.matchOverlay.hide();
      this.hud.hideDeath();
      this.hud.setStatus(`Neue Welt wird geladen · Runde ${message.round}`);
    });

    network.onLeave(() => {
      this.hud.setConnected(false);
      this.hud.setStatus('Verbindung getrennt');
      // Zurueck ins Startmenue: `playLoop` baut nach dieser Meldung den
      // Lobby-Browser auf. Der Raum hat uns verlassen ("Raum verlassen",
      // Server zu, Kick) - in allen Faellen derselbe Weg.
      this.endSession?.();
    });

    network.onBuildRejected((message) => {
      const label = BUILD_REJECTION_LABELS[message.reason] ?? message.reason;
      this.hud.setStatus(`Bauen abgelehnt: ${label}`);
    });

    network.onExplosion((message) => {
      const distance = Math.hypot(
        message.x - this.position.x,
        message.y - (this.position.y + PLAYER.eyeHeight),
        message.z - this.position.z
      );

      this.camera3d.onExplosion(distance);
      this.vfx.explosion(new THREE.Vector3(message.x, message.y, message.z), message.radius);
      // Explosionen sind auf der Minimap ein dicker Ring
      this.minimap.addPing(message.x, message.z, true);

      // Eigener Wegstoss: Rakete vor die Fuesse = Rocket-Jump.
      this.applyExplosionImpulse(message.x, message.y, message.z, message.radius);
    });

    network.onProjectileImpact((message) => {
      const point = new THREE.Vector3(message.x, message.y, message.z);

      // Decals, Truemmer und Staub an Bauteilen, Kisten und Boden
      this.vfx.impact(
        point,
        new THREE.Vector3(message.nx ?? 0, message.ny ?? 0, message.nz ?? 0).normalize(),
        message.kind
      );

      // Sniper: Strahl vom Lauf bis zum Einschlag
      if (message.weaponId === 'sniper') {
        const shooter = this.network?.state?.players.get(message.byId);
        if (shooter) {
          this.vfx.beam(
            new THREE.Vector3(shooter.x, shooter.y + PLAYER.eyeHeight, shooter.z),
            point
          );
        }
      }
    });

    network.onDifficultyChanged((message) => {
      this.hud.setDifficulty(message.name);
      this.hud.setStatus(`KI-Schwierigkeit: ${message.name}`);
    });

    network.onBotsChanged((message) => {
      this.hud.setStatus(`${message.count} Bots im Spiel`);
    });

    network.onRoundModeChanged((message) => {
      this.hud.setStatus(
        message.endless ? 'Endlosmodus: kein Zeitlimit' : 'Rundentimer läuft wieder'
      );
    });

    network.onFriendlyFireChanged((message) => {
      this.hud.setStatus(
        message.friendlyFire
          ? 'Friendly Fire an - Teamkameraden nehmen Schaden'
          : 'Friendly Fire aus - Freundschutz aktiv'
      );
    });

    network.onDryFire((message) => {
      this.audio.dryFire();
      this.hud.showNoAmmo();
      this.hud.setStatus(`${getWeaponStats(message.weaponId).name}: KEINE MUNITION!`);
    });

    network.onWeaponAutoSwitched((message) => {
      this.hud.setStatus(`Keine Munition - gewechselt zu ${getWeaponStats(message.weaponId).name}`);
    });

    // Neue Runde: die Welt baut sich im naechsten Frame ueber den neuen Seed neu auf
    network.onRoundStarted((message) => {
      this.matchOverlay.hide();
      this.hud.hideDeath();
      this.hud.setStatus(`Neue Karte · Runde ${message.round}`);
    });

    // Mechanik der Mitspieler: Schlitten, Pumpe, Muendungsfeuer
    network.onWeaponFired((message) => {
      // Schuss-Ping auf der Minimap - fuer alle, auch fuer den eigenen Schuss
      const shooter = this.network?.state?.players.get(message.id);
      if (shooter) this.minimap.addPing(shooter.x, shooter.z);

      if (message.id === this.network?.sessionId) return;

      const entity = this.entities.get(message.id);
      if (!entity) return;

      entity.weapon.onShot();
      if (getWeaponStats(message.weaponId).melee) return;
      const point = entity.weapon.muzzleWorldPosition(new THREE.Vector3());

      if (message.weaponId === 'lmg') {
        const direction = new THREE.Vector3(0, 0, -1).applyQuaternion(entity.group.quaternion);
        this.vfx.lmgMuzzleBlast(point, direction);
        return;
      }

      this.vfx.muzzleFlash(
        point,
        muzzleFlashColor(message.weaponId),
        muzzleLightPeak(message.weaponId)
      );
    });

    // Loot aufgehoben: Benachrichtigung und Ton
    network.onLootPicked((message) => {
      const style = rarityStyle((message.rarity as LootRarity) ?? 'common');
      this.audio.pickup((message.rarity as LootRarity) ?? 'common');

      if (message.playerId === this.network?.sessionId) {
        this.hud.showPickup(message.label, style.css);
        this.hud.setStatus(`${message.label} aufgenommen`);
      }
    });

    network.onChestOpened(() => {
      this.audio.chestOpen();
    });

    network.onWeaponLocked((message) => {
      this.hud.setStatus(
        `${getWeaponStats(message.weaponId).name}: nicht freigeschaltet - Loot-Kiste öffnen`
      );
    });

    // [G] Waffe ablegen: Bestaetigung und Ton
    network.onWeaponDropped((message) => {
      this.audio.pickup('common');
      this.hud.showPickup(
        `${getWeaponStats(message.weaponId).name} abgelegt`,
        '#9ca3af'
      );
      this.hud.setStatus(`Waffe abgelegt (${message.ammo} Schuss im Magazin)`);
    });

    network.onWeaponDropDenied(() => {
      this.hud.setStatus('Die Spitzhacke bleibt im Gepäck');
    });

    // [E] an einer Waffe mit vollen Slots: getauscht
    network.onWeaponSwapped((message) => {
      this.audio.pickup('rare');
      this.hud.showPickup(
        `${getWeaponStats(message.weaponId).name} getauscht`,
        '#38bdf8'
      );
    });

    // --- Rucksack: Heilung, Fallschaden, Team-Pakete --------------------
    network.onHeal((message) => {
      const ownId = this.network?.sessionId;
      // Die passive Sani-Heilung tickt dreimal pro Sekunde - dafuer kein
      // Dauerfeuer an Ringen und Toasts, nur die echte Heilung zeigt VFX.
      const entity = message.passive ? undefined : this.entities.get(message.id);

      if (entity) {
        this.vfx.healPulse(
          new THREE.Vector3(entity.group.position.x, entity.group.position.y + 1, entity.group.position.z)
        );
      }

      if (message.id !== ownId) return;

      this.hud.setHealth(message.hp);
      // Die langsame Selbstheilung des Sanis laeuft sonst als Dauer-Toast
      if (!message.passive) {
        this.hud.showPickup(`+${Math.round(message.amount)} HP`, '#5dffa8');
      }
    });

    network.onFallDamage((message) => {
      if (message.id !== this.network?.sessionId) return;

      this.hud.setStatus(
        `Sturz aus ${message.fallDistance.toFixed(1)} m: ${message.damage} Schaden`
      );
      this.hud.flashDamage();
      this.camera3d.onExplosion(1.5);
    });

    network.onFallLanded((message) => {
      if (message.id !== this.network?.sessionId) return;
      if (message.exempt === 'glider') this.hud.setStatus('Sanft gelandet - Gleitschirm');
    });

    network.onMedicHeal((message) => {
      const from = this.network?.state?.players.get(message.fromId);
      const to = this.network?.state?.players.get(message.toId);
      if (!from || !to) return;

      this.vfx.medicBeam(
        new THREE.Vector3(from.x, from.y + 1.2, from.z),
        new THREE.Vector3(to.x, to.y + 1, to.z)
      );
      this.vfx.healPulse(new THREE.Vector3(to.x, to.y + 1, to.z));
    });

    network.onTeamPackPicked((message) => {
      if (message.playerId !== this.network?.sessionId) return;
      this.hud.showPickup(message.label, message.kind === 'ammo' ? '#ffb347' : '#7dff9a');
      this.hud.setStatus(`${message.label} aufgenommen`);
    });

    network.onAbilityUsed((message) => {
      if (message.id !== this.network?.sessionId) return;
      this.hud.setStatus(`${message.label} eingesetzt`);
    });

    network.onAbilityDenied((message) => {
      if (message.reason === 'cooldown') {
        const seconds = Math.ceil((message.remainingMs ?? 0) / 1000);
        this.hud.setStatus(`Rucksack-Faehigkeit bereit in ${seconds} s`);
      } else {
        this.hud.setStatus(`${message.label ?? 'Dieser Rucksack'}: nur passiv - Leertaste im Fall`);
      }
    });

    // --- Spezialangriff (Q) ------------------------------------------------
    // Ein Ereignis traegt Markierung, Einschlag, Strahl und Treffer. VFX,
    // Kamera-Shake und Audio haengen allein daran.
    network.onCharacterSkill((message) => {
      const from = new THREE.Vector3(message.x, message.y, message.z);
      const to = new THREE.Vector3(message.tx, message.ty, message.tz);
      // Wirkung am Ziel und Laerm am Werfer sind zwei verschiedene Distanzen
      const distance = this.camera.position.distanceTo(to);
      const sourceDistance = this.camera.position.distanceTo(from);

      switch (message.type) {
        case 'tactical_air_strike': {
          if (message.stage === 'warn') {
            const warning = Math.max(0.25, (message.warningMs || 800) / 1000);
            this.vfx.airStrikeWarning(to, message.radius, warning);
            this.audio.skillWarning(sourceDistance);
            this.minimap.addPing(to.x, to.z, true);
            return;
          }
          if (message.stage !== 'impact') return;

          const index = message.impactIndex ?? 1;
          this.vfx.airStrikeImpact(to, message.radius, index);
          this.audio.skillAirStrike(distance, index);
          this.minimap.addPing(to.x, to.z, true);

          // Abgestufter Shake: je naeher am Einschlag, desto mehr Wucht
          const strength = Math.max(0, 1 - distance / 30);
          this.camera3d.addShake(0.5 + strength * 0.55);
          this.camera3d.quakeCamera(0.2 + strength * 0.5, 0.32);
          this.applyExplosionImpulse(message.x, message.y, message.z, message.radius + 1.5);
          return;
        }

        case 'seismic_slam': {
          this.vfx.seismicSlam(to, message.radius);
          this.audio.skillSlam(distance);
          this.minimap.addPing(to.x, to.z, true);

          const strength = Math.max(0, 1 - distance / (message.radius * 2.2));
          if (strength > 0) {
            this.camera3d.addShake(0.55 * strength);
            this.camera3d.quakeCamera(0.35 + strength * 0.65, 0.9);
          }

          // Wer in der Welle steht, fliegt - der Werfer selbst nicht.
          if (message.byId !== this.network?.sessionId) {
            this.applyExplosionImpulse(
              to.x,
              to.y,
              to.z,
              message.radius,
              EXPLOSION_FEEL.rocketPlayer * 1.6
            );
          }
          return;
        }

        case 'neon_shuriken_fan': {
          if (message.stage === 'cast') {
            const rays =
              message.rays ??
              (typeof message.dx === 'number'
                ? [{ x: message.dx, y: message.dy ?? 0, z: message.dz ?? 0 }]
                : []);
            this.vfx.shurikenCast(from, rays);
            this.audio.skillShuriken(sourceDistance);
            this.camera3d.addShake(0.12);
            return;
          }
          if (message.stage !== 'hit') return;
          this.vfx.shurikenHit(from);
          this.audio.skillShurikenHit(distance);
          return;
        }

        case 'emp_laser': {
          this.vfx.empBeam(from, to);
          this.audio.skillEmp(sourceDistance);
          this.camera3d.addShake(0.18);

          // Leuchtende Marker: nur das eigene Team sieht die getroffenen Gegner
          const me = this.network?.state?.players.get(this.network?.sessionId ?? '');
          const myTeam = normalizeTeamId(me?.team);
          const teamWide = message.team !== 'none';
          if (teamWide && myTeam !== message.team) return;

          for (const hit of message.hits ?? []) {
            if (!hit.markedUntil) continue;
            const seconds = Math.max(0.2, (hit.markedUntil - Date.now()) / 1000);
            // Das Ziel bewegt sich weiter - der Marker laeuft mit
            const target = this.network?.state?.players.get(hit.id);
            this.vfx.revealMarker(
              new THREE.Vector3(hit.x, hit.y, hit.z),
              seconds,
              target
                ? () =>
                    target.alive
                      ? new THREE.Vector3(target.x, target.y, target.z)
                      : null
                : undefined
            );
          }
          return;
        }

        default:
          return;
      }
    });

    network.onCharacterSkillDenied((message) => {
      if (message.reason === 'cooldown') {
        const seconds = Math.ceil((message.remainingMs ?? 0) / 1000);
        this.hud.setStatus(`${message.label ?? 'Spezialangriff'} bereit in ${seconds} s`);
      } else if (message.reason === 'ended') {
        this.hud.setStatus('Spezialangriff erst in der naechsten Runde');
      }
    });
  }

  // --- Hauptschleife ------------------------------------------------------
  private animate = (): void => {
    requestAnimationFrame(this.animate);

    const delta = Math.min(this.clock.getDelta(), 0.05);
    this.update(delta);
    // Durch die Nachbearbeitung: RenderPass -> Bloom -> OutputPass (ACES)
    this.graphics.beginFrame();
    this.graphics.render(this.scene, this.camera);
    this.measureFps(delta);
  };

  /**
   * Kleine FPS-Anzeige oben links.
   *
   * Gezaehlt wird alle 0,5 s - ein Wert pro Frame wuerde selbst wieder DOM
   * schreiben. Die Draw-Calls kommen aus `renderer.info` und zeigen direkt,
   * ob das Verschmelzen der Bauwerke gewirkt hat.
   */
  private measureFps(delta: number): void {
    this.fpsFrames += 1;
    this.fpsTime += delta;
    if (this.fpsTime < 0.5) return;

    this.hud.setFps(this.fpsFrames / this.fpsTime, this.graphics.drawCalls);
    this.fpsFrames = 0;
    this.fpsTime = 0;
  }

  private update(delta: number): void {
    const state = this.network?.state;
    if (!state || !this.network) return;

    // Der Zustand kann in den ersten Frames noch unvollstaendig sein.
    if (!state.players || !state.projectiles) return;

    // Neue Welt (erster Frame oder Runden-Reset): Welt, Physik und Minimap
    // `worldSeed` ist die aktuelle Quelle; `mapSeed` bleibt als Altname lesbar.
    this.ensureWorld(state.worldSeed || state.mapSeed);

    const ownId = this.network.sessionId;
    const ownTeam = normalizeTeamId(state.players.get(ownId)?.team);
    const players: Player[] = [];

    // Laeuft der Raum anders als gewaehlt, einmal deutlich sagen.
    this.announceRoomMode(state);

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
    this.hudTick += delta;
    const hudDue = this.hudTick >= HUD_INTERVAL;
    if (hudDue) this.hudTick = 0;

    if (hudDue) {
      this.hud.setScoreboard(players, ownId);
      this.hud.setDifficulty(getBotDifficulty(this.currentDifficulty()).name);
      this.hud.setTeamScore(
        state.gameMode === 'team' ? 'team' : 'ffa',
        state.blueScore ?? 0,
        state.redScore ?? 0
      );
      this.hud.setDebugState({
        bots: state.bots ?? 0,
        endless: Boolean(state.endless),
        friendlyFire: Boolean(state.friendlyFire),
        teamMode: state.gameMode === 'team',
      });

      // Sichheitsnetz: laeuft die Phase wieder, darf das Podest nicht stehen bleiben
      if (state.matchPhase !== 'ended' && this.matchOverlay.visible) this.matchOverlay.hide();

      const me = state.players.get(ownId);
      if (me) {
        this.updateBackpackHud(me);
        this.updateSkillHud(me);
        // Eigenes Status-Badge: "Im hohen Gras getarnt"
        this.hud.setStealth(me.concealed === true);
        // Ausdauer-Balken direkt unter den Lebenspunkten
        this.hud.setEndurance(me.endurance ?? 100);
      }
    }
    this.updateWeaponHud(hudDue);
    this.updateScope();
    this.updateMountState();
    if (hudDue) this.updateActionBar();
    this.updateTrigger(delta);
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
    this.updateBuilding(state, delta);
    this.updateTurboBuild();
    this.updateLoot(state, delta);
    this.updateChests(state, delta);
    this.updateInteractHint();
    this.updateLocalMovement(delta);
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
    this.updateShadowFocus();
    if (hudDue) {
      this.updateMinimap(state);
      this.updateCompass(state);
    }
    this.updateOverlayState();
    this.sendState(delta);
  }

  /**
   * Schattenfenster nachziehen und die statische Schattenkarte erneuern.
   *
   * `renderer.shadowMap.autoUpdate` ist aus: die Schattenkarte wird nicht mehr
   * in jedem Frame gezeichnet, sondern nur, wenn sich die Welt geaendert hat -
   * neue Karte, gebautes oder zerstoertes Bauteil, geladener Chunk (`shadowDirty`)
   * oder wenn das Fenster dem Spieler nachwandert.
   */
  private updateShadowFocus(): void {
    const world = this.world;
    if (!world) return;

    const dx = this.position.x - this.shadowFocus.x;
    const dz = this.position.z - this.shadowFocus.y;
    if (!Number.isFinite(dx) || dx * dx + dz * dz > SHADOW_FOCUS_STEP * SHADOW_FOCUS_STEP) {
      world.setShadowFocus(this.position.x, this.position.z);
      this.shadowFocus.set(this.position.x, this.position.z);
      this.shadowDirty = true;
    }

    if (this.shadowDirty) {
      this.graphics.refreshShadows();
      this.shadowDirty = false;
    }
  }

  // --- Karte --------------------------------------------------------------

  /**
   * Baut die Welt auf, wenn der Server einen neuen Welt-Seed meldet.
   *
   * Der Seed steht im Zustand - dadurch klappt es auch, wenn das Ereignis
   * `round-started` verloren geht. Ein neuer Seed bedeutet immer eine
   * vollstaendig neu generierte Open World (Terrain, Festungen, Truhen,
   * Pflanzen, Chunks, Minimap).
   */
  private ensureWorld(seed: number): void {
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
  private applyWorld(world: OpenWorld): void {
    this.world?.dispose();
    this.foliageBuilder?.dispose();
    this.chunks?.dispose();
    this.barrelsView?.dispose();

    const map: ArenaMap = world.map;
    this.openWorld = world;
    this.map = map;
    // Landschaft zuerst: Welt, Physik, Pflanzen und Bau-Vorschau brauchen
    // dieselben Hoehen (identisch zum Server, gleicher Seed).
    this.terrain = world.terrain;

    this.world = new WorldRenderer(this.scene, this.sunDirection, this.terrain);
    this.world.build(map);
    this.minimap.setMap(map);

    // Neue Welt, neues Schattenfenster: beim naechsten Frame einmal backen
    this.shadowFocus.set(Number.NaN, Number.NaN);
    this.shadowDirty = true;

    // Alte Collider haengen an der alten Welt - Liste leeren, nicht einzeln loeschen
    this.pieceBodies.clear();
    this.physics?.dispose();
    this.physics = new PhysicsWorld();
    // Landschaft kommt pro Chunk (ChunkManager), Gebaeude/Truhen global.
    buildMapPhysics(this.physics, map, this.terrain, false);
    buildMapChests(this.physics, map);

    // Chunks: Gelaende-Meshes, Rapier-Heightfields, Wasser und Sprungpads
    this.chunks = new ChunkManager(this.scene, map, this.terrain, this.physics, world.jumpPads);

    // Explosiv-Faesser: server-autoritativ, lokal als kinematische Zylinder
    this.barrelsView = new BarrelView(this.scene, this.physics);

    // Vegetation: dieselbe Liste wie der Server, inklusive Stamm-/Fels-Collidern
    this.foliageBuilder = new FoliageBuilder(this.scene);
    this.foliageBuilder.build(map, this.terrain, generateFoliage(map, this.terrain), this.physics);
    // Hohes Gras: dieselben Zonen wie auf dem Server - was man sieht, tarnt.
    this.foliageBuilder.buildTallGrass(world.seed, world.tallGrass.zones, this.terrain);

    // Bauteile setzen auf der Landschaft auf - Vorschau und echtes Teil gleich
    this.buildController.terrain = this.terrain;

    // Alles, was zur alten Karte gehoerte, verschwindet
    for (const entity of this.lootEntities.values()) entity.dispose();
    this.lootEntities.clear();
    for (const entity of this.chestEntities.values()) entity.dispose();
    this.chestEntities.clear();
    for (const entity of this.projectiles.values()) entity.dispose();
    this.projectiles.clear();
    for (const ribbon of this.ribbons) ribbon.dispose();
    this.ribbons.clear();

    const me = this.network?.state?.players.get(this.network.sessionId);
    const start = me ?? map.spawnPoints[0] ?? { x: 0, z: 0 };
    // Plateau-Startpunkte tragen ihre Deckhoehe bereits im Punkt.
    const groundY = start.y ?? this.terrain.getHeightAt(start.x, start.z);

    this.character = this.physics.createCharacter({
      x: start.x,
      z: start.z,
      feetY: groundY + 0.05,
      ownerId: this.network?.sessionId ?? 'local',
    });

    this.position.set(start.x, groundY, start.z);
    this.velocityY = 0;
    this.grounded = true;
    this.swimming = false;
    this.launchTime = 0;
    this.launchX = 0;
    this.launchZ = 0;
    this.knockTime = 0;
    this.knockX = 0;
    this.knockZ = 0;
    this.gliding = false;
    this.glideRearmAt = 0;
    this.padFlightUntil = 0;
    this.airbornePeakY = groundY;

    // Erste Chunks sofort laden, damit der Start nicht in der Luft haengt
    this.chunks.update(this.position, 0);

    this.hud.setStatus(
      `Welt ${map.seed} · ${map.halfSize * 2} × ${map.halfSize * 2} m · ` +
        `${world.sites.length} Festungen · ${world.jumpPads.length} Sprungpads`
    );
  }

  /** Minimap: eigene Position, Blickrichtung, Mitspieler, Truhen, Rundentimer. */
  private updateMinimap(state: GameState): void {
    if (!this.map) return;

    const ownId = this.network?.sessionId ?? '';
    const players: MinimapPlayer[] = [];

    state.players.forEach((player) => {
      players.push({
        x: player.x,
        z: player.z,
        color: player.color,
        isBot: player.isBot,
        alive: player.alive,
        isSelf: player.id === ownId,
        team: normalizeTeamId(player.team),
      });
    });

    const chests = [...(state.chests?.values() ?? [])].map((chest) => ({
      x: chest.x,
      z: chest.z,
      opened: chest.isOpened,
    }));

    this.minimap.update({
      x: this.position.x,
      z: this.position.z,
      yaw: this.input?.yaw ?? 0,
      players,
      chests,
      round: state.round ?? 1,
      roundEndsAt: state.roundEndsAt ?? 0,
    });
  }

  /**
   * Kompass: Himmelsrichtungen, Mitspieler und die naechsten Festungen.
   *
   * Die Festungen kommen aus den Landmarken der Welt, die Pads aus dem
   * Weltgenerator - der Kompass kennt damit keine eigenen Koordinaten.
   */
  private updateCompass(state: GameState): void {
    const ownId = this.network?.sessionId ?? '';
    const markers: CompassMarker[] = [];

    state.players.forEach((player) => {
      if (player.id === ownId || !player.alive) return;
      markers.push({
        x: player.x,
        z: player.z,
        color: player.color,
        kind: player.isBot ? 'bot' : 'player',
        label: player.name,
      });
    });

    for (const landmark of this.map?.landmarks ?? []) {
      if (landmark.kind !== 'fortress') continue;
      markers.push({
        x: landmark.x,
        z: landmark.z,
        color: 0xffc94d,
        kind: 'fortress',
        label: landmark.label,
      });
    }

    // Felsbogen-Wahrzeichen: eigener Ring-Marker mit Label
    const arch = this.openWorld?.landmark;
    if (arch) {
      markers.push({
        x: arch.x,
        z: arch.z,
        color: 0xffd27a,
        kind: 'landmark',
        label: arch.label,
      });
    }

    for (const pad of this.openWorld?.jumpPads ?? []) {
      markers.push({ x: pad.x, z: pad.z, color: 0x22d3ee, kind: 'pad' });
    }

    this.compass.update({
      x: this.position.x,
      z: this.position.z,
      yaw: this.input?.yaw ?? 0,
      markers,
    });
  }

  private syncLocalPlayer(entity: PlayerEntity, player: Player): void {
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
   * Hinweis, wenn der laufende Raum einen anderen Modus hat als die eigene Wahl.
   *
   * Ein Raum hat genau **einen** Modus: der erste Beitritt legt ihn fest
   * (`joinOrCreate`). Wer spaeter mit einer anderen Wahl dazukommt, spielt
   * trotzdem den Modus des Raums - das soll nicht stillschweigend passieren.
   * Der Hinweis kommt genau einmal pro Verbindung, direkt nach dem ersten
   * Zustand mit der eigenen Figur.
   */
  private announceRoomMode(state: GameState): void {
    if (this.joinNoticeShown || !this.joinChoice) return;

    const me = state.players.get(this.network?.sessionId ?? '');
    if (!me) return;
    this.joinNoticeShown = true;

    const roomMode: GameModeId = state.gameMode === 'team' ? 'team' : 'ffa';
    if (roomMode === this.joinChoice.gameMode) return;

    if (roomMode === 'team') {
      const team = normalizeTeamId(me.team);
      this.hud.showPickup(`Raum: ${teamName(team)}`, teamCss(team));
      this.hud.setStatus(
        `Dieser Raum läuft im Teammodus - du bist ${teamName(team)}.`
      );
      return;
    }

    this.hud.showPickup('Raum: Jeder gegen jeden', '#9ca3af');
    this.hud.setStatus(
      'Dieser Raum läuft im Modus Jeder gegen jeden - die Team-Wahl gilt erst in einem neuen Raum.'
    );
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

    // Erst loslassen, dann wieder springen duerfen (Aufstehen per Leertaste).
    if (!input.jumpRequested) this.jumpLocked = false;

    // See? Dann wird geschwommen, nicht gelaufen.
    const groundY = this.terrain ? this.terrain.getHeightAt(this.position.x, this.position.z) : 0;
    const inWater = isInWater(groundY, this.position.y);
    this.setSwimming(inWater);

    if (canMove && physics && character) {
      const backpack = this.ownBackpack();
      const movement = input.movement;
      const length = Math.hypot(movement.x, movement.z);

      let desiredX = 0;
      let desiredZ = 0;

      if (length > 0) {
        const dirX = movement.x / length;
        const dirZ = movement.z / length;
        const cos = Math.cos(input.yaw);
        const sin = Math.sin(input.yaw);
        // Sprint (Shift) auf dem Land, schwere Waffen bremsen
        // (Sniper 0.8x, Minigun 0.68x). Unter Wasser gilt das Schwimmtempo -
        // Sprinten schwimmt nicht schneller, das macht den See zur Barriere.
        // Liegen laesst nur 35 % Tempo zu; unter 15 % Ausdauer ist Sprint tabu.
        const meEndurance = me?.endurance ?? 100;
        const sprint =
          input.sprinting && !inWater && !this.isProne && canSprint(meEndurance)
            ? PLAYER.sprintMultiplier
            : 1;
        const stance = this.isProne ? MOVEMENT.prone.speedFactor : 1;
        const step =
          PLAYER.moveSpeed *
          this.currentWeaponStats().moveSpeedMultiplier *
          sprint *
          stance *
          (this.gliding ? FALL_DAMAGE.gliderSpeedMultiplier : 1) *
          moveSpeedFactor(inWater, this.position.y) *
          delta;

        desiredX = (dirX * cos + dirZ * sin) * step;
        desiredZ = (-dirX * sin + dirZ * cos) * step;
      }

      // Sprungpad: der seitliche Schub klingt im Flug ab
      if (this.launchTime > 0) {
        desiredX += this.launchX * delta;
        desiredZ += this.launchZ * delta;
        const drag = Math.exp(-MOVEMENT.jumpPad.glideDrag * delta);
        this.launchX *= drag;
        this.launchZ *= drag;
        this.launchTime = Math.max(0, this.launchTime - delta);
      }

      // Explosions-Wegstoss (Rocket-Jump): seitlich plus einmaliger Schub nach oben
      if (this.knockTime > 0) {
        desiredX += this.knockX * delta;
        desiredZ += this.knockZ * delta;
        const drag = Math.exp(-4.5 * delta);
        this.knockX *= drag;
        this.knockZ *= drag;
        this.knockTime = Math.max(0, this.knockTime - delta);
        if (this.knockTime === 0) {
          this.knockX = 0;
          this.knockZ = 0;
        }
      }

      // Wippen der Waffe: weich zwischen Stehen und Laufen ueberblenden
      const moveTarget = length > 0 && this.grounded ? 1 : 0;
      this.moveSpeedRatio += (moveTarget - this.moveSpeedRatio) * Math.min(1, delta * 8);

      // Leertaste im Liegen steht auf (und springt nicht sofort).
      if (this.isProne && input.jumpRequested) this.setProne(false);

      if (inWater) {
        // Schwimmen: Auftrieb zieht zur Oberflaeche, Leertaste hebt an
        this.grounded = false;
        this.gliding = false;
        this.launchTime = 0;
        this.launchX = 0;
        this.launchZ = 0;
        this.knockTime = 0;
        this.knockX = 0;
        this.knockZ = 0;
        this.velocityY = swimVerticalSpeed(this.position.y, input.jumpRequested);
      } else {
        // Gleitschirm: Leertaste im freien Fall ab 3,5 m oeffnet das Segel.
        // Danach sinkt die Figur konstant mit 3,5 m/s statt zu fallen.
        if (
          canOpenGlider({
            backpackId: backpack.id,
            airborne: !this.grounded,
            fallDistance: this.airbornePeakY - this.position.y,
            rearmAt: this.glideRearmAt,
            now: performance.now(),
          }) &&
          input.jumpRequested
        ) {
          this.gliding = true;
          this.velocityY = -FALL_DAMAGE.gliderSinkRate;
          this.hud.setStatus('Gleitschirm offen - sanft sinken');
        }

        if (input.jumpRequested && this.grounded && !this.jumpLocked && performance.now() >= this.jumpBlockedUntil) {
          this.velocityY = PLAYER.jumpSpeed;
          this.grounded = false;
          this.airbornePeakY = this.position.y;
        }

        // Nur in der Luft wirkt Schwerkraft - sonst wuerde die Figur bei
        // Bodenkontakt langsam in den Boden sinken.
        if (this.grounded) {
          this.velocityY = 0;
        } else if (this.gliding) {
          this.velocityY = -FALL_DAMAGE.gliderSinkRate;
        } else {
          const gravity =
            this.launchTime > 0
              ? PLAYER.gravity * MOVEMENT.jumpPad.glideGravityScale
              : PLAYER.gravity;
          this.velocityY += gravity * delta;
        }
      }

      // Die Physik entscheidet ueber Rampen, Waende, Kanten und Bodenkontakt
      const result = physics.moveCharacter(character, {
        x: desiredX,
        y: this.velocityY * delta,
        z: desiredZ,
      });

      // Landung: vor dem Nullsetzen der Fallgeschwindigkeit merken
      const fallSpeed = -this.velocityY;
      const wasGrounded = this.grounded;
      const wasGliding = this.gliding;

      this.grounded = result.grounded && !inWater;
      if (this.grounded) {
        if (this.velocityY <= 0) this.velocityY = 0;
        this.launchTime = 0;
        this.launchX = 0;
        this.launchZ = 0;
        this.knockTime = 0;
        this.knockX = 0;
        this.knockZ = 0;

        if (wasGliding) {
          this.gliding = false;
          this.glideRearmAt = performance.now() + FALL_DAMAGE.gliderRearmMs;
          this.hud.setStatus('Gelandet - Gleitschirm in 3 s bereit');
        }
      }

      if (!wasGrounded && result.grounded && fallSpeed > 2) {
        this.juice.onLand(fallSpeed);
      }

      this.position.set(result.x, result.y, result.z);

      // Hoechster Punkt seit dem Verlassen des Bodens - Grundlage der 3,5-m-Regel
      if (this.grounded) this.airbornePeakY = this.position.y;
      else this.airbornePeakY = Math.max(this.airbornePeakY, this.position.y);

      const beforeX = this.position.x;
      const beforeZ = this.position.z;
      clampToArena(this.position, PLAYER.radius, WORLD.halfSize);

      if (beforeX !== this.position.x || beforeZ !== this.position.z) {
        physics.setCharacterPosition(character, this.position.x, this.position.y, this.position.z);
      }

      // Steht die Figur auf einem Sprungpad?
      this.tryJumpPad();
    }

    entity.setLocalTransform(this.position.x, this.position.y, this.position.z, input.yaw);
    entity.setGliding(this.gliding);

    physics?.step(delta);
  }

  /** Schwimmzustand setzen und einmalig melden (kein Status-Spam). */
  private setSwimming(value: boolean): void {
    if (value === this.swimming) return;
    this.swimming = value;
    this.hud.setStatus(value ? 'Schwimmen - im Wasser langsamer' : 'Wieder an Land');
  }

  /**
   * Sprungpad unter den Fuessen: starke Ladung nach oben plus Schub in
   * Richtung Ziel. Der Cooldown verhindert, dass man im Pad klebt.
   */
  private tryJumpPad(): void {
    const world = this.openWorld;
    if (!world || this.swimming) return;

    const now = performance.now();
    if (now < this.padCooldownAt) return;

    const pad = jumpPadAt(world.jumpPads, this.position.x, this.position.y, this.position.z);
    if (!pad) return;

    const launch = jumpPadLaunch(pad);
    this.velocityY = launch.up;
    this.launchX = launch.x;
    this.launchZ = launch.z;
    this.launchTime = 6;
    this.grounded = false;
    this.padFlightUntil = now + 6000;
    this.padCooldownAt = now + MOVEMENT.jumpPad.cooldownMs;
    this.hud.setStatus(`Sprungpad: ${pad.label}`);
  }

  /**
   * Druckwelle auf die eigene Figur.
   *
   * Der Server meldet nur Ort und Radius; die Bewegung rechnet der Client -
   * wie seine uebrige Bewegung - selbst. Dadurch fuehlt sich ein Rocket-Jump
   * sofort an und nicht erst nach einem Netzwerk-Roundtrip.
   */
  private applyExplosionImpulse(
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

  private updateCamera(delta: number): void {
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

  private updateProjectiles(delta: number): void {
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

  // --- Aktionen -----------------------------------------------------------
  private shoot = (): void => {
    const network = this.network;
    if (!network) return;

    const me = network.state?.players.get(network.sessionId);
    if (!me || !me.alive) return;
    // Siegerehrung: Waffen schweigen bis zur neuen Welt.
    if (network.state?.matchPhase === 'ended') return;
    // Leere Hand (alle Waffen abgelegt): kein Schuss, kein Muendungsfeuer
    if (!isWeaponId(me.currentWeaponId)) return;

    // Feuerrate kommt aus der Waffenkonfiguration (der Server prueft zusaetzlich)
    const weaponId: WeaponId = isWeaponId(me.currentWeaponId) ? me.currentWeaponId : DEFAULT_WEAPON_ID;
    const stats = getWeaponStats(weaponId);

    const now = performance.now();
    const lastShot = this.lastShotAt.get(weaponId) ?? 0;
    if (now - lastShot < stats.fireRateMs) return;
    this.lastShotAt.set(weaponId, now);

    const cameraDirection = new THREE.Vector3();
    this.camera.getWorldDirection(cameraDirection);

    const origin = new THREE.Vector3(
      this.position.x,
      this.position.y + (this.firstPerson ? CAMERA.firstPerson.eyeHeight : PLAYER.eyeHeight),
      this.position.z
    );
    const aimPoint = this.camera.position.clone().add(cameraDirection.multiplyScalar(70));
    const direction = aimPoint.sub(origin).normalize();

    const needsReload =
      !stats.infiniteAmmo && me.ammo <= 0;

    // Der Server entscheidet, ob die Sniper mit Hüftschuss-Streuung fliegt
    network.sendShoot(origin, direction, this.scoped);

    // Leeres Magazin: Der Server startet das Nachladen oder meldet einen
    // Trockenklick - kein Schussgeräusch, kein Mündungsfeuer.
    if (needsReload) return;

    this.camera3d.onShot(weaponId, stats.recoilKick, this.recoilMultiplier(weaponId));
    this.juice.onShot(weaponId);
    // MG: die letzten Patronen bekommen ein helleres Gurt-Klappern dazu
    this.audio.shot(weaponId, {
      lowAmmo: weaponId === 'lmg' && me.ammo <= LMG_LOW_AMMO,
    });
    this.flashMuzzle(weaponId);
  };

  /**
   * Rueckstoss-Multiplikator: das LMG liegt mit Zweibein deutlich ruhiger
   * (-65 %). Ausgepowerte schwere Waffen schlagen dagegen staerker zurueck.
   */
  private recoilMultiplier(weaponId: WeaponId): number {
    const supported = this.isProne || this.weaponMounted;
    const me = this.network?.state?.players.get(this.network?.sessionId ?? '');
    if (weaponId === 'lmg' && supported) return WEAPON_MOUNT.recoilMultiplier;
    if (isHeavyWeapon(weaponId) && !supported && isExhausted(me?.endurance ?? 100)) {
      return WEAPON_MOUNT.exhaustedSpreadMultiplier * 0.7;
    }
    return 1;
  }

  /**
   * Muendungsfeuer und Lichtblitz am Lauf.
   *
   * In der Egoansicht sitzt das Modell an der Kamera, in der third-Person-
   * Ansicht an der eigenen Figur - beide werden bedient, sichtbar ist immer
   * nur eines.
   */
  private flashMuzzle(weaponId: WeaponId): void {
    // Nur das sichtbare Modell animieren: in der Egoansicht das Kamera-Modell,
    // in der third-Person-Ansicht das Modell an der eigenen Figur. Beide
    // gleichzeitig zu triggern erzeugte ein zweites Muendungsfeuer im Bild.
    const attachment = this.firstPerson
      ? this.viewWeapon
      : this.localEntity?.weapon ?? this.viewWeapon;

    attachment.onShot();
    if (getWeaponStats(weaponId).melee) return;
    const point = attachment.muzzleWorldPosition(new THREE.Vector3());

    // MG: sternfoermiges Feuer am Modell, dazu Gasblitze und warmes Licht
    if (weaponId === 'lmg') {
      const direction = new THREE.Vector3();
      this.camera.getWorldDirection(direction);
      this.vfx.lmgMuzzleBlast(point, direction);
      return;
    }

    this.vfx.muzzleFlash(point, muzzleFlashColor(weaponId), muzzleLightPeak(weaponId));
  }

  private reload = (): void => {
    this.network?.sendReload();
  };

  // --- Loot und Truhen ----------------------------------------------------

  /** Items aus dem Zustand: erzeugen, animieren, entfernen. */
  private updateLoot(state: GameState, delta: number): void {
    this.lootTime += delta;
    const seen = new Set<string>();

    // Volle Slots? Dann bleibt eine Waffe am Boden liegen und das HUD bietet
    // [G] (ablegen) bzw. [E] (tauschen) an.
    const me = state.players.get(this.network?.sessionId ?? '');
    const slots = me ? GameApp.readWeaponSlots(me) : [];
    const full = slots.length > 1 && slots.every((id, index) => index === 0 || id !== null);
    let nearestWeapon: string | null = null;
    let nearestWeaponDistance = LOOT.pickupRadius + 0.6;

    state.loot?.forEach((item, id) => {
      seen.add(id);

      let entity = this.lootEntities.get(id);
      if (!entity) {
        entity = new LootEntity(item, this.lootEntities.size);
        this.scene.add(entity.group);
        this.lootEntities.set(id, entity);
      }

      entity.update(delta, this.lootTime);

      if (!full || item.kind !== 'weapon') return;
      const distance = Math.hypot(
        item.x - this.position.x,
        item.y - (this.position.y + 1),
        item.z - this.position.z
      );
      if (distance > nearestWeaponDistance) return;

      nearestWeapon = id;
      nearestWeaponDistance = distance;
    });

    this.nearestWeaponLootId = nearestWeapon;

    for (const [id, entity] of this.lootEntities) {
      if (seen.has(id)) continue;
      entity.dispose();
      this.lootEntities.delete(id);
    }
  }

  /** Truhen: Deckel animieren und die naechste fuer [E] finden. */
  private updateChests(state: GameState, delta: number): void {
    const seen = new Set<string>();
    let nearest: string | null = null;
    let nearestDistance: number = LOOT.chestInteractRadius;

    state.chests?.forEach((chest, id) => {
      seen.add(id);

      let entity = this.chestEntities.get(id);
      if (!entity) {
        entity = new ChestEntity(chest);
        this.scene.add(entity.group);
        this.chestEntities.set(id, entity);
        // Truhen stehen fest und werfen Schatten - einmal neu backen reicht
        this.shadowDirty = true;
      }

      entity.setOpened(chest.isOpened);
      entity.update(delta);

      if (chest.isOpened) return;

      const dx = chest.x - this.position.x;
      const dz = chest.z - this.position.z;
      const dy = chest.y + 0.4 - (this.position.y + 1);
      const distance = Math.hypot(dx, dy, dz);

      if (distance > nearestDistance) return;
      nearest = id;
      nearestDistance = distance;
    });

    for (const [id, entity] of this.chestEntities) {
      if (seen.has(id)) continue;
      entity.dispose();
      this.chestEntities.delete(id);
      this.shadowDirty = true;
    }

    this.nearestChestId = nearest;
  }

  /**
   * Hinweis ueber dem Fadenkreuz.
   *
   * Truhen haben Vorrang; liegt daneben eine Waffe und alle Slots sind voll,
   * steht dort der Ablege-Hinweis aus der Aufgabe.
   */
  private updateInteractHint(): void {
    if (this.nearestChestId) {
      this.hud.setInteractHint('Loot-Kiste öffnen', 'E');
      return;
    }

    if (this.nearestWeaponLootId) {
      this.hud.setInteractHint('Waffe ablegen, um aufzunehmen', 'G');
      return;
    }

    this.hud.setInteractHint(null);
  }

  /** E-Taste: Truhe oeffnen oder Waffe mit vollen Slots tauschen. */
  private interact = (): void => {
    this.audio.ensure();

    if (!this.nearestChestId && !this.nearestWeaponLootId) {
      this.hud.setStatus('Nichts in Reichweite zum Aufheben');
      return;
    }

    this.network?.sendInteract();
  };

  /** G-Taste: die Waffe in der Hand ablegen (Server legt sie vor den Spieler). */
  private dropWeapon = (): void => {
    this.audio.ensure();
    this.network?.sendDropWeapon();
  };

  // --- Bau-System ---------------------------------------------------------
  private updateBuilding(state: GameState, delta = 1 / 60): void {
    // Bodenkontakt, Blickneigung und Blickrichtung fuer das Runterbauen (mit
    // Hysterese, damit die Vorschau an der Kante nicht zittert)
    this.buildController.updateBuildState(
      this.grounded,
      this.input?.pitch ?? 0,
      this.input?.yaw ?? 0
    );

    // Bauteile werfen Schatten: jedes neue oder zerstoerte Teil braucht ein
    // neues Standbild der statischen Schattenkarte.
    if (this.buildingView.sync(state.buildings)) this.shadowDirty = true;
    this.buildingView.refreshCollisionCache(state.buildings);
    // 80-ms-Einrast-Animation der frisch platzierten Teile
    this.buildingView.update();
    this.syncPieceColliders(state);
    // Steckt die eigene Kapsel in einem Bauteil, wird sie befreit - auch ohne
    // gehaltene rechte Maustaste.
    this.rescueFromPieces(state);

    // Vorschau nur, solange die rechte Maustaste gedrueckt ist; waehrend der
    // Siegerehrung bleibt sie aus.
    const previewing = state.matchPhase !== 'ended' && this.buildHeld;

    if (!previewing) {
      this.buildPreview.setVisible(false);
      this.hud.setBuildHint(this.buildController.pieceName, false);
      // Zurueck zu den Waffen-Slots
      this.hud.setBuildSlots(null);
      return;
    }

    const target = this.buildController.computeTarget(
      this.position,
      this.input?.yaw ?? 0,
      this.input?.pitch ?? 0,
      this.buildReach(),
      this.buildNeighbourhood()
    );
    const valid = this.canBuildTarget(target);

    // Weicher 60-ms-Lerp zwischen zwei Rasterpunkten, rot bei ungueltigem Platz
    this.buildPreview.update(this.buildController.pieceType, target, valid, delta);
    this.hud.setBuildHint(this.buildController.pieceName, true);
    // Bau-Slots statt Waffen-Slots, aktives Teil hervorgehoben
    this.hud.setBuildSlots(this.buildController.pieceType);
  }

  /**
   * Befreiung aus einem Bauteil.
   *
   * Wer in einer Bodenplatte oder Wand steckt (eigene Kapsel schneidet das
   * Teil), wird auf dessen Oberkante gesetzt - notfalls Etage fuer Etage, bis
   * nichts mehr klemmt. Der neue Stand geht im naechsten `state`-Paket an den
   * Server, damit beide Seiten dieselbe Hoehe haben.
   */
  private rescueFromPieces(state: GameState): void {
    const now = performance.now();
    if (now < this.rescueCheckAt) return;
    this.rescueCheckAt = now + 300;

    const me = state.players.get(this.network?.sessionId ?? '');
    if (!me?.alive) return;

    const height = this.isProne ? MOVEMENT.prone.capsuleHeight : 1.8;
    let liftTo = this.position.y;

    state.buildings.forEach((piece) => {
      const type = piece.type;
      // Nur Boeden: Waende lassen sich nicht betreten, und wer an einer Wand
      // steht, darf nicht auf ihre Oberkante gesetzt werden.
      if (!isBuildPieceType(type) || type !== 'floor') return;
      const config = getPieceConfig(type);
      const stuck = capsuleInsidePiece(
        {
          type,
          gridX: piece.gridX,
          gridY: piece.gridY,
          gridZ: piece.gridZ,
          rotationY: piece.rotationY,
          baseY: piece.baseY,
        },
        config,
        this.position.x,
        this.position.y,
        this.position.z,
        height
      );
      if (!stuck) return;

      const top = gridBase(piece.gridY) + piece.baseY + config.height;
      if (top > liftTo) liftTo = top;
    });

    if (liftTo <= this.position.y + 0.01) return;

    this.position.y = liftTo + 0.02;
    this.velocityY = 0;
    this.grounded = true;
    this.airbornePeakY = this.position.y;
    if (this.physics && this.character) {
      this.physics.setCharacterPosition(
        this.character,
        this.position.x,
        this.position.y,
        this.position.z
      );
    }
    this.localEntity?.setLocalTransform(
      this.position.x,
      this.position.y,
      this.position.z,
      this.input?.yaw ?? 0
    );
    this.hud.setStatus('Aus dem Bauteil befreit - nach oben ist frei');
  }

  /**
   * Was steht in einer Zelle? - Eingabe fuer `computeBuildPlacement`.
   *
   * Damit dockt die Vorschau an das Bauteil unter dem Spieler an (Rampe,
   * Platte) und uebernimmt dessen Standhoehe.
   */
  private buildNeighbourhood() {
    return {
      pieceAt: (gridX: number, gridY: number, gridZ: number) => {
        const buildings = this.network?.state?.buildings;
        if (!buildings) return null;

        for (const piece of buildings.values()) {
          if (piece.gridX !== gridX || piece.gridY !== gridY || piece.gridZ !== gridZ) continue;
          if (!isBuildPieceType(piece.type)) return null;
          return {
            type: piece.type,
            gridY: piece.gridY,
            rotationY: piece.rotationY,
            baseY: piece.baseY,
          };
        }

        return null;
      },
    };
  }

  /**
   * Stuetzpunkt eines Zielfeldes - dieselbe Funktion wie im Server.
   *
   * Boden/Gelaende/statisches Bauwerk oder ein angrenzendes Bauteil. Ohne Halt
   * ist die Vorschau rot und der Turbo-Bau ueberspringt das Feld.
   */
  private placementSupport(target: BuildTarget): SupportKind | null {
    const pieceType = this.buildController.pieceType;

    return findSupport(pieceType, target.gridX, target.gridY, target.gridZ, {
      hasPiece: (gridX, gridY, gridZ) => this.buildingView.isCellOccupied(gridX, gridY, gridZ),
      pieceTypeAt: (gridX, gridY, gridZ) => this.buildingView.pieceTypeAt(gridX, gridY, gridZ),
      // Die Support-Pruefung vergleicht mit `gridY * GRID_HEIGHT`, also mit der
      // Etagenbasis - nicht mit der absoluten Gelaendehoehe.
      groundY: (gridX, gridZ) =>
        this.terrain
          ? groundLevelBase(
              pieceGroundHeight(this.terrain, pieceType, gridX, gridZ, target.rotationY)
            )
          : 0,
      staticSupportAt: (gridX, gridY, gridZ, type) => this.hasStaticSupport(gridX, gridY, gridZ, type),
      // Runterbauen haengt an der Kante darueber
      hanging: target.descend,
      // Steht die Figur fest, ist die Anschlusszelle vor ihr immer baubar
      playerStand: {
        x: this.position.x,
        z: this.position.z,
        feetY: this.position.y,
        grounded: this.grounded,
      },
    });
  }

  /**
   * Statisches Bauwerk unter dem Feld (Deck, Mauer, Kiste).
   *
   * Der Client haelt dieselben Karten-Collider wie der Server - ein kurzer
   * Strahl durch die Zellsaeule beantwortet die Frage lokal, ohne Rundreise.
   */
  private hasStaticSupport(
    gridX: number,
    gridY: number,
    gridZ: number,
    _type: BuildPieceType
  ): boolean {
    const physics = this.physics;
    if (!physics) return false;

    const base = gridY * GRID_HEIGHT;
    // Grosszuegig: Feldmitte plus Ring 0,9 m ausserhalb der Feldkante, Strahl
    // 0,9 m laenger nach unten. So docken Bauteile auch an Karten-Decks an,
    // deren Kante nicht auf der Rasterlinie liegt.
    for (const point of supportProbePoints(gridX, gridZ)) {
      const hit = physics.raycast(
        { x: point.x, y: base + GRID_HEIGHT - 0.3, z: point.z },
        { x: 0, y: -1, z: 0 },
        GRID_HEIGHT + 1.2 + SUPPORT_OVERLAP_TOLERANCE
      );

      if (!hit) continue;
      if (hit.kind === 'piece' || hit.kind === 'player' || hit.kind === 'barrel') continue;
      return true;
    }

    return false;
  }

  /** Darf an diesem Feld gebaut werden? (Arena, frei, Stuetzpunkt) */
  private canBuildTarget(target: BuildTarget): boolean {
    if (!target.insideArena) return false;
    if (this.buildingView.isCellOccupied(target.gridX, target.gridY, target.gridZ)) return false;
    // Nicht in die eigene Kapsel bauen - eine Platte ueber dem Kopf oder im
    // Koerper klemmt die Figur fest.
    if (this.targetHitsOwnCapsule(target)) return false;
    return this.placementSupport(target) !== null;
  }

  /** Steckt die eigene Figur in dem geplanten Bauteil? (dieselbe Probe wie im Server) */
  private targetHitsOwnCapsule(target: BuildTarget): boolean {
    const type = this.buildController.pieceType;
    const height = this.isProne ? MOVEMENT.prone.capsuleHeight : 1.8;

    return capsuleInsidePiece(
      {
        type,
        gridX: target.gridX,
        gridY: target.gridY,
        gridZ: target.gridZ,
        rotationY: target.rotationY,
        baseY: target.baseY,
      },
      getPieceConfig(type),
      this.position.x,
      this.position.y,
      this.position.z,
      height
    );
  }

  /**
   * Turbo-Bau: rechte Maustaste halten.
   *
   * Alle `TURBO_BUILD_INTERVAL_MS` (85 ms) wird das aktuelle Zielfeld gebaut -
   * beim Laufen und Schwenken wandert es von selbst weiter, also entsteht eine
   * Wand oder ein Boden ohne Einzelklicks. Ungueltige Felder (belegt, ohne
   * Halt, ausserhalb) werden uebersprungen; der Server hoert nur echte Auftraege.
   */
  private updateTurboBuild(): void {
    const input = this.input;
    // Turbo-Bau laeuft nur, solange die **mittlere** Maustaste haelt
    if (!input || !input.turboHeld) {
      this.turboBuildAt = 0;
      return;
    }

    const network = this.network;
    const me = network?.state?.players.get(network?.sessionId ?? '');
    if (!me?.alive || network?.state?.matchPhase === 'ended') {
      this.turboBuildAt = 0;
      return;
    }

    const now = performance.now();
    // Sicherheitsnetz: der erste Auftrag kam beim Druecken (0 ms), danach 85 ms
    if (now - this.turboBuildAt < TURBO_BUILD_INTERVAL_MS) return;

    const target = this.buildController.computeTarget(
      this.position,
      input.yaw,
      input.pitch,
      this.buildReach(),
      this.buildNeighbourhood()
    );

    // Kein gueltiges Feld: Takt stehen lassen, im naechsten Frame erneut pruefen
    if (!this.canBuildTarget(target)) return;

    this.turboBuildAt = now;
    this.placeBuild(true);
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
        physics.addBuildingPiece(
          id,
          {
            type: piece.type,
            gridX: piece.gridX,
            gridY: piece.gridY,
            gridZ: piece.gridZ,
            rotationY: piece.rotationY,
          },
          piece.baseY
        )
      );
    });

    for (const [id, collider] of [...this.pieceBodies]) {
      if (seen.has(id)) continue;
      physics.removeCollider(collider);
      this.pieceBodies.delete(id);
    }
  }

  /** Baut das gewaehlte Teil vor der Figur. true = Auftrag ging an den Server. */
  private placeBuild = (turbo = true): boolean => {
    const network = this.network;
    const me = network?.state?.players.get(network.sessionId ?? '');
    if (!network || !me || !me.alive) return false;
    // Waehrend des Siegerpodests wird nicht gebaut (der Server lehnt es ab).
    if (network.state?.matchPhase === 'ended') return false;

    const yaw = this.input?.yaw ?? 0;
    const pitch = this.input?.pitch ?? 0;
    const target = this.buildController.computeTarget(
      this.position,
      yaw,
      pitch,
      this.buildReach(),
      this.buildNeighbourhood()
    );
    if (!target.insideArena) {
      if (!turbo) this.hud.setStatus('Bauen nicht möglich: außerhalb der Arena');
      return false;
    }
    // Gerade gebaut? Dann diese Zelle (und die Etage darueber) kurz in Ruhe
    // lassen - sonst stapelt der Turbo zwei Teile ineinander.
    if (this.buildController.isBuildLocked(target.gridX, target.gridY, target.gridZ)) {
      return false;
    }

    network.sendBuild({
      type: this.buildController.pieceType,
      gridX: target.gridX,
      gridY: target.gridY,
      gridZ: target.gridZ,
      // Die Drehung kommt aus dem Einrasten (Wand quer, Rampe in Lauf- bzw.
      // Fallrichtung) - der Server uebernimmt sie unveraendert.
      rotationY: target.rotationY,
      // Der Server rechnet mit denselben Blickdaten dasselbe Feld nach.
      aim: target.aim,
      turbo,
    });

    this.buildController.rememberBuild(target.gridX, target.gridY, target.gridZ);

    return true;
  };

  /**
   * Rechtsklick gedrueckt: **nur** die Vorschau aufziehen.
   *
   * Gebaut wird beim Loslassen (`buildEnd`) - und nur, wenn in der Zwischenzeit
   * nicht am Mausrad gedreht wurde. Turbo-Bauen liegt auf der mittleren
   * Maustaste (`turboStart`).
   */
  private buildStart = (): void => {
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
  private buildEnd = (): void => {
    if (this.buildHeld && this.buildController.shouldBuildOnRelease()) {
      this.placeBuild(true);
    }

    this.buildController.endStroke();
    this.turboBuildAt = 0;

    // Vorschau bleibt an, solange die Mitteltaste noch turbo-baut
    this.buildHeld = this.input?.turboHeld === true;
    this.hud.setBuildHint(this.buildController.pieceName, this.buildHeld);
  };

  /** Rechtsklick abgebrochen (Fokus/Pointer Lock weg): Vorschau aus, kein Fehlklick. */
  private buildCancel = (): void => {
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
  private turboStart = (): void => {
    this.audio.ensure();
    this.buildController.beginTurbo();
    this.buildHeld = true;
    this.hud.setBuildHint(this.buildController.pieceName, true);

    // Erster Auftrag ohne Verzoegerung
    if (this.buildController.turboWantsBuild()) this.placeBuild(true);
    this.turboBuildAt = performance.now();
  };

  /** Mittlere Maustaste losgelassen: Turbo aus, Vorschau nur bei Rechtsklick. */
  private turboEnd = (): void => {
    this.buildController.endTurbo();
    this.turboBuildAt = 0;
    this.buildHeld = this.input?.previewHeld === true;
    this.hud.setBuildHint(this.buildController.pieceName, this.buildHeld);
  };

  /** Mittlere Maustaste abgebrochen (Fokus/Pointer Lock weg): nichts bauen. */
  private turboCancel = (): void => {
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
  private buildCycle = (direction: 1 | -1): void => {
    // Mausrad im Zug = reine Auswahl: Teil wechseln, aber nichts bauen, bis die
    // rechte Maustaste neu gedrueckt wird.
    this.buildController.cyclePiece(direction);
    this.hud.setBuildHint(this.buildController.pieceName, this.buildHeld);
    this.hud.setBuildSlots(this.buildHeld ? this.buildController.pieceType : null);
    this.hud.setStatus(`Bauen: ${this.buildController.pieceName}`);
  };

  /** Taste C: Hinlegen/Aufstehen (Bauen hat keine Tasten mehr). */
  private toggleProne = (): void => {
    const network = this.network;
    const me = network?.state?.players.get(network?.sessionId ?? '');
    if (!me?.alive) return;

    this.setProne(!this.isProne);
  };

  /** Liege-Stellung umschalten: Kapsel, Kamera und Statuszeile ziehen mit. */
  private setProne(value: boolean): void {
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

  // --- Eingaben -----------------------------------------------------------

  /**
   * Linksklick: schiessen - immer und ohne Ausnahme.
   *
   * Fuer den Bau gibt es nur noch die rechte Taste, damit mitten im Gefecht
   * niemand versehentlich Deckung statt Blei bekommt.
   */
  private primaryAction = (): void => {
    // Erste echte Nutzer-Geste: AudioContext aufwecken
    this.audio.ensure();
    this.shoot();
  };

  /** R: nachladen - Bauen hat keine Tasten mehr. */
  private secondaryAction = (): void => {
    this.reload();
  };

  private selectSlot = (index: number): void => {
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
  private cycleWeapon = (direction: 1 | -1): void => {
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

  /**
   * Waffen-HUD.
   *
   * `writeHud` ist false, wenn in diesem Frame kein HUD-Takt faellig war:
   * Munition, Hitze und Schild werden dann nur berechnet, nicht ins DOM
   * geschrieben. Das Waffenmodell, die Nachlade-Animation und der Ton laufen
   * weiter in jedem Frame - Spielgefuehl bleibt bei 60 Hz.
   */
  private updateWeaponHud(writeHud: boolean): void {
    const network = this.network;
    const me = network?.state?.players.get(network.sessionId);
    if (!me) return;

    // Alle Waffen abgelegt: HUD zeigt "Keine Waffe", die Slots bleiben sichtbar
    const emptyHand = !isWeaponId(me.currentWeaponId);
    const weaponId: WeaponId = isWeaponId(me.currentWeaponId) ? me.currentWeaponId : DEFAULT_WEAPON_ID;
    const stats = getWeaponStats(weaponId);
    // Munitions-Rucksack: 175 % Magazin - dieselbe Zahl, mit der der Server laedt
    const magazineSize = Math.max(
      1,
      Math.round(stats.magazineSize * backpackDefinition(me.backpackId).maxAmmoMultiplier)
    );

    if (writeHud) {
      this.hud.setWeapon({
        name: emptyHand ? 'Keine Waffe' : stats.name,
        ammo: emptyHand ? 0 : me.ammo,
        reserveAmmo: emptyHand ? 0 : me.reserveAmmo ?? 0,
        magazineSize,
        infiniteAmmo: !emptyHand && stats.infiniteAmmo,
        isReloading: emptyHand ? false : me.isReloading,
        reloadEndsAt: emptyHand ? 0 : me.reloadEndsAt,
        reloadDurationMs: stats.reloadTimeMs,
      });
      this.hud.setWeaponSlots({
        slots: GameApp.readWeaponSlots(me),
        activeSlot: Number(me.activeSlot ?? 0),
        ammo: me.ammo,
        reserveAmmo: me.reserveAmmo ?? 0,
        magazineSize,
      });
    }

    // View-Waffe nur in der Egoperspektive
    this.viewWeapon.setWeapon(weaponId);
    this.viewWeapon.setColor(me.color);
    this.viewWeapon.group.visible = this.firstPerson && me.alive && !emptyHand;
    // Gurtlaenge und Pendel: Munitionsstand und Lauftempo
    // Gurtlaenge am Grundmagazin messen - der Munitions-Rucksack (175 %)
    // wuerde den Gurt sonst schon bei vollem Magazin halb leer aussehen lassen.
    const ammoRatio =
      stats.magazineSize > 0 ? Math.max(0, Math.min(1, me.ammo / stats.magazineSize)) : 0;
    this.viewWeapon.setAmmoRatio(ammoRatio);
    this.viewWeapon.setMotion(this.moveSpeedRatio);
    this.localEntity?.weapon.setAmmoRatio(ammoRatio);
    this.localEntity?.weapon.setMotion(this.moveSpeedRatio);

    // Waffenwechsel bricht eine laufende Nachlade-Animation ab
    if (this.lastWeaponId !== weaponId) {
      this.lastWeaponId = weaponId;
      this.juice.cancelReload();
    }

    // Minigun-Hitze: Balken unter dem Fadenkreuz, gluehende Laeufe, Zischen
    const heat = me.heat ?? 0;
    const overheated = Boolean(me.isOverheated);
    if (writeHud) this.hud.setHeat(heat, overheated);
    this.viewWeapon.setHeat(heat);
    this.localEntity?.weapon.setHeat(heat);

    if (writeHud) this.hud.setShield(me.shield ?? 0, me.maxShield ?? 100);

    // Raketenwerfer: Sprengkopf nur mit geladener Patrone in der Muendung
    if (this.wasReloading && !me.isReloading) {
      this.viewWeapon.reloadFinished();
      this.localEntity?.weapon.reloadFinished();
    }
    if (!this.wasReloading && me.isReloading) {
      this.juice.startReload(stats.reloadTimeMs / 1000);
      this.audio.reload(weaponId);
    }
    this.wasReloading = me.isReloading;

    const chambered = me.ammo > 0 && !me.isReloading;
    this.viewWeapon.setChambered(chambered);
    this.localEntity?.weapon.setChambered(chambered);

    if (overheated && !this.wasOverheated) this.audio.hiss();
    this.wasOverheated = overheated;
  }

  private currentWeaponId(): WeaponId {
    const network = this.network;
    const me = network?.state?.players.get(network.sessionId ?? '');
    return me && isWeaponId(me.currentWeaponId) ? me.currentWeaponId : DEFAULT_WEAPON_ID;
  }

  /**
   * Slot-Liste aus dem Schema lesen (leere Slots als `null`).
   *
   * Der Server haelt fuenf Slots; Index 0 startet mit der Spitzhacke. Was hier steht,
   * zeigt das HUD - doppelte Waffen erscheinen als zwei Slots.
   */
  private static readWeaponSlots(player: Player): Array<WeaponId | null> {
    const slots: Array<WeaponId | null> = [];
    const source = player.weapons;
    if (!source) return slots;

    for (let index = 0; index < source.length; index += 1) {
      const id = source[index]?.weaponId;
      slots.push(isWeaponId(id) ? id : null);
    }
    return slots;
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
    // Linksklick feuert immer - auch waehrend rechts gebaut wird
    const trigger = Boolean(this.input?.triggerHeld);

    // Shift waermt die Minigun vor (Rechtsklick baut jetzt immer)
    const preSpin = stats.spinUpMs > 0 && Boolean(this.input?.aiming);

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
    const aiming = Boolean(this.input?.aiming);

    // Auch in der Aussenansicht, damit die Aktionsleiste nicht luegt
    const scoped = Boolean(me?.alive) && stats.zoomFov > 0 && aiming;
    if (scoped === this.scoped) return;

    this.scoped = scoped;
    this.hud.setScope(scoped);
    this.input?.setSensitivityScale(scoped ? 0.45 : 1);
  }

  /**
   * Zweibein-Status pro Frame messen (HUD, Kamera-Schwanken, Rueckstoss).
   *
   * Die Regel selbst steht in `shared/weapons/WeaponMount.ts`; hier kommt nur
   * die Messung vor der Brust dazu. Der Server rechnet unabhaengig dieselbe
   * Entscheidung - fuer Schaden und Streuung ist seine Antwort massgeblich.
   */
  private updateMountState(): void {
    const network = this.network;
    const me = network?.state?.players.get(network?.sessionId ?? '');
    const weaponId = this.currentWeaponId();

    let mounted = false;
    if (me?.alive) {
      if (this.isProne) {
        mounted = isWeaponMounted({ weaponId, prone: true, zoomed: this.scoped });
      } else if (this.scoped) {
        mounted = isWeaponMounted({
          weaponId,
          prone: false,
          zoomed: true,
          probe: this.probeMountSurface(),
        });
      }
    }

    this.weaponMounted = mounted;
    this.hud.setWeaponMounted(mounted);
  }

  /** Kurzer Strahl vor der Brust: Kante in Reichweite und ihre Hoehe. */
  private probeMountSurface(): WallProbe | null {
    const physics = this.physics;
    const input = this.input;
    if (!physics || !input) return null;

    const direction = { x: -Math.sin(input.yaw), y: 0, z: -Math.cos(input.yaw) };
    let best: WallProbe | null = null;

    for (const height of WEAPON_MOUNT.probeHeights) {
      const origin = {
        x: this.position.x,
        y: this.position.y + height,
        z: this.position.z,
      };
      const hit = physics.raycast(
        origin,
        direction,
        WEAPON_MOUNT.maxWallDistance,
        this.network?.sessionId ?? 'local'
      );
      if (!hit) continue;

      const probe: WallProbe = {
        kind: hit.kind,
        distance: hit.distance,
        height: hit.y - this.position.y,
      };
      if (!isValidMountSurface(probe)) continue;
      if (!best || probe.distance < best.distance) best = probe;
    }

    return best;
  }

  /**
   * Aktionsleiste unten: zeigt die Tasten, die im aktuellen Zustand gelten.
   * Waffenmodus und Baumodus haben bewusst unterschiedliche Belegungen.
   */
  private updateActionBar(): void {
    const network = this.network;
    const me = network?.state?.players.get(network.sessionId ?? '');
    if (!me) return;

    const stats = this.currentWeaponStats();
    const hints: ActionHint[] = [
      { keys: ['Shift'], label: 'Sprint', active: Boolean(this.input?.sprinting) },
      { keys: ['C'], label: this.isProne ? 'Aufstehen' : 'Hinlegen', active: this.isProne },
      { keys: ['Leertaste'], label: 'Springen' },
      { keys: ['R'], label: 'Nachladen' },
      { keys: ['V'], label: 'Perspektive' },
      // Reines Maus-Bauen: rechts = Vorschau + Einzelbau, Mitte = Turbo
      { keys: ['Rechtsklick'], label: 'Bauen (loslassen)', active: this.buildHeld },
      { keys: ['Mausrad'], label: 'Turbo-Bau', active: Boolean(this.input?.turboHeld) },
    ];

    // Ablegen gibt es nur fuer Schusswaffen - die Spitzhacke bleibt im Gepaeck
    if (!stats.melee) hints.push({ keys: ['G'], label: 'Waffe ablegen' });

    if (stats.zoomFov > 0) {
      hints.push({ keys: ['F'], label: 'Zielfernrohr', active: this.scoped });
    }

    if (stats.spinUpMs > 0) {
      hints.push({ keys: ['F'], label: 'Vorwärmen', active: this.spinHeld });
    }

    // Rucksack-Faehigkeit: F wirkt zusaetzlich zum Zielfernrohr/Vorwaermen
    const backpack = this.ownBackpack();
    if (hasActiveAbility(backpack.id)) {
      const ready = Date.now() >= (me.abilityCooldownEndsAt ?? 0);
      hints.push({ keys: ['F'], label: backpack.ability.label, active: ready });
    } else if (backpack.hasGlider) {
      hints.push({ keys: ['Leertaste'], label: 'Gleitschirm im Fall', active: this.gliding });
    }

    // Spezialangriff des Charakters: Q
    const skill = skillForPlayer(me);
    const skillReady = Date.now() >= (me.characterSkillCooldownUntil ?? 0);
    hints.push({ keys: ['Q'], label: skill.label, active: skillReady });

    this.hud.setActions(hints);
  }

  // --- Rucksack -----------------------------------------------------------

  /** Rucksack des eigenen Spielers (aus dem Zustand, sonst Standard). */
  private ownBackpack(): BackpackDefinition {
    const me = this.network?.state?.players.get(this.network.sessionId ?? '');
    return backpackDefinition(me?.backpackId ?? 'ammo_pack');
  }

  /** Bau-Reichweite inklusive Bau-Rucksack (+2 m). */
  private buildReach(): number {
    return BUILD_AIM_DISTANCE + this.ownBackpack().buildReachBonus;
  }

  /**
   * F-Taste: aktive Rucksack-Faehigkeit.
   *
   * Der Server entscheidet ueber Cooldown und Wirkung; der Client schickt nur
   * den Wunsch. Bauen liegt auf der rechten Maustaste und kommt F nie in die
   * Quere.
   */
  private useAbility = (): void => {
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
  private useCharacterSkill = (): void => {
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
  private characterSkillAim(range: number): {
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

  /** HUD-Zeile: Rucksack, Passiv-Bonus und [F]-Countdown. */
  private updateBackpackHud(me: Player): void {
    const definition = backpackDefinition(me.backpackId);
    const teamGlider =
      this.network?.state?.gameMode === 'team' &&
      teamHasGliderCarrier(
        this.network.state.players.values(),
        normalizeTeamId(me.team),
        me.id
      );
    this.hud.setBackpack({
      name: definition.name,
      color: definition.css,
      passive: teamGlider
        ? `${definition.passive} · Team: 11 m sicher`
        : definition.passive,
      hasAbility: hasActiveAbility(definition.id),
      cooldownRemainingMs: Math.max(0, (me.abilityCooldownEndsAt ?? 0) - Date.now()),
      cooldownMs: me.abilityCooldownMs || definition.ability.cooldownMs || 1,
      teamGliderBuff: teamGlider,
    });

    this.hud.setBuffs({
      buildBuff: (me.buildBuffEndsAt ?? 0) > Date.now(),
      gliding: Boolean(me.isGliding),
      teamGlider,
      medic: definition.id === 'medic_pack' && me.alive && me.hp < 50,
    });
  }

  /**
   * HUD-Zeile: [Q] Spezialangriff mit Icon, Name und Live-Countdown.
   *
   * Der Klick-Sound kommt genau einmal - naemlich im Frame des Wechsels von
   * Cooldown auf bereit (`setSkill` meldet das).
   */
  private updateSkillHud(me: Player): void {
    const skill = skillForPlayer(me);
    const remaining = Math.max(0, (me.characterSkillCooldownUntil ?? 0) - Date.now());

    const becameReady = this.hud.setSkill({
      name: skill.label,
      icon: skill.icon,
      description: skill.description,
      cooldownRemainingMs: remaining,
      cooldownMs: me.characterSkillCooldownMs || skill.cooldownMs,
    });

    if (becameReady) {
      this.audio.skillReady();
      this.hud.setStatus(`${skill.label} bereit - Q`);
    }
  }

  /** Schwierigkeit der KI durchschalten (Taste N). */
  private cycleDifficulty = (): void => {
    const next = nextDifficultyId(this.currentDifficulty());
    this.network?.sendSetDifficulty(next);
  };

  /**
   * Bot-Zahl live aendern (-/+).
   *
   * Der Server legt Bots nach oder nimmt sie heraus; die Zahl steht im
   * Zustand, damit auch Mitspieler sie sehen.
   */
  private changeBotCount = (delta: number): void => {
    const current = this.network?.state?.bots ?? 0;
    const next = Math.max(0, Math.min(24, current + delta));
    if (next === current) return;

    this.network?.sendSetBots(next);
    this.hud.setStatus(`Bots: ${next}`);
  };

  /** Endlosmodus umschalten (Taste T): kein Rundentimer, Karte bleibt stehen. */
  private toggleEndless = (): void => {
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
  private toggleFriendlyFire = (): void => {
    if (this.network?.state?.gameMode !== 'team') return;
    const current = Boolean(this.network.state.friendlyFire);
    this.network.sendSetFriendlyFire(!current);
    this.hud.setStatus(
      !current
        ? 'Friendly Fire an - Teamkameraden nehmen Schaden'
        : 'Friendly Fire aus - Freundschutz aktiv'
    );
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

  private applyRespawn(x: number, z: number, y?: number): void {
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
  private updateRibbons(delta: number): void {
    for (const ribbon of [...this.ribbons]) {
      if (ribbon.update(delta)) continue;
      this.ribbons.delete(ribbon);
      ribbon.dispose();
    }
  }

  private handleResize = (): void => {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.graphics.resize(window.innerWidth, window.innerHeight);
    this.compass.resize();
  };

  private static resolveDifficulty(): BotDifficultyId {
    const configured = new URLSearchParams(window.location.search).get('difficulty');
    return isBotDifficultyId(configured) ? configured : DEFAULT_DIFFICULTY;
  }

  /** Winkel auf -PI..PI normieren (yaw springt sonst beim Uebergang). */
  private static wrapAngle(angle: number): number {
    return Math.atan2(Math.sin(angle), Math.cos(angle));
  }

  /** Botzahl aus der URL (?bots=0 fuer Tests ohne KI). */
  private static resolveBotCount(): number | undefined {
    const configured = new URLSearchParams(window.location.search).get('bots');
    if (configured === null) return undefined;

    const parsed = Number(configured);
    return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : undefined;
  }

  /** Nur fuer automatisierte Pruefungen: ?unlock=1 gibt alle Waffen frei. */
  private static resolveUnlockAll(): boolean | undefined {
    const configured = new URLSearchParams(window.location.search).get('unlock');
    if (configured === null) return undefined;
    return configured === '1' || configured === 'true';
  }

  /** Feste Karte: ?seed=12345 (sonst wuerfelt der Server). */
  private static resolveSeed(): number | undefined {
    const configured = new URLSearchParams(window.location.search).get('seed');
    if (configured === null) return undefined;

    const parsed = Number(configured);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : undefined;
  }

  /**
   * Endlosmodus aus der URL: `?endless=1` (auch `?round=endless`).
   *
   * Ohne Angabe bleibt der normale Rundentimer von vier Minuten.
   */
  private static resolveEndless(): boolean {
    const params = new URLSearchParams(window.location.search);
    if (params.get('round') === 'endless') return true;

    const configured = params.get('endless');
    return configured === '1' || configured === 'true';
  }

  /**
   * Look aus der URL: ?skin=cyber&accent=yellow&pack=none.
   * Ohne Angabe bleibt der gespeicherte Look (localStorage) stehen.
   */
  private static resolveLook(saved: SkinConfig): SkinConfig {
    const params = new URLSearchParams(window.location.search);
    return normalizeSkinConfig({
      skinId: params.get('skin') ?? saved.skinId,
      accentColor: params.get('accent') ?? saved.accentColor,
      backpackId: params.get('pack') ?? saved.backpackId,
    });
  }

  /**
   * Spielmodus aus der URL: ?mode=team (auch ?mode=ffa).
   * Ohne Angabe bleibt die Wahl aus dem Startmenue (localStorage).
   */
  private static resolveGameMode(): GameModeId | undefined {
    const configured = new URLSearchParams(window.location.search).get('mode');
    if (configured === null) return undefined;
    return normalizeGameMode(configured);
  }

  /** Team-Wahl aus der URL: ?team=blue|red|auto. */
  private static resolveTeam(): TeamChoice | undefined {
    const configured = new URLSearchParams(window.location.search).get('team');
    if (configured === null) return undefined;
    return normalizeTeamChoice(configured);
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
