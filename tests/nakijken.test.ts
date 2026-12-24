import test from 'node:test';
import assert from 'node:assert/strict';
import { checkAnswer } from '../src/utils/answerCheck.ts';
import { getCategoryByColor } from '../src/data/hitsterCategories.ts';

const track = { id: 't', title: 'Rolling in the Deep', artist: 'Adele', year: 2011 };

test('feest-21: de Engelse keuzeknoppen worden goed nagekeken', () => {
  const category = getCategoryByColor('sideA', 'pink');
  assert.equal(checkAnswer('from 2000', category, track, 'en').correct, true);
  assert.equal(checkAnswer('before 2000', category, track, 'en').correct, false);
  assert.equal(checkAnswer('from 2000', category, { ...track, year: 1984 }, 'en').correct, false);
  assert.equal(checkAnswer('vanaf 2000', category, track, 'nl').correct, true);
  assert.equal(checkAnswer('vóór 2000', category, track, 'nl').correct, false);
});
