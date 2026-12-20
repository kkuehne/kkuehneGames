import * as THREE from 'three';

import type { LootItemSchema } from '@arena/shared/schema/GameState';
import { rarityStyle, type LootRarity, type LootType } from '@arena/shared/loot/LootTypes';

/**
 * LootEntity - ein aufhebbarer Gegenstand in der Welt.
 *
 * Jedes Item schwebt, dreht sich langsam und traegt einen leuchtenden Ring in
 * der Farbe seiner Seltenheit am Boden. Die Form verraet den Typ:
 * Kreuz = Leben, Oktader = Schild, Waffe = kleines Waffenmodell.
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

  public readonly kind: LootType;
  public readonly rarity: LootRarity;

  constructor(schema: LootItemSchema, index = 0) {
    this.kind = (schema.kind as LootType) ?? 'health';
    this.rarity = (schema.rarity as LootRarity) ?? 'common';
    this.baseY = schema.y;
    this.phase = index * 1.7;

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
  }

  /** Typabhaengige Grundfarbe (wenn keine Seltenheitsfarbe gewuenscht ist). */
  private kindColor(): number {
    if (this.kind === 'health') return 0xef4444;
    if (this.kind === 'shield') return 0x38bdf8;
    if (this.kind === 'ammo') return 0xffb347;
    return 0xfbbf24;
  }

  private buildShape(look: LootLook): void {
    const material = new THREE.MeshStandardMaterial({
      color: look.color,
      metalness: 0.35,
      roughness: 0.35,
      emissive: look.color,
      emissiveIntensity: 0.55,
    });
    this.materials.push(material);

    if (this.kind === 'health') {
      // Rotes Kreuz aus zwei Quadern
      const vertical = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.34, 0.1), material);
      const horizontal = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.12, 0.1), material);
      this.parts.push(vertical, horizontal);
      this.spinner.add(vertical, horizontal);
    } else if (this.kind === 'shield') {
      // Schild: flache Achtkant-Scheibe mit Rahmen
      const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.06, 8), material);
      plate.rotation.x = Math.PI / 2;
      this.parts.push(plate);
      this.spinner.add(plate);

      const rim = new THREE.Mesh(
        new THREE.TorusGeometry(0.25, 0.022, 8, 20),
        new THREE.MeshStandardMaterial({
          color: 0xdbeafe,
          metalness: 0.8,
          roughness: 0.25,
          emissive: 0x93c5fd,
          emissiveIntensity: 0.4,
        })
      );
      this.materials.push(rim.material as THREE.Material);
      this.parts.push(rim);
      this.spinner.add(rim);
    } else if (this.kind === 'ammo') {
      // Munitionskiste: flacher Kasten mit drei Patronenstreifen
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.22, 0.26), material);
      this.parts.push(box);
      this.spinner.add(box);

      for (const offset of [-0.1, 0, 0.1]) {
        const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.24, 0.28), material);
        stripe.position.set(offset, 0, 0);
        this.parts.push(stripe);
        this.spinner.add(stripe);
      }
    } else {
      // Waffe: kleiner Korpus mit Lauf
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.1, 0.34), material);
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.3, 10), material);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(0, 0.03, -0.26);

      const grip = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.16, 0.09), material);
      grip.position.set(0, -0.12, 0.06);

      this.parts.push(body, barrel, grip);
      this.spinner.add(body, barrel, grip);
    }

    // Loot schwebt und dreht sich - bei statischer Schattenkarte kein Wurf
    for (const part of this.parts) part.castShadow = false;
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
    for (const part of this.parts) part.geometry.dispose();
    for (const material of this.materials) material.dispose();
    this.ring.geometry.dispose();
    this.halo.geometry.dispose();
  }
}
