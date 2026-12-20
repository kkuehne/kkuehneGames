#!/usr/bin/env node
/**
 * Prueft den Teammodus: Zuweisung, Freundschutz, Punkte und die KI-Regeln.
 * Reine Datenpruefung - kein Server, kein Browser.
 *
 * Aufruf: pnpm test:team
 */

import {
  GAME_MODES,
  TEAMS,
  TEAM_KILLS_TO_WIN,
  awardTeamKill,
  canDamage,
  isFriendly,
  isGameModeId,
  isTeamId,
  normalizeGameMode,
  normalizeTeamChoice,
  normalizeTeamId,
  pickBalancedTeam,
  planBotTeams,
  teamColor,
  teamCss,
  teamName,
  winningTeam,
} from '../shared/teams/TeamConfig.ts';
import { GameState, Player } from '../shared/schema/GameState.ts';
import { BotManager } from '../server/src/ai/BotManager.ts';
import { BotBrain } from '../server/src/ai/BotBrain.ts';
import { isHostileTarget } from '../server/src/ai/BotPerception.ts';
import type { BotPerception, SightReport } from '../server/src/ai/BotPerception.ts';
import { PLAYER } from '../shared/config/GameConfig.ts';

const failures: string[] = [];

function check(label: string, condition: boolean, extra?: unknown): void {
  console.log(
    `[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`
  );
  if (!condition) failures.push(label);
}

function makePlayer(id: string, team: 'blue' | 'red' | 'none' = 'none', bot = false): Player {
  const player = new Player();
  player.id = id;
  player.name = id;
  player.team = team;
  player.isBot = bot;
  player.hp = PLAYER.maxHp;
  return player;
}

console.log('Teammodus');
console.log('');

// --- Modus und Teams -----------------------------------------------------
check('zwei Spielmodi', Object.keys(GAME_MODES).length === 2, Object.keys(GAME_MODES).join(', '));
check('Team Blau ist blau', TEAMS.blue.hex === 0x3b82f6 && TEAMS.blue.css === '#3b82f6');
check('Team Rot ist rot', TEAMS.red.hex === 0xef4444 && TEAMS.red.css === '#ef4444');
check('Sieg bei 25 Team-Kills', TEAM_KILLS_TO_WIN === 25, String(TEAM_KILLS_TO_WIN));

check('isGameModeId nimmt team', isGameModeId('team') && isGameModeId('ffa'));
check('isGameModeId lehnt Unsinn ab', !isGameModeId('duell') && !isGameModeId(3) && !isGameModeId(null));
check('isTeamId nimmt none', isTeamId('none') && isTeamId('blue') && isTeamId('red'));
check('isTeamId lehnt Unsinn ab', !isTeamId('gruen') && !isTeamId(undefined));

check('Modus "team" bleibt team', normalizeGameMode('team') === 'team');
check('Grossschreibung wird erkannt', normalizeGameMode(' TEAM ') === 'team');
check('unbekannter Modus faellt auf ffa', normalizeGameMode('battle-royale') === 'ffa');
check('fehlender Modus ist ffa', normalizeGameMode(undefined) === 'ffa');

check('Teamwahl blue', normalizeTeamChoice('blue') === 'blue');
check('Teamwahl "Rot" wird erkannt', normalizeTeamChoice('Rot') === 'red');
check('unbekannte Teamwahl ist automatisch', normalizeTeamChoice('lila') === 'auto');
check('fehlende Teamwahl ist automatisch', normalizeTeamChoice(null) === 'auto');
check('kaputtes Schema-Team wird none', normalizeTeamId('gelb') === 'none');

check('Teamfarbe Blau', teamColor('blue') === TEAMS.blue.hex);
check('ohne Team bleibt die Farbe neutral', teamColor('none') === 0xffffff);
check('CSS-Farbe je Team', teamCss('red') === TEAMS.red.css && teamCss('none') !== TEAMS.red.css);
check('Teamname', teamName('blue') === 'Team Blau' && teamName('none') === 'Kein Team');

// --- Freundschutz --------------------------------------------------------
check('Blau vs Blau ist Freundschaden', isFriendly('blue', 'blue'));
check('Rot vs Rot ist Freundschaden', isFriendly('red', 'red'));
check('Blau vs Rot ist kein Freundschaden', !isFriendly('blue', 'red'));
check('Rot vs Blau ist kein Freundschaden', !isFriendly('red', 'blue'));
check('ohne Team gilt kein Freundschutz', !isFriendly('none', 'none') && !isFriendly('none', 'blue'));

check('Teamkamerad nimmt keinen Schaden', !canDamage('blue', 'blue') && !canDamage('red', 'red'));
check('Gegner nimmt Schaden', canDamage('blue', 'red') && canDamage('red', 'blue'));
check('FFA: jeder nimmt Schaden', canDamage('none', 'none') && canDamage('none', 'blue'));

// --- Faire Verteilung ----------------------------------------------------
check('Gleichstand beginnt bei Blau', pickBalancedTeam(0, 0) === 'blue');
check('das kleinere Team bekommt den naechsten', pickBalancedTeam(2, 1) === 'red');
check('auch andersherum', pickBalancedTeam(1, 3) === 'blue');

const three = planBotTeams(3, 0, 0);
check('drei Bots: Blau, Rot, Blau', three.join(',') === 'blue,red,blue', three.join(','));
const four = planBotTeams(4, 0, 0);
check(
  'vier Bots sind 2:2 verteilt',
  four.filter((team) => team === 'blue').length === 2 &&
    four.filter((team) => team === 'red').length === 2,
  four.join(',')
);

const withHumans = planBotTeams(4, 2, 0);
check(
  'Menschen zaehlen vor: vier Bots gleichen 2:0 zu 3:3 aus',
  withHumans.filter((team) => team === 'blue').length === 1 &&
    withHumans.filter((team) => team === 'red').length === 3,
  withHumans.join(',')
);
check('null Bots bleiben leer', planBotTeams(0, 1, 1).length === 0);
check('negative Zahl ergibt nichts', planBotTeams(-3, 0, 0).length === 0);

// --- Punkte --------------------------------------------------------------
let score = { blue: 0, red: 0 };
score = awardTeamKill(score, 'blue');
score = awardTeamKill(score, 'blue');
score = awardTeamKill(score, 'red');
check('Kills landen im richtigen Team', score.blue === 2 && score.red === 1, JSON.stringify(score));
check(
  'ohne Team aendert sich nichts',
  awardTeamKill(score, 'none').blue === 2 && awardTeamKill(score, 'none').red === 1
);

check('unter 25 gibt es keinen Sieger', winningTeam(24, 20) === null);
check('25 Blau gewinnt', winningTeam(25, 20) === 'blue');
check('25 Rot gewinnt', winningTeam(19, 25) === 'red');
check('Gleichstand bei 25 ist kein Sieg', winningTeam(25, 25) === null);
check('knapp unter dem Ziel reicht nicht', winningTeam(24, 24) === null);

// --- Schema --------------------------------------------------------------
const freshPlayer = new Player();
check('Schema-Vorgabe: kein Team', freshPlayer.team === 'none', freshPlayer.team);

const state = new GameState();
check('Schema-Vorgabe: FFA', state.gameMode === 'ffa', state.gameMode);
check(
  'Schema-Vorgabe: 0:0',
  state.blueScore === 0 && state.redScore === 0,
  `${state.blueScore}:${state.redScore}`
);

// --- Bots: automatische Verteilung im Raum ------------------------------
{
  const bots = new BotManager();
  bots.spawnAll(state, 4, []);

  bots.applyTeams(state, 'ffa');
  const ffaTeams = [...state.players.values()].map((player) => player.team);
  check('FFA: kein Bot traegt ein Team', ffaTeams.every((team) => team === 'none'), ffaTeams.join(','));

  // zwei Menschen, je einer pro Team
  state.players.set('human-blue', makePlayer('human-blue', 'blue'));
  state.players.set('human-red', makePlayer('human-red', 'red'));

  bots.applyTeams(state, 'team');
  const teamTotals = () => {
    let blue = 0;
    let red = 0;
    for (const player of state.players.values()) {
      if (player.team === 'blue') blue += 1;
      else if (player.team === 'red') red += 1;
    }
    return { blue, red };
  };

  const botTeams = [...state.players.values()]
    .filter((player) => player.isBot)
    .map((player) => player.team);

  check('Teammodus: alle Bots haben ein Team', botTeams.every((team) => team === 'blue' || team === 'red'),
    botTeams.join(','));
  const even = teamTotals();
  check(
    'Teammodus: 2 Menschen + 4 Bots ergeben 3:3',
    even.blue === 3 && even.red === 3,
    `${even.blue}:${even.red}`
  );

  // Menschen zaehlen mit: ein dritter Mensch auf Blau verschiebt die Bots
  state.players.set('human-blue2', makePlayer('human-blue2', 'blue'));
  bots.applyTeams(state, 'team');
  const shifted = teamTotals();
  check(
    'neuer Mensch auf Blau: Rot holt auf (4:3 bei 7 Spielern)',
    shifted.blue === 4 && shifted.red === 3,
    `${shifted.blue}:${shifted.red}`
  );

  bots.removeAll(state);
}

// --- KI: Ziele und Deckung ----------------------------------------------
{
  const bot = makePlayer('bot-1', 'blue', true);
  check('Teamkamerad ist kein Ziel', !isHostileTarget(bot, makePlayer('m8', 'blue')));
  check('Gegner ist ein Ziel', isHostileTarget(bot, makePlayer('m9', 'red')));
  check('im FFA ist jeder ein Ziel', isHostileTarget(makePlayer('f1', 'none', true), makePlayer('f2', 'none')));
  check('tote Gegner sind keine Ziele', !isHostileTarget(bot, Object.assign(makePlayer('m10', 'red'), { alive: false })));
  check('der Bot selbst ist kein Ziel', !isHostileTarget(bot, bot));

  // Deckung: einmal freundlich, einmal feindlich
  const coverReport = (pieceId: string): SightReport => ({
    visible: false,
    block: 'build',
    pieceId,
    hitPoint: { x: 0, y: 1.2, z: -3 },
    distance: 6,
    targetId: 'human-red',
  });

  const perceptionStub = (report: SightReport) =>
    ({
      scan: () => report,
      hasClearLine: () => true,
    }) as unknown as BotPerception;

  const context = (pieceId: string, ownerTeam: 'blue' | 'red') => ({
    now: 1000,
    deltaSeconds: 1 / 60,
    bot,
    target: makePlayer('human-red', 'red'),
    perception: perceptionStub(coverReport(pieceId)),
    eye: { x: bot.x, y: bot.y + PLAYER.eyeHeight, z: bot.z },
    nav: null,
    ownedPieces: 0,
    teamOf: () => ownerTeam,
    requestBuild: () => true,
  });

  const brain = new BotBrain();
  const friendly = brain.think(context('piece-blue', 'blue'));
  check('Deckung eines Teamkameraden wird umlaufen', brain.state === 'FLANK', brain.state);
  check('und nicht beschossen', friendly.aimAt !== null && friendly.shoot === false);

  const brain2 = new BotBrain();
  const enemy = brain2.think(context('piece-red', 'red'));
  check('feindliche Deckung wird durchschossen', brain2.state === 'BREACH', brain2.state);
  check('BREACH schiesst auf das Bauteil', enemy.shoot === true);
}

console.log('');
if (failures.length > 0) {
  console.error(`${failures.length} Pruefung(en) fehlgeschlagen:`);
  for (const failure of failures) console.error(` - ${failure}`);
  process.exit(1);
}
console.log('Alle Pruefungen bestanden.');
