import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createApiHandler } from '../lib/api-handler.mjs';
import { createTursoStore } from '../lib/turso-store.mjs';

const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');
const bank = require('../questions.json');

function createSqliteCompatibleClient(databasePath) {
  const database = new Database(databasePath);
  return {
    async execute(statement) {
      const sql = typeof statement === 'string' ? statement : statement.sql;
      const args = typeof statement === 'string' ? [] : statement.args || [];
      if (/^\s*CREATE TABLE/i.test(sql)) {
        database.exec(sql);
        return { rows: [], rowsAffected: 0 };
      }
      const query = database.prepare(sql);
      if (/^\s*SELECT/i.test(sql)) {
        return { rows: query.all(...args), rowsAffected: 0 };
      }
      return { rows: [], rowsAffected: query.run(...args).changes };
    },
    close() {
      database.close();
    }
  };
}

function post(handler, endpoint, body) {
  return handler(new Request(`https://example.test/api/index?endpoint=${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  }));
}

test('Turso-backed API routes support exam, admin edits, and exports', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'clc-turso-api-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const client = createSqliteCompatibleClient(path.join(directory, 'turso-test.sqlite'));
  const store = createTursoStore(client);
  let storeClosed = false;
  t.after(async () => {
    if (!storeClosed) await store.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const handler = createApiHandler({
    getStore: () => store,
    bank,
    env: () => ({
      ADMIN_PASS: 'turso-test-password',
      ADMIN_SECRET: 'a-test-secret-that-is-at-least-32-characters'
    })
  });

  const started = await post(handler, 'start', { name: 'Student', roll: 'T101', stream: 'BCA' });
  assert.equal(started.status, 200);
  const exam = await started.json();
  assert.equal(exam.questions.length, 50);
  assert.equal((await post(handler, 'start', { name: 'Duplicate', roll: 't 101', stream: 'BCA' })).status, 409);

  const blocked = await post(handler, 'submit', { token: exam.token, ans: { 0: 1 } });
  assert.equal(blocked.status, 400);
  assert.match((await blocked.json()).error, /remaining question/);

  const submission = await post(handler, 'submit', {
    token: exam.token,
    ans: Object.fromEntries(exam.questions.map((_, index) => [index, 0]))
  });
  assert.equal(submission.status, 200);
  assert.deepEqual(await submission.json(), { done: true });

  const raw = new Database(path.join(directory, 'turso-test.sqlite'), { readonly: true });
  const tokenHash = raw.prepare('SELECT token_hash FROM exam_sessions').get().token_hash;
  assert.match(tokenHash, /^[a-f0-9]{64}$/);
  assert.notEqual(tokenHash, exam.token);
  raw.close();

  const login = await post(handler, 'admin', { password: 'turso-test-password' });
  const { key } = await login.json();
  const rowsResponse = await handler(new Request('https://example.test/api/index?endpoint=rows', {
    headers: { Authorization: `Bearer ${key}` }
  }));
  const rows = await rowsResponse.json();
  assert.equal(rows[0].roll, 'T101');
  assert.equal(rows[0].answered, 50);

  const edited = await post(handler, 'admin/update', {
    key, roll: 'T101', name: 'Edited Student', newRoll: 'T102', stream: 'Cloud'
  });
  assert.equal(edited.status, 200);
  const workbook = await handler(new Request('https://example.test/api/index?endpoint=export', {
    headers: { Authorization: `Bearer ${key}` }
  }));
  assert.equal(workbook.status, 200);
  assert.equal(Buffer.from(await workbook.arrayBuffer()).subarray(0, 2).toString(), 'PK');

  const deleted = await post(handler, 'admin/delete', { key, roll: 'T102' });
  assert.equal(deleted.status, 200);
  const emptyRows = await handler(new Request('https://example.test/api/index?endpoint=rows', {
    headers: { Authorization: `Bearer ${key}` }
  }));
  assert.deepEqual(await emptyRows.json(), []);
  await store.close();
  storeClosed = true;
});

test('missing Turso configuration returns JSON instead of a hosting HTML error page', async () => {
  const handler = createApiHandler({
    getStore: async () => {
      const cause = new Error('Database is not configured.');
      cause.code = 'MISSING_TURSO_CONFIG';
      throw cause;
    },
    bank,
    env: () => ({})
  });
  const originalError = console.error;
  console.error = () => {};
  try {
    const response = await post(handler, 'start', { name: 'Student', roll: 'T201', stream: 'BCA' });
    assert.equal(response.status, 503);
    assert.match(response.headers.get('content-type'), /application\/json/);
    assert.match((await response.json()).error, /TURSO_DATABASE_URL/);
  } finally {
    console.error = originalError;
  }
});

test('export finalizes expired unattended exams even without a preceding results poll', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'clc-turso-expiry-'));
  const databasePath = path.join(directory, 'turso-test.sqlite');
  const client = createSqliteCompatibleClient(databasePath);
  const store = createTursoStore(client);
  let storeClosed = false;
  t.after(async () => {
    if (!storeClosed) await store.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const startedAt = 1_800_000_000_000;
  let currentTime = startedAt;
  const handler = createApiHandler({
    getStore: () => store,
    bank,
    now: () => currentTime,
    env: () => ({
      ADMIN_PASS: 'turso-test-password',
      ADMIN_SECRET: 'a-test-secret-that-is-at-least-32-characters'
    })
  });
  const started = await post(handler, 'start', { name: 'Student', roll: 'T301', stream: 'BCA' });
  const exam = await started.json();
  const login = await post(handler, 'admin', { password: 'turso-test-password' });
  const { key } = await login.json();

  currentTime += 90 * 60 * 1000 + 16_000;
  const exported = await handler(new Request('https://example.test/api/index?endpoint=export', {
    headers: { Authorization: `Bearer ${key}` }
  }));
  assert.equal(exported.status, 200);
  await store.close();
  storeClosed = true;

  const raw = new Database(databasePath, { readonly: true });
  const session = raw.prepare('SELECT ended_at, auto_submitted FROM exam_sessions WHERE token_hash IS NOT NULL').get();
  raw.close();
  assert.equal(session.ended_at, startedAt + 90 * 60 * 1000);
  assert.equal(session.auto_submitted, 1);
  assert.equal(exam.done, false);
});
