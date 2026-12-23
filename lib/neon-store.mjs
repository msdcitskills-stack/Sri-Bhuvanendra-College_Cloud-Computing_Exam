function sessionFromRow(row) {
  if (!row) return null;
  return {
    rollKey: row.roll_key,
    tokenHash: row.token_hash,
    name: row.name,
    roll: row.roll,
    stream: row.stream,
    startedAt: new Date(row.started_at).getTime(),
    answers: row.answers || {},
    paper: row.paper,
    submittedAt: row.submitted_at ? new Date(row.submitted_at).getTime() : null,
    autoSubmitted: row.auto_submitted,
    score: row.score
  };
}

export function createNeonStore(sql) {
  let schemaPromise;
  async function ready() {
    if (!schemaPromise) {
      schemaPromise = sql`
        CREATE TABLE IF NOT EXISTS exam_sessions (
          roll_key TEXT PRIMARY KEY,
          token_hash TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          roll TEXT NOT NULL,
          stream TEXT NOT NULL,
          started_at TIMESTAMPTZ NOT NULL,
          answers JSONB NOT NULL DEFAULT '{}'::jsonb,
          paper JSONB NOT NULL,
          submitted_at TIMESTAMPTZ,
          auto_submitted BOOLEAN NOT NULL DEFAULT FALSE,
          score INTEGER
        )
      `.catch(cause => {
        schemaPromise = null;
        throw cause;
      });
    }
    await schemaPromise;
  }

  return {
    ready,
    async createSession(session) {
      const result = await sql`
        INSERT INTO exam_sessions (roll_key, token_hash, name, roll, stream, started_at, answers, paper)
        VALUES (
          ${session.rollKey}, ${session.tokenHash}, ${session.name}, ${session.roll},
          ${session.stream}, to_timestamp(${session.startedAt} / 1000.0),
          ${JSON.stringify(session.answers)}::jsonb, ${JSON.stringify(session.paper)}::jsonb
        )
        ON CONFLICT (roll_key) DO NOTHING
        RETURNING roll_key
      `;
      return result.length > 0;
    },
    async getSession(tokenHash) {
      const [row] = await sql`SELECT * FROM exam_sessions WHERE token_hash = ${tokenHash}`;
      return sessionFromRow(row);
    },
    async getByRollKey(key) {
      const [row] = await sql`SELECT * FROM exam_sessions WHERE roll_key = ${key}`;
      return sessionFromRow(row);
    },
    async saveAnswers(tokenHash, answers) {
      await sql`
        UPDATE exam_sessions
        SET answers = answers || ${JSON.stringify(answers)}::jsonb
        WHERE token_hash = ${tokenHash} AND submitted_at IS NULL
      `;
    },
    async finishSession(tokenHash, submittedAt, autoSubmitted, score) {
      await sql`
        UPDATE exam_sessions
        SET submitted_at = to_timestamp(${submittedAt} / 1000.0),
            auto_submitted = ${autoSubmitted},
            score = ${score}
        WHERE token_hash = ${tokenHash} AND submitted_at IS NULL
      `;
    },
    async listSessions() {
      const rows = await sql`SELECT * FROM exam_sessions ORDER BY started_at DESC`;
      return rows.map(sessionFromRow);
    },
    async updateSession(oldKey, changes) {
      const rows = await sql`
        UPDATE exam_sessions
        SET name = ${changes.name}, roll = ${changes.roll},
            roll_key = ${changes.rollKey}, stream = ${changes.stream}
        WHERE roll_key = ${oldKey}
        RETURNING roll_key
      `;
      return rows.length > 0;
    },
    async deleteSession(key) {
      const rows = await sql`DELETE FROM exam_sessions WHERE roll_key = ${key} RETURNING roll_key`;
      return rows.length > 0;
    }
  };
}
