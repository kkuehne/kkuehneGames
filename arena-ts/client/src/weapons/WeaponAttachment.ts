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
  /** Drehbares Laufbuendel (nur Minigun) */
  private spinPart: THREE.Object3D | null = null;
  /** Laeufe der Minigun: gluehen mit der Hitze */
  private heatMaterial: THREE.MeshStandardMaterial | null = null;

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
    this.heatMaterial?.dispose();
    this.spinPart = null;
    this.heatMaterial = null;

    if (this.model) {
      this.group.remove(this.model);
      this.disposeGroup(this.model);
      this.model = null;
    }

    this.model = this.buildModel(weaponId);
    this.group.add(this.model);
  }

  /** Drehwinkel des Laufbuendels (Radiant). Nur die Minigun hat eines. */
  public setSpin(angle: number): void {
    if (this.spinPart) this.spinPart.rotation.z = angle;
  }

  /** Hitze 0..1: die Laeufe gluehen rot-orange. */
  public setHeat(ratio: number): void {
    if (!this.heatMaterial) return;
    const value = Math.max(0, Math.min(1, ratio));
    this.heatMaterial.emissiveIntensity = value * 2.6;
    this.heatMaterial.emissive.setRGB(1, 0.15 + 0.5 * (1 - value), 0.05);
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
      case 'sniper':
        return this.buildSniper();
      case 'minigun':
        return this.buildMinigun();
      case 'rocket':
        return this.buildRocket();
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

  /** Scharfschuetze: langer Lauf, Zielfernrohr, Kolben. */
  private buildSniper(): THREE.Group {
    const group = new THREE.Group();
    // Lange Waffe: kleiner skalieren und vom Kamera-Nahbereich wegziehen
    group.scale.setScalar(0.78);
    group.position.z = -0.22;

    const body = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.17, 0.66), this.bodyMaterial);
    body.position.set(0, 0, 0.06);
    body.castShadow = true;
    group.add(body);

    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.034, 0.04, 1.45, 10),
      this.bodyMaterial
    );
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.02, -0.98);
    barrel.castShadow = true;
    group.add(barrel);

    // Zielfernrohr mit leuchtender Linse
    const scope = new THREE.Mesh(
      new THREE.CylinderGeometry(0.062, 0.062, 0.44, 12),
      this.accentMaterial
    );
    scope.rotation.x = Math.PI / 2;
    scope.position.set(0, 0.18, -0.08);
    scope.castShadow = true;
    group.add(scope);

    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.05, 12), this.glowMaterial);
    lens.position.set(0, 0.18, -0.31);
    lens.rotation.y = Math.PI;
    group.add(lens);

    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.14, 0.42), this.bodyMaterial);
    stock.position.set(0, -0.05, 0.52);
    stock.castShadow = true;
    group.add(stock);

    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.22, 0.12), this.accentMaterial);
    grip.position.set(0, -0.16, 0.16);
    grip.rotation.x = -0.18;
    grip.castShadow = true;
    group.add(grip);

    return group;
  }

  /** Minigun: sechs Laeufe im Kranz, drehbares Buendel. */
  private buildMinigun(): THREE.Group {
    const group = new THREE.Group();
    group.scale.setScalar(0.68);
    group.position.z = -0.22;

    const heatMaterial = new THREE.MeshStandardMaterial({
      color: 0x39404d,
      roughness: 0.35,
      metalness: 0.85,
      emissive: 0xff3300,
      emissiveIntensity: 0,
    });
    this.heatMaterial = heatMaterial;

    const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.24, 0.42), this.bodyMaterial);
    receiver.position.set(0, 0, 0.16);
    receiver.castShadow = true;
    group.add(receiver);

    // Munitionskasten seitlich
    const ammoBox = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.2, 0.3), this.accentMaterial);
    ammoBox.position.set(0.24, -0.06, 0.12);
    group.add(ammoBox);

    const barrels = new THREE.Group();
    barrels.position.set(0, 0, -0.55);

    for (let index = 0; index < 6; index += 1) {
      const angle = (index / 6) * Math.PI * 2;
      const barrel = new THREE.Mesh(
        new THREE.CylinderGeometry(0.028, 0.028, 1.0, 8),
        heatMaterial
      );
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(Math.cos(angle) * 0.085, Math.sin(angle) * 0.085, 0);
      barrel.castShadow = true;
      barrels.add(barrel);
    }

    const frontRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.1, 0.018, 6, 16),
      this.accentMaterial
    );
    frontRing.position.set(0, 0, -0.5);
    barrels.add(frontRing);

    group.add(barrels);
    this.spinPart = barrels;

    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.24, 0.12), this.accentMaterial);
    grip.position.set(0, -0.2, 0.28);
    grip.rotation.x = -0.15;
    grip.castShadow = true;
    group.add(grip);

    return group;
  }

  /** Raketenwerfer: dickes Rohr, rote Spitze, gluehendes Heck. */
  private buildRocket(): THREE.Group {
    const group = new THREE.Group();
    group.scale.setScalar(0.72);
    group.position.z = -0.2;

    const tube = new THREE.Mesh(
      new THREE.CylinderGeometry(0.15, 0.15, 1.0, 12),
      this.bodyMaterial
    );
    tube.rotation.x = Math.PI / 2;
    tube.position.set(0, 0.02, -0.3);
    tube.castShadow = true;
    group.add(tube);

    const muzzle = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.03, 8, 16), this.accentMaterial);
    muzzle.position.set(0, 0.02, -0.8);
    group.add(muzzle);

    const warhead = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.34, 10), this.accentMaterial);
    warhead.rotation.x = -Math.PI / 2;
    warhead.position.set(0, 0.02, -1.02);
    group.add(warhead);

    const glow = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 8), this.glowMaterial);
    glow.position.set(0, 0.02, 0.12);
    group.add(glow);

    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.24, 0.14), this.accentMaterial);
    grip.position.set(0, -0.2, 0.02);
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
