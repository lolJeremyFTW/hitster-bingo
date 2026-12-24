import { useEffect, useState, useSyncExternalStore } from 'react';
import { getSupabase } from './supabaseClient';
import { createRoomApi, RoomError } from './roomApi';
import { createRoomSession, type OpenChannel, type RoomSession, type RoomView } from './roomSession';

export type { RoomPlayer } from './roomApi';
export type { RoomStatus } from './roomSession';

/** Vangnet voor een gemist seintje, zolang het scherm aan staat */
const REFRESH_MS = 15_000;

const openChannel: OpenChannel = (code, on) => {
  const sb = getSupabase();
  if (!sb) return { send: () => {}, close: () => {} };

  let live = false;
  let closed = false;

  const channel = sb
    .channel(`room:${code}`)
    .on('broadcast', { event: 'changed' }, () => on.changed())
    .on('broadcast', { event: 'hello' }, () => on.hello())
    .on('broadcast', { event: 'score' }, ({ payload }) => { if (payload) on.score(payload); })
    .subscribe(status => {
      if (closed) return;
      // Na een onderbreking verbindt de client zelf opnieuw en komt
      // SUBSCRIBED hier weer langs
      live = status === 'SUBSCRIBED';
      on.live(live);
    });

  return {
    send: (event, payload) => {
      if (live) void channel.send({ type: 'broadcast', event, payload });
    },
    close: () => {
      closed = true;
      void sb.removeChannel(channel);
    },
  };
};

const api = createRoomApi(
  getSupabase() && {
    rpc: (fn, args) => getSupabase()!.rpc(fn, args),
  }
);

type RoomActions = Omit<RoomSession, 'getView' | 'subscribe' | 'restore' | 'refresh'>;

/**
 * Koppelt het lopende spel aan React. Het echte werk zit in roomSession.ts.
 *
 * `serverAvailable` is null zolang dat nog niet bekend is.
 */
export function useRoom(): RoomView & RoomActions & { serverAvailable: boolean | null } {
  const [session] = useState(() => createRoomSession(api, openChannel));
  const view = useSyncExternalStore(session.subscribe, session.getView);
  const [serverAvailable, setServerAvailable] = useState<boolean | null>(null);

  // Terug in het spel na een herlading, en bijpraten zodra de telefoon wakker
  // wordt of weer verbinding heeft
  useEffect(() => {
    const catchUp = () => {
      if (document.visibilityState !== 'visible') return;
      const linked = new URLSearchParams(window.location.search).get('room');
      void session.restore(linked?.toUpperCase() ?? null);
      void session.refresh();
    };

    catchUp();
    const timer = setInterval(catchUp, REFRESH_MS);
    document.addEventListener('visibilitychange', catchUp);
    window.addEventListener('online', catchUp);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', catchUp);
      window.removeEventListener('online', catchUp);
    };
  }, [session]);

  // Vooraf weten of kamers kunnen, zodat de lobby geen QR-code toont die
  // nergens heen gaat
  useEffect(() => {
    let reached = false;
    const check = () => {
      api.snapshot('0000').then(
        () => { reached = true; setServerAvailable(true); },
        (err: unknown) => setServerAvailable(err instanceof RoomError ? false : null)
      );
    };
    // Eén mislukte poging mag niet de hele avond "niet bereikbaar" blijven
    const retry = () => {
      if (!reached && document.visibilityState === 'visible') check();
    };

    check();
    const timer = setInterval(retry, REFRESH_MS);
    window.addEventListener('online', check);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', check);
    };
  }, []);

  return {
    ...view,
    serverAvailable,
    openRoom: session.openRoom,
    joinRoom: session.joinRoom,
    playLocal: session.playLocal,
    update: session.update,
    setScore: session.setScore,
    leave: session.leave,
    clearError: session.clearError,
  };
}
