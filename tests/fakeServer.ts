import type { RpcClient } from '../src/utils/roomApi.ts';
import { createRoomApi } from '../src/utils/roomApi.ts';
import { createRoomSession, type OpenChannel } from '../src/utils/roomSession.ts';
import type { SavedSession, SecretStore, SessionStore } from '../src/utils/gameStorage.ts';

/**
 * Nagemaakte kamerserver met dezelfde functies als supabase/migrations/002 en 003, en
 * telefoons die je los van elkaar offline kunt zetten.
 */

interface FakeRoom {
  mode: string;
  state: Record<string, unknown>;
  players: { id: string; name: string; isHost: boolean; joinedAt: string }[];
}

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));

export function createFakeServer() {
  const rooms = new Map<string, FakeRoom>();
  const channels = new Map<string, Set<{ phone: Phone; on: Parameters<OpenChannel>[1] }>>();
  let nextId = 1;
  let down = false;

  // Het geheim staat los van de speler, zodat het niet met een kamer meegaat
  const secrets = new Map<string, string>();
  const isPlayer = (room: FakeRoom | undefined, id: string, secret: string) =>
    !!room?.players.some(p => p.id === id) && secrets.get(id) === secret;

  const functions: Record<string, (a: any) => unknown> = {
    room_snapshot: ({ p_code }) => rooms.get(p_code) ?? null,
    create_room: ({ p_code, p_mode, p_name, p_secret }) => {
      if (rooms.has(p_code)) return null;
      const id = `speler-${nextId++}`;
      rooms.set(p_code, {
        mode: p_mode, state: {}, players: [{ id, name: p_name, isHost: true, joinedAt: String(nextId).padStart(4, '0') }],
      });
      secrets.set(id, p_secret);
      return id;
    },
    join_room: ({ p_code, p_name, p_secret }) => {
      const room = rooms.get(p_code);
      if (!room) return null;
      const known = room.players.find(p => p.name.toLowerCase() === p_name.trim().toLowerCase());
      if (known) return secrets.get(known.id) === p_secret ? { player: known.id } : { taken: true };
      const id = `speler-${nextId++}`;
      room.players.push({ id, name: p_name.trim(), isHost: false, joinedAt: String(nextId).padStart(4, '0') });
      secrets.set(id, p_secret);
      return { player: id };
    },
    save_room_state: ({ p_code, p_player, p_secret, p_expected_rev, p_state }) => {
      const room = rooms.get(p_code);
      if (!room || !isPlayer(room, p_player, p_secret)) return null;
      if (((room.state.rev as number) ?? 0) !== p_expected_rev) return { saved: false, state: room.state };
      room.state = p_state;
      return { saved: true };
    },
    leave_room: ({ p_code, p_player, p_secret }) => {
      const room = rooms.get(p_code);
      if (room && isPlayer(room, p_player, p_secret)) room.players = room.players.filter(p => p.id !== p_player);
      return null;
    },
  };

  interface Phone { online: boolean; loseNextAnswer: boolean }

  const createPhone = () => {
    const phone: Phone = { online: true, loseNextAnswer: false };
    let saved: SavedSession | null = null;
    const store: SessionStore = {
      load: () => copy(saved),
      save: s => { saved = copy(s); },
      clear: () => { saved = null; },
    };

    // Blijft op het toestel staan, ook als de tab dichtgaat
    const kept = new Map<string, string>();
    const key = (code: string, name: string) => `${code}/${name.trim().toLowerCase()}`;
    const secretStore: SecretStore = {
      load: (code, name) => kept.get(key(code, name)) ?? null,
      save: (code, name, secret) => { kept.set(key(code, name), secret); },
      remove: (code, name) => { kept.delete(key(code, name)); },
    };

    const client: RpcClient = {
      rpc: async (fn, args) => {
        await null;
        if (down || !phone.online) return { data: null, error: { message: 'TypeError: Failed to fetch' } };
        const data = copy(functions[fn](copy(args)));
        await null;
        if (phone.loseNextAnswer) {
          phone.loseNextAnswer = false;
          return { data: null, error: { message: 'TypeError: Failed to fetch' } };
        }
        return { data, error: null };
      },
    };

    const openChannel: OpenChannel = (code, on) => {
      const entry = { phone, on };
      const members = channels.get(code) ?? new Set();
      channels.set(code, members.add(entry));
      queueMicrotask(() => { if (members.has(entry) && phone.online) on.live(true); });
      return {
        // Net als Supabase: wie nu niet verbonden is, krijgt dit nooit meer
        send: (event, payload) => {
          if (!phone.online) return;
          for (const other of members) {
            if (other === entry || !other.phone.online) continue;
            queueMicrotask(() => other.on[event](payload as never));
          }
        },
        close: () => { members.delete(entry); },
      };
    };

    /** Zelfde tab, nieuw geladen pagina: alleen de opslag blijft over */
    const load = () => createRoomSession(createRoomApi(client), openChannel, store, secretStore);
    /** Tab dicht en later opnieuw geopend: alleen het toestel zelf onthoudt nog iets */
    const reopen = () => { saved = null; return load(); };
    return { session: load(), reload: load, reopen, phone, client, secretCount: () => kept.size };
  };

  return { rooms, createPhone, setDown: (value: boolean) => { down = value; } };
}

/** Lopend verkeer laten uitrazen */
export async function settle() {
  for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve));
}
