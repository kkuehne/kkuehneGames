/**
 * RoomLobby - Raum-Metadaten, Raumname und Passwort-Regeln.
 *
 * Der Lobby-Browser zeigt die Raeume aus Colyseus `matchMaker.query()`. Damit
 * Server, Client und Tests dieselben Felder lesen (und niemand das Passwort
 * versehentlich mitveroeffentlicht), steht die Form der Metadaten hier - an
 * einer Stelle, ohne Colyseus- oder Three.js-Import.
 *
 * Veroeffentlicht wird nur `hasPassword`, niemals das Passwort selbst.
 */

import { normalizeGameMode, type GameModeId } from '../teams/TeamConfig';

/** So viele Zeichen darf ein Raumname haben. */
export const ROOM_NAME_MAX_LENGTH = 28;

/** So lang darf ein Raum-Passwort sein. */
export const ROOM_PASSWORD_MAX_LENGTH = 32;

/** Fallback, wenn niemand einen Namen eingibt. */
export const DEFAULT_ROOM_NAME = 'Arena';

/** Was ein Raum ueber sich veroeffentlicht (steht in `room.metadata`). */
export interface RoomMetadata {
  /** Anzeigename im Lobby-Browser */
  roomName: string;
  /** 'ffa' (jeder gegen jeden) oder 'team' (Blau gegen Rot) */
  gameMode: GameModeId;
  /** true = kein Kill-Limit, die Karte bleibt stehen */
  endless: boolean;
  /** true = Teamkameraden nehmen Schaden */
  friendlyFire: boolean;
  /** Nur die Existenz des Passworts wird veroeffentlicht */
  hasPassword: boolean;
  /** Menschen im Raum (Bots zaehlen nicht gegen `maxClients`) */
  playerCount: number;
  /** Wie viele Menschen der Raum aufnimmt */
  maxClients: number;
}

/** Ein Eintrag des Lobby-Browsers: Metadaten plus Raum-ID. */
export interface RoomListing extends RoomMetadata {
  roomId: string;
  /** Noch ein Platz frei? (Der Browser blendet volle Raeume aus.) */
  open: boolean;
}

/** Was der Client beim Erstellen eines Raums mitschickt. */
export interface CreateRoomRequest {
  roomName: string;
  gameMode: GameModeId;
  endless: boolean;
  friendlyFire: boolean;
  password?: string;
}

/** Rohform eines Raums aus `matchMaker.query()` (nur die Felder, die zaehlen). */
export interface RoomCacheLike {
  roomId?: unknown;
  clients?: unknown;
  maxClients?: unknown;
  metadata?: unknown;
}

/**
 * Raumname: Steuerzeichen raus, Leerraum zusammenfassen, Laenge begrenzen.
 *
 * Ein leerer Name faellt auf `fallback` zurueck - der Browser soll nie eine
 * Zeile ohne Beschriftung zeigen.
 */
export function sanitizeRoomName(raw: unknown, fallback: string = DEFAULT_ROOM_NAME): string {
  const source = typeof raw === 'string' ? raw : '';
  const cleaned = source
    // Steuerzeichen (auch Zeilenumbrueche) wuerden die Lobby-Zeile zerlegen
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, ROOM_NAME_MAX_LENGTH);

  if (cleaned.length > 0) return cleaned;

  const fallbackName = typeof fallback === 'string' ? fallback.replace(/\s+/g, ' ').trim() : '';
  return fallbackName.slice(0, ROOM_NAME_MAX_LENGTH) || DEFAULT_ROOM_NAME;
}

/** Passwort aufraeumen: nur Text, getrimmt, begrenzt. Leer = kein Passwort. */
export function normalizeRoomPassword(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().slice(0, ROOM_PASSWORD_MAX_LENGTH);
}

/** Hat dieser Raum ein Passwort? */
export function hasRoomPassword(password: string): boolean {
  return normalizeRoomPassword(password).length > 0;
}

/**
 * Passwort-Vergleich fuer `onAuth`.
 *
 * Ohne hinterlegtes Passwort kommt jeder rein. Sonst muss das mitgeschickte
 * Passwort exakt passen; verglichen wird zeichenweise ohne fruehen Abbruch,
 * damit die Pruefdauer nicht verraet, wie weit ein Rateversuch kam.
 */
export function passwordMatches(expected: string, given: unknown): boolean {
  const wanted = normalizeRoomPassword(expected);
  if (wanted.length === 0) return true;

  const attempt = normalizeRoomPassword(given);
  if (attempt.length !== wanted.length) return false;

  let diff = 0;
  for (let index = 0; index < wanted.length; index += 1) {
    diff |= wanted.charCodeAt(index) ^ attempt.charCodeAt(index);
  }
  return diff === 0;
}

/** Unbekannte Metadaten (alte Server, fremde Clients) robust einlesen. */
export function readRoomMetadata(
  metadata: unknown,
  fallback: { maxClients: number; playerCount?: number }
): RoomMetadata {
  const source = (metadata ?? {}) as Partial<Record<keyof RoomMetadata, unknown>>;
  const maxClients = toPositiveCount(source.maxClients, fallback.maxClients);

  return {
    roomName: sanitizeRoomName(source.roomName),
    gameMode: normalizeGameMode(source.gameMode),
    endless: source.endless === true,
    friendlyFire: source.friendlyFire === true,
    hasPassword: source.hasPassword === true,
    playerCount: Math.min(maxClients, toCount(source.playerCount, fallback.playerCount ?? 0)),
    maxClients,
  };
}

/** Einen Raum aus `matchMaker.query()` in einen Lobby-Eintrag uebersetzen. */
export function toRoomListing(room: RoomCacheLike, fallbackMaxClients: number): RoomListing {
  const maxClients = toPositiveCount(room.maxClients, fallbackMaxClients);
  const playerCount = toCount(room.clients, 0);
  const metadata = readRoomMetadata(room.metadata, { maxClients, playerCount });

  return {
    roomId: typeof room.roomId === 'string' ? room.roomId : '',
    ...metadata,
    // `clients` aus der Raumliste ist die Wahrheit - die Metadaten koennen
    // einen Tick hinterherhaengen (setMetadata laeuft asynchron).
    playerCount,
    maxClients,
    open: playerCount < maxClients,
  };
}

/** Kurztext fuer Badge und Tooltip: "Team · Endlos" bzw. "FFA". */
export function roomModeLabel(room: Pick<RoomMetadata, 'gameMode' | 'endless'>): string {
  const mode = room.gameMode === 'team' ? 'Team' : 'FFA';
  return room.endless ? `${mode} · Endlos` : mode;
}

function toCount(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return Math.max(0, fallback);
  if (value < 0) return 0;
  return Math.floor(value);
}

/**
 * Kapazitaet: 0 oder Unsinn ist keine Kapazitaet.
 *
 * Ein Raum ohne brauchbares `maxClients` bekommt den Fallback des Aufrufers -
 * sonst stuende im Browser "4 / 0".
 */
function toPositiveCount(value: unknown, fallback: number): number {
  const count = toCount(value, fallback);
  if (count > 0) return count;
  return Math.max(1, Math.floor(fallback));
}
