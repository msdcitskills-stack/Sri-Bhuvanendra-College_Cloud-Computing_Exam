CLC-101 exam website

Run locally
-----------
1. Install Node.js 22 or newer.
2. Open a terminal in this folder and run: npm install
3. Run: npm start
4. Students on the same Wi-Fi/LAN use the "Students use" address printed in the terminal.
   Allow Node.js through the firewall if students cannot connect.
5. The local admin password defaults to MSDC@123. Set ADMIN_PASS before starting the
   server to use a different password.

Local exams are stored in data.json and results.xlsx is refreshed automatically.
Back up data.json. To clear all local exam records, stop the server and remove data.json.
To allow one student to restart locally, stop the server and remove that student's entry
from data.json.

Deploy to Vercel with Neon
--------------------------
The Vercel deployment uses Neon Postgres for persistent student records. It does not use
data.json or results.xlsx as serverless storage.

1. Create a Neon project and copy its pooled Postgres connection string.
2. In Vercel, open the project settings and add these environment variables for Production
   (and Preview if needed):
   - DATABASE_URL: the Neon connection string
   - ADMIN_PASS: a unique admin password of at least 12 characters
   - ADMIN_SECRET: a random secret of at least 32 characters
3. Generate an ADMIN_SECRET locally with:
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
4. Deploy the project root to Vercel, then redeploy after changing environment variables.
   The API creates its exam_sessions table in Neon on first use.

Do not commit the Neon connection string or admin secrets. The admin login token expires
after eight hours. Admin rows refresh every three seconds, and Excel exports are generated
on demand.
Local data.json records are not automatically copied into Neon; migrate any needed records
before relying on the hosted deployment.

Tests
-----
Run: npm test
