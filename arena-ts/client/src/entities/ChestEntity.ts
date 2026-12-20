import * as THREE from 'three';

import type { LootChestSchema } from '@arena/shared/schema/GameState';

/**
 * ChestEntity - eine Loot-Truhe in 3D.
 *
 * Holzkiste mit Metallbaendern, goldenem Schloss und einem Deckel, der beim
 * Oeffnen nach hinten klappt. Der Deckel wird pro Frame weich nachgezogen,
 * damit das Oeffnen nicht springt.
 */

const LID_OPEN_ANGLE = -2.05;

export class ChestEntity {
  public readonly group: THREE.Group;

  private readonly lid: THREE.Group;
  private readonly lock: THREE.Mesh;
  private readonly lockMaterial: THREE.MeshStandardMaterial;
  private readonly glow: THREE.Mesh;
  private readonly glowMaterial: THREE.MeshBasicMaterial;
  private readonly materials: THREE.Material[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];

  private lidAngle = 0;
  private targetAngle = 0;
  private opened = false;
  /** Goldene Truhe (Turmspitze): groesser, goldene Baender, staerkerer Schein */
  private readonly golden: boolean;
  /** Schwebender Leuchtring ueber der goldenen Truhe */
  private beacon: THREE.Mesh | null = null;

  constructor(schema: LootChestSchema) {
    this.golden = schema.tier === 'golden';

    this.group = new THREE.Group();
    this.group.position.set(schema.x, schema.y, schema.z);
    this.group.rotation.y = schema.ry;
    if (this.golden) this.group.scale.setScalar(1.2);

    const wood = this.material({
      color: 0x8a5a33,
      metalness: 0.05,
      roughness: 0.75,
    });
    const darkWood = this.material({ color: 0x6b4225, metalness: 0.05, roughness: 0.8 });
    const metal = this.material(
      this.golden
        ? { color: 0xd9a441, metalness: 0.95, roughness: 0.22, emissive: 0x6b4a12, emissiveIntensity: 0.3 }
        : { color: 0x3f444e, metalness: 0.85, roughness: 0.32 }
    );

    // Korpus
    const body = this.box(1.1, 0.6, 0.8, wood);
    body.position.y = 0.3;
    this.group.add(body);

    // Boden und Metallbaender
    const base = this.box(1.16, 0.08, 0.86, metal);
    base.position.y = 0.04;
    this.group.add(base);

    for (const x of [-0.38, 0.38]) {
      const band = this.box(0.08, 0.62, 0.84, metal);
      band.position.set(x, 0.3, 0);
      this.group.add(band);
    }

    // Deckel: Scharnier an der Rueckkante
    this.lid = new THREE.Group();
    this.lid.position.set(0, 0.6, -0.4);
    this.group.add(this.lid);

    const lidBody = this.box(1.1, 0.16, 0.8, darkWood);
    lidBody.position.set(0, 0.08, 0.4);
    this.lid.add(lidBody);

    const lidBand = this.box(1.12, 0.05, 0.82, metal);
    lidBand.position.set(0, 0.16, 0.4);
    this.lid.add(lidBand);

    // Innenfutter: leuchtet leicht, wenn der Deckel offen steht
    const lining = this.box(1.0, 0.03, 0.7, this.material({
      color: 0xd9a441,
      metalness: 0.55,
      roughness: 0.45,
      emissive: 0x6b4a12,
      emissiveIntensity: 0.35,
    }));
    lining.position.set(0, -0.02, 0.4);
    this.lid.add(lining);

    // Goldenes Schloss vorne am Deckel
    this.lockMaterial = this.material({
      color: 0xfbbf24,
      metalness: 0.85,
      roughness: 0.25,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.35,
    });
    this.lock = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.2, 0.12), this.lockMaterial);
    this.lock.position.set(0, -0.06, 0.84);
    this.lock.castShadow = true;
    this.lid.add(this.lock);

    const keyhole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.022, 0.022, 0.03, 8),
      this.material({ color: 0x3b2b12, metalness: 0.4, roughness: 0.6 })
    );
    keyhole.rotation.x = Math.PI / 2;
    keyhole.position.set(0, -0.06, 0.905);
    this.lid.add(keyhole);

    // Weicher Goldschein am Boden (zeigt: hier gibt es etwas)
    this.glowMaterial = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: this.golden ? 0.34 : 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.materials.push(this.glowMaterial);

    const ringGeometry = new THREE.RingGeometry(0.55, 0.78, 24);
    this.geometries.push(ringGeometry);
    this.glow = new THREE.Mesh(ringGeometry, this.glowMaterial);
    this.glow.rotation.x = -Math.PI / 2;
    this.glow.position.y = 0.02;
    this.group.add(this.glow);

    // Goldene Truhe: schwebender Ring als Leuchtfeuer (im Bloom gut sichtbar)
    if (this.golden) {
      const beaconGeometry = new THREE.TorusGeometry(0.42, 0.035, 8, 32);
      this.geometries.push(beaconGeometry);
      const beacon = new THREE.Mesh(
        beaconGeometry,
        new THREE.MeshBasicMaterial({
          // Knapp ueber 1.0: bleibt golden und laeuft nicht in Weiss aus
          color: new THREE.Color(0xfbbf24).multiplyScalar(1.15),
          transparent: true,
          opacity: 0.9,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      beacon.rotation.x = Math.PI / 2;
      beacon.position.y = 1.75;
      this.materials.push(beacon.material as THREE.Material);
      this.group.add(beacon);
      this.beacon = beacon;
    }

    this.setOpened(schema.isOpened, true);
  }

  public get isOpened(): boolean {
    return this.opened;
  }

  /** Zustand aus dem Server uebernehmen (Deckel faehrt weich auf/zu). */
  public setOpened(opened: boolean, immediate = false): void {
    this.opened = opened;
    this.targetAngle = opened ? LID_OPEN_ANGLE : 0;
    if (immediate) this.lidAngle = this.targetAngle;
  }

  public update(delta: number): void {
    if (Math.abs(this.lidAngle - this.targetAngle) > 0.001) {
      this.lidAngle += (this.targetAngle - this.lidAngle) * Math.min(1, delta * 9);
      this.lid.rotation.x = this.lidAngle;
    }

    // Schloss glueht nur, solange die Truhe zu ist
    this.lockMaterial.emissiveIntensity = this.opened ? 0.05 : 0.35;
    this.lock.visible = !this.opened;
    this.glowMaterial.opacity = this.opened ? 0.06 : this.golden ? 0.34 : 0.22;

    if (this.beacon) {
      // Schweben und leicht pulsieren - ein Leuchtfeuer ueber dem Turm
      const time = performance.now() / 1000;
      this.beacon.position.y = 1.75 + Math.sin(time * 1.6) * 0.07;
      this.beacon.scale.setScalar(1 + Math.sin(time * 2.4) * 0.06);
    }
  }

  public dispose(): void {
    this.group.removeFromParent();
    for (const geometry of this.geometries) geometry.dispose();
    for (const material of this.materials) material.dispose();
  }

  private material(options: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
    const material = new THREE.MeshStandardMaterial(options);
    this.materials.push(material);
    return material;
  }

  private box(width: number, height: number, depth: number, material: THREE.Material): THREE.Mesh {
    const geometry = new THREE.BoxGeometry(width, height, depth);
    this.geometries.push(geometry);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }
}
