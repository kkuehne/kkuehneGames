import * as THREE from 'three';

import type { CharacterHandle } from '@arena/shared/physics/PhysicsWorld';

/**
 * BodyState - alles, was die eigene Figur im Raum ausmacht.
 *
 * Der Zustand liegt in einem Objekt statt in 16 Feldern des Hosts: `position`
 * allein wird aus 13 Dateien gelesen (Bewegung, Bauen, Kamera, HUD, Loot,
 * Treffer). Ein Objekt, das alle teilen, bleibt beim Lesen kurz
 * (`app.body.position`) und macht sichtbar, wer wohin gehoert.
 *
 * Der Server bleibt autoritativ: hier steht nur die lokale Vorhersage, die
 * `LocalMovement` pro Frame fortschreibt und `WorldSetup` beim Weltwechsel
 * zuruecksetzt.
 */
export class BodyState {
  /** Fusspunkt der Figur in Weltkoordinaten */
  public readonly position = new THREE.Vector3();

  /** Kapsel der Figur in der Physik-Welt */
  public character: CharacterHandle | null = null;

  /** Senkrechte Geschwindigkeit (m/s) - Sprung, Fall, Wegstoss */
  public velocityY = 0;

  public grounded = true;

  /** Schwimmzustand - unter Wasser laeuft die Figur langsamer */
  public swimming = false;

  /** Nach einem Sprungpad: waagerechter Schub und reduzierte Schwerkraft */
  public launchX = 0;
  public launchZ = 0;
  public launchTime = 0;

  /** Wegstoss einer Explosion (Rocket-Jump) */
  public knockX = 0;
  public knockZ = 0;
  public knockTime = 0;

  public padCooldownAt = 0;

  /** Bis wann der Sprungpad-Flug als "Pad" gemeldet wird (Fallschutz) */
  public padFlightUntil = 0;

  /** Gleitschirm offen? (nur Paragleiter) */
  public gliding = false;

  /** Nach der Landung: so lange bleibt der Schirm zu (ms, performance.now) */
  public glideRearmAt = 0;

  /** Hoechster Punkt seit dem Verlassen des Bodens (fuer die 3,5-m-Regel) */
  public airbornePeakY = 0;

  /** Nach dem Aufstehen kurz gesperrt, damit Leertaste nicht sofort springt */
  public jumpBlockedUntil = 0;

  /** Leertaste war beim Aufstehen noch gehalten - erst loslassen, dann springen */
  public jumpLocked = false;
}
