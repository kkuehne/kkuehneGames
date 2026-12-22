import * as THREE from 'three';
import { PLAYER } from '@arena/shared/config/GameConfig';
import { getWeaponStats } from '@arena/shared/weapons/WeaponTypes';
import { muzzleFlashColor, muzzleLightPeak } from '../../weapons/WeaponMeshFactory.ts';

import type {
  EliminatedMessage,
  ExplosionMessage,
  FallDamageMessage,
  FallLandedMessage,
  HealMessage,
  HitMessage,
  MedicHealMessage,
  ProjectileImpactMessage,
  RespawnedMessage,
  WeaponFiredMessage,
} from './NetworkMessages.ts';

import type { GameApp } from '../GameApp.ts';

/**
 * CombatEvents - Treffer, Tod, Respawn, Schuesse, Explosionen und Heilung - alles, was am
 * Spieler oder an einer Figur sichtbar wird.
 *
 * Aus GameApp.hookRoom ausgelagert: gleiche Logik (Rumpf zeichengenau verschoben), die
 * Handler haengen weiterhin am Raum-Objekt im NetworkManager.
 */
export class CombatEvents {
  constructor(private readonly app: GameApp) {}

  public onHit(message: HitMessage): void {
    const ownId = this.app.network?.sessionId;

    // Hitmarker: nur wenn der Treffer von uns kommt
    if (message.byId === ownId && message.id !== ownId) {
      this.app.hud.showHitmarker(false);
      this.app.audio.hit(false);
    }

    if (message.id !== ownId) return;
    this.app.hud.setHealth(message.hp);
    if (typeof message.shield === 'number') this.app.hud.setShield(message.shield);
    this.app.hud.flashDamage();
    // Bei einer Ursache (Sturz, Fass) steht der Klartext ohne "von"
    const hitByPlayer =
      message.byId.length > 0 && message.byId !== message.id;
    this.app.hud.setStatus(
      hitByPlayer ? `getroffen von ${message.byName}` : message.byName
    );

    // Treffer-Zucken an der Figur (in der Egoansicht unsichtbar, aber fuer
    // Mitspieler und die Aussenansicht wichtig)
    this.app.entities.get(message.id)?.flinch();
  }

  public onEliminated(message: EliminatedMessage): void {
    // Nie "Unbekannt": fehlt der Name (alter Server), steht die Ursache da
    const killer =
      message.byName && message.byName.trim().length > 0 && message.byName !== 'Unbekannt'
        ? message.byName
        : 'Umweltschaden';
    const byBot = killer.startsWith('[BOT]');
    this.app.hud.pushKill(killer, message.name, byBot || message.name.startsWith('[BOT]'));

    // Eigener Abschuss: roter Hitmarker
    if (message.byId === this.app.network?.sessionId && message.id !== this.app.network?.sessionId) {
      this.app.hud.showHitmarker(true);
      this.app.audio.hit(true);
    }

    if (message.id === this.app.network?.sessionId) {
      // Bei einer Umwelt-Ursache steht dort "Fallschaden" statt "von Fallschaden"
      const killedByPlayer =
        message.byId.length > 0 && message.byId !== message.id;
      this.app.hud.setStatus(
        killedByPlayer ? `eliminiert von ${killer}` : killer
      );
      this.app.hud.showDeath(message.respawnIn);
    } else {
      this.app.hud.setStatus(`${message.name} wurde von ${killer} eliminiert`);
    }
  }

  public onRespawned(message: RespawnedMessage): void {
    if (message.id !== this.app.network?.sessionId) return;
    this.app.matchControls.applyRespawn(message.x, message.z, message.y);
    this.app.hud.setStatus('wieder im Spiel');
  }

  public onExplosion(message: ExplosionMessage): void {
    const distance = Math.hypot(
      message.x - this.app.body.position.x,
      message.y - (this.app.body.position.y + PLAYER.eyeHeight),
      message.z - this.app.body.position.z
    );

    this.app.camera3d.onExplosion(distance);
    this.app.vfx.explosion(new THREE.Vector3(message.x, message.y, message.z), message.radius);
    // Explosionen sind auf der Minimap ein dicker Ring
    this.app.minimap.addPing(message.x, message.z, true);

    // Eigener Wegstoss: Rakete vor die Fuesse = Rocket-Jump.
    this.app.localMovement.applyExplosionImpulse(message.x, message.y, message.z, message.radius);
  }

  public onProjectileImpact(message: ProjectileImpactMessage): void {
    const point = new THREE.Vector3(message.x, message.y, message.z);

    // Decals, Truemmer und Staub an Bauteilen, Kisten und Boden
    this.app.vfx.impact(
      point,
      new THREE.Vector3(message.nx ?? 0, message.ny ?? 0, message.nz ?? 0).normalize(),
      message.kind
    );

    // Sniper: Strahl vom Lauf bis zum Einschlag
    if (message.weaponId === 'sniper') {
      const shooter = this.app.network?.state?.players.get(message.byId);
      if (shooter) {
        this.app.vfx.beam(
          new THREE.Vector3(shooter.x, shooter.y + PLAYER.eyeHeight, shooter.z),
          point
        );
      }
    }
  }

  // Mechanik der Mitspieler: Schlitten, Pumpe, Muendungsfeuer
  public onWeaponFired(message: WeaponFiredMessage): void {
    // Schuss-Ping auf der Minimap - fuer alle, auch fuer den eigenen Schuss
    const shooter = this.app.network?.state?.players.get(message.id);
    if (shooter) this.app.minimap.addPing(shooter.x, shooter.z);

    // Holzwaende brennen: die Punkte kommen im selben Ereignis
    for (const lick of message.licks ?? []) {
      this.app.vfx.woodFlames(new THREE.Vector3(lick.x, lick.y, lick.z));
    }

    if (message.id === this.app.network?.sessionId) return;

    const entity = this.app.entities.get(message.id);
    if (!entity) return;

    entity.weapon.onShot();
    if (getWeaponStats(message.weaponId).melee) return;
    const point = entity.weapon.muzzleWorldPosition(new THREE.Vector3());

    if (message.weaponId === 'flamethrower') {
      // Mitspieler: Feuerstrom in Blickrichtung der Figur
      const direction = new THREE.Vector3(0, 0, -1).applyQuaternion(entity.group.quaternion);
      this.app.vfx.flameJet(point, direction);
      return;
    }

    if (message.weaponId === 'lmg') {
      const direction = new THREE.Vector3(0, 0, -1).applyQuaternion(entity.group.quaternion);
      this.app.vfx.lmgMuzzleBlast(point, direction);
      return;
    }

    this.app.vfx.muzzleFlash(
      point,
      muzzleFlashColor(message.weaponId),
      muzzleLightPeak(message.weaponId)
    );
  }

  // --- Rucksack: Heilung, Fallschaden, Team-Pakete --------------------
  public onHeal(message: HealMessage): void {
    const ownId = this.app.network?.sessionId;
    // Die passive Sani-Heilung tickt dreimal pro Sekunde - dafuer kein
    // Dauerfeuer an Ringen und Toasts, nur die echte Heilung zeigt VFX.
    const entity = message.passive ? undefined : this.app.entities.get(message.id);

    if (entity) {
      this.app.vfx.healPulse(
        new THREE.Vector3(entity.group.position.x, entity.group.position.y + 1, entity.group.position.z)
      );
    }

    if (message.id !== ownId) return;

    this.app.hud.setHealth(message.hp);
    // Die langsame Selbstheilung des Sanis laeuft sonst als Dauer-Toast
    if (!message.passive) {
      this.app.hud.showPickup(`+${Math.round(message.amount)} HP`, '#5dffa8');
    }
  }

  public onFallDamage(message: FallDamageMessage): void {
    if (message.id !== this.app.network?.sessionId) return;

    this.app.hud.setStatus(
      `Sturz aus ${message.fallDistance.toFixed(1)} m: ${message.damage} Schaden`
    );
    this.app.hud.flashDamage();
    this.app.camera3d.onExplosion(1.5);
  }

  public onFallLanded(message: FallLandedMessage): void {
    if (message.id !== this.app.network?.sessionId) return;
    if (message.exempt === 'glider') this.app.hud.setStatus('Sanft gelandet - Gleitschirm');
  }

  public onMedicHeal(message: MedicHealMessage): void {
    const from = this.app.network?.state?.players.get(message.fromId);
    const to = this.app.network?.state?.players.get(message.toId);
    if (!from || !to) return;

    this.app.vfx.medicBeam(
      new THREE.Vector3(from.x, from.y + 1.2, from.z),
      new THREE.Vector3(to.x, to.y + 1, to.z)
    );
    this.app.vfx.healPulse(new THREE.Vector3(to.x, to.y + 1, to.z));
  }
}
