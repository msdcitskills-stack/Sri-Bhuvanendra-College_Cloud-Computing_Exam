const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const os=require('node:os');
require('dotenv').config({path:path.join(__dirname,'.env'),quiet:true});
const {createXlsx}=require('./xlsx');
const {createStore}=require('./lib/sqlite-store');
const {DEFAULT_SUBJECT,SUBJECTS,scopedRollKey}=require('./lib/subjects');

const PORT=process.env.PORT||3000,PASS=process.env.ADMIN_PASS||'MSDC@123',TIME=60*60e3,N=50;
const file=name=>path.join(__dirname,name);
const id=()=>crypto.randomBytes(16).toString('hex');
const shuffle=items=>{const result=[...items];for(let i=result.length-1;i>0;i--){const j=crypto.randomInt(i+1);[result[i],result[j]]=[result[j],result[i]]}return result};
const when=t=>t?new Date(t).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}):'';

function createServer(options={}){
 const databasePath=options.databasePath||path.resolve(__dirname,process.env.DB_PATH||'exam.sqlite');
 const legacyPath=options.legacyPath||file('data.json');
 const resultsPath=options.resultsPath||file('results.xlsx');
 const now=options.now||Date.now;
 const pass=options.adminPassword||PASS;
 const database=createStore(databasePath,legacyPath);
 const admins=new Set();
 let resultsTimer;

 function rows(subject){return database.listSessions().filter(s=>subject===undefined||(s.subject||DEFAULT_SUBJECT)===subject).map(s=>({name:s.name,roll:s.roll,stream:s.stream,
  subject:s.subject||DEFAULT_SUBJECT,subjectName:SUBJECTS[s.subject||DEFAULT_SUBJECT].label,
  status:s.end?(s.auto?'Time up':'Submitted'):'In progress',answered:Object.keys(s.ans).length,
  score:s.end?s.score:'',started:when(s.start),submitted:when(s.end),
  minutes:s.end?+((s.end-s.start)/6e4).toFixed(1):''}))}
 const xlsx=()=>createXlsx(rows());
 function refreshResults(){
  if(resultsTimer)return;
  resultsTimer=setTimeout(()=>{
   resultsTimer=null;
   try{fs.writeFileSync(resultsPath,xlsx())}
   catch(error){console.error('Could not refresh results.xlsx:',error.message)}
  },500);
 }
 function persist(session){
  if(!database.saveSession(session))throw new Error('The exam session could not be saved to SQLite.');
  refreshResults();
 }
 function record(session,answers){
  if(!answers||typeof answers!=='object'||Array.isArray(answers))return;
  for(const[index,answer]of Object.entries(answers)){
   if(session.paper[index]&&Number.isInteger(answer)&&answer>=0&&answer<=3)session.ans[index]=answer;
  }
 }
 function finish(session,auto){
  session.end=Math.min(now(),session.start+TIME);
  session.auto=auto;
  const bank=SUBJECTS[session.subject||DEFAULT_SUBJECT].bank;
  session.score=session.paper.filter((question,index)=>
   question.order[session.ans[index]]===(bank[question.id].a??0)).length;
  persist(session);
 }
 function expireSessions(){
  for(const session of database.listSessions()){
   if(!session.end&&now()>session.start+TIME+15e3)finish(session,true);
  }
 }
 const expiryTimer=setInterval(()=>{
  try{expireSessions()}
  catch(error){console.error('Could not finalize expired exams:',error)}
 },5000);
 const paper=session=>({token:session.token,name:session.name,roll:session.roll,
  subject:session.subject||DEFAULT_SUBJECT,done:!!session.end,
  left:Math.max(0,session.start+TIME-now()),ans:session.ans,
  questions:session.end?[]:session.paper.map(item=>{
   const bank=SUBJECTS[session.subject||DEFAULT_SUBJECT].bank;
   return{q:bank[item.id].q,o:item.order.map(index=>bank[item.id].o[index])};
  })});
 const send=(res,status,body)=>{
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  res.end(JSON.stringify(body));
 };

 const server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost');
  let raw='',bodySize=0,tooLarge=false;
  req.on('data',chunk=>{
   bodySize+=chunk.length;
   if(bodySize>20_000){tooLarge=true;return}
   raw+=chunk.toString('utf8');
  });
  req.on('end',()=>{
   try{
    if(tooLarge)return send(res,413,{error:'Request body is too large.'});
    if(req.method==='POST'){
     let body;
     try{body=JSON.parse(raw)}catch{return send(res,400,{error:'Request body must be valid JSON.'})}
     if(!body||typeof body!=='object'||Array.isArray(body))return send(res,400,{error:'Request body must be a JSON object.'});

     if(url.pathname==='/api/admin'){
      if(body.password!==pass)return send(res,401,{error:'Wrong password.'});
      const key=id();admins.add(key);return send(res,200,{key});
     }
     if(url.pathname==='/api/admin/update'||url.pathname==='/api/admin/delete'){
      if(!admins.has(body.key))return send(res,401,{error:'Log in again.'});
      const subject=body.subject===undefined?DEFAULT_SUBJECT:body.subject;
      if(typeof subject!=='string'||!Object.prototype.hasOwnProperty.call(SUBJECTS,subject)){
       return send(res,400,{error:'Select a valid exam subject.'});
      }
      const roll=String(body.roll||'').trim(),key=scopedRollKey(subject,roll),student=database.getByRollKey(key);
      if(!roll||!student||student.roll!==roll)return send(res,404,{error:'Student record not found. Refresh the admin page and try again.'});
      if(url.pathname==='/api/admin/delete'){
       database.deleteStudent(key);refreshResults();return send(res,200,{ok:true});
      }
      const name=String(body.name||'').trim(),newRoll=String(body.newRoll||'').trim(),stream=String(body.stream||'').trim();
      if(!name||!newRoll||!stream||name.length>60||newRoll.length>30||stream.length>40){
       return send(res,400,{error:'Enter a name, roll number (up to 30 characters), and stream (up to 40 characters).'});
      }
      try{
       const updated=database.updateStudent(key,{name,roll:newRoll,newKey:scopedRollKey(subject,newRoll),stream});
       if(!updated)return send(res,404,{error:'Student record not found. Refresh the admin page and try again.'});
      }catch(error){
       if(error.code==='SQLITE_CONSTRAINT_PRIMARYKEY'||error.code==='SQLITE_CONSTRAINT_UNIQUE'){
        return send(res,409,{error:'That roll number already belongs to another student.'});
       }
       throw error;
      }
      refreshResults();return send(res,200,{ok:true});
     }

     if(url.pathname==='/api/start'){
      const subject=body.subject===undefined?DEFAULT_SUBJECT:body.subject;
      if(typeof subject!=='string'||!Object.prototype.hasOwnProperty.call(SUBJECTS,subject)){
       return send(res,400,{error:'Select a valid exam subject.'});
      }
      const name=String(body.name||'').trim().slice(0,60);
      const roll=String(body.roll||'').trim().slice(0,30);
      const stream=String(body.stream||'').trim().slice(0,40);
      if(!name||!roll||!stream)return send(res,400,{error:'Fill in all three fields.'});
      const session={token:id(),name,roll,stream,subject,start:now(),ans:{},
       paper:shuffle([...SUBJECTS[subject].bank.keys()]).slice(0,N)
        .map(index=>({id:index,order:shuffle([0,1,2,3])}))};
      session.rollKey=scopedRollKey(subject,roll);
      if(!database.createSession(session))return send(res,409,{error:'This roll number has already started the exam. Ask your invigilator.'});
      refreshResults();return send(res,200,paper(session));
     }

     if(!['/api/resume','/api/save','/api/submit'].includes(url.pathname))return send(res,404,{error:'Not found.'});
     const session=typeof body.token==='string'?database.getByToken(body.token):null;
     if(!session)return send(res,404,{error:'Session not found.'});
     if(url.pathname==='/api/resume'){
      if(!session.end&&now()>session.start+TIME+15e3)finish(session,true);
      return send(res,200,paper(session));
     }
     if(!session.end){
      const currentTime=now(),deadline=session.start+TIME,late=currentTime>deadline+15e3,expired=currentTime>=deadline;
      if(!late)record(session,body.ans);
      const unanswered=session.paper.length-Object.keys(session.ans).length;
      if(url.pathname==='/api/submit'&&!expired&&!late&&unanswered>0){
       persist(session);
       return send(res,400,{error:`Answer all ${unanswered} remaining question${unanswered===1?'':'s'} before submitting.`});
      }
      if(late||url.pathname==='/api/submit')finish(session,late||expired);
      else persist(session);
     }
     return send(res,200,{done:!!session.end});
    }

    if(url.pathname.startsWith('/api/')){
     if(req.method!=='GET')return send(res,405,{error:'Method not allowed.'});
     const authorization=req.headers.authorization||'',match=/^Bearer\s+(.+)$/i.exec(authorization);
     const adminKey=match?match[1]:url.searchParams.get('key');
     if(!admins.has(adminKey))return send(res,401,{error:'Log in again.'});
     if(url.pathname==='/api/rows')return send(res,200,rows());
     if(url.pathname!=='/api/export')return send(res,404,{error:'Not found.'});
     const subject=url.searchParams.get('subject');
     if(subject!==null&&!Object.prototype.hasOwnProperty.call(SUBJECTS,subject)){
      return send(res,400,{error:'Select a valid exam subject.'});
     }
     const filename=subject===null?'exam-results.xlsx':`${subject.toLowerCase()}-exam-results.xlsx`;
     res.writeHead(200,{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition':`attachment; filename="${filename}"`,'Cache-Control':'no-store'});
     return res.end(createXlsx(rows(subject===null?undefined:subject)));
    }

    if(req.method!=='GET'&&req.method!=='HEAD')return send(res,405,{error:'Method not allowed.'});
    const staticFiles={'/':'index.html','/style.css':'style.css','/app.js':'app.js',
     '/msdc_logo.png':'msdc_logo.png','/schoolofitskills_logo.png':'schoolofitskills_logo.png'};
    const staticFile=staticFiles[url.pathname];
    if(!staticFile)return send(res,404,{error:'Not found.'});
    const extension=path.extname(staticFile).slice(1);
    res.writeHead(200,{'Content-Type':{html:'text/html',css:'text/css',js:'text/javascript',png:'image/png'}[extension]+'; charset=utf-8'});
    if(req.method==='HEAD')return res.end();
    return res.end(fs.readFileSync(file(path.join('public',staticFile))));
   }catch(error){
    console.error('Exam request failed:',error);
    return send(res,500,{error:'Request failed. Check the server terminal for details.'});
   }
  });
 });
 server.once('close',()=>{
  clearInterval(expiryTimer);
  if(resultsTimer)clearTimeout(resultsTimer);
  database.close();
 });
 return server;
}

if(require.main===module){
 try{
  const server=createServer();
  server.listen(PORT,'0.0.0.0',()=>{
   const address=server.address(),port=address.port;
   console.log(`Exam running:  http://localhost:${port}`);
   Object.values(os.networkInterfaces()).flat().filter(network=>network.family==='IPv4'&&!network.internal)
    .forEach(network=>console.log(`Students use:  http://${network.address}:${port}`));
  });
  process.on('SIGINT',()=>server.close(()=>process.exit(0)));
  process.on('SIGTERM',()=>server.close(()=>process.exit(0)));
 }catch(error){
  console.error('Unable to start the exam server:',error);
  process.exitCode=1;
 }
}

module.exports=createServer;
