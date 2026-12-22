import * as THREE from 'three';

import type { ArenaSurface } from '@arena/shared/map/ArenaLayout';

/**
 * TextureFactory - prozedurale PBR-Oberflaechen ohne eine einzige Bilddatei.
 *
 * Jede Flaeche wird auf einem Canvas gezeichnet: eine Farbkarte, daraus
 * abgeleitet eine Normalenkarte (Sobel auf einer Hoehenkarte) und eine
 * Rauheitskarte. Die Materialien werden gecacht, damit 80 Bauwerksboxen nur
 * vier Materialsätze anfassen.
 *
 * Die Texturen sind auf Weltmasse ausgelegt: die Modelle skalieren ihre UVs in
 * `WorldRenderer` auf `WORLD_TILE` Meter pro Kachel, deshalb sieht eine 14 m
 * breite Plattform genauso aus wie ein 0,6 m Pfeiler.
 */

/** Kantenlaenge einer Texturkachel in Weltenheiten. */
export const WORLD_TILE: Readonly<Record<ArenaSurface, number>> = {
  concrete: 4,
  metal: 2.5,
  wood: 2,
  gold: 1,
  cliff: 4,
  grass: 4,
  rope: 0.5,
};


/**
 * Oberflaechen der Handwaffen.
 *
 * Die Welt-Texturen sind auf Meter ausgelegt; Waffen sind deutlich kleiner und
 * bekommen eigene, feinere Karten (Schleiflinien, Griffkoernung).
 */
export type WeaponSurface = 'steel' | 'darkSteel' | 'polymer' | 'paint' | 'ribbed';

/** Fertige Karten einer Waffenoberflaeche (geteilt, nicht je Waffe neu). */
export interface WeaponSurfaceMaps {
  readonly map: THREE.CanvasTexture;
  readonly bumpMap: THREE.CanvasTexture;
  readonly roughnessMap: THREE.CanvasTexture;
  /** Reliefstaerke, die zu dieser Koernung passt */
  readonly bumpScale: number;
}


import { brushedSteel, darkBrushedSteel, paintedMetal, ribbedRubber, tacticalPolymer, type SteelOptions } from './textures/PaintWeapons.ts';
import { cliff, grass, grassTuft, rope } from './textures/PaintNature.ts';
import { concrete, gold, metal, wood } from './textures/PaintBuilding.ts';
import {
  canvas,
  context,
  heightToNormal,
  mulberry32,
  shade,
  SIZE,
  texture,
  type SurfaceCanvases,
} from './textures/PaintHelpers.ts';

const WEAPON_BUILDERS: Record<WeaponSurface, () => SurfaceCanvases> = {
  steel: () => brushedSteel(),
  darkSteel: () => darkBrushedSteel(),
  polymer: () => tacticalPolymer(),
  paint: () => paintedMetal(),
  ribbed: () => ribbedRubber(),
};

const WEAPON_BUMP: Record<WeaponSurface, number> = {
  steel: 0.02,
  darkSteel: 0.016,
  polymer: 0.05,
  paint: 0.012,
  ribbed: 0.06,
};

const BUILDERS: Record<ArenaSurface, () => SurfaceCanvases> = {
  concrete,
  metal,
  wood,
  gold,
  cliff,
  grass,
  rope,
};

/** PBR-Grundwerte je Flaeche. */
const TUNING: Record<
  ArenaSurface,
  {
    metalness: number;
    roughness: number;
    normalScale: number;
    /** Fugen-BumpMap aus derselben Hoehenkarte (Klippen) */
    bumpScale?: number;
    emissive?: number;
    emissiveIntensity?: number;
  }
> = {
  concrete: { metalness: 0.04, roughness: 0.95, normalScale: 0.85 },
  metal: { metalness: 0.82, roughness: 0.42, normalScale: 0.75 },
  wood: { metalness: 0.06, roughness: 0.82, normalScale: 0.7 },
  gold: { metalness: 1, roughness: 0.26, normalScale: 0.35, emissive: 0xffb43a, emissiveIntensity: 0.5 },
  cliff: { metalness: 0.02, roughness: 0.94, normalScale: 1.05, bumpScale: 0.55 },
  grass: { metalness: 0, roughness: 0.96, normalScale: 0.5 },
  rope: { metalness: 0, roughness: 0.98, normalScale: 0.8 },
};

export class TextureFactory {
  private static readonly materials = new Map<ArenaSurface, THREE.MeshStandardMaterial>();
  private static readonly weaponMaterials = new Map<WeaponSurface, WeaponSurfaceMaps>();
  private static readonly textures: THREE.Texture[] = [];
  private static readonly canvases: HTMLCanvasElement[] = [];
  private static tuftMap: THREE.CanvasTexture | null = null;

  /**
   * Feine PBR-Karten fuer Waffenstahl und Taktik-Polymer.
   *
   * Einmal gezeichnet, danach von allen Waffenmaterialien geteilt: die
   * `WeaponMaterials` je Traeger erzeugen nur eigene Materialien, keine
   * eigenen Texturen. `bumpScale` gehoert zum Muster (Stahl feiner als
   * Griffkoernung) und wird von den Materialien uebernommen.
   */
  public static weaponMaps(kind: WeaponSurface): WeaponSurfaceMaps {
    const cached = TextureFactory.weaponMaterials.get(kind);
    if (cached) return cached;

    const canvases = WEAPON_BUILDERS[kind]();
    const map = texture(canvases.color, THREE.SRGBColorSpace);
    const bumpMap = texture(canvases.height, THREE.NoColorSpace);
    const roughnessMap = texture(canvases.roughness, THREE.NoColorSpace);

    // Die Schleiflinien sollen auch schraeg noch ruhig aussehen
    map.anisotropy = 8;
    bumpMap.anisotropy = 4;
    roughnessMap.anisotropy = 4;

    const maps: WeaponSurfaceMaps = {
      map,
      bumpMap,
      roughnessMap,
      bumpScale: WEAPON_BUMP[kind],
    };

    TextureFactory.textures.push(map, bumpMap, roughnessMap);
    TextureFactory.canvases.push(canvases.color, canvases.height, canvases.roughness);
    TextureFactory.weaponMaterials.set(kind, maps);
    return maps;
  }

  /**
   * Textur eines hohen Grasbueschels (Alpha-Ausschnitt, gekreuzte Ebenen).
   *
   * Wird nur einmal gezeichnet und von allen Gras-Instanzen geteilt. Die
   * Kanten bleiben hart (`ClampToEdge`, `alphaTest`), damit die Halme auch in
   * der Ferne als Silhouette stehen und nicht zu einem grünen Schleier
   * verschmieren.
   */
  public static tallGrassMap(): THREE.CanvasTexture {
    if (TextureFactory.tuftMap) return TextureFactory.tuftMap;

    const map = new THREE.CanvasTexture(grassTuft());
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = THREE.ClampToEdgeWrapping;
    map.wrapT = THREE.ClampToEdgeWrapping;
    map.anisotropy = 4;
    map.needsUpdate = true;

    TextureFactory.textures.push(map);
    TextureFactory.tuftMap = map;
    return map;
  }

  /** Material einer Flaeche - beim ersten Aufruf gebaut, danach geteilt. */
  public static material(surface: ArenaSurface): THREE.MeshStandardMaterial {
    const cached = TextureFactory.materials.get(surface);
    if (cached) return cached;

    const builder = BUILDERS[surface];
    const tuning = TUNING[surface];
    const canvases = builder();

    const map = texture(canvases.color, THREE.SRGBColorSpace);
    const normalMap = texture(heightToNormal(canvases.height, surface === 'gold' ? 1.1 : 2.6), THREE.NoColorSpace);
    // Rauheit liegt im linearen Raum - keine sRGB-Konvertierung
    const roughnessMap = texture(canvases.roughness, THREE.NoColorSpace);
    // Klippen bekommen zusaetzlich die Hoehenkarte als BumpMap: die Fugen
    // liegen tiefer und brechen das Licht an der Kante, ohne teures Relief.
    const bumpMap = tuning.bumpScale === undefined ? null : texture(canvases.height, THREE.NoColorSpace);

    const material = new THREE.MeshStandardMaterial({
      map,
      normalMap,
      roughnessMap,
      ...(bumpMap ? { bumpMap, bumpScale: tuning.bumpScale } : {}),
      normalScale: new THREE.Vector2(tuning.normalScale, tuning.normalScale),
      metalness: tuning.metalness,
      roughness: tuning.roughness,
      envMapIntensity: surface === 'gold' ? 1.6 : 0.9,
    });

    if (tuning.emissive !== undefined) {
      material.emissive = new THREE.Color(tuning.emissive);
      material.emissiveIntensity = tuning.emissiveIntensity ?? 0;
      // Goldene Kanten sollen auch im Schatten etwas leuchten (Bloom greift sie ab)
      material.emissiveMap = map;
    }

    TextureFactory.textures.push(map, normalMap, roughnessMap);
    if (bumpMap) TextureFactory.textures.push(bumpMap);
    TextureFactory.canvases.push(canvases.color, canvases.height, canvases.roughness);
    TextureFactory.materials.set(surface, material);

    return material;
  }

  /** Kachelgroesse einer Flaeche in Metern (fuer die UV-Skalierung). */
  public static tile(surface: ArenaSurface): number {
    return WORLD_TILE[surface];
  }

  public static dispose(): void {
    for (const material of TextureFactory.materials.values()) material.dispose();
    for (const map of TextureFactory.textures) map.dispose();
    TextureFactory.tuftMap = null;
    TextureFactory.materials.clear();
    TextureFactory.weaponMaterials.clear();
    TextureFactory.textures.length = 0;
    TextureFactory.canvases.length = 0;
  }
}

