import { createHash } from 'node:crypto';

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

function numberOrNull(value) {
  return value === null || value === undefined ? null : Number(value);
}

function fromRow(row) {
  if (!row) return null;
  return {
    rollKey: row.roll_key,
    tokenHash: row.token_hash,
    name: row.name,
    roll: row.roll,
    stream: row.stream,
    subject: row.subject || 'CLC-101',
    start: Number(row.started_at),
    ans: JSON.parse(row.answers_json),
    paper: JSON.parse(row.paper_json),
    end: numberOrNull(row.ended_at),
    auto: Boolean(Number(row.auto_submitted)),
    score: numberOrNull(row.score)
  };
}

export function createTursoStore(client) {
  let schemaPromise;
  async function ready() {
    if (!schemaPromise) {
      schemaPromise = client.execute(`
        CREATE TABLE IF NOT EXISTS exam_sessions (
          roll_key TEXT PRIMARY KEY,
          token_hash TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          roll TEXT NOT NULL,
          stream TEXT NOT NULL,
          subject TEXT NOT NULL DEFAULT 'CLC-101',
          started_at INTEGER NOT NULL,
          answers_json TEXT NOT NULL,
          paper_json TEXT NOT NULL,
          ended_at INTEGER,
          auto_submitted INTEGER NOT NULL DEFAULT 0,
          score INTEGER
        )
      `).then(async () => {
        try {
          await client.execute("ALTER TABLE exam_sessions ADD COLUMN subject TEXT NOT NULL DEFAULT 'CLC-101'");
        } catch (cause) {
          if (!/duplicate column name/i.test(cause.message || '')) throw cause;
        }
      }).catch(cause => {
        schemaPromise = null;
        throw cause;
      });
    }
    await schemaPromise;
  }

  return {
    ready,
    async createSession(session) {
      const result = await client.execute({
        sql: `INSERT INTO exam_sessions (
          roll_key, token_hash, name, roll, stream, subject, started_at, answers_json, paper_json,
          ended_at, auto_submitted, score
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(roll_key) DO NOTHING`,
        args: [
          session.rollKey, hashToken(session.token), session.name, session.roll, session.stream,
          session.subject || 'CLC-101', session.start, JSON.stringify(session.ans), JSON.stringify(session.paper),
          session.end || null, session.auto ? 1 : 0, Number.isInteger(session.score) ? session.score : null
        ]
      });
      return result.rowsAffected > 0;
    },
    async getByToken(token) {
      const result = await client.execute({
        sql: 'SELECT * FROM exam_sessions WHERE token_hash = ?',
        args: [hashToken(token)]
      });
      return fromRow(result.rows[0]);
    },
    async getByRollKey(key) {
      const result = await client.execute({
        sql: 'SELECT * FROM exam_sessions WHERE roll_key = ?',
        args: [key]
      });
      return fromRow(result.rows[0]);
    },
    async listSessions() {
      const result = await client.execute('SELECT * FROM exam_sessions ORDER BY started_at DESC');
      return result.rows.map(fromRow);
    },
    async saveSession(session) {
      const tokenHash = session.tokenHash || hashToken(session.token);
      const result = await client.execute({
        sql: `UPDATE exam_sessions SET
          name = ?, roll = ?, stream = ?, subject = ?, started_at = ?, answers_json = ?, paper_json = ?,
          ended_at = ?, auto_submitted = ?, score = ?
          WHERE token_hash = ?`,
        args: [
          session.name, session.roll, session.stream, session.subject || 'CLC-101',
          session.start, JSON.stringify(session.ans),
          JSON.stringify(session.paper), session.end || null, session.auto ? 1 : 0,
          Number.isInteger(session.score) ? session.score : null, tokenHash
        ]
      });
      return result.rowsAffected > 0;
    },
    async updateStudent(oldKey, student) {
      const result = await client.execute({
        sql: 'UPDATE exam_sessions SET roll_key = ?, name = ?, roll = ?, stream = ? WHERE roll_key = ?',
        args: [student.newKey, student.name, student.roll, student.stream, oldKey]
      });
      return result.rowsAffected > 0;
    },
    async deleteStudent(key) {
      const result = await client.execute({
        sql: 'DELETE FROM exam_sessions WHERE roll_key = ?',
        args: [key]
      });
      return result.rowsAffected > 0;
    },
    async close() {
      if (typeof client.close === 'function') await client.close();
    }
  };
}
