import test from 'node:test';
import assert from 'node:assert/strict';
import { createExamApi } from '../lib/exam-api.mjs';

const bank = Array.from({ length: 60 }, (_, i) => ({
  q: `Question ${i + 1}`,
  o: ['Correct', 'Wrong one', 'Wrong two', 'Wrong three']
}));
const ADMIN_PASS = 'test-admin-password';
const ADMIN_SECRET = 'test-admin-secret-with-more-than-thirty-two-characters';

function createHarness() {
  let time = 1_800_000_000_000;
  const sessions = new Map();
  const store = {
    async ready() {},
    async createSession(session) {
      if ([...sessions.values()].some(item => item.rollKey === session.rollKey)) return false;
      sessions.set(session.tokenHash, { ...session, submittedAt: null, autoSubmitted: false, score: null });
      return true;
    },
    async getSession(hash) {
      const session = sessions.get(hash);
      return session ? { ...session, answers: { ...session.answers } } : null;
    },
    async getByRollKey(key) {
      const session = [...sessions.values()].find(item => item.rollKey === key);
      return session ? { ...session } : null;
    },
    async saveAnswers(hash, answers) {
      const session = sessions.get(hash);
      if (session && !session.submittedAt) Object.assign(session.answers, answers);
    },
    async finishSession(hash, submittedAt, autoSubmitted, score) {
      const session = sessions.get(hash);
      if (session && !session.submittedAt) Object.assign(session, { submittedAt, autoSubmitted, score });
    },
    async listSessions() {
      return [...sessions.values()].map(session => ({ ...session }));
    },
    async updateSession(oldKey, changes) {
      const session = [...sessions.values()].find(item => item.rollKey === oldKey);
      if (!session) return false;
      if ([...sessions.values()].some(item => item.rollKey === changes.rollKey && item !== session)) {
        const error = new Error('duplicate key');
        error.code = '23505';
        throw error;
      }
      Object.assign(session, changes);
      return true;
    },
    async deleteSession(key) {
      const entry = [...sessions.entries()].find(([, session]) => session.rollKey === key);
      return entry ? sessions.delete(entry[0]) : false;
    }
  };
  const handle = createExamApi({
    getStore: async () => store,
    bank,
    env: () => ({ ADMIN_PASS, ADMIN_SECRET }),
    now: () => time
  });
  return {
    handle,
    sessions,
    advance(ms) { time += ms; }
  };
}

async function post(handle, endpoint, body = {}) {
  return handle(new Request(`https://example.test/api/index?endpoint=${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  }));
}

test('students cannot manually submit until all 50 answers are saved', async () => {
  const { handle } = createHarness();
  const started = await post(handle, 'start', { name: 'A Student', roll: 'C101', stream: 'BCA' });
  assert.equal(started.status, 200);
  const exam = await started.json();
  assert.equal(exam.questions.length, 50);
  const fullAnswers = Object.fromEntries(exam.questions.map((question, index) =>
    [index, question.o.indexOf('Correct')]));

  const partial = { ...fullAnswers };
  delete partial[49];
  const rejected = await post(handle, 'submit', { token: exam.token, ans: partial });
  assert.equal(rejected.status, 400);
  assert.match((await rejected.json()).error, /1 remaining question/);

  const submitted = await post(handle, 'submit', { token: exam.token, ans: fullAnswers });
  assert.deepEqual(await submitted.json(), { done: true });
  const resumed = await post(handle, 'resume', { token: exam.token });
  assert.equal((await resumed.json()).done, true);

  const key = (await (await post(handle, 'admin', { password: ADMIN_PASS })).json()).key;
  const rows = await handle(new Request('https://example.test/api/index?endpoint=rows', {
    headers: { Authorization: `Bearer ${key}` }
  }));
  assert.equal((await rows.json())[0].score, 50);
});

test('admin can poll, edit, export, and delete student records', async () => {
  const { handle } = createHarness();
  const exam = await (await post(handle, 'start', { name: 'A Student', roll: 'C101', stream: 'BCA' })).json();
  const login = await post(handle, 'admin', { password: ADMIN_PASS });
  const { key } = await login.json();
  const get = (endpoint) => handle(new Request(`https://example.test/api/index?endpoint=${endpoint}`, {
    headers: { Authorization: `Bearer ${key}` }
  }));

  const rows = await get('rows');
  assert.equal((await rows.json())[0].roll, 'C101');

  const updated = await post(handle, 'admin/update', {
    key, roll: 'C101', name: 'Updated Student', newRoll: 'C102', stream: 'Cloud'
  });
  assert.equal(updated.status, 200);
  assert.equal((await (await get('rows')).json())[0].roll, 'C102');

  const workbook = await get('export');
  assert.equal(workbook.status, 200);
  assert.match(workbook.headers.get('content-type'), /spreadsheetml/);
  assert.equal(Buffer.from(await workbook.arrayBuffer()).subarray(0, 2).toString(), 'PK');

  const deleted = await post(handle, 'admin/delete', { key, roll: 'C102' });
  assert.equal(deleted.status, 200);
  assert.deepEqual(await (await get('rows')).json(), []);
  assert.equal(exam.questions.length, 50);
});

test('expired sessions are finalized as automatic submissions in admin polling', async () => {
  const { handle, advance } = createHarness();
  const exam = await (await post(handle, 'start', { name: 'A Student', roll: 'C101', stream: 'BCA' })).json();
  const key = (await (await post(handle, 'admin', { password: ADMIN_PASS })).json()).key;
  advance(90 * 60 * 1000 + 16 * 1000);
  const rows = await handle(new Request('https://example.test/api/index?endpoint=rows', {
    headers: { Authorization: `Bearer ${key}` }
  }));
  const [student] = await rows.json();
  assert.equal(student.status, 'Time up');
  assert.equal(student.score, 0);
  assert.equal((await (await post(handle, 'resume', { token: exam.token })).json()).done, true);
});
