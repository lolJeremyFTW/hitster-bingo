import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MAX_ROOM_CODE_LENGTH, randomRoomCode } from '../src/utils/roomApi.ts';
import { createFakeServer } from './fakeServer.ts';
import { createInitialState, createPlayer } from '../src/utils/classicGame.ts';

const start = (id: string) => createInitialState([createPlayer(id, 'Host', true)]);

test('feest-4: een nieuwe kamercode heeft 6 tekens en past in de database', () => {
  const sql = readFileSync(new URL('../supabase/migrations/002_kamers_dicht.sql', import.meta.url), 'utf8');
  const [, chars, min, max] = sql.match(/p_code !~ '\^(\[[^\]]+\])\{(\d),(\d)\}\$'/)!;
  assert.equal(MAX_ROOM_CODE_LENGTH, Number(max));
  assert.ok(Number(min) <= 4, 'codes van 4 tekens blijven geldig');

  const allowed = new RegExp(`^${chars}{6}$`);
  for (let i = 0; i < 1000; i++) assert.match(randomRoomCode(), allowed);
});

test('feest-4: kamercodes komen uit crypto en elk teken is even waarschijnlijk', t => {
  // Alle 256 bytewaarden precies drie keer langs laten komen (768 = 128 codes)
  let next = 0;
  t.mock.method(crypto, 'getRandomValues', (bytes: Uint8Array) => {
    for (let i = 0; i < bytes.length; i++) bytes[i] = next++ % 256;
    return bytes;
  });
  t.mock.method(Math, 'random', () => { throw new Error('Math.random is te voorspellen'); });

  const count = new Map<string, number>();
  while (next < 768) for (const char of randomRoomCode()) count.set(char, (count.get(char) ?? 0) + 1);
  assert.equal(next, 768);
  assert.deepEqual([...new Set(count.values())], [768 / count.size]);
});

test('feest-4: meedoen lukt met een nieuwe code en met een oude van 4 tekens', async () => {
  const server = createFakeServer();
  for (const code of ['ABCD', randomRoomCode()]) {
    assert.equal(await server.createPhone().session.openRoom(code, 'classic', 'Host', start), true);
    const guest = server.createPhone();
    assert.equal(await guest.session.joinRoom(code, 'Bo'), true);
    assert.equal(guest.session.getView().roomCode, code);
  }
});

test('feest-4: is de code bezet, dan krijgt de kamer een andere van 6 tekens', async () => {
  const server = createFakeServer();
  assert.equal(await server.createPhone().session.openRoom('ABCD', 'classic', 'Host', start), true);
  const other = server.createPhone();
  assert.equal(await other.session.openRoom('ABCD', 'classic', 'Host', start), true);
  assert.match(other.session.getView().roomCode!, /^[A-Z0-9]{6}$/);
});
