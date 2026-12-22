import * as THREE from 'three';

import type { ProjectileKind } from '@arena/shared/weapons/WeaponTypes';

import { RibbonTrail } from '../effects/RibbonTrail.ts';

/**
 * ProjectileEntity - Optik eines einzelnen Projektils.
 *
 * Jeder Typ hat eine eigene, raeumliche Spur (RibbonTrail):
 * - Sniper: dicker Strahl mit weissem Kern und hellblauer Aura, 0,8 s Nachleuchten
 * - Minigun/Blaster: orange-gelbe Lichtbaender hinter jedem Geschoss
 * - Schrot: feine, helle Luftspur
 * - Rakete: grosses Mesh mit flackernder Flamme und voluminoeser Rauchfahne
 */

interface SmokePuff {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  velocity: THREE.Vector3;
  baseScale: number;
}

const FORWARD = new THREE.Vector3(0, 0, 1);
const MAX_SMOKE = 60;

function cylinderAlongZ(
  radiusTop: number,
  radiusBottom: number,
  length: number,
  segments = 10
): THREE.CylinderGeometry {
  const geometry = new THREE.CylinderGeometry(radiusTop, radiusBottom, length, segments);
  geometry.rotateX(Math.PI / 2);
  return geometry;
}

export class ProjectileEntity {
  public readonly group = new THREE.Group();

  private readonly scene: THREE.Scene;
  private readonly kind: ProjectileKind;
  private readonly ribbons: Set<RibbonTrail>;
  private readonly camera: THREE.Camera;
  private readonly ownMaterials: THREE.Material[] = [];
  private readonly ownGeometries: THREE.BufferGeometry[] = [];
  private readonly velocity = new THREE.Vector3();
  private readonly targetPosition = new THREE.Vector3();
  private readonly smoke: SmokePuff[] = [];

  private trails: RibbonTrail[] = [];
  private flame: THREE.Mesh | null = null;
  private flameMaterial: THREE.MeshBasicMaterial | null = null;
  /** Shuriken: innerer Stern, der sich unabhaengig vom Flug dreht */
  private spinner: THREE.Object3D | null = null;
  private smokeTimer = 0;
  private initialized = false;

  /** Zusatz-Optik: MG-Leuchtspur (und ob sie "hell" sein soll). */
  private readonly lmgTracer: boolean;
  private readonly lmgBright: boolean;

  constructor(
    scene: THREE.Scene,
    kind: ProjectileKind,
    color: number,
    camera: THREE.Camera,
    ribbons: Set<RibbonTrail>,
    options: { lmg?: boolean; bright?: boolean } = {}
  ) {
    this.scene = scene;
    this.kind = kind;
    this.camera = camera;
    this.ribbons = ribbons;
    this.lmgTracer = options.lmg === true;
    this.lmgBright = options.bright === true;
    this.build(color);
  }

  public get position(): THREE.Vector3 {
    return this.group.position;
  }

  public update(
    delta: number,
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number
  ): void {
    this.velocity.set(vx, vy, vz);
    this.targetPosition.set(x, y, z);

    if (!this.initialized) {
      this.group.position.copy(this.targetPosition);
      this.initialized = true;
    } else {
      this.group.position.addScaledVector(this.velocity, delta);
      if (this.group.position.distanceTo(this.targetPosition) > 3) {
        this.group.position.copy(this.targetPosition);
      }
    }

    const speed = this.velocity.length();
    if (speed > 1e-3) {
      const direction = this.velocity.clone().multiplyScalar(1 / speed);
      this.group.quaternion.setFromUnitVectors(FORWARD, direction);
    }

    const pos = this.group.position;
    for (const trail of this.trails) trail.push(pos);

    if (this.kind === 'rocket') {
      this.updateFlame(delta);
      this.updateSmoke(delta);
    }
    // Neon-Wurfstern: ultraschnelle Drehung um die Flugachse
    if (this.spinner) this.spinner.rotation.z += delta * 46;
    this.updateSmokeParticles(delta);
  }

  public dispose(): void {
    this.scene.remove(this.group);
    this.disposeObject(this.group);

    // Baender bleiben stehen und verblassen (Sniper-Strahl, Tracer)
    for (const trail of this.trails) trail.release();
    this.trails = [];

    for (const puff of this.smoke) {
      this.scene.remove(puff.mesh);
      puff.mesh.geometry.dispose();
      puff.material.dispose();
    }
    this.smoke.length = 0;

    for (const material of this.ownMaterials) material.dispose();
    for (const geometry of this.ownGeometries) geometry.dispose();
  }

  // --- Aufbau -------------------------------------------------------------
  private build(color: number): void {
    // MG: kraeftige gold-orange Leuchtspur statt der kleinen Pistolenkugel
    if (this.lmgTracer) {
      this.buildLmgTracer();
      return;
    }

    switch (this.kind) {
      case 'tracer':
        this.buildSniper();
        break;
      case 'pellet':
        this.buildPellet();
        break;
      case 'plasma':
        this.buildPlasma(color);
        break;
      case 'rocket':
        this.buildRocket();
        break;
      case 'shuriken':
        this.buildShuriken(color);
        break;
      case 'bullet':
      default:
        this.buildBullet(color);
        break;
    }
  }

  private createTrail(options: ConstructorParameters<typeof RibbonTrail>[2]): RibbonTrail {
    const trail = new RibbonTrail(this.scene, this.camera, options);
    this.trails.push(trail);
    this.ribbons.add(trail);
    return trail;
  }

  /** Pistole: kleine gluehende Kugel ohne Band. */
  private buildBullet(color: number): void {
    const geometry = new THREE.SphereGeometry(0.085, 8, 8);
    const material = new THREE.MeshBasicMaterial({ color });
    const mesh = new THREE.Mesh(geometry, material);
    this.track(geometry, material);
    this.group.add(mesh);
  }

  /**
   * Maschinengewehr: langgezogener gold-orange Streak.
   *
   * Der Kern sitzt vorne, dahinter laeuft ein duenner Zylinder als Streak, dazu
   * ein breites Leuchtband. Jeder dritte Schuss (`bright`) ist deutlich heller
   * und breiter - so sieht man im Dauerfeuer den Rhythmus der Salve.
   */
  private buildLmgTracer(): void {
    const bright = this.lmgBright;

    const coreGeometry = new THREE.SphereGeometry(bright ? 0.075 : 0.06, 8, 6);
    const coreMaterial = new THREE.MeshBasicMaterial({ color: 0xfff4d0 });
    const core = new THREE.Mesh(coreGeometry, coreMaterial);
    this.track(coreGeometry, coreMaterial);
    this.group.add(core);

    const streakLength = bright ? 1.5 : 1.1;
    const streakGeometry = cylinderAlongZ(bright ? 0.022 : 0.016, 0.008, streakLength, 6);
    const streakMaterial = new THREE.MeshBasicMaterial({
      // HDR-Farben: der Streak soll im Bloom gluehen
      color: new THREE.Color(0xffb347).multiplyScalar(bright ? 2.4 : 1.5),
      transparent: true,
      opacity: bright ? 0.95 : 0.8,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const streak = new THREE.Mesh(streakGeometry, streakMaterial);
    streak.position.z = -streakLength * 0.45;
    this.track(streakGeometry, streakMaterial);
    this.group.add(streak);

    this.createTrail({
      color: bright ? 0xffe6a8 : 0xffb347,
      width: bright ? 0.14 : 0.09,
      life: bright ? 0.22 : 0.16,
      opacity: bright ? 0.95 : 0.7,
      taper: 0.6,
      maxPoints: 6,
    });
  }

  /**
   * Cyber: Neon-Shuriken.
   *
   * Vier geschliffene Klingen aus duennen Kegeln um einen gluehenden Kern,
   * gehalten in einem inneren Stern, der sich im Flug 46 rad/s dreht. Zwei
   * Leuchtbaender (Cyan und Magenta) haengen an der Flugspur - genau die
   * Neon-Lichtschweife aus der Beschreibung.
   */
  private buildShuriken(color: number): void {
    const coreGeometry = new THREE.SphereGeometry(0.14, 10, 10);
    const coreMaterial = new THREE.MeshBasicMaterial({
      // HDR: der Kern soll im Bloom ausbrennen
      color: new THREE.Color(0xc8fbff).multiplyScalar(2.6),
    });
    this.track(coreGeometry, coreMaterial);
    this.group.add(new THREE.Mesh(coreGeometry, coreMaterial));

    // Glow: macht den Wurfstern auch auf 20 m noch sichtbar
    const glowGeometry = new THREE.SphereGeometry(0.34, 12, 10);
    const glowMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0x38e8ff).multiplyScalar(1.1),
      transparent: true,
      opacity: 0.4,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.track(glowGeometry, glowMaterial);
    this.group.add(new THREE.Mesh(glowGeometry, glowMaterial));

    const spinner = new THREE.Group();
    const bladeMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(color || 0x35e8ff).multiplyScalar(1.8),
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const tipMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xff4fd8).multiplyScalar(2.2),
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    // Materialien werden geteilt: einmal anmelden, mehrfach verwenden
    this.ownMaterials.push(bladeMaterial, tipMaterial);

    for (let blade = 0; blade < 4; blade += 1) {
      const angle = (Math.PI / 2) * blade;
      const geometry = new THREE.ConeGeometry(0.1, 0.62, 4);
      geometry.rotateX(Math.PI / 2);
      geometry.translate(0, 0.34, 0);
      geometry.rotateZ(angle);
      const mesh = new THREE.Mesh(geometry, bladeMaterial);
      this.ownGeometries.push(geometry);
      spinner.add(mesh);

      const tipGeometry = new THREE.SphereGeometry(0.045, 6, 6);
      this.ownGeometries.push(tipGeometry);
      const tip = new THREE.Mesh(tipGeometry, tipMaterial);
      tip.position.set(
        Math.cos(angle - Math.PI / 2) * 0.66,
        Math.sin(angle - Math.PI / 2) * 0.66,
        0
      );
      spinner.add(tip);
    }

    this.group.add(spinner);
    this.spinner = spinner;

    this.createTrail({
      color: 0x38e8ff,
      width: 0.3,
      life: 0.26,
      opacity: 0.9,
      taper: 0.6,
      maxPoints: 8,
    });
    this.createTrail({
      color: 0xff4fd8,
      width: 0.14,
      life: 0.34,
      opacity: 0.75,
      taper: 0.5,
      maxPoints: 10,
    });
  }

  /** Schrot: dunkle Kugel mit feiner Luftspur. */
  private buildPellet(): void {
    const geometry = new THREE.SphereGeometry(0.05, 6, 6);
    const material = new THREE.MeshStandardMaterial({
      color: 0x2b2b31,
      roughness: 0.8,
      metalness: 0.6,
    });
    const mesh = new THREE.Mesh(geometry, material);
    this.track(geometry, material);
    this.group.add(mesh);

    this.createTrail({
      color: 0xd6dde8,
      width: 0.035,
      life: 0.12,
      opacity: 0.4,
      taper: 0.5,
      maxPoints: 5,
    });
  }

  /** Blaster/Minigung: heller Kern, Glow und orange-gelbes Lichtband. */
  private buildPlasma(color: number): void {
    const coreGeometry = new THREE.SphereGeometry(0.07, 8, 8);
    const coreMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const core = new THREE.Mesh(coreGeometry, coreMaterial);
    this.track(coreGeometry, coreMaterial);
    this.group.add(core);

    const glowGeometry = new THREE.SphereGeometry(0.16, 10, 10);
    const glowMaterial = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const glow = new THREE.Mesh(glowGeometry, glowMaterial);
    this.track(glowGeometry, glowMaterial);
    this.group.add(glow);

    this.createTrail({
      color: 0xffb347,
      width: 0.16,
      life: 0.2,
      opacity: 0.9,
      taper: 0.55,
      maxPoints: 12,
    });
  }

  /** Sniper: weisser Kern plus hellblaue Aura, 0,8 s Nachleuchten. */
  private buildSniper(): void {
    const headGeometry = new THREE.SphereGeometry(0.07, 8, 8);
    const headMaterial = new THREE.MeshBasicMaterial({ color: 0xf8fbff });
    const head = new THREE.Mesh(headGeometry, headMaterial);
    this.track(headGeometry, headMaterial);
    this.group.add(head);

    // Strahl waehrend des Flugs (der volle Lauf-Treffer-Strahl kommt beim Impact)
    this.createTrail({
      color: 0xffffff,
      width: 0.09,
      life: 0.8,
      opacity: 0.9,
      taper: 0.85,
      maxPoints: 12,
      keepStart: true,
    });

    this.createTrail({
      color: 0x9fe8ff,
      width: 0.3,
      life: 0.8,
      opacity: 0.28,
      taper: 0.9,
      maxPoints: 12,
      keepStart: true,
    });
  }

  /** Rakete: grosser Koerper, flackernde Flamme, voluminoeser Rauch. */
  private buildRocket(): void {
    const bodyGeometry = cylinderAlongZ(0.2, 0.2, 1.2, 12);
    const bodyMaterial = new THREE.MeshStandardMaterial({
      color: 0x4a5568,
      roughness: 0.5,
      metalness: 0.7,
    });
    const body = new THREE.Mesh(bodyGeometry, bodyMaterial);
    this.track(bodyGeometry, bodyMaterial);
    this.group.add(body);

    const noseGeometry = new THREE.ConeGeometry(0.2, 0.5, 12);
    noseGeometry.rotateX(-Math.PI / 2);
    const noseMaterial = new THREE.MeshStandardMaterial({
      color: 0xb91c1c,
      roughness: 0.4,
      metalness: 0.5,
    });
    const nose = new THREE.Mesh(noseGeometry, noseMaterial);
    nose.position.z = 0.82;
    this.track(noseGeometry, noseMaterial);
    this.group.add(nose);

    const flameGeometry = new THREE.ConeGeometry(0.17, 1.1, 8);
    flameGeometry.rotateX(Math.PI / 2);
    this.flameMaterial = new THREE.MeshBasicMaterial({
      color: 0xffb347,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.flame = new THREE.Mesh(flameGeometry, this.flameMaterial);
    this.flame.position.z = -1.05;
    this.track(flameGeometry, this.flameMaterial);
    this.group.add(this.flame);

    this.createTrail({
      color: 0x9aa4b2,
      width: 0.5,
      life: 0.4,
      opacity: 0.28,
      taper: 0.4,
      maxPoints: 12,
    });
  }

  // --- Effekte ------------------------------------------------------------
  private updateFlame(delta: number): void {
    if (!this.flame || !this.flameMaterial) return;

    const flicker = 0.85 + Math.random() * 0.35;
    this.flame.scale.set(flicker, flicker, 0.8 + Math.random() * 0.5);
    this.flameMaterial.opacity = 0.75 + Math.random() * 0.25;
    void delta;
  }

  private updateSmoke(delta: number): void {
    this.smokeTimer += delta;
    if (this.smokeTimer < 0.03) return;
    this.smokeTimer = 0;

    if (this.smoke.length >= MAX_SMOKE) return;

    const material = new THREE.MeshBasicMaterial({
      color: 0x8f99a8,
      transparent: true,
      opacity: 0.6,
      depthWrite: false,
    });
    const geometry = new THREE.SphereGeometry(0.3, 6, 6);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.copy(this.group.position);

    const drift = this.velocity.clone().multiplyScalar(-0.08);
    mesh.position.add(drift);

    this.scene.add(mesh);
    this.smoke.push({
      mesh,
      material,
      life: 0,
      maxLife: 0.9 + Math.random() * 0.4,
      velocity: new THREE.Vector3(
        (Math.random() - 0.5) * 0.7,
        0.4 + Math.random() * 0.7,
        (Math.random() - 0.5) * 0.7
      ),
      baseScale: 0.35 + Math.random() * 0.35,
    });
  }

  private updateSmokeParticles(delta: number): void {
    for (let index = this.smoke.length - 1; index >= 0; index -= 1) {
      const puff = this.smoke[index]!;
      puff.life += delta;

      if (puff.life >= puff.maxLife) {
        this.scene.remove(puff.mesh);
        puff.mesh.geometry.dispose();
        puff.material.dispose();
        this.smoke.splice(index, 1);
        continue;
      }

      puff.mesh.position.addScaledVector(puff.velocity, delta);
      puff.velocity.multiplyScalar(1 - delta * 1.3);

      const progress = puff.life / puff.maxLife;
      puff.material.opacity = 0.6 * (1 - progress);
      puff.mesh.scale.setScalar(puff.baseScale + progress * 3.2);
    }
  }

  private track(geometry: THREE.BufferGeometry, material: THREE.Material): void {
    this.ownGeometries.push(geometry);
    this.ownMaterials.push(material);
  }

  private disposeObject(object: THREE.Object3D): void {
    object.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      child.geometry.dispose();
    });
  }
}
