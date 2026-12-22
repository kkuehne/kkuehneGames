import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

import { MAP_HEIGHTS, type ArenaMap, type MapProp } from '@arena/shared/map/MapTemplates';
import type { ArenaSurface } from '@arena/shared/map/ArenaLayout';
import type { TerrainGenerator } from '@arena/shared/terrain/TerrainGenerator';

import { TextureFactory } from '../graphics/TextureFactory.ts';

import type { WorldRenderer } from './WorldRenderer.ts';
import { SHADOW_MAP_SIZE, UP } from './WorldRenderer.ts';

/**
 * WorldLights - Teil des Welt-Renderers (aus WorldRenderer ausgelagert, gleiche Logik).
 */
export class WorldLights {
  constructor(private readonly world: WorldRenderer) {}

  /**
   * Schattenfenster dem Spieler nachziehen.
   *
   * Eine 1024er-Schattenkarte ueber 480 m waere 47 cm pro Texel - Matsch. Das
   * Fenster deckt deshalb nur die naechsten ~155 m ab und wandert mit; der
   * Nebel verdeckt den Rest. Die Lichtrichtung bleibt gleich, nur Position und
   * Ziel verschieben sich.
   */
  public setShadowFocus(x: number, z: number): void {
    const sun = this.world.sun;
    if (!sun) return;

    const distance = 160;
    sun.position.set(
      x + this.world.sunDirection.x * distance,
      this.world.sunDirection.y * distance,
      z + this.world.sunDirection.z * distance
    );
    sun.target.position.set(x, 0, z);
    sun.target.updateMatrixWorld();
  }

  public buildLights(map: ArenaMap): void {
    // Das Umgebungslicht kommt aus der gebackenen Sky-Environment-Map; hier
    // bleibt nur ein schwacher Himmelsrest, sonst wirkt alles flach.
    this.world.lightGroup.add(new THREE.HemisphereLight(0x9ec5ff, 0x1a2330, 0.3));

    const sun = new THREE.DirectionalLight(0xffe6bd, 3.1);
    sun.position.copy(this.world.sunDirection).multiplyScalar(150);
    sun.target.position.set(0, 0, 0);
    sun.castShadow = true;
    sun.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);

    // Schattenfenster: in der offenen Welt auf ~150 m begrenzt und vom
    // `setShadowFocus()` dem Spieler nachgezogen - 480 m in einer 1024er-Karte
    // waeren nur noch weiche Flecken.
    const extent = Math.min(map.halfSize + 14, 155);
    const shadowCamera = sun.shadow.camera;
    shadowCamera.left = -extent;
    shadowCamera.right = extent;
    shadowCamera.top = extent;
    shadowCamera.bottom = -extent;
    shadowCamera.near = 40;
    shadowCamera.far = 330;
    shadowCamera.updateProjectionMatrix();

    // Groebere Karte = groebere Texel: der Normalenversatz muss etwas groesser
    // sein, sonst kacheln die Decks.
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.07;
    sun.shadow.radius = 2.5;

    this.world.lightGroup.add(sun);
    this.world.lightGroup.add(sun.target);
    this.world.sun = sun;

    // Kuehles Gegenlicht von der Gegenseite des Sonnenazimuts.
    //
    // Ohne diese Kante bleiben die dunklen Waffenflaechen flach: Schleiflinien
    // und Griffkoernung sieht man nur, wenn das Licht schraeg darueber streicht.
    // Bewusst ohne Schatten (kostet keinen zweiten Durchgang) und schwach -
    // die Sonne bleibt die Hauptlichtquelle.
    const rim = new THREE.DirectionalLight(0x9ec8ff, 1.15);
    rim.position.copy(this.world.sunDirection).multiplyScalar(-120);
    rim.position.y = 110;
    rim.target.position.set(0, 0, 0);
    rim.castShadow = false;
    this.world.lightGroup.add(rim);
    this.world.lightGroup.add(rim.target);

    // Warme Lampen in den Tunneln - unten ist es sonst stockdunkel
    const tunnels = map.landmarks.filter((landmark) => landmark.kind === 'tunnel');
    // Die Werkzeugkarte hat ihren Kerntunnel ohne eigenen Landmark-Eintrag.
    const spots: Array<[number, number]> = map.halfSize <= 60 ? [[-4.2, 0], [4.2, 0]] : [];
    for (const tunnel of tunnels) {
      spots.push([tunnel.x - 4.2, tunnel.z], [tunnel.x + 4.2, tunnel.z]);
    }

    const tunnelY = tunnels[0]?.y ?? 0;
    for (const [x, z] of spots) {
      this.addLamp(x, tunnelY + MAP_HEIGHTS.tunnelRoof - 0.35, z, 0xffb066, 10, 13);
    }

    // Der Felsbogen bekommt einen warmen Goldschein auf die Krone - die
    // Truhe ist von weitem sichtbar, auch wenn sie im Schatten liegt.
    for (const arch of map.landmarks.filter((landmark) => landmark.kind === 'rock-arch')) {
      this.addLamp(arch.x, (arch.y ?? 0) + 16, arch.z, 0xffd27a, 22, 26);
    }

    // Kalter Spot auf die goldene Truhe (Werkzeugkarte mit Turm)
    if (map.landmarks.some((landmark) => landmark.kind === 'tower')) {
      this.addLamp(0, MAP_HEIGHTS.towerSummit + 2.4, 0, 0xffd27a, 16, 15);
    }

    // Zwei Farbakzente, damit die grosse Flaeche nicht monoton wirkt
    this.addLamp(-map.halfSize * 0.55, 9, -map.halfSize * 0.45, 0x22d3ee, 60, 55);
    this.addLamp(map.halfSize * 0.55, 9, map.halfSize * 0.45, 0xf472b6, 60, 55);
  }

  public addLamp(
    x: number,
    y: number,
    z: number,
    color: number,
    intensity: number,
    distance: number
  ): void {
    const light = new THREE.PointLight(color, intensity, distance, 2);
    light.position.set(x, y, z);
    light.userData.baseIntensity = intensity;
    this.world.lightGroup.add(light);
    this.world.lights.push(light);
  }
}
