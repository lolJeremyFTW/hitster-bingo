import test from 'node:test';
import assert from 'node:assert/strict';
import { checkBingoWin, generateBoard } from '../src/utils/bingoEngine.ts';
import { judgeAnswer } from '../src/utils/answerCheck.ts';
import { getCategoryByColor } from '../src/data/hitsterCategories.ts';
import {
  createRound, drawRound, markableColor, NO_PROGRESS, progressFor, revealRound, spinRound, toggleTile,
} from '../src/utils/bingoRound.ts';
import { loadCard, saveCard, tabSession } from '../src/utils/gameStorage.ts';

const track = { id: 't', title: 'Rolling in the Deep', artist: 'Adele', year: 2011 };

test('feest-7: elke kaart van kant A en B heeft een kleur per vakje', () => {
  for (const mode of ['sideA', 'sideB'] as const) {
    for (const size of [3, 4, 5] as const) {
      const tiles = generateBoard('ABCD', 42, size, mode, 'nl');
      assert.equal(tiles.length, size * size);
      assert.ok(tiles.every(t => t.hitsterColor || t.categoryId === 'free_space'));
    }
  }
  assert.ok(generateBoard('ABCD', 42, 4, 'campfire', 'nl').every(t => !t.hitsterColor));
});

test('feest-7: na een nieuwe kaart doe je pas bij de volgende draai weer mee', () => {
  const round = spinRound(createRound(4), 'blue', false);
  const nieuweKaart = { roundId: round.roundId, correct: true, marked: false, satOut: true };
  assert.equal(markableColor(nieuweKaart, round), undefined);
  const volgende = spinRound(round, 'pink', false);
  const goed = { ...progressFor(nieuweKaart, volgende), correct: true };
  assert.equal(markableColor(goed, volgende), 'pink');
  assert.equal(markableColor({ ...goed, marked: true }, volgende), undefined);
});

test('feest-5: kleur, nummer en onthulling zitten in de gedeelde ronde, titel pas na het onthullen', () => {
  let round = spinRound(createRound(5), 'yellow', false);
  round = drawRound(round);
  assert.equal(round.color, 'yellow');
  assert.equal(round.hasTrack, true);
  assert.equal(JSON.stringify(round).includes('Adele'), false);
  round = revealRound(round, track);
  assert.equal(round.track?.year, 2011);
  // Nog eens onthullen verandert niets
  assert.equal(revealRound(round, track), round);
});

test('feest-5: bij een fysieke kaart beslissen de spelers zelf', () => {
  const category = getCategoryByColor('sideA', 'yellow');
  const basis = { answer: '1984', locked: true, category, hasTrack: false, track: null, selfJudged: null };
  assert.equal(judgeAnswer({ ...basis, locked: false }), null);
  assert.equal(judgeAnswer(basis)?.needsManualCheck, true);
  const goed = judgeAnswer({ ...basis, selfJudged: true });
  assert.equal(goed?.correct, true);
  assert.equal(goed?.needsManualCheck, undefined);
  assert.equal(judgeAnswer({ ...basis, selfJudged: false })?.correct, false);
});

test('feest-5: draait de app het nummer, dan blijft het antwoord dicht tot het onthullen', () => {
  const category = getCategoryByColor('sideA', 'yellow');
  const basis = { answer: '2010', locked: true, category, hasTrack: true, track: null, selfJudged: null };
  assert.equal(judgeAnswer(basis), null);
  assert.equal(judgeAnswer({ ...basis, track })?.correct, true);
  // Kan de app het nakijken, dan heeft een eigen oordeel geen effect
  assert.equal(judgeAnswer({ ...basis, answer: '1960', track, selfJudged: true })?.correct, false);
});

test('feest-6: een groen vakje is goed te keuren', () => {
  const category = getCategoryByColor('sideA', 'green');
  const basis = { answer: 'solo', locked: true, category, hasTrack: true, track, selfJudged: null };
  assert.equal(judgeAnswer(basis)?.needsManualCheck, true);
  assert.equal(judgeAnswer({ ...basis, selfJudged: true })?.correct, true);
});

test('afkruisen laat de vorige kaart ongemoeid', () => {
  const tiles = generateBoard('ABCD', 1, 3, 'sideA', 'nl');
  const na = toggleTile(tiles, 0);
  assert.equal(tiles[0].isMarked, false);
  assert.equal(na[0].isMarked, true);
  assert.equal(checkBingoWin(na, 3).hasWin, false);
});

function fakeStorage(): Storage {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => { data.set(k, v); },
    removeItem: (k: string) => { data.delete(k); },
  } as Storage;
}

test('feest-10: de kaart overleeft herladen en het sluiten van de tab, per speler', () => {
  Object.defineProperty(globalThis, 'sessionStorage', { value: fakeStorage(), configurable: true });
  Object.defineProperty(globalThis, 'localStorage', { value: fakeStorage(), configurable: true });
  const tiles = toggleTile(generateBoard('ABCD', 1, 4, 'sideA', 'nl'), 3);
  const progress = { ...NO_PROGRESS, roundId: 2, marked: true };
  saveCard('ik', { tiles, progress });
  assert.deepEqual(loadCard('ik'), { tiles, progress });
  assert.equal(loadCard('ander'), null);
  Object.defineProperty(globalThis, 'sessionStorage', { value: fakeStorage(), configurable: true });
  assert.deepEqual(loadCard('ik'), { tiles, progress });
});

test('een sessie zonder geheim uit een vorige versie, of een kapotte, telt niet', () => {
  const opslag = fakeStorage();
  Object.defineProperty(globalThis, 'sessionStorage', { value: opslag, configurable: true });
  opslag.setItem('hitster_room_session', JSON.stringify({ code: 'ABCD', playerId: 'x' }));
  assert.equal(tabSession.load(), null);
  tabSession.save({ kind: 'room', code: 'ABCD', playerId: 'x', secret: 's' });
  assert.deepEqual(tabSession.load(), { kind: 'room', code: 'ABCD', playerId: 'x', secret: 's' });
  opslag.setItem('hitster_room_session', 'kapot');
  assert.equal(tabSession.load(), null);
});
