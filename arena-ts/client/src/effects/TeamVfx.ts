import * as THREE from 'three';
import {
  RibbonTrail,
} from './RibbonTrail.ts';
import { VfxManager } from './VfxManager.ts';
import type { TeamPackView } from './VfxManager.ts';

/**
 * TeamVfx - Teil von VfxManager (ausgelagert, gleiche Logik).
 */
export class TeamVfx {
  constructor(private readonly vfx: VfxManager) {}

  // --- Team-Pakete -------------------------------------------------------
  /**
   * Abgeworfene Munitions-/Baupakete als leuchtende Team-Kisten.
   *
   * Der Server liefert nur Position und Art; Optik, Pulsieren und Aufraeumen
   * passieren hier. Die Kisten sind bewusst hell (HDR) - sie sollen im Bloom
   * leuchten und aus der Ferne sichtbar sein.
   */
  public syncTeamPacks(
    packs: Iterable<{ id: string; kind: string; x: number; y: number; z: number }>,
    delta: number
  ): void {
    this.vfx.packTime += delta;
    const seen = new Set<string>();

    for (const pack of packs) {
      seen.add(pack.id);

      let view = this.vfx.teamPacks.get(pack.id);
      if (!view) {
        view = this.createTeamPack(pack.kind);
        this.vfx.scene.add(view.group);
        this.vfx.teamPacks.set(pack.id, view);
      }

      view.group.position.set(pack.x, pack.y + 0.34, pack.z);
      view.group.rotation.y += delta * 0.7;

      const pulse = 1 + Math.sin(this.vfx.packTime * 4 + view.phase) * 0.05;
      view.group.scale.setScalar(pulse);
      view.material.emissiveIntensity = 1.25 + Math.sin(this.vfx.packTime * 6 + view.phase) * 0.45;
      view.ringMaterial.opacity = 0.4 + Math.sin(this.vfx.packTime * 4 + view.phase) * 0.15;
    }

    for (const [id, view] of [...this.vfx.teamPacks]) {
      if (seen.has(id)) continue;
      this.vfx.disposeGroup(view.group);
      this.vfx.teamPacks.delete(id);
    }
  }

  public createTeamPack(kind: string): TeamPackView {
    const ammo = kind === 'ammo';
    const color = ammo ? 0xffb347 : 0x7dff9a;

    const group = new THREE.Group();

    const material = new THREE.MeshStandardMaterial({
      color: new THREE.Color(color).multiplyScalar(0.8),
      emissive: new THREE.Color(color).multiplyScalar(1.4),
      emissiveIntensity: 1.3,
      roughness: 0.35,
      metalness: 0.45,
    });

    const body = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.42, 0.52), material);
    body.position.y = 0.21;
    group.add(body);

    const lidMaterial = new THREE.MeshStandardMaterial({
      color: 0x1b2432,
      roughness: 0.5,
      metalness: 0.6,
    });
    const lid = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.08, 0.56), lidMaterial);
    lid.position.y = 0.44;
    group.add(lid);

    // Symbol auf dem Deckel: Streifen fuer Munition, Kreuz fuer Bau
    const markMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(color).multiplyScalar(2),
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    if (ammo) {
      for (const offset of [-0.16, 0, 0.16]) {
        const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.01, 0.36), markMaterial);
        stripe.position.set(offset, 0.485, 0);
        group.add(stripe);
      }
    } else {
      const barA = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.01, 0.06), markMaterial);
      barA.position.set(0, 0.485, 0);
      group.add(barA);
      const barB = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.01, 0.34), markMaterial);
      barB.position.set(0, 0.485, 0);
      group.add(barB);
    }

    // Leuchtender Bodenring macht die Kiste auch im Gras sichtbar
    const ringMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(color).multiplyScalar(1.6),
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.56, 24), ringMaterial);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.02;
    group.add(ring);

    return {
      group,
      material,
      ringMaterial,
      phase: Math.random() * Math.PI * 2,
    };
  }

  // --- Heilung -----------------------------------------------------------
  /** Gruener Heil-Strahl vom Sani zum Teamkameraden. */
  public medicBeam(from: THREE.Vector3, to: THREE.Vector3): void {
    const direction = to.clone().sub(from);
    if (direction.lengthSq() < 0.25) return;
    direction.normalize();

    const start = from.clone().addScaledVector(direction, 0.5);
    const layers: Array<{ color: number; width: number; opacity: number }> = [
      { color: 0x3dff9a, width: 0.34, opacity: 0.32 },
      { color: 0xd8ffe8, width: 0.09, opacity: 0.95 },
    ];

    for (const layer of layers) {
      const trail = new RibbonTrail(this.vfx.scene, this.vfx.camera, {
        color: layer.color,
        width: layer.width,
        life: 0.7,
        opacity: layer.opacity,
        taper: 0.7,
        maxPoints: 4,
      });
      trail.push(start);
      trail.push(to);
      trail.release();
      this.vfx.beams.add(trail);
    }
  }

  /** Gruener Impulsring am geheilten Ziel. */
  public healPulse(point: THREE.Vector3): void {
    const material = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0x5dffa8).multiplyScalar(1.9),
      transparent: true,
      opacity: 0.8,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const group = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.35, 0.55, 24), material);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.08;
    group.add(ring);
    group.position.copy(point);

    // Ein einzelner Ring mit Lebenszeit: waechst, steigt leicht und verblasst
    this.vfx.addTimed(group, 0.55, (node, progress) => {
      node.scale.setScalar(1 + progress * 2.4);
      node.position.y = point.y + progress * 0.28;
      material.opacity = 0.8 * (1 - progress);
    });
  }
}
