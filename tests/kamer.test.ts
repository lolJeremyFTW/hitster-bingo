import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeServer, settle } from './fakeServer.ts';
import type { Versioned } from '../src/utils/syncedState.ts';
import type { RoomSession } from '../src/utils/roomSession.ts';
import { createRound, drawRound, spinRound, type BingoRound } from '../src/utils/bingoRound.ts';
import {
  claimSteal, createInitialState, createPlayer, drawCard, mergeRoomPlayers, nextTurn, placeCard, resolveTurn,
  type ClassicGameState, type TimelineCard,
} from '../src/utils/classicGame.ts';

const track = { id: 't1', title: 'Nummer', artist: 'Artiest', year: 1990 };
const kaart = (year: number): TimelineCard => ({ trackId: `k${year}`, title: 'x', artist: 'y', year });

const stand = (s: RoomSession) => s.getView().state as ClassicGameState;
const zet = (s: RoomSession, move: (prev: ClassicGameState) => ClassicGameState) =>
  s.update(move as unknown as (prev: Versioned) => Versioned);
const klassiek = (naam: string) => (id: string) => createInitialState([createPlayer(id, naam, true)]);

/** Host met gasten in een klassieke kamer; ieder heeft één kaart uit 1980 */
async function tafel(...gasten: string[]) {
  const server = createFakeServer();
  const host = server.createPhone();
  assert.equal(await host.session.openRoom('ABCD', 'classic', 'Host', klassiek('Host')), true);
  const telefoons = [];
  for (const naam of gasten) {
    const t = server.createPhone();
    assert.equal(await t.session.joinRoom('ABCD', naam), true);
    telefoons.push(t);
  }
  await settle();
  // App laat de host de spelerslijst in de partij zetten
  zet(host.session, prev => {
    const samen = mergeRoomPlayers(prev, host.session.getView().players);
    return { ...samen, players: samen.players.map(p => ({ ...p, timeline: [kaart(1980)] })) };
  });
  await settle();
  return { server, host, gasten: telefoons };
}

test('feest-2: terugkomen met dezelfde naam geeft de eigen stand terug, ook voor de host', async () => {
  const { server, host } = await tafel('Bo');
  const voor = structuredClone(server.rooms.get('ABCD')!.state);

  // Tab dicht en opnieuw meedoen: niets bewaard, alleen code en naam
  const terug = server.createPhone();
  assert.equal(await terug.session.joinRoom('ABCD', 'host'), true);
  await settle();

  assert.equal(terug.session.getView().isHost, true);
  assert.equal(terug.session.getView().myPlayerId, host.session.getView().myPlayerId);
  assert.equal(stand(terug.session).players[0].timeline.length, 1);
  assert.deepEqual(server.rooms.get('ABCD')!.state, voor);
});

test('feest-3: twee claims tegelijk tellen allebei en de juiste speler steelt', async () => {
  const { server, host, gasten: [a, b] } = await tafel('Ada', 'Bo');
  const hostId = host.session.getView().myPlayerId!;
  zet(host.session, s => drawCard(s, track));
  await settle();
  // 1990 vóór 1980 leggen is fout
  zet(host.session, s => placeCard(s, hostId, 't1', 0));
  // Drie plekken nodig om twee claims kwijt te kunnen
  zet(host.session, s => ({ ...s, players: s.players.map(p => p.id === hostId ? { ...p, timeline: [kaart(1980), kaart(2000)] } : p) }));
  await settle();

  const [idA, idB] = [a, b].map(t => t.session.getView().myPlayerId!);
  // Zelfde moment, zelfde revisie: Ada fout, Bo goed
  zet(a.session, s => claimSteal(s, idA, 't1', 2));
  zet(b.session, s => claimSteal(s, idB, 't1', 1));
  await settle();

  for (const t of [host, a, b]) {
    assert.deepEqual(stand(t.session).steals.map(s => s.playerId).sort(), [idA, idB].sort());
  }
  zet(host.session, s => resolveTurn(s).state);
  await settle();
  assert.equal(stand(a.session).lastOutcome?.successfulStealerId, idB);
  assert.deepEqual(server.rooms.get('ABCD')!.state, stand(host.session));
});

test('feest-3: een claim tijdens het omdraaien gaat mee, een claim erna vervalt', async () => {
  const { host, gasten: [a, b] } = await tafel('Ada', 'Bo');
  const hostId = host.session.getView().myPlayerId!;
  zet(host.session, s => drawCard(s, track));
  zet(host.session, s => placeCard(s, hostId, 't1', 0));
  // Drie plekken, zodat Bo straks een vrije plek kiest en alleen te laat is
  zet(host.session, s => ({ ...s, players: s.players.map(p => p.id === hostId ? { ...p, timeline: [kaart(1980), kaart(2000)] } : p) }));
  await settle();
  const [idA, idB] = [a, b].map(t => t.session.getView().myPlayerId!);

  zet(a.session, s => claimSteal(s, idA, 't1', 1));
  zet(host.session, s => (s.phase === 'placed' ? resolveTurn(s).state : s));
  await settle();
  assert.equal(stand(host.session).lastOutcome?.successfulStealerId, idA);

  zet(b.session, s => claimSteal(s, idB, 't1', 2));
  await settle();
  assert.equal(stand(b.session).steals.length, 1);
  assert.equal(stand(host.session).steals.length, 1);
});

test('feest-3: valt het antwoord van de server weg, dan telt de zet niet dubbel', async () => {
  const { server, host, gasten: [a] } = await tafel('Ada');
  const hostId = host.session.getView().myPlayerId!;
  zet(host.session, s => drawCard(s, track));
  zet(host.session, s => placeCard(s, hostId, 't1', 0));
  await settle();

  const idA = a.session.getView().myPlayerId!;
  a.phone.loseNextAnswer = true;
  zet(a.session, s => claimSteal(s, idA, 't1', 1));
  await settle();
  await a.session.refresh();
  await settle();
  assert.equal((server.rooms.get('ABCD')!.state as unknown as ClassicGameState).steals.length, 1);
  assert.equal(a.session.getView().status, 'connected');
});

test('feest-3: valt het antwoord weg op een draai of kaart, dan blijft het een ronde', async () => {
  const server = createFakeServer();
  const { session, phone } = server.createPhone();
  await session.openRoom('ABCD', 'sideA', 'Host', () => createRound(4));
  await settle();
  const ronde = () => server.rooms.get('ABCD')!.state as unknown as BingoRound;
  const doe = async (move: (prev: BingoRound) => BingoRound) => {
    phone.loseNextAnswer = true;
    session.update(move as unknown as (prev: Versioned) => Versioned);
    await settle();
    await session.refresh();
    await settle();
  };

  await doe(r => spinRound(r, 'blue', false, 'draai'));
  assert.equal(ronde().roundId, 1);
  await doe(r => drawRound(r, 'kaart'));
  assert.equal(ronde().roundId, 2);
  assert.equal(ronde().hasTrack, true);
  // Een volgende draai op dezelfde kleur is wel een nieuwe ronde
  await doe(r => spinRound(r, 'blue', true, 'draai 2'));
  assert.equal(ronde().roundId, 3);
});

test('feest-9: een telefoon die sliep haalt gemiste zetten in en verstuurt zijn eigen', async () => {
  const { server, host, gasten: [a] } = await tafel('Ada');
  const hostId = host.session.getView().myPlayerId!;
  const idA = a.session.getView().myPlayerId!;

  a.phone.online = false;
  zet(host.session, s => drawCard(s, track));
  zet(host.session, s => placeCard(s, hostId, 't1', 0));
  await settle();
  assert.equal(stand(a.session).phase, 'listening');

  // Nog zonder verbinding wakker worden: dat moet te zien zijn
  await a.session.refresh();
  assert.equal(a.session.getView().status, 'offline');
  assert.ok(a.session.getView().mode, 'het spel blijft open');

  a.phone.online = true;
  await a.session.refresh();
  assert.equal(a.session.getView().status, 'connected');
  assert.equal(stand(a.session).phase, 'placed');

  // En een zet die zonder verbinding is gedaan gaat alsnog mee
  a.phone.online = false;
  zet(a.session, s => claimSteal(s, idA, 't1', 1));
  await settle();
  assert.equal(stand(host.session).steals.length, 0);
  a.phone.online = true;
  await a.session.refresh();
  await settle();
  assert.equal(stand(host.session).steals.length, 1);
  assert.equal((server.rooms.get('ABCD')!.state as unknown as ClassicGameState).steals.length, 1);
});

test('feest-10: herladen brengt je terug als dezelfde speler, ook als de verbinding even weg is', async () => {
  const { host, gasten: [a] } = await tafel('Ada');
  const id = a.session.getView().myPlayerId;

  a.phone.online = false;
  const herladen = a.reload();
  await herladen.restore('ABCD');
  assert.equal(herladen.getView().mode, null);
  assert.equal(herladen.getView().error?.kind, 'offline');

  a.phone.online = true;
  await herladen.restore('ABCD');
  await settle();
  assert.equal(herladen.getView().myPlayerId, id);
  assert.equal(herladen.getView().mode, 'classic');
  assert.deepEqual(stand(herladen), stand(host.session));

  // De host krijgt ook zijn code terug, die gasten nodig hebben
  const hostHerladen = host.reload();
  await hostHerladen.restore(null);
  assert.equal(hostHerladen.getView().roomCode, 'ABCD');
  assert.equal(hostHerladen.getView().isHost, true);
});

test('feest-10: een mislukt nieuw spel tijdens het terugkeren blokkeert het meedoen niet', async () => {
  const { server, gasten: [a] } = await tafel('Ada');
  const herladen = a.reload();
  server.setDown(true);
  const terug = herladen.restore(null);
  assert.equal(herladen.getView().restoring, true);
  assert.equal(await herladen.openRoom('WXYZ', 'classic', 'Ada', klassiek('Ada')), false);
  await terug;
  // Zolang dit waar is blijft het venster om mee te doen verborgen
  assert.equal(herladen.getView().restoring, false);
});

test('feest-10: een nieuw gescande QR-code gaat voor op de oude kamer', async () => {
  const { gasten: [a] } = await tafel('Ada');
  const herladen = a.reload();
  await herladen.restore('WXYZ');
  assert.equal(herladen.getView().mode, null);
  assert.equal(await herladen.joinRoom('WXYZ', 'Ada'), false);
  assert.equal(herladen.getView().error?.kind, 'not-found');
});

test('feest-11 en feest-12: na het verlaten is een volgende kamer echt een nieuwe', async () => {
  const { server, host, gasten: [a] } = await tafel('Ada');
  for (let i = 0; i < 30; i++) {
    zet(host.session, s => nextTurn(s));
    await settle();
  }
  assert.ok(stand(a.session).rev > 30);

  await a.session.leave();
  await settle();
  assert.deepEqual(host.session.getView().players.map(p => p.name), ['Host']);

  const ander = server.createPhone();
  await ander.session.openRoom('EFGH', 'classic', 'Cas', klassiek('Cas'));
  assert.equal(await a.session.joinRoom('EFGH', 'Ada'), true);
  await settle();
  assert.equal(a.session.getView().roomCode, 'EFGH');

  zet(ander.session, s => drawCard(s, track));
  await settle();
  assert.equal(stand(a.session).currentTrack?.id, 't1');
});

test('feest-13 en feest-25: een bezette code opent een nieuwe kamer en laat de oude met rust', async () => {
  const { server, gasten: [a] } = await tafel('Ada');
  const voor = structuredClone(server.rooms.get('ABCD'));
  const vreemde = server.createPhone();
  assert.equal(await vreemde.session.openRoom('ABCD', 'sideA', 'Dex', () => ({ rev: 0 })), true);
  await settle();
  assert.notEqual(vreemde.session.getView().roomCode, 'ABCD');
  assert.deepEqual(server.rooms.get('ABCD'), voor);
  assert.equal(a.session.getView().players.length, 2);
});

test('feest-13 en feest-23: zonder server start er geen kamer en staat de reden er', async () => {
  const server = createFakeServer();
  server.setDown(true);
  const host = server.createPhone();
  assert.equal(await host.session.openRoom('ABCD', 'classic', 'Host', klassiek('Host')), false);
  const v = host.session.getView();
  assert.equal(v.mode, null);
  assert.equal(v.roomCode, null);
  assert.equal(v.error?.kind, 'offline');
});

test('feest-23: op één toestel spelen werkt zonder server en overleeft herladen', async () => {
  const server = createFakeServer();
  server.setDown(true);
  const { session, reload } = server.createPhone();
  session.playLocal('classic', 'Solo', klassiek('Solo'));
  zet(session, s => drawCard(s, track));
  zet(session, s => placeCard(s, session.getView().myPlayerId!, 't1', 0));
  zet(session, s => resolveTurn(s).state);
  await settle();
  assert.equal(stand(session).players[0].timeline.length, 1);
  assert.equal(session.getView().roomCode, null);
  assert.equal(session.getView().isHost, true);
  assert.equal(session.getView().error, null);

  const na = reload();
  await na.restore(null);
  assert.equal(stand(na).players[0].timeline.length, 1);

  await na.leave();
  const lobby = reload();
  await lobby.restore(null);
  assert.equal(lobby.getView().mode, null);
});

test('een opgeruimde kamer brengt je met uitleg terug naar de lobby', async () => {
  const { server, gasten: [a] } = await tafel('Ada');
  server.rooms.delete('ABCD');
  await a.session.refresh();
  assert.equal(a.session.getView().mode, null);
  assert.equal(a.session.getView().error?.kind, 'not-found');
});

test('scores van anderen komen ook binnen bij wie later (weer) binnenkomt', async () => {
  const { host, gasten: [a] } = await tafel('Ada');
  host.session.setScore({ marked: 5, bingos: 1 });
  await settle();
  const herladen = a.reload();
  await herladen.restore(null);
  await settle();
  assert.deepEqual(herladen.getView().liveScores[host.session.getView().myPlayerId!], { marked: 5, bingos: 1 });
});
