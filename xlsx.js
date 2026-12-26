const T=[...Array(256)].map((_,n)=>{for(let k=0;k<8;k++)n=n&1?0xEDB88320^(n>>>1):n>>>1;return n>>>0});
const crc=b=>{let c=~0;for(const x of b)c=T[(c^x)&255]^(c>>>8);return ~c>>>0};

function zip(files){const out=[],dir=[];let off=0;
 for(const[name,text]of files){const n=Buffer.from(name),d=Buffer.from(text),h=Buffer.alloc(30),c=Buffer.alloc(46);
  h.writeUInt32LE(0x04034b50);h.writeUInt16LE(20,4);h.writeUInt16LE(33,12);h.writeUInt32LE(crc(d),14);h.writeUInt32LE(d.length,18);h.writeUInt32LE(d.length,22);h.writeUInt16LE(n.length,26);
  c.writeUInt32LE(0x02014b50);c.writeUInt16LE(20,4);h.copy(c,6,4,30);c.writeUInt32LE(off,42);
  out.push(h,n,d);dir.push(c,n);off+=30+n.length+d.length}
 const cd=Buffer.concat(dir),e=Buffer.alloc(22);e.writeUInt32LE(0x06054b50);e.writeUInt16LE(files.length,8);e.writeUInt16LE(files.length,10);e.writeUInt32LE(cd.length,12);e.writeUInt32LE(off,16);
 return Buffer.concat([...out,cd,e])}

function createXlsx(rows){
 const esc=v=>String(v).replace(/[\x00-\x1f]/g,' ').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
 const fields=['name','roll','stream','subjectName','status','answered','score','started','submitted','minutes'];
 const data=[['Full Name','Roll No','Stream','Subject','Status','Answered','Score (of 50)','Started','Submitted','Minutes'],...rows.map(r=>fields.map(field=>r[field]??''))];
 const sheet=data.map(r=>'<row>'+r.map(v=>typeof v==='number'?`<c><v>${v}</v></c>`:`<c t="inlineStr"><is><t>${esc(v)}</t></is></c>`).join('')+'</row>').join('');
 const x='<?xml version="1.0" encoding="UTF-8"?>',r='http://schemas.openxmlformats.org/',m=r+'spreadsheetml/2006/main',o=r+'officeDocument/2006/relationships',ct='application/vnd.openxmlformats-officedocument.spreadsheetml.';
 const rel=(t,to)=>`${x}<Relationships xmlns="${r}package/2006/relationships"><Relationship Id="rId1" Type="${o}/${t}" Target="${to}"/></Relationships>`;
 return zip([['[Content_Types].xml',`${x}<Types xmlns="${r}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${ct}sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${ct}worksheet+xml"/></Types>`],
  ['_rels/.rels',rel('officeDocument','xl/workbook.xml')],
  ['xl/workbook.xml',`${x}<workbook xmlns="${m}" xmlns:r="${o}"><sheets><sheet name="Results" sheetId="1" r:id="rId1"/></sheets></workbook>`],
  ['xl/_rels/workbook.xml.rels',rel('worksheet','worksheets/sheet1.xml')],
  ['xl/worksheets/sheet1.xml',`${x}<worksheet xmlns="${m}"><cols><col min="1" max="10" width="20" customWidth="1"/></cols><sheetData>${sheet}</sheetData></worksheet>`]])
}

module.exports={createXlsx};
