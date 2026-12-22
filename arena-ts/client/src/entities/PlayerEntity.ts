import * as THREE from 'three';

import { PLAYER } from '@arena/shared/config/GameConfig';
import type { Player } from '@arena/shared/schema/GameState';
import {
  normalizeSkinConfig,
  type SkinConfig,
} from '@arena/shared/customization/SkinConfig';
import {
  DEFAULT_WEAPON_ID,
  getWeaponStats,
  isWeaponId,
  type WeaponId,
} from '@arena/shared/weapons/WeaponTypes';
import { normalizeTeamId, type TeamId } from '@arena/shared/teams/TeamConfig';

import { WeaponAttachment } from '../weapons/WeaponAttachment.ts';
import { Nameplate3D } from '../components/Nameplate3D.ts';
import { BurnFlames } from './BurnFlames.ts';
import { HealthBar3D } from './HealthBar3D.ts';
import { CharacterRig } from './CharacterRig.ts';
import { CharacterAnimator, type CharacterMotion } from './CharacterAnimator.ts';
import type { RigBatch } from './RigBatch.ts';
import type { WeaponBatch } from '../weapons/WeaponBatch.ts';

/** Was der Aufrufer ueber die Bewegung weiss (fehlt bei Mitspielern). */
export interface PlayerVisualMotion {
  grounded?: boolean;
  verticalSpeed?: number;
  /** Blickneigung, positiv = nach unten */
  pitch?: number;
}

/** Ueber dieser Geschwindigkeit ist es ein Respawn/Teleport, kein Laufen. */
const TELEPORT_SPEED = 25;
/** Ab dieser Hoehendifferenz pro Frame gilt eine Figur als in der Luft. */
const AIRBORNE_STEP = 0.12;

/**
 * PlayerEntity - eine Spielfigur im 3D-Raum.
 *
 * Statt einer Kapsel traegt sie einen modularen `CharacterRig` (Skin, Akzent,
 * Rucksack) mit Waffe in der Hand, dazu Namensschild und Lebensbalken. Der
 * `CharacterAnimator` laeuft, springt und zuckt bei Treffern anhand der
 * tatsaechlichen Bewegung; die Hitbox bleibt die Rapier-Kapsel des Servers.
 */
export class PlayerEntity {
  public readonly group: THREE.Group;
  public readonly healthBar: HealthBar3D;
  public readonly weapon: WeaponAttachment;
  public readonly nameplate: Nameplate3D;

  public readonly id: string;
  public readonly isLocal: boolean;

  public hp: number;
  public alive: boolean;
  public name: string;
  public isBot = false;
  public weaponId: WeaponId = DEFAULT_WEAPON_ID;
  /** Team im Teammodus ('none' = FFA) */
  public team: TeamId = 'none';
  /** Getarnt im hohen Gras: Namensschild und Lebensbalken verschwinden */
  public concealed = false;
  /** Liege-Stellung aus dem Serverzustand */
  public isProne = false;
  public firstPersonHidden = false;
  /** Kleine Flammen und Loeschdampf aus dem Brand-Zeitstempel */
  public readonly burn = new BurnFlames();
  /** Aktuell dargestellter Look */
  public look: SkinConfig;

  private rig: CharacterRig;
  private animator: CharacterAnimator;
  /** Batch aller Figuren - die Teile der eigenen Figur gehoeren ihm. */
  private readonly rigBatch: RigBatch;
  /** Batch der Waffenteile (statische Teile aller Traeger) */
  private readonly weaponBatch: WeaponBatch;

  private color = 0xffffff;
  /** Sichtbarkeit der eigenen Anzeigen, unabhaengig von der Tarnung */
  private nameplateWanted = true;
  private healthWanted = false;
  private readonly targetPosition = new THREE.Vector3();
  private targetRotationY = 0;

  /** Fuer die Geschwindigkeitsmessung der Animation */
  private readonly previousPosition = new THREE.Vector3();
  private visualSpeed = 0;

  constructor(player: Player, isLocal: boolean, rigBatch: RigBatch, weaponBatch: WeaponBatch) {
    this.id = player.id;
    this.isLocal = isLocal;
    this.hp = player.hp;
    this.alive = player.alive;
    this.name = player.name;
    this.rigBatch = rigBatch;
    this.weaponBatch = weaponBatch;

    this.group = new THREE.Group();
    this.group.position.set(player.x, player.y, player.z);
    this.previousPosition.copy(this.group.position);

    this.look = normalizeSkinConfig({
      skinId: player.skinId,
      accentColor: player.accentColor,
      backpackId: player.backpackId,
    });

    this.rig = new CharacterRig(this.look, player.color, this.rigBatch);
    this.group.add(this.rig.group);
    this.animator = new CharacterAnimator(this.rig);

    // Waffe sitzt am Anhaengepunkt der Brust - der Rig haelt sie mit beiden Haenden
    this.weapon = new WeaponAttachment(player.color, this.weaponBatch);
    this.weapon.group.position.set(0, 0, 0);
    this.weapon.group.rotation.set(0, 0, 0);
    this.rig.weaponMount.add(this.weapon.group);

    // Namensschild oberhalb des Lebensbalkens
    this.nameplate = new Nameplate3D({ offsetY: 2.3 });
    this.group.add(this.nameplate.sprite);

    // Lebensbalken (beim eigenen Spieler nicht noetig - der steht im HUD)
    this.healthBar = new HealthBar3D(PLAYER.maxHp, {
      offsetY: 2.02,
      initialValue: player.hp,
    });
    this.healthWanted = !isLocal;
    this.applyIndicators();
    this.group.add(this.healthBar.sprite);

    this.setName(player.name);
    this.setColor(player.color);
    this.setTeam(normalizeTeamId(player.team));

    this.setWeapon(player.currentWeaponId);

    this.syncFromState(player, true);
    this.applyVisibility();
  }

  public setName(name: string, isBot = this.isBot): void {
    this.name = name;
    this.isBot = isBot;
    this.nameplate.setName(name, isBot);
  }

  /** Namensschild ein-/ausblenden (eigenes in der Egoansicht aus). */
  public setNameplateVisible(visible: boolean): void {
    this.nameplateWanted = visible;
    this.applyIndicators();
  }

  /**
   * Tarnung im hohen Gras.
   *
   * Ein getarnter Spieler verliert fuer Gegner Namensschild **und**
   * Lebensbalken - man sieht nur noch die Figur zwischen den Halmen. Der
   * Ruf kommt aus dem Serverzustand (`player.concealed`), damit Server und
   * Client nie unterschiedlich entscheiden.
   */
  public setConcealed(concealed: boolean): void {
    if (concealed === this.concealed) return;
    this.concealed = concealed;
    this.applyIndicators();
    this.applyVisibility();
  }

  /**
   * Liege-Stellung. Im Liegen und im hohen Gras ist die Figur fuer andere
   * komplett unsichtbar - nicht nur ihr Namensschild.
   */
  public setProne(prone: boolean): void {
    if (prone === this.isProne) return;
    this.isProne = prone;
    this.applyVisibility();
  }

  public setColor(color: number): void {
    this.color = color;
    this.rig.setColor(color);
    this.weapon?.setColor(color);
  }

  /** Teamfarbe auf Namensschild, Ruestung und Bodenmarkierung. */
  public setTeam(team: TeamId): void {
    const next = normalizeTeamId(team);
    if (next === this.team) return;
    this.team = next;
    this.rig.setTeam(next);
    this.nameplate.setTeam(next);
  }

  /**
   * Skin, Akzentfarbe oder Rucksack wechseln.
   *
   * Ein neuer Skin baut den Rig neu (andere Masse), eine neue Akzentfarbe
   * genuegt als Materialwechsel. Die Waffe wandert mit.
   */
  public setLook(next: SkinConfig): void {
    // Die Farben stecken in den Vertex-Farben der Geometrie: eine andere
    // Akzentfarbe ist deshalb ein Neuaufbau, kein Materialwechsel.
    const skinChanged =
      next.skinId !== this.look.skinId ||
      next.backpackId !== this.look.backpackId ||
      next.accentColor !== this.look.accentColor;

    this.look = { ...next };
    if (skinChanged) {
      this.weapon.group.removeFromParent();
      this.rig.dispose();
      this.rig = new CharacterRig(this.look, this.color, this.rigBatch);
      this.group.add(this.rig.group);
      this.rig.weaponMount.add(this.weapon.group);
      // Neuer Rig startet neutral - Teamfarbe wieder aufsetzen
      this.rig.setTeam(this.team);
      // ... und die Sichtbarkeit der Figur (tot, getarnt) ebenfalls
      this.applyVisibility();
      this.animator = new CharacterAnimator(this.rig);
      return;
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
    if (alive === this.alive) return;
    this.alive = alive;
    this.healthWanted = alive && !this.isLocal;
    this.applyIndicators();
    this.applyVisibility();
    if (alive) this.animator.reset();
  }

  /** Sichtbarkeit der Figur: tot oder liegend-getarnt = weg. */
  private applyVisibility(): void {
    const hiddenByGrass = this.concealed && this.isProne && !this.isLocal;
    this.setBodyVisible(this.alive && !hiddenByGrass && !this.firstPersonHidden);
  }

  /**
   * Ganze Figur ein-/ausblenden (auch Egoansicht, Tod, Tarnung).
   *
   * Die Teile zeichnet der Batch der Szene, nicht die Gruppe - `group.visible`
   * allein wuerde einen Toten oder den eigenen Koerper stehen lassen.
   */
  public setBodyVisible(visible: boolean): void {
    this.group.visible = visible;
    this.rig.setVisible(visible);
    // Waffe getrennt ausblenden: ihre Teile liegen im WeaponBatch und folgen
    // dem Rig nicht. Scale 0 kollabiert auch die gebatchten Instanzen.
    this.setWeaponVisible(visible);
  }

  /**
   * Drittperson-Waffe ein-/ausblenden.
   *
   * In der Egoansicht muss sie zu 100 % weg sein - sonst überlagert sie das
   * Kameramodell und flackert beim Laufen. `scale 0` ist der sichere Weg,
   * weil der `WeaponBatch` die MatrixWorld der Teile schreibt.
   */
  public setWeaponVisible(visible: boolean): void {
    this.weapon.group.visible = visible;
    this.weapon.group.scale.setScalar(visible ? 1 : 0);
  }

  /** Namensschild und Lebensbalken nach allen Regeln zusammenschalten. */
  private applyIndicators(): void {
    this.nameplate.setVisible(this.nameplateWanted && !this.concealed);
    this.healthBar.setVisible(this.healthWanted && this.alive && !this.concealed);
  }

  /** Kurzes Zucken beim Treffer (Oberkoerper, Visier-Gluehen). */
  public flinch(): void {
    this.animator.flinch(1);
  }

  /** Uebernimmt Serverwerte. `immediate` setzt ohne Interpolation. */
  public syncFromState(player: Player, immediate = false): void {
    this.targetPosition.set(player.x, player.y, player.z);
    this.targetRotationY = player.ry;

    if (immediate) {
      this.group.position.copy(this.targetPosition);
      this.group.rotation.y = this.targetRotationY;
      this.previousPosition.copy(this.targetPosition);
    }

    this.setHealth(player.hp);
    this.setAlive(player.alive);
    this.burn.set(player.burningUntil ?? 0);
    this.setWeapon(player.currentWeaponId);
    this.setName(player.name, player.isBot);
    this.setTeam(normalizeTeamId(player.team));

    // Patronengurt: der Serverzustand kennt nur das Magazin, nicht die Slots
    // des Rucksacks - fuer die Gurtlaenge reicht das Verhaeltnis zum Grundmagazin.
    const stats = getWeaponStats(isWeaponId(player.currentWeaponId) ? player.currentWeaponId : DEFAULT_WEAPON_ID);
    const capacity = Math.max(1, stats.magazineSize);
    this.weapon.setAmmoRatio(Math.max(0, Math.min(1, (player.ammo ?? 0) / capacity)));

    const look = normalizeSkinConfig({
      skinId: player.skinId,
      accentColor: player.accentColor,
      backpackId: player.backpackId,
    });
    if (
      look.skinId !== this.look.skinId ||
      look.accentColor !== this.look.accentColor ||
      look.backpackId !== this.look.backpackId
    ) {
      this.setLook(look);
    }

    // Gleitschirm: der Server spiegelt nur das Flag, das Segel klappt weich auf
    this.setGliding(player.isGliding === true);
    this.setProne(player.isProne === true);
  }

  /** Segel des Paragleiters auf- oder zuklappen. */
  public setGliding(active: boolean): void {
    this.rig.setGliderOpen(active);
  }

  /**
   * Animation und Waffenmechanik pro Frame.
   *
   * Die Geschwindigkeit wird aus der tatsaechlichen Positionsaenderung
   * gemessen - so laufen eigene Figur, interpolierte Mitspieler und Bots mit
   * demselben Code, ohne dass Tempo uebertragen werden muss.
   */
  public update(delta: number, motion: PlayerVisualMotion = {}): void {
    const dx = this.group.position.x - this.previousPosition.x;
    const dz = this.group.position.z - this.previousPosition.z;
    const dy = this.group.position.y - this.previousPosition.y;
    this.previousPosition.copy(this.group.position);

    let speed = delta > 0 ? Math.hypot(dx, dz) / delta : 0;
    if (speed > TELEPORT_SPEED) speed = 0;
    this.visualSpeed += (speed - this.visualSpeed) * Math.min(1, delta * 12);

    const grounded = motion.grounded ?? Math.abs(dy) < AIRBORNE_STEP;
    const verticalSpeed = motion.verticalSpeed ?? (delta > 0 ? dy / delta : 0);

    const state: CharacterMotion = {
      speed: this.visualSpeed,
      grounded,
      verticalSpeed,
      pitch: motion.pitch ?? 0,
      alive: this.alive,
      prone: this.isProne,
    };
    this.animator.update(delta, state);
    this.rig.updateGlider(delta);
    // Gurt pendelt mit dem Lauftempo (sichtbar bei Mitspielern und in der
    // Aussenansicht; die eigene Ego-Waffe bekommt den Wert aus GameApp)
    this.weapon.setMotion(Math.min(1, this.visualSpeed / 6));
    this.weapon.update(delta);
    this.burn.update(this.group.position, delta);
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
    this.rig.dispose();
    this.nameplate.dispose();
    this.healthBar.dispose();
    this.group.removeFromParent();
  }
}
