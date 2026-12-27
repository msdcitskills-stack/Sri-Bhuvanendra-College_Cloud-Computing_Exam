College examination website

Student exams
-------------
Students choose AI/ML (AML-101), Cloud Computing (CLC-101), AI Integrated Fintech
(FTC-101), or Logistics and Supply Chain Management (LSCM-101), then enter their name,
roll number, and stream. Each exam presents 50
randomly selected questions from its subject bank and has a 60-minute timer. Roll
numbers may be used once per subject. AI/ML and Fintech questions and answer keys are
based on their PDFs in docs. LSCM-101 uses the 100-question bank in
docs/LSCM_100_MCQs.pdf.

Run locally
-----------
1. Install Node.js 26.x.
2. Open a terminal in this folder and run: npm install
3. Copy .env.example to .env and replace ADMIN_PASS with a private password.
4. Run: npm start
5. Students on the same Wi-Fi/LAN use the "Students use" address printed in the terminal.
   Allow Node.js through the firewall if students cannot connect.

If an older server is already running, wait until the exam is finished and stop it before
starting this version; the older process may still write data.json. On first startup,
existing data.json records are reconciled into exam.sqlite once, and data.json is left
untouched as a backup. Exam records are then stored persistently in exam.sqlite. Back up
exam.sqlite only after stopping the server so pending SQLite writes are checkpointed.
results.xlsx is refreshed automatically, and the admin page can download a current workbook.

Deploy to Vercel with Turso
---------------------------
The Vercel API uses Turso's persistent SQLite-compatible database. The local exam.sqlite
file is not used by Vercel because serverless function files are temporary.

1. Create a Turso database and copy its database URL and auth token.
2. Add these variables in Vercel Project Settings > Environment Variables for Production
   (and Preview if required):
   - TURSO_DATABASE_URL
   - TURSO_AUTH_TOKEN
   - ADMIN_PASS: a unique password of at least 12 characters
   - ADMIN_SECRET: a random secret of at least 32 characters
3. Generate an ADMIN_SECRET locally with:
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
4. Deploy the repository root to Vercel with the Other framework preset and redeploy
   after changing environment variables.
   Vercel installs production dependencies only; the local SQLite driver is not needed
   there. The API creates its table in Turso automatically. The frontend is served from
   public/.

To copy existing local exams to Turso, put the Turso credentials in your ignored .env file,
stop the local server, then run: npm run migrate:turso. This import is safe to repeat; it
does not overwrite records already in Turso.

Never commit .env or paste database tokens into source files. The admin login token expires
after eight hours. The admin rows refresh every three seconds, and Excel files are generated
on demand.

Tests
-----
Run: npm test
