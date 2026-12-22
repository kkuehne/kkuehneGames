import { PLAYER, WORLD } from '@arena/shared/config/GameConfig';
import { clampToArena } from '@arena/shared/utils/ArenaMath';
import { explosionImpulseAt, EXPLOSION_FEEL } from '@arena/shared/physics/ExplosionImpulse';
import {
  MOVEMENT,
  isInWater,
  moveSpeedFactor,
  swimVerticalSpeed,
} from '@arena/shared/movement/MovementConfig';
import { jumpPadAt, jumpPadLaunch } from '@arena/shared/movement/JumpPads';
import { canSprint } from '@arena/shared/movement/Endurance';
import { FALL_DAMAGE, canOpenGlider } from '@arena/shared/customization/FallDamage';

import type { GameApp } from './GameApp.ts';

/**
 * LocalMovement - die eigene Bewegung, clientseitig vorausgerechnet.
 *
 * Laufen, Sprinten, Ducken, Schwimmen, Sprung, Sprungpad, Explosions-Wegstoss,
 * Gleitschirm und die Landung. Die Figur laesst sich von der Physik bewegen
 * (`PhysicsWorld.moveCharacter`) und danach auf die Arena klemmen; der Server
 * rechnet dieselbe Bewegung autoritativ nach und korrigiert per Zustand.
 *
 * Aus GameApp ausgelagert: gleiche Logik, gleicher Aufruf pro Frame.
 */
export class LocalMovement {
  constructor(private readonly app: GameApp) {}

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
    const me = this.app.network?.state?.players.get(this.app.network.sessionId ?? '');
    if (!me || !me.alive) return;

    const impulse = explosionImpulseAt(
      { x, y, z },
      {
        x: this.app.position.x,
        y: this.app.position.y + PLAYER.eyeHeight * 0.5,
        z: this.app.position.z,
      },
      radius,
      power,
      { upBias: 0.85, minimumUp: 0.6 }
    );

    if (impulse.magnitude < 0.4) return;

    this.app.velocityY += impulse.y;
    this.app.knockX += impulse.x;
    this.app.knockZ += impulse.z;
    this.app.knockTime = Math.max(this.app.knockTime, 0.6);
    this.app.grounded = false;
  }

  public update(delta: number): void {
    const entity = this.app.localEntity;
    const input = this.app.input;
    const state = this.app.network?.state;
    const physics = this.app.physics;
    const character = this.app.character;
    if (!entity || !input || !state) return;

    const me = state.players.get(this.app.network?.sessionId ?? '');
    const canMove = Boolean(me?.alive);

    // Erst loslassen, dann wieder springen duerfen (Aufstehen per Leertaste).
    if (!input.jumpRequested) this.app.jumpLocked = false;

    // See? Dann wird geschwommen, nicht gelaufen.
    const groundY = this.app.worldSetup.terrain ? this.app.worldSetup.terrain.getHeightAt(this.app.position.x, this.app.position.z) : 0;
    const inWater = isInWater(groundY, this.app.position.y);
    this.setSwimming(inWater);

    if (canMove && physics && character) {
      const backpack = this.app.ownBackpack();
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
          input.sprinting && !inWater && !this.app.isProne && canSprint(meEndurance)
            ? PLAYER.sprintMultiplier
            : 1;
        const stance = this.app.isProne ? MOVEMENT.prone.speedFactor : 1;
        const step =
          PLAYER.moveSpeed *
          this.app.currentWeaponStats().moveSpeedMultiplier *
          sprint *
          stance *
          (this.app.gliding ? FALL_DAMAGE.gliderSpeedMultiplier : 1) *
          moveSpeedFactor(inWater, this.app.position.y) *
          delta;

        desiredX = (dirX * cos + dirZ * sin) * step;
        desiredZ = (-dirX * sin + dirZ * cos) * step;
      }

      // Sprungpad: der seitliche Schub klingt im Flug ab
      if (this.app.launchTime > 0) {
        desiredX += this.app.launchX * delta;
        desiredZ += this.app.launchZ * delta;
        const drag = Math.exp(-MOVEMENT.jumpPad.glideDrag * delta);
        this.app.launchX *= drag;
        this.app.launchZ *= drag;
        this.app.launchTime = Math.max(0, this.app.launchTime - delta);
      }

      // Explosions-Wegstoss (Rocket-Jump): seitlich plus einmaliger Schub nach oben
      if (this.app.knockTime > 0) {
        desiredX += this.app.knockX * delta;
        desiredZ += this.app.knockZ * delta;
        const drag = Math.exp(-4.5 * delta);
        this.app.knockX *= drag;
        this.app.knockZ *= drag;
        this.app.knockTime = Math.max(0, this.app.knockTime - delta);
        if (this.app.knockTime === 0) {
          this.app.knockX = 0;
          this.app.knockZ = 0;
        }
      }

      // Wippen der Waffe: weich zwischen Stehen und Laufen ueberblenden
      const moveTarget = length > 0 && this.app.grounded ? 1 : 0;
      this.app.weaponViewSync.moveSpeedRatio += (moveTarget - this.app.weaponViewSync.moveSpeedRatio) * Math.min(1, delta * 8);

      // Leertaste im Liegen steht auf (und springt nicht sofort).
      if (this.app.isProne && input.jumpRequested) this.app.inputActions.setProne(false);

      if (inWater) {
        // Schwimmen: Auftrieb zieht zur Oberflaeche, Leertaste hebt an
        this.app.grounded = false;
        this.app.gliding = false;
        this.app.launchTime = 0;
        this.app.launchX = 0;
        this.app.launchZ = 0;
        this.app.knockTime = 0;
        this.app.knockX = 0;
        this.app.knockZ = 0;
        this.app.velocityY = swimVerticalSpeed(this.app.position.y, input.jumpRequested);
      } else {
        // Gleitschirm: Leertaste im freien Fall ab 3,5 m oeffnet das Segel.
        // Danach sinkt die Figur konstant mit 3,5 m/s statt zu fallen.
        if (
          canOpenGlider({
            backpackId: backpack.id,
            airborne: !this.app.grounded,
            fallDistance: this.app.airbornePeakY - this.app.position.y,
            rearmAt: this.app.glideRearmAt,
            now: performance.now(),
          }) &&
          input.jumpRequested
        ) {
          this.app.gliding = true;
          this.app.velocityY = -FALL_DAMAGE.gliderSinkRate;
          this.app.hud.setStatus('Gleitschirm offen - sanft sinken');
        }

        if (input.jumpRequested && this.app.grounded && !this.app.jumpLocked && performance.now() >= this.app.jumpBlockedUntil) {
          this.app.velocityY = PLAYER.jumpSpeed;
          this.app.grounded = false;
          this.app.airbornePeakY = this.app.position.y;
        }

        // Nur in der Luft wirkt Schwerkraft - sonst wuerde die Figur bei
        // Bodenkontakt langsam in den Boden sinken.
        if (this.app.grounded) {
          this.app.velocityY = 0;
        } else if (this.app.gliding) {
          this.app.velocityY = -FALL_DAMAGE.gliderSinkRate;
        } else {
          const gravity =
            this.app.launchTime > 0
              ? PLAYER.gravity * MOVEMENT.jumpPad.glideGravityScale
              : PLAYER.gravity;
          this.app.velocityY += gravity * delta;
        }
      }

      // Die Physik entscheidet ueber Rampen, Waende, Kanten und Bodenkontakt
      const result = physics.moveCharacter(character, {
        x: desiredX,
        y: this.app.velocityY * delta,
        z: desiredZ,
      });

      // Landung: vor dem Nullsetzen der Fallgeschwindigkeit merken
      const fallSpeed = -this.app.velocityY;
      const wasGrounded = this.app.grounded;
      const wasGliding = this.app.gliding;

      this.app.grounded = result.grounded && !inWater;
      if (this.app.grounded) {
        if (this.app.velocityY <= 0) this.app.velocityY = 0;
        this.app.launchTime = 0;
        this.app.launchX = 0;
        this.app.launchZ = 0;
        this.app.knockTime = 0;
        this.app.knockX = 0;
        this.app.knockZ = 0;

        if (wasGliding) {
          this.app.gliding = false;
          this.app.glideRearmAt = performance.now() + FALL_DAMAGE.gliderRearmMs;
          this.app.hud.setStatus('Gelandet - Gleitschirm in 3 s bereit');
        }
      }

      if (!wasGrounded && result.grounded && fallSpeed > 2) {
        this.app.juice.onLand(fallSpeed);
      }

      this.app.position.set(result.x, result.y, result.z);

      // Hoechster Punkt seit dem Verlassen des Bodens - Grundlage der 3,5-m-Regel
      if (this.app.grounded) this.app.airbornePeakY = this.app.position.y;
      else this.app.airbornePeakY = Math.max(this.app.airbornePeakY, this.app.position.y);

      const beforeX = this.app.position.x;
      const beforeZ = this.app.position.z;
      clampToArena(this.app.position, PLAYER.radius, WORLD.halfSize);

      if (beforeX !== this.app.position.x || beforeZ !== this.app.position.z) {
        physics.setCharacterPosition(character, this.app.position.x, this.app.position.y, this.app.position.z);
      }

      // Steht die Figur auf einem Sprungpad?
      this.tryJumpPad();
    }

    entity.setLocalTransform(this.app.position.x, this.app.position.y, this.app.position.z, input.yaw);
    entity.setGliding(this.app.gliding);

    physics?.step(delta);
  }

  /** Schwimmzustand setzen und einmalig melden (kein Status-Spam). */
  /** Schwimm-Zustand setzen (See = schwimmen statt laufen). */
  public setSwimming(value: boolean): void {
    if (value === this.app.swimming) return;
    this.app.swimming = value;
    this.app.hud.setStatus(value ? 'Schwimmen - im Wasser langsamer' : 'Wieder an Land');
  }

  /**
   * Sprungpad unter den Fuessen: starke Ladung nach oben plus Schub in
   * Richtung Ziel. Der Cooldown verhindert, dass man im Pad klebt.
   */
  /** Steht die Figur auf einem Sprungpad? Dann Schub in Blickrichtung. */
  public tryJumpPad(): void {
    const world = this.app.worldSetup.openWorld;
    if (!world || this.app.swimming) return;

    const now = performance.now();
    if (now < this.app.padCooldownAt) return;

    const pad = jumpPadAt(world.jumpPads, this.app.position.x, this.app.position.y, this.app.position.z);
    if (!pad) return;

    const launch = jumpPadLaunch(pad);
    this.app.velocityY = launch.up;
    this.app.launchX = launch.x;
    this.app.launchZ = launch.z;
    this.app.launchTime = 6;
    this.app.grounded = false;
    this.app.padFlightUntil = now + 6000;
    this.app.padCooldownAt = now + MOVEMENT.jumpPad.cooldownMs;
    this.app.hud.setStatus(`Sprungpad: ${pad.label}`);
  }
}
