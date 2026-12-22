import type {
  Client,
} from '@colyseus/core';
import {
  ROUND,
  WORLD,
} from '@arena/shared/config/GameConfig';
import {
  clamp,
} from '@arena/shared/utils/ArenaMath';
import {
  MOVEMENT,
} from '@arena/shared/movement/MovementConfig';
import {
  isWeaponId,
} from '@arena/shared/weapons/WeaponTypes';
import {
  getBotDifficulty,
  isBotDifficultyId,
} from '@arena/shared/ai/BotDifficulty';
import { PlayerStateMessage, SwitchWeaponMessage, SwitchSlotMessage, SetDifficultyMessage, SetBotsMessage, SetEndlessMessage, SetFriendlyFireMessage, isFiniteNumber } from './RoomContracts.ts';
import { RoomSystem } from './RoomSystem.ts';

/**
 * MessageRouter - aus GameRoom ausgelagert (reines Refactoring, gleiche Logik).
 */
export class MessageRouter extends RoomSystem {
  // --- Client-Nachrichten -------------------------------------------------
  public handleState(client: Client, message: PlayerStateMessage): void {
    const player = this.state.players.get(client.sessionId);
    if (!player || !player.alive) return;
    if (!message) return;

    if (isFiniteNumber(message.x)) player.x = clamp(message.x, -WORLD.halfSize, WORLD.halfSize);
    // Untergrenze: die Landschaft hat Senken bis etwa -1,4 m
    // Seegrund bis Gipfel: -18 .. 90 m. Die Welt ist 480 m gross und hat
    // Berge ueber 50 m - die alte Klemmung haette dort abgeschnitten.
    if (isFiniteNumber(message.y)) player.y = clamp(message.y, -18, 90);
    if (isFiniteNumber(message.z)) player.z = clamp(message.z, -WORLD.halfSize, WORLD.halfSize);
    if (isFiniteNumber(message.ry)) player.ry = message.ry;

    // Haltung und Eingaben: der Motor fuehrt die Liege-Stellung, die Karte
    // merkt sich Sprint/Zoom fuer den Ausdauer-Tick.
    const prone = message.prone === true;
    player.isProne = prone;
    this.inputSprinting.set(player.id, message.sprint === true);
    this.inputZoom.set(player.id, message.zoom === true);

    // Gleitschirm und Sprungpad sind Client-Wissen (er rechnet die Bewegung);
    // der Server merkt sie sich fuer die Fallregeln.
    if (!player.isBot) {
      const motor = this.motors.get(player.id);
      if (motor) {
        const now = Date.now();
        motor.setProne(prone);
        motor.setGliding(message.gliding === true);
        if (message.pad === true) motor.markJumpPad(now);

        player.isGliding = message.gliding === true;

        const landing = motor.update(player.y, now, this.room.damage.isOnGround(player));
        if (landing) this.room.damage.applyFallDamage(player, landing);
      }
    }

    // Der Server folgt der Clientposition mit einer echten Kapsel, damit
    // Projektil-Rayscasts und Kollisionen stimmen. Im Liegen ist sie flacher -
    // sonst waere die Figur weiter ein 1,8 m hohes Ziel.
    const handle = this.characterHandles.get(client.sessionId);
    if (handle && this.physics) {
      const targetHeight = prone ? MOVEMENT.prone.capsuleHeight : 1.8;
      const targetHalf = Math.max(0.05, (targetHeight - handle.radius * 2) / 2);
      if (Math.abs(handle.halfHeight - targetHalf) > 1e-3) {
        this.physics.setCharacterHeight(handle, targetHeight);
      }
      this.physics.setCharacterPosition(handle, player.x, player.y, player.z);
    }
  }

  public handleSwitchWeapon(client: Client, message: SwitchWeaponMessage): void {
    const player = this.state.players.get(client.sessionId);
    const inventory = this.inventories.get(client.sessionId);
    if (!player || !inventory || !player.alive) return;
    if (!message || !isWeaponId(message.weaponId)) return;

    this.room.combat.cancelAutoSwitch(player.id);
    if (inventory.switchTo(message.weaponId, Date.now())) {
      this.room.combat.syncWeaponState(player, inventory);
      return;
    }

    // Testmodus: fehlende Waffen wandern in einen freien Slot (oder ersetzen
    // die Waffe in der Hand), damit ein Pruefskript jede Waffe ausprobieren kann.
    if (this.unlockAll && !inventory.has(message.weaponId)) {
      const free = inventory.pickup(message.weaponId, Date.now());
      if (!free.ok) {
        inventory.replaceSlot(
          inventory.activeSlot > 0 ? inventory.activeSlot : 1,
          message.weaponId,
          Date.now()
        );
      }
      this.room.combat.syncWeaponState(player, inventory);
      return;
    }

    // Gesperrte Waffen gibt es nur ueber Truhen
    if (!player.isBot) client.send('weapon-locked', { weaponId: message.weaponId });
  }

  /** HUD-Tasten 1-5: direkt auf einen Slot wechseln. */
  public handleSwitchSlot(client: Client, message: SwitchSlotMessage): void {
    const player = this.state.players.get(client.sessionId);
    const inventory = this.inventories.get(client.sessionId);
    if (!player || !inventory || !player.alive) return;
    if (!message || !Number.isInteger(message.index)) return;

    this.room.combat.cancelAutoSwitch(player.id);
    if (!inventory.switchToSlot(message.index, Date.now())) return;
    this.room.combat.syncWeaponState(player, inventory);
  }

  /** E-Taste: Truhe in Reichweite oeffnen. */
  public handleInteract(client: Client): void {
    const player = this.state.players.get(client.sessionId);
    if (!player || !player.alive) return;

    const now = Date.now();
    if (this.loot.openNearbyChest({ x: player.x, y: player.y, z: player.z }, now)) return;

    // Volle Slots: E tauscht die Waffe in der Hand gegen die am Boden
    const inventory = this.inventories.get(client.sessionId);
    if (!inventory) return;

    const swapped = this.loot.swapNearestWeapon(player, inventory, now);
    if (swapped) {
      this.room.combat.syncWeaponState(player, inventory);
      this.clients.getById(client.sessionId)?.send('weapon-swapped', {
        weaponId: swapped,
        droppedCount: 1,
      });
    }
  }

  /**
   * G-Taste: die Waffe in der Hand ablegen.
   *
   * Die Spitzhacke bleibt immer im Gepaeck; ohne Schusswaffe passiert nichts.
   * Die abgelegte Waffe liegt als `WeaponLoot` vor dem Spieler und traegt ihren
   * Munitionsstand mit - wer sie wieder aufhebt, hat genau so viel Munition.
   */
  public handleDropWeapon(client: Client): void {
    const player = this.state.players.get(client.sessionId);
    const inventory = this.inventories.get(client.sessionId);
    if (!player || !inventory || !player.alive) return;

    const now = Date.now();
    const dropped = inventory.dropActive(now);
    if (!dropped) {
      this.clients.getById(client.sessionId)?.send('weapon-drop-denied', { reason: 'pickaxe' });
      return;
    }

    this.room.combat.cancelAutoSwitch(player.id);
    this.loot.dropWeapon(
      { x: player.x, y: player.y, z: player.z, ry: player.ry },
      dropped,
      now
    );
    this.room.combat.syncWeaponState(player, inventory);

    this.clients.getById(client.sessionId)?.send('weapon-dropped', {
      weaponId: dropped.id,
      ammo: dropped.ammo,
      reserve: dropped.reserve,
      slot: dropped.slot,
    });
  }

  /** Schwierigkeit der KI umstellen - gilt sofort fuer alle Bots. */
  public handleSetDifficulty(client: Client, message: SetDifficultyMessage): void {
    if (!this.state.players.has(client.sessionId)) return;
    if (!message || !isBotDifficultyId(message.difficulty)) return;
    if (!this.bots.setDifficulty(message.difficulty)) return;

    this.state.difficulty = message.difficulty;
    const preset = getBotDifficulty(message.difficulty);

    this.broadcast('difficulty-changed', {
      id: preset.id,
      name: preset.name,
      byId: client.sessionId,
    });
  }

  /**
   * Bot-Zahl setzen: fehlende kommen dazu, ueberzaehlige gehen.
   *
   * Im Heimnetz darf das jeder im Raum - die Zahl steht danach im Zustand und
   * wird als Ereignis gemeldet, damit alle Clients sie anzeigen koennen.
   */
  public handleSetBots(client: Client, message: SetBotsMessage): void {
    if (!this.state.players.has(client.sessionId)) return;
    if (!message || !isFiniteNumber(message.count)) return;

    const count = Math.max(0, Math.min(24, Math.floor(message.count)));
    const actual = this.bots.setCount(this.state, count, this.map.botSpawns, this.physics);
    if (actual === this.state.bots) return;

    this.state.bots = actual;
    // Neue Bots muessen noch ins Team - sonst stehen sie im Teammodus ohne Farbe da
    this.bots.applyTeams(this.state, this.gameMode);
    this.broadcast('bots-changed', { count: actual, byId: client.sessionId });
    console.log(`[GameRoom] Bot-Zahl auf ${actual} gesetzt (${client.sessionId})`);
  }

  /**
   * Endlosmodus schalten.
   *
   * Aus heisst: die laufende Runde bekommt wieder ein Zeitlimit ab jetzt. An
   * heisst: `roundEndsAt = 0` - der Timer ist aus, nichts wuerfelt die Karte
   * von selbst neu. Eine neue Runde per `new-round` geht weiterhin.
   */
  public handleSetEndless(client: Client, message: SetEndlessMessage): void {
    if (!this.state.players.has(client.sessionId)) return;
    if (!message || typeof message.endless !== 'boolean') return;

    this.endless = message.endless;
    this.state.endless = message.endless;
    this.state.roundEndsAt = message.endless ? 0 : Date.now() + ROUND.lengthMs;

    this.broadcast('round-mode-changed', {
      endless: message.endless,
      roundEndsAt: this.state.roundEndsAt,
      byId: client.sessionId,
    });

    console.log(
      `[GameRoom] ${message.endless ? 'Endlosmodus an' : `Runde endet in ${ROUND.lengthMs / 1000} s`} (${client.sessionId})`
    );

    // Der Lobby-Browser zeigt "Endlos" im Badge mit
    void this.room.roomInfo.publishMetadata();
  }

  /**
   * Freundschutz umschalten.
   *
   * Die Regel greift in `isFriendlyFire` fuer Kugeln, Explosionen und
   * Faesser - hier wird nur der Schalter gesetzt und allen gemeldet.
   */
  public handleSetFriendlyFire(client: Client, message: SetFriendlyFireMessage): void {
    if (!this.state.players.has(client.sessionId)) return;
    if (!message || typeof message.friendlyFire !== 'boolean') return;

    this.friendlyFire = message.friendlyFire;
    this.state.friendlyFire = message.friendlyFire;

    this.broadcast('friendly-fire-changed', {
      friendlyFire: message.friendlyFire,
      byId: client.sessionId,
    });

    console.log(
      `[GameRoom] Friendly Fire ${message.friendlyFire ? 'an' : 'aus'} (${client.sessionId})`
    );

    // Der Lobby-Browser zeigt den Schalter im Raum-Eintrag
    void this.room.roomInfo.publishMetadata();
  }
}
