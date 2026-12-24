import type { BingoCategory, BingoTile, CustomTrack, GridSize, HitsterColor } from '../types/hitster';

/**
 * De ronde in de bingo-modus, zoals alle telefoons in de kamer hem zien.
 *
 * De host draait de discobal, trekt het nummer en onthult het; de anderen
 * krijgen kleur en onthulling via de kamer. Titel en jaartal gaan pas bij het
 * onthullen mee, zodat ze niet vooraf op andermans telefoon staan.
 */
export interface BingoRound {
  rev: number;
  /** Formaat van de bingokaart, zodat iedereen in de kamer hetzelfde speelt */
  gridSize: GridSize;
  /** Loopt op bij elke draai en elke getrokken kaart */
  roundId: number;
  color?: HitsterColor;
  /** In plaats van een kleur bij de kampvuur- en eigen-lijst-modus */
  category?: BingoCategory;
  /** Onwaar bij een fysieke Hitster-kaart: de app kent het nummer dan niet */
  hasTrack: boolean;
  revealed: boolean;
  /** Alleen gevuld na het onthullen */
  track: CustomTrack | null;
  /**
   * Kenmerk van de laatste draai of kaart. Viel het antwoord van de server weg,
   * dan wordt die zet opnieuw geprobeerd; zo telt hij niet als een extra ronde.
   */
  moveId?: string;
}

/** Vooraf bepalen en niet in de zet zelf: een zet wordt soms opnieuw uitgevoerd */
export const newMoveId = () => Math.random().toString(36).slice(2);

export function createRound(gridSize: GridSize, category?: BingoCategory): BingoRound {
  return { rev: 0, gridSize, roundId: 0, category, hasTrack: false, revealed: false, track: null };
}

/**
 * De discobal wijst een nieuwe kleur aan en dat is een nieuwe ronde.
 *
 * `trackWaiting`: de app heeft al een geheim nummer klaarstaan dat nog niet
 * onthuld is; dat hoort dan bij deze ronde. Zo niet, dan speel je met een
 * fysieke kaart tot er een nummer getrokken wordt.
 */
export function spinRound(
  round: BingoRound,
  color: HitsterColor,
  trackWaiting: boolean,
  moveId?: string
): BingoRound {
  if (moveId && round.moveId === moveId) return round;
  return {
    ...round,
    color,
    roundId: round.roundId + 1,
    hasTrack: trackWaiting,
    revealed: false,
    track: null,
    moveId,
  };
}

/** Opdracht in de kampvuur- en eigen-lijst-modus; het nummer blijft hetzelfde */
export function pickCategory(round: BingoRound, category: BingoCategory): BingoRound {
  return { ...round, category };
}

export function drawRound(round: BingoRound, moveId?: string): BingoRound {
  if (moveId && round.moveId === moveId) return round;
  return { ...round, roundId: round.roundId + 1, hasTrack: true, revealed: false, track: null, moveId };
}

export function revealRound(round: BingoRound, track: CustomTrack): BingoRound {
  if (!round.hasTrack || round.revealed) return round;
  return { ...round, revealed: true, track };
}

/** Wat deze speler in de huidige ronde al deed */
export interface RoundProgress {
  roundId: number;
  correct: boolean;
  /** Eén goed antwoord geeft precies één kruisje */
  marked: boolean;
  /** Nieuwe kaart gepakt tijdens deze ronde: pas bij de volgende weer meedoen */
  satOut?: boolean;
}

export const NO_PROGRESS: RoundProgress = { roundId: -1, correct: false, marked: false };

/** Voortgang van een eerdere ronde telt niet mee in deze */
export function progressFor(progress: RoundProgress, round: BingoRound | null): RoundProgress {
  if (!round || progress.roundId === round.roundId) return progress;
  return { roundId: round.roundId, correct: false, marked: false };
}

/** De kleur die deze speler nu mag afkruisen, of niets */
export function markableColor(
  progress: RoundProgress,
  round: BingoRound | null
): HitsterColor | undefined {
  const p = progressFor(progress, round);
  return p.correct && !p.marked && !p.satOut ? round?.color : undefined;
}

export function toggleTile(tiles: BingoTile[], index: number): BingoTile[] {
  return tiles.map((t, i) => (i === index ? { ...t, isMarked: !t.isMarked } : t));
}
