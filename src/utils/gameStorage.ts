import type { BingoTile } from '../types/hitster';
import type { RoundProgress } from './bingoRound';

/**
 * Wat een telefoon zelf moet onthouden om een herlading te overleven.
 *
 * De kamer bewaart de gedeelde stand; de eigen bingokaart staat alleen hier.
 * Ook inloggen bij Spotify is een volledige herlading van de pagina.
 */

/** Welk spel er op dit tabblad open staat */
export type SavedSession =
  | { kind: 'room'; code: string; playerId: string; secret: string }
  | { kind: 'local'; mode: string; playerId: string; name: string; state: unknown };

export interface SavedCard {
  tiles: BingoTile[];
  progress: RoundProgress;
}

const SESSION_KEY = 'hitster_room_session';
const CARD_KEY = 'hitster_bingo_card';

function read(storage: Storage, key: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(storage.getItem(key) ?? 'null');
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/** Een volle of geblokkeerde opslag mag het spel niet stoppen */
function write(storage: Storage, key: string, value: unknown) {
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch { /* dan alleen in het geheugen */ }
}

export interface SessionStore {
  load: () => SavedSession | null;
  save: (session: SavedSession) => void;
  clear: () => void;
}

/** Per tabblad, zodat twee tabs op één computer twee spelers kunnen zijn */
export const tabSession: SessionStore = {
  load: () => {
    const s = read(sessionStorage, SESSION_KEY);
    if (!s || typeof s.playerId !== 'string') return null;
    if (s.kind === 'local') {
      return typeof s.mode === 'string' && s.state ? (s as unknown as SavedSession) : null;
    }
    // Een sessie uit een eerdere versie heeft geen geheim en kan niets meer opslaan
    return typeof s.code === 'string' && typeof s.secret === 'string'
      ? { kind: 'room', code: s.code, playerId: s.playerId, secret: s.secret }
      : null;
  },
  save: (session) => write(sessionStorage, SESSION_KEY, session),
  clear: () => sessionStorage.removeItem(SESSION_KEY),
};

/**
 * Het geheim van elke speler die op dit toestel meedoet, per kamer en naam.
 * Blijft staan als de tab dichtgaat, zodat dit toestel (en geen ander) met
 * dezelfde naam terug kan komen.
 */
export interface SecretStore {
  load: (code: string, name: string) => string | null;
  save: (code: string, name: string, secret: string) => void;
  remove: (code: string, name: string) => void;
}

const SECRETS_KEY = 'hitster_player_secrets';
/** Ruim genoeg voor een avond; kamers verdwijnen zelf na zeven dagen */
const MAX_SECRETS = 50;

/** Zelfde vergelijking als join_room: spaties, hoofdletters en lengte tellen niet */
const secretId = (code: string, name: string) => `${code}/${name.trim().slice(0, 20).toLowerCase()}`;

export const deviceSecrets: SecretStore = {
  load: (code, name) => {
    const secret = read(localStorage, SECRETS_KEY)?.[secretId(code, name)];
    return typeof secret === 'string' ? secret : null;
  },
  save: (code, name, secret) => {
    const { [secretId(code, name)]: _old, ...others } = read(localStorage, SECRETS_KEY) ?? {};
    const kept = Object.entries(others).slice(1 - MAX_SECRETS);
    write(localStorage, SECRETS_KEY, Object.fromEntries([...kept, [secretId(code, name), secret]]));
  },
  remove: (code, name) => {
    const { [secretId(code, name)]: _old, ...others } = read(localStorage, SECRETS_KEY) ?? {};
    write(localStorage, SECRETS_KEY, others);
  },
};

/**
 * Kaarten hangen aan de speler-id. Daardoor vindt ook iemand die zijn tab
 * sloot en op dit toestel met dezelfde naam terugkomt zijn eigen kaart terug.
 */
export function loadCard(playerId: string): SavedCard | null {
  for (const storage of [sessionStorage, localStorage]) {
    const saved = read(storage, CARD_KEY);
    if (saved?.playerId === playerId && Array.isArray(saved.tiles) && saved.progress) {
      return { tiles: saved.tiles as BingoTile[], progress: saved.progress as RoundProgress };
    }
  }
  return null;
}

export function saveCard(playerId: string, card: SavedCard) {
  for (const storage of [sessionStorage, localStorage]) {
    write(storage, CARD_KEY, { playerId, ...card });
  }
}
