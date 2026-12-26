const fs=require('node:fs');
const Database=require('better-sqlite3');

const rollKey=roll=>'r:'+roll.toUpperCase().replace(/\s/g,'');

function fromRow(row){
 if(!row)return null;
 return{
  token:row.token,name:row.name,roll:row.roll,stream:row.stream,start:row.started_at,
  subject:row.subject||'CLC-101',ans:JSON.parse(row.answers_json),paper:JSON.parse(row.paper_json),
  end:row.ended_at,auto:!!row.auto_submitted,score:row.score
 }
}

function createStore(databasePath,legacyPath){
 const db=new Database(databasePath);
 db.pragma('journal_mode = WAL');
 db.pragma('busy_timeout = 5000');
 db.exec(`CREATE TABLE IF NOT EXISTS exam_sessions(
  roll_key TEXT PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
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
 );
 CREATE TABLE IF NOT EXISTS app_migrations(
  name TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
 );`);

 if(!db.pragma('table_info(exam_sessions)').some(column=>column.name==='subject')){
  db.exec("ALTER TABLE exam_sessions ADD COLUMN subject TEXT NOT NULL DEFAULT 'CLC-101'");
 }

 const insert=db.prepare(`INSERT INTO exam_sessions(
  roll_key,token,name,roll,stream,subject,started_at,answers_json,paper_json,ended_at,auto_submitted,score
 ) VALUES(
  @roll_key,@token,@name,@roll,@stream,@subject,@started_at,@answers_json,@paper_json,@ended_at,@auto_submitted,@score
 ) ON CONFLICT(roll_key) DO NOTHING`);

 try{
  const reconciled=db.prepare('SELECT 1 FROM app_migrations WHERE name=?').get('import-data-json-v2');
  if(!reconciled){
   const previousImport=db.prepare('SELECT 1 FROM app_migrations WHERE name=?').get('import-data-json-v1');
   const hasLegacy=fs.existsSync(legacyPath);
   let legacy={};
   if(hasLegacy){
    legacy=JSON.parse(fs.readFileSync(legacyPath,'utf8'));
    if(!legacy||typeof legacy!=='object'||Array.isArray(legacy)){
     throw new Error('The existing data.json must contain a JSON object; it was left unchanged.');
    }
   }
   const migrate=db.transaction(()=>{
    if(previousImport&&hasLegacy)db.prepare('DELETE FROM exam_sessions').run();
    for(const[legacyKey,student]of Object.entries(legacy)){
     if(!student||typeof student!=='object'||!student.token||!student.roll||
       !Number.isFinite(student.start)||!Array.isArray(student.paper)||
       !student.ans||typeof student.ans!=='object'||Array.isArray(student.ans)){
      throw new Error(`Cannot migrate legacy exam record ${legacyKey}; data.json was left unchanged.`);
     }
     const key=rollKey(String(student.roll));
     if(key!==legacyKey){
      throw new Error(`Legacy record ${legacyKey} has an inconsistent roll number; data.json was left unchanged.`);
     }
     insert.run({
      roll_key:key,token:String(student.token),name:String(student.name||''),
       roll:String(student.roll),stream:String(student.stream||''),subject:student.subject||'CLC-101',
      started_at:student.start,answers_json:JSON.stringify(student.ans),
      paper_json:JSON.stringify(student.paper),ended_at:Number.isFinite(student.end)?student.end:null,
      auto_submitted:student.auto?1:0,score:Number.isInteger(student.score)?student.score:null
     });
    }
    db.prepare('INSERT INTO app_migrations(name) VALUES(?)').run('import-data-json-v2');
   });
   migrate();
  }
 }catch(error){
  db.close();
  throw error;
 }

 const getByToken=db.prepare('SELECT * FROM exam_sessions WHERE token=?');
 const getByRollKey=db.prepare('SELECT * FROM exam_sessions WHERE roll_key=?');
 const updateSession=db.prepare(`UPDATE exam_sessions SET
  name=@name,roll=@roll,stream=@stream,subject=@subject,started_at=@started_at,
  answers_json=@answers_json,paper_json=@paper_json,ended_at=@ended_at,
  auto_submitted=@auto_submitted,score=@score
  WHERE token=@token`);

 return{
  ready(){},
  createSession(session){
   const result=insert.run({
    roll_key:session.rollKey,token:session.token,name:session.name,roll:session.roll,stream:session.stream,
     subject:session.subject||'CLC-101',started_at:session.start,
     answers_json:JSON.stringify(session.ans),paper_json:JSON.stringify(session.paper),
    ended_at:null,auto_submitted:0,score:null
   });
   return result.changes===1;
  },
  getByToken(token){return fromRow(getByToken.get(token))},
  getByRollKey(key){return fromRow(getByRollKey.get(key))},
  listSessions(){return db.prepare('SELECT * FROM exam_sessions ORDER BY started_at DESC').all().map(fromRow)},
  saveSession(session){
   return updateSession.run({
    token:session.token,name:session.name,roll:session.roll,stream:session.stream,started_at:session.start,
     subject:session.subject||'CLC-101',
    answers_json:JSON.stringify(session.ans),paper_json:JSON.stringify(session.paper),
    ended_at:session.end||null,auto_submitted:session.auto?1:0,score:Number.isInteger(session.score)?session.score:null
   }).changes===1;
  },
  updateStudent(oldKey,student){
   return db.prepare('UPDATE exam_sessions SET roll_key=?,name=?,roll=?,stream=? WHERE roll_key=?')
    .run(student.newKey,student.name,student.roll,student.stream,oldKey).changes===1;
  },
  deleteStudent(key){return db.prepare('DELETE FROM exam_sessions WHERE roll_key=?').run(key).changes===1},
  close(){db.close()}
 };
}

module.exports={createStore,rollKey};
