const { randomInt } = require('node:crypto');

const QUESTION_COUNT = 50;
const FORM_SEEDS = [
  0x9e3779b9,
  0x243f6a88,
  0xb7e15162,
  0x8aed2a6b,
  0xc6ef3720,
  0xa54ff53a
];

function hashSubject(subject) {
  let hash = 2166136261;
  for (const character of subject) {
    hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  }
  return hash >>> 0;
}

function seededShuffle(items, seed) {
  const result = [...items];
  let state = seed >>> 0;
  const next = () => {
    state = state + 0x6d2b79f5 | 0;
    let value = state;
    value = Math.imul(value ^ value >>> 15, value | 1);
    value ^= value + Math.imul(value ^ value >>> 7, value | 61);
    return ((value ^ value >>> 14) >>> 0) / 4294967296;
  };
  for (let index = result.length - 1; index > 0; index--) {
    const swap = Math.floor(next() * (index + 1));
    [result[index], result[swap]] = [result[swap], result[index]];
  }
  return result;
}

function shuffle(items) {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index--) {
    const swap = randomInt(index + 1);
    [result[index], result[swap]] = [result[swap], result[index]];
  }
  return result;
}

function buildExamForms(subject, bank) {
  // Keep the question pool fixed; the six exam forms differ only by question order.
  const sharedQuestions = [...bank.keys()].slice(0, QUESTION_COUNT);
  const subjectSeed = hashSubject(subject);
  return FORM_SEEDS.map(seed => seededShuffle(sharedQuestions, subjectSeed ^ seed));
}

function createExamPaper(subject, bank) {
  const forms = buildExamForms(subject, bank);
  const form = forms[randomInt(forms.length)];
  return form.map(id => ({ id, order: shuffle([0, 1, 2, 3]) }));
}

module.exports = { EXAM_FORM_COUNT: FORM_SEEDS.length, buildExamForms, createExamPaper };
