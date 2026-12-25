import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeServer, settle } from './fakeServer.ts';
import { deviceSecrets } from '../src/utils/gameStorage.ts';
import { newPlayerSecret } from '../src/utils/roomApi.ts';
import { describeRoomError } from '../src/utils/roomSession.ts';
import { createInitialState, createPlayer, drawCard, type ClassicGameState } from '../src/utils/classicGame.ts';
import type { Versioned } from '../src/utils/syncedState.ts';

const start = (id: string) => createInitialState([createPlayer(id, 'Host', true)]);

async function kamer() {
  const server = createFakeServer();
  const host = server.createPhone();
  assert.equal(await host.session.openRoom('ABCDEF', 'classic', 'Host', start), true);
  const gast = server.createPhone();
  assert.equal(await gast.session.joinRoom('ABCDEF', 'Bo'), true);
  await settle();
  return { server, host, gast };
}

test('feest-4: een ander toestel kan de naam van een speler of de host niet overnemen', async () => {
  const { server, host } = await kamer();
  const voor = structuredClone(server.rooms.get('ABCDEF'));

  for (const naam of ['Host', ' host ', 'BO']) {
    const vreemde = server.createPhone();
    assert.equal(await vreemde.session.joinRoom('ABCDEF', naam), false, naam);
    const view = vreemde.session.getView();
    assert.equal(view.error?.kind, 'name-taken');
    assert.equal(view.mode, null);
    assert.match(describeRoomError(view.error, 'nl')!, /Kies een andere naam/);
    assert.match(describeRoomError(view.error, 'en')!, /Choose another name/);
    // Een geheim dat nergens bij hoort blijft niet liggen
    assert.equal(vreemde.secretCount(), 0);
    // Met een vrije naam lukt het daarna gewoon
    assert.equal(await vreemde.session.joinRoom('ABCDEF', 'Cas'), true);
    assert.equal(vreemde.session.getView().isHost, false);
    await vreemde.session.leave();
  }
  await settle();
  assert.deepEqual(server.rooms.get('ABCDEF'), voor);
  assert.equal(host.session.getView().isHost, true);
});

test('feest-4: opslaan en verlaten kan alleen met het geheim van die speler', async () => {
  const { server, host, gast } = await kamer();
  const hostId = host.session.getView().myPlayerId!;
  const voor = structuredClone(server.rooms.get('ABCDEF'));
  const rev = voor!.state.rev as number;

  for (const p_secret of [undefined, newPlayerSecret()]) {
    const { data } = await gast.client.rpc('save_room_state', {
      p_code: 'ABCDEF', p_player: hostId, p_secret, p_expected_rev: rev, p_state: { rev: rev + 1 },
    });
    assert.equal(data, null);
    await gast.client.rpc('leave_room', { p_code: 'ABCDEF', p_player: hostId, p_secret });
  }
  assert.deepEqual(server.rooms.get('ABCDEF'), voor);

  // De host zelf kan het wel
  host.session.update((s => drawCard(s as unknown as ClassicGameState, { id: 't', title: 'x', artist: 'y', year: 1990 })) as (s: Versioned) => Versioned);
  await settle();
  assert.equal(server.rooms.get('ABCDEF')!.state.rev, rev + 1);
});

test('feest-4: het geheim komt niet in de kamer, de stand of het scherm terecht', async () => {
  const { server, host, gast } = await kamer();
  // Meekijken met een eigen zet van de gast: daar hoort het geheim in te zitten
  let geheim = '';
  const echt = gast.client.rpc;
  gast.client.rpc = (fn, args) => {
    geheim ||= String(args.p_secret ?? '');
    return echt(fn, args);
  };
  gast.session.update(s => ({ ...s }));
  await settle();
  assert.match(geheim, /^[0-9a-f]{32}$/);
  const overal = JSON.stringify([server.rooms.get('ABCDEF'), host.session.getView(), gast.session.getView()]);
  assert.equal(overal.includes(geheim), false);
});

test('feest-4: valt het antwoord op meedoen weg, dan kan hetzelfde toestel alsnog binnenkomen', async () => {
  const { server } = await kamer();
  const { session, phone } = server.createPhone();
  phone.loseNextAnswer = true;
  assert.equal(await session.joinRoom('ABCDEF', 'Dex'), false);
  assert.equal(session.getView().error?.kind, 'offline');
  assert.equal(await session.joinRoom('ABCDEF', 'Dex'), true);
  assert.equal(server.rooms.get('ABCDEF')!.players.filter(p => p.name === 'Dex').length, 1);
});

test('feest-4: na herladen en na het verlaten klopt het geheim nog', async () => {
  const { server, gast } = await kamer();
  const terug = gast.reload();
  await terug.restore('ABCDEF');
  await settle();
  const rev = server.rooms.get('ABCDEF')!.state.rev as number;
  terug.update(s => ({ ...s }));
  await settle();
  assert.equal(server.rooms.get('ABCDEF')!.state.rev, rev + 1);

  await terug.leave();
  assert.deepEqual(server.rooms.get('ABCDEF')!.players.map(p => p.name), ['Host']);
  assert.equal(gast.secretCount(), 0);
  // De naam is nu vrij, ook voor een ander
  assert.equal(await server.createPhone().session.joinRoom('ABCDEF', 'Bo'), true);
});

test('feest-4: de opslag op het toestel bewaart per kamer en naam en gooit oude weg', () => {
  const data = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { value: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } }, configurable: true });

  deviceSecrets.save('ABCDEF', ' Bo ', 'een');
  deviceSecrets.save('GHJKLM', 'Bo', 'twee');
  assert.equal(deviceSecrets.load('ABCDEF', 'bo'), 'een');
  assert.equal(deviceSecrets.load('GHJKLM', 'BO'), 'twee');
  assert.equal(deviceSecrets.load('ABCDEF', 'Cas'), null);
  deviceSecrets.remove('ABCDEF', 'BO');
  assert.equal(deviceSecrets.load('ABCDEF', 'bo'), null);
  for (let i = 0; i < 60; i++) deviceSecrets.save('NPQRST', `speler ${i}`, String(i));
  assert.equal(deviceSecrets.load('GHJKLM', 'Bo'), null);
  assert.equal(deviceSecrets.load('NPQRST', 'speler 59'), '59');
  assert.equal(deviceSecrets.load('NPQRST', 'speler 10'), '10');
  assert.equal(deviceSecrets.load('NPQRST', 'speler 9'), null);
});
