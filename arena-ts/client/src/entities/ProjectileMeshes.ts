import * as THREE from 'three';

import type { ProjectileKind } from '@arena/shared/weapons/WeaponTypes';

import { RibbonTrail } from '../effects/RibbonTrail.ts';

import { cylinderAlongZ } from './ProjectileEntity.ts';
import type { ProjectileEntity } from './ProjectileEntity.ts';


/**
 * ProjectileMeshes - Teil von ProjectileEntity (ausgelagert, gleiche Logik).
 */
export class ProjectileMeshes {
  constructor(private readonly entity: ProjectileEntity) {}

  public createTrail(options: ConstructorParameters<typeof RibbonTrail>[2]): RibbonTrail {
    const trail = new RibbonTrail(this.entity.scene, this.entity.camera, options);
    this.entity.trails.push(trail);
    this.entity.ribbons.add(trail);
    return trail;
  }

  /** Pistole: kleine gluehende Kugel ohne Band. */
  public buildBullet(color: number): void {
    const geometry = new THREE.SphereGeometry(0.085, 8, 8);
    const material = new THREE.MeshBasicMaterial({ color });
    const mesh = new THREE.Mesh(geometry, material);
    this.entity.track(geometry, material);
    this.entity.group.add(mesh);
  }

  /**
   * Maschinengewehr: langgezogener gold-orange Streak.
   *
   * Der Kern sitzt vorne, dahinter laeuft ein duenner Zylinder als Streak, dazu
   * ein breites Leuchtband. Jeder dritte Schuss (`bright`) ist deutlich heller
   * und breiter - so sieht man im Dauerfeuer den Rhythmus der Salve.
   */
  public buildLmgTracer(): void {
    const bright = this.entity.lmgBright;

    const coreGeometry = new THREE.SphereGeometry(bright ? 0.075 : 0.06, 8, 6);
    const coreMaterial = new THREE.MeshBasicMaterial({ color: 0xfff4d0 });
    const core = new THREE.Mesh(coreGeometry, coreMaterial);
    this.entity.track(coreGeometry, coreMaterial);
    this.entity.group.add(core);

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
    this.entity.track(streakGeometry, streakMaterial);
    this.entity.group.add(streak);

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
  public buildShuriken(color: number): void {
    const coreGeometry = new THREE.SphereGeometry(0.14, 10, 10);
    const coreMaterial = new THREE.MeshBasicMaterial({
      // HDR: der Kern soll im Bloom ausbrennen
      color: new THREE.Color(0xc8fbff).multiplyScalar(2.6),
    });
    this.entity.track(coreGeometry, coreMaterial);
    this.entity.group.add(new THREE.Mesh(coreGeometry, coreMaterial));

    // Glow: macht den Wurfstern auch auf 20 m noch sichtbar
    const glowGeometry = new THREE.SphereGeometry(0.34, 12, 10);
    const glowMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0x38e8ff).multiplyScalar(1.1),
      transparent: true,
      opacity: 0.4,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.entity.track(glowGeometry, glowMaterial);
    this.entity.group.add(new THREE.Mesh(glowGeometry, glowMaterial));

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
    this.entity.ownMaterials.push(bladeMaterial, tipMaterial);

    for (let blade = 0; blade < 4; blade += 1) {
      const angle = (Math.PI / 2) * blade;
      const geometry = new THREE.ConeGeometry(0.1, 0.62, 4);
      geometry.rotateX(Math.PI / 2);
      geometry.translate(0, 0.34, 0);
      geometry.rotateZ(angle);
      const mesh = new THREE.Mesh(geometry, bladeMaterial);
      this.entity.ownGeometries.push(geometry);
      spinner.add(mesh);

      const tipGeometry = new THREE.SphereGeometry(0.045, 6, 6);
      this.entity.ownGeometries.push(tipGeometry);
      const tip = new THREE.Mesh(tipGeometry, tipMaterial);
      tip.position.set(
        Math.cos(angle - Math.PI / 2) * 0.66,
        Math.sin(angle - Math.PI / 2) * 0.66,
        0
      );
      spinner.add(tip);
    }

    this.entity.group.add(spinner);
    this.entity.spinner = spinner;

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
  public buildPellet(): void {
    const geometry = new THREE.SphereGeometry(0.05, 6, 6);
    const material = new THREE.MeshStandardMaterial({
      color: 0x2b2b31,
      roughness: 0.8,
      metalness: 0.6,
    });
    const mesh = new THREE.Mesh(geometry, material);
    this.entity.track(geometry, material);
    this.entity.group.add(mesh);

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
  public buildPlasma(color: number): void {
    const coreGeometry = new THREE.SphereGeometry(0.07, 8, 8);
    const coreMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const core = new THREE.Mesh(coreGeometry, coreMaterial);
    this.entity.track(coreGeometry, coreMaterial);
    this.entity.group.add(core);

    const glowGeometry = new THREE.SphereGeometry(0.16, 10, 10);
    const glowMaterial = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const glow = new THREE.Mesh(glowGeometry, glowMaterial);
    this.entity.track(glowGeometry, glowMaterial);
    this.entity.group.add(glow);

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
  public buildSniper(): void {
    const headGeometry = new THREE.SphereGeometry(0.07, 8, 8);
    const headMaterial = new THREE.MeshBasicMaterial({ color: 0xf8fbff });
    const head = new THREE.Mesh(headGeometry, headMaterial);
    this.entity.track(headGeometry, headMaterial);
    this.entity.group.add(head);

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
  public buildRocket(): void {
    const bodyGeometry = cylinderAlongZ(0.2, 0.2, 1.2, 12);
    const bodyMaterial = new THREE.MeshStandardMaterial({
      color: 0x4a5568,
      roughness: 0.5,
      metalness: 0.7,
    });
    const body = new THREE.Mesh(bodyGeometry, bodyMaterial);
    this.entity.track(bodyGeometry, bodyMaterial);
    this.entity.group.add(body);

    const noseGeometry = new THREE.ConeGeometry(0.2, 0.5, 12);
    noseGeometry.rotateX(-Math.PI / 2);
    const noseMaterial = new THREE.MeshStandardMaterial({
      color: 0xb91c1c,
      roughness: 0.4,
      metalness: 0.5,
    });
    const nose = new THREE.Mesh(noseGeometry, noseMaterial);
    nose.position.z = 0.82;
    this.entity.track(noseGeometry, noseMaterial);
    this.entity.group.add(nose);

    const flameGeometry = new THREE.ConeGeometry(0.17, 1.1, 8);
    flameGeometry.rotateX(Math.PI / 2);
    this.entity.flameMaterial = new THREE.MeshBasicMaterial({
      color: 0xffb347,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.entity.flame = new THREE.Mesh(flameGeometry, this.entity.flameMaterial);
    this.entity.flame.position.z = -1.05;
    this.entity.track(flameGeometry, this.entity.flameMaterial);
    this.entity.group.add(this.entity.flame);

    this.createTrail({
      color: 0x9aa4b2,
      width: 0.5,
      life: 0.4,
      opacity: 0.28,
      taper: 0.4,
      maxPoints: 12,
    });
  }
}
