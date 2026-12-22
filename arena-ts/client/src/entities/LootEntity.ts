import * as THREE from 'three';

import type { LootItemSchema } from '@arena/shared/schema/GameState';
import { rarityStyle, type LootRarity, type LootType } from '@arena/shared/loot/LootTypes';
import { isWeaponId, type WeaponId } from '@arena/shared/weapons/WeaponTypes';

import { WeaponMaterials, createWeaponModel } from '../weapons/WeaponMeshFactory.ts';
import { mergeSiblingMeshes } from '../graphics/MeshMerge.ts';

/**
 * LootEntity - ein aufhebbarer Gegenstand in der Welt.
 *
 * Jedes Item schwebt, dreht sich langsam und traegt einen leuchtenden Ring in
 * der Farbe seiner Seltenheit am Boden. Die Form verraet den Typ:
 * bauchige blaue Glasflasche mit Korken = Leben/Schild, Kiste = Munition,
 * Waffe = das echte Waffenmodell in klein (das MG erkennt man schon am Boden).
 */

interface LootLook {
  color: number;
  rarity: LootRarity;
}

export class LootEntity {
  public readonly group: THREE.Group;

  private readonly spinner: THREE.Group;
  private readonly ring: THREE.Mesh;
  private readonly ringMaterial: THREE.MeshBasicMaterial;
  private readonly halo: THREE.Mesh;
  private readonly haloMaterial: THREE.MeshBasicMaterial;
  private readonly parts: THREE.Mesh[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly baseY: number;
  private readonly phase: number;
  /** Waffenart eines Waffen-Drops (sonst `null`) */
  private readonly weaponId: WeaponId | null;

  public readonly kind: LootType;
  public readonly rarity: LootRarity;

  constructor(schema: LootItemSchema, index = 0) {
    this.kind = (schema.kind as LootType) ?? 'health';
    this.rarity = (schema.rarity as LootRarity) ?? 'common';
    this.baseY = schema.y;
    this.phase = index * 1.7;
    this.weaponId = isWeaponId(schema.weaponId) ? schema.weaponId : null;

    const look: LootLook = {
      color: this.rarity === 'common' ? this.kindColor() : rarityStyle(this.rarity).color,
      rarity: this.rarity,
    };

    this.group = new THREE.Group();
    this.group.position.set(schema.x, this.baseY, schema.z);

    // Bodenring in Seltenheitsfarbe
    this.ringMaterial = new THREE.MeshBasicMaterial({
      // HDR-Farbe: der Seltenheits-Ring darf gluehen (Bloom)
      color: new THREE.Color(rarityStyle(this.rarity).color).multiplyScalar(1.45),
      transparent: true,
      opacity: 0.75,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.32, 0.52, 28), this.ringMaterial);
    this.ring.rotation.x = -Math.PI / 2;
    // Lokal zur Gruppe: die Gruppe steht schon auf der Standflaeche
    // (auch oben auf dem Turm), der Ring liegt 3 cm darueber.
    this.ring.position.y = 0.03;
    this.materials.push(this.ringMaterial);
    this.group.add(this.ring);

    // Weicher Lichtkegel ueber dem Item (billiger als ein echtes Licht)
    this.haloMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(rarityStyle(this.rarity).color).multiplyScalar(1.3),
      transparent: true,
      opacity: 0.07,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.halo = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.8, 16, 1, true), this.haloMaterial);
    this.halo.position.y = 0.4;
    this.materials.push(this.haloMaterial);
    this.group.add(this.halo);

    // Das eigentliche Item dreht sich um die eigene Achse
    this.spinner = new THREE.Group();
    this.spinner.position.y = 0.55;
    this.group.add(this.spinner);

    this.buildShape(look);

    // Teile mit demselben Material innerhalb des Spinners verschmelzen
    // (Flasche: Glas, Munitionskiste: Streifen). Das Item dreht sich als
    // Ganzes - die Teile bewegen sich nicht gegeneinander.
    mergeSiblingMeshes(this.spinner);
  }

  /** Typabhaengige Grundfarbe (wenn keine Seltenheitsfarbe gewuenscht ist). */
  private kindColor(): number {
    if (this.kind === 'health') return 0xef4444;
    if (this.kind === 'shield') return 0x38bdf8;
    if (this.kind === 'ammo') return 0xffb347;
    return 0xfbbf24;
  }

  private buildShape(look: LootLook): void {
    if (this.kind === 'health' || this.kind === 'shield') {
      this.buildPotion(look);
      return;
    }

    if (this.kind === 'ammo') {
      const material = this.solid(look.color);
      // Munitionskiste: flacher Kasten mit drei Patronenstreifen
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.22, 0.26), material);
      this.parts.push(body);
      this.spinner.add(body);

      for (const offset of [-0.1, 0, 0.1]) {
        const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.24, 0.28), material);
        stripe.position.set(offset, 0, 0);
        this.parts.push(stripe);
        this.spinner.add(stripe);
      }
    } else {
      this.buildWeaponModel(look.color);
    }

    // Loot schwebt und dreht sich - bei statischer Schattenkarte kein Wurf
    for (const part of this.parts) part.castShadow = false;
  }

  /** Einfarbiges, leicht leuchtendes Standardmaterial fuer Loot-Teile. */
  private solid(color: number): THREE.MeshStandardMaterial {
    const material = new THREE.MeshStandardMaterial({
      color,
      metalness: 0.35,
      roughness: 0.35,
      emissive: color,
      emissiveIntensity: 0.55,
    });
    this.materials.push(material);
    return material;
  }

  /**
   * Heiltrank und Schildtrank: bauchige blaue Glasflasche mit Korken.
   *
   * Die Flasche ist halbtransparentes Glas (damit die Fuellung durchscheint),
   * innen sitzt eine leuchtende Fluessigkeit, oben ein brauner Korken. Schild
   * ist etwas heller/cyaner als Leben, damit man beide im Flug unterscheidet -
   * die Form bleibt gleich, wie in der Vorlage.
   */
  private buildPotion(look: LootLook): void {
    const glassTint = this.kind === 'shield' ? 0x3f9ade : 0x2f72d6;
    const liquidTint = this.kind === 'shield' ? 0x7fd8ff : 0x6fb4ff;

    const glass = new THREE.MeshStandardMaterial({
      color: glassTint,
      metalness: 0.1,
      roughness: 0.12,
      transparent: true,
      opacity: 0.62,
      emissive: glassTint,
      emissiveIntensity: 0.3,
    });
    const liquid = new THREE.MeshStandardMaterial({
      color: liquidTint,
      metalness: 0.15,
      roughness: 0.25,
      emissive: liquidTint,
      emissiveIntensity: 0.85,
      transparent: true,
      opacity: 0.9,
    });
    const corkMaterial = new THREE.MeshStandardMaterial({
      color: 0x8a5a2b,
      metalness: 0.05,
      roughness: 0.9,
    });
    this.materials.push(glass, liquid, corkMaterial);

    // Bauchiger Koerper
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.15, 16, 12), glass);
    body.scale.set(1, 1.12, 1);
    body.position.y = -0.03;
    this.parts.push(body);
    this.spinner.add(body);

    // Fluessigkeit innen - etwas kleiner, damit der Glasrand sichtbar bleibt
    const fill = new THREE.Mesh(new THREE.SphereGeometry(0.126, 14, 10), liquid);
    fill.scale.set(1, 1.05, 1);
    fill.position.y = -0.035;
    this.parts.push(fill);
    this.spinner.add(fill);

    // Hals, Rand und Korken
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.086, 0.14, 12), glass);
    neck.position.y = 0.15;
    this.parts.push(neck);
    this.spinner.add(neck);

    const lip = new THREE.Mesh(new THREE.TorusGeometry(0.054, 0.012, 8, 16), glass);
    lip.rotation.x = Math.PI / 2;
    lip.position.y = 0.216;
    this.parts.push(lip);
    this.spinner.add(lip);

    const cork = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.056, 0.08, 10), corkMaterial);
    cork.position.y = 0.262;
    this.parts.push(cork);
    this.spinner.add(cork);

    // Der Ring am Boden bleibt in der Seltenheitsfarbe - so ist die Flasche
    // auch im Gras auf einen Blick als Loot zu erkennen.
    void look;
  }

  /**
   * Waffen-Drop: das echte Waffenmodell in klein.
   *
   * Damit sieht man schon am Boden, ob dort ein Maschinengewehr, ein Sniper
   * oder eine Pistole liegt - und die abgelegte Waffe sieht genauso aus wie
   * die in der Hand.
   */
  private buildWeaponModel(color: number): void {
    const weaponId: WeaponId = this.weaponId ?? 'pistol';
    const materials = new WeaponMaterials(color);
    const model = createWeaponModel(weaponId, materials);

    model.root.scale.multiplyScalar(0.62);
    // Lauf zeigt zur Seite: im Drehkarussell bleibt die Silhouette lesbar
    model.root.rotation.y = Math.PI / 2;
    model.flash.visible = false;

    this.spinner.add(model.root);
    for (const material of materials.all) this.materials.push(material);
  }

  /** Schweben, drehen, Ring pulsieren. */
  public update(delta: number, time: number): void {
    this.spinner.rotation.y += delta * 1.6;
    this.spinner.position.y = 0.55 + Math.sin(time * 2 + this.phase) * 0.08;

    const pulse = 0.55 + Math.sin(time * 3 + this.phase) * 0.2;
    this.ringMaterial.opacity = pulse;
    this.haloMaterial.opacity = 0.05 + pulse * 0.06;
    this.group.rotation.y += delta * 0.35;
  }

  public dispose(): void {
    this.group.removeFromParent();
    // Auch die Teile des Waffenmodells (nicht nur `parts`) freigeben
    this.spinner.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
    });
    for (const material of this.materials) material.dispose();
    this.ring.geometry.dispose();
    this.halo.geometry.dispose();
  }
}
