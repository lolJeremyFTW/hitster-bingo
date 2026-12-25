import type { Language } from '../types/hitster';
import { deviceSecrets, tabSession, type SecretStore, type SessionStore } from './gameStorage';
import { newPlayerSecret, RoomError, type RoomApi, type RoomErrorKind, type RoomPlayer, type RoomSnapshot } from './roomApi';
import { createSyncedState, type Move, type Versioned } from './syncedState';

/**
 * Eén spel op dit toestel: in een gedeelde kamer, of los op dit toestel.
 *
 * De host opent een kamer, spelers scannen de QR-code of typen de code en
 * kiezen een naam. Na elke wijziging seint een telefoon de andere dat er iets
 * veranderd is; die halen de stand dan op. Omdat ophalen altijd de volledige
 * stand geeft, is een gemist seintje nooit erg: bij opnieuw verbinden, bij
 * terugkeer naar de app en af en toe tussendoor wordt er weer opgehaald.
 */

export type RoomStatus = 'idle' | 'connecting' | 'connected' | 'offline';

export interface Score {
  marked: number;
  bingos: number;
}

export interface RoomView {
  status: RoomStatus;
  error: { kind: RoomErrorKind; detail: string } | null;
  /** Null als er op dit toestel zonder kamer gespeeld wordt */
  roomCode: string | null;
  /** Spelsoort van het lopende spel; null betekent: in de lobby */
  mode: string | null;
  players: RoomPlayer[];
  myPlayerId: string | null;
  /** Runt dit toestel de tafel? Zonder kamer altijd waar. */
  isHost: boolean;
  state: Versioned | null;
  /** Bingo-voortgang per speler-id */
  liveScores: Record<string, Score>;
  /** Bezig een herladen telefoon terug in zijn kamer te zetten */
  restoring: boolean;
}

/** Seinen tussen telefoons; bevat zelf geen spelgegevens op de score na */
export interface RoomChannel {
  send: (event: 'changed' | 'score' | 'hello', payload: Record<string, unknown>) => void;
  close: () => void;
}

export type OpenChannel = (
  code: string,
  on: {
    changed: () => void;
    hello: () => void;
    score: (payload: { playerId?: string } & Partial<Score>) => void;
    live: (connected: boolean) => void;
  }
) => RoomChannel;

const LOBBY: RoomView = {
  status: 'idle',
  error: null,
  roomCode: null,
  mode: null,
  players: [],
  myPlayerId: null,
  isHost: false,
  state: null,
  liveScores: {},
  restoring: false,
};

export function describeRoomError(error: RoomView['error'], language: Language): string | null {
  if (!error) return null;
  const isNl = language === 'nl';
  switch (error.kind) {
    case 'not-found':
      return isNl
        ? 'Deze kamer bestaat niet (meer). Controleer de code of laat de host het spel eerst starten.'
        : 'This room does not exist (anymore). Check the code or ask the host to start the game first.';
    case 'name-taken':
      return isNl
        ? 'Deze naam doet al mee in de kamer. Kies een andere naam. Was jij dat zelf, open de kamer dan op het toestel en in de browser waarmee je eerder meedeed.'
        : 'This name is already playing in the room. Choose another name. If that was you, open the room on the device and in the browser you used before.';
    case 'not-migrated':
      return error.detail;
    case 'offline':
      return isNl
        ? 'De kamerserver is niet bereikbaar. Samen spelen op meerdere telefoons lukt nu niet.'
        : 'The room server cannot be reached. Playing together on several phones is not possible right now.';
  }
}

export function createRoomSession(
  api: RoomApi,
  openChannel: OpenChannel,
  store: SessionStore = tabSession,
  secrets: SecretStore = deviceSecrets
) {
  let view: RoomView = LOBBY;
  let channel: RoomChannel | null = null;
  let localName = '';
  // Hoort bij de speler in `view`; bewust geen deel van wat het scherm krijgt
  let secret = '';
  // Alleen na een mislukte verbinding mag herstellen nog eens geprobeerd worden
  let restoreSettled = false;
  // Loopt op bij elke wissel van spel; een laat antwoord van het vorige telt niet
  let generation = 0;
  let refreshing: Promise<void> | null = null;
  let refreshAgain = false;
  const listeners = new Set<() => void>();

  const set = (patch: Partial<RoomView>) => {
    view = { ...view, ...patch };
    listeners.forEach(l => l());
  };

  const fail = (err: unknown) => {
    const known = err instanceof RoomError ? err : new RoomError('offline', String(err));
    set({ status: 'offline', error: { kind: known.kind, detail: known.message } });
  };

  const synced = createSyncedState<Versioned>(
    async (expectedRev, next) => {
      const { roomCode, myPlayerId } = view;
      if (!roomCode || !myPlayerId) return { status: 'saved' };
      const mine = generation;
      try {
        const result = await api.save(roomCode, myPlayerId, secret, expectedRev, next);
        if (mine === generation && result.status === 'saved') channel?.send('changed', {});
        return result;
      } catch (err) {
        if (mine === generation) fail(err);
        return { status: 'failed' };
      }
    },
    () => {
      set({ state: synced.view() });
      persist();
    }
  );

  function persist() {
    const { mode, roomCode, myPlayerId, state } = view;
    if (!mode || !myPlayerId) return;
    if (roomCode) store.save({ kind: 'room', code: roomCode, playerId: myPlayerId, secret });
    else store.save({ kind: 'local', mode, playerId: myPlayerId, name: localName, state });
  }

  /** Terug naar de lobby, zonder de server iets te vertellen */
  const toLobby = (error: RoomView['error'] = null) => {
    generation++;
    channel?.close();
    channel = null;
    store.clear();
    view = { ...LOBBY, error };
    synced.reset(null);
  };

  const refreshOnce = async () => {
    const { roomCode, myPlayerId } = view;
    if (!roomCode) return;
    const mine = generation;
    try {
      const room = await api.snapshot(roomCode);
      if (mine !== generation) return;
      const me = room?.players.find(p => p.id === myPlayerId);
      if (!room || !me) {
        toLobby({ kind: 'not-found', detail: '' });
        return;
      }
      set({ status: 'connected', error: null, players: room.players, isHost: me.isHost });
      synced.receive(room.state);
      // Zetten die eerder niet aankwamen alsnog versturen
      void synced.flush();
    } catch (err) {
      if (mine === generation) fail(err);
    }
  };

  /** Kamer opnieuw ophalen. Seintjes tijdens het ophalen geven één extra ronde. */
  const refresh = (): Promise<void> => {
    if (refreshing) {
      refreshAgain = true;
      return refreshing;
    }
    refreshing = (async () => {
      do {
        refreshAgain = false;
        await refreshOnce();
      } while (refreshAgain);
      refreshing = null;
    })();
    return refreshing;
  };

  const sendScore = () => {
    const own = view.myPlayerId ? view.liveScores[view.myPlayerId] : undefined;
    if (own) channel?.send('score', { playerId: view.myPlayerId, ...own });
  };

  const enter = (code: string, playerId: string, playerSecret: string, room: RoomSnapshot) => {
    generation++;
    channel?.close();
    secret = playerSecret;
    view = {
      ...LOBBY,
      status: 'connected',
      roomCode: code,
      mode: room.mode,
      myPlayerId: playerId,
      players: room.players,
      isHost: !!room.players.find(p => p.id === playerId)?.isHost,
    };
    synced.reset(room.state);
    channel = openChannel(code, {
      changed: () => { void refresh(); },
      hello: sendScore,
      score: ({ playerId: id, marked, bingos }) => {
        if (!id || typeof marked !== 'number' || typeof bingos !== 'number') return;
        set({ liveScores: { ...view.liveScores, [id]: { marked, bingos } } });
      },
      live: (connected) => {
        if (!connected) {
          set({ status: 'offline' });
          return;
        }
        // Wat er tijdens de onderbreking gebeurde wordt niet nagestuurd, dus
        // zelf ophalen. "hello" vraagt de anderen om hun score.
        void refresh();
        channel?.send('changed', {});
        channel?.send('hello', {});
        sendScore();
      },
    });
  };

  return {
    getView: () => view,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },

    /**
     * De host opent een nieuwe kamer. Geeft false als dat niet lukte; dan is er
     * niets gestart en staat de reden in `error`.
     */
    openRoom: async (
      preferredCode: string,
      mode: string,
      name: string,
      makeState: (playerId: string) => Versioned
    ): Promise<boolean> => {
      if (view.status === 'connecting') return false;
      const mine = ++generation;
      // Een lopende poging om terug te keren naar de vorige kamer vervalt hiermee
      set({ status: 'connecting', error: null, restoring: false });
      try {
        const created = newPlayerSecret();
        const { code, playerId } = await api.create(preferredCode, mode, name, created);
        secrets.save(code, name, created);
        if (mine !== generation) return false;
        enter(code, playerId, created, {
          mode,
          state: makeState(playerId),
          players: [{ id: playerId, name, isHost: true, joinedAt: '' }],
        });
        // De beginstand meteen delen, zodat wie nu binnenkomt hem al krijgt
        synced.update(state => ({ ...state }));
        return true;
      } catch (err) {
        if (mine === generation) fail(err);
        return false;
      }
    },

    joinRoom: async (code: string, name: string): Promise<boolean> => {
      if (view.status === 'connecting') return false;
      const mine = ++generation;
      // Een lopende poging om terug te keren naar de vorige kamer vervalt hiermee
      set({ status: 'connecting', error: null, restoring: false });
      const known = secrets.load(code, name);
      const mySecret = known ?? newPlayerSecret();
      // Vooraf bewaren: valt het antwoord van de server weg, dan staat de speler
      // er al en is dit het enige waarmee je hem terugkrijgt
      if (!known) secrets.save(code, name, mySecret);
      try {
        const playerId = await api.join(code, name, mySecret);
        const room = await api.snapshot(code);
        if (mine !== generation) return false;
        if (!room) throw new RoomError('not-found', '');
        enter(code, playerId, mySecret, room);
        return true;
      } catch (err) {
        if (!known && err instanceof RoomError && (err.kind === 'name-taken' || err.kind === 'not-found')) {
          secrets.remove(code, name);
        }
        if (mine === generation) fail(err);
        return false;
      }
    },

    /** Spelen op dit toestel, zonder kamer en zonder server */
    playLocal: (mode: string, name: string, makeState: (playerId: string) => Versioned) => {
      generation++;
      channel?.close();
      channel = null;
      localName = name;
      const playerId = `p_${Math.random().toString(36).slice(2, 11)}`;
      view = { ...LOBBY, mode, myPlayerId: playerId, isHost: true };
      synced.reset(makeState(playerId));
    },

    /**
     * Een herladen tab gaat terug naar zijn spel, als dezelfde speler.
     * `linkedCode` is de kamer uit het adres: is dat een andere dan waar deze
     * tab in zat, dan is er een nieuwe QR-code gescand en gaat die voor.
     */
    restore: async (linkedCode: string | null) => {
      if (restoreSettled || view.mode || view.restoring || view.status === 'connecting') return;
      restoreSettled = true;
      const saved = store.load();
      if (!saved) return;

      if (saved.kind === 'local') {
        if (linkedCode) return;
        generation++;
        localName = saved.name;
        view = { ...LOBBY, mode: saved.mode, myPlayerId: saved.playerId, isHost: true };
        synced.reset(saved.state as Versioned);
        return;
      }

      if (linkedCode && linkedCode !== saved.code) {
        store.clear();
        return;
      }

      const mine = ++generation;
      set({ restoring: true });
      try {
        const room = await api.snapshot(saved.code);
        if (mine !== generation) return;
        if (!room?.players.some(p => p.id === saved.playerId)) {
          store.clear();
          set({ restoring: false });
          return;
        }
        enter(saved.code, saved.playerId, saved.secret, room);
      } catch (err) {
        // Geen verbinding is geen reden om de plek in de kamer te vergeten
        if (mine !== generation) return;
        restoreSettled = false;
        fail(err);
        set({ restoring: false });
      }
    },

    update: (move: Move<Versioned>) => synced.update(move),

    setScore: (score: Score) => {
      const id = view.myPlayerId;
      if (!id || !view.roomCode) return;
      const known = view.liveScores[id];
      if (known?.marked === score.marked && known.bingos === score.bingos) return;
      set({ liveScores: { ...view.liveScores, [id]: score } });
      sendScore();
    },

    refresh,

    leave: async () => {
      const { roomCode, myPlayerId, players } = view;
      const mySecret = secret;
      const old = channel;
      channel = null;
      toLobby();
      if (roomCode && myPlayerId) {
        try {
          await api.leave(roomCode, myPlayerId, mySecret);
          const me = players.find(p => p.id === myPlayerId);
          if (me) secrets.remove(roomCode, me.name);
          old?.send('changed', {});
        } catch { /* de anderen zien je dan nog even staan */ }
      }
      old?.close();
    },

    clearError: () => { if (view.error) set({ error: null, status: view.mode ? view.status : 'idle' }); },
  };
}

export type RoomSession = ReturnType<typeof createRoomSession>;
