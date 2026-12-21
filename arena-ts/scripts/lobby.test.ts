/**
 * Prueft die Lobby-Regeln ohne Server und ohne Browser.
 *
 * Aufruf: pnpm test:lobby
 *
 * Der Lobby-Browser zeigt die Raeume aus Colyseus, das Passwort prueft
 * `GameRoom.onAuth`. Beide Seiten benutzen dieselben Funktionen aus
 * `shared/lobby/RoomLobby.ts` - hier wird geprueft, dass Raumnamen sauber
 * werden, das Passwort nie in den Metadaten landet und die Raumliste
 * (RoomData -> RoomListing) die richtigen Zahlen zeigt.
 */

import {
  DEFAULT_ROOM_NAME,
  ROOM_NAME_MAX_LENGTH,
  hasRoomPassword,
  normalizeRoomPassword,
  passwordMatches,
  readRoomMetadata,
  roomModeLabel,
  sanitizeRoomName,
  toRoomListing,
} from '../shared/lobby/RoomLobby.ts';

const failures: string[] = [];

function check(name: string, condition: boolean, detail = ''): void {
  if (condition) {
    console.log(`[OK  ] ${name}${detail ? ` -> ${detail}` : ''}`);
  } else {
    failures.push(name);
    console.log(`[FAIL] ${name}${detail ? ` -> ${detail}` : ''}`);
  }
}

// --- Raumname -------------------------------------------------------------

check('normaler Name bleibt', sanitizeRoomName('Kuehnes Arena') === 'Kuehnes Arena');
check(
  'Leerraum wird zusammengefasst',
  sanitizeRoomName('  Kuehne    Arena  ') === 'Kuehne Arena',
  sanitizeRoomName('  Kuehne    Arena  ')
);
check(
  'Steuerzeichen fliegen raus',
  sanitizeRoomName('Arena\u0000\u0007\nB') === 'Arena B',
  sanitizeRoomName('Arena\u0000\u0007\nB')
);
check(
  'Laenge ist begrenzt',
  sanitizeRoomName('x'.repeat(80)).length === ROOM_NAME_MAX_LENGTH
);
check(
  'leerer Name faellt auf den Standard zurueck',
  sanitizeRoomName('') === DEFAULT_ROOM_NAME && sanitizeRoomName(undefined) === DEFAULT_ROOM_NAME
);
check(
  'Fallback des Servers wird benutzt',
  sanitizeRoomName('   ', 'Arena 3f9c') === 'Arena 3f9c',
  sanitizeRoomName('   ', 'Arena 3f9c')
);
check('kein String heisst Standardname', sanitizeRoomName(42) === DEFAULT_ROOM_NAME);

// --- Passwort -------------------------------------------------------------

check('offener Raum: kein Passwort', !hasRoomPassword(''));
check('Passwort nur aus Leerzeichen gilt als offen', !hasRoomPassword('   '));
check('gesetztes Passwort erkannt', hasRoomPassword('geheim'));
check('Passwort wird getrimmt', normalizeRoomPassword('  geheim  ') === 'geheim');
check(
  'Passwort-Laenge ist begrenzt',
  normalizeRoomPassword('y'.repeat(80)).length === 32
);

check('ohne Passwort kommt jeder rein', passwordMatches('', 'irgendwas'));
check('richtiges Passwort passt', passwordMatches('geheim', 'geheim'));
check('Leerraum um das Passwort stoert nicht', passwordMatches('geheim', '  geheim '));
check('falsches Passwort passt nicht', !passwordMatches('geheim', 'geheim2'));
check('leeres Passwort passt nicht', !passwordMatches('geheim', ''));
check('Zahl statt Passwort passt nicht', !passwordMatches('geheim', 123));
check(
  'gleiche Laenge, anderes Zeichen passt nicht',
  !passwordMatches('geheim', 'gehein')
);

// --- Metadaten ------------------------------------------------------------

const metadata = readRoomMetadata(
  {
    roomName: 'Teamrunde',
    gameMode: 'team',
    endless: true,
    friendlyFire: true,
    hasPassword: true,
    playerCount: 3,
    maxClients: 12,
  },
  { maxClients: 12 }
);

check('Metadaten: Name', metadata.roomName === 'Teamrunde', metadata.roomName);
check('Metadaten: Modus', metadata.gameMode === 'team', metadata.gameMode);
check('Metadaten: Endlos', metadata.endless === true);
check('Metadaten: Friendly Fire', metadata.friendlyFire === true);
check('Metadaten: hasPassword statt Passwort', metadata.hasPassword === true);
check('Metadaten: Spielerzahl', metadata.playerCount === 3, String(metadata.playerCount));
check('Metadaten: Kapazitaet', metadata.maxClients === 12, String(metadata.maxClients));

const bare = readRoomMetadata(undefined, { maxClients: 12, playerCount: 7 });
check('fehlende Metadaten: Modus FFA', bare.gameMode === 'ffa');
check('fehlende Metadaten: kein Passwort', bare.hasPassword === false);
check('fehlende Metadaten: Name Standard', bare.roomName === DEFAULT_ROOM_NAME);
check('fehlende Metadaten: Spielerzahl aus dem Fallback', bare.playerCount === 7);

const hostile = readRoomMetadata(
  { roomName: 9, gameMode: 'blau', hasPassword: 'ja', playerCount: -4, maxClients: 0 },
  { maxClients: 12 }
);
check('kaputte Metadaten: Name Standard', hostile.roomName === DEFAULT_ROOM_NAME);
check('kaputte Metadaten: Modus FFA', hostile.gameMode === 'ffa');
check('kaputte Metadaten: hasPassword nur bei true', hostile.hasPassword === false);
check('kaputte Metadaten: negative Zahl wird 0', hostile.playerCount === 0);
check('kaputte Metadaten: maxClients faellt auf Fallback', hostile.maxClients === 12);

// --- Raumliste (matchMaker.query -> RoomListing) ---------------------------

const listing = toRoomListing(
  {
    roomId: 'abc123',
    clients: 4,
    maxClients: 12,
    metadata: {
      roomName: 'Abendrunde',
      gameMode: 'ffa',
      endless: false,
      friendlyFire: false,
      hasPassword: true,
      playerCount: 2,
      maxClients: 12,
    },
  },
  12
);

check('Liste: Raum-ID', listing.roomId === 'abc123', listing.roomId);
check('Liste: Name aus den Metadaten', listing.roomName === 'Abendrunde', listing.roomName);
check(
  'Liste: Spielerzahl kommt aus clients',
  listing.playerCount === 4,
  String(listing.playerCount)
);
check('Liste: Raum ist offen', listing.open === true);
check('Liste: Schloss erkannt', listing.hasPassword === true);
check('Liste: Modus-Badge', roomModeLabel(listing) === 'FFA', roomModeLabel(listing));

const full = toRoomListing({ roomId: 'voll', clients: 12, maxClients: 12, metadata: {} }, 12);
check('Liste: voller Raum ist nicht offen', full.open === false);

const endlessTeam = toRoomListing(
  {
    roomId: 'team1',
    clients: 1,
    maxClients: 12,
    metadata: { roomName: 'Teams', gameMode: 'team', endless: true },
  },
  12
);
check(
  'Liste: Badge zeigt Team und Endlos',
  roomModeLabel(endlessTeam) === 'Team · Endlos',
  roomModeLabel(endlessTeam)
);

const noId = toRoomListing({ clients: 0, maxClients: 12, metadata: {} }, 12);
check('Liste: Raum ohne ID wird erkannt (Filter im Server)', noId.roomId === '');

if (failures.length > 0) {
  console.error(`\n${failures.length} Lobby-Pruefung(en) fehlgeschlagen: ${failures.join(', ')}`);
  process.exit(1);
}

console.log('\nLobby-Regeln (Name, Passwort, Metadaten, Raumliste) sind sauber.');
