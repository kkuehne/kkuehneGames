import * as THREE from 'three';

import { ARENA } from '@arena/shared/config/GameConfig';
import {
  ARENA_CRATES,
  ARENA_STRUCTURES,
  ARENA_HEIGHTS,
  type ArenaBox,
  type ArenaSurface,
} from '@arena/shared/map/ArenaLayout';

import { TextureFactory } from '../graphics/TextureFactory.ts';

/**
 * ArenaBuilder - baut die sichtbare Arena.
 *
 * Die Geometrie kommt ausschliesslich aus `shared/map/ArenaLayout`: dieselbe
 * Liste, aus der Server und Client ihre Rapier-Collider bauen. Dadurch steht
 * nie ein Mesh ohne Kollision (oder umgekehrt) in der Welt.
 *
 * Jede Box bekommt UVs in Weltmass ("ein Kachel = X Meter"), damit die
 * prozeduralen Texturen auf einem 14-m-Deck genauso dicht sitzen wie auf einem
 * 0,6-m-Pfeiler. Die einzige Ausnahme ist der Boden: er ist eine Ebene mit
 * eigener UV-Skalierung.
 */
export class ArenaBuilder {
  private readonly group = new THREE.Group();
  private readonly crateGroup = new THREE.Group();
  private readonly lightGroup = new THREE.Group();
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private animatedLights: THREE.PointLight[] = [];
  private tunnelLights: THREE.PointLight[] = [];

  constructor(
    private readonly scene: THREE.Scene,
    /** Richtung zur Sonne (kommt aus dem EnvironmentBuilder) */
    private readonly sunDirection: THREE.Vector3 = new THREE.Vector3(0.5, 0.8, 0.3).normalize()
  ) {}

  public build(): void {
    this.buildLights();
    this.buildFloor();
    this.buildBorder();
    this.buildStructures();
    this.buildCrates();

    this.scene.add(this.group);
    this.scene.add(this.crateGroup);
    this.scene.add(this.lightGroup);
  }

  /** Laesst die Farblichter sanft pulsieren; die Tunnellampen flackern leicht. */
  public update(time: number): void {
    this.animatedLights.forEach((light, index) => {
      const base = light.userData.baseIntensity as number;
      const speed = 0.9 + index * 0.4;
      light.intensity = base + Math.sin(time * speed + index) * 12;
    });

    this.tunnelLights.forEach((light, index) => {
      const base = light.userData.baseIntensity as number;
      // Zwei ueberlagerte Sinusse: kein sichtbarer Takt, nur Leben
      const flicker = Math.sin(time * 7.3 + index * 2.1) * 0.06 + Math.sin(time * 2.1 + index) * 0.04;
      light.intensity = base * (1 + flicker);
    });
  }

  // --- Licht --------------------------------------------------------------

  private buildLights(): void {
    // Nur ein schwacher Himmelsrest: das Umgebungslicht kommt aus der
    // gebackenen Sky-Environment-Map, sonst wirkt alles flach und doppelt.
    const hemisphere = new THREE.HemisphereLight(0x9ec5ff, 0x1a2330, 0.28);
    this.lightGroup.add(hemisphere);

    const sun = new THREE.DirectionalLight(0xffe6bd, 2.9);
    // Sonne aus der Himmelsrichtung, weit genug weg fuer den Schattenwurf
    sun.position.copy(this.sunDirection).multiplyScalar(80);
    sun.target.position.set(0, 0, 0);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);

    const shadowCamera = sun.shadow.camera;
    shadowCamera.left = -44;
    shadowCamera.right = 44;
    shadowCamera.top = 44;
    shadowCamera.bottom = -44;
    shadowCamera.near = 1;
    shadowCamera.far = 190;
    shadowCamera.updateProjectionMatrix();

    sun.shadow.bias = -0.0004;
    // Grosse flache Flaechen (Deck, Plattformen) neigen sonst zu Schattenakne
    sun.shadow.normalBias = 0.035;
    sun.shadow.radius = 2.5;

    this.lightGroup.add(sun);
    this.lightGroup.add(sun.target);

    const accentColors: Array<{ color: number; position: [number, number, number]; intensity: number }> = [
      { color: 0x22d3ee, position: [-20, 8, -16], intensity: 70 },
      { color: 0xf472b6, position: [20, 8, 16], intensity: 70 },
      { color: 0xfbbf24, position: [0, 10, 0], intensity: 55 },
    ];

    for (const entry of accentColors) {
      const light = new THREE.PointLight(entry.color, entry.intensity, 46, 2);
      light.position.set(...entry.position);
      light.userData.baseIntensity = entry.intensity;
      this.lightGroup.add(light);
      this.animatedLights.push(light);
    }

    // Tunnellampen: warmes Licht in der Unterfuehrung, damit man die Truhe sieht
    for (const x of [-4.6, 4.6]) {
      const light = new THREE.PointLight(0xffb066, 9, 12, 2);
      light.position.set(x, 2.9, 0);
      light.userData.baseIntensity = 9;
      this.lightGroup.add(light);
      this.tunnelLights.push(light);
    }

    // Auf der Turmspitze: kalter Spot auf die goldene Truhe
    const summitLight = new THREE.PointLight(0xffd27a, 14, 14, 2);
    summitLight.position.set(0, ARENA_HEIGHTS.summit + 2.6, 0);
    this.lightGroup.add(summitLight);
  }

  // --- Boden --------------------------------------------------------------

  private buildFloor(): void {
    const tile = TextureFactory.tile('concrete');
    const floorMaterial = TextureFactory.material('concrete');

    const floorGeometry = new THREE.PlaneGeometry(ARENA.size, ARENA.size);
    this.geometries.push(floorGeometry);

    // Ebene UVs auf Weltmass bringen: 1 Kachel = 4 m
    const uv = floorGeometry.getAttribute('uv') as THREE.BufferAttribute;
    const repeat = ARENA.size / tile;
    for (let i = 0; i < uv.count; i += 1) {
      uv.setXY(i, uv.getX(i) * repeat, uv.getY(i) * repeat);
    }
    uv.needsUpdate = true;

    const floor = new THREE.Mesh(floorGeometry, floorMaterial);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.group.add(floor);

    // Dunkle Fuge unter der Arena: der Boden endet nicht im Nichts
    const plinthGeometry = new THREE.BoxGeometry(ARENA.size + 6, 3, ARENA.size + 6);
    this.geometries.push(plinthGeometry);
    const plinth = new THREE.Mesh(plinthGeometry, TextureFactory.material('metal'));
    plinth.position.y = -1.52;
    this.group.add(plinth);
  }

  private buildBorder(): void {
    const half = ARENA.halfSize;
    const points = [
      new THREE.Vector3(-half, 0.04, -half),
      new THREE.Vector3(half, 0.04, -half),
      new THREE.Vector3(half, 0.04, half),
      new THREE.Vector3(-half, 0.04, half),
      new THREE.Vector3(-half, 0.04, -half),
    ];

    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    this.geometries.push(geometry);
    const material = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.55,
    });
    this.materials.push(material);

    this.group.add(new THREE.Line(geometry, material));
  }

  // --- Bauwerke -----------------------------------------------------------

  private buildStructures(): void {
    for (const box of ARENA_STRUCTURES) {
      this.group.add(this.structureMesh(box));
    }
  }

  /**
   * Mesh zu einer Layout-Box. Die Drehung ist `YXZ`: erst die Neigung der
   * Rampe um X, dann die Ausrichtung um Y - exakt die Reihenfolge, in der
   * `PhysicsWorld.addBox` seine Quaternion multipliziert.
   */
  private structureMesh(box: ArenaBox): THREE.Mesh {
    const geometry = this.boxGeometry(box.hx * 2, box.hy * 2, box.hz * 2, TextureFactory.tile(box.surface));
    const material = TextureFactory.material(box.surface);

    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(box.x, box.y, box.z);
    mesh.rotation.set(
      THREE.MathUtils.degToRad(box.rotX),
      THREE.MathUtils.degToRad(box.rotY),
      0,
      'YXZ'
    );

    // Zierrat (Goldkanten) wirft keinen Schatten - spart Fuellrate
    mesh.castShadow = box.role !== 'decor';
    mesh.receiveShadow = true;
    mesh.name = box.id;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();

    return mesh;
  }

  /**
   * Box mit UVs in Weltmass.
   *
   * `BoxGeometry` liefert je Flaeche 4 Eckpunkte in der Reihenfolge
   * +X, -X, +Y, -Y, +Z, -Z. Jede Flaeche bekommt ihre echte Kantenlaenge
   * geteilt durch die Kachelgroesse - so bleibt die Textur ueberall gleich
   * gross, egal ob Wand, Boden oder Rampe.
   */
  private boxGeometry(width: number, height: number, depth: number, tile: number): THREE.BoxGeometry {
    const geometry = new THREE.BoxGeometry(width, height, depth);
    this.geometries.push(geometry);

    const uv = geometry.getAttribute('uv') as THREE.BufferAttribute;
    // (u-Kante, v-Kante) je Flaeche
    const faces: Array<[number, number]> = [
      [depth, height],
      [depth, height],
      [width, depth],
      [width, depth],
      [width, height],
      [width, height],
    ];

    for (let face = 0; face < 6; face += 1) {
      const [uSize, vSize] = faces[face]!;
      const uScale = uSize / tile;
      const vScale = vSize / tile;
      for (let corner = 0; corner < 4; corner += 1) {
        const index = face * 4 + corner;
        uv.setXY(index, uv.getX(index) * uScale, uv.getY(index) * vScale);
      }
    }
    uv.needsUpdate = true;

    return geometry;
  }

  // --- Kisten -------------------------------------------------------------

  private buildCrates(): void {
    const material = TextureFactory.material('wood');
    const edgeMaterial = new THREE.LineBasicMaterial({
      color: 0x1c1208,
      transparent: true,
      opacity: 0.35,
    });
    this.materials.push(edgeMaterial);

    for (const crate of ARENA_CRATES) {
      const geometry = this.boxGeometry(crate.w, crate.h, crate.d, TextureFactory.tile('wood'));
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(crate.x, crate.y, crate.z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.crateGroup.add(mesh);

      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geometry), edgeMaterial);
      this.materials.push(edges.material as THREE.Material);
      edges.position.copy(mesh.position);
      this.crateGroup.add(edges);
    }
  }

  public dispose(): void {
    this.scene.remove(this.group);
    this.scene.remove(this.crateGroup);
    this.scene.remove(this.lightGroup);
    for (const geometry of this.geometries) geometry.dispose();
    for (const material of this.materials) material.dispose();
    this.geometries.length = 0;
    this.materials.length = 0;
  }
}
