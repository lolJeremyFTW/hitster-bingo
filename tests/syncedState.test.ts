import test from 'node:test';
import assert from 'node:assert/strict';
import { createSyncedState, type SaveResult } from '../src/utils/syncedState.ts';

interface Bord { rev: number; zetten: string[] }

const zet = (naam: string) => (prev: Bord): Bord =>
  prev.zetten.includes(naam) ? prev : { ...prev, zetten: [...prev.zetten, naam] };

test('een zet is meteen zichtbaar en gaat met de verwachte revisie naar de server', async () => {
  const geschreven: { verwacht: number; stand: Bord }[] = [];
  const s = createSyncedState<Bord>(async (verwacht, stand) => {
    geschreven.push({ verwacht, stand });
    return { status: 'saved' };
  }, () => {});
  s.reset({ rev: 4, zetten: [] });
  s.update(zet('a'));
  assert.deepEqual(s.view()?.zetten, ['a']);
  await s.flush();
  await new Promise(r => setImmediate(r));
  assert.deepEqual(geschreven, [{ verwacht: 4, stand: { rev: 5, zetten: ['a'] } }]);
  assert.equal(s.hasPending(), false);
});

test('is iemand anders voor, dan komt de eigen zet daar bovenop', async () => {
  let server: Bord = { rev: 11, zetten: ['ander'] };
  const s = createSyncedState<Bord>(async (verwacht, stand): Promise<SaveResult<Bord>> => {
    if (server.rev !== verwacht) return { status: 'conflict', current: server };
    server = stand;
    return { status: 'saved' };
  }, () => {});
  s.reset({ rev: 10, zetten: [] });
  s.update(zet('ik'));
  await new Promise(r => setImmediate(r));
  assert.deepEqual(server, { rev: 12, zetten: ['ander', 'ik'] });
  assert.deepEqual(s.view(), server);
});

test('een zet die niet aankwam blijft staan en gaat bij de volgende poging mee', async () => {
  let online = false;
  let server: Bord = { rev: 0, zetten: [] };
  const s = createSyncedState<Bord>(async (_verwacht, stand): Promise<SaveResult<Bord>> => {
    if (!online) return { status: 'failed' };
    server = stand;
    return { status: 'saved' };
  }, () => {});
  s.reset({ rev: 0, zetten: [] });
  s.update(zet('a'));
  s.update(zet('b'));
  await new Promise(r => setImmediate(r));
  assert.equal(s.hasPending(), true);
  online = true;
  await s.flush();
  assert.deepEqual(server, { rev: 2, zetten: ['a', 'b'] });
});

test('een antwoord uit een vorige partij verandert de nieuwe niet', async () => {
  let antwoord: (r: SaveResult<Bord>) => void = () => {};
  const s = createSyncedState<Bord>(() => new Promise(r => { antwoord = r; }), () => {});
  s.reset({ rev: 50, zetten: [] });
  s.update(zet('oud'));
  s.reset({ rev: 0, zetten: [] });
  antwoord({ status: 'conflict', current: { rev: 60, zetten: ['van de oude partij'] } });
  await new Promise(r => setImmediate(r));
  assert.deepEqual(s.view(), { rev: 0, zetten: [] });
  s.receive({ rev: 1, zetten: ['nieuw'] });
  assert.deepEqual(s.view()?.zetten, ['nieuw']);
});
