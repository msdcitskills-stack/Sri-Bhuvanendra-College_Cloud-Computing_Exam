import { createClient } from '@tursodatabase/serverless/compat';
import { createApiHandler } from '../lib/api-handler.mjs';
import { createTursoStore } from '../lib/turso-store.mjs';
import subjectsModule from '../lib/subjects.js';

const { SUBJECTS } = subjectsModule;
let store;

async function getStore() {
  const url = process.env.TURSO_DATABASE_URL;
  const authToken = process.env.TURSO_AUTH_TOKEN;
  if (!url || !authToken) {
    const cause = new Error('TURSO_DATABASE_URL and TURSO_AUTH_TOKEN are required.');
    cause.code = 'MISSING_TURSO_CONFIG';
    throw cause;
  }
  if (!store) {
    const client = createClient({ url, authToken });
    store = createTursoStore(client);
  }
  return store;
}

const handle = createApiHandler({ getStore, subjects: SUBJECTS });

export default {
  fetch(request) {
    return handle(request);
  }
};
