/**
 * Sichtpruefung der gebatchten Figuren (Schritt 2+3 aus
 * `docs/plan-batched-characters.md`).
 *
 * Wegwerf-Seite: baut echte `CharacterRig`s mit `RigBatch`, laesst den
 * `CharacterAnimator` laufen und zeigt, was der Umbau leisten muss -
 * Skin-Farben, Akzent-Gluehen, Team-Trim, Rucksack-Leuchten, Gleitschirm,
 * Waffe in der Hand, Sichtbarkeit (tot/getarnt) und Treffer-Gluehen.
 *
 * Aufruf: `pnpm dev:client` und dann
 *   pnpm spike:rig
 */
import * as THREE from 'three';

import { DEFAULT_PIPELINE, RenderPipeline } from '../src/graphics/RenderPipeline.ts';
import { CharacterRig } from '../src/entities/CharacterRig.ts';
import { CharacterAnimator } from '../src/entities/CharacterAnimator.ts';
import { RigBatch } from '../src/entities/RigBatch.ts';
import { RIG_MATERIAL_CLASSES } from '../src/entities/RigMaterials.ts';
import { GLIDER_SAIL } from '../src/entities/CharacterBackpackParts.ts';
import { WeaponAttachment } from '../src/weapons/WeaponAttachment.ts';
import { WeaponBatch } from '../src/weapons/WeaponBatch.ts';
import type { SkinConfig } from '@arena/shared/customization/SkinConfig';

interface Figure {
  rig: CharacterRig;
  animator: CharacterAnimator;
  weapon?: WeaponAttachment;
  speed: number;
}

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x05070c);

scene.add(new THREE.HemisphereLight(0x9fc4ff, 0x1a2030, 1.5));
const sun = new THREE.DirectionalLight(0xffffff, 2.1);
sun.position.set(3, 5, 4);
scene.add(sun);

const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(30, 30),
  new THREE.MeshStandardMaterial({ color: 0x141a24, roughness: 0.95, metalness: 0 })
);
floor.rotation.x = -Math.PI / 2;
scene.add(floor);

const camera = new THREE.PerspectiveCamera(38, window.innerWidth / window.innerHeight, 0.1, 100);
camera.position.set(0, 1.55, 6.4);
camera.lookAt(0, 1.05, 0);

const batch = new RigBatch(scene);
const weaponBatch = new WeaponBatch(scene);
const figures: Figure[] = [];

/** Figur hinstellen: Position, Blickrichtung und Animationstempo. */
function place(x: number, yaw: number, look: SkinConfig, color: number, speed: number): Figure {
  const rig = new CharacterRig(look, color, batch);
  rig.group.position.set(x, 0, 0);
  rig.group.rotation.y = yaw;
  scene.add(rig.group);

  const figure: Figure = { rig, animator: new CharacterAnimator(rig), speed };
  figures.push(figure);
  return figure;
}

const looks: SkinConfig[] = [
  { skinId: 'ranger', accentColor: 'cyan', backpackId: 'ammo_pack' },
  { skinId: 'heavy', accentColor: 'orange', backpackId: 'builder_pack' },
  { skinId: 'scout', accentColor: 'lime', backpackId: 'medic_pack' },
  // Gleitschirm zuletzt: das offene Segel ist 2,5 m breit und soll nicht
  // ueber die Nachbarn liegen (es ist kein verzerrtes Kopfteil).
  { skinId: 'cyber', accentColor: 'magenta', backpackId: 'glider_pack' },
];

const spacing = 1.35;
const offset = -((looks.length - 1) * spacing) / 2;
// Umdrehen: die Figuren schauen zur Kamera (Visier und Brustplatte sind vorne).
const placed = looks.map((look, index) =>
  place(
    offset + index * spacing,
    Math.PI - 0.3 + index * 0.1,
    look,
    0x38bdf8,
    index % 2 === 0 ? 4.2 : 2.4
  )
);

// Teamfarbe auf dem Trim (blau links, rot rechts)
placed[0]!.rig.setTeam('blue');
placed[2]!.rig.setTeam('red');

// Gleitschirm aufgeklappt
placed[3]!.rig.setGliderOpen(true);

// Treffer-Gluehen bei der zweiten Figur
placed[1]!.rig.setHitGlow(1);

// Waffe in der Hand (Pistole) - sitzt am weaponMount des Torsos
const weapon = new WeaponAttachment(0x38bdf8, weaponBatch);
weapon.setWeapon('pistol');
// Genau wie PlayerEntity: der Anhaengepunkt liefert die Lage, die Waffe sitzt
// bei (0,0,0) darin (der eigene Offset gilt nur beim direkten Anhaengen).
weapon.group.position.set(0, 0, 0);
weapon.group.rotation.set(0, 0, 0);
placed[0]!.rig.weaponMount.add(weapon.group);
placed[0]!.weapon = weapon;

// Zweite Waffe mit Gurt (LMG): prueft die 30 Gurtglieder im Batch
const lmg = new WeaponAttachment(0x38bdf8, weaponBatch);
lmg.setWeapon('lmg');
lmg.group.position.set(0, 0, 0);
lmg.group.rotation.set(0, 0, 0);
placed[1]!.rig.weaponMount.add(lmg.group);
placed[1]!.weapon = lmg;

// Tote/getarnte Figur daneben: darf nicht gezeichnet werden
const hiddenRig = new CharacterRig(
  { skinId: 'cyber', accentColor: 'violet', backpackId: 'ammo_pack' },
  0xff5566,
  batch
);
hiddenRig.group.position.set(offset + looks.length * spacing, 0, 0);
hiddenRig.setVisible(false);
scene.add(hiddenRig.group);

const pipeline = new RenderPipeline(document.body, DEFAULT_PIPELINE);

let time = 0;
let frames = 0;

const frame = (): void => {
  const delta = 1 / 60;
  time += delta;
  frames += 1;

  for (const figure of figures) {
    figure.animator.update(delta, {
      speed: figure.speed,
      grounded: true,
      verticalSpeed: 0,
      pitch: 0,
      alive: true,
    });
    figure.rig.updateGlider(delta);
    figure.weapon?.update(delta);
  }

  // Genau wie in GameApp: erst animieren, dann Matrizen in die Batches
  batch.writeMatrices();
  weaponBatch.writeMatrices();

  pipeline.beginFrame();
  pipeline.render(scene, camera);

  if (frames === 90) {
    const instances = batch.stats.instances;
    const total =
      instances.cloth + instances.trim + instances.metal + instances.glow + instances.ring;
    const hiddenVisible = (() => {
      const mesh = batch.batch('cloth');
      let visible = 0;
      for (let id = 0; id < mesh.maxInstanceCount; id += 1) {
        if (mesh.getVisibleAt(id)) visible += 1;
      }
      return visible;
    })();

    // Ringe: die ausgeblendete Figur darf keinen sichtbaren Ring haben
    const ringMesh = batch.batch('ring');
    let visibleRings = 0;
    for (let id = 0; id < ringMesh.maxInstanceCount; id += 1) {
      if (ringMesh.getVisibleAt(id)) visibleRings += 1;
    }

    // Spannweite des offenen Segels: zwei Fluegel plus Mittelstueck
    const sail = placed[3]!.rig.gliderSail;
    const sailSpan = sail ? (2 * GLIDER_SAIL.offset + GLIDER_SAIL.span) * sail.scale.x : 0;

    const lines = [
      `Figuren: ${batch.stats.rigs} Rigs, ${total} Teile in ${RIG_MATERIAL_CLASSES.length} Batches`,
      `Instanzen: cloth ${instances.cloth}, trim ${instances.trim}, metal ${instances.metal}, glow ${instances.glow}, ring ${instances.ring}`,
      `Draw-Calls (Pipeline): ${pipeline.drawCalls}`,
      `Sichtbare cloth-Instanzen: ${hiddenVisible} (die ausgeblendete Figur fehlt)`,
      `Sichtbare Ringe: ${visibleRings} von ${batch.stats.instances.ring} (ausgeblendete Figur ohne Ring)`,
      `Segel offen: ${sailSpan.toFixed(2)} m Spannweite (Paragleiter, kein verzerrtes Teil)`,
    ];

    const report = document.getElementById('report');
    if (report) report.textContent = lines.join('\n');
    (window as unknown as { __spike: unknown }).__spike = { lines };
    (window as unknown as { __spikeReady: boolean }).__spikeReady = true;
    return;
  }

  requestAnimationFrame(frame);
};

requestAnimationFrame(frame);
