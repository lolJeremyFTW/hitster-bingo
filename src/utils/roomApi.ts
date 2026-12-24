import type { SaveResult, Versioned } from './syncedState';

/**
 * Verkeer met de kamerserver: de functies uit supabase/migrations/002.
 *
 * Los van React en van de echte client, zodat het met een nagemaakte server te
 * testen is.
 */

export interface RoomPlayer {
  id: string;
  name: string;
  isHost: boolean;
  joinedAt: string;
}

export interface RoomSnapshot {
  mode: string;
  state: Versioned | null;
  players: RoomPlayer[];
}

export type RoomErrorKind =
  /** Server niet te bereiken, of er is er geen ingesteld */
  | 'offline'
  /** Server bereikbaar, maar de migraties zijn nog niet gedraaid */
  | 'not-migrated'
  | 'not-found';

export class RoomError extends Error {
  kind: RoomErrorKind;
  constructor(kind: RoomErrorKind, message: string) {
    super(message);
    this.kind = kind;
  }
}

/** Het stukje van de Supabase-client dat we gebruiken */
export interface RpcClient {
  rpc: (
    fn: string,
    args: Record<string, unknown>
  ) => PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }>;
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Lengte van een nieuwe code. Codes van 4 tekens uit een eerdere versie blijven werken. */
const NEW_CODE_LENGTH = 6;

/** Langste code die migratie 002 toestaat; zoveel moet je kunnen intypen */
export const MAX_ROOM_CODE_LENGTH = 8;

/**
 * De code is het enige wat een kamer afschermt, dus hij mag niet te voorspellen
 * zijn. Een byte heeft 256 waarden en er zijn 32 tekens, dus elk teken komt
 * even vaak voor.
 */
export function randomRoomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(NEW_CODE_LENGTH));
  return Array.from(bytes, byte => CODE_CHARS[byte % CODE_CHARS.length]).join('');
}

function toRoomError(err: { code?: string; message: string }): RoomError {
  if (
    err.code === 'PGRST202' || err.code === 'PGRST106' || err.code === '42P01' || err.code === '42883' ||
    /does not exist|could not find the function|invalid schema|schemas are exposed/i.test(err.message)
  ) {
    return new RoomError(
      'not-migrated',
      'De kamerserver is nog niet klaargezet. Draai beide bestanden in supabase/migrations en zet het schema "hitster" bij Exposed schemas.'
    );
  }
  return new RoomError('offline', err.message);
}

export function createRoomApi(client: RpcClient | null) {
  const call = async (fn: string, args: Record<string, unknown>): Promise<unknown> => {
    if (!client) throw new RoomError('offline', 'Er is geen kamerserver ingesteld.');
    let result: Awaited<ReturnType<RpcClient['rpc']>>;
    try {
      result = await client.rpc(fn, args);
    } catch (err) {
      throw new RoomError('offline', err instanceof Error ? err.message : String(err));
    }
    if (result.error) throw toRoomError(result.error);
    return result.data;
  };

  const snapshot = async (code: string): Promise<RoomSnapshot | null> => {
    const room = (await call('room_snapshot', { p_code: code })) as RoomSnapshot | null;
    if (!room) return null;
    // Een verse kamer heeft nog een lege stand, zonder revisie
    const state = typeof room.state?.rev === 'number' ? room.state : null;
    return { ...room, state };
  };

  return {
    snapshot,

    /** Opent een nieuwe kamer; bij een bezette code wordt een andere gekozen. */
    create: async (preferredCode: string, mode: string, name: string) => {
      let code = preferredCode;
      for (let attempt = 0; attempt < 5; attempt++) {
        const playerId = (await call('create_room', { p_code: code, p_mode: mode, p_name: name })) as string | null;
        if (playerId) return { code, playerId };
        code = randomRoomCode();
      }
      throw new RoomError('offline', 'Geen vrije kamercode gevonden.');
    },

    join: async (code: string, name: string): Promise<string> => {
      const playerId = (await call('join_room', { p_code: code, p_name: name })) as string | null;
      if (!playerId) throw new RoomError('not-found', `Kamer ${code} bestaat niet.`);
      return playerId;
    },

    save: async <T extends Versioned>(
      code: string,
      playerId: string,
      expectedRev: number,
      state: T
    ): Promise<SaveResult<T>> => {
      const result = (await call('save_room_state', {
        p_code: code, p_player: playerId, p_expected_rev: expectedRev, p_state: state,
      })) as { saved: boolean; state?: T } | null;
      if (!result) throw new RoomError('not-found', `Kamer ${code} bestaat niet meer.`);
      return result.saved ? { status: 'saved' } : { status: 'conflict', current: result.state ?? null };
    },

    leave: async (code: string, playerId: string) => {
      await call('leave_room', { p_code: code, p_player: playerId });
    },
  };
}

export type RoomApi = ReturnType<typeof createRoomApi>;
