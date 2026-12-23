import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@tursodatabase/serverless/compat';
import { createTursoStore } from '../lib/turso-store.mjs';

const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');
require('dotenv').config({ path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../.env'), quiet: true });

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const url = process.env.TURSO_DATABASE_URL;
const authToken = process.env.TURSO_AUTH_TOKEN;

if (!url || !authToken) {
  console.error('Set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN in .env before importing local exams.');
  process.exitCode = 1;
} else {
  const sqlitePath = path.resolve(root, process.env.DB_PATH || 'exam.sqlite');
  let local;
  let store;
  try {
    local = new Database(sqlitePath, { readonly: true, fileMustExist: true });
    const records = local.prepare('SELECT * FROM exam_sessions ORDER BY started_at').all();
    store = createTursoStore(createClient({ url, authToken }));
    await store.ready();

    let imported = 0;
    let alreadyPresent = 0;
    for (const row of records) {
      const inserted = await store.createSession({
        rollKey: row.roll_key,
        token: row.token,
        name: row.name,
        roll: row.roll,
        stream: row.stream,
        start: Number(row.started_at),
        ans: JSON.parse(row.answers_json),
        paper: JSON.parse(row.paper_json),
        end: row.ended_at === null ? null : Number(row.ended_at),
        auto: Boolean(row.auto_submitted),
        score: row.score === null ? null : Number(row.score)
      });
      if (inserted) imported++;
      else alreadyPresent++;
    }
    console.log(`Import complete: ${imported} record(s) added; ${alreadyPresent} already existed.`);
  } catch (cause) {
    console.error('Could not import local SQLite records into Turso:', cause);
    process.exitCode = 1;
  } finally {
    if (local) local.close();
    if (store) await store.close();
  }
}
