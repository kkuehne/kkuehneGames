import { Client, type Room } from 'colyseus.js';

import { NETWORK } from '@arena/shared/config/GameConfig';
import type { BotDifficultyId } from '@arena/shared/ai/BotDifficulty';
import type { BuildPieceType } from '@arena/shared/building/BuildingConfig';
import type { GameState } from '@arena/shared/schema/GameState';
import type { WeaponId } from '@arena/shared/weapons/WeaponTypes';

export interface HitMessage {
  id: string;
  hp: number;
  byId: string;
  byName: string;
}

export interface EliminatedMessage {
  id: string;
  name: string;
  byId: string;
  byName: string;
  respawnIn: number;
}

export interface RespawnedMessage {
  id: string;
  name: string;
  x: number;
  z: number;
  hp: number;
}

export interface WeaponFiredMessage {
  id: string;
  weaponId: WeaponId;
  ammo: number;
  isReloading: boolean;
}

/** Druckwelle einer Rakete - fuer Kamerawackeln und Feuerball. */
export interface ExplosionMessage {
  x: number;
  y: number;
  z: number;
  radius: number;
  weaponId: WeaponId;
  byId: string;
}

/** Aufprall eines Projektils an Wand, Kiste oder Boden. */
export interface ProjectileImpactMessage {
  x: number;
  y: number;
  z: number;
  /** Flaechennormale am Trefferpunkt (fuer Decals) */
  nx: number;
  ny: number;
  nz: number;
  kind: string;
  weaponId: WeaponId;
  /** Wer geschossen hat (fuer den Strahl vom Lauf zum Einschlag) */
  byId: string;
}

/**
 * NetworkManager - die einzige Stelle, die mit Colyseus spricht.
 *
 * Kapselt Verbindung, Nachrichten und Zustandsabruf. Der Rest des Clients kennt
 * nur diese Klasse, nicht den Colyseus-Client.
 */
export class NetworkManager {
  private readonly client: Client;
  private room: Room<GameState> | null = null;

  constructor(serverUrl: string) {
    this.client = new Client(serverUrl);
  }

  public async connect(
    playerName?: string,
    difficulty?: BotDifficultyId,
    bots?: number
  ): Promise<Room<GameState>> {
    const room = await this.client.joinOrCreate<GameState>(NETWORK.roomName, {
      name: playerName,
      difficulty,
      bots,
    });
    this.room = room;
    return room;
  }

  public get state(): GameState | undefined {
    return this.room?.state;
  }

  public get sessionId(): string {
    return this.room?.sessionId ?? '';
  }

  public get connected(): boolean {
    return this.room !== null;
  }

  /** Position und Blickrichtung an den Server (der Client rechnet selbst). */
  public sendState(x: number, y: number, z: number, ry: number): void {
    this.room?.send('state', { x, y, z, ry });
  }

  /** Schuss mit Ursprung und Zielrichtung. */
  public sendShoot(
    origin: { x: number; y: number; z: number },
    direction: { x: number; y: number; z: number },
    zoom = false
  ): void {
    this.room?.send('shoot', {
      x: origin.x,
      y: origin.y,
      z: origin.z,
      dx: direction.x,
      dy: direction.y,
      dz: direction.z,
      zoom,
    });
  }

  public onHit(callback: (message: HitMessage) => void): void {
    this.room?.onMessage<HitMessage>('player-hit', callback);
  }

  /** Waffenwechsel (Taste 1/2/3 oder Mausrad). */
  public sendSwitchWeapon(weaponId: WeaponId): void {
    this.room?.send('switch-weapon', { weaponId });
  }

  /** Nachladen (Taste R). */
  public sendReload(): void {
    this.room?.send('reload', {});
  }

  /** Minigun vorwaermen, ohne zu schiessen (Rechtsklick). */
  public sendSpin(held: boolean): void {
    this.room?.send('spin', { held });
  }

  /** Bauteil platzieren. Der Server prueft Raster und Limit. */
  public sendBuild(request: {
    type: BuildPieceType;
    gridX: number;
    gridY: number;
    gridZ: number;
    rotationY: number;
  }): void {
    this.room?.send('build', request);
  }

  public onBuildRejected(callback: (message: { reason: string }) => void): void {
    this.room?.onMessage<{ reason: string }>('build-rejected', callback);
  }

  public onBuildPlaced(callback: (message: { id: string; type: string }) => void): void {
    this.room?.onMessage<{ id: string; type: string }>('build-placed', callback);
  }

  /** Schwierigkeit der KI umschalten. */
  public sendSetDifficulty(difficulty: BotDifficultyId): void {
    this.room?.send('set-difficulty', { difficulty });
  }

  public onDifficultyChanged(
    callback: (message: { id: string; name: string; byId: string }) => void
  ): void {
    this.room?.onMessage<{ id: string; name: string; byId: string }>('difficulty-changed', callback);
  }

  public onWeaponFired(callback: (message: WeaponFiredMessage) => void): void {
    this.room?.onMessage<WeaponFiredMessage>('weapon-fired', callback);
  }

  public onExplosion(callback: (message: ExplosionMessage) => void): void {
    this.room?.onMessage<ExplosionMessage>('explosion', callback);
  }

  public onProjectileImpact(callback: (message: ProjectileImpactMessage) => void): void {
    this.room?.onMessage<ProjectileImpactMessage>('projectile-impact', callback);
  }

  public onEliminated(callback: (message: EliminatedMessage) => void): void {
    this.room?.onMessage<EliminatedMessage>('player-eliminated', callback);
  }

  public onRespawned(callback: (message: RespawnedMessage) => void): void {
    this.room?.onMessage<RespawnedMessage>('player-respawned', callback);
  }

  public onLeave(callback: (code: number) => void): void {
    this.room?.onLeave(callback);
  }

  public onError(callback: (code: number, message?: string) => void): void {
    this.room?.onError(callback);
  }

  public disconnect(): void {
    this.room?.leave(true);
    this.room = null;
  }
}
