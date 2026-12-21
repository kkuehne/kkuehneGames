#!/usr/bin/env node
/**
 * Prueft Ballistik und Waffenwerte deterministisch:
 * Schadensabfall auf Distanz, Schwerkraft, Raketenzuendung, Deckel auf
 * Hoechstgeschwindigkeit, Explosionsdruckwelle und den Minigun-Anlauf.
 *
 * Aufruf: pnpm test:ballistics
 */

import {
  WEAPONS,
  WEAPON_ORDER,
  damageFalloffFactor,
  isProjectileKind,
  type WeaponStats,
} from '../shared/weapons/WeaponTypes.ts';
import {
  PROJECTILE_GRAVITY,
  advanceVelocity,
  damageAtDistance,
  directionOf,
  explosionDamageAt,
  speedOf,
} from '../server/src/projectiles/ProjectilePhysics.ts';
import { MinigunWeapon } from '../server/src/weapons/MinigunWeapon.ts';
import { SniperWeapon } from '../server/src/weapons/SniperWeapon.ts';
import type { FireContext } from '../server/src/weapons/BaseWeapon.ts';

const failures = [];

function check(label, condition, extra) {
  console.log(`[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`);
  if (!condition) failures.push(label);
}

function stat(value, fallback = NaN) {
  return Number.isFinite(value) ? value : fallback;
}

// --- Waffenwerte --------------------------------------------------------
{
  check('acht Waffen in der Reihenfolge', WEAPON_ORDER.length === 8, String(WEAPON_ORDER.length));
  check('Slot 1 Spitzhacke, dann Pistole, Schrot und Blaster',
    WEAPON_ORDER[0] === 'pickaxe' &&
      WEAPON_ORDER[1] === 'pistol' &&
      WEAPON_ORDER[2] === 'shotgun' &&
      WEAPON_ORDER[3] === 'blaster',
    WEAPON_ORDER.slice(0, 4).join(','));

  let complete = true;
  const broken = [];

  for (const id of WEAPON_ORDER) {
    const weapon = WEAPONS[id];

    if (!weapon || weapon.id !== id) {
      complete = false;
      broken.push(`${id}:id`);
      continue;
    }

    const numbers: Array<[string, number]> = [
      ['damage', weapon.damage],
      ['fireRateMs', weapon.fireRateMs],
      ['projectileSpeed', weapon.projectileSpeed],
      ['pierce', weapon.pierce],
      ['spread', weapon.spread],
      ['magazineSize', weapon.magazineSize],
      ['reloadTimeMs', weapon.reloadTimeMs],
      ['gravityScale', weapon.gravityScale],
      ['acceleration', weapon.acceleration],
      ['maxSpeed', weapon.maxSpeed],
      ['damageFalloffStart', weapon.damageFalloffStart],
      ['damageFalloffEnd', weapon.damageFalloffEnd],
      ['damageFalloffMin', weapon.damageFalloffMin],
      ['spinUpMs', weapon.spinUpMs],
      ['recoilKick', weapon.recoilKick],
      ['moveSpeedMultiplier', weapon.moveSpeedMultiplier],
      ['explosionRadius', weapon.explosionRadius],
      ['zoomFov', weapon.zoomFov],
    ];

    for (const [name, value] of numbers) {
      if (!Number.isFinite(value)) {
        complete = false;
        broken.push(`${id}:${name}`);
      }
    }

    if (!isProjectileKind(weapon.projectileKind)) {
      complete = false;
      broken.push(`${id}:kind`);
    }
  }

  check('alle Ballistik-Felder sind gesetzt', complete, broken.slice(0, 4).join(', '));
  check('jede Waffe hat eigenen Schaden', new Set(WEAPON_ORDER.map((id) => WEAPONS[id].damage)).size >= 5);
}

// --- Schadensabfall ------------------------------------------------------
{
  check('ohne Abfallgrenzen bleibt der Schaden voll',
    damageFalloffFactor(500, 0, 0, 1) === 1);
  check('unter der Startdistanz voll',
    damageFalloffFactor(5, 10, 22, 0.12) === 1,
    String(damageFalloffFactor(5, 10, 22, 0.12)));
  check('hinter der Enddistanz Restwert',
    damageFalloffFactor(40, 10, 22, 0.12) === 0.12,
    String(damageFalloffFactor(40, 10, 22, 0.12)));

  const middle = damageFalloffFactor(16, 10, 22, 0.12);
  check('linear zwischen Start und Ende', Math.abs(middle - 0.56) < 0.001, middle.toFixed(3));
  check('Abfall ist monoton',
    damageFalloffFactor(12, 10, 22, 0.12) > damageFalloffFactor(18, 10, 22, 0.12));

  // Schrot mit den echten Waffenwerten: eine Garbe = alle Pellets zusammen
  const volley = (distance: number): number =>
    WEAPONS.shotgun.projectilesPerShot *
    damageAtDistance(
      WEAPONS.shotgun.damage,
      distance,
      WEAPONS.shotgun.damageFalloffStart,
      WEAPONS.shotgun.damageFalloffEnd,
      WEAPONS.shotgun.damageFalloffMin
    );

  check('Schrot auf 4 m: Garbe macht ueber 100 Schaden', volley(4) > 100, volley(4).toFixed(1));
  check('Schrot auf 4 m: volle 144 Schaden',
    Math.abs(volley(4) - 144) < 1e-6, volley(4).toFixed(1));
  check('Schrot auf 18 m: unter 25 Schaden', volley(18) < 25, volley(18).toFixed(1));
  check('Schrot auf 16 m: nur noch 15 Prozent',
    Math.abs(volley(16) - 144 * 0.15) < 1e-6, volley(16).toFixed(1));
  check('Schrot faellt zwischen 5 und 16 m monoton',
    volley(5) > volley(10) && volley(10) > volley(15),
    `${volley(5).toFixed(1)} > ${volley(10).toFixed(1)} > ${volley(15).toFixed(1)}`);
  const pistolAt40 = damageAtDistance(
    WEAPONS.pistol.damage,
    40,
    WEAPONS.pistol.damageFalloffStart,
    WEAPONS.pistol.damageFalloffEnd,
    WEAPONS.pistol.damageFalloffMin
  );
  check('Pistole faellt auf ihren Restwert',
    Math.abs(pistolAt40 - WEAPONS.pistol.damage * WEAPONS.pistol.damageFalloffMin) < 1e-9,
    pistolAt40.toFixed(2));
}

// --- Schwerkraft und Zuendung --------------------------------------------
{
  const falling = { vx: 10, vy: 0, vz: 0 };
  advanceVelocity(falling, { gravityScale: 1, acceleration: 0, maxSpeed: 0 }, 0.5);
  check('Schwerkraft zieht nach unten',
    Math.abs(falling.vy - PROJECTILE_GRAVITY * 0.5) < 1e-6,
    falling.vy.toFixed(3));

  const flat = { vx: 10, vy: 0, vz: 0 };
  advanceVelocity(flat, { gravityScale: 0, acceleration: 0, maxSpeed: 0 }, 0.5);
  check('ohne gravityScale gerade Flugbahn', flat.vy === 0);

  const rocket = { vx: 18, vy: 0, vz: 0 };
  advanceVelocity(rocket, { gravityScale: 0, acceleration: 42, maxSpeed: 52 }, 0.5);
  check('Rakete zuendet durch (18 + 42*0.5 = 39)',
    Math.abs(speedOf(rocket) - 39) < 0.01,
    speedOf(rocket).toFixed(2));

  for (let index = 0; index < 200; index += 1) {
    advanceVelocity(rocket, { gravityScale: 0, acceleration: 42, maxSpeed: 52 }, 0.05);
  }
  check('Hoechstgeschwindigkeit wird gedeckelt', speedOf(rocket) <= 52.001,
    speedOf(rocket).toFixed(2));

  const two = { vx: 20, vy: 0, vz: 0 };
  advanceVelocity(two, { gravityScale: 2, acceleration: 0, maxSpeed: 0 }, 0.25);
  check('doppelte Schwerkraft wirkt doppelt',
    Math.abs(two.vy - PROJECTILE_GRAVITY * 2 * 0.25) < 1e-6,
    two.vy.toFixed(3));

  check('Richtung wird normiert',
    Math.abs(Math.hypot(directionOf({ vx: 3, vy: 4, vz: 0 }).x, directionOf({ vx: 3, vy: 4, vz: 0 }).y) - 1) < 1e-9);
  check('stehendes Projektil hat keine Richtung',
    directionOf({ vx: 0, vy: 0, vz: 0 }).x === 0);
}

// --- Explosion -----------------------------------------------------------
{
  check('Explosion am Zentrum: 55 Prozent', Math.abs(explosionDamageAt(75, 0, 4.5) - 75 * 0.55) < 1e-9,
    explosionDamageAt(75, 0, 4.5).toFixed(2));
  check('Explosion am Rand: kein Schaden', explosionDamageAt(75, 4.5, 4.5) === 0);
  check('Explosion in der Mitte: halbe Druckwelle',
    Math.abs(explosionDamageAt(75, 2.25, 4.5) - 75 * 0.275) < 1e-9,
    explosionDamageAt(75, 2.25, 4.5).toFixed(2));
  check('Radius 0 explodiert nicht', explosionDamageAt(75, 0, 0) === 0);
}

// --- Minigun-Anlauf ------------------------------------------------------
{
  const weapon = new MinigunWeapon();
  const shots: Array<{ damage: number; speed: number }> = [];

  const context: FireContext = {
    origin: { x: 0, y: 1, z: 0 },
    direction: { x: 0, y: 0, z: -1 },
    ownerId: 'tester',
    color: 0xffffff,
    weaponId: 'minigun',
    spawn: (shot) => shots.push({ damage: shot.damage, speed: shot.speed }),
  };

  check('Minigun startet mit vollem Magazin', weapon.ammo === WEAPONS.minigun.magazineSize,
    String(weapon.ammo));

  check('erster Druck: kein Schuss', weapon.tryFire(0, context) === false);
  check('nach 200 ms: noch kein Schuss', weapon.tryFire(200, context) === false);
  check('Anlauf verbraucht keine Munition', weapon.ammo === WEAPONS.minigun.magazineSize,
    String(weapon.ammo));
  check('Anlauf-Fortschritt liegt bei 200 ms unter 1',
    weapon.spinRatio(200) > 0.4 && weapon.spinRatio(200) < 0.5,
    weapon.spinRatio(200).toFixed(2));

  check('nach 450 ms faellt der erste Schuss', weapon.tryFire(451, context) === true);
  check('genau ein Projektil', shots.length === 1, String(shots.length));
  check('Munition ist um eins reduziert',
    weapon.ammo === WEAPONS.minigun.magazineSize - 1,
    String(weapon.ammo));

  check('Feuerrate greift (55 ms)', weapon.tryFire(470, context) === false);

  // Abzug loslassen: nach 280 ms faellt die Drehzahl
  weapon.update(800);
  check('ohne Abzug faellt der Anlauf zurueck', weapon.spinRatio(800) === 0,
    weapon.spinRatio(800).toFixed(2));

  check('neuer Druck beginnt wieder mit Anlauf', weapon.tryFire(900, context) === false);
  check('und schiesst nach erneutem Anlauf', weapon.tryFire(1360, context) === true);
}

// --- Minigun: Ueberhitzung ----------------------------------------------
{
  const weapon = new MinigunWeapon();
  let shots = 0;
  let overheatedAt = 0;

  const context: FireContext = {
    origin: { x: 0, y: 1, z: 0 },
    direction: { x: 0, y: 0, z: -1 },
    ownerId: 'tester',
    color: 0xffffff,
    weaponId: 'minigun',
    spawn: () => {},
  };

  // Dauerfeuer mit Abkuehlung zwischen den Ticks (wie im Raum)
  for (let now = 0; now <= 6000; now += 16) {
    weapon.update(now);
    if (weapon.tryFire(now, context)) shots += 1;

    if (weapon.isOverheated) {
      overheatedAt = now;
      break;
    }
  }

  check('Minigun ueberhitzt bei Dauerfeuer', weapon.isOverheated === true,
    `${shots} Schuss bis ${overheatedAt} ms`);
  check('Ueberhitzung braucht viele Schuesse', shots >= 20 && shots <= 45, String(shots));
  check('Hitze steht am Anschlag', weapon.heat >= 1 - 1e-9, weapon.heat.toFixed(2));
  check('ueberhitzt gibt keinen Schuss mehr', weapon.tryFire(overheatedAt + 60, context) === false);

  // 2 s spaeter ist die Sperre noch aktiv
  for (let now = overheatedAt; now <= overheatedAt + 2000; now += 16) weapon.update(now);
  check('Sperre haelt 2,5 s', weapon.isOverheated === true);

  // nach 2,6 s wieder frei und abgekuehlt
  for (let now = overheatedAt + 2000; now <= overheatedAt + 2700; now += 16) weapon.update(now);
  check('nach der Sperre wieder einsatzbereit', weapon.isOverheated === false);
  check('Hitze ist nach der Sperre weg', weapon.heat === 0, weapon.heat.toFixed(2));
}

// --- Minigun: Vorwaermen per Rechtsklick --------------------------------
{
  const weapon = new MinigunWeapon();
  const shots: number[] = [];

  const context: FireContext = {
    origin: { x: 0, y: 1, z: 0 },
    direction: { x: 0, y: 0, z: -1 },
    ownerId: 'tester',
    color: 0xffffff,
    weaponId: 'minigun',
    spawn: () => shots.push(1),
  };

  weapon.setSpinHeld(true, 0);
  check('Vorwaermen startet den Anlauf', weapon.spinRatio(200) > 0.4,
    weapon.spinRatio(200).toFixed(2));
  check('Vorwaermen schiesst nicht', shots.length === 0, String(shots.length));
  check('Vorwaermen kostet keine Munition', weapon.ammo === WEAPONS.minigun.magazineSize,
    String(weapon.ammo));

  weapon.update(300);
  check('Anlauf bleibt ohne Abzug bestehen', weapon.spinRatio(300) > 0.6,
    weapon.spinRatio(300).toFixed(2));

  check('nach 450 ms faellt der erste Schuss', weapon.tryFire(460, context) === true);
  check('genau ein Schuss aus dem Vorwaermen', shots.length === 1, String(shots.length));

  weapon.setSpinHeld(false, 500);
  weapon.update(900);
  check('nach dem Loslassen faellt der Anlauf zurueck', weapon.spinRatio(900) === 0,
    weapon.spinRatio(900).toFixed(2));
}

// --- Waffen mit Sonderrolle ---------------------------------------------
{
  const sniper: WeaponStats = WEAPONS.sniper;
  check('Sniper hat Zielfernrohr', sniper.zoomFov > 0 && sniper.zoomFov < 45, String(sniper.zoomFov));
  check('Sniper hat Geschossabfall', sniper.gravityScale > 0 && sniper.maxSpeed > 0);
  check('Sniper bremst beim Laufen', sniper.moveSpeedMultiplier < 0.9,
    String(sniper.moveSpeedMultiplier));
  check('Sniper hat starken Rueckstoss', sniper.recoilKick >= 5, String(sniper.recoilKick));

  const rocket: WeaponStats = WEAPONS.rocket;
  check('Rakete startet langsam', rocket.projectileSpeed < rocket.maxSpeed,
    `${rocket.projectileSpeed} -> ${rocket.maxSpeed}`);
  check('Rakete zuendet mit acceleration', rocket.acceleration > 0, String(rocket.acceleration));
  check('Rakete explodiert grossflaechig', rocket.explosionRadius >= 5,
    String(rocket.explosionRadius));
  check('Rakete toetet mit einem Treffer', rocket.damage >= 100, String(rocket.damage));

  const shotgun: WeaponStats = WEAPONS.shotgun;
  check('Schrot feuert zwoelf Projektile', shotgun.projectilesPerShot === 12,
    String(shotgun.projectilesPerShot));
  check('Schrot hat eine breite Garbe', shotgun.spread >= 0.08, String(shotgun.spread));
  check('Schrot schiesst langsam (900 ms)', shotgun.fireRateMs === 900,
    String(shotgun.fireRateMs));
  check('Schrot macht den Traeger schneller', shotgun.moveSpeedMultiplier > 1,
    String(shotgun.moveSpeedMultiplier));
  check('Schrot-Garbe wiegt 144 Schaden', shotgun.damage * shotgun.projectilesPerShot === 144,
    String(shotgun.damage * shotgun.projectilesPerShot));
  check('Schrot durchschlaegt keine Wand', shotgun.pierce === 0, String(shotgun.pierce));
  check('nur die Minigun durchschlaegt Waende',
    WEAPONS.minigun.pierce === 1 &&
      WEAPON_ORDER.filter((id) => id !== 'minigun').every((id) => WEAPONS[id].pierce === 0),
    String(WEAPONS.minigun.pierce));
  check('Schrot verliert massiv auf Distanz', shotgun.damageFalloffMin <= 0.15,
    String(shotgun.damageFalloffMin));

  check('Minigun hat 450 ms Anlauf', WEAPONS.minigun.spinUpMs === 450,
    String(WEAPONS.minigun.spinUpMs));
  check('Blaster und Minigun sind Dauerfeuer',
    WEAPONS.blaster.automatic === true && WEAPONS.minigun.automatic === true);
  check('Sniper und Rakete sind Einzelfeuer',
    WEAPONS.sniper.automatic === false && WEAPONS.rocket.automatic === false);
  check('Schadenswerte sind plausibel',
    stat(WEAPONS.sniper.damage) > stat(WEAPONS.pistol.damage) &&
      stat(WEAPONS.pistol.damage) > stat(WEAPONS.minigun.damage));
}

// --- Rollenverteilung / DPS ---------------------------------------------
{
  const dps = (weapon: WeaponStats): number =>
    (weapon.damage * weapon.projectilesPerShot) / (weapon.fireRateMs / 1000);

  check('Pistole liegt bei etwa 54 DPS', Math.abs(dps(WEAPONS.pistol) - 54.2) < 1,
    dps(WEAPONS.pistol).toFixed(1));
  check('Pistole braucht acht Treffer fuer einen Abschuss',
    Math.ceil(100 / WEAPONS.pistol.damage) === 8, String(WEAPONS.pistol.damage));
  check('Blaster liegt bei 120 DPS', Math.abs(dps(WEAPONS.blaster) - 120) < 1,
    dps(WEAPONS.blaster).toFixed(1));
  check('Minigun liegt bei etwa 164 DPS', Math.abs(dps(WEAPONS.minigun) - 163.6) < 2,
    dps(WEAPONS.minigun).toFixed(1));
  check('Schrot bringt 160 DPS im Nahkampf', Math.abs(dps(WEAPONS.shotgun) - 160) < 1,
    dps(WEAPONS.shotgun).toFixed(1));
  check('Sniper toetet mit einem Schuss', WEAPONS.sniper.damage >= 100,
    String(WEAPONS.sniper.damage));
  check('Sniper-Hüftschuss streut deutlich', WEAPONS.sniper.hipfireSpread >= 0.04,
    String(WEAPONS.sniper.hipfireSpread));
  check('Sniper im Scope fast gerade', WEAPONS.sniper.spread <= 0.002,
    String(WEAPONS.sniper.spread));
}

// --- Sniper: Hüftschuss gegen Scope --------------------------------------
{
  const maxAngle = (zoom: boolean, mounted = false): number => {
    let worst = 0;

    for (let index = 0; index < 60; index += 1) {
      const weapon = new SniperWeapon();
      let direction = { x: 0, y: 0, z: -1 };

      weapon.tryFire(0, {
        origin: { x: 0, y: 1, z: 0 },
        direction: { x: 0, y: 0, z: -1 },
        ownerId: 'tester',
        color: 0xffffff,
        weaponId: 'sniper',
        zoom,
        mounted,
        spawn: (shot) => {
          direction = shot.direction;
        },
      });

      const angle = Math.acos(Math.min(1, Math.max(-1, -direction.z)));
      if (angle > worst) worst = angle;
    }

    return worst;
  };

  const hipfire = maxAngle(false);
  const scopedFree = maxAngle(true, false);
  const scopedMounted = maxAngle(true, true);

  check('Hüftschuss streut messbar', hipfire > 0.02, hipfire.toFixed(3));
  check('Scope freihaendig streut mehr', scopedFree > 0.008, scopedFree.toFixed(3));
  check('Scope aufgelegt bleibt eng', scopedMounted < 0.004, scopedMounted.toFixed(3));
  check('aufgelegt ist deutlich praeziser als freihaendig',
    scopedMounted * 3 < scopedFree,
    `${scopedMounted.toFixed(4)} < ${scopedFree.toFixed(4)}`);
}

console.log('');
if (failures.length > 0) {
  console.log(`FEHLGESCHLAGEN (${failures.length}):`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
} else {
  console.log('Alle Ballistik-Pruefungen bestanden.');
}
