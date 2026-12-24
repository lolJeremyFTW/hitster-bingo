/**
 * Gedeelde spelstand waarbij geen zet verloren gaat.
 *
 * Twee telefoons die tegelijk iets doen schreven eerder allebei "revisie 11"
 * en dan won de laatste, zonder melding. Nu slaagt schrijven alleen als de
 * server nog op de revisie staat waarvan deze telefoon uitging. Is iemand
 * anders voor geweest, dan komt diens stand terug en wordt de eigen zet daar
 * opnieuw op uitgevoerd.
 *
 * Zetten zijn daarom functies en geen kant-en-klare standen. Een zet die op de
 * nieuwe stand niet meer kan, geeft de stand ongewijzigd terug en vervalt. Dat
 * maakt opnieuw proberen ook veilig als het antwoord van de server wegviel
 * terwijl de zet wel was opgeslagen.
 */

export interface Versioned {
  rev: number;
}

export type Move<T> = (prev: T) => T;

export type SaveResult<T> =
  | { status: 'saved' }
  /** Iemand was voor; `current` is wat er nu op de server staat */
  | { status: 'conflict'; current: T | null }
  /** Niet aangekomen; de zet blijft wachten tot `flush` opnieuw wordt geroepen */
  | { status: 'failed' };

export interface SyncedState<T extends Versioned> {
  /** Wat het scherm toont: bevestigde stand met de eigen wachtende zetten erop */
  view: () => T | null;
  /** Begin van een partij, of de stand die bij binnenkomst is opgehaald */
  reset: (state: T | null) => void;
  /** Doet een zet; meteen zichtbaar, daarna naar de server */
  update: (move: Move<T>) => void;
  /** Een stand van de server. Ouder of gelijk aan wat we hebben telt niet. */
  receive: (state: T | null) => void;
  /** Wachtende zetten (opnieuw) versturen */
  flush: () => Promise<void>;
  hasPending: () => boolean;
}

export function createSyncedState<T extends Versioned>(
  save: (expectedRev: number, next: T) => Promise<SaveResult<T>>,
  onChange: () => void
): SyncedState<T> {
  let base: T | null = null;
  let pending: Move<T>[] = [];
  let busy = false;
  // Loopt op bij elke reset, zodat een antwoord uit een vorige partij niets doet
  let generation = 0;
  let shown: T | null = null;

  const redraw = () => {
    let next = base;
    for (const move of pending) if (next) next = move(next);
    // Wachtende zetten tellen mee in de revisie, zodat het scherm ziet dat er
    // iets veranderd is
    if (next && base && next !== base) next = { ...next, rev: base.rev + pending.length };
    shown = next;
    onChange();
  };

  const flush = async () => {
    if (busy) return;
    busy = true;
    const mine = generation;
    try {
      while (generation === mine && base && pending.length > 0) {
        const from: T = base;
        const moved = pending[0](from);

        // Kan niet meer op deze stand (de beurt is al voorbij): laten vallen
        if (moved === from) {
          pending = pending.slice(1);
          redraw();
          continue;
        }

        const next: T = { ...moved, rev: from.rev + 1 };
        const result = await save(from.rev, next);
        if (generation !== mine) break;

        if (result.status === 'saved') {
          pending = pending.slice(1);
          // Tijdens het wachten kan er al een nieuwere stand binnen zijn
          if (!base || base.rev < next.rev) base = next;
        } else if (result.status === 'conflict' && result.current) {
          // Kwam er intussen al een nieuwere stand binnen, dan is die leidend
          if (base === from || result.current.rev > base.rev) base = result.current;
        } else {
          break;
        }
        redraw();
      }
    } finally {
      busy = false;
    }
    // Een reset tijdens het schrijven kan al een nieuwe zet hebben klaargezet
    if (generation !== mine && pending.length > 0) await flush();
  };

  return {
    view: () => shown,
    reset: (state) => {
      generation++;
      base = state;
      pending = [];
      redraw();
    },
    update: (move) => {
      if (!base) return;
      pending = [...pending, move];
      redraw();
      void flush();
    },
    receive: (state) => {
      if (!state || typeof state.rev !== 'number') return;
      if (base && state.rev <= base.rev) return;
      base = state;
      redraw();
    },
    flush,
    hasPending: () => pending.length > 0,
  };
}
