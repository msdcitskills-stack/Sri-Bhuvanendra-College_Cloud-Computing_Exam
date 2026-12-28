const $=s=>document.querySelector(s);
let token=localStorage.getItem('exam'),ans={},questions=[],currentQuestion=0,end=0,total=0,tick,sending=false,adminKey=null,pendingDeleteRoll=null,pendingDeleteSubject=null,pollTimer,refreshing=false,selectedSubject=null;
const SUBJECTS={
 'CLC-101':{label:'Cloud Computing',title:'Foundations of Cloud Computing'},
 'AML-101':{label:'AI/ML',title:'Foundations of AI, Python and Data Handling'},
 'FTC-101':{label:'AI Integrated Fintech',title:'AI Integrated Fintech'},
 'LSCM-101':{label:'Logistics and Supply Chain Management',title:'Logistics and Supply Chain Management'}
};
const el=(tag,props={},...kids)=>{const e=Object.assign(document.createElement(tag),props);e.append(...kids);return e};
const heroShowcase=$('.hero-showcase');
if(heroShowcase){
 heroShowcase.addEventListener('pointermove',event=>{
  if(event.pointerType!=='mouse')return;
  const bounds=heroShowcase.getBoundingClientRect();
  heroShowcase.style.setProperty('--pointer-x',`${event.clientX-bounds.left}px`);
  heroShowcase.style.setProperty('--pointer-y',`${event.clientY-bounds.top}px`);
 });
 heroShowcase.addEventListener('pointerleave',()=>{
  heroShowcase.style.removeProperty('--pointer-x');
  heroShowcase.style.removeProperty('--pointer-y');
 });
}
async function readJsonResponse(r){
 let d;try{d=JSON.parse(await r.text())}
 catch{throw Object.assign(new Error('The exam API returned a web page instead of JSON. Open the address printed by the server terminal and make sure the server is running.'),{status:r.status})}
 if(!r.ok)throw Object.assign(new Error(d.error),{status:r.status});return d}
async function api(path,body){return readJsonResponse(await fetch('/api/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}))}
async function adminGet(path){return readJsonResponse(await fetch('/api/'+path,{headers:{Authorization:`Bearer ${adminKey}`},cache:'no-store'}))}
function show(id){['intro','exam','done'].forEach(s=>$('#'+s).hidden=s!==id);document.body.classList.toggle('exam-running',id==='exam');scrollTo(0,0)}
function restoreHomeTitle(){
 const title=$('#introTitle');
 title.replaceChildren('Choose your ',el('span',{className:'sr-only',textContent:'examination'}),
  el('span',{className:'hero-word-window',ariaHidden:'true'},
   el('span',{className:'hero-word-track'},...['examination','assessment','test','examination'].map(word=>el('span',{textContent:word})))));
}
function showSubjectPicker(){if(!$('#subjectPicker').open)$('#subjectPicker').showModal()}
function selectSubject(code){
 selectedSubject=code;const subject=SUBJECTS[code];
 $('#introTitle').textContent=subject.title;$('#introDetail').textContent=`${code} examination · 50 questions · 60 minutes`;
 $('#backToSubjects').hidden=false;
 $('#examSubject').textContent=subject.label;
 $('#joinSubject').textContent=`${subject.label} · ${code}. The 60-minute timer starts as soon as you continue.`;
 document.title=`${subject.label} Examination`;
 $('#subjectPicker').close();show('intro');$('#open').focus()
}

function load(d){token=d.token;localStorage.setItem('exam',token);
 if(d.done)return show('done');
 selectedSubject=SUBJECTS[d.subject]?d.subject:'CLC-101';selectSubject(selectedSubject);
 const saved=JSON.parse(localStorage.getItem('ans-'+token)||'{}'),remembered=Number(localStorage.getItem('question-'+token));
 ans={...d.ans,...saved};questions=d.questions;total=questions.length;
 currentQuestion=Number.isInteger(remembered)&&remembered>=0&&remembered<total?remembered:0;end=Date.now()+d.left;
 $('#nav').replaceChildren(...questions.map((_,i)=>el('button',{type:'button',textContent:String(i+1),className:'',onclick:()=>setQuestion(i)})));
 $('#who').textContent=`${d.name}, ${d.roll}`;show('exam');renderQuestion();updateNavigator();progress();
 clearInterval(tick);tick=setInterval(clock,500);clock()}

function renderQuestion(shouldScroll=false){const q=questions[currentQuestion],i=currentQuestion;
 const prompt=el('h1',{className:'q-prompt',id:'questionPrompt',textContent:q.q,tabIndex:-1});
 const card=el('section',{className:'question-card'},
  el('div',{className:'question-heading'},
   el('span',{className:'q-index',textContent:`QUESTION ${String(i+1).padStart(2,'0')}`}),prompt));
 card.setAttribute('aria-labelledby','questionPrompt');
 const options=el('fieldset',{className:'answer-options'});
 options.setAttribute('aria-labelledby','questionPrompt');
 options.append(el('legend',{className:'sr-only',textContent:'Choose one answer'}),
  ...q.o.map((text,j)=>el('label',{className:'opt'},
   el('span',{className:'opt-key',textContent:String.fromCharCode(65+j),ariaHidden:true}),
   el('span',{className:'opt-text',textContent:text}),
   el('input',{type:'radio',name:'q'+i,checked:ans[i]===j,onchange:()=>pick(i,j)}))));
 card.append(options);
 $('#list').replaceChildren(card);
 $('#previousQuestion').disabled=i===0;
 $('#nextQuestion').textContent=i===total-1?'Review & submit':'Next question →';
 $('#nextQuestion').setAttribute('aria-label',i===total-1?'Review and submit the exam':'Go to the next question');
 $('#questionPosition').textContent=`Question ${i+1} of ${total}`;
 if(shouldScroll&&matchMedia('(max-width: 820px)').matches)card.scrollIntoView({block:'start',
  behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
 $('#questionPrompt').focus({preventScroll:true})}

function updateNavigator(){Array.from($('#nav').children).forEach((button,i)=>{
  const answered=Number.isInteger(ans[i])&&ans[i]>=0&&ans[i]<=3;
  button.className=[answered?'on':'',i===currentQuestion?'current':''].filter(Boolean).join(' ');
  button.setAttribute('aria-label',`Question ${i+1}${answered?', answered':', not answered'}`);
  if(i===currentQuestion){
   button.setAttribute('aria-current','step');
   if(matchMedia('(max-width: 820px)').matches){
    const nav=$('#nav'),navRect=nav.getBoundingClientRect(),buttonRect=button.getBoundingClientRect();
    nav.scrollTo({left:nav.scrollLeft+buttonRect.left-navRect.left-(nav.clientWidth-button.clientWidth)/2,
     behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'})
   }
  }else button.removeAttribute('aria-current')
 })}
function setQuestion(index){if(!Number.isInteger(index)||index<0||index>=total)return;
 currentQuestion=index;localStorage.setItem('question-'+token,String(index));renderQuestion(true);updateNavigator()}
function nextQuestion(){if(currentQuestion<total-1){setQuestion(currentQuestion+1);return}
 const unanswered=Array.from({length:total},(_,i)=>i).find(i=>!Number.isInteger(ans[i])||ans[i]<0||ans[i]>3);
 if(unanswered!==undefined){$('#submitHint').textContent=`Question ${unanswered+1} is unanswered. Complete it before submitting.`;setQuestion(unanswered);return}
 openSubmitConfirmation()}
function openSubmitConfirmation(){$('#warn').textContent='You have answered all questions. After submission, your answers cannot be changed.';$('#confirm').returnValue='';$('#confirm').showModal()}

function answeredCount(){return Array.from({length:total},(_,i)=>Number.isInteger(ans[i])&&ans[i]>=0&&ans[i]<=3).filter(Boolean).length}
function progress(){const n=answeredCount(),complete=n===total;$('#count').textContent=`${n} of ${total}`;$('#fill').style.width=n/total*100+'%';
 const bar=$('.bar');bar.setAttribute('aria-valuemax',total);bar.setAttribute('aria-valuenow',n);
 $('#submit').disabled=!complete||sending;$('#submitHint').textContent=complete?'All questions answered. You can submit the exam.':`Answer all ${total} questions to enable submission.`}
function pick(i,j){ans[i]=j;localStorage.setItem('ans-'+token,JSON.stringify(ans));updateNavigator();progress();
 api('save',{token,ans}).then(d=>{$('#net').textContent='';if(d.done)finished()}).catch(()=>$('#net').textContent='Connection lost. Your answers are kept on this device.')}
function clock(){const s=Math.max(0,Math.ceil((end-Date.now())/1000)),c=$('#clock');
 c.textContent=String(s/60|0).padStart(2,'0')+':'+String(s%60).padStart(2,'0');c.classList.toggle('low',s<=300);if(!s)submit(true)}
function finished(){clearInterval(tick);$('#confirm').close();$('#list').replaceChildren();show('done')}
async function submit(timeExpired=false){if(sending)return;
 if(!timeExpired&&answeredCount()<total){$('#net').textContent=`Answer all ${total-answeredCount()} remaining questions before submitting.`;return}
 sending=true;$('#submit').disabled=true;
 try{await api('submit',{token,ans});finished()}
 catch(e){if(e.status===400)$('#net').textContent=e.message;
  else{$('#net').textContent='Could not submit yet. Retrying, keep this page open.';setTimeout(()=>submit(timeExpired),3000)}}
 finally{sending=false;progress()}}

document.querySelectorAll('.subject-option').forEach(button=>{
 button.onclick=()=>selectSubject(button.dataset.subject)
});
$('#open').onclick=()=>{if(!selectedSubject){showSubjectPicker();return}$('#join').showModal()};
$('#backToSubjects').onclick=showSubjectPicker;
$('#join form').onsubmit=async e=>{e.preventDefault();const b=e.target.querySelector('.primary');b.disabled=true;
 try{load(await api('start',{...Object.fromEntries(new FormData(e.target)),subject:selectedSubject}));$('#join').close();e.target.reset()}
 catch(x){e.target.querySelector('.err').textContent=x.message}b.disabled=false};
$('#previousQuestion').onclick=()=>setQuestion(currentQuestion-1);
$('#nextQuestion').onclick=nextQuestion;
$('#submit').onclick=openSubmitConfirmation;
$('#confirm').onclose=()=>{if($('#confirm').returnValue==='yes')submit()};
$('#next').onclick=()=>{localStorage.removeItem('ans-'+token);localStorage.removeItem('question-'+token);localStorage.removeItem('exam');token=null;selectedSubject=null;document.title='College Examinations';$('#backToSubjects').hidden=true;restoreHomeTitle();$('#introDetail').textContent='50 questions, 60 minutes.';show('intro')};

let data=[],adminSubject=null,adminLoaded=false;
function renderAdminHome(){
 $('#adminOverviewStats').textContent=adminLoaded
  ?`${data.length} exam records across all subjects`
  :'Loading submissions…';
 $('#adminSubjects').replaceChildren(...Object.entries(SUBJECTS).map(([code,subject])=>{
  const records=data.filter(row=>row.subject===code),finished=records.filter(row=>row.status!=='In progress').length;
  return el('button',{type:'button',className:'admin-subject-card',onclick:()=>openAdminSubject(code),
   'aria-label':`Open ${subject.label} submissions`},
   el('span',{className:'admin-subject-code',textContent:code}),
   el('strong',{textContent:subject.label}),
   el('span',{className:'admin-subject-description',textContent:subject.title}),
   el('span',{className:'admin-subject-count',textContent:adminLoaded
    ?`${records.length} ${records.length===1?'student':'students'} · ${finished} finished`:'Loading submissions…'}),
   el('span',{className:'admin-card-arrow',textContent:'›',ariaHidden:true}))
 }))
}
function openAdminSubject(code){
 if(!Object.prototype.hasOwnProperty.call(SUBJECTS,code))return;
 adminSubject=code;$('#adminSubjectCode').textContent=code;
 $('#adminSubjectTitle').textContent=SUBJECTS[code].label;$('#find').value='';
 $('#adminHome').hidden=true;$('#adminSubjectPanel').hidden=false;table()
}
function table(){if(!adminSubject)return;
 const f=$('#find').value.toLowerCase(),records=data.filter(r=>r.subject===adminSubject);
 const filtered=records.filter(r=>`${r.name} ${r.roll} ${r.stream} ${r.subjectName}`.toLowerCase().includes(f));
 $('#stats').textContent=`${filtered.length} matching · ${records.length} total · ${records.filter(r=>r.status!=='In progress').length} finished`;
 $('#emptyResults').textContent=records.length?'No submissions match your search.':'No submissions for this subject yet.';
 $('#emptyResults').hidden=filtered.length!==0;$('.scroll').hidden=filtered.length===0;
 $('#tbody').replaceChildren(...filtered.map(r=>{
  const cells=[r.name,r.roll,r.stream,r.subjectName,r.status,r.answered,r.score,r.started,r.submitted,r.minutes].map(v=>el('td',{textContent:v==null?'':v}));
  const actions=el('td',{className:'row-actions'},
   el('button',{type:'button',className:'ghost row-action',textContent:'Edit',onclick:()=>editStudent(r)}),
   el('button',{type:'button',className:'row-action danger',textContent:'Delete',onclick:()=>confirmDelete(r)}));
  return el('tr',{},...cells,actions)
 }))}
function setAdminMessage(text,type){const message=$('#adminMessage');message.textContent=text;message.className=text?type||'success':''}
async function refreshAdmin(){if(refreshing||!adminKey)return;refreshing=true;
 try{const rows=await adminGet('rows');if(!Array.isArray(rows))throw new Error('The server returned an invalid student list.');data=rows;adminLoaded=true;renderAdminHome();if(adminSubject)table()}
 catch(error){setAdminMessage(error.message,'error')}
 finally{refreshing=false}}
function adminActionError(error){return error.status===404&&error.message==='Session not found.'
 ?'The exam server is running an older version. Restart it, then log in again.'
 :error.message}
function editStudent(r){const form=$('#editForm');form.dataset.originalRoll=r.roll;
 form.dataset.subject=r.subject||'CLC-101';
 form.elements.namedItem('name').value=r.name;form.elements.namedItem('newRoll').value=r.roll;form.elements.namedItem('stream').value=r.stream;
 form.querySelector('.err').textContent='';$('#editStudent').showModal()}
function confirmDelete(r){pendingDeleteRoll=r.roll;pendingDeleteSubject=r.subject||'CLC-101';$('#deleteTarget').textContent=`${r.name} (${r.roll}) - ${r.stream} - ${r.subjectName}`;
 $('#deleteWarning').textContent=r.status==='In progress'?`This ends the active exam and lets this roll number start ${r.subjectName} again.`:`This permanently removes the result and lets this roll number start ${r.subjectName} again.`;
 $('#deleteForm').querySelector('.err').textContent='';$('#deleteConfirm').showModal()}
$('#find').oninput=table;
$('#adminBtn').onclick=()=>$('#login').showModal();
$('#login form').onsubmit=async e=>{e.preventDefault();const err=e.target.querySelector('.err');
 try{const{key}=await api('admin',Object.fromEntries(new FormData(e.target)));e.target.reset();err.textContent='';$('#login').close();
  adminKey=key;data=[];adminSubject=null;adminLoaded=false;$('#adminHome').hidden=false;$('#adminSubjectPanel').hidden=true;
  setAdminMessage('');renderAdminHome();$('#board').showModal();refreshAdmin();clearInterval(pollTimer);pollTimer=setInterval(refreshAdmin,3000)}
 catch(x){err.textContent=x.message}};
$('#adminBack').onclick=()=>{adminSubject=null;$('#adminSubjectPanel').hidden=true;$('#adminHome').hidden=false;renderAdminHome()};
async function downloadExcel(subject){
 const query=subject?`?subject=${encodeURIComponent(subject)}`:'';
 try{const response=await fetch(`/api/export${query}`,{headers:{Authorization:`Bearer ${adminKey}`},cache:'no-store'});
  if(!response.ok){let result;try{result=await response.json()}catch{result={}}throw Object.assign(new Error(result.error||'Could not download the results.'),{status:response.status})}
  const url=URL.createObjectURL(await response.blob()),link=document.createElement('a');link.href=url;
  link.download=subject?`${subject.toLowerCase()}-exam-results.xlsx`:'exam-results.xlsx';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
 catch(error){setAdminMessage(error.message,'error')}}
$('#dlAll').onclick=()=>downloadExcel();
$('#dl').onclick=()=>{if(adminSubject)downloadExcel(adminSubject)};
$('#editForm').onsubmit=async e=>{e.preventDefault();const form=e.currentTarget,button=form.querySelector('[type=submit]'),err=form.querySelector('.err'),originalRoll=form.dataset.originalRoll,subject=form.dataset.subject;
 const changes={name:form.elements.namedItem('name').value,newRoll:form.elements.namedItem('newRoll').value,stream:form.elements.namedItem('stream').value};
 button.disabled=true;err.textContent='';
 try{await api('admin/update',{key:adminKey,roll:originalRoll,subject,...changes});
  const student=data.find(r=>r.roll===originalRoll&&r.subject===subject);if(student)Object.assign(student,{name:changes.name.trim(),roll:changes.newRoll.trim(),stream:changes.stream.trim()});
  table();setAdminMessage('Student details updated.');$('#editStudent').close()}
 catch(x){err.textContent=adminActionError(x)}
 finally{button.disabled=false}};
$('#deleteForm').onsubmit=async e=>{e.preventDefault();const form=e.currentTarget,button=form.querySelector('[type=submit]'),err=form.querySelector('.err'),roll=pendingDeleteRoll;
 if(!roll){err.textContent='Select a student record to delete.';return}
 button.disabled=true;err.textContent='';
 try{await api('admin/delete',{key:adminKey,roll,subject:pendingDeleteSubject});data=data.filter(r=>r.roll!==roll||r.subject!==pendingDeleteSubject);table();setAdminMessage('Student record deleted.');$('#deleteConfirm').close()}
 catch(x){err.textContent=adminActionError(x)}
 finally{button.disabled=false}};
document.querySelectorAll('.close').forEach(b=>b.onclick=()=>b.closest('dialog').close());
$('#deleteConfirm').onclose=()=>{pendingDeleteRoll=null;pendingDeleteSubject=null};
$('#board').onclose=()=>{clearInterval(pollTimer);pollTimer=null;adminKey=null;data=[];adminSubject=null;adminLoaded=false;
 $('#adminSubjects').replaceChildren();$('#tbody').replaceChildren();$('#adminHome').hidden=false;$('#adminSubjectPanel').hidden=true;setAdminMessage('')};
if(token)api('resume',{token}).then(load).catch(e=>{if(e.status===404){localStorage.removeItem('exam');token=null;show('intro')}});
