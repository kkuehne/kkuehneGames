import * as THREE from 'three';

/**
 * BurnFlames - kleine Flammen und Loeschdampf an einer Figur.
 *
 * Der Server schreibt `burningUntil` ins Schema. Diese Klasse beobachtet den
 * Zeitstempel, stossen in festem Takt Partikel an und meldet einmalig, wenn
 * der Brand endet (dann gibt es Dampf). Aus PlayerEntity ausgelagert, damit
 * die Figur unter der 400-Zeilen-Grenze bleibt.
 */
export class BurnFlames {
  /** Kleine Flamme an der Figur (der VfxManager wird von aussen gesetzt) */
  public onFlame: ((position: THREE.Vector3, intensity: number) => void) | null = null;
  /** Loeschdampf, wenn der Brand endet (Wasser oder Ablauf) */
  public onSteam: ((position: THREE.Vector3) => void) | null = null;

  private until = 0;
  private emit = 0;
  private wasBurning = false;
  private readonly point = new THREE.Vector3();

  /** Neuen Zeitstempel aus dem Schema uebernehmen. */
  public set(until: number): void {
    this.until = Number.isFinite(until) ? until : 0;
  }

  /** Pro Frame aufrufen; `position` ist die Fussstellung der Figur. */
  public update(position: THREE.Vector3, delta: number): void {
    const now = Date.now();
    const burning = this.until > now;

    if (!burning) {
      if (this.wasBurning) {
        this.wasBurning = false;
        this.onSteam?.(this.point.copy(position).add(new THREE.Vector3(0, 1, 0)));
      }
      return;
    }

    this.wasBurning = true;
    this.emit += delta;
    // 14 Partikel/s reichen fuer ein glaubwuerdiges Feuerchen
    if (this.emit < 0.07) return;
    this.emit = 0;

    const remaining = Math.max(0, this.until - now);
    const intensity = Math.min(1, 0.35 + remaining / 2600);
    this.onFlame?.(this.point.copy(position).add(new THREE.Vector3(0, 0.6, 0)), intensity);
  }
}
