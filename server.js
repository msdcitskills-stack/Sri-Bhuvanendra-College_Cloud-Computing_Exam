// CLC-101 exam server. No packages to install. Run: node server.js
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto'),os=require('os');
const PORT=process.env.PORT||3000, PASS=process.env.ADMIN_PASS||'MSDC@123', TIME=90*60e3, N=50;
const file=f=>path.join(__dirname,f);
const bank=JSON.parse(fs.readFileSync(file('questions.json')));
// A damaged data.json must stop the server rather than be overwritten with an empty one
const db=fs.existsSync(file('data.json'))?JSON.parse(fs.readFileSync(file('data.json'))):{};
const admins=new Set(), live=new Set();
const id=()=>crypto.randomBytes(16).toString('hex');
const rollKey=roll=>'r:'+roll.toUpperCase().replace(/\s/g,'');
const shuffle=a=>{for(let i=a.length-1;i>0;i--){const j=crypto.randomInt(i+1);[a[i],a[j]]=[a[j],a[i]]}return a};
const when=t=>t?new Date(t).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}):'';

function rows(){return Object.values(db).map(s=>({name:s.name,roll:s.roll,stream:s.stream,
 status:s.end?(s.auto?'Time up':'Submitted'):'In progress',answered:Object.keys(s.ans).length,
 score:s.end?s.score:'',started:when(s.start),submitted:when(s.end),
 minutes:s.end?+((s.end-s.start)/6e4).toFixed(1):''}))}

// Minimal .xlsx writer (an uncompressed zip of XML files)
const T=[...Array(256)].map((_,n)=>{for(let k=0;k<8;k++)n=n&1?0xEDB88320^(n>>>1):n>>>1;return n>>>0});
const crc=b=>{let c=~0;for(const x of b)c=T[(c^x)&255]^(c>>>8);return ~c>>>0};
function zip(files){const out=[],dir=[];let off=0;
 for(const[name,text]of files){const n=Buffer.from(name),d=Buffer.from(text),h=Buffer.alloc(30),c=Buffer.alloc(46);
  h.writeUInt32LE(0x04034b50);h.writeUInt16LE(20,4);h.writeUInt16LE(33,12);h.writeUInt32LE(crc(d),14);h.writeUInt32LE(d.length,18);h.writeUInt32LE(d.length,22);h.writeUInt16LE(n.length,26);
  c.writeUInt32LE(0x02014b50);c.writeUInt16LE(20,4);h.copy(c,6,4,30);c.writeUInt32LE(off,42);
  out.push(h,n,d);dir.push(c,n);off+=30+n.length+d.length}
 const cd=Buffer.concat(dir),e=Buffer.alloc(22);e.writeUInt32LE(0x06054b50);e.writeUInt16LE(files.length,8);e.writeUInt16LE(files.length,10);e.writeUInt32LE(cd.length,12);e.writeUInt32LE(off,16);
 return Buffer.concat([...out,cd,e])}
function xlsx(){const esc=v=>String(v).replace(/[\x00-\x1f]/g,' ').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
 const data=[['Full Name','Roll No','Stream','Status','Answered','Score (of 50)','Started','Submitted','Minutes'],...rows().map(Object.values)];
 const sheet=data.map(r=>'<row>'+r.map(v=>typeof v==='number'?`<c><v>${v}</v></c>`:`<c t="inlineStr"><is><t>${esc(v)}</t></is></c>`).join('')+'</row>').join('');
 const x='<?xml version="1.0" encoding="UTF-8"?>',r='http://schemas.openxmlformats.org/',m=r+'spreadsheetml/2006/main',o=r+'officeDocument/2006/relationships',ct='application/vnd.openxmlformats-officedocument.spreadsheetml.';
 const rel=(t,to)=>`${x}<Relationships xmlns="${r}package/2006/relationships"><Relationship Id="rId1" Type="${o}/${t}" Target="${to}"/></Relationships>`;
 return zip([['[Content_Types].xml',`${x}<Types xmlns="${r}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${ct}sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${ct}worksheet+xml"/></Types>`],
  ['_rels/.rels',rel('officeDocument','xl/workbook.xml')],
  ['xl/workbook.xml',`${x}<workbook xmlns="${m}" xmlns:r="${o}"><sheets><sheet name="Results" sheetId="1" r:id="rId1"/></sheets></workbook>`],
  ['xl/_rels/workbook.xml.rels',rel('worksheet','worksheets/sheet1.xml')],
  ['xl/worksheets/sheet1.xml',`${x}<worksheet xmlns="${m}"><cols><col min="1" max="9" width="20" customWidth="1"/></cols><sheetData>${sheet}</sheetData></worksheet>`]])}

// data.json is written immediately; results.xlsx and admin screens follow within half a second
let timer;
function save(){fs.writeFileSync(file('data.tmp'),JSON.stringify(db));fs.renameSync(file('data.tmp'),file('data.json'));
 timer||=setTimeout(()=>{timer=0;try{fs.writeFileSync(file('results.xlsx'),xlsx())}catch{console.log('Close results.xlsx in Excel so it can update')}
  const msg=`data: ${JSON.stringify(rows())}\n\n`;live.forEach(r=>r.write(msg))},500)}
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
  if(u.pathname.startsWith('/api/')){if(!admins.has(u.searchParams.get('key')))return send(res,401,{error:'Log in again.'});
   if(u.pathname==='/api/live'){res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});res.write(`data: ${JSON.stringify(rows())}\n\n`);live.add(res);res.on('close',()=>live.delete(res));return}
   res.writeHead(200,{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':'attachment; filename="CLC-101-results.xlsx"'});return res.end(xlsx())}
  const f={'/':'index.html','/style.css':'style.css','/app.js':'app.js','/msdc_logo.png':'msdc_logo.png','/schoolofitskills_logo.png':'schoolofitskills_logo.png'}[u.pathname];
  if(!f)return send(res,404,{error:'Not found'});
  res.writeHead(200,{'Content-Type':{html:'text/html',css:'text/css',js:'text/javascript',png:'image/png'}[f.split('.')[1]]+';charset=utf-8'});res.end(fs.readFileSync(file('public/'+f)))
 }catch(e){console.error(e);send(res,400,{error:'Request failed.'})}})
}).listen(PORT,'0.0.0.0',()=>{console.log(`Exam running:  http://localhost:${PORT}`);
 Object.values(os.networkInterfaces()).flat().filter(n=>n.family==='IPv4'&&!n.internal).forEach(n=>console.log(`Students use:  http://${n.address}:${PORT}`))});
