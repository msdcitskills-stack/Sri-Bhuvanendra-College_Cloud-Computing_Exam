import test from 'node:test';
import assert from 'node:assert/strict';
import fintechBank from '../ftc101-questions.json' with { type: 'json' };

test('FTC-101 bank has 100 four-option questions with answer keys', () => {
  assert.equal(fintechBank.length, 100);
  assert.equal(new Set(fintechBank.map(question => question.q)).size, 100);
  for (const question of fintechBank) {
    assert.equal(typeof question.q, 'string');
    assert.equal(question.o.length, 4);
    assert.equal(new Set(question.o).size, 4);
    assert.ok(question.o.every(option => typeof option === 'string' && option.length > 0));
    assert.ok(Number.isInteger(question.a) && question.a >= 0 && question.a < 4);
  }
});
