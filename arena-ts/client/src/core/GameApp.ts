import * as THREE from 'three';

import { PLAYER } from '@arena/shared/config/GameConfig';
import { PhysicsWorld, type CharacterHandle } from '@arena/shared/physics/PhysicsWorld';
import { explosionImpulseAt, EXPLOSION_FEEL } from '@arena/shared/physics/ExplosionImpulse';
import type { Player } from '@arena/shared/schema/GameState';
import { WorldSetup } from '../world/WorldSetup.ts';
import { CompassHUD } from '../ui/CompassHUD.ts';
import {
  DEFAULT_WEAPON_ID,
  getWeaponStats,
  isWeaponId,
  type WeaponId,
  type WeaponStats,
} from '@arena/shared/weapons/WeaponTypes';

import { PlayerEntity } from '../entities/PlayerEntity.ts';
import { AudioManager } from '../audio/AudioManager.ts';
import { Hud } from '../ui/Hud.ts';
import { MatchEndOverlay } from '../ui/MatchEndOverlay.ts';
import type { JoinOverlay } from '../ui/JoinOverlay.ts';
import { Minimap } from '../map/Minimap.ts';
import { BuildController } from '../building/BuildController.ts';
import { BuildPlacement } from '../building/BuildPlacement.ts';
import { BuildSync } from '../building/BuildSync.ts';
import {
  backpackDefinition,
  type BackpackDefinition,
} from '@arena/shared/customization/BackpackConfig';
import { BUILD_AIM_DISTANCE } from '@arena/shared/building/BuildSnapping';
import { isFriendly, normalizeTeamId, type GameModeId, type TeamChoice } from '@arena/shared/teams/TeamConfig';
import { bootstrapScene } from './SceneBootstrap.ts';
import { startApp } from './AppStartup.ts';
import { GameLoop } from './GameLoop.ts';
import { GameNetworkBridge } from './GameNetworkBridge.ts';
import { GameUiBridge } from './GameUiBridge.ts';
import { LocalMovement } from './LocalMovement.ts';
import { WeaponViewSync } from './WeaponViewSync.ts';
import { InputController } from './InputController.ts';
import { RoomFlow } from './RoomFlow.ts';
import { CameraSync } from './CameraSync.ts';
import { installDebugHooks } from './DebugHooks.ts';
import { InputActions } from './InputActions.ts';
import { MatchControls } from './MatchControls.ts';
import { ProjectileSync } from '../entities/ProjectileSync.ts';
import { LootSync } from '../loot/LootSync.ts';
import { LocalCombat } from '../weapons/LocalCombat.ts';
import { NetworkManager } from './NetworkManager.ts';

/** Klartext fuer die Ablehnungsgruende des Servers steht in `network/MatchEvents.ts`. */

/**
 * GameApp - Orchestrierung.
 *
 * Besitzt Szene, Kamera, Renderer, Entities und den Netzwerkmanager. Rechnet die
 * eigene Bewegung voraus (damit sich nichts schwammig anfuehlt) und uebernimmt
 * Lebenspunkte, Tod und Respawn ausschliesslich aus dem Serverzustand.
 */
export class GameApp {
  /** Szene, Kamera, Renderer, Licht, Ego-Waffe - einmal beim Start gebaut */
  private readonly boot = bootstrapScene();

  public readonly hud = new Hud();

  /** Siegerpodest zwischen zwei Runden (Top 3, 10 s) */
  public readonly matchOverlay = new MatchEndOverlay();

  /** Kompass-Leiste oben: Himmelsrichtungen, Mitspieler, Festungen */
  public readonly compass = new CompassHUD();

  public readonly scene = this.boot.scene;

  public readonly camera = this.boot.camera;

  public readonly graphics = this.boot.graphics;

  public readonly environment = this.boot.environment;

  public readonly sunDirection = this.boot.sunDirection;

  public readonly minimap = new Minimap();

  public readonly viewWeapon = this.boot.viewWeapon;

  public firstPerson = true;

  public readonly buildingView = this.boot.buildingView;

  public readonly buildPreview = this.boot.buildPreview;

  public readonly buildController = new BuildController();

  /** Rechte Maustaste gehalten: Vorschau laeuft, Turbo-Bau baut nach */
  public buildHeld = false;

  /** Naechster Turbo-Bau (gehaltene rechte Maustaste) - performance.now() */
  public turboBuildAt = 0;

  /** Naechste Pruefung "stecke ich in einem Bauteil?" - performance.now() */
  public rescueCheckAt = 0;

  public network: NetworkManager | null = null;

  /** Startmenue mit Name, Charakter und Lobby-Browser */
  public joinOverlay: JoinOverlay | null = null;

  /** Wird aufgeloest, wenn der aktuelle Raum endet ("Raum verlassen", Abbruch) */
  public endSession: (() => void) | null = null;

  /** `?name=` springt nur beim ersten Durchlauf direkt in einen Raum */
  public urlQuickStartUsed = false;

  public input: InputController | null = null;

  public readonly entities = new Map<string, PlayerEntity>();

  public readonly vfx = this.boot.vfx;
  public readonly camera3d = this.boot.camera3d;
  public readonly juice = this.boot.juice;
  /** Liege-Stellung (Taste C) - der Server spiegelt sie ins Schema */
  public isProne = false;
  /** Nach dem Aufstehen kurz gesperrt, damit Leertaste nicht sofort springt */
  public jumpBlockedUntil = 0;
  /** Leertaste war beim Aufstehen noch gehalten - erst loslassen, dann springen */
  public jumpLocked = false;
  public readonly audio = new AudioManager();
  public lastYaw = 0;
  public lastPitch = 0;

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
  public sendAccumulator = 0;
  public wasLocked = false;

  constructor() {
    window.addEventListener('resize', this.matchControls.handleResize);

    // Nur-Lese-Haken fuer automatisierte Pruefungen im Browser
    installDebugHooks(this);
  }

  /** Startlauf: Physik, Eingabe, HUD, Netzwerk, Startmenue (siehe AppStartup). */
  public async start(): Promise<void> {
    await startApp(this);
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
    this.worldSetup.foliageBuilder?.update(delta);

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
    this.juice.setMovement(this.weaponViewSync.moveSpeedRatio);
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
    if (this.worldSetup.chunks?.update(this.position, delta)) this.worldSetup.shadowDirty = true;
    // Wolken ziehen langsam ueber den Himmel (und reisen mit der Kamera)
    this.environment.update(delta, this.camera);
    // Faesser: Schema -> Darstellung und lokale Kollisionskoerper
    this.worldSetup.barrelsView?.update(state, delta);
    this.projectileSync.updateProjectiles(delta);
    this.matchControls.updateRibbons(delta);
    this.vfx.update(delta);
    // Team-Pakete: Schema -> leuchtende Kisten (nur Optik, Server ist autoritativ)
    if (state.teamPacks) this.vfx.syncTeamPacks(state.teamPacks.values(), delta);
    this.cameraSync.updateCamera(delta);
    this.worldSetup.world?.update(performance.now() / 1000);
    // Schattenfenster nachziehen (selten) und die statische Karte neu backen
    this.worldSetup.updateShadowFocus();
    this.ui.updateWorldHud(state, hudDue);
    this.ui.updateOverlayState();
    this.inputActions.sendState(delta);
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
      this.matchControls.applyRespawn(player.x, player.z, player.y);
      // Respawn steht immer auf - der Server setzt die Haltung zurueck.
      this.inputActions.setProne(false);
    }
    if (!player.alive && this.isProne) this.inputActions.setProne(false);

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

  /** Winkel auf -PI..PI normieren (yaw springt sonst beim Uebergang). */
  public static wrapAngle(angle: number): number {
    return Math.atan2(Math.sin(angle), Math.cos(angle));
  }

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

  public readonly roomFlow = new RoomFlow(this);

  public readonly localCombat = new LocalCombat(this);

  public readonly projectileSync = new ProjectileSync(this);

  public readonly cameraSync = new CameraSync(this);

  public readonly matchControls = new MatchControls(this);

  public readonly inputActions = new InputActions(this);

}
