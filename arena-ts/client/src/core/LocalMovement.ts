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
        x: this.app.body.position.x,
        y: this.app.body.position.y + PLAYER.eyeHeight * 0.5,
        z: this.app.body.position.z,
      },
      radius,
      power,
      { upBias: 0.85, minimumUp: 0.6 }
    );

    if (impulse.magnitude < 0.4) return;

    this.app.body.velocityY += impulse.y;
    this.app.body.knockX += impulse.x;
    this.app.body.knockZ += impulse.z;
    this.app.body.knockTime = Math.max(this.app.body.knockTime, 0.6);
    this.app.body.grounded = false;
  }

  public update(delta: number): void {
    const entity = this.app.localEntity;
    const input = this.app.input;
    const state = this.app.network?.state;
    const physics = this.app.physics;
    const character = this.app.body.character;
    if (!entity || !input || !state) return;

    const me = state.players.get(this.app.network?.sessionId ?? '');
    const canMove = Boolean(me?.alive);

    // Erst loslassen, dann wieder springen duerfen (Aufstehen per Leertaste).
    if (!input.jumpRequested) this.app.body.jumpLocked = false;

    // See? Dann wird geschwommen, nicht gelaufen.
    const groundY = this.app.worldSetup.terrain ? this.app.worldSetup.terrain.getHeightAt(this.app.body.position.x, this.app.body.position.z) : 0;
    const inWater = isInWater(groundY, this.app.body.position.y);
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
          (this.app.body.gliding ? FALL_DAMAGE.gliderSpeedMultiplier : 1) *
          moveSpeedFactor(inWater, this.app.body.position.y) *
          delta;

        desiredX = (dirX * cos + dirZ * sin) * step;
        desiredZ = (-dirX * sin + dirZ * cos) * step;
      }

      // Sprungpad: der seitliche Schub klingt im Flug ab
      if (this.app.body.launchTime > 0) {
        desiredX += this.app.body.launchX * delta;
        desiredZ += this.app.body.launchZ * delta;
        const drag = Math.exp(-MOVEMENT.jumpPad.glideDrag * delta);
        this.app.body.launchX *= drag;
        this.app.body.launchZ *= drag;
        this.app.body.launchTime = Math.max(0, this.app.body.launchTime - delta);
      }

      // Explosions-Wegstoss (Rocket-Jump): seitlich plus einmaliger Schub nach oben
      if (this.app.body.knockTime > 0) {
        desiredX += this.app.body.knockX * delta;
        desiredZ += this.app.body.knockZ * delta;
        const drag = Math.exp(-4.5 * delta);
        this.app.body.knockX *= drag;
        this.app.body.knockZ *= drag;
        this.app.body.knockTime = Math.max(0, this.app.body.knockTime - delta);
        if (this.app.body.knockTime === 0) {
          this.app.body.knockX = 0;
          this.app.body.knockZ = 0;
        }
      }

      // Wippen der Waffe: weich zwischen Stehen und Laufen ueberblenden
      const moveTarget = length > 0 && this.app.body.grounded ? 1 : 0;
      this.app.weaponViewSync.moveSpeedRatio += (moveTarget - this.app.weaponViewSync.moveSpeedRatio) * Math.min(1, delta * 8);

      // Leertaste im Liegen steht auf (und springt nicht sofort).
      if (this.app.isProne && input.jumpRequested) this.app.inputActions.setProne(false);

      if (inWater) {
        // Schwimmen: Auftrieb zieht zur Oberflaeche, Leertaste hebt an
        this.app.body.grounded = false;
        this.app.body.gliding = false;
        this.app.body.launchTime = 0;
        this.app.body.launchX = 0;
        this.app.body.launchZ = 0;
        this.app.body.knockTime = 0;
        this.app.body.knockX = 0;
        this.app.body.knockZ = 0;
        this.app.body.velocityY = swimVerticalSpeed(this.app.body.position.y, input.jumpRequested);
      } else {
        // Gleitschirm: Leertaste im freien Fall ab 3,5 m oeffnet das Segel.
        // Danach sinkt die Figur konstant mit 3,5 m/s statt zu fallen.
        if (
          canOpenGlider({
            backpackId: backpack.id,
            airborne: !this.app.body.grounded,
            fallDistance: this.app.body.airbornePeakY - this.app.body.position.y,
            rearmAt: this.app.body.glideRearmAt,
            now: performance.now(),
          }) &&
          input.jumpRequested
        ) {
          this.app.body.gliding = true;
          this.app.body.velocityY = -FALL_DAMAGE.gliderSinkRate;
          this.app.hud.setStatus('Gleitschirm offen - sanft sinken');
        }

        if (input.jumpRequested && this.app.body.grounded && !this.app.body.jumpLocked && performance.now() >= this.app.body.jumpBlockedUntil) {
          this.app.body.velocityY = PLAYER.jumpSpeed;
          this.app.body.grounded = false;
          this.app.body.airbornePeakY = this.app.body.position.y;
        }

        // Nur in der Luft wirkt Schwerkraft - sonst wuerde die Figur bei
        // Bodenkontakt langsam in den Boden sinken.
        if (this.app.body.grounded) {
          this.app.body.velocityY = 0;
        } else if (this.app.body.gliding) {
          this.app.body.velocityY = -FALL_DAMAGE.gliderSinkRate;
        } else {
          const gravity =
            this.app.body.launchTime > 0
              ? PLAYER.gravity * MOVEMENT.jumpPad.glideGravityScale
              : PLAYER.gravity;
          this.app.body.velocityY += gravity * delta;
        }
      }

      // Die Physik entscheidet ueber Rampen, Waende, Kanten und Bodenkontakt
      const result = physics.moveCharacter(character, {
        x: desiredX,
        y: this.app.body.velocityY * delta,
        z: desiredZ,
      });

      // Landung: vor dem Nullsetzen der Fallgeschwindigkeit merken
      const fallSpeed = -this.app.body.velocityY;
      const wasGrounded = this.app.body.grounded;
      const wasGliding = this.app.body.gliding;

      this.app.body.grounded = result.grounded && !inWater;
      if (this.app.body.grounded) {
        if (this.app.body.velocityY <= 0) this.app.body.velocityY = 0;
        this.app.body.launchTime = 0;
        this.app.body.launchX = 0;
        this.app.body.launchZ = 0;
        this.app.body.knockTime = 0;
        this.app.body.knockX = 0;
        this.app.body.knockZ = 0;

        if (wasGliding) {
          this.app.body.gliding = false;
          this.app.body.glideRearmAt = performance.now() + FALL_DAMAGE.gliderRearmMs;
          this.app.hud.setStatus('Gelandet - Gleitschirm in 3 s bereit');
        }
      }

      if (!wasGrounded && result.grounded && fallSpeed > 2) {
        this.app.juice.onLand(fallSpeed);
      }

      this.app.body.position.set(result.x, result.y, result.z);

      // Hoechster Punkt seit dem Verlassen des Bodens - Grundlage der 3,5-m-Regel
      if (this.app.body.grounded) this.app.body.airbornePeakY = this.app.body.position.y;
      else this.app.body.airbornePeakY = Math.max(this.app.body.airbornePeakY, this.app.body.position.y);

      const beforeX = this.app.body.position.x;
      const beforeZ = this.app.body.position.z;
      clampToArena(this.app.body.position, PLAYER.radius, WORLD.halfSize);

      if (beforeX !== this.app.body.position.x || beforeZ !== this.app.body.position.z) {
        physics.setCharacterPosition(character, this.app.body.position.x, this.app.body.position.y, this.app.body.position.z);
      }

      // Steht die Figur auf einem Sprungpad?
      this.tryJumpPad();
    }

    entity.setLocalTransform(this.app.body.position.x, this.app.body.position.y, this.app.body.position.z, input.yaw);
    entity.setGliding(this.app.body.gliding);

    physics?.step(delta);
  }

  /** Schwimmzustand setzen und einmalig melden (kein Status-Spam). */
  /** Schwimm-Zustand setzen (See = schwimmen statt laufen). */
  public setSwimming(value: boolean): void {
    if (value === this.app.body.swimming) return;
    this.app.body.swimming = value;
    this.app.hud.setStatus(value ? 'Schwimmen - im Wasser langsamer' : 'Wieder an Land');
  }

  /**
   * Sprungpad unter den Fuessen: starke Ladung nach oben plus Schub in
   * Richtung Ziel. Der Cooldown verhindert, dass man im Pad klebt.
   */
  /** Steht die Figur auf einem Sprungpad? Dann Schub in Blickrichtung. */
  public tryJumpPad(): void {
    const world = this.app.worldSetup.openWorld;
    if (!world || this.app.body.swimming) return;

    const now = performance.now();
    if (now < this.app.body.padCooldownAt) return;

    const pad = jumpPadAt(world.jumpPads, this.app.body.position.x, this.app.body.position.y, this.app.body.position.z);
    if (!pad) return;

    const launch = jumpPadLaunch(pad);
    this.app.body.velocityY = launch.up;
    this.app.body.launchX = launch.x;
    this.app.body.launchZ = launch.z;
    this.app.body.launchTime = 6;
    this.app.body.grounded = false;
    this.app.body.padFlightUntil = now + 6000;
    this.app.body.padCooldownAt = now + MOVEMENT.jumpPad.cooldownMs;
    this.app.hud.setStatus(`Sprungpad: ${pad.label}`);
  }
}
