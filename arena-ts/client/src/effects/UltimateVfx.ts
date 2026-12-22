import * as THREE from 'three';
import {
  RibbonTrail,
} from './RibbonTrail.ts';
import { VfxManager } from './VfxManager.ts';

/**
 * UltimateVfx - Teil von VfxManager (ausgelagert, gleiche Logik).
 */
export class UltimateVfx {
  constructor(private readonly vfx: VfxManager) {}

  /**
   * Heavy: seismischer Bodenschlag.
   *
   * Boden-Torus 0 -> 8 m, vertikaler Energie-Ring, Erd- und Steinbrocken mit
   * Schwerkraft, Staubwolken und ein helles Bodenlicht unter der Figur.
   */
  public seismicSlam(point: THREE.Vector3, radius: number): void {
    const ground = new THREE.Vector3(point.x, point.y + 0.12, point.z);
    this.vfx.weaponVfx.muzzleFlash(new THREE.Vector3(point.x, point.y + 0.5, point.z), 0xffb14a, 24, 0.45);
    this.vfx.explosionVfx.spawnRocks(point, radius, 26);
    this.vfx.explosionVfx.spawnSparks(point, 0xffd08a, 24, 9);
    this.vfx.explosionVfx.spawnDustCloud(point, radius, 10, 0x8a7f6d);

    const torusMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xff9a2e).multiplyScalar(1.9),
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const torus = new THREE.Mesh(new THREE.TorusGeometry(1, 0.085, 8, 64), torusMaterial);
    torus.rotation.x = -Math.PI / 2;
    torus.position.copy(ground);

    const innerMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xffd9a0).multiplyScalar(2),
      transparent: true,
      opacity: 0.7,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const innerRing = new THREE.Mesh(new THREE.RingGeometry(0.7, 1, 64), innerMaterial);
    innerRing.rotation.x = -Math.PI / 2;
    innerRing.position.copy(ground);

    const verticalMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xffcf8a).multiplyScalar(1.8),
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const vertical = new THREE.Mesh(new THREE.TorusGeometry(1, 0.05, 8, 64), verticalMaterial);
    vertical.position.set(point.x, point.y + radius * 0.22, point.z);

    // Druckwelle auf Brusthoehe: in der Egoansicht liegt der Bodenring sonst
    // unter dem Bild - dieser Ring zieht quer durchs Sichtfeld.
    const airMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xffb166).multiplyScalar(1.5),
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const airRing = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 64), airMaterial);
    airRing.rotation.x = -Math.PI / 2;
    airRing.position.set(point.x, point.y + 0.9, point.z);

    const group = new THREE.Group();
    group.add(torus, innerRing, vertical, airRing);

    this.vfx.addTimed(group, 1.25, (_group, progress) => {
      const spread = radius * (0.15 + progress * 0.95);
      torus.scale.set(spread, spread, 1);
      // Linear statt quadratisch: die Welle soll den ganzen Radius zeigen
      torusMaterial.opacity = 0.85 * (1 - progress * 0.9);

      const quick = Math.min(1, progress * 2.4);
      innerRing.scale.setScalar(radius * (0.2 + quick * 1.05));
      innerMaterial.opacity = 0.7 * (1 - quick);

      vertical.scale.setScalar(radius * (0.35 + progress * 0.8));
      verticalMaterial.opacity = 0.55 * (1 - progress * 0.85);

      airRing.scale.setScalar(radius * (0.25 + progress * 0.85));
      airMaterial.opacity = 0.45 * (1 - progress);
    });
  }

  /**
   * Scout: EMP-Laserstrahl.
   *
   * Dicker blau-violetter Kern mit weissem Innenstrahl, dazu eine
   * spiralfoermige Blitz-Helix um die Achse, ein Muendungslicht und am
   * Zielpunkt eine knisternde EMP-Kugel mit tanzenden Lichtboegen.
   */
  public empBeam(from: THREE.Vector3, to: THREE.Vector3): void {
    const direction = to.clone().sub(from);
    const length = direction.length();
    if (length < 0.6) return;
    const dir = direction.clone().normalize();

    const layers: Array<{ color: number; width: number; opacity: number; life: number }> = [
      { color: 0x5b3bff, width: 1.05, opacity: 0.45, life: 1 },
      { color: 0xa98bff, width: 0.5, opacity: 0.85, life: 0.8 },
      { color: 0xffffff, width: 0.16, opacity: 0.98, life: 0.55 },
    ];
    for (const layer of layers) {
      const trail = new RibbonTrail(this.vfx.scene, this.vfx.camera, {
        color: layer.color,
        width: layer.width,
        life: layer.life,
        opacity: layer.opacity,
        taper: 0.9,
        maxPoints: 4,
      });
      trail.push(from.clone().addScaledVector(dir, 0.4));
      trail.push(to);
      trail.release();
      this.vfx.beams.add(trail);
    }

    this.vfx.weaponVfx.muzzleFlash(from, 0x9f8bff, 34, 0.22);

    // Blitz-Helix: Punkte auf einer Schraube um die Strahlachse
    const outer = new THREE.Group();
    outer.position.copy(from);
    outer.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
    const inner = new THREE.Group();
    outer.add(inner);

    const helixMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xc8b4ff).multiplyScalar(2.6),
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const steps = 44;
    for (let step = 0; step < steps; step += 1) {
      const t = step / steps;
      const angle = t * Math.PI * 10;
      const geometry = new THREE.SphereGeometry(0.045 + (1 - t) * 0.02, 6, 5);
      const spark = new THREE.Mesh(geometry, helixMaterial);
      spark.position.set(Math.cos(angle) * 0.34, Math.sin(angle) * 0.34, t * length * 0.95);
      inner.add(spark);
    }

    this.vfx.addTimed(outer, 0.32, (_group, progress, delta) => {
      inner.rotation.z += delta * 26;
      helixMaterial.opacity = 0.9 * (1 - progress);
    });

    this.empOrb(to);
  }

  /** Knisternde EMP-Kugel am Zielpunkt (Lichtboegen, Ringe, Kern). */
  public empOrb(point: THREE.Vector3): void {
    const group = new THREE.Group();
    group.position.copy(point);

    const coreMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0x9f8bff).multiplyScalar(2.4),
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.7, 16, 12), coreMaterial);
    group.add(core);

    const shellMaterial = new THREE.MeshBasicMaterial({
      color: 0xc8b4ff,
      wireframe: true,
      transparent: true,
      opacity: 0.7,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const shell = new THREE.Mesh(new THREE.IcosahedronGeometry(1.15, 1), shellMaterial);
    group.add(shell);

    const arcMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xffffff).multiplyScalar(1.6),
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const arcs: THREE.Mesh[] = [];
    for (let arc = 0; arc < 6; arc += 1) {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 1.4), arcMaterial);
      mesh.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
      group.add(mesh);
      arcs.push(mesh);
    }

    this.vfx.addTimed(group, 0.75, (_group, progress, delta) => {
      core.scale.setScalar(0.8 + Math.sin(progress * Math.PI * 8) * 0.15 + progress * 0.6);
      coreMaterial.opacity = 0.85 * (1 - progress);
      shellMaterial.opacity = 0.7 * (1 - progress);
      shell.rotation.y += delta * 3;
      shell.rotation.x += delta * 1.7;

      for (const arc of arcs) {
        arc.rotation.z += delta * 12;
        arc.rotation.x += delta * 7;
        // tanzende Lichtboegen: kurze, zufaellige Sprünge
        arc.position.set(
          (Math.random() - 0.5) * 0.7,
          (Math.random() - 0.5) * 0.7,
          (Math.random() - 0.5) * 0.7
        );
      }
    });
  }

  /**
   * Team-Marker nach einem EMP-Treffer.
   *
   * Leuchtender Ring plus Drahtgitter-Kugel ueber der Figur; der Aufrufer
   * blendet ihn nur fuer das eigene Team ein.
   */
  public revealMarker(
    point: THREE.Vector3,
    seconds = 4,
    follow?: () => THREE.Vector3 | null
  ): void {
    const group = new THREE.Group();
    group.position.set(point.x, point.y + 1.9, point.z);

    const ringMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0x9f8bff).multiplyScalar(2),
      transparent: true,
      opacity: 0.8,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.04, 8, 32), ringMaterial);
    group.add(ring);

    const shellMaterial = new THREE.MeshBasicMaterial({
      color: 0x9f8bff,
      wireframe: true,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    const shell = new THREE.Mesh(new THREE.SphereGeometry(0.42, 10, 8), shellMaterial);
    group.add(shell);

    this.vfx.addTimed(group, seconds, (_group, progress, delta) => {
      // Marker laeuft mit: die Schema-Position des Ziels lebt weiter
      const current = follow?.() ?? null;
      if (current) group.position.set(current.x, current.y + 1.9, current.z);
      else group.position.y += Math.sin(progress * Math.PI * 6) * 0.0022;
      ring.rotation.y += delta * 2.2;
      ring.scale.setScalar(1 + Math.sin(progress * Math.PI * 4) * 0.1);
      ringMaterial.opacity = 0.8 * (1 - progress * 0.75);
      shellMaterial.opacity = 0.55 * (1 - progress * 0.8);
    });
  }
}
