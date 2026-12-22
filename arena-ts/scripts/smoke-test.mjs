#!/usr/bin/env node
/**
 * Rauchtest fuer den Colyseus-Server.
 *
 * Verbindet zwei echte Clients, spielt einen Treffer durch, prueft Schaden,
 * Eliminierung, Respawn und die Serverautoritaet.
 *
 * Aufruf bei laufendem Server:  pnpm test
 */

import { Client } from 'colyseus.js';

const PORT = Number(process.env.PORT ?? 2567);
const ENDPOINT = `ws://127.0.0.1:${PORT}`;
const ROOM = 'arena';
/**
 * Fester Karten-Seed: der Server wuerfelt sonst pro Raum eine neue 120-m-Karte,
 * und die Schusslinien unten haengen von der Deckung ab.
 */
const SMOKE_SEED = 20261220;

const failures = [];

/**
 * Schusslinie fuer die Treffer-Pruefungen.
 *
 * Frueher standen beide Spieler im Arenazentrum. Dort steht jetzt der
 * Wachturm: der Tunnel im Erdgeschoss hat niedrige Waende, die eine Kugel auf
 * Augenhoehe abfangen. Die Schusslinie liegt deshalb im freien Nordfeld -
 * getestet wird unveraendert dasselbe (13 Schaden, acht Treffer, Respawn).
 */
// Beide stehen auf dem eingeebneten Laufweg z = 24 (sandiger Pfad, kein Huegel
// und keine Baeume) und schiessen entlang des Weges aufeinander.
/**
 * Ort fuer die Treffer-Tests.
 *
 * Die offene Welt hat Berge bis 62 m - ein Schuss auf Augenhoehe am Boden
 * wuerde sofort im Gelaende stecken. Die Duellanten stehen deshalb im freien
 * Himmel (ueber allem Gelaende) und schiessen auf derselben Hoehe: die
 * Trefferlogik ist davon unabhaengig, der Test bleibt stabil.
 */
const SKY_Y = 80;
const SHOT_A = { x: 8, z: 0 };
const SHOT_B = { x: 8, z: -6 };
const SHOT_DIRECTION = { dx: 0, dy: 0, dz: -1 };

/**
 * Magazingroessen fuer die Waffenpruefungen.
 *
 * Jeder Spieler startet mit dem Munitions-Rucksack (`ammo_pack`, siehe
 * shared/customization/BackpackConfig.ts), und der vergroessert jedes Magazin
 * auf 175 %. Basiswerte stehen in shared/weapons/WeaponTypes.ts:
 * Pistole 12, Schrotflinte 6, Blaster 24.
 */
const AMMO_MULTIPLIER = 1.75;
const magazine = (base) => Math.round(base * AMMO_MULTIPLIER);
const MAG = { pistol: magazine(12), shotgun: magazine(6), blaster: magazine(24) };

/**
 * Bau-Takt des Servers: 180 ms ohne Baupaket-Buff (GameRoom-Handler).
 * Zwei Auftraege im selben Takt werden als 'cooldown' abgelehnt, deshalb
 * brauchen die Baupruefungen unten etwas Abstand.
 */
const BUILD_GAP_MS = 220;

// Notbremse: offene Socket-Verbindungen halten Node sonst am Leben,
// wenn ein Fehler mitten im Test auftritt.
const watchdog = setTimeout(() => {
  console.error('Abbruch: Gesamtlaufzeit ueberschritten (100 s)');
  process.exit(1);
}, 100000);

function check(label, condition, extra) {
  const mark = condition ? 'OK  ' : 'FAIL';
  console.log(`[${mark}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`);
  if (!condition) failures.push(label);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(description, predicate, timeoutMs = 4000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const value = await predicate();
    if (value) return value;
    await sleep(40);
  }
  throw new Error(`Timeout: ${description}`);
}

/** MapSchema (Colyseus) in ein normales Array umwandeln. */
function collectProjectiles(state) {
  const list = [];
  state.projectiles.forEach((projectile) => list.push(projectile));
  return list;
}

function collectBuildings(state) {
  const list = [];
  state.buildings.forEach((piece) => list.push(piece));
  return list;
}

function findWall(state) {
  return collectBuildings(state).find((piece) => piece.type === 'wall');
}

function once(room, type, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout auf "${type}"`)), timeoutMs);
    room.onMessage(type, (message) => {
      clearTimeout(timer);
      resolve(message);
    });
  });
}

async function main() {
  console.log(`Rauchtest gegen ${ENDPOINT}`);
  console.log('');

  const clientA = new Client(ENDPOINT);
  const clientB = new Client(ENDPOINT);

  // Eigener Raum ohne Bots: die uebrigen Pruefungen sollen deterministisch bleiben
  const roomA = await clientA.create(ROOM, { name: 'Pruefer A', bots: 0, unlockAll: true, seed: SMOKE_SEED });
  const roomB = await clientB.joinById(roomA.roomId, { name: 'Pruefer B' });

  check('beide Clients sind verbunden', roomA.roomId === roomB.roomId, roomA.roomId);

  await waitFor('zwei Spieler im Zustand', () => roomA.state.players.size === 2 && roomB.state.players.size === 2);

  check('Spielerzahl im Zustand', roomA.state.players.size === 2, String(roomA.state.players.size));

  const playerA = roomA.state.players.get(roomA.sessionId);
  const playerB = roomB.state.players.get(roomB.sessionId);

  check('eigener Spieler im Zustand', Boolean(playerA), playerA?.name);
  check('Name aus den Join-Optionen uebernommen', playerA?.name === 'Pruefer A', playerA?.name);
  check('Start mit 100 HP', playerA?.hp === 100 && playerB?.hp === 100, `${playerA?.hp} / ${playerB?.hp}`);
  check('Spieler ist lebendig', playerA?.alive === true);
  check('Farbe vergeben', typeof playerA?.color === 'number' && playerA.color > 0);

  // --- Positionsabgleich ---
  console.log('');
  console.log('-- Positionsabgleich --');

  roomA.send('state', { x: 0, y: 0, z: 0, ry: 0 });
  roomB.send('state', { x: 0, y: 0, z: -6, ry: 0 });

  await waitFor('Positionen angekommen', () => {
    const b = roomA.state.players.get(roomB.sessionId);
    const a = roomA.state.players.get(roomA.sessionId);
    return Math.abs(a.x) < 0.01 && Math.abs(b.z + 6) < 0.01;
  });

  check('Position von B bei allen angekommen', Math.abs(roomA.state.players.get(roomB.sessionId).z + 6) < 0.01);

  // --- Waffen-System ---
  console.log('');
  console.log('-- Waffen-System --');

  // B aus der Schusslinie, sonst fangen die Schrotkugeln ihn ab
  roomB.send('state', { x: 24, y: 0, z: 24, ry: 0 });
  await sleep(250);

  check('Startwaffe ist die Pistole', playerA.currentWeaponId === 'pistol', playerA.currentWeaponId);
  check(`Pistole startet mit ${MAG.pistol} Schuss`, playerA.ammo === MAG.pistol, String(playerA.ammo));

  // Aus dem freien Nordfeld schiessen: im Kern steht der Tunnel, dessen
  // niedrige Waende eine Kugel auf Augenhoehe sofort abfangen wuerden.
  // Projektile entstehen an der Spielerposition (Schema), nicht am Schuss-
  // Ursprung der Nachricht. Deshalb steht der Schuetze fuer die Waffenpruefung
  // im freien Himmel ueber dem Gelaende.
  roomA.send('state', { x: 0, y: SKY_Y, z: 24, ry: 0 });
  roomA.send('shoot', { x: SHOT_A.x, y: SKY_Y + 1.15, z: 24, dx: 0, dy: 0, dz: -1 });

  await waitFor(`Munition sinkt auf ${MAG.pistol - 1}`, () => roomA.state.players.get(roomA.sessionId).ammo === MAG.pistol - 1, 2000);

  const pistolShots = collectProjectiles(roomA.state);
  check('Pistole erzeugt ein Projektil', pistolShots.length === 1, String(pistolShots.length));
  check('Pistole macht 13 Schaden', pistolShots[0]?.damage === 13, String(pistolShots[0]?.damage));
  check('Projektil kennt seine Waffe', pistolShots[0]?.weaponId === 'pistol', pistolShots[0]?.weaponId);
  const pistolSpeed = pistolShots[0]
    ? Math.hypot(pistolShots[0].vx, pistolShots[0].vy, pistolShots[0].vz)
    : 0;
  check('Projektil traegt eigene Geschwindigkeit', pistolSpeed > 45 && pistolSpeed < 60,
    pistolSpeed.toFixed(1));
  // Schema-Zahlen sind float32 - deshalb mit Toleranz pruefen
  check('Pistolenkugel hat leichten Fall', Math.abs((pistolShots[0]?.gravityScale ?? 0) - 0.45) < 1e-3,
    String(pistolShots[0]?.gravityScale));
  check('Pistolenkugel ist ein Bullet', pistolShots[0]?.kind === 'bullet', String(pistolShots[0]?.kind));

  // Waffenwechsel: Schrotflinte
  roomA.send('switch-weapon', { weaponId: 'shotgun' });
  await waitFor('Schrotflinte aktiv', () => roomA.state.players.get(roomA.sessionId).currentWeaponId === 'shotgun', 2000);
  check(`Schrotflinte hat ${MAG.shotgun} Schuss Magazin`, roomA.state.players.get(roomA.sessionId).ammo === MAG.shotgun,
    String(roomA.state.players.get(roomA.sessionId).ammo));

  await sleep(300);
  roomA.send('shoot', { x: SHOT_A.x, y: SKY_Y + 1.15, z: 0, dx: 0, dy: 0, dz: -1 });
  await waitFor(
    'Schrotflinte verschiest alle Kugeln',
    () => collectProjectiles(roomA.state).filter((shot) => shot.weaponId === 'shotgun').length >= 12,
    2000
  );

  // Nur die Schrotkugeln zaehlen - die alte Pistolenkugel kann noch fliegen
  const shotgunShots = collectProjectiles(roomA.state).filter((shot) => shot.weaponId === 'shotgun');
  check('Schrotflinte erzeugt 12 Projektile', shotgunShots.length === 12, String(shotgunShots.length));
  check('jedes Schrotprojektil macht 12 Schaden', shotgunShots.every((shot) => shot.damage === 12),
    shotgunShots.map((shot) => shot.damage).join(','));
  check('Streuung verteilt die Kugeln', new Set(shotgunShots.map((shot) => shot.vx.toFixed(3))).size > 1,
    shotgunShots.map((shot) => shot.vx.toFixed(2)).join(' / '));
  check('Schrot fliegt als Pellet mit Fall', shotgunShots.every((shot) => shot.kind === 'pellet' && shot.gravityScale > 0),
    `${shotgunShots[0]?.kind} / ${shotgunShots[0]?.gravityScale}`);
  check('Schrot kommt nicht durch Waende', shotgunShots.every((shot) => shot.pierce === 0),
    String(shotgunShots[0]?.pierce));
  check(`Munition nach Schrotschuss ist ${MAG.shotgun - 1}`, roomA.state.players.get(roomA.sessionId).ammo === MAG.shotgun - 1,
    String(roomA.state.players.get(roomA.sessionId).ammo));

  // Nachladen
  roomA.send('reload', {});
  await waitFor('Nachladen gestartet', () => roomA.state.players.get(roomA.sessionId).isReloading === true, 2000);
  const reloadEndsAt = roomA.state.players.get(roomA.sessionId).reloadEndsAt;
  check('Nachladeende liegt in der Zukunft', reloadEndsAt > Date.now(), new Date(reloadEndsAt).toISOString());

  await waitFor('Nachladen beendet', () => {
    const me = roomA.state.players.get(roomA.sessionId);
    return me.isReloading === false && me.ammo === MAG.shotgun;
  }, 4000);
  check(`nach dem Nachladen wieder ${MAG.shotgun} Schuss`, roomA.state.players.get(roomA.sessionId).ammo === MAG.shotgun);

  // Blaster: schnelle Feuerrate
  roomA.send('switch-weapon', { weaponId: 'blaster' });
  await waitFor('Blaster aktiv', () => roomA.state.players.get(roomA.sessionId).currentWeaponId === 'blaster', 2000);
  check(`Blaster hat ${MAG.blaster} Schuss`, roomA.state.players.get(roomA.sessionId).ammo === MAG.blaster,
    String(roomA.state.players.get(roomA.sessionId).ammo));

  roomA.send('shoot', { x: SHOT_A.x, y: SKY_Y + 1.15, z: 0, dx: 0, dy: 0, dz: -1 });
  roomA.send('shoot', { x: SHOT_A.x, y: SKY_Y + 1.15, z: 0, dx: 0, dy: 0, dz: -1 });
  roomA.send('shoot', { x: SHOT_A.x, y: SKY_Y + 1.15, z: 0, dx: 0, dy: 0, dz: -1 });
  await sleep(150);
  check('Blaster bremst drei Klicks auf einen Schuss',
    roomA.state.players.get(roomA.sessionId).ammo === MAG.blaster - 1,
    String(roomA.state.players.get(roomA.sessionId).ammo));

  // Zurueck auf Pistole mit voller Munition fuer die folgenden Tests
  roomA.send('switch-weapon', { weaponId: 'pistol' });
  roomA.send('reload', {});
  await waitFor('Pistole wieder voll', () => {
    const me = roomA.state.players.get(roomA.sessionId);
    return me.currentWeaponId === 'pistol' && me.ammo === MAG.pistol && me.isReloading === false;
  }, 4000);
  check(`zurueck auf Pistole mit ${MAG.pistol} Schuss`, roomA.state.players.get(roomA.sessionId).ammo === MAG.pistol);

  // --- Bau-System ---
  console.log('');
  console.log('-- Bau-System --');

  roomB.send('state', { x: 24, y: 0, z: 24, ry: 0 });
  roomA.send('state', { x: 0, y: 0, z: 0, ry: 0 });
  await sleep(250);

  // Abseits des Obelisken im Startplatz: Feld 2/0/-1 liegt 8 m vor dem
  // Schuetzen, das Feld 3/0/-1 daneben - beide auf flachem Grund.
  roomA.send('build', { type: 'wall', gridX: 2, gridY: 0, gridZ: -1, rotationY: 0 });
  await waitFor('Wand erscheint', () => roomA.state.buildings.size === 1, 2500);

  const wallPiece = findWall(roomA.state);
  check('Wand hat 300 HP', wallPiece?.hp === 300 && wallPiece?.maxHp === 300,
    wallPiece ? `${wallPiece.hp}/${wallPiece.maxHp}` : 'fehlt');
  check('Bauteil kennt seinen Besitzer', wallPiece?.ownerId === roomA.sessionId, wallPiece?.ownerId);
  check('Bauteil sitzt im richtigen Raster', wallPiece?.gridZ === -1 && wallPiece?.gridX === 2,
    wallPiece ? `${wallPiece.gridX}/${wallPiece.gridY}/${wallPiece.gridZ}` : 'fehlt');

  // belegtes Feld
  await sleep(BUILD_GAP_MS);
  const occupiedPromise = once(roomA, 'build-rejected', 2500).catch((error) => ({ error: error.message }));
  roomA.send('build', { type: 'floor', gridX: 2, gridY: 0, gridZ: -1, rotationY: 0 });
  const occupied = await occupiedPromise;
  check('belegtes Feld wird abgelehnt', occupied.reason === 'belegt', JSON.stringify(occupied));

  // ausserhalb der Arena
  await sleep(BUILD_GAP_MS);
  const outsidePromise = once(roomA, 'build-rejected', 2500).catch((error) => ({ error: error.message }));
  roomA.send('build', { type: 'wall', gridX: 999, gridY: 0, gridZ: 0, rotationY: 0 });
  const outside = await outsidePromise;
  check('Feld ausserhalb der Arena wird abgelehnt', outside.reason === 'ausserhalb', JSON.stringify(outside));

  // Boden daneben
  await sleep(BUILD_GAP_MS);
  roomA.send('build', { type: 'floor', gridX: 3, gridY: 0, gridZ: -1, rotationY: 0 });
  await waitFor('Boden erscheint', () => collectBuildings(roomA.state).some((p) => p.type === 'floor'), 2500);
  const floorPiece = collectBuildings(roomA.state).find((p) => p.type === 'floor');
  check('Boden hat 240 HP', floorPiece?.hp === 240 && floorPiece?.maxHp === 240,
    floorPiece ? `${floorPiece.hp}/${floorPiece.maxHp}` : 'fehlt');

  // Nahkampf gegen die Wand: 60 Schaden je Treffer, 300 HP -> 5 Schlaege
  console.log('');
  console.log('-- Spitzhacke beschaedigt Bauteile --');

  // Nur die Spitzhacke macht Strukturschaden (60 pro Treffer, siehe
  // shared/weapons/WeaponTypes.ts) - Schusswaffen haben structureDamage 0.
  // Die Wand hat 300 HP, also 5 Treffer im Nahkampf (Strahl 2,6 m).
  roomA.send('switch-weapon', { weaponId: 'pickaxe' });
  await waitFor('Spitzhacke ist in der Hand',
    () => roomA.state.players.get(roomA.sessionId).currentWeaponId === 'pickaxe', 2000);

  const wallDeadline = Date.now() + 14000;
  while (findWall(roomA.state) && Date.now() < wallDeadline) {
    // Die Wand steht auf dem Gelaende (baseY); geschlagen wird auf ihrer
    // Hoehe, sonst geht der Strahl ueber sie hinweg oder in den Hang.
    const wall = findWall(roomA.state);
    const aimY = (wall?.baseY ?? 0) + 1.2;

    // Nur waagerecht versetzen: die Hoehe des Spielers bleibt, wie sie ist.
    // Ein Sprung auf die Gelaendehoehe wuerde als Sturz zaehlen und den
    // Schuetzen umbringen (Fallschaden), dann faellt der Schlag aus.
    const me = roomA.state.players.get(roomA.sessionId);

    // Zwei Meter vor der Wand stehen: Feld 2/0/-1 liegt rund 4 m vor dem Start
    roomA.send('state', { x: 8, y: me.y, z: -2, ry: 0 });
    roomA.send('shoot', { x: 8, y: aimY, z: -2, dx: 0, dy: 0, dz: -1 });
    await sleep(480);
  }

  await waitFor('Wand verschwindet nach genug Treffern', () => !findWall(roomA.state), 6000);
  check('Wand ist nach genug Spitzhacken-Treffern zerstoert', !findWall(roomA.state));
  check('Boden bleibt stehen', collectBuildings(roomA.state).some((p) => p.type === 'floor'));

  // Zurueck auf die Pistole: die naechsten Pruefungen schiessen auf Spieler
  roomA.send('switch-weapon', { weaponId: 'pistol' });
  await waitFor('Pistole wieder in der Hand',
    () => roomA.state.players.get(roomA.sessionId).currentWeaponId === 'pistol', 2000);

  // Bauen weit draussen: die Karte ist 120 m breit, das Raster reicht bis zum Rand.
  // Erst nach dem Beschuss, damit die zusaetzliche Wand die Suche oben nicht stoert.
  const farBuildPromise = once(roomA, 'build-placed', 2500).catch((error) => ({ error: error.message }));
  await sleep(BUILD_GAP_MS);
  roomA.send('build', { type: 'wall', gridX: 10, gridY: 0, gridZ: 10, rotationY: 0 });
  const farBuild = await farBuildPromise;
  check(
    'Bauen bei 40 m Entfernung wird angenommen',
    !farBuild.error && farBuild.gridX === 10 && farBuild.gridZ === 10,
    JSON.stringify(farBuild).slice(0, 90)
  );

  // --- Treffer mit 13 Schaden ---
  console.log('');
  console.log('-- Schuss zieht 13 Lebenspunkte --');

  // Der Wandbeschuss kann das Magazin leergeschossen haben - erst nachladen,
  // sonst faellt der naechste Schuss in die Nachladezeit und trifft nie.
  await waitFor(
    'Pistole ist geladen',
    () => {
      const me = roomA.state.players.get(roomA.sessionId);
      if (!me.isReloading && me.ammo < 4) roomA.send('reload', {});
      return me.ammo >= 4;
    },
    8000
  ).catch(() => null);

  const hitPromise = once(roomA, 'player-hit');

  // A steht im Nordfeld, B sechs Einheiten davor - freie Sicht
  roomA.send('state', { x: SHOT_A.x, y: SKY_Y, z: SHOT_A.z, ry: 0 });
  roomB.send('state', { x: SHOT_B.x, y: SKY_Y, z: SHOT_B.z, ry: 0 });
  await sleep(250);

  roomA.send('shoot', { x: SHOT_A.x, y: SKY_Y + 1.15, z: SHOT_A.z, ...SHOT_DIRECTION });

  const hit = await hitPromise.catch((error) => ({ error: error.message }));
  check('Treffer wird gemeldet', !hit.error && hit.id === roomB.sessionId, JSON.stringify(hit));
  check('Schaden betraegt 13', !hit.error && hit.hp === 87, String(hit.hp));

  await waitFor('HP 87 im Zustand', () => roomA.state.players.get(roomB.sessionId).hp === 87);

  // --- Eliminierung ---
  console.log('');
  console.log('-- Acht Treffer eliminieren --');

  const eliminatedPromise = once(roomA, 'player-eliminated');

  // B wechselt vorher die Waffe, damit der Respawn-Reset pruefbar ist
  roomB.send('switch-weapon', { weaponId: 'shotgun' });
  await waitFor('B hat die Schrotflinte', () => roomB.state.players.get(roomB.sessionId).currentWeaponId === 'shotgun', 2000);

  for (let shot = 0; shot < 7; shot += 1) {
    await sleep(260);
    if (shot < 2) roomB.send('state', { x: SHOT_B.x, y: SKY_Y, z: SHOT_B.z, ry: 0 });
    roomA.send('shoot', { x: SHOT_A.x, y: SKY_Y + 1.15, z: SHOT_A.z, ...SHOT_DIRECTION });
  }

  const eliminated = await eliminatedPromise.catch((error) => ({ error: error.message }));
  check('Eliminierung wird gemeldet', !eliminated.error && eliminated.id === roomB.sessionId, JSON.stringify(eliminated));
  check('Respawn-Zeit betraegt 3 Sekunden', !eliminated.error && eliminated.respawnIn === 3, String(eliminated.respawnIn));

  await waitFor('B ist tot im Zustand', () => roomA.state.players.get(roomB.sessionId).alive === false);
  const deadPlayer = roomA.state.players.get(roomB.sessionId);
  check('0 HP nach acht Treffern', deadPlayer.hp === 0, String(deadPlayer.hp));
  check('respawnAt ist gesetzt', deadPlayer.respawnAt > Date.now() - 1000, new Date(deadPlayer.respawnAt).toISOString());

  // --- Toter Spieler ist eingefroren ---
  console.log('');
  console.log('-- Eliminierte sind eingefroren --');

  roomB.send('state', { x: 20, y: 0, z: -20, ry: 1 });
  roomB.send('shoot', { x: 0, y: 1.15, z: -6, dx: 0, dy: 0, dz: -1 });
  await sleep(350);

  const stillDead = roomA.state.players.get(roomB.sessionId);
  check(
    'toter Spieler bewegt sich nicht',
    Math.abs(stillDead.x - SHOT_B.x) < 0.01 && Math.abs(stillDead.z - SHOT_B.z) < 0.01,
    `${stillDead.x} / ${stillDead.z}`
  );
  check('toter Spieler schiesst nicht', roomA.state.projectiles.size === 0, String(roomA.state.projectiles.size));

  // --- Respawn ---
  console.log('');
  console.log('-- Respawn nach drei Sekunden --');

  const respawned = await once(roomB, 'player-respawned', 7000).catch((error) => ({ error: error.message }));
  check('Respawn wird gemeldet', !respawned.error && respawned.id === roomB.sessionId, JSON.stringify(respawned));
  check('volle 100 HP nach Respawn', !respawned.error && respawned.hp === 100, String(respawned.hp));

  await waitFor('B ist wieder lebendig', () => roomA.state.players.get(roomB.sessionId).alive === true);
  const alivePlayer = roomA.state.players.get(roomB.sessionId);
  check('Zustand markiert B als lebendig', alivePlayer.alive === true && alivePlayer.hp === 100, alivePlayer.hp);
  check('an einen Startpunkt teleportiert', alivePlayer.x === respawned.x && alivePlayer.z === respawned.z,
    `${alivePlayer.x} / ${alivePlayer.z}`);
  check('Respawn setzt die Waffe zurueck auf Pistole', alivePlayer.currentWeaponId === 'pistol', alivePlayer.currentWeaponId);
  check('Respawn fuellt die Munition wieder auf', alivePlayer.ammo === MAG.pistol, String(alivePlayer.ammo));

  // --- Kisten und Arena-Grenze ---
  console.log('');
  console.log('-- Kisten und Grenzen --');

  // Die Welt selbst schluckt Schuesse: aus dem Himmel senkrecht nach unten
  // trifft die Kugel das Gelaende (frueher war das die statische Kiste).
  roomA.send('state', { x: 8, y: SKY_Y, z: 0, ry: 0 });
  await sleep(120);
  roomA.send('shoot', { x: 8, y: SKY_Y + 1.15, z: 0, dx: 0, dy: -1, dz: 0 });
  // Aus 80 m Hoehe braucht die Kugel gut eine Sekunde bis zum Gelaende
  await sleep(1800);

  const crateBlocked = roomA.state.projectiles.size === 0;
  check('Gelaende schluckt das Projektil', crateBlocked, String(roomA.state.projectiles.size));

  // --- Verlassen ---
  console.log('');
  console.log('-- Verlassen --');

  roomB.leave(true);
  await waitFor('B verschwindet aus dem Zustand', () => roomA.state.players.size === 1, 4000);
  check('nur noch ein Spieler nach Verlassen', roomA.state.players.size === 1, String(roomA.state.players.size));

  roomA.leave(true);

  // --- KI-Bots ---
  console.log('');
  console.log('-- KI-Bots --');

  const botRoom = await clientA.create(ROOM, { name: 'BotPruefer', unlockAll: true, seed: SMOKE_SEED });
  await sleep(600);

  const allBots = [];
  botRoom.state.players.forEach((player) => {
    if (player.isBot) allBots.push(player);
  });

  check('drei Bots spawnen', allBots.length === 3, String(allBots.length));
  check('Bots sind rot', allBots.every((bot) => bot.color === 0xef4444),
    allBots.map((bot) => bot.color.toString(16)).join(','));
  check('Bots tragen das [BOT]-Praefix', allBots.every((bot) => bot.name.startsWith('[BOT] ')),
    allBots.map((bot) => bot.name).join(', '));
  check('Bots haben eigene Namen', allBots.every((bot) => bot.name.length > 6),
    allBots.map((bot) => bot.name).join(', '));
  check('Bots starten mit 100 HP', allBots.every((bot) => bot.hp === 100 && bot.alive),
    allBots.map((bot) => bot.hp).join(','));
  check('Bots tragen Waffen', allBots.every((bot) => typeof bot.currentWeaponId === 'string' && bot.ammo > 0),
    allBots.map((bot) => `${bot.currentWeaponId}:${bot.ammo}`).join(', '));
  check('Schwierigkeit steht im Zustand', botRoom.state.difficulty === 'normal', botRoom.state.difficulty);

  // Schwierigkeit umschalten
  const difficultyChange = once(botRoom, 'difficulty-changed', 2500).catch((error) => ({ error: error.message }));
  botRoom.send('set-difficulty', { difficulty: 'hard' });
  const changed = await difficultyChange;
  check('Schwierigkeit laesst sich umschalten', changed.id === 'hard' && changed.name === 'Schwer', JSON.stringify(changed));

  // der Zustand kommt als Patch etwas spaeter als die Nachricht
  await waitFor('Schwierigkeit im Zustand', () => botRoom.state.difficulty === 'hard', 2500).catch(() => null);
  check('neue Schwierigkeit im Zustand', botRoom.state.difficulty === 'hard', botRoom.state.difficulty);

  // ungueltiger Wert wird ignoriert
  botRoom.send('set-difficulty', { difficulty: 'unmoeglich' });
  await sleep(400);
  check('ungueltige Schwierigkeit wird abgelehnt', botRoom.state.difficulty === 'hard', botRoom.state.difficulty);

  botRoom.send('set-difficulty', { difficulty: 'easy' });
  await waitFor('leicht im Zustand', () => botRoom.state.difficulty === 'easy', 2500).catch(() => null);
  check('auch leicht ist waehlbar', botRoom.state.difficulty === 'easy', botRoom.state.difficulty);

  // Interessen-Zone: Bots rechnen nur in der Naehe eines Menschen. Der Client
  // stellt sich neben den ersten Bot und misst dann, wer sich bewegt.
  const anchor = allBots[0];
  const farBots = allBots.filter(
    (bot) => Math.hypot(bot.x - anchor.x, bot.z - anchor.z) > 150
  );

  botRoom.send('state', { x: anchor.x + 12, y: anchor.y, z: anchor.z + 12, ry: 0 });
  await sleep(600);

  // Ueber 6 s gemessen - ein Bot, der gerade schiesst oder sich einbaut
  // (TURTLE), steht auch mal zwei Sekunden still.
  const startPositions = new Map();
  allBots.forEach((bot) => startPositions.set(bot.id, { x: bot.x, z: bot.z }));
  await sleep(6000);

  let moved = 0;
  let farMoved = 0;
  botRoom.state.players.forEach((player) => {
    if (!player.isBot) return;
    const start = startPositions.get(player.id);
    if (!start) return;
    const travelled = Math.hypot(player.x - start.x, player.z - start.z);
    if (travelled > 1) moved += 1;
    if (farBots.some((bot) => bot.id === player.id) && travelled > 1) farMoved += 1;
  });
  check('Bots bewegen sich in Spielernaehe', moved >= 1, `${moved} von ${allBots.length}`);
  check('weit entfernte Bots schlafen', farMoved === 0, `${farMoved} von ${farBots.length} bewegt`);

  // Einen Bot erlegen: Sniper-Schuss aus 18 m. Auf "leicht" schiessen Bots nur
  // bis 14 m weit - der Testclient steht ausserhalb ihrer Reichweite, der
  // Sniper trifft mit Scope trotzdem. Ist der Client gerade tot, wird der
  // Versuch uebersprungen: tote Spieler duerfen nicht schiessen.
  const scoresBefore = new Map(
    [...botRoom.state.players.values()].map((player) => [player.id, player.score])
  );
  const myScoreBefore = scoresBefore.get(botRoom.sessionId) ?? 0;
  const eliminations = [];
  botRoom.onMessage('player-eliminated', (message) => eliminations.push(message));

  botRoom.send('switch-weapon', { weaponId: 'sniper' });
  await sleep(300);

  const myKill = () => eliminations.some((message) => message.byId === botRoom.sessionId);

  for (let attempt = 0; attempt < 12 && !myKill(); attempt += 1) {
    const me = botRoom.state.players.get(botRoom.sessionId);
    if (!me || !me.alive) {
      await sleep(700);
      continue;
    }

    const bots = [...botRoom.state.players.values()].filter((player) => player.isBot && player.alive);
    const target = bots[attempt % Math.max(1, bots.length)];
    if (!target) {
      await sleep(300);
      continue;
    }

    // Nah vor dem Bot aufstellen und mit Scope auf die Brust schiessen.
    // Aus der Naehe kann kein Huegel und kein Baum dazwischen liegen - die
    // Landschaft ist seit dem Terrain-Umbau nicht mehr ueberall flach.
    // Die Welt ist nicht mehr flach: auf Augenhoehe des Ziels anvisieren,
    // sonst fliegt der Schuss unter dem Bot in den Hang.
    const aimY = target.y + 1.15;
    botRoom.send('state', { x: target.x, y: target.y, z: target.z + 4.5, ry: 0 });
    await sleep(90);
    botRoom.send('shoot', {
      x: target.x,
      y: aimY,
      z: target.z + 4.5,
      dx: 0,
      dy: 0,
      dz: -1,
      zoom: true,
    });
    await sleep(650);
  }

  const meAfter = botRoom.state.players.get(botRoom.sessionId);
  const kill = eliminations.find((message) => message.byId === botRoom.sessionId);
  const victim = kill ? botRoom.state.players.get(kill.id) : null;

  check('eigener Abschuss wird gemeldet', Boolean(kill), kill ? `${kill.name}` : 'keine Meldung');
  check('Abschuss gibt genau einen Punkt',
    meAfter.score === myScoreBefore + 1,
    `${myScoreBefore} -> ${meAfter.score}`);
  check('Eliminierter Bot liegt bei 0 HP',
    Boolean(victim) && victim.alive === false && victim.hp === 0,
    victim ? `${victim.hp} HP / alive=${victim.alive}` : 'kein Opfer');

  await waitFor('Bot wird wiederbelebt', () => Boolean(victim) && victim.alive === true, 6000).catch(
    () => null
  );
  check('Bot lebt nach drei Sekunden wieder',
    Boolean(victim) && victim.alive === true && victim.hp === 100,
    victim ? `${victim.hp} HP / alive=${victim.alive}` : 'kein Opfer');
  botRoom.leave(true);

  console.log('');
  if (failures.length > 0) {
    console.log(`FEHLGESCHLAGEN (${failures.length}):`);
    for (const failure of failures) console.log(`  - ${failure}`);
    process.exit(1);
  } else {
    console.log('Alle Pruefungen bestanden. Server, Schema und Waffen arbeiten korrekt.');
    process.exit(0);
  }
}

main().catch((error) => {
  console.error('Testabbruch:', error?.message ?? error);
  clearTimeout(watchdog);
  process.exit(1);
});


