import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import xlsxModule from '../xlsx.js';
import subjectsModule from './subjects.js';

const { createXlsx } = xlsxModule;
const { DEFAULT_SUBJECT, SUBJECTS, scopedRollKey } = subjectsModule;
const DURATION_MS = 60 * 60 * 1000;
const QUESTION_COUNT = 50;
const SUBMIT_GRACE_MS = 15 * 1000;
const jsonHeaders = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
const methods = {
  start: 'POST',
  resume: 'POST',
  save: 'POST',
  submit: 'POST',
  admin: 'POST',
  'admin/update': 'POST',
  'admin/delete': 'POST',
  rows: 'GET',
  export: 'GET'
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: jsonHeaders });
}

function error(message, status) {
  return json({ error: message }, status);
}

function readBody(request) {
  return request.text().then(raw => {
    if (Buffer.byteLength(raw, 'utf8') > 20_000) return error('Request body is too large.', 413);
    try {
      const body = JSON.parse(raw);
      return body && typeof body === 'object' && !Array.isArray(body)
        ? body
        : error('Request body must be a JSON object.', 400);
    } catch {
      return error('Request body must be valid JSON.', 400);
    }
  }, () => error('Request body could not be read.', 400));
}

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

function shuffle(items) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function safeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && timingSafeEqual(a, b);
}

function adminConfig(env) {
  const password = env.ADMIN_PASS;
  const secret = env.ADMIN_SECRET;
  if (!password || !secret) {
    return { error: 'Admin access is not configured. Set ADMIN_PASS and ADMIN_SECRET in Vercel environment variables.' };
  }
  if (password.length < 12 || secret.length < 32) {
    return { error: 'Set ADMIN_PASS to at least 12 characters and ADMIN_SECRET to at least 32 characters.' };
  }
  return { password, secret };
}

function signAdmin(secret, now) {
  const payload = Buffer.from(JSON.stringify({
    role: 'admin',
    exp: Math.floor(now / 1000) + 8 * 60 * 60
  })).toString('base64url');
  const signature = createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

function isAdmin(token, secret, now) {
  if (!token || !secret) return false;
  const [payload, signature, extra] = token.split('.');
  if (!payload || !signature || extra) return false;
  const expected = createHmac('sha256', secret).update(payload).digest();
  const supplied = Buffer.from(signature, 'base64url');
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return false;
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return claims.role === 'admin' && Number.isInteger(claims.exp) && claims.exp > Math.floor(now / 1000);
  } catch {
    return false;
  }
}

function cleanAnswers(incoming, paper) {
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) return {};
  const clean = {};
  for (const [index, answer] of Object.entries(incoming)) {
    if (/^(0|[1-9]\d*)$/.test(index) && Number(index) < paper.length &&
        Number.isInteger(answer) && answer >= 0 && answer <= 3) {
      clean[index] = answer;
    }
  }
  return clean;
}

function answeredCount(answers, count) {
  let answered = 0;
  for (let i = 0; i < count; i++) {
    if (Number.isInteger(answers[i]) && answers[i] >= 0 && answers[i] <= 3) answered++;
  }
  return answered;
}

function scoreSession(session, subjects) {
  const bank = subjects[session.subject || DEFAULT_SUBJECT].bank;
  return session.paper.reduce((score, question, index) =>
    score + (question.order[session.ans[index]] === (bank[question.id].a ?? 0) ? 1 : 0), 0);
}

function paperResponse(session, subjects, now) {
  const subject = session.subject || DEFAULT_SUBJECT;
  const bank = subjects[subject].bank;
  return {
    token: session.token,
    name: session.name,
    roll: session.roll,
    subject,
    done: !!session.end,
    left: Math.max(0, session.start + DURATION_MS - now),
    ans: session.ans,
    questions: session.end ? [] : session.paper.map(item => ({
      q: bank[item.id].q,
      o: item.order.map(index => bank[item.id].o[index])
    }))
  };
}

function formattedTime(timestamp) {
  return timestamp ? new Date(timestamp).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : '';
}

function rowsFrom(sessions, subjects) {
  return sessions.map(session => ({
    name: session.name,
    roll: session.roll,
    stream: session.stream,
    subject: session.subject || DEFAULT_SUBJECT,
    subjectName: subjects[session.subject || DEFAULT_SUBJECT].label,
    status: session.end ? (session.auto ? 'Time up' : 'Submitted') : 'In progress',
    answered: Object.keys(session.ans).length,
    score: session.end ? session.score : '',
    started: formattedTime(session.start),
    submitted: formattedTime(session.end),
    minutes: session.end ? +((session.end - session.start) / 60000).toFixed(1) : ''
  }));
}

async function sessionsWithExpiredExamsFinalized(store, currentTime, subjects, subject) {
  const allSessions = await store.listSessions();
  const sessions = subject === undefined
    ? allSessions
    : allSessions.filter(session => (session.subject || DEFAULT_SUBJECT) === subject);
  for (const session of sessions) {
    if (!session.end && currentTime > session.start + DURATION_MS + SUBMIT_GRACE_MS) {
      session.end = session.start + DURATION_MS;
      session.auto = true;
      session.score = scoreSession(session, subjects);
      if (!await store.saveSession(session)) {
        return error('A student record changed while loading results. Refresh and try again.', 409);
      }
    }
  }
  return sessions;
}

function bearerToken(request) {
  const match = /^Bearer\s+(.+)$/i.exec(request.headers.get('authorization') || '');
  return match ? match[1] : '';
}

export function createApiHandler({ getStore, bank, subjects = SUBJECTS, env = () => process.env, now = Date.now }) {
  const catalog = bank
    ? { ...subjects, [DEFAULT_SUBJECT]: { ...subjects[DEFAULT_SUBJECT], bank } }
    : subjects;
  return async function handle(request) {
    const url = new URL(request.url);
    const endpoint = url.searchParams.get('endpoint') || url.pathname.replace(/^\/api\/?/, '');
    if (!methods[endpoint]) return error('Not found.', 404);
    if (request.method !== methods[endpoint]) return error('Method not allowed.', 405);

    try {
      const store = await getStore();
      await store.ready();
      const currentTime = now();

      if (endpoint === 'start') {
        const body = await readBody(request);
        if (body instanceof Response) return body;
        const subject = body.subject === undefined ? DEFAULT_SUBJECT : body.subject;
        if (typeof subject !== 'string' || !Object.prototype.hasOwnProperty.call(catalog, subject)) {
          return error('Select a valid exam subject.', 400);
        }
        const name = String(body.name || '').trim().slice(0, 60);
        const roll = String(body.roll || '').trim().slice(0, 30);
        const stream = String(body.stream || '').trim().slice(0, 40);
        if (!name || !roll || !stream) return error('Fill in all three fields.', 400);
        const session = {
          token: randomBytes(32).toString('base64url'),
          name,
          roll,
          stream,
          subject,
          rollKey: scopedRollKey(subject, roll),
          start: currentTime,
          ans: {},
          paper: shuffle([...catalog[subject].bank.keys()]).slice(0, QUESTION_COUNT)
            .map(id => ({ id, order: shuffle([0, 1, 2, 3]) }))
        };
        if (!await store.createSession(session)) {
          return error('This roll number has already started the exam. Ask your invigilator.', 409);
        }
        return json(paperResponse(session, catalog, currentTime));
      }

      if (endpoint === 'resume' || endpoint === 'save' || endpoint === 'submit') {
        const body = await readBody(request);
        if (body instanceof Response) return body;
        const token = String(body.token || '');
        if (!token || token.length > 200) return error('Session not found.', 404);
        const session = await store.getByToken(token);
        if (!session) return error('Session not found.', 404);
        session.token = token;
        const deadline = session.start + DURATION_MS;
        const late = currentTime > deadline + SUBMIT_GRACE_MS;
        const expired = currentTime >= deadline;

        if (endpoint === 'resume') {
          if (!session.end && late) {
            session.end = Math.min(currentTime, deadline);
            session.auto = true;
            session.score = scoreSession(session, catalog);
            if (!await store.saveSession(session)) return error('Session not found.', 404);
          }
          return json(paperResponse(session, catalog, currentTime));
        }

        if (session.end) return json({ done: true });
        const incoming = late ? {} : cleanAnswers(body.ans, session.paper);
        if (!late) session.ans = { ...session.ans, ...incoming };
        const unanswered = session.paper.length - answeredCount(session.ans, session.paper.length);
        if (endpoint === 'submit' && !expired && !late && unanswered > 0) {
          if (!await store.saveSession(session)) return error('Session not found.', 404);
          return error(`Answer all ${unanswered} remaining question${unanswered === 1 ? '' : 's'} before submitting.`, 400);
        }
        if (late || endpoint === 'submit' || expired) {
          session.end = Math.min(currentTime, deadline);
          session.auto = late || expired;
          session.score = scoreSession(session, catalog);
        }
        if (!await store.saveSession(session)) return error('Session not found.', 404);
        return json({ done: !!session.end });
      }

      if (endpoint === 'admin') {
        const body = await readBody(request);
        if (body instanceof Response) return body;
        const config = adminConfig(env());
        if (config.error) return error(config.error, 503);
        if (!safeEqual(String(body.password || ''), config.password)) return error('Wrong password.', 401);
        return json({ key: signAdmin(config.secret, currentTime) });
      }

      const config = adminConfig(env());
      if (config.error) return error(config.error, 503);
      let body = {};
      if (endpoint === 'admin/update' || endpoint === 'admin/delete') {
        body = await readBody(request);
        if (body instanceof Response) return body;
      }
      const key = bearerToken(request) || String(body.key || '');
      if (!isAdmin(key, config.secret, currentTime)) return error('Log in again.', 401);

      if (endpoint === 'rows') {
        const sessions = await sessionsWithExpiredExamsFinalized(store, currentTime, catalog);
        if (sessions instanceof Response) return sessions;
        return json(rowsFrom(sessions, catalog));
      }

      if (endpoint === 'export') {
        const subject = url.searchParams.get('subject');
        if (subject !== null && !Object.prototype.hasOwnProperty.call(catalog, subject)) {
          return error('Select a valid exam subject.', 400);
        }
        const sessions = await sessionsWithExpiredExamsFinalized(
          store, currentTime, catalog, subject === null ? undefined : subject
        );
        if (sessions instanceof Response) return sessions;
        const filename = subject === null ? 'exam-results.xlsx' : `${subject.toLowerCase()}-exam-results.xlsx`;
        return new Response(createXlsx(rowsFrom(sessions, catalog)), {
          headers: {
            'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'Content-Disposition': `attachment; filename="${filename}"`,
            'Cache-Control': 'no-store'
          }
        });
      }

      const subject = body.subject === undefined ? DEFAULT_SUBJECT : body.subject;
      if (typeof subject !== 'string' || !Object.prototype.hasOwnProperty.call(catalog, subject)) {
        return error('Select a valid exam subject.', 400);
      }
      const roll = String(body.roll || '').trim();
      const student = roll ? await store.getByRollKey(scopedRollKey(subject, roll)) : null;
      if (!student || student.roll !== roll) {
        return error('Student record not found. Refresh the admin page and try again.', 404);
      }
      if (endpoint === 'admin/delete') {
        if (!await store.deleteStudent(student.rollKey)) return error('Student record not found.', 404);
        return json({ ok: true });
      }
      const name = String(body.name || '').trim();
      const newRoll = String(body.newRoll || '').trim();
      const stream = String(body.stream || '').trim();
      if (!name || !newRoll || !stream || name.length > 60 || newRoll.length > 30 || stream.length > 40) {
        return error('Enter a name, roll number (up to 30 characters), and stream (up to 40 characters).', 400);
      }
      try {
        if (!await store.updateStudent(student.rollKey, {
          name, roll: newRoll, newKey: scopedRollKey(subject, newRoll), stream
        })) return error('Student record not found. Refresh the admin page and try again.', 404);
      } catch (cause) {
        if (['SQLITE_CONSTRAINT_PRIMARYKEY', 'SQLITE_CONSTRAINT_UNIQUE'].includes(cause.code) ||
            /UNIQUE constraint failed|PRIMARY KEY constraint failed/i.test(cause.message || '')) {
          return error('That roll number already belongs to another student.', 409);
        }
        throw cause;
      }
      return json({ ok: true });
    } catch (cause) {
      console.error('Vercel exam API request failed:', cause);
      const message = cause?.code === 'MISSING_TURSO_CONFIG'
        ? 'The database is not configured. Set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN in Vercel environment variables.'
        : 'The exam service could not complete this request. Check the Vercel function logs and Turso configuration.';
      return error(message, cause?.code === 'MISSING_TURSO_CONFIG' ? 503 : 500);
    }
  };
}
