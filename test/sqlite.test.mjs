import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import createServer from '../server.js';
import { createRequire } from 'node:module';

const require=createRequire(import.meta.url);
const Database=require('better-sqlite3');
const {createStore,rollKey}=require('../lib/sqlite-store.js');
const questionBank=require('../questions.json');
const aiMlQuestionBank=require('../ai-ml-questions.json');
const fintechQuestionBank=require('../ftc101-questions.json');
const lscmQuestionBank=require('../lscm-questions.json');
const adminPassword='sqlite-test-admin';

function temporaryDirectory(){
 return fs.mkdtempSync(path.join(os.tmpdir(),'clc-sqlite-test-'));
}

function legacyRecord(token,roll='TEST-1'){
 return{
  token,name:'Legacy Student',roll,stream:'BCA',start:1_800_000_000_000,ans:{0:1},
  paper:[{id:0,order:[0,1,2,3]}],end:1_800_000_060_000,auto:false,score:0
 };
}

test('legacy data.json records migrate once and remain resumable',t=>{
 const directory=temporaryDirectory(),databasePath=path.join(directory,'exam.sqlite'),legacyPath=path.join(directory,'data.json');
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const first=legacyRecord('legacy-token');
 fs.writeFileSync(legacyPath,JSON.stringify({[rollKey(first.roll)]:first}));
 let store=createStore(databasePath,legacyPath);
 assert.equal(store.getByToken(first.token).name,'Legacy Student');
 store.createSession({
  rollKey:rollKey('SQLITE-ONLY'),token:'sqlite-only-token',name:'SQLite only',
  roll:'SQLITE-ONLY',stream:'BCA',start:1_800_000_100_000,ans:{},paper:first.paper
 });
 store.close();

 const rawDatabase=new Database(databasePath);
 rawDatabase.prepare('DELETE FROM app_migrations WHERE name=?').run('import-data-json-v2');
 rawDatabase.prepare('INSERT OR IGNORE INTO app_migrations(name) VALUES(?)').run('import-data-json-v1');
 rawDatabase.close();

 first.name='Updated Legacy Student';
 fs.writeFileSync(legacyPath,JSON.stringify({[rollKey(first.roll)]:first}));
 store=createStore(databasePath,legacyPath);
 assert.equal(store.getByRollKey(rollKey(first.roll)).name,'Updated Legacy Student');
 assert.equal(store.getByRollKey(rollKey('SQLITE-ONLY')),null);
 store.close();

 const later=legacyRecord('late-record','TEST-2');
 fs.writeFileSync(legacyPath,JSON.stringify({
  [rollKey(first.roll)]:first,[rollKey(later.roll)]:later
 }));
 store=createStore(databasePath,legacyPath);
 assert.equal(store.getByRollKey(rollKey(first.roll)).token,first.token);
 assert.equal(store.getByRollKey(rollKey(later.roll)),null);
 store.close();
 fs.rmSync(directory,{recursive:true,force:true});
});

test('existing SQLite sessions gain a cloud subject and retain roll-number uniqueness per subject',t=>{
 const directory=temporaryDirectory(),databasePath=path.join(directory,'exam.sqlite'),legacyPath=path.join(directory,'data.json');
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 fs.writeFileSync(legacyPath,'{}');
 const db=new Database(databasePath);
 db.exec(`CREATE TABLE exam_sessions(
  roll_key TEXT PRIMARY KEY,token TEXT NOT NULL UNIQUE,name TEXT NOT NULL,roll TEXT NOT NULL,
  stream TEXT NOT NULL,started_at INTEGER NOT NULL,answers_json TEXT NOT NULL,paper_json TEXT NOT NULL,
  ended_at INTEGER,auto_submitted INTEGER NOT NULL DEFAULT 0,score INTEGER
 )`);
 db.prepare(`INSERT INTO exam_sessions(
  roll_key,token,name,roll,stream,started_at,answers_json,paper_json
 ) VALUES(?,?,?,?,?,?,?,?)`).run(
  rollKey('SAME'), 'existing-token', 'Existing student', 'SAME', 'BCA',
  1_800_000_000_000, '{}', JSON.stringify([{id:0,order:[0,1,2,3]}])
 );
 db.close();

 const store=createStore(databasePath,legacyPath);
 assert.equal(store.getByToken('existing-token').subject,'CLC-101');
 const secondSubject={
  rollKey:'AML-101:'+rollKey('SAME'),token:'ai-token',name:'Existing student',
  roll:'SAME',stream:'BCA',subject:'AML-101',start:1_800_000_000_100,
  ans:{},paper:[{id:0,order:[0,1,2,3]}]
 };
 assert.equal(store.createSession(secondSubject),true);
 assert.equal(store.createSession({...secondSubject,token:'duplicate-ai-token'}),false);
 store.close();
});

async function createApp(t,{databasePath,now}={}){
 const directory=temporaryDirectory();
 const legacyPath=path.join(directory,'legacy.json');
 const resultsPath=path.join(directory,'results.xlsx');
 fs.writeFileSync(legacyPath,'{}');
 const server=createServer({
  databasePath:databasePath||path.join(directory,'exam.sqlite'),
  legacyPath,resultsPath,now,adminPassword
 });
 server.listen(0,'127.0.0.1');
 await once(server,'listening');
 const address=server.address();
 let closed=false;
 const close=async()=>{
  if(closed)return;
  closed=true;
  if(server.listening)await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
 };
 t.after(async()=>{
  await close();
  fs.rmSync(directory,{recursive:true,force:true});
 });
 return{server,directory,legacyPath,resultsPath,base:`http://127.0.0.1:${address.port}`,close};
}

async function post(base,endpoint,body){
 return fetch(`${base}/api/${endpoint}`,{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
 });
}

test('SQLite exam, submission gate, admin CRUD, and Excel export work end to end',async t=>{
 const app=await createApp(t);
 const start=await post(app.base,'start',{name:'Student',roll:'C101',stream:'BCA'});
 assert.equal(start.status,200);
 const exam=await start.json();
 assert.equal(exam.questions.length,50);
 assert.ok(exam.left<=60*60*1000&&exam.left>60*60*1000-5000);
 assert.equal((await post(app.base,'start',{name:'Other',roll:'c 101',stream:'BCA'})).status,409);
 const aiMlStart=await post(app.base,'start',{name:'Student',roll:'C101',stream:'BCA',subject:'AML-101'});
 assert.equal(aiMlStart.status,200);
 const aiMlExam=await aiMlStart.json();
 assert.equal(aiMlExam.subject,'AML-101');
 assert.equal(aiMlExam.questions.length,50);
 assert.equal((await post(app.base,'start',{name:'Other',roll:'c 101',stream:'BCA',subject:'AML-101'})).status,409);
 const fintechStart=await post(app.base,'start',{name:'Student',roll:'C101',stream:'BCA',subject:'FTC-101'});
 assert.equal(fintechStart.status,200);
 const fintechExam=await fintechStart.json();
 assert.equal(fintechExam.subject,'FTC-101');
 assert.equal(fintechExam.questions.length,50);
 assert.equal((await post(app.base,'start',{name:'Other',roll:'c 101',stream:'BCA',subject:'FTC-101'})).status,409);
 const lscmStart=await post(app.base,'start',{name:'Student',roll:'C101',stream:'BCA',subject:'LSCM-101'});
 assert.equal(lscmStart.status,200);
 const lscmExam=await lscmStart.json();
 assert.equal(lscmExam.subject,'LSCM-101');
 assert.equal(lscmExam.questions.length,50);
 assert.equal((await post(app.base,'start',{name:'Other',roll:'c 101',stream:'BCA',subject:'LSCM-101'})).status,409);
 assert.equal((await post(app.base,'start',{name:'Student',roll:'C102',stream:'BCA',subject:'UNKNOWN'})).status,400);
 assert.ok(aiMlExam.questions.every(question=>aiMlQuestionBank.some(item=>item.q===question.q)));
 assert.ok(fintechExam.questions.every(question=>fintechQuestionBank.some(item=>item.q===question.q)));
 assert.ok(lscmExam.questions.every(question=>lscmQuestionBank.some(item=>item.q===question.q)));
 assert.equal(new Set(fintechExam.questions.map(question=>question.q)).size,50);
 assert.equal(new Set(lscmExam.questions.map(question=>question.q)).size,50);

 const completeAnswers=Object.fromEntries(exam.questions.map((question,index)=>{
  const original=questionBank.find(item=>item.q===question.q);
  return[index,question.o.indexOf(original.o[0])];
 }));
 const aiMlAnswers=Object.fromEntries(aiMlExam.questions.map((question,index)=>{
  const original=aiMlQuestionBank.find(item=>item.q===question.q);
  return[index,question.o.indexOf(original.o[original.a])];
 }));
 const fintechAnswers=Object.fromEntries(fintechExam.questions.map((question,index)=>{
  const original=fintechQuestionBank.find(item=>item.q===question.q);
  return[index,question.o.indexOf(original.o[original.a])];
 }));
 const lscmAnswers=Object.fromEntries(lscmExam.questions.map((question,index)=>{
  const original=lscmQuestionBank.find(item=>item.q===question.q);
  return[index,question.o.indexOf(original.o[original.a])];
 }));
 const partial={...completeAnswers};
 delete partial[49];
 const blocked=await post(app.base,'submit',{token:exam.token,ans:partial});
 assert.equal(blocked.status,400);
 assert.match((await blocked.json()).error,/1 remaining question/);
 assert.deepEqual(await (await post(app.base,'submit',{token:exam.token,ans:completeAnswers})).json(),{done:true});
 assert.deepEqual(await (await post(app.base,'submit',{token:aiMlExam.token,ans:aiMlAnswers})).json(),{done:true});
 assert.deepEqual(await (await post(app.base,'submit',{token:fintechExam.token,ans:fintechAnswers})).json(),{done:true});
 assert.deepEqual(await (await post(app.base,'submit',{token:lscmExam.token,ans:lscmAnswers})).json(),{done:true});
 assert.equal((await (await post(app.base,'resume',{token:exam.token})).json()).done,true);

 const login=await post(app.base,'admin',{password:adminPassword});
 const {key}=await login.json();
 const rowsResponse=await fetch(`${app.base}/api/rows`,{headers:{Authorization:`Bearer ${key}`}});
 const rows=await rowsResponse.json();
 const cloudRow=rows.find(row=>row.subject==='CLC-101');
 const aiMlRow=rows.find(row=>row.subject==='AML-101');
 const fintechRow=rows.find(row=>row.subject==='FTC-101');
 const lscmRow=rows.find(row=>row.subject==='LSCM-101');
 assert.equal(rows.length,4);
 assert.equal(cloudRow.answered,50);
 assert.equal(cloudRow.score,50);
 assert.equal(aiMlRow.answered,50);
 assert.equal(aiMlRow.score,50);
 assert.equal(fintechRow.answered,50);
 assert.equal(fintechRow.score,50);
 assert.equal(lscmRow.answered,50);
 assert.equal(lscmRow.score,50);

 const edit=await post(app.base,'admin/update',{
  key,roll:'C101',subject:'CLC-101',name:'Updated Student',newRoll:'C102',stream:'Cloud'
 });
 assert.equal(edit.status,200);
 const duplicate=await post(app.base,'start',{name:'Another',roll:'c102',stream:'BCA'});
 assert.equal(duplicate.status,409);

 const workbook=await fetch(`${app.base}/api/export`,{headers:{Authorization:`Bearer ${key}`}});
 assert.equal(workbook.status,200);
 const allWorkbookXml=Buffer.from(await workbook.arrayBuffer()).toString('utf8');
 assert.equal(allWorkbookXml.slice(0,2),'PK');
 for(const subject of ['Cloud Computing','AI/ML','AI Integrated Fintech','Logistics and Supply Chain Management']){
  assert.ok(allWorkbookXml.includes(subject));
 }
 const cloudWorkbook=await fetch(`${app.base}/api/export?subject=CLC-101`,{headers:{Authorization:`Bearer ${key}`}});
 assert.equal(cloudWorkbook.status,200);
 assert.equal(cloudWorkbook.headers.get('content-disposition'),'attachment; filename="clc-101-exam-results.xlsx"');
 const cloudWorkbookXml=Buffer.from(await cloudWorkbook.arrayBuffer()).toString('utf8');
 assert.match(cloudWorkbookXml,/Updated Student/);
 assert.doesNotMatch(cloudWorkbookXml,/AI\/ML|AI Integrated Fintech/);
 assert.equal((await fetch(`${app.base}/api/export?subject=UNKNOWN`,{headers:{Authorization:`Bearer ${key}`} })).status,400);

 const deletion=await post(app.base,'admin/delete',{key,roll:'C102',subject:'CLC-101'});
 assert.equal(deletion.status,200);
 const aiMlDeletion=await post(app.base,'admin/delete',{key,roll:'C101',subject:'AML-101'});
 assert.equal(aiMlDeletion.status,200);
 const fintechDeletion=await post(app.base,'admin/delete',{key,roll:'C101',subject:'FTC-101'});
 assert.equal(fintechDeletion.status,200);
 const lscmDeletion=await post(app.base,'admin/delete',{key,roll:'C101',subject:'LSCM-101'});
 assert.equal(lscmDeletion.status,200);
 assert.deepEqual(await (await fetch(`${app.base}/api/rows`,{headers:{Authorization:`Bearer ${key}`} })).json(),[]);
});

test('SQLite sessions survive server restarts and expired sessions auto-submit',async t=>{
 let currentTime=1_800_000_000_000;
 const directory=temporaryDirectory();
 const databasePath=path.join(directory,'exam.sqlite');
 let firstApp,secondApp;
 try{
  firstApp=await createApp(t,{databasePath,now:()=>currentTime});
  const exam=await (await post(firstApp.base,'start',{name:'Student',roll:'C201',stream:'BCA'})).json();
  await firstApp.close();

  currentTime+=60*60*1000+16*1000;
  secondApp=await createApp(t,{databasePath,now:()=>currentTime});
  const resumed=await post(secondApp.base,'resume',{token:exam.token});
  assert.equal((await resumed.json()).done,true);

  const key=(await (await post(secondApp.base,'admin',{password:adminPassword})).json()).key;
  const rows=await fetch(`${secondApp.base}/api/rows`,{headers:{Authorization:`Bearer ${key}`}});
  assert.equal((await rows.json())[0].status,'Time up');
 }finally{
  if(secondApp)await secondApp.close();
  if(firstApp)await firstApp.close();
  fs.rmSync(directory,{recursive:true,force:true});
 }
});
