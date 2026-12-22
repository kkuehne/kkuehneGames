import * as THREE from 'three';

import { CAMERA } from '@arena/shared/config/GameConfig';

import { VfxManager } from '../effects/VfxManager.ts';
import { CameraController } from './CameraController.ts';
import { WeaponAttachment } from '../weapons/WeaponAttachment.ts';
import { WeaponJuice } from '../weapons/WeaponJuice.ts';
import { BuildingView } from '../building/BuildingView.ts';
import { BuildPreview } from '../building/BuildPreview.ts';
import { DEFAULT_ENVIRONMENT, EnvironmentBuilder } from '../graphics/EnvironmentBuilder.ts';
import { RenderPipeline } from '../graphics/RenderPipeline.ts';
import { RigBatch } from '../entities/RigBatch.ts';
import { WeaponBatch } from '../weapons/WeaponBatch.ts';

/**
 * Sichtweite in Metern.
 *
 * `camera.far` und das Nebelende sind **dieselbe** Zahl: was geclippt wird,
 * ist vorher schon vollstaendig in Nebelfarbe verschwunden. Alles jenseits von
 * 230 m muss die GPU also gar nicht erst zeichnen - auf einem Laptop der
 * groesste Einzelposten.
 */
const VIEW_FAR = 230;
const FOG_NEAR = 150;
const FOG_FAR = 230;

/**
 * Alles, was beim Start genau einmal gebaut wird und danach nur noch benutzt.
 *
 * Szene, Kamera, Renderer mit Bloom, Himmel samt gebackener Environment-Map,
 * die Waffe in der Egoperspektive und die Bau-Darstellung. Die Reihenfolge ist
 * bindend: die Kamera muss vor dem VfxManager stehen (er haengt Partikel an die
 * Szene), die View-Waffe vor dem WeaponJuice (er liest ihre Ruhepose).
 */
export interface BootstrappedScene {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  /** Renderer, EffectComposer (Bloom) und ACES-Tonemapping */
  graphics: RenderPipeline;
  /** Himmel, gebackene Environment-Map und Distanznebel */
  environment: EnvironmentBuilder;
  /** Richtung zur Sonne - wird beim Bau jeder neuen Karte gebraucht */
  sunDirection: THREE.Vector3;
  vfx: VfxManager;
  /** Waffe in der Egoperspektive (haengt an der Kamera) */
  viewWeapon: WeaponAttachment;
  /** Rueckstoss, Druckwellen-Wackeln, FOV-Punch */
  camera3d: CameraController;
  /** Physische Wucht des Waffenmodells in der Hand */
  juice: WeaponJuice;
  buildingView: BuildingView;
  buildPreview: BuildPreview;
  /** Figuren-Teile aller Spieler (vier Batches, ein Draw-Call je Klasse) */
  rigBatch: RigBatch;
  /** Statische Waffenteile aller Traeger (ein Batch je Material) */
  weaponBatch: WeaponBatch;
}

export function bootstrapScene(): BootstrappedScene {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(
    CAMERA.fov,
    window.innerWidth / window.innerHeight,
    0.1,
    // 230 m reichen bei diesem Nebel: dahinter ist ohnehin alles Horizontfarbe
    VIEW_FAR
  );
  camera.position.set(0, 5, 8);
  const vfx = new VfxManager(scene, camera);

  // Renderer + EffectComposer (RenderPass, Bloom, OutputPass mit ACES)
  const graphics = new RenderPipeline(document.body);
  // Waffen-Batches muessen vor der View-Waffe stehen (sie meldet ihr Modell an)
  const weaponBatch = new WeaponBatch(scene);

  // Himmel und Umgebungslicht backen, Sonnenrichtung fuer den Schattenwurf.
  // Nebel und Sichtweite enden auf derselben Distanz (230 m), damit der
  // Uebergang in den Himmel nirgends als harte Kante auffaellt.
  const environment = new EnvironmentBuilder(graphics.renderer, scene, {
    ...DEFAULT_ENVIRONMENT,
    fogNear: FOG_NEAR,
    fogFar: FOG_FAR,
  });
  const { sunDirection } = environment.build();

  // Kamera in die Szene, damit die View-Waffe als Kind mitgerendert wird
  camera.fov = CAMERA.firstPerson.fov;
  camera.updateProjectionMatrix();
  scene.add(camera);

  const viewWeapon = new WeaponAttachment(0x38bdf8, weaponBatch);
  viewWeapon.group.position.set(0.3, -0.28, -0.7);
  viewWeapon.group.rotation.set(0.02, 0.06, 0);
  viewWeapon.group.scale.setScalar(0.85);
  // Leere Huelsen landen im VfxManager (nur das MG hat eine Auswurfklappe)
  viewWeapon.onCasing = (position, velocity) => {
    vfx.ejectCasing(position, velocity);
    // winziger Rauch-Puff am Auswurf
    vfx.casingPuff(position);
  };
  camera.add(viewWeapon.group);

  return {
    scene,
    camera,
    graphics,
    environment,
    sunDirection,
    vfx,
    viewWeapon,
    camera3d: new CameraController(camera),
    // Liest die eben gesetzte Ruhepose als Ausgangslage
    juice: new WeaponJuice(viewWeapon),
    buildingView: new BuildingView(scene),
    buildPreview: new BuildPreview(scene),
    rigBatch: new RigBatch(scene),
    weaponBatch,
  };
}
