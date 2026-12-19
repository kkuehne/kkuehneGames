import * as THREE from 'three';

/**
 * TrailSystem - wiederverwendbare Leuchtspuren im Client.
 *
 * Zwei Betriebsarten:
 * - `rolling: true`  eine kurze, mitwandernde Spur (Minigun/Blaster/Schrot)
 * - `rolling: false` eine wachsende Linie vom Abschuss bis zum aktuellen Punkt
 *   (Sniper-Kondensstreifen); nach `release()` blendet sie ueber `life` aus.
 *
 * Die Spuren haengen nicht am Projektil: Wird das Projektil entfernt, bleibt
 * die Linie fuer die eingestellte Lebensdauer stehen und verblasst.
 */

export interface TrailConfig {
  color: number;
  opacity?: number;
  /** Sekunden, die die Spur nach dem Loslassen sichtbar bleibt */
  life: number;
  /** Maximale Punktzahl (Default 64) */
  maxPoints?: number;
  /** true = rollende Leuchtspur, false = wachsende Linie */
  rolling?: boolean;
}

const DEFAULT_MAX_POINTS = 64;

export class Trail {
  public readonly line: THREE.Line;

  private readonly material: THREE.LineBasicMaterial;
  private readonly positions: Float32Array;
  private readonly maxPoints: number;
  private readonly rolling: boolean;
  private readonly life: number;
  private readonly baseOpacity: number;

  private count = 0;
  private released = false;
  private age = 0;

  constructor(scene: THREE.Scene, config: TrailConfig) {
    this.maxPoints = Math.max(2, Math.floor(config.maxPoints ?? DEFAULT_MAX_POINTS));
    this.rolling = config.rolling ?? false;
    this.life = Math.max(0.01, config.life);
    this.baseOpacity = config.opacity ?? 0.8;

    this.positions = new Float32Array(this.maxPoints * 3);
    const geometry = new THREE.BufferGeometry();
    const attribute = new THREE.BufferAttribute(this.positions, 3);
    attribute.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', attribute);
    geometry.setDrawRange(0, 0);

    this.material = new THREE.LineBasicMaterial({
      color: config.color,
      transparent: true,
      opacity: this.baseOpacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.line = new THREE.Line(geometry, this.material);
    this.line.frustumCulled = false;
    scene.add(this.line);
  }

  /** Neuen Punkt anhaengen. Bei rollenden Spuren faellt der aelteste heraus. */
  public push(x: number, y: number, z: number): void {
    if (this.released) return;

    if (this.count >= this.maxPoints) {
      this.positions.copyWithin(0, 3, this.count * 3);
      this.count = this.maxPoints - 1;
    }

    const offset = this.count * 3;
    this.positions[offset] = x;
    this.positions[offset + 1] = y;
    this.positions[offset + 2] = z;
    this.count += 1;

    const geometry = this.line.geometry;
    const attribute = geometry.getAttribute('position') as THREE.BufferAttribute;
    attribute.needsUpdate = true;
    geometry.setDrawRange(0, this.count);
  }

  /** Spur loslassen: sie waechst nicht mehr und verblasst. */
  public release(): void {
    if (this.released) return;
    this.released = true;
    this.age = 0;
  }

  /** true = noch sichtbar, false = fertig und kann entsorgt werden. */
  public update(delta: number): boolean {
    if (!this.released) return true;

    this.age += delta;
    if (this.age >= this.life) return false;

    this.material.opacity = this.baseOpacity * (1 - this.age / this.life);
    return true;
  }

  public dispose(): void {
    this.line.removeFromParent();
    this.line.geometry.dispose();
    this.material.dispose();
  }
}

export class TrailSystem {
  private readonly trails = new Set<Trail>();

  constructor(private readonly scene: THREE.Scene) {}

  public create(config: TrailConfig): Trail {
    // Notbremse gegen Wildwuchs bei Dauerfeuer
    if (this.trails.size > 220) {
      const oldest = this.trails.values().next().value as Trail | undefined;
      if (oldest) {
        this.trails.delete(oldest);
        oldest.dispose();
      }
    }

    const trail = new Trail(this.scene, config);
    this.trails.add(trail);
    return trail;
  }

  public update(delta: number): void {
    for (const trail of [...this.trails]) {
      if (trail.update(delta)) continue;
      this.trails.delete(trail);
      trail.dispose();
    }
  }

  public dispose(): void {
    for (const trail of this.trails) trail.dispose();
    this.trails.clear();
  }
}
