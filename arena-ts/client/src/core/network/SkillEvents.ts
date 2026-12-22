import * as THREE from 'three';
import { EXPLOSION_FEEL } from '@arena/shared/physics/ExplosionImpulse';
import { normalizeTeamId } from '@arena/shared/teams/TeamConfig';

import type { CharacterSkillDeniedMessage } from './NetworkMessages.ts';
import type { CharacterSkillEvent } from '@arena/shared/customization/SkinConfig';

import type { GameApp } from '../GameApp.ts';

/**
 * SkillEvents - Spezialangriff (Q): Markierung, Einschlag, Strahl, Treffer und Ablehnung.
 *
 * Aus GameApp.hookRoom ausgelagert: gleiche Logik (Rumpf zeichengenau verschoben), die
 * Handler haengen weiterhin am Raum-Objekt im NetworkManager.
 */
export class SkillEvents {
  constructor(private readonly app: GameApp) {}

  // --- Spezialangriff (Q) ------------------------------------------------
  // Ein Ereignis traegt Markierung, Einschlag, Strahl und Treffer. VFX,
  // Kamera-Shake und Audio haengen allein daran.
  public onCharacterSkill(message: CharacterSkillEvent): void {
    const from = new THREE.Vector3(message.x, message.y, message.z);
    const to = new THREE.Vector3(message.tx, message.ty, message.tz);
    // Wirkung am Ziel und Laerm am Werfer sind zwei verschiedene Distanzen
    const distance = this.app.camera.position.distanceTo(to);
    const sourceDistance = this.app.camera.position.distanceTo(from);

    switch (message.type) {
      case 'tactical_air_strike': {
        if (message.stage === 'warn') {
          const warning = Math.max(0.25, (message.warningMs || 800) / 1000);
          this.app.vfx.airStrikeWarning(to, message.radius, warning);
          this.app.audio.skillWarning(sourceDistance);
          this.app.minimap.addPing(to.x, to.z, true);
          return;
        }
        if (message.stage !== 'impact') return;

        const index = message.impactIndex ?? 1;
        this.app.vfx.airStrikeImpact(to, message.radius, index);
        this.app.audio.skillAirStrike(distance, index);
        this.app.minimap.addPing(to.x, to.z, true);

        // Abgestufter Shake: je naeher am Einschlag, desto mehr Wucht
        const strength = Math.max(0, 1 - distance / 30);
        this.app.camera3d.addShake(0.5 + strength * 0.55);
        this.app.camera3d.quakeCamera(0.2 + strength * 0.5, 0.32);
        this.app.localMovement.applyExplosionImpulse(message.x, message.y, message.z, message.radius + 1.5);
        return;
      }

      case 'seismic_slam': {
        this.app.vfx.seismicSlam(to, message.radius);
        this.app.audio.skillSlam(distance);
        this.app.minimap.addPing(to.x, to.z, true);

        const strength = Math.max(0, 1 - distance / (message.radius * 2.2));
        if (strength > 0) {
          this.app.camera3d.addShake(0.55 * strength);
          this.app.camera3d.quakeCamera(0.35 + strength * 0.65, 0.9);
        }

        // Wer in der Welle steht, fliegt - der Werfer selbst nicht.
        if (message.byId !== this.app.network?.sessionId) {
          this.app.localMovement.applyExplosionImpulse(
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
          this.app.vfx.shurikenCast(from, rays);
          this.app.audio.skillShuriken(sourceDistance);
          this.app.camera3d.addShake(0.12);
          return;
        }
        if (message.stage !== 'hit') return;
        this.app.vfx.shurikenHit(from);
        this.app.audio.skillShurikenHit(distance);
        return;
      }

      case 'emp_laser': {
        this.app.vfx.empBeam(from, to);
        this.app.audio.skillEmp(sourceDistance);
        this.app.camera3d.addShake(0.18);

        // Leuchtende Marker: nur das eigene Team sieht die getroffenen Gegner
        const me = this.app.network?.state?.players.get(this.app.network?.sessionId ?? '');
        const myTeam = normalizeTeamId(me?.team);
        const teamWide = message.team !== 'none';
        if (teamWide && myTeam !== message.team) return;

        for (const hit of message.hits ?? []) {
          if (!hit.markedUntil) continue;
          const seconds = Math.max(0.2, (hit.markedUntil - Date.now()) / 1000);
          // Das Ziel bewegt sich weiter - der Marker laeuft mit
          const target = this.app.network?.state?.players.get(hit.id);
          this.app.vfx.revealMarker(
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
  }

  public onCharacterSkillDenied(message: CharacterSkillDeniedMessage): void {
    if (message.reason === 'cooldown') {
      const seconds = Math.ceil((message.remainingMs ?? 0) / 1000);
      this.app.hud.setStatus(`${message.label ?? 'Spezialangriff'} bereit in ${seconds} s`);
    } else if (message.reason === 'ended') {
      this.app.hud.setStatus('Spezialangriff erst in der naechsten Runde');
    }
  }
}
