import type {
  Client,
} from '@colyseus/core';
import {
  PLAYER,
  PLAYER_COLORS,
  ROOM,
} from '@arena/shared/config/GameConfig';
import {
  randomSpawnFrom,
} from '@arena/shared/utils/ArenaMath';
import {
  treehouseRespawnPoint,
} from '@arena/shared/world/TreehouseVillage';
import {
  groundHeightAt,
} from '@arena/shared/terrain/TerrainGenerator';
import {
  ENDURANCE,
} from '@arena/shared/movement/Endurance';
import {
  isWeaponMounted,
} from '@arena/shared/weapons/WeaponMount';
import {
  CARRY_WEAPONS,
} from '@arena/shared/weapons/WeaponTypes';
import {
  normalizeSkinConfig,
  skillForPlayer,
} from '@arena/shared/customization/SkinConfig';
import {
  backpackDefinition,
} from '@arena/shared/customization/BackpackConfig';
import {
  normalizeTeamChoice,
  normalizeTeamId,
  teamName,
} from '@arena/shared/teams/TeamConfig';
import {
  Player,
} from '../schema/GameState.ts';
import {
  CharacterMotor,
} from '../rooms/CharacterMotor.ts';
import {
  BotManager,
} from '../ai/BotManager.ts';
import {
  sanitizePlayerName,
} from '../schemas/Player.ts';
import {
  WeaponInventory,
} from '../weapons/WeaponInventory.ts';
import { JoinOptions } from './RoomContracts.ts';
import { RoomSystem } from './RoomSystem.ts';

/**
 * PlayerLifecycleSystem - aus GameRoom ausgelagert (reines Refactoring, gleiche Logik).
 */
export class PlayerLifecycleSystem extends RoomSystem {
  public onJoin(client: Client, options: JoinOptions = {}): void {
    this.joinedCount += 1;

    const spawn =
      this.map.spawnPoints[(this.joinedCount - 1) % this.map.spawnPoints.length] ?? {
        x: 0,
        z: 0,
      };

    const player = new Player();
    player.id = client.sessionId;
    player.name = sanitizePlayerName(options.name, this.joinedCount);
    player.color = PLAYER_COLORS[(this.joinedCount - 1) % PLAYER_COLORS.length] ?? PLAYER_COLORS[0]!;
    // Aussehen kommt vom Client; unbekannte Werte ersetzt der Normalisierer
    const look = normalizeSkinConfig({
      skinId: options.skinId,
      accentColor: options.accentColor,
      backpackId: options.backpackId,
    });
    player.skinId = look.skinId;
    player.accentColor = look.accentColor;
    player.backpackId = look.backpackId;
    player.abilityCooldownMs = backpackDefinition(look.backpackId).ability.cooldownMs;
    player.abilityCooldownEndsAt = 0;
    player.characterSkillCooldownUntil = 0;
    player.characterSkillCooldownMs = skillForPlayer(player).cooldownMs;
    // Plateau-Startpunkte tragen ihre Deckhoehe; Gelaende-Spawns nicht.
    const spawnY = spawn.y ?? groundHeightAt(this.terrain, spawn.x, spawn.z);
    player.x = spawn.x;
    player.y = spawnY;
    player.z = spawn.z;
    // Blick zur Arenamitte - niemand startet mit dem Gesicht zur Wand
    player.ry = Math.atan2(spawn.x, spawn.z);
    player.hp = PLAYER.maxHp;
    player.score = 0;
    player.alive = true;
    player.respawnAt = 0;
    player.shield = 0;
    player.maxShield = 100;
    player.endurance = ENDURANCE.max;
    player.isProne = false;
    player.isWeaponMounted = false;
    // Team-Wahl aus dem Startmenue (im FFA bleibt es bei "kein Team")
    player.team = this.room.rounds.chooseTeam(normalizeTeamChoice(options.team));

    this.state.players.set(client.sessionId, player);

    this.characterHandles.set(
      client.sessionId,
      this.physics!.createCharacter({
        x: player.x,
        z: player.z,
        feetY: spawnY + 0.05,
        ownerId: client.sessionId,
      })
    );

    const inventory = new WeaponInventory();
    // Munitions-Rucksack: 175 % Magazin ab dem ersten Schuss
    inventory.setAmmoMultiplier(backpackDefinition(look.backpackId).maxAmmoMultiplier);
    // Testmodus: alle Waffen von Anfang an in den Slots
    if (this.unlockAll) inventory.setLoadout(CARRY_WEAPONS, 'pistol');
    this.inventories.set(client.sessionId, inventory);
    this.room.combat.syncWeaponState(player, inventory);
    this.motors.set(client.sessionId, new CharacterMotor(spawnY));

    // Neuer Mensch im Team: Bots der Gegenseite nachziehen, damit es fair bleibt
    this.bots.applyTeams(this.state, this.gameMode);

    // Nachzuegler waehrend des Siegerpodests sehen es sofort
    const ongoing = this.match.result;
    if (this.match.isEnded() && ongoing) {
      this.clients.getById(client.sessionId)?.send('match-ended', this.room.rounds.matchEndedPayload(ongoing));
    }

    const teamNote =
      this.gameMode === 'team' ? ` · ${teamName(normalizeTeamId(player.team))}` : '';
    console.log(
      `[GameRoom] ${player.name} betritt "${this.roomLabel}" ` +
        `(${this.room.roomInfo.humanCount()} Menschen, ${this.state.players.size}/${ROOM.maxClients} Plaetze)${teamNote}`
    );

    // Die Raumliste zeigt die neue Spielerzahl (auch fuer Nachzuegler im Browser)
    void this.room.roomInfo.publishMetadata();
  }

  public respawn(player: Player): void {
    this.room.combat.cancelAutoSwitch(player.id);
    // Respawn immer auf den Baumhaeusern: zufaelliges Haus, zufaelliger Punkt
    // auf der Veranda (nicht im Haus). Nur ohne Dorf (Werkzeugkarte) gilt der
    // alte Karten-Spawn.
    const village = this.openWorld?.treehouses ?? null;
    const treehouse = village ? treehouseRespawnPoint(village) : null;
    const spawn =
      treehouse ?? randomSpawnFrom(player.isBot ? this.map.botSpawns : this.map.spawnPoints);
    const spawnY = spawn.y ?? groundHeightAt(this.terrain, spawn.x, spawn.z);

    player.x = spawn.x;
    player.y = spawnY;
    player.z = spawn.z;
    // Blick zur Dorfmitte (bzw. zur Weltmitte ohne Dorf)
    player.ry = village
      ? Math.atan2(spawn.x - village.x, spawn.z - village.z)
      : Math.atan2(spawn.x, spawn.z);
    player.hp = PLAYER.maxHp;
    player.shield = 0;
    player.alive = true;
    player.respawnAt = 0;
    player.abilityCooldownEndsAt = 0;
    player.characterSkillCooldownUntil = 0;
    player.isGliding = false;
    player.buildBuffEndsAt = 0;
    player.endurance = ENDURANCE.max;
    player.isProne = false;
    player.isWeaponMounted = false;
    this.motors.set(player.id, new CharacterMotor(spawnY));
    this.lastDamageAt.delete(player.id);
    this.selfHealAccumulator.delete(player.id);

    const handle = this.characterHandles.get(player.id);
    if (handle && this.physics) {
      this.physics.setCharacterPosition(handle, spawn.x, spawnY + 0.05, spawn.z);
    }

    // Bots: Kapsel ebenfalls zuruecksetzen, damit sie nicht am Sterbeort bleibt
    this.bots.resetPosition(player.id);

    if (this.bots.onRespawn(player.id)) {
      // Bot: Waffe und Munition hat der BotManager zurueckgesetzt
    } else {
      const inventory = this.inventories.get(player.id);
      if (inventory) {
        inventory.reset();
        if (this.unlockAll) inventory.setLoadout(CARRY_WEAPONS, 'pistol');
        this.room.combat.syncWeaponState(player, inventory);
      }
    }

    this.broadcast('player-respawned', {
      id: player.id,
      name: player.name,
      x: spawn.x,
      z: spawn.z,
      y: spawnY,
      hp: player.hp,
    });
  }

  public sanitizeName(name: unknown, fallbackNumber: number): string {
    return sanitizePlayerName(name, fallbackNumber);
  }
}
