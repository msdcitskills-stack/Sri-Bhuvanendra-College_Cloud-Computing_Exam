// CLC-101 local exam server. Run: node server.js
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto'),os=require('os');
const {createXlsx}=require('./xlsx');
const PORT=process.env.PORT||3000, PASS=process.env.ADMIN_PASS||'MSDC@123', TIME=90*60e3, N=50;
const file=f=>path.join(__dirname,f);
const bank=JSON.parse(fs.readFileSync(file('questions.json')));
// A damaged data.json must stop the server rather than be overwritten with an empty one
const db=fs.existsSync(file('data.json'))?JSON.parse(fs.readFileSync(file('data.json'))):{};
const admins=new Set();
const id=()=>crypto.randomBytes(16).toString('hex');
const rollKey=roll=>'r:'+roll.toUpperCase().replace(/\s/g,'');
const shuffle=a=>{for(let i=a.length-1;i>0;i--){const j=crypto.randomInt(i+1);[a[i],a[j]]=[a[j],a[i]]}return a};
const when=t=>t?new Date(t).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}):'';

function rows(){return Object.values(db).map(s=>({name:s.name,roll:s.roll,stream:s.stream,
 status:s.end?(s.auto?'Time up':'Submitted'):'In progress',answered:Object.keys(s.ans).length,
 score:s.end?s.score:'',started:when(s.start),submitted:when(s.end),
 minutes:s.end?+((s.end-s.start)/6e4).toFixed(1):''}))}
const xlsx=()=>createXlsx(rows());

// data.json is written immediately; results.xlsx and admin screens follow within half a second
let timer;
function save(){fs.writeFileSync(file('data.tmp'),JSON.stringify(db));fs.renameSync(file('data.tmp'),file('data.json'));
 timer||=setTimeout(()=>{timer=0;try{fs.writeFileSync(file('results.xlsx'),xlsx())}catch{console.log('Close results.xlsx in Excel so it can update')}
 },500)}
function record(s,ans){for(const[i,a]of Object.entries(ans||{}))if(s.paper[i]&&[0,1,2,3].includes(a))s.ans[i]=a}
function finish(s,auto){s.end=Math.min(Date.now(),s.start+TIME);s.auto=auto;
 s.score=s.paper.filter((p,i)=>p.order[s.ans[i]]===0).length;save()}
setInterval(()=>Object.values(db).forEach(s=>!s.end&&Date.now()>s.start+TIME+15e3&&finish(s,true)),5000);

const paper=s=>({token:s.token,name:s.name,roll:s.roll,done:!!s.end,left:Math.max(0,s.start+TIME-Date.now()),ans:s.ans,
 questions:s.end?[]:s.paper.map(p=>({q:bank[p.id].q,o:p.order.map(k=>bank[p.id].o[k])}))});
const send=(res,code,body)=>{res.writeHead(code,{'Content-Type':'application/json'});res.end(JSON.stringify(body))};

http.createServer((req,res)=>{const u=new URL(req.url,'http://x');let raw='';
 req.on('data',d=>{raw+=d;if(raw.length>2e4)req.destroy()});
 req.on('end',()=>{try{
  if(req.method==='POST'){const b=JSON.parse(raw),s=Object.values(db).find(s=>s.token===b.token);
    if(u.pathname==='/api/admin'){if(b.password!==PASS)return send(res,401,{error:'Wrong password.'});const k=id();admins.add(k);return send(res,200,{key:k})}
    if(u.pathname==='/api/admin/update'||u.pathname==='/api/admin/delete'){
     if(!admins.has(b.key))return send(res,401,{error:'Log in again.'});
     const roll=String(b.roll||'').trim(),key=rollKey(roll),student=db[key];
     if(!roll||!student||student.roll!==roll)return send(res,404,{error:'Student record not found. Refresh the admin page and try again.'});
     if(u.pathname==='/api/admin/delete'){delete db[key];save();return send(res,200,{ok:true})}
     const name=String(b.name||'').trim(),newRoll=String(b.newRoll||'').trim(),stream=String(b.stream||'').trim(),newKey=rollKey(newRoll);
     if(!name||!newRoll||!stream||name.length>60||newRoll.length>30||stream.length>40)return send(res,400,{error:'Enter a name, roll number (up to 30 characters), and stream (up to 40 characters).'});
     if(newKey!==key&&db[newKey])return send(res,409,{error:'That roll number already belongs to another student.'});
     if(newKey!==key){delete db[key];db[newKey]=student}
     Object.assign(student,{name,roll:newRoll,stream});save();return send(res,200,{ok:true})
    }
    if(u.pathname==='/api/start'){const[name,roll,stream]=['name','roll','stream'].map(k=>String(b[k]||'').trim().slice(0,60)),key=rollKey(roll);
    if(!name||!roll||!stream)return send(res,400,{error:'Fill in all three fields.'});
    if(db[key])return send(res,409,{error:'This roll number has already started the exam. Ask your invigilator.'});
    db[key]={token:id(),name,roll,stream,start:Date.now(),ans:{},paper:shuffle([...bank.keys()]).slice(0,N).map(i=>({id:i,order:shuffle([0,1,2,3])}))};
    save();return send(res,200,paper(db[key]))}
   if(!s)return send(res,404,{error:'Session not found.'});
   if(u.pathname==='/api/resume')return send(res,200,paper(s));
   if(!s.end){const now=Date.now(),deadline=s.start+TIME,late=now>deadline+15e3,expired=now>=deadline;if(!late)record(s,b.ans);
    const unanswered=s.paper.length-Object.keys(s.ans).length;
    if(u.pathname==='/api/submit'&&!expired&&!late&&unanswered>0){save();return send(res,400,{error:`Answer all ${unanswered} remaining question${unanswered===1?'':'s'} before submitting.`})}
    if(late||u.pathname==='/api/submit')finish(s,late||expired);else save()}
   return send(res,200,{done:!!s.end})}
  if(u.pathname.startsWith('/api/')){
   if(req.method!=='GET')return send(res,405,{error:'Method not allowed.'});
   const authorization=req.headers.authorization||'',match=/^Bearer\s+(.+)$/i.exec(authorization),key=match?match[1]:u.searchParams.get('key');
   if(!admins.has(key))return send(res,401,{error:'Log in again.'});
   if(u.pathname==='/api/rows')return send(res,200,rows());
   if(u.pathname!=='/api/export')return send(res,404,{error:'Not found.'});
   res.writeHead(200,{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':'attachment; filename="CLC-101-results.xlsx"','Cache-Control':'no-store'});return res.end(xlsx())}
  const f={'/':'index.html','/style.css':'style.css','/app.js':'app.js','/msdc_logo.png':'msdc_logo.png','/schoolofitskills_logo.png':'schoolofitskills_logo.png'}[u.pathname];
  if(!f)return send(res,404,{error:'Not found'});
  res.writeHead(200,{'Content-Type':{html:'text/html',css:'text/css',js:'text/javascript',png:'image/png'}[f.split('.')[1]]+';charset=utf-8'});res.end(fs.readFileSync(file('public/'+f)))
 }catch(e){console.error(e);send(res,400,{error:'Request failed.'})}})
}).listen(PORT,'0.0.0.0',()=>{console.log(`Exam running:  http://localhost:${PORT}`);
 Object.values(os.networkInterfaces()).flat().filter(n=>n.family==='IPv4'&&!n.internal).forEach(n=>console.log(`Students use:  http://${n.address}:${PORT}`))});
