const DEFAULT_SUBJECT = 'CLC-101';
const rollKey = roll => 'r:' + roll.toUpperCase().replace(/\s/g, '');

const SUBJECTS = {
 'CLC-101': {
  code:'CLC-101',label:'Cloud Computing',title:'Foundations of Cloud Computing',
  bank:require('../questions.json')
 },
 'AML-101': {
  code:'AML-101',label:'AI/ML',title:'Foundations of AI, Python and Data Handling',
  bank:require('../ai-ml-questions.json')
 },
 'FTC-101': {
  code:'FTC-101',label:'AI Integrated Fintech',title:'AI Integrated Fintech',
  bank:require('../ftc101-questions.json')
 },
 'LSCM-101': {
  code:'LSCM-101',label:'Logistics and Supply Chain Management',title:'Logistics and Supply Chain Management',
  bank:require('../lscm-questions.json')
 }
};

function scopedRollKey(subject,roll){
 const key=rollKey(roll);
 return subject===DEFAULT_SUBJECT?key:`${subject}:${key}`;
}

module.exports={DEFAULT_SUBJECT,SUBJECTS,scopedRollKey};
