#!/usr/bin/env node
/**
 * Prueft Sensorik und Zustandsautomat der Bot-KI deterministisch:
 * freie Sicht -> ENGAGE, Bauteil im Weg -> BREACH, Kiste im Weg -> FLANK,
 * unter 45 HP -> TURTLE (geschlossene Box), Architekt in ruhiger Phase ->
 * FORTIFY (Festung mit Hochlaufen), Waffenwahl nach Distanz und die
 * Feststeck-Erkennung des Wegpunkt-Followers.
 *
 * Aufruf: pnpm test:brain
 */

import { GRID_SIZE } from '../shared/building/BuildingConfig.ts';
import { PLAYER } from '../shared/config/GameConfig.ts';
import { BOT_DIFFICULTIES } from '../shared/ai/BotDifficulty.ts';
import { PhysicsWorld } from '../shared/physics/PhysicsWorld.ts';
import { Player } from '../server/src/schema/GameState.ts';
import { BotPerception } from '../server/src/ai/BotPerception.ts';
import { BotBrain } from '../server/src/ai/BotBrain.ts';
import { NavGrid } from '../server/src/ai/NavGrid.ts';
import { BotController } from '../server/src/ai/BotController.ts';

const failures = [];

function check(label, condition, extra) {
  console.log(`[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`);
  if (!condition) failures.push(label);
}

function makePlayer(id, x, z, isBot = false) {
  const player = new Player();
  player.id = id;
  player.name = id;
  player.x = x;
  player.y = 0;
  player.z = z;
  player.hp = PLAYER.maxHp;
  player.alive = true;
  player.isBot = isBot;
  return player;
}

function insideNav(nav, point) {
  return !nav.isBlockedAt(
    nav.worldToCell(point.x),
    nav.worldToCell(point.z),
    nav.layerForY(point.y)
  );
}

await PhysicsWorld.initialize();

const physics = new PhysicsWorld();
physics.addArenaFloor();

const bot = makePlayer('bot-1', 0, 0, true);
const human = makePlayer('human-1', 0, -10);
const perception = new BotPerception(physics);
const brain = new BotBrain();

let buildRequests = 0;
let buildSucceeds = true;

const context = (now) => ({
  now,
  deltaSeconds: 1 / 60,
  bot,
  target: human,
  perception,
  eye: { x: bot.x, y: bot.y + PLAYER.eyeHeight, z: bot.z },
  requestBuild: () => {
    buildRequests += 1;
    return buildSucceeds;
  },
});

// --- Freie Sicht -> ENGAGE ---------------------------------------------
{
  const report = perception.scan(context(0).eye, human, bot.id);
  check('freie Sicht wird erkannt', report.visible === true && report.block === 'none', JSON.stringify(report.block));

  const intent = brain.think(context(100));
  check('Zustand ENGAGE bei freier Sicht', brain.state === 'ENGAGE', brain.state);
  check('ENGAGE zielt auf den Spieler', intent.aimAt !== null && intent.shoot === true);
}

// --- Bauteil im Weg -> BREACH ------------------------------------------
{
  // Wand in der Zelle voraus, auf der zugewandten Kante (z = -2,00 m).
  physics.addBuildingPiece('wall-1', { type: 'wall', gridX: 0, gridY: 0, gridZ: -1, rotationY: 180 });

  const report = perception.scan(context(200).eye, human, bot.id);
  check('Bauteil blockiert die Sicht', report.visible === false && report.block === 'build', JSON.stringify(report.block));
  check('blockierendes Bauteil wird benannt', report.pieceId === 'wall-1', String(report.pieceId));
  check('Trefferpunkt liegt am Bauteil', report.hitPoint !== null && Math.abs(report.hitPoint.z + 2) < 1.2,
    JSON.stringify(report.hitPoint));

  const intent = brain.think(context(300));
  check('Zustand BREACH bei Bauteil im Weg', brain.state === 'BREACH', brain.state);
  check('BREACH schiesst auf das Bauteil',
    intent.shoot === true && intent.aimAt !== null && Math.abs(intent.aimAt.z + 2) < 1.2,
    JSON.stringify(intent.aimAt));
}

// --- Kiste im Weg -> FLANK ---------------------------------------------
{
  const physics2 = new PhysicsWorld();
  physics2.addArenaFloor();
  physics2.addCrate({ x: 0, y: 1, z: -5, w: 4, h: 2, d: 2, color: 0xffffff });

  const perception2 = new BotPerception(physics2);
  const brain2 = new BotBrain();
  const ctx2 = {
    now: 400,
    deltaSeconds: 1 / 60,
    bot,
    target: human,
    perception: perception2,
    eye: { x: bot.x, y: bot.y + PLAYER.eyeHeight, z: bot.z },
    requestBuild: () => true,
  };

  const report = perception2.scan(ctx2.eye, human, bot.id);
  check('statische Box blockiert die Sicht', report.visible === false && report.block === 'static',
    JSON.stringify(report.block));

  brain2.think(ctx2);
  check('Zustand FLANK bei Kiste im Weg', brain2.state === 'FLANK', brain2.state);

  physics2.dispose();
}

// --- Unter 45 HP -> TURTLE (geschlossene Box) --------------------------
{
  const physics3 = new PhysicsWorld();
  physics3.addArenaFloor();
  const perception3 = new BotPerception(physics3);
  const brain3 = new BotBrain();

  const damagedBot = makePlayer('bot-2', 0, 0, true);
  damagedBot.hp = 40;

  buildRequests = 0;
  const times = [];
  const ctx3 = (now) => ({
    now,
    deltaSeconds: 1 / 60,
    bot: damagedBot,
    target: human,
    perception: perception3,
    eye: { x: damagedBot.x, y: damagedBot.y + PLAYER.eyeHeight, z: damagedBot.z },
    requestBuild: () => {
      buildRequests += 1;
      times.push(now);
      return true;
    },
  });

  const first = brain3.think(ctx3(1000));
  check('unter 45 HP wird die Schutzbox gebaut (TURTLE)', brain3.state === 'TURTLE', brain3.state);
  check('erste Bauanfrage wurde gestellt', buildRequests === 1, String(buildRequests));
  check('TURTLE steht still und schiesst nicht',
    first.moveX === 0 && first.moveZ === 0 && first.shoot === false);

  for (let t = 1220; t <= 1880; t += 220) brain3.think(ctx3(t));
  check('Box ist nach fuenf Teilen fertig', buildRequests === 5, String(buildRequests));
  check('Teile kommen im 220-ms-Takt',
    times.slice(1).every((time, index) => time - times[index] >= 220), times.join(','));

  // Nach dem Dach bleibt der Bot kurz stehen, dann kaempft er wieder
  brain3.think(ctx3(2000));
  check('nach dem Dach kein sechstes Teil', buildRequests === 5, String(buildRequests));
  brain3.think(ctx3(3600));
  check('nach der Box uebernimmt wieder der Kampf', brain3.state !== 'TURTLE', brain3.state);

  physics3.dispose();
}

// --- Schwelle: 45 HP ist noch kein TURTLE ------------------------------
{
  const physicsT = new PhysicsWorld();
  physicsT.addArenaFloor();
  const perceptionT = new BotPerception(physicsT);

  const borderline = makePlayer('bot-45', 0, 0, true);
  borderline.hp = 45;
  const brainT = new BotBrain();

  brainT.think({
    now: 0,
    deltaSeconds: 1 / 60,
    bot: borderline,
    target: human,
    perception: perceptionT,
    eye: { x: 0, y: PLAYER.eyeHeight, z: 0 },
    requestBuild: () => true,
  });
  check('genau 45 HP baut noch keine Box', brainT.state !== 'TURTLE', brainT.state);

  borderline.hp = 44;
  const brainT2 = new BotBrain();
  brainT2.think({
    now: 0,
    deltaSeconds: 1 / 60,
    bot: borderline,
    target: human,
    perception: perceptionT,
    eye: { x: 0, y: PLAYER.eyeHeight, z: 0 },
    requestBuild: () => true,
  });
  check('44 HP baut die Box', brainT2.state === 'TURTLE', brainT2.state);

  physicsT.dispose();
}

// --- Bau-Budget: mehrere Bauwerke pro Runde, aber gedeckelt -------------
{
  const physics7 = new PhysicsWorld();
  physics7.addArenaFloor();
  const perception7 = new BotPerception(physics7);
  const brain7 = new BotBrain();

  const hurtBot = makePlayer('bot-budget', 0, 0, true);
  hurtBot.hp = 40;
  const farHuman = makePlayer('human-far-budget', 0, 12);

  let requests = 0;
  let owned = 0;
  const ctx = (now) => ({
    now,
    deltaSeconds: 1 / 60,
    bot: hurtBot,
    target: farHuman,
    perception: perception7,
    eye: { x: hurtBot.x, y: hurtBot.y + PLAYER.eyeHeight, z: hurtBot.z },
    ownedPieces: owned,
    requestBuild: () => {
      requests += 1;
      return true;
    },
  });

  brain7.think(ctx(0));
  check('erste Schutzbox beginnt', requests === 1, String(requests));
  for (let t = 220; t <= 880; t += 220) brain7.think(ctx(t));
  check('erste Box ist nach fuenf Schritten fertig', requests === 5, String(requests));

  // Box steht: fuenf eigene Bauteile in der Welt, der Cooldown laeuft noch
  owned = 5;
  brain7.think(ctx(3000));
  check('waehrend des Cooldowns kein zweites Bauwerk', requests === 5, String(requests));

  // Cooldown (6 s ab dem Dach) ist um - der Bot darf wieder bauen, obwohl
  // seine erste Box noch steht
  brain7.think(ctx(8000));
  check('nach dem Cooldown beginnt das naechste Bauwerk', requests === 6, String(requests));

  // Budget aufgebraucht (40 Teile): kein neues Bauwerk mehr
  let fullRequests = 0;
  const brainFull = new BotBrain();
  const fullBot = makePlayer('bot-full', 0, 0, true);
  fullBot.hp = 40;
  brainFull.think({
    now: 0,
    deltaSeconds: 1 / 60,
    bot: fullBot,
    target: farHuman,
    perception: perception7,
    eye: { x: fullBot.x, y: fullBot.y + PLAYER.eyeHeight, z: fullBot.z },
    ownedPieces: 40,
    requestBuild: () => {
      fullRequests += 1;
      return true;
    },
  });
  check('aufgebrauchtes Budget blockiert neues Bauen', fullRequests === 0, String(fullRequests));

  physics7.dispose();
}

// --- Architekt baut die Festung in ruhigen Phasen ----------------------
{
  const physicsF = new PhysicsWorld();
  physicsF.addArenaFloor();
  const perceptionF = new BotPerception(physicsF);
  const brainF = new BotBrain();

  const architect = makePlayer('bot-arch', 0, 0, true);
  architect.name = '[BOT] Architekt';
  const farTarget = makePlayer('human-far', 0, 20);

  let requests = 0;
  const ctx = (now) => ({
    now,
    deltaSeconds: 1 / 60,
    bot: architect,
    target: farTarget,
    perception: perceptionF,
    eye: { x: architect.x, y: architect.y + PLAYER.eyeHeight, z: architect.z },
    ownedPieces: 0,
    requestBuild: () => {
      requests += 1;
      return true;
    },
  });

  brainF.think(ctx(0));
  check('Architekt baut in ruhiger Phase (FORTIFY)', brainF.state === 'FORTIFY', brainF.state);
  check('erste Stuetzwand wird gesetzt', requests === 1, String(requests));

  for (let t = 220; t <= 660; t += 220) brainF.think(ctx(t));
  check('nach vier Schritten stehen Stuetzwande und Rampe', requests === 4, String(requests));

  const waiting = brainF.think(ctx(880));
  check('ohne Hoehe wartet der Architekt vor der oberen Etage', requests === 4, String(requests));
  check('er laeuft dabei zur Rampe', waiting.moveX !== 0 || waiting.moveZ !== 0);
  check('beim Hochlaufen schiesst er nicht', waiting.shoot === false);

  architect.y = 2.6;
  for (let t = 1100; t <= 1760; t += 220) brainF.think(ctx(t));
  check('ueber y = 2 werden Plattform und Bruestungen gebaut', requests === 8, String(requests));

  architect.y = 4.4;
  brainF.think(ctx(2000));
  check('Festung ist fertig, danach kein weiterer Bau', requests === 8, String(requests));

  physicsF.dispose();
}

// --- Getroffener Architekt bricht die Festung ab -----------------------
{
  const physicsA = new PhysicsWorld();
  physicsA.addArenaFloor();
  const perceptionA = new BotPerception(physicsA);
  const brainA = new BotBrain();

  const architect = makePlayer('bot-arch-hit', 0, 0, true);
  architect.name = '[BOT] Architekt';
  const farTarget = makePlayer('human-far-hit', 0, 20);

  let requests = 0;
  const ctx = (now) => ({
    now,
    deltaSeconds: 1 / 60,
    bot: architect,
    target: farTarget,
    perception: perceptionA,
    eye: { x: architect.x, y: architect.y + PLAYER.eyeHeight, z: architect.z },
    ownedPieces: 0,
    requestBuild: () => {
      requests += 1;
      return true;
    },
  });

  brainA.think(ctx(0));
  check('Festung startet', brainA.state === 'FORTIFY', brainA.state);

  brainA.notifyDamage(100);
  brainA.think(ctx(200));
  check('Treffer beendet die ruhige Phase', brainA.state !== 'FORTIFY', brainA.state);
  check('stattdessen baut er eine Schutzbox', brainA.state === 'TURTLE', brainA.state);

  physicsA.dispose();
}

// --- Schrotflinte: 350 ms nach dem Wechsel ------------------------------
{
  const physicsSg = new PhysicsWorld();
  physicsSg.addArenaFloor();

  const controller = new BotController({
    id: 'bot-sg',
    name: '[BOT] Rusher',
    spawnX: 0,
    spawnZ: 0,
    weaponId: 'pistol',
    difficulty: 'hard',
  });

  const target = makePlayer('human-sg', 0, -4);
  let shots = 0;

  const world = {
    players: () => [controller.player, target],
    physics: physicsSg,
    nav: null,
    spawnProjectile: () => {
      shots += 1;
    },
    requestBuild: () => true,
  };

  const dt = 1 / 60;
  const start = 1000;
  controller.update(start, dt, world);

  check('Bot wechselt nah auf die Schrotflinte', controller.inventory.currentId === 'shotgun',
    controller.inventory.currentId);
  check('Wechsel verzoegert den Schuss um 350 ms', controller.weaponReadyAt === start + 350,
    String(controller.weaponReadyAt - start));

  for (let t = start + 16; t < start + 340; t += 16) controller.update(t, dt, world);
  check('vor Ablauf der 350 ms faellt kein Schuss', shots === 0, String(shots));

  for (let t = start + 360; t < start + 900; t += 16) controller.update(t, dt, world);
  check('danach schiesst die Schrotflinte', shots > 0, String(shots));

  physicsSg.dispose();
}

// --- Waffenwahl nach Distanz -------------------------------------------
{
  const physics4 = new PhysicsWorld();
  physics4.addArenaFloor();
  const perception4 = new BotPerception(physics4);
  const brain4 = new BotBrain();

  const nearTarget = makePlayer('human-near', 0, -5);
  const farTarget = makePlayer('human-far', 0, -13);

  const nearIntent = brain4.think({
    now: 2000,
    deltaSeconds: 1 / 60,
    bot,
    target: nearTarget,
    perception: perception4,
    eye: { x: bot.x, y: bot.y + PLAYER.eyeHeight, z: bot.z },
    requestBuild: () => true,
  });
  check('kurze Distanz waehlt die Schrotflinte', nearIntent.weaponId === 'shotgun', nearIntent.weaponId);

  const brain5 = new BotBrain();
  const farIntent = brain5.think({
    now: 2000,
    deltaSeconds: 1 / 60,
    bot,
    target: farTarget,
    perception: perception4,
    eye: { x: bot.x, y: bot.y + PLAYER.eyeHeight, z: bot.z },
    requestBuild: () => true,
  });
  check('mittlere Distanz waehlt den Blaster', farIntent.weaponId === 'blaster', farIntent.weaponId);

  physics4.dispose();
}

// --- Ziel-Traegheit ----------------------------------------------------
{
  check('Traegheit ist in der Schwierigkeit hinterlegt',
    BOT_DIFFICULTIES.easy.turnRate < BOT_DIFFICULTIES.normal.turnRate &&
      BOT_DIFFICULTIES.normal.turnRate < BOT_DIFFICULTIES.hard.turnRate,
    `${BOT_DIFFICULTIES.easy.turnRate} < ${BOT_DIFFICULTIES.normal.turnRate} < ${BOT_DIFFICULTIES.hard.turnRate}`);

  check('Schwer dreht schneller als Leicht',
    BOT_DIFFICULTIES.hard.turnRate / BOT_DIFFICULTIES.easy.turnRate > 2,
    String((BOT_DIFFICULTIES.hard.turnRate / BOT_DIFFICULTIES.easy.turnRate).toFixed(1)));
}

// --- Engagier-Distanz --------------------------------------------------
{
  const physics6 = new PhysicsWorld();
  physics6.addArenaFloor();
  const brain6 = new BotBrain();
  const farTarget = makePlayer('human-mid', 0, -25);

  brain6.think({
    now: 3000,
    deltaSeconds: 1 / 60,
    bot,
    target: farTarget,
    perception: new BotPerception(physics6),
    eye: { x: bot.x, y: bot.y + PLAYER.eyeHeight, z: bot.z },
    requestBuild: () => true,
  });

  check('weit entfernt wird angenaehert (kein Rueckzug)',
    brain6.state === 'ENGAGE',
    brain6.state);

  physics6.dispose();
}

// --- Navigation: Pfade fuer PATROL und FLANK ---------------------------
{
  const nav = new NavGrid();
  nav.rebuild([{ x: 0, z: -5, w: 4, h: 2, d: 2, y: 1, color: 0 }]);

  const physicsNav = new PhysicsWorld();
  physicsNav.addArenaFloor();
  physicsNav.addCrate({ x: 0, y: 1, z: -5, w: 4, h: 2, d: 2, color: 0xffffff });

  const brainNav = new BotBrain();
  const perceptionNav = new BotPerception(physicsNav);

  const flankIntent = brainNav.think({
    now: 5000,
    deltaSeconds: 1 / 60,
    bot,
    target: human,
    perception: perceptionNav,
    eye: { x: bot.x, y: bot.y + PLAYER.eyeHeight, z: bot.z },
    nav,
    requestBuild: () => true,
  });

  check('FLANK liefert einen Pfad', brainNav.state === 'FLANK' && flankIntent.path !== null,
    String(flankIntent.path?.length));
  check('FLANK-Pfad meidet gesperrte Zellen',
    flankIntent.path !== null && flankIntent.path.every((point) => insideNav(nav, point)));

  const patrolIntent = brainNav.think({
    now: 5100,
    deltaSeconds: 1 / 60,
    bot,
    target: null,
    perception: perceptionNav,
    eye: { x: bot.x, y: bot.y + PLAYER.eyeHeight, z: bot.z },
    nav,
    requestBuild: () => true,
  });

  check('PATROL liefert einen Pfad', brainNav.state === 'PATROL' && patrolIntent.path !== null,
    String(patrolIntent.path?.length));
  check('PATROL-Pfad meidet gesperrte Zellen',
    patrolIntent.path !== null && patrolIntent.path.every((point) => insideNav(nav, point)));

  physicsNav.dispose();
}

// --- Feststecken: Pfad wird verworfen und der Bot springt -------------
{
  const nav = new NavGrid();
  const stuckBrain = new BotBrain();
  const stuckBot = makePlayer('bot-stuck', 0, 0, true);
  const stuckPerception = {
    scan: () => null,
    hasClearLine: () => true,
  };

  let recovered = null;
  for (let now = 0; now <= 700; now += 16) {
    const intent = stuckBrain.think({
      now,
      deltaSeconds: 1 / 60,
      bot: stuckBot,
      target: null,
      perception: stuckPerception,
      eye: { x: stuckBot.x, y: PLAYER.eyeHeight, z: stuckBot.z },
      nav,
      requestBuild: () => true,
    });

    if (intent.jump && intent.path === null) recovered = now;
  }

  check('steckengebliebener Bot springt einmal', recovered !== null, String(recovered));
  check('Brain zaehlt die Befreiung', stuckBrain.recoveries === 1, String(stuckBrain.recoveries));
}

physics.dispose();

console.log('');
if (failures.length > 0) {
  console.log(`FEHLGESCHLAGEN (${failures.length}):`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
} else {
  console.log(`Alle KI-Pruefungen bestanden (Grid ${GRID_SIZE}).`);
}
