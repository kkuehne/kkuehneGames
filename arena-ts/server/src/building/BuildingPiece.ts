import {
  DEFAULT_BUILD_MATERIAL,
  getPieceConfig,
  normalizeBuildMaterial,
  normalizeRotation,
  type BuildMaterial,
  type BuildPieceConfig,
  type BuildPieceType,
} from '@arena/shared/building/BuildingConfig';
import type { PlacedPiece } from '@arena/shared/building/BuildingMath';

/**
 * BuildingPiece - ein platziertes Bauteil auf dem Server.
 *
 * Haelt Rasterposition, Drehung und Lebenspunkte. Die Schema-Darstellung fuer die
 * Clients entsteht in toSchemaData(); das eigentliche Schema-Objekt erzeugt der
 * Raum, damit es direkt in die MapSchema gehaengt werden kann.
 */
export class BuildingPiece implements PlacedPiece {
  public readonly id: string;
  public readonly type: BuildPieceType;
  public readonly gridX: number;
  public readonly gridY: number;
  public readonly gridZ: number;
  public readonly rotationY: number;
  public readonly ownerId: string;
  /**
   * Bauteil-Material. Standard ist Holz; Festungsstein (`stone`) ist gegen
   * Feuer immun, Metall nimmt normalen Feuerschaden.
   */
  public readonly material: BuildMaterial;
  /**
   * Standhoehe des Gelaendes unter dem Feld. Das Bauteil steht auf
   * `baseY + gridBase(gridY)` - auf flachem Grund ist `baseY` 0.
   */
  public readonly baseY: number;

  public readonly config: BuildPieceConfig;
  public readonly maxHp: number;

  private currentHp: number;

  constructor(params: {
    id: string;
    type: BuildPieceType;
    gridX: number;
    gridY: number;
    gridZ: number;
    rotationY: number;
    ownerId: string;
    baseY?: number;
    /** Werkstoff (Standard: Holz) - entscheidet nur ueber Feuerschaden */
    material?: BuildMaterial;
    /**
     * Haltbarkeits-Multiplikator (Bau-Rucksack +30 %, Baupaket-Buff +30 %).
     * Die HP stehen danach fest im Bauteil und im Schema.
     */
    maxHpMultiplier?: number;
  }) {
    this.id = params.id;
    this.type = params.type;
    this.gridX = params.gridX;
    this.gridY = params.gridY;
    this.gridZ = params.gridZ;
    this.rotationY = normalizeRotation(params.rotationY);
    this.ownerId = params.ownerId;
    this.baseY = params.baseY ?? 0;
    this.material = normalizeBuildMaterial(params.material ?? DEFAULT_BUILD_MATERIAL);

    this.config = getPieceConfig(params.type);
    const multiplier = Math.max(0.1, params.maxHpMultiplier ?? 1);
    this.maxHp = Math.max(1, Math.round(this.config.maxHp * multiplier));
    this.currentHp = this.maxHp;
  }

  public get hp(): number {
    return this.currentHp;
  }

  public get destroyed(): boolean {
    return this.currentHp <= 0;
  }

  /** Schaden anwenden. Gibt zurueck, ob das Bauteil dadurch zerstoert wurde. */
  public damage(amount: number): boolean {
    if (this.currentHp <= 0) return false;
    this.currentHp = Math.max(0, this.currentHp - Math.max(0, amount));
    return this.currentHp === 0;
  }

  public toSchemaData() {
    return {
      id: this.id,
      type: this.type,
      material: this.material,
      gridX: this.gridX,
      gridY: this.gridY,
      gridZ: this.gridZ,
      rotationY: this.rotationY,
      hp: this.currentHp,
      maxHp: this.maxHp,
      ownerId: this.ownerId,
      baseY: this.baseY,
    };
  }
}
