import * as THREE from 'three';

import { RibbonTrail } from './RibbonTrail.ts';

/**
 * VfxManager - wuchtige 3D-Effekte fuer Einschlaege und Explosionen.
 *
 * - Einschuss-Decals auf Waenden und Kisten (Pool von max. 60, 10 s sichtbar)
 * - 3D-Truemmer (rotierende Quader in der Farbe des Materials) plus Staubwolke
 * - Raketenexplosion: Lichtblitz, Feuerball, Schockwellen-Ring, dunkle Rauchsaeulen
 *
 * Alles laeuft in einer Update-Schleife; keine Texturen, keine externen Assets.
 */

interface Decal {
  group: THREE.Group;
  age: number;
  position: THREE.Vector3;
}

interface Debris {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  spin: THREE.Vector3;
  life: number;
  maxLife: number;
}

/** Eine leere Patronenhuelse (Maschinengewehr) mit Flug und Drall. */
interface Casing {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  spin: THREE.Vector3;
  life: number;
  maxLife: number;
}

interface Puff {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  velocity: THREE.Vector3;
  life: number;
  maxLife: number;
  grow: number;
  baseOpacity: number;
}

interface Blast {
  fireball: THREE.Mesh;
  fireballMaterial: THREE.MeshBasicMaterial;
  ring: THREE.Mesh;
  ringMaterial: THREE.MeshBasicMaterial;
  age: number;
  life: number;
  radius: number;
}

/** Eine abgeworfene Team-Kiste (Munition oder Bau) auf dem Boden. */
interface TeamPackView {
  group: THREE.Group;
  material: THREE.MeshStandardMaterial;
  ringMaterial: THREE.MeshBasicMaterial;
  phase: number;
}

/**
 * Ein Lichtblitz aus dem festen Pool.
 *
 * Lichter werden NICHT pro Schuss in die Szene gehaengt: jede Aenderung der
 * Lichtanzahl laesst Three.js die Shader aller Materialien neu bauen - bei
 * Dauerfeuer waere das ein Ruckeln pro Kugel. Der Pool liegt dauerhaft in der
 * Szene und wird nur auf Intensitaet 0 heruntergefahren.
 */
interface FlashLight {
  light: THREE.PointLight;
  age: number;
  life: number;
  peak: number;
}

const DECAL_LIFETIME = 10;
const MAX_DECALS = 60;
const FLASH_LIGHT_COUNT = 4;
/** Gleichzeitig fliegende Huelsen (Dauerfeuer!) */
const MAX_CASINGS = 48;
/** Lebensdauer einer Huelse in Sekunden */
const CASING_LIFETIME = 1.2;

export class VfxManager {
  private readonly decals: Decal[] = [];
  private readonly debris: Debris[] = [];
  private readonly casings: Casing[] = [];
  private readonly puffs: Puff[] = [];
  private readonly blasts: Blast[] = [];
  private readonly beams = new Set<RibbonTrail>();
  private readonly flashLights: FlashLight[] = [];
  private readonly teamPacks = new Map<string, TeamPackView>();
  private packTime = 0;
  /** Geometrie und Material der Huelsen werden geteilt, nicht je Schuss neu */
  private casingGeometry: THREE.CylinderGeometry | null = null;
  private casingMaterial: THREE.MeshStandardMaterial | null = null;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.Camera
  ) {
    for (let index = 0; index < FLASH_LIGHT_COUNT; index += 1) {
      const light = new THREE.PointLight(0xffffff, 0, 10, 2);
      light.castShadow = false;
      this.scene.add(light);
      this.flashLights.push({ light, age: 0, life: 1, peak: 0 });
    }
  }

  /**
   * Kurzer Lichtblitz an einer Laufmuendung (oder Explosion).
   *
   * `life` ist die Dauer in Sekunden, `peak` die Startintensitaet.
   */
  public muzzleFlash(point: THREE.Vector3, color: number, peak: number, life = 0.045): void {
    const slot = this.takeFlashLight();

    slot.light.position.copy(point);
    slot.light.color.setHex(color);
    slot.light.distance = Math.max(7, peak * 0.55);
    slot.light.intensity = peak;
    slot.age = 0;
    slot.life = Math.max(0.02, life);
    slot.peak = peak;
  }

  /** Freien (oder am laengsten fertigen) Platz im Licht-Pool nehmen. */
  private takeFlashLight(): FlashLight {
    let best = this.flashLights[0]!;
    let bestProgress = -1;

    for (const slot of this.flashLights) {
      const progress = slot.peak <= 0 ? 2 : slot.age / slot.life;
      if (progress > bestProgress) {
        best = slot;
        bestProgress = progress;
      }
    }

    return best;
  }

  private updateFlashLights(delta: number): void {
    for (const slot of this.flashLights) {
      if (slot.peak <= 0) continue;

      slot.age += delta;
      const rest = 1 - slot.age / slot.life;
      if (rest <= 0) {
        slot.peak = 0;
        slot.light.intensity = 0;
        continue;
      }

      slot.light.intensity = slot.peak * rest * rest;
    }
  }

  /**
   * Strahl vom Lauf zum Einschlag (Sniper): weisser Kern, hellblaue Aura,
   * verblasst ueber 0,8 s. Zwei Punkte reichen - die Flugbahn ist gerade.
   */
  public beam(from: THREE.Vector3, to: THREE.Vector3): void {
    // Startpunkt vor die Kamera ziehen - direkt an der Linse entsteht kein Band
    const direction = to.clone().sub(from);
    if (direction.lengthSq() < 1e-6) return;
    direction.normalize();

    const start = from.clone().addScaledVector(direction, 1.2);
    if (start.distanceToSquared(to) < 0.5) return;

    const layers: Array<{ color: number; width: number; opacity: number }> = [
      { color: 0x9fe8ff, width: 0.3, opacity: 0.28 },
      { color: 0xffffff, width: 0.08, opacity: 0.95 },
    ];

    for (const layer of layers) {
      const trail = new RibbonTrail(this.scene, this.camera, {
        color: layer.color,
        width: layer.width,
        life: 0.8,
        opacity: layer.opacity,
        taper: 0.85,
        maxPoints: 4,
      });

      trail.push(start);
      trail.push(to);
      trail.release();
      this.beams.add(trail);
    }
  }

  /** Einschlag an Wand, Kiste oder Boden. `normal` zeigt aus der Flaeche. */
  public impact(point: THREE.Vector3, normal: THREE.Vector3, kind: string): void {
    if (kind === 'player') return;

    this.spawnDecal(point, normal);

    if (kind === 'piece' || kind === 'crate') {
      this.spawnDebris(point, normal, kind);
      this.spawnDust(point, normal);
    }
  }

  /** Raketenexplosion mit Blitz, Feuerball, Ring und Rauch. */
  public explosion(point: THREE.Vector3, radius: number): void {
    // Blitz aus dem Pool - kein neues Licht in der Szene (siehe FlashLight)
    this.muzzleFlash(point, 0xffffff, 18, 0.4);

    const fireballMaterial = new THREE.MeshBasicMaterial({
      // HDR: die Feuerkugel soll im Bloom ausbrennen
      color: new THREE.Color(0xff6a00).multiplyScalar(2.4),
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const fireball = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 24), fireballMaterial);
    fireball.position.copy(point);
    fireball.scale.setScalar(0.35);
    this.scene.add(fireball);

    const ringMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xffcc88).multiplyScalar(2.0),
      transparent: true,
      opacity: 0.8,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.7, 0.95, 32), ringMaterial);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(point.x, 0.06, point.z);
    this.scene.add(ring);

    this.blasts.push({
      fireball,
      fireballMaterial,
      ring,
      ringMaterial,
      age: 0,
      life: 0.75,
      radius,
    });

    // Dunkle Rauchsaeulen steigen auf
    for (let index = 0; index < 5; index += 1) {
      const material = new THREE.MeshBasicMaterial({
        color: 0x2a2f38,
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
      });
      const geometry = new THREE.SphereGeometry(0.5, 12, 12);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(
        point.x + (Math.random() - 0.5) * radius * 0.9,
        point.y + Math.random() * 0.6,
        point.z + (Math.random() - 0.5) * radius * 0.9
      );
      this.scene.add(mesh);

      this.puffs.push({
        mesh,
        material,
        velocity: new THREE.Vector3(
          (Math.random() - 0.5) * 0.8,
          1.4 + Math.random(),
          (Math.random() - 0.5) * 0.8
        ),
        life: 0,
        maxLife: 1.3 + Math.random() * 0.5,
        grow: 1.8 + Math.random() * 0.6,
        baseOpacity: 0.45,
      });
    }

    // Helle Druckwolke direkt am Zentrum
    for (let index = 0; index < 3; index += 1) {
      const material = new THREE.MeshBasicMaterial({
        color: new THREE.Color(0xffd9a0).multiplyScalar(2.2),
        transparent: true,
        opacity: 0.7,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const geometry = new THREE.SphereGeometry(0.3, 8, 8);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.copy(point);
      this.scene.add(mesh);

      this.puffs.push({
        mesh,
        material,
        velocity: new THREE.Vector3(
          (Math.random() - 0.5) * 3,
          0.6 + Math.random(),
          (Math.random() - 0.5) * 3
        ),
        life: 0,
        maxLife: 0.5,
        grow: 4,
        baseOpacity: 0.7,
      });
    }
  }

  // --- Maschinengewehr ------------------------------------------------------

  /**
   * Muendungsblitz des MGs (Weltkoordinaten).
   *
   * Ein warmes Licht aus dem Pool beleuchtet den runden Kuehlmantel von aussen,
   * dazu zwei kurze Gasblitze quer zur Schussrichtung - genau dort sitzen die
   * Auslassschlitze der Muendungsbremse. Der Stern selbst steckt als Mesh am
   * Waffenmodell (`buildLmgFlash`) und dreht sich mit jedem Schuss zufaellig.
   */
  public lmgMuzzleBlast(point: THREE.Vector3, direction: THREE.Vector3): void {
    this.muzzleFlash(point, 0xffb066, 26, 0.07);

    const side = new THREE.Vector3(-direction.z, 0, direction.x);
    if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
    side.normalize();

    for (const sign of [-1, 1] as const) {
      const material = new THREE.MeshBasicMaterial({
        // HDR: die Gasblitze sollen im Bloom kurz aufleuchten
        color: new THREE.Color(0xffb46a).multiplyScalar(2.2),
        transparent: true,
        opacity: 0.8,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 6), material);
      mesh.position.copy(point).addScaledVector(side, sign * 0.12);
      this.scene.add(mesh);

      this.puffs.push({
        mesh,
        material,
        velocity: side.clone().multiplyScalar(sign * 2.4).setY(0.6),
        life: 0,
        maxLife: 0.15,
        grow: 3.4,
        baseOpacity: 0.8,
      });
    }
  }

  /**
   * Leichter Pulverdampf an der Laufspitze.
   *
   * Kommt, wenn eine lange Salve endet: fuenf kleine Schwaden steigen langsam
   * auf, wachsen und verblassen - heisser Lauf, der ausdampft.
   */
  public powderSmoke(point: THREE.Vector3): void {
    for (let puff = 0; puff < 5; puff += 1) {
      const material = new THREE.MeshBasicMaterial({
        color: 0xeef2f7,
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), material);
      mesh.position
        .copy(point)
        .add(
          new THREE.Vector3(
            (Math.random() - 0.5) * 0.1,
            (Math.random() - 0.5) * 0.06,
            (Math.random() - 0.5) * 0.1
          )
        );
      this.scene.add(mesh);

      this.puffs.push({
        mesh,
        material,
        velocity: new THREE.Vector3(
          (Math.random() - 0.5) * 0.35,
          0.5 + Math.random() * 0.45,
          (Math.random() - 0.5) * 0.35
        ),
        life: 0,
        maxLife: 1.4 + Math.random() * 0.7,
        grow: 2.2,
        baseOpacity: 0.14,
      });
    }
  }

  /** Winziger weisser Rauch-Puff beim Auswurf einer Messinghuelse. */
  public casingPuff(point: THREE.Vector3): void {
    const material = new THREE.MeshBasicMaterial({
      color: 0xeef2f8,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.03, 6, 5), material);
    mesh.position.copy(point);
    this.scene.add(mesh);

    this.puffs.push({
      mesh,
      material,
      velocity: new THREE.Vector3(
        (Math.random() - 0.5) * 0.3,
        0.25 + Math.random() * 0.2,
        (Math.random() - 0.5) * 0.3
      ),
      life: 0,
      maxLife: 0.38,
      grow: 3,
      baseOpacity: 0.3,
    });
  }

  /**
   * Leere Patronenhuelse auswerfen (Maschinengewehr).
   *
   * Kleine Messinghuelse mit Schwerkraft, Drall und Luftwiderstand. Geometrie
   * und Material sind geteilt - bei 6,9 Schuss pro Sekunde waere ein eigenes
   * Material pro Huelse reine Verschwendung. Der Pool ist gedeckelt: kommt eine
   * dazu, fliegt die aelteste raus.
   */
  public ejectCasing(position: THREE.Vector3, velocity: THREE.Vector3): void {
    const geometry = (this.casingGeometry ??= new THREE.CylinderGeometry(0.011, 0.011, 0.038, 6));
    const material = (this.casingMaterial ??= new THREE.MeshStandardMaterial({
      color: 0xd9a441,
      metalness: 1,
      roughness: 0.3,
      emissive: 0x2a1500,
      emissiveIntensity: 0.35,
    }));

    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.copy(position);
    mesh.rotation.set(
      Math.random() * Math.PI,
      Math.random() * Math.PI,
      Math.random() * Math.PI
    );
    mesh.castShadow = false;
    this.scene.add(mesh);

    this.casings.push({
      mesh,
      velocity: velocity.clone(),
      spin: new THREE.Vector3(
        (Math.random() - 0.5) * 16,
        (Math.random() - 0.5) * 10,
        (Math.random() - 0.5) * 18
      ),
      life: 0,
      maxLife: CASING_LIFETIME * (0.8 + Math.random() * 0.4),
    });

    while (this.casings.length > MAX_CASINGS) {
      const oldest = this.casings.shift()!;
      this.scene.remove(oldest.mesh);
    }
  }

  private updateCasings(delta: number): void {
    for (let index = this.casings.length - 1; index >= 0; index -= 1) {
      const casing = this.casings[index]!;
      casing.life += delta;

      if (casing.life >= casing.maxLife) {
        this.scene.remove(casing.mesh);
        this.casings.splice(index, 1);
        continue;
      }

      casing.velocity.y -= 15 * delta;
      // Luftwiderstand: die Huelse wird schnell langsamer und taumelt
      casing.velocity.multiplyScalar(Math.max(0, 1 - 1.1 * delta));
      casing.mesh.position.addScaledVector(casing.velocity, delta);
      casing.mesh.rotation.x += casing.spin.x * delta;
      casing.mesh.rotation.y += casing.spin.y * delta;
      casing.mesh.rotation.z += casing.spin.z * delta;

      // Kurz vor dem Ende schrumpft sie - kein harter Knall beim Verschwinden
      const fade = 1 - casing.life / casing.maxLife;
      casing.mesh.scale.setScalar(0.55 + fade * 0.45);
    }
  }

  public update(delta: number): void {
    this.updateDecals(delta);
    this.updateDebris(delta);
    this.updateCasings(delta);
    this.updatePuffs(delta);
    this.updateBlasts(delta);
    this.updateFlashLights(delta);

    for (const beam of [...this.beams]) {
      if (beam.update(delta)) continue;
      this.beams.delete(beam);
      beam.dispose();
    }
  }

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
    this.packTime += delta;
    const seen = new Set<string>();

    for (const pack of packs) {
      seen.add(pack.id);

      let view = this.teamPacks.get(pack.id);
      if (!view) {
        view = this.createTeamPack(pack.kind);
        this.scene.add(view.group);
        this.teamPacks.set(pack.id, view);
      }

      view.group.position.set(pack.x, pack.y + 0.34, pack.z);
      view.group.rotation.y += delta * 0.7;

      const pulse = 1 + Math.sin(this.packTime * 4 + view.phase) * 0.05;
      view.group.scale.setScalar(pulse);
      view.material.emissiveIntensity = 1.25 + Math.sin(this.packTime * 6 + view.phase) * 0.45;
      view.ringMaterial.opacity = 0.4 + Math.sin(this.packTime * 4 + view.phase) * 0.15;
    }

    for (const [id, view] of [...this.teamPacks]) {
      if (seen.has(id)) continue;
      this.disposeGroup(view.group);
      this.teamPacks.delete(id);
    }
  }

  private createTeamPack(kind: string): TeamPackView {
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
      const trail = new RibbonTrail(this.scene, this.camera, {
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
      this.beams.add(trail);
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
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.35, 0.55, 24), material);
    ring.rotation.x = -Math.PI / 2;
    ring.position.copy(point);
    ring.position.y += 0.08;
    this.scene.add(ring);

    this.puffs.push({
      mesh: ring,
      material,
      velocity: new THREE.Vector3(0, 0.5, 0),
      life: 0,
      maxLife: 0.55,
      grow: 2.4,
      baseOpacity: 0.8,
    });
  }

  public dispose(): void {
    for (const decal of this.decals) this.disposeGroup(decal.group);
    for (const piece of this.debris) this.disposeMesh(piece.mesh);
    for (const casing of this.casings) this.scene.remove(casing.mesh);
    for (const puff of this.puffs) this.disposeMesh(puff.mesh);
    for (const blast of this.blasts) {
      this.disposeMesh(blast.fireball);
      this.disposeMesh(blast.ring);
    }
    for (const pack of this.teamPacks.values()) this.disposeGroup(pack.group);
    this.teamPacks.clear();

    this.decals.length = 0;
    this.debris.length = 0;
    this.casings.length = 0;
    this.puffs.length = 0;
    this.blasts.length = 0;
    this.casingGeometry?.dispose();
    this.casingMaterial?.dispose();
    this.casingGeometry = null;
    this.casingMaterial = null;
    for (const beam of this.beams) beam.dispose();
    this.beams.clear();
  }

  // --- Einschlag ----------------------------------------------------------
  private spawnDecal(point: THREE.Vector3, normal: THREE.Vector3): void {
    // Keine Doppel-Decals: 12 Schrotkugeln treffen oft dieselbe Stelle
    for (const existing of this.decals) {
      if (existing.position.distanceToSquared(point) < 0.06) return;
    }

    const group = new THREE.Group();

    const hole = new THREE.Mesh(
      new THREE.CircleGeometry(0.11, 12),
      new THREE.MeshBasicMaterial({
        color: 0x0b0d12,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      })
    );

    const rim = new THREE.Mesh(
      new THREE.RingGeometry(0.085, 0.125, 12),
      new THREE.MeshBasicMaterial({
        color: 0xffb066,
        transparent: true,
        opacity: 0.65,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );

    group.add(hole, rim);
    group.position.copy(point).addScaledVector(normal, 0.02);

    const facing = normal.lengthSq() > 1e-6 ? normal.clone().normalize() : new THREE.Vector3(0, 1, 0);
    group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), facing);

    this.scene.add(group);
    this.decals.push({ group, age: 0, position: point.clone() });

    if (this.decals.length > MAX_DECALS) {
      const oldest = this.decals.shift();
      if (oldest) this.disposeGroup(oldest.group);
    }
  }

  private spawnDebris(point: THREE.Vector3, normal: THREE.Vector3, kind: string): void {
    const color = kind === 'crate' ? 0x8a6a44 : 0x93a4bd;

    for (let index = 0; index < 6; index += 1) {
      const size = 0.05 + Math.random() * 0.07;
      const material = new THREE.MeshStandardMaterial({
        color,
        roughness: 0.7,
        metalness: 0.2,
      });
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), material);
      mesh.position.copy(point).addScaledVector(normal, 0.05);

      this.scene.add(mesh);
      this.debris.push({
        mesh,
        velocity: new THREE.Vector3(
          normal.x * 2 + (Math.random() - 0.5) * 4,
          normal.y * 2 + 1.5 + Math.random() * 2.5,
          normal.z * 2 + (Math.random() - 0.5) * 4
        ),
        spin: new THREE.Vector3(
          (Math.random() - 0.5) * 12,
          (Math.random() - 0.5) * 12,
          (Math.random() - 0.5) * 12
        ),
        life: 0,
        maxLife: 0.5 + Math.random() * 0.35,
      });
    }
  }

  private spawnDust(point: THREE.Vector3, normal: THREE.Vector3): void {
    for (let index = 0; index < 3; index += 1) {
      const material = new THREE.MeshBasicMaterial({
        color: 0xbfc5cf,
        transparent: true,
        opacity: 0.3,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 8), material);
      mesh.position.copy(point).addScaledVector(normal, 0.08);

      this.scene.add(mesh);
      this.puffs.push({
        mesh,
        material,
        velocity: new THREE.Vector3(
          normal.x * 1.6 + (Math.random() - 0.5) * 1.2,
          normal.y * 1.6 + 0.5 + Math.random(),
          normal.z * 1.6 + (Math.random() - 0.5) * 1.2
        ),
        life: 0,
        maxLife: 0.5 + Math.random() * 0.25,
        grow: 2.4,
        baseOpacity: 0.3,
      });
    }
  }

  // --- Update-Schleifen ---------------------------------------------------
  private updateDecals(delta: number): void {
    for (let index = this.decals.length - 1; index >= 0; index -= 1) {
      const decal = this.decals[index]!;
      decal.age += delta;

      if (decal.age >= DECAL_LIFETIME) {
        this.disposeGroup(decal.group);
        this.decals.splice(index, 1);
      }
    }
  }

  private updateDebris(delta: number): void {
    for (let index = this.debris.length - 1; index >= 0; index -= 1) {
      const piece = this.debris[index]!;
      piece.life += delta;

      if (piece.life >= piece.maxLife) {
        this.disposeMesh(piece.mesh);
        this.debris.splice(index, 1);
        continue;
      }

      piece.velocity.y -= 16 * delta;
      piece.mesh.position.addScaledVector(piece.velocity, delta);
      piece.mesh.rotation.x += piece.spin.x * delta;
      piece.mesh.rotation.y += piece.spin.y * delta;
      piece.mesh.rotation.z += piece.spin.z * delta;

      const fade = 1 - piece.life / piece.maxLife;
      piece.mesh.scale.setScalar(0.4 + fade * 0.6);
    }
  }

  private updatePuffs(delta: number): void {
    for (let index = this.puffs.length - 1; index >= 0; index -= 1) {
      const puff = this.puffs[index]!;
      puff.life += delta;

      if (puff.life >= puff.maxLife) {
        this.disposeMesh(puff.mesh);
        this.puffs.splice(index, 1);
        continue;
      }

      const progress = puff.life / puff.maxLife;
      puff.mesh.position.addScaledVector(puff.velocity, delta);
      puff.velocity.multiplyScalar(1 - delta * 1.2);
      puff.mesh.scale.setScalar(1 + progress * puff.grow);
      puff.material.opacity = puff.baseOpacity * (1 - progress);
    }
  }

  private updateBlasts(delta: number): void {
    for (let index = this.blasts.length - 1; index >= 0; index -= 1) {
      const blast = this.blasts[index]!;
      blast.age += delta;

      const progress = Math.min(1, blast.age / blast.life);
      const growth = Math.min(1, progress * 2.2);

      blast.fireball.scale.setScalar(0.35 + growth * blast.radius * 0.75);
      blast.fireballMaterial.opacity = 0.95 * (1 - progress);

      blast.ring.scale.setScalar(1 + progress * blast.radius * 1.7);
      blast.ringMaterial.opacity = 0.8 * (1 - progress);

      if (progress >= 1) {
        this.disposeMesh(blast.fireball);
        this.disposeMesh(blast.ring);
        this.blasts.splice(index, 1);
      }
    }
  }

  private disposeMesh(mesh: THREE.Mesh): void {
    mesh.removeFromParent();
    mesh.geometry.dispose();
    (mesh.material as THREE.Material).dispose();
  }

  private disposeGroup(group: THREE.Group): void {
    group.removeFromParent();
    group.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      child.geometry.dispose();
      (child.material as THREE.Material).dispose();
    });
  }
}
