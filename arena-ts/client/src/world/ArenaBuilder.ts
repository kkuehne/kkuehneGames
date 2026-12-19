import * as THREE from 'three';

import { ARENA, CAMERA, CRATES } from '@arena/shared/config/GameConfig';

/**
 * ArenaBuilder - baut die Umgebung: Boden, Gitter, Rand, Licht und Kisten.
 *
 * Die Kisten kommen aus `shared/config/GameConfig`, damit Server (Kollision) und
 * Client (Darstellung) nie auseinanderlaufen.
 */
export class ArenaBuilder {
  private static readonly EDGE_OPACITY = 0.14;

  private readonly crateGroup = new THREE.Group();
  private readonly lightGroup = new THREE.Group();
  private readonly edgeMaterial: THREE.LineBasicMaterial;

  private animatedLights: THREE.PointLight[] = [];

  constructor(private readonly scene: THREE.Scene) {
    this.edgeMaterial = new THREE.LineBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: ArenaBuilder.EDGE_OPACITY,
    });
  }

  public build(): void {
    this.buildLights();
    this.buildFloor();
    this.buildBorder();
    this.buildCrates();

    this.scene.add(this.crateGroup);
    this.scene.add(this.lightGroup);
  }

  /** Laesst die Farblichter sanft pulsieren. */
  public update(time: number): void {
    this.animatedLights.forEach((light, index) => {
      const base = light.userData.baseIntensity as number;
      const speed = 0.9 + index * 0.4;
      light.intensity = base + Math.sin(time * speed + index) * 16;
    });
  }

  private buildLights(): void {
    const hemisphere = new THREE.HemisphereLight(0x9ec5ff, 0x0a1220, 1.1);
    this.lightGroup.add(hemisphere);

    const sun = new THREE.DirectionalLight(0xfff1d6, 2.4);
    sun.position.set(22, 34, 16);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -38;
    sun.shadow.camera.right = 38;
    sun.shadow.camera.top = 38;
    sun.shadow.camera.bottom = -38;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 110;
    sun.shadow.bias = -0.0006;
    this.lightGroup.add(sun);
    this.lightGroup.add(sun.target);

    const colored: Array<{ color: number; position: [number, number, number]; intensity: number }> = [
      { color: 0x22d3ee, position: [-20, 7, -16], intensity: 90 },
      { color: 0xf472b6, position: [20, 7, 16], intensity: 90 },
      { color: 0xfbbf24, position: [0, 9, 0], intensity: 70 },
    ];

    for (const entry of colored) {
      const light = new THREE.PointLight(entry.color, entry.intensity, 60, 2);
      light.position.set(...entry.position);
      light.userData.baseIntensity = entry.intensity;
      this.lightGroup.add(light);
      this.animatedLights.push(light);
    }
  }

  private buildFloor(): void {
    const floorGeometry = new THREE.PlaneGeometry(ARENA.size, ARENA.size);
    const floorMaterial = new THREE.MeshStandardMaterial({
      color: 0x16233a,
      roughness: 0.82,
      metalness: 0.22,
    });

    const floor = new THREE.Mesh(floorGeometry, floorMaterial);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);

    const grid = new THREE.GridHelper(ARENA.size, ARENA.gridDivisions, 0x2b4a76, 0x1a2c46);
    grid.position.y = 0.01;
    const gridMaterial = grid.material as THREE.Material;
    gridMaterial.transparent = true;
    gridMaterial.opacity = 0.55;
    this.scene.add(grid);
  }

  private buildBorder(): void {
    const half = ARENA.halfSize;
    const points = [
      new THREE.Vector3(-half, 0.05, -half),
      new THREE.Vector3(half, 0.05, -half),
      new THREE.Vector3(half, 0.05, half),
      new THREE.Vector3(-half, 0.05, half),
      new THREE.Vector3(-half, 0.05, -half),
    ];

    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    const material = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.75,
    });

    this.scene.add(new THREE.Line(geometry, material));
  }

  private buildCrates(): void {
    for (const crate of CRATES) {
      const geometry = new THREE.BoxGeometry(crate.w, crate.h, crate.d);
      const material = new THREE.MeshStandardMaterial({
        color: crate.color,
        roughness: 0.55,
        metalness: 0.18,
        emissive: crate.color,
        emissiveIntensity: 0.14,
      });

      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(crate.x, crate.y, crate.z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.crateGroup.add(mesh);

      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geometry), this.edgeMaterial);
      edges.position.copy(mesh.position);
      this.crateGroup.add(edges);
    }
  }

  /** Kamerastandardwerte fuer den Aufrufer. */
  public static cameraDefaults(): { fov: number; distance: number } {
    return { fov: CAMERA.fov, distance: CAMERA.distance };
  }
}
