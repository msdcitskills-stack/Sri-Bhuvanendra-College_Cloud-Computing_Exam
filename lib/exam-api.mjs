import { createHmac, createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import xlsxModule from '../xlsx.js';

const { createXlsx } = xlsxModule;
const DURATION_MS = 90 * 60 * 1000;
const QUESTION_COUNT = 50;
const SUBMIT_GRACE_MS = 15 * 1000;
const jsonHeaders = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: jsonHeaders });
}

function error(message, status) {
  return json({ error: message }, status);
}

function shuffle(items) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function rollKey(roll) {
  return `r:${roll.toUpperCase().replace(/\s/g, '')}`;
}

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

function safeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && timingSafeEqual(a, b);
}

function signAdmin(secret, now) {
  const payload = Buffer.from(JSON.stringify({ role: 'admin', exp: Math.floor(now / 1000) + 8 * 60 * 60 })).toString('base64url');
  const signature = createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

function isAdmin(token, secret, now) {
  if (!token || !secret) return false;
  const [payload, signature, extra] = token.split('.');
  if (!payload || !signature || extra) return false;
  const expected = createHmac('sha256', secret).update(payload).digest();
  let supplied;
  try {
    supplied = Buffer.from(signature, 'base64url');
  } catch {
    return false;
  }
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return false;
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return claims.role === 'admin' && Number.isInteger(claims.exp) && claims.exp > Math.floor(now / 1000);
  } catch {
    return false;
  }
}

function validAdminConfig(env) {
  const password = env.ADMIN_PASS;
  const secret = env.ADMIN_SECRET;
  if (!password || !secret) return { error: 'Admin access is not configured. Set ADMIN_PASS and ADMIN_SECRET in Vercel environment variables.' };
  if (password.length < 12 || secret.length < 32) {
    return { error: 'Set ADMIN_PASS to at least 12 characters and ADMIN_SECRET to at least 32 characters.' };
  }
  return { password, secret };
}

function sessionPaper(session, bank, now) {
  return {
    token: session.token,
    name: session.name,
    roll: session.roll,
    done: !!session.submittedAt,
    left: Math.max(0, session.startedAt + DURATION_MS - now),
    ans: session.answers,
    questions: session.submittedAt ? [] : session.paper.map(item => ({
      q: bank[item.id].q,
      o: item.order.map(index => bank[item.id].o[index])
    }))
  };
}

function scoreSession(session) {
  return session.paper.reduce((score, question, index) =>
    score + (question.order[session.answers[index]] === 0 ? 1 : 0), 0);
}

function sanitizeAnswers(incoming, paper) {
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

function displayTime(timestamp) {
  return timestamp ? new Date(timestamp).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : '';
}

function rowsFrom(sessions) {
  return sessions.map(session => ({
    name: session.name,
    roll: session.roll,
    stream: session.stream,
    status: session.submittedAt ? (session.autoSubmitted ? 'Time up' : 'Submitted') : 'In progress',
    answered: Object.keys(session.answers).length,
    score: session.submittedAt ? session.score : '',
    started: displayTime(session.startedAt),
    submitted: displayTime(session.submittedAt),
    minutes: session.submittedAt ? +((session.submittedAt - session.startedAt) / 60000).toFixed(1) : ''
  }));
}

function bearerToken(request) {
  const value = request.headers.get('authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(value);
  return match ? match[1] : '';
}

export function createExamApi({ getStore, bank, env = () => process.env, now = Date.now }) {
  return async function handle(request) {
    const url = new URL(request.url);
    const endpoint = url.searchParams.get('endpoint') || url.pathname.replace(/^\/api\/?/, '');
    const config = env();

    try {
      const store = await getStore();
      await store.ready();

      if (endpoint === 'start' && request.method === 'POST') {
        const body = await readJson(request);
        if (body instanceof Response) return body;
        const name = String(body.name || '').trim().slice(0, 60);
        const roll = String(body.roll || '').trim().slice(0, 30);
        const stream = String(body.stream || '').trim().slice(0, 40);
        if (!name || !roll || !stream) return error('Fill in all three fields.', 400);

        const token = randomBytes(32).toString('base64url');
        const startedAt = now();
        const session = {
          rollKey: rollKey(roll),
          tokenHash: hashToken(token),
          name,
          roll,
          stream,
          startedAt,
          answers: {},
          paper: shuffle([...bank.keys()]).slice(0, QUESTION_COUNT)
            .map(id => ({ id, order: shuffle([0, 1, 2, 3]) }))
        };
        if (!await store.createSession(session)) {
          return error('This roll number has already started the exam. Ask your invigilator.', 409);
        }
        return json(sessionPaper({ ...session, token }, bank, now()));
      }

      if (['resume', 'save', 'submit'].includes(endpoint) && request.method === 'POST') {
        const body = await readJson(request);
        if (body instanceof Response) return body;
        const token = String(body.token || '');
        if (!token || token.length > 200) return error('Session not found.', 404);
        const session = await store.getSession(hashToken(token));
        if (!session) return error('Session not found.', 404);
        session.token = token;
        const currentTime = now();
        const deadline = session.startedAt + DURATION_MS;
        const tooLate = currentTime > deadline + SUBMIT_GRACE_MS;
        const expired = currentTime >= deadline;

        if (endpoint === 'resume') {
          if (tooLate && !session.submittedAt) {
            session.submittedAt = Math.min(currentTime, deadline);
            session.autoSubmitted = true;
            session.score = scoreSession(session);
            await store.finishSession(session.tokenHash, session.submittedAt, true, session.score);
          }
          return json(sessionPaper(session, bank, currentTime));
        }

        if (session.submittedAt) return json({ done: true });
        const submittedAnswers = tooLate ? {} : sanitizeAnswers(body.ans, session.paper);
        if (!tooLate && Object.keys(submittedAnswers).length) {
          await store.saveAnswers(session.tokenHash, submittedAnswers);
          session.answers = { ...session.answers, ...submittedAnswers };
        }

        const unanswered = session.paper.length - answeredCount(session.answers, session.paper.length);
        if (endpoint === 'submit' && !expired && !tooLate && unanswered > 0) {
          return error(`Answer all ${unanswered} remaining question${unanswered === 1 ? '' : 's'} before submitting.`, 400);
        }

        if (tooLate || endpoint === 'submit' || expired) {
          session.submittedAt = Math.min(currentTime, deadline);
          session.autoSubmitted = tooLate || expired;
          session.score = scoreSession(session);
          await store.finishSession(session.tokenHash, session.submittedAt, session.autoSubmitted, session.score);
        }
        return json({ done: !!session.submittedAt });
      }

      if (endpoint === 'admin' && request.method === 'POST') {
        const body = await readJson(request);
        if (body instanceof Response) return body;
        const admin = validAdminConfig(config);
        if (admin.error) return error(admin.error, 503);
        if (!safeEqual(String(body.password || ''), admin.password)) return error('Wrong password.', 401);
        return json({ key: signAdmin(admin.secret, now()) });
      }

      if (['rows', 'admin/update', 'admin/delete', 'export'].includes(endpoint)) {
        const admin = validAdminConfig(config);
        if (admin.error) return error(admin.error, 503);
        const key = request.method === 'GET' ? bearerToken(request) : '';
        let body = {};
        if (request.method === 'POST') {
          body = await readJson(request);
          if (body instanceof Response) return body;
        }
        if (!isAdmin(key || String(body.key || ''), admin.secret, now())) return error('Log in again.', 401);

        if (endpoint === 'rows' && request.method === 'GET') {
          const sessions = await store.listSessions();
          for (const session of sessions) {
            if (!session.submittedAt && now() > session.startedAt + DURATION_MS + SUBMIT_GRACE_MS) {
              session.submittedAt = session.startedAt + DURATION_MS;
              session.autoSubmitted = true;
              session.score = scoreSession(session);
              await store.finishSession(session.tokenHash, session.submittedAt, true, session.score);
            }
          }
          return json(rowsFrom(sessions));
        }

        if (endpoint === 'export' && request.method === 'GET') {
          const sessions = await store.listSessions();
          const data = createXlsx(rowsFrom(sessions));
          return new Response(data, {
            headers: {
              'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              'Content-Disposition': 'attachment; filename="CLC-101-results.xlsx"',
              'Cache-Control': 'no-store'
            }
          });
        }

        if (endpoint === 'admin/update' || endpoint === 'admin/delete') {
          if (request.method !== 'POST') return error('Method not allowed.', 405);
          const roll = String(body.roll || '').trim();
          const session = roll ? await store.getByRollKey(rollKey(roll)) : null;
          if (!session || session.roll !== roll) {
            return error('Student record not found. Refresh the admin page and try again.', 404);
          }
          if (endpoint === 'admin/delete') {
            await store.deleteSession(session.rollKey);
            return json({ ok: true });
          }
          const name = String(body.name || '').trim();
          const newRoll = String(body.newRoll || '').trim();
          const stream = String(body.stream || '').trim();
          if (!name || !newRoll || !stream || name.length > 60 || newRoll.length > 30 || stream.length > 40) {
            return error('Enter a name, roll number (up to 30 characters), and stream (up to 40 characters).', 400);
          }
          try {
            const updated = await store.updateSession(session.rollKey, {
              name, roll: newRoll, rollKey: rollKey(newRoll), stream
            });
            if (!updated) return error('Student record not found. Refresh the admin page and try again.', 404);
          } catch (updateError) {
            if (updateError.code === '23505') return error('That roll number already belongs to another student.', 409);
            throw updateError;
          }
          return json({ ok: true });
        }
      }

      if (!['GET', 'POST'].includes(request.method)) return error('Method not allowed.', 405);
      return error('Not found.', 404);
    } catch (cause) {
      console.error('Exam API request failed:', cause);
      const message = cause?.code === 'MISSING_DATABASE_URL'
        ? 'The database is not configured. Set DATABASE_URL in Vercel environment variables.'
        : 'The exam service could not complete this request. Check the Vercel function logs and database configuration.';
      return error(message, cause?.code === 'MISSING_DATABASE_URL' ? 503 : 500);
    }
  };
}

async function readJson(request) {
  let raw;
  try {
    raw = await request.text();
  } catch {
    return error('Request body could not be read.', 400);
  }
  if (Buffer.byteLength(raw, 'utf8') > 20_000) return error('Request body is too large.', 413);
  try {
    const body = JSON.parse(raw);
    return body && typeof body === 'object' && !Array.isArray(body)
      ? body
      : error('Request body must be a JSON object.', 400);
  } catch {
    return error('Request body must be valid JSON.', 400);
  }
}
