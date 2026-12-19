import * as THREE from 'three';

import { PLAYER } from '@arena/shared/config/GameConfig';
import type { Player } from '@arena/shared/schema/GameState';
import { DEFAULT_WEAPON_ID, isWeaponId, type WeaponId } from '@arena/shared/weapons/WeaponTypes';

import { WeaponAttachment } from '../weapons/WeaponAttachment.ts';
import { HealthBar3D } from './HealthBar3D.ts';

const COLOR_PENDING = 0xffffff;

/**
 * PlayerEntity - eine Spielfigur im 3D-Raum.
 *
 * Kapsel mit Visier, Schulterplatte, Namensschild und einem wiederverwendbaren
 * HealthBar3D. Fuer den eigenen Spieler laesst sich die Figur direkt setzen,
 * fuer Mitspieler wird zwischen den Server-Snapshots interpoliert.
 */
export class PlayerEntity {
  public readonly group: THREE.Group;
  public readonly healthBar: HealthBar3D;
  public readonly weapon: WeaponAttachment;

  public readonly id: string;
  public readonly isLocal: boolean;

  public hp: number;
  public alive: boolean;
  public name: string;
  public weaponId: WeaponId = DEFAULT_WEAPON_ID;

  private readonly nameCanvas: HTMLCanvasElement;
  private readonly nameTexture: THREE.CanvasTexture;
  private readonly bodyMaterial: THREE.MeshStandardMaterial;

  private readonly targetPosition = new THREE.Vector3();
  private targetRotationY = 0;

  constructor(player: Player, isLocal: boolean) {
    this.id = player.id;
    this.isLocal = isLocal;
    this.hp = player.hp;
    this.alive = player.alive;
    this.name = player.name;

    this.group = new THREE.Group();
    this.group.position.set(player.x, player.y, player.z);

    this.bodyMaterial = new THREE.MeshStandardMaterial({
      color: COLOR_PENDING,
      roughness: 0.42,
      metalness: 0.3,
      emissive: COLOR_PENDING,
      emissiveIntensity: 0.18,
    });

    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.42, 0.8, 8, 18), this.bodyMaterial);
    body.position.y = 0.98;
    body.castShadow = true;
    this.group.add(body);

    const visorMaterial = new THREE.MeshStandardMaterial({
      color: 0x08111f,
      emissive: 0xbfe9ff,
      emissiveIntensity: 1.6,
      roughness: 0.2,
      metalness: 0.6,
    });
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.2, 0.12), visorMaterial);
    visor.position.set(0, 1.34, -0.34);
    visor.castShadow = true;
    this.group.add(visor);

    const shoulderMaterial = new THREE.MeshStandardMaterial({
      color: COLOR_PENDING,
      roughness: 0.5,
      metalness: 0.45,
      emissive: COLOR_PENDING,
      emissiveIntensity: 0.1,
    });
    const shoulder = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.16, 0.34), shoulderMaterial);
    shoulder.position.set(0, 1.12, 0);
    shoulder.castShadow = true;
    this.group.add(shoulder);

    const feetMaterial = new THREE.MeshStandardMaterial({ color: 0x101a2b, roughness: 0.7 });
    const feet = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.42, 0.14, 16), feetMaterial);
    feet.position.y = 0.07;
    feet.castShadow = true;
    this.group.add(feet);

    // Namensschild
    this.nameCanvas = document.createElement('canvas');
    this.nameCanvas.width = 256;
    this.nameCanvas.height = 64;
    this.nameTexture = new THREE.CanvasTexture(this.nameCanvas);
    this.nameTexture.colorSpace = THREE.SRGBColorSpace;
    const nameSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: this.nameTexture, transparent: true, depthWrite: false })
    );
    nameSprite.scale.set(2.2, 0.55, 1);
    nameSprite.position.y = 2.15;
    this.group.add(nameSprite);

    // Lebensbalken (beim eigenen Spieler nicht noetig - der steht im HUD)
    this.healthBar = new HealthBar3D(PLAYER.maxHp, {
      offsetY: 2.75,
      initialValue: player.hp,
    });
    this.healthBar.setVisible(!isLocal);
    this.group.add(this.healthBar.sprite);

    this.setName(player.name);
    this.setColor(player.color);

    this.weapon = new WeaponAttachment(player.color);
    this.group.add(this.weapon.group);
    this.setWeapon(player.currentWeaponId);

    this.syncFromState(player, true);
  }

  public setName(name: string): void {
    this.name = name;

    const context = this.nameCanvas.getContext('2d');
    if (!context) return;

    context.clearRect(0, 0, this.nameCanvas.width, this.nameCanvas.height);
    context.font = 'bold 30px "Segoe UI", system-ui, sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillStyle = '#e8eefc';
    context.fillText(name, this.nameCanvas.width / 2, this.nameCanvas.height / 2);
    this.nameTexture.needsUpdate = true;
  }

  public setColor(color: number): void {
    this.bodyMaterial.color.setHex(color);
    this.bodyMaterial.emissive.setHex(color);
    this.weapon?.setColor(color);

    const shoulder = this.group.children[2];
    if (shoulder instanceof THREE.Mesh) {
      const material = shoulder.material as THREE.MeshStandardMaterial;
      material.color.setHex(color);
      material.emissive.setHex(color);
    }
  }

  /** Waffe anhand der Serverangabe wechseln (unbekannte Werte werden ignoriert). */
  public setWeapon(weaponId: unknown): void {
    const id = isWeaponId(weaponId) ? weaponId : DEFAULT_WEAPON_ID;
    this.weaponId = id;
    this.weapon.setWeapon(id);
  }

  public setHealth(hp: number): void {
    this.hp = hp;
    this.healthBar.setValue(hp);
  }

  public setAlive(alive: boolean): void {
    this.alive = alive;
    this.group.visible = alive;
    this.healthBar.setVisible(alive && !this.isLocal);
  }

  /** Uebernimmt Serverwerte. `immediate` setzt ohne Interpolation. */
  public syncFromState(player: Player, immediate = false): void {
    this.targetPosition.set(player.x, player.y, player.z);
    this.targetRotationY = player.ry;

    if (immediate) {
      this.group.position.copy(this.targetPosition);
      this.group.rotation.y = this.targetRotationY;
    }

    this.setHealth(player.hp);
    this.setAlive(player.alive);
    this.setWeapon(player.currentWeaponId);
  }

  /** Direkte Positionierung der eigenen Figur (Client-Vorhersage). */
  public setLocalTransform(x: number, y: number, z: number, rotationY: number): void {
    this.group.position.set(x, y, z);
    this.group.rotation.y = rotationY;
    this.targetPosition.set(x, y, z);
    this.targetRotationY = rotationY;
  }

  /** Weiches Nachziehen der Mitspieler. */
  public interpolate(delta: number, smoothing = 14): void {
    if (this.isLocal) return;

    const factor = 1 - Math.exp(-smoothing * delta);
    this.group.position.lerp(this.targetPosition, factor);

    let difference = this.targetRotationY - this.group.rotation.y;
    difference = Math.atan2(Math.sin(difference), Math.cos(difference));
    this.group.rotation.y += difference * factor;
  }

  public dispose(): void {
    this.weapon.dispose();
    this.healthBar.dispose();
    this.nameTexture.dispose();
    this.bodyMaterial.dispose();
    this.group.removeFromParent();
  }
}
