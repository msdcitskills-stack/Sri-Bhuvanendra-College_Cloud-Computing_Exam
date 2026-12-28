import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { SUBJECTS } = require('../lib/subjects.js');
const { EXAM_FORM_COUNT, buildExamForms, createExamPaper } = require('../lib/exam-sets.js');

for (const [subject, { bank }] of Object.entries(SUBJECTS)) {
  test(`${subject} has six distinct orders for the same 50 questions`, () => {
    const forms = buildExamForms(subject, bank);
    const sharedQuestions = [...bank.keys()].slice(0, 50);

    assert.equal(forms.length, EXAM_FORM_COUNT);
    assert.ok(forms.every(form => form.length === 50));
    assert.ok(forms.every(form => new Set(form).size === 50));
    assert.ok(forms.every(form => {
      const sorted = [...form].sort((left, right) => left - right);
      return sorted.every((questionId, index) => questionId === sharedQuestions[index]);
    }));
    assert.equal(new Set(forms.map(form => form.join(','))).size, EXAM_FORM_COUNT);
  });

  test(`${subject} randomly selected papers preserve the answer option mapping`, () => {
    const forms = buildExamForms(subject, bank);
    const paper = createExamPaper(subject, bank);

    assert.equal(paper.length, 50);
    assert.ok(forms.some(form => form.join(',') === paper.map(question => question.id).join(',')));
    assert.ok(paper.every(question => {
      const order = [...question.order].sort((left, right) => left - right);
      return order.join(',') === '0,1,2,3';
    }));
  });
}
