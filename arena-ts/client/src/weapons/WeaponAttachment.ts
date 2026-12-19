import * as THREE from 'three';

import type { WeaponId } from '@arena/shared/weapons/WeaponTypes';

/**
 * WeaponAttachment - 3D-Waffenmodell, das an einer PlayerEntity hängt.
 *
 * Baut die Modelle aus einfachen Three.js-Primitiven und tauscht sie beim
 * Waffenwechsel aus. Der Aufbau ist bewusst wiederverwendbar: jede Spielfigur
 * bekommt eine Instanz, egal ob eigener Spieler oder Mitspieler.
 */
export class WeaponAttachment {
  public readonly group: THREE.Group;

  private readonly bodyMaterial: THREE.MeshStandardMaterial;
  private readonly accentMaterial: THREE.MeshStandardMaterial;
  private readonly glowMaterial: THREE.MeshStandardMaterial;

  private currentWeapon: WeaponId | null = null;
  private model: THREE.Group | null = null;

  constructor(color = 0x38bdf8) {
    this.group = new THREE.Group();

    // Wird rechts an der Figur getragen, deutlich ausserhalb der Kapsel
    // (Radius 0.42) und leicht nach aussen gedreht, damit der Lauf in der
    // Third-Person-Ansicht von hinten sichtbar bleibt.
    this.group.position.set(0.68, 1.1, -0.42);
    this.group.rotation.y = -0.28;

    this.bodyMaterial = new THREE.MeshStandardMaterial({
      color: 0x1c2637,
      roughness: 0.45,
      metalness: 0.65,
    });

    this.accentMaterial = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.4,
      metalness: 0.5,
      emissive: color,
      emissiveIntensity: 0.25,
    });

    this.glowMaterial = new THREE.MeshStandardMaterial({
      color: 0x0b1120,
      emissive: 0xbfe9ff,
      emissiveIntensity: 1.4,
      roughness: 0.2,
      metalness: 0.4,
    });
  }

  public get weaponId(): WeaponId | null {
    return this.currentWeapon;
  }

  /** Wechselt das Modell, wenn sich die Waffe aendert. */
  public setWeapon(weaponId: WeaponId): void {
    if (this.currentWeapon === weaponId) return;
    this.currentWeapon = weaponId;

    if (this.model) {
      this.group.remove(this.model);
      this.disposeGroup(this.model);
      this.model = null;
    }

    this.model = this.buildModel(weaponId);
    this.group.add(this.model);
  }

  /** Figurfarbe auf die Waffe uebertragen. */
  public setColor(color: number): void {
    this.accentMaterial.color.setHex(color);
    this.accentMaterial.emissive.setHex(color);
  }

  public dispose(): void {
    if (this.model) {
      this.group.remove(this.model);
      this.disposeGroup(this.model);
      this.model = null;
    }
    this.bodyMaterial.dispose();
    this.accentMaterial.dispose();
    this.glowMaterial.dispose();
    this.group.removeFromParent();
  }

  // --- Modelle ------------------------------------------------------------
  private buildModel(weaponId: WeaponId): THREE.Group {
    switch (weaponId) {
      case 'shotgun':
        return this.buildShotgun();
      case 'blaster':
        return this.buildBlaster();
      case 'pistol':
      default:
        return this.buildPistol();
    }
  }

  /** Pistole: kurzer Lauf, kompakter Griff. */
  private buildPistol(): THREE.Group {
    const group = new THREE.Group();
    group.scale.setScalar(1.25);

    const slide = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.13, 0.42), this.bodyMaterial);
    slide.position.set(0, 0, -0.12);
    slide.castShadow = true;
    group.add(slide);

    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.26, 0.13), this.accentMaterial);
    grip.position.set(0, -0.17, 0.02);
    grip.rotation.x = -0.22;
    grip.castShadow = true;
    group.add(grip);

    const muzzle = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.1, 10), this.glowMaterial);
    muzzle.rotation.x = Math.PI / 2;
    muzzle.position.set(0, 0.01, -0.36);
    group.add(muzzle);

    return group;
  }

  /** Schrotflinte: breiter Doppellauf mit Kolben. */
  private buildShotgun(): THREE.Group {
    const group = new THREE.Group();
    group.scale.setScalar(1.1);

    const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.16, 0.34), this.accentMaterial);
    receiver.position.set(0, 0, 0.02);
    receiver.castShadow = true;
    group.add(receiver);

    // zwei Laeufe nebeneinander - daher "breiter Lauf"
    for (const offset of [-0.055, 0.055]) {
      const barrel = new THREE.Mesh(
        new THREE.CylinderGeometry(0.055, 0.055, 0.78, 12),
        this.bodyMaterial
      );
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(offset, 0.02, -0.5);
      barrel.castShadow = true;
      group.add(barrel);
    }

    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.15, 0.3), this.bodyMaterial);
    stock.position.set(0, -0.06, 0.3);
    stock.rotation.x = 0.12;
    stock.castShadow = true;
    group.add(stock);

    const glow = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.05, 0.06), this.glowMaterial);
    glow.position.set(0, 0.02, -0.9);
    group.add(glow);

    return group;
  }

  /** Blaster: langes, schlankes Rohr mit leuchtender Spitze. */
  private buildBlaster(): THREE.Group {
    const group = new THREE.Group();

    const core = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.36), this.bodyMaterial);
    core.position.set(0, 0, 0.02);
    core.castShadow = true;
    group.add(core);

    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.045, 0.06, 1.05, 12),
      this.accentMaterial
    );
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.02, -0.66);
    barrel.castShadow = true;
    group.add(barrel);

    const emitter = new THREE.Mesh(new THREE.SphereGeometry(0.085, 12, 12), this.glowMaterial);
    emitter.position.set(0, 0.02, -1.18);
    group.add(emitter);

    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.24, 0.12), this.accentMaterial);
    grip.position.set(0, -0.16, 0.08);
    grip.rotation.x = -0.2;
    grip.castShadow = true;
    group.add(grip);

    return group;
  }

  private disposeGroup(group: THREE.Group): void {
    group.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      child.geometry.dispose();
      // Materialien werden geteilt - hier nicht entsorgen
    });
  }
}
