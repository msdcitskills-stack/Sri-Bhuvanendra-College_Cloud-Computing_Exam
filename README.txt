CLC-101 exam website

Run locally
-----------
1. Install Node.js 22 or newer.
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

SQLite file storage is for the local Node.js server. Vercel serverless functions do not
provide a durable shared SQLite file, so this configuration is not a working Vercel exam
deployment. Keep the app running on the invigilator's computer and let students connect
over the same network.

Tests
-----
Run: npm test
