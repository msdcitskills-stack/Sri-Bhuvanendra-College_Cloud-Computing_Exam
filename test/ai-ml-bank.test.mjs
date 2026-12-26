import test from 'node:test';
import assert from 'node:assert/strict';
import aiMlBank from '../ai-ml-questions.json' with { type: 'json' };

test('AI/ML bank has 100 four-option questions with answer keys', () => {
  assert.equal(aiMlBank.length, 100);
  assert.equal(new Set(aiMlBank.map(question => question.q)).size, 100);
  for (const question of aiMlBank) {
    assert.equal(typeof question.q, 'string');
    assert.equal(question.o.length, 4);
    assert.equal(new Set(question.o).size, 4);
    assert.ok(question.o.every(option => typeof option === 'string' && option.length > 0));
    assert.ok(Number.isInteger(question.a) && question.a >= 0 && question.a < 4);
  }
});
