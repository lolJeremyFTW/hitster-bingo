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
  | { kind: 'room'; code: string; playerId: string }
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
    // Zonder `kind` is het een sessie uit een eerdere versie van de app
    return typeof s.code === 'string' ? { kind: 'room', code: s.code, playerId: s.playerId } : null;
  },
  save: (session) => write(sessionStorage, SESSION_KEY, session),
  clear: () => sessionStorage.removeItem(SESSION_KEY),
};

/**
 * Kaarten hangen aan de speler-id. Daardoor vindt ook iemand die zijn tab
 * sloot en met dezelfde naam terugkomt zijn eigen kaart terug.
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
