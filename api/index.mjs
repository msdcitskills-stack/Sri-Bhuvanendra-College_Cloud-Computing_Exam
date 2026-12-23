import { createRequire } from 'node:module';
import { neon } from '@neondatabase/serverless';
import { createExamApi } from '../lib/exam-api.mjs';
import { createNeonStore } from '../lib/neon-store.mjs';

const require = createRequire(import.meta.url);
const bank = require('../questions.json');
let store;

async function getStore() {
  if (!process.env.DATABASE_URL) {
    const cause = new Error('DATABASE_URL is required.');
    cause.code = 'MISSING_DATABASE_URL';
    throw cause;
  }
  if (!store) store = createNeonStore(neon(process.env.DATABASE_URL));
  return store;
}

const handle = createExamApi({ getStore, bank });

export default {
  fetch(request) {
    return handle(request);
  }
};
