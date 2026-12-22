import type { GameRoom } from '../rooms/GameRoom.ts';

/**
 * Basis fuer die aus GameRoom ausgelagerten Systeme.
 *
 * Die Systeme arbeiten auf demselben Zustand wie der Raum; die Getter hier
 * halten die Methodenkoerper beim Auslagern unveraendert. Reines Refactoring -
 * kein System haelt eigenen Spielzustand.
 */
export class RoomSystem {
  protected readonly room: GameRoom;

  constructor(room: GameRoom) {
    this.room = room;
  }

  // --- Colyseus-Raum -----------------------------------------------------

  protected get state(): GameRoom['state'] {
    return this.room.state;
  }

  protected get clients(): GameRoom['clients'] {
    return this.room.clients;
  }

  protected get roomId(): GameRoom['roomId'] {
    return this.room.roomId;
  }

  protected get maxClients(): GameRoom['maxClients'] {
    return this.room.maxClients;
  }

  protected broadcast(...args: Parameters<GameRoom['broadcast']>): ReturnType<GameRoom['broadcast']> {
    return this.room.broadcast(...args);
  }

  protected setMetadata(...args: Parameters<GameRoom['setMetadata']>): ReturnType<GameRoom['setMetadata']> {
    return this.room.setMetadata(...args);
  }

  // --- Raumzustand (aus GameRoom) ----------------------------------------

  protected get inventories(): GameRoom['inventories'] {
    return this.room.inventories;
  }

  protected get building(): GameRoom['building'] {
    return this.room.building;
  }

  protected get nav(): GameRoom['nav'] {
    return this.room.nav;
  }

  protected get bots(): GameRoom['bots'] {
    return this.room.bots;
  }

  protected get damage(): GameRoom['damage'] {
    return this.room.damage;
  }

  protected get destruction(): GameRoom['destruction'] {
    return this.room.destruction;
  }

  protected get skills(): GameRoom['skills'] {
    return this.room.skills;
  }

  protected get map(): GameRoom['map'] {
    return this.room.map;
  }

  protected set map(value: GameRoom['map']) {
    this.room.map = value;
  }

  protected get openWorld(): GameRoom['openWorld'] {
    return this.room.openWorld;
  }

  protected set openWorld(value: GameRoom['openWorld']) {
    this.room.openWorld = value;
  }

  protected get terrain(): GameRoom['terrain'] {
    return this.room.terrain;
  }

  protected set terrain(value: GameRoom['terrain']) {
    this.room.terrain = value;
  }

  protected get foliage(): GameRoom['foliage'] {
    return this.room.foliage;
  }

  protected set foliage(value: GameRoom['foliage']) {
    this.room.foliage = value;
  }

  protected get physics(): GameRoom['physics'] {
    return this.room.physics;
  }

  protected set physics(value: GameRoom['physics']) {
    this.room.physics = value;
  }

  protected get barrels(): GameRoom['barrels'] {
    return this.room.barrels;
  }

  protected set barrels(value: GameRoom['barrels']) {
    this.room.barrels = value;
  }

  /** Zerschiessbare Planken der Baumhaus-Bruecken (gehoert zum WorldSystem). */
  protected get bridgePlanks(): GameRoom['world']['planks'] {
    return this.room.world.planks;
  }

  protected get loot(): GameRoom['loot'] {
    return this.room.loot;
  }

  protected set loot(value: GameRoom['loot']) {
    this.room.loot = value;
  }

  protected get characterHandles(): GameRoom['characterHandles'] {
    return this.room.characterHandles;
  }

  protected get motors(): GameRoom['motors'] {
    return this.room.motors;
  }

  protected get lastBuildAt(): GameRoom['lastBuildAt'] {
    return this.room.lastBuildAt;
  }

  protected get lastDamageAt(): GameRoom['lastDamageAt'] {
    return this.room.lastDamageAt;
  }

  protected get lastShotAt(): GameRoom['lastShotAt'] {
    return this.room.lastShotAt;
  }

  protected get lastHeavyShotAt(): GameRoom['lastHeavyShotAt'] {
    return this.room.lastHeavyShotAt;
  }

  protected get inputSprinting(): GameRoom['inputSprinting'] {
    return this.room.inputSprinting;
  }

  protected get inputZoom(): GameRoom['inputZoom'] {
    return this.room.inputZoom;
  }

  protected get selfHealAccumulator(): GameRoom['selfHealAccumulator'] {
    return this.room.selfHealAccumulator;
  }

  protected get autoSwitchTimers(): GameRoom['autoSwitchTimers'] {
    return this.room.autoSwitchTimers;
  }

  protected get lastDryFireAt(): GameRoom['lastDryFireAt'] {
    return this.room.lastDryFireAt;
  }

  protected get pieceColliders(): GameRoom['pieceColliders'] {
    return this.room.pieceColliders;
  }

  protected get pieceCountByOwner(): GameRoom['pieceCountByOwner'] {
    return this.room.pieceCountByOwner;
  }

  protected get lastImpactAt(): GameRoom['lastImpactAt'] {
    return this.room.lastImpactAt;
  }

  protected get nextProjectileId(): GameRoom['nextProjectileId'] {
    return this.room.nextProjectileId;
  }

  protected set nextProjectileId(value: GameRoom['nextProjectileId']) {
    this.room.nextProjectileId = value;
  }

  protected get nextPackId(): GameRoom['nextPackId'] {
    return this.room.nextPackId;
  }

  protected set nextPackId(value: GameRoom['nextPackId']) {
    this.room.nextPackId = value;
  }

  protected get joinedCount(): GameRoom['joinedCount'] {
    return this.room.joinedCount;
  }

  protected set joinedCount(value: GameRoom['joinedCount']) {
    this.room.joinedCount = value;
  }

  protected get unlockAll(): GameRoom['unlockAll'] {
    return this.room.unlockAll;
  }

  protected set unlockAll(value: GameRoom['unlockAll']) {
    this.room.unlockAll = value;
  }

  protected get allBotsActive(): GameRoom['allBotsActive'] {
    return this.room.allBotsActive;
  }

  protected set allBotsActive(value: GameRoom['allBotsActive']) {
    this.room.allBotsActive = value;
  }

  protected get roomLabel(): GameRoom['roomLabel'] {
    return this.room.roomLabel;
  }

  protected set roomLabel(value: GameRoom['roomLabel']) {
    this.room.roomLabel = value;
  }

  protected get roomPassword(): GameRoom['roomPassword'] {
    return this.room.roomPassword;
  }

  protected set roomPassword(value: GameRoom['roomPassword']) {
    this.room.roomPassword = value;
  }

  protected get endless(): GameRoom['endless'] {
    return this.room.endless;
  }

  protected set endless(value: GameRoom['endless']) {
    this.room.endless = value;
  }

  protected get friendlyFire(): GameRoom['friendlyFire'] {
    return this.room.friendlyFire;
  }

  protected set friendlyFire(value: GameRoom['friendlyFire']) {
    this.room.friendlyFire = value;
  }

  protected get gameMode(): GameRoom['gameMode'] {
    return this.room.gameMode;
  }

  protected set gameMode(value: GameRoom['gameMode']) {
    this.room.gameMode = value;
  }

  protected get match(): GameRoom['match'] {
    return this.room.match;
  }

  protected get roundRequested(): GameRoom['roundRequested'] {
    return this.room.roundRequested;
  }

  protected set roundRequested(value: GameRoom['roundRequested']) {
    this.room.roundRequested = value;
  }

  protected get awakeBots(): GameRoom['awakeBots'] {
    return this.room.awakeBots;
  }

  protected get damageContributors(): GameRoom['damageContributors'] {
    return this.room.damageContributors;
  }

  protected get lastActivityAt(): GameRoom['lastActivityAt'] {
    return this.room.lastActivityAt;
  }

  protected set lastActivityAt(value: GameRoom['lastActivityAt']) {
    this.room.lastActivityAt = value;
  }

  protected get lastStatsAt(): GameRoom['lastStatsAt'] {
    return this.room.lastStatsAt;
  }

  protected set lastStatsAt(value: GameRoom['lastStatsAt']) {
    this.room.lastStatsAt = value;
  }
}
