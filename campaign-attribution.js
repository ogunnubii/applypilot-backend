import {applicationEvidence} from './operation-evidence.js';
import {postingKey} from './application-dedup.js';
import {canonicalJobURL} from './form-policy.js';
import {transientPreparationFailure} from './automatic-campaign.js';

export function installCampaignAttribution(db){
 db.exec(`CREATE TABLE IF NOT EXISTS campaign_attribution_baselines(
  user_id TEXT PRIMARY KEY, since TEXT NOT NULL, lane TEXT NOT NULL, identities TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS campaign_attribution_marks(
  user_id TEXT NOT NULL, kind TEXT NOT NULL, target TEXT NOT NULL, happened_at TEXT NOT NULL,
  recorded_at TEXT NOT NULL, reference TEXT NOT NULL, PRIMARY KEY(user_id,kind,target));
 CREATE TABLE IF NOT EXISTS campaign_ledger_receipts(
  user_id TEXT NOT NULL, ledger_id INTEGER NOT NULL, reference TEXT NOT NULL, recorded_at TEXT NOT NULL,
  PRIMARY KEY(user_id,ledger_id), UNIQUE(user_id,reference));`);
}

// Called by the operator only after checking the employer's original reply.
export function recordLedgerReceipt(db,uid,ledgerId,reference){
 const link=new URL(reference);
 if(link.origin!=='https://mail.google.com'||!/^#(?:all|inbox)\/[\da-f]+$/i.test(link.hash))throw Error('Use the employer message permalink.');
 const entry=db.prepare('SELECT outcome FROM campaign_ledger_entries WHERE id=? AND user_id=?').get(ledgerId,uid);
 if(entry?.outcome!=='email')throw Error('Select an existing emailed application for this account.');
 db.prepare('INSERT INTO campaign_ledger_receipts VALUES(?,?,?,?) ON CONFLICT(user_id,ledger_id) DO NOTHING')
   .run(uid,ledgerId,link.href,new Date().toISOString());
 return {recorded:true,ledgerId};
}

function isoDate(value){
 const time=Date.parse(value);
 if(!Number.isFinite(time)||time>Date.now())throw Error('Choose a valid past timestamp with a timezone.');
 if(!/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/i.test(String(value)))throw Error('Include the timestamp timezone.');
 return new Date(time).toISOString();
}

// Freeze the historical identities. Other held or drafted jobs never enter the baseline.
export function anchorCampaignAttribution(db,uid,lane,cutoff,expectedCount,extraLedgerIds=[]){
 const since=isoDate(cutoff);
 if(!Number.isSafeInteger(expectedCount)||expectedCount<0)throw Error('Invalid baseline count.');
 const rows=db.prepare(`SELECT id,employer_key,role_key,req_key,posting_key,outcome,submitted_at FROM campaign_ledger_entries WHERE user_id=? AND lane=? ORDER BY id`).all(uid,lane);
 const extra=new Set(extraLedgerIds);
 const selected=rows.filter(row=>Number.isFinite(Date.parse(row.submitted_at))&&Date.parse(row.submitted_at)<=Date.parse(since)&&(['portal','email'].includes(row.outcome)||extra.has(row.id)));
 if(selected.length!==expectedCount||extraLedgerIds.some(id=>!selected.some(row=>row.id===id)))throw Error('Dated tracker rows do not match the supplied baseline and exceptions.');
 const identities=JSON.stringify(selected.map(({employer_key,role_key,req_key,posting_key})=>[employer_key,role_key,req_key,posting_key]));
 db.prepare('INSERT INTO campaign_attribution_baselines VALUES(?,?,?,?) ON CONFLICT(user_id) DO NOTHING').run(uid,since,lane,identities);
 const saved=db.prepare('SELECT since,lane,identities FROM campaign_attribution_baselines WHERE user_id=?').get(uid);
 if(saved.since!==since||saved.lane!==lane||saved.identities!==identities)throw Error('A different baseline is already recorded for this account.');
 return {since,historicalSends:expectedCount};
}

// Local operator provenance only. Public intake request data is never an attribution mark.
export function markCampaignContribution(db,uid,kind,target,reference,when){
 if(!['batch-source','job-source','job-help','direct-submit'].includes(kind))throw Error('Unknown contribution.');
 if(typeof reference!=='string'||!reference.trim()||reference.trim().length>500)throw Error('Supply a short reference for this contribution.');
 const batch=kind==='batch-source';
 const row=db.prepare(batch?'SELECT created_at FROM funnel_batches WHERE user_id=? AND id=?':'SELECT created_at FROM jobs WHERE user_id=? AND id=?').get(uid,target);
 if(!row)throw Error('The target does not belong to this account.');
 const at=new Date().toISOString();
 const happenedAt=isoDate(batch?row.created_at:when||at);
 const result=db.prepare('INSERT INTO campaign_attribution_marks VALUES(?,?,?,?,?,?) ON CONFLICT(user_id,kind,target) DO NOTHING').run(uid,kind,target,happenedAt,at,reference.trim());
 return {recorded:!!result.changes,kind,target};
}

const helpTypes=new Set(['human_assistance','answer_saved','resumed']);
function humanHelp(event){
 return helpTypes.has(event.type)||event.type==='queued'&&event.message.startsWith('Missing answers saved')||event.type==='submitted'&&event.message.includes('human handoff');
}

// Only the worker emits this ordered recovery trail after it has checked the
// absence of submission evidence and recorded closure of the previous browser.
function independentPreparation(events,{strictClosure=false}={}){
 let tracking=false,submitted=false,recovery=null;
 for(const event of events){
  switch(event.type){
   case 'completion_tracking':tracking=true;break;
   case 'handoff':case 'assistance_boundary':case 'paused':case 'manual_confirmation':return false;
   case 'needs_review':
    if(submitted||recovery||!transientPreparationFailure(event.message))return false;
    recovery='failed';break;
   case 'handoff_closed':
    if(recovery==='failed')recovery='closed';
    else if(strictClosure)return false;
    break;
   case 'automatic_recovery_scheduled':
    if(recovery!=='closed')return false;
    recovery='scheduled';break;
   case 'automatic_preparation_recovery':
    if(recovery!=='scheduled')return false;
    recovery=null;break;
   case 'automatic_submission':
    if(!tracking||submitted||recovery)return false;
    submitted=true;break;
  }
 }
 return submitted&&recovery===null;
}

function sourcedBy(db,uid,job,events,own,sourceBatch){
 if(own.some(mark=>mark.kind==='job-source')||sourceBatch?.marked)return 'chatgpt';
 if(sourceBatch)return sourceBatch.scheduled?'applypilot':'unknown';
 const found=events.find(e=>e.type==='discovered');
 if(!found)return 'unknown';
 try{
  const {searchId}=JSON.parse(found.message);
  if(typeof searchId==='string'&&db.prepare('SELECT 1 FROM searches WHERE id=? AND user_id=? AND applicant_id=?').get(searchId,uid,job.applicant_id))return 'applypilot';
 }catch{}
 return 'unknown';
}

function category(events,own,sourceBatch,source){
 const autoIntents=events.filter(e=>e.type==='automatic_submission').length;
 const manual=events.some(e=>e.type==='manual_submission'||e.type==='manual_submission_retry');
 if(own.some(mark=>mark.kind==='direct-submit'))return autoIntents?'unknown':'directChatGPT';
 if(autoIntents!==1||manual||events.filter(e=>e.type==='submission_started').length>1||!events.some(e=>e.type==='completion_tracking'))return 'unknown';
 const knownHelp=own.some(mark=>mark.kind==='job-help')||events.some(humanHelp);
 if(!knownHelp&&events.some(e=>e.type==='handoff'||e.type==='assistance_boundary'))return 'unknown';
 if(knownHelp||own.some(mark=>mark.kind==='job-source')||sourceBatch?.marked)return 'assisted';
 if(sourceBatch)return source==='applypilot'&&formHandler(events,own,'unknown')==='applypilot'?'independent':'unknown';
 if(!independentPreparation(events))return 'unknown';
 return source==='applypilot'?'independent':'unknown';
}

// Independent form completion has its own evidence. Sourcing a link does not
// fill a field; a Submit intent alone does not prove the worker prepared it.
function formHandler(events,own,result){
 if(result==='directChatGPT')return 'directChatGPT';
 if(own.some(mark=>mark.kind==='direct-submit'))return 'unknown';
 if(result==='assisted'){
  if(own.some(mark=>mark.kind==='job-help'))return 'chatgptAssisted';
  if(events.some(humanHelp))return 'assisted';
 }
 if(events.some(e=>humanHelp(e)||['manual_submission','manual_submission_retry','applicant_reported_submission'].includes(e.type))||
    own.some(mark=>mark.kind==='job-help')||!independentPreparation(events,{strictClosure:true}))return 'unknown';
 const types=events.map(e=>e.type);
 const tracking=types.indexOf('completion_tracking'),prepared=types.indexOf('prepared',tracking+1);
 const started=types.indexOf('submission_started'),automatic=types.indexOf('automatic_submission');
 if(prepared<0||started<=prepared||started!==types.lastIndexOf('submission_started')||automatic<=started||types.at(-1)!=='submitted')return 'unknown';
 return 'applypilot';
}

function summarize(receipts){
 const counts={independent:0,assisted:0,directChatGPT:0,unknown:0};
 const source={chatgpt:0,applypilot:0,unknown:0};
 const forms={applypilot:0,chatgptAssisted:0,assisted:0,directChatGPT:0,unknown:0};
 let chatgptSourcedApplyPilotCompleted=0,chatgptContributed=0;
 for(const row of receipts){
  counts[row.category]++;source[row.sourcedBy]++;forms[row.formHandledBy]++;
  if(row.sourcedBy==='chatgpt'&&row.formHandledBy==='applypilot')chatgptSourcedApplyPilotCompleted++;
  if(row.sourcedBy==='chatgpt'||row.formHandledBy==='chatgptAssisted'||row.formHandledBy==='directChatGPT')chatgptContributed++;
 }
 return {counts,contributions:{source,forms,chatgptSourcedApplyPilotCompleted,chatgptContributed}};
}

export function campaignAttribution(db,uid){
 const anchor=db.prepare('SELECT since,lane,identities FROM campaign_attribution_baselines WHERE user_id=?').get(uid);
 if(!anchor)return {configured:false};
 const historicalSends=JSON.parse(anchor.identities).length;
 // Use the frozen identities to deduplicate the old sends, but count only rows
 // with portal evidence or a separately verified employer message. An emailed
 // application can later acquire a native receipt for the same requisition.
 const confirmedBaseline=new Set(db.prepare(`SELECT DISTINCT b.key AS idx
   FROM json_each(?) b JOIN campaign_ledger_entries l
   ON l.user_id=? AND l.lane=? AND l.employer_key=json_extract(b.value,'$[0]')
   AND l.role_key=json_extract(b.value,'$[1]')
   AND (json_extract(b.value,'$[2]')='' OR l.req_key=json_extract(b.value,'$[2]'))
   AND (json_extract(b.value,'$[3]')='' OR l.posting_key=json_extract(b.value,'$[3]'))
   LEFT JOIN campaign_ledger_receipts r ON r.user_id=l.user_id AND r.ledger_id=l.id
   WHERE l.outcome='portal' OR (l.outcome='email' AND r.ledger_id IS NOT NULL)`).all(anchor.identities,uid,anchor.lane).map(row=>row.idx));
 const marks=new Map();
 for(const mark of db.prepare("SELECT kind,target,happened_at FROM campaign_attribution_marks WHERE user_id=? AND kind!='batch-source'").all(uid)){
  if(!marks.has(mark.target))marks.set(mark.target,[]);
  marks.get(mark.target).push(mark);
 }
 const entries=db.prepare(`SELECT j.id,j.applicant_id,j.title,j.company,j.url,j.confirmation,e.rowid AS receipt_id,e.at
  FROM jobs j JOIN events e ON e.job_id=j.id AND e.rowid=(SELECT MIN(r.rowid) FROM events r WHERE r.job_id=j.id AND r.type IN ('submitted','manual_confirmation'))
  WHERE j.user_id=? AND julianday(e.at)>julianday(?) ORDER BY julianday(e.at),e.rowid`).all(uid,anchor.since);
 const historical=db.prepare(`SELECT b.key AS idx,campaign_ledger_match(?,?,?,json_extract(b.value,'$[0]'),json_extract(b.value,'$[1]'),json_extract(b.value,'$[2]'),json_extract(b.value,'$[3]')) AS strength FROM json_each(?) b WHERE strength>0 ORDER BY strength DESC LIMIT 2`);
 const trail=db.prepare('SELECT type,message FROM events WHERE job_id=? AND rowid<=? ORDER BY rowid');
 // The trusted scheduler writes this table in the same transaction as the intake batch.
 // Older databases and ordinary manual imports carry no such evidence.
 const hasScheduled=db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='pickle_discovery_batches'").get();
 const hasThird=db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='jobappagent_batches'").get();
 const scheduledSources=['pickle_discovery_batches',...(hasThird?['jobappagent_batches']:[])].map(name=>
   "SELECT batch_id,user_id,applicant_id,discovered_at FROM "+name).join(' UNION ALL ');
 const scheduled=hasScheduled?`MIN(EXISTS(SELECT 1 FROM (${scheduledSources}) p JOIN funnel_batches b
  ON b.id=p.batch_id AND b.user_id=p.user_id AND b.applicant_id=p.applicant_id
  WHERE p.batch_id=f.batch_id AND p.user_id=f.user_id AND p.applicant_id=f.applicant_id AND p.applicant_id=j.applicant_id
  AND julianday(p.discovered_at)<=julianday(j.created_at) AND julianday(p.discovered_at)<=julianday(@receipt)))`:'0';
 const sourced=db.prepare(`SELECT MAX(m.target IS NOT NULL) AS marked, ${scheduled} AS scheduled FROM funnel_items f
  JOIN jobs j ON j.id=f.job_id AND j.user_id=f.user_id LEFT JOIN campaign_attribution_marks m
  ON m.user_id=f.user_id AND m.target=f.batch_id AND m.kind='batch-source' AND julianday(m.happened_at)<=julianday(@receipt)
  WHERE f.user_id=@uid AND f.job_id=@job AND f.status!='duplicate' HAVING COUNT(*)>0`);
 const hasAssignments=db.prepare("SELECT COUNT(*) AS n FROM sqlite_schema WHERE type='table' AND name IN ('agent_assignments','employer_receipts')").get().n===2;
 const assignee=hasAssignments?db.prepare(`SELECT a.agent FROM agent_assignments a JOIN employer_receipts r
   ON r.job_id=a.job_id AND r.user_id=a.user_id AND r.owner='hosted-worker'
   WHERE a.user_id=? AND a.job_id=? AND julianday(a.assigned_at)<=julianday(r.attempt_at)`):null;
 const unique=new Map();
 for(const job of entries){
  if(!applicationEvidence({...job,receipt_event:true}).confirmed)continue;
  const overlap=historical.all(job.company,job.title,job.url,anchor.identities);
  if(overlap.length){
   if(overlap[0].strength!==overlap[1]?.strength)confirmedBaseline.add(overlap[0].idx);
   continue;
  }
  let key;try{key=postingKey(job.url)||canonicalJobURL(job.url)}catch{continue;}
  job.received=new Date(job.at).toISOString();
  const own=(marks.get(job.id)||[]).filter(mark=>mark.happened_at<=job.received);
  const sourceBatch=sourced.get({receipt:job.at,uid,job:job.id});
  const events=trail.all(job.id,job.receipt_id);
  const source=sourcedBy(db,uid,job,events,own,sourceBatch);
  const result=category(events,own,sourceBatch,source);
  const form=formHandler(events,own,result);
  const agent=result==='independent'&&form==='applypilot'?assignee?.get(uid,job.id)?.agent??null:null;
  const actor=result==='assisted'?(own.length||sourceBatch?.marked?'chatgpt':'unspecified'):undefined;
  const existing=unique.get(key);
  if(existing){
   if(existing.agent!==agent)existing.agent=null;
   if(existing.sourcedBy!==source)existing.sourcedBy='unknown';
   if(existing.formHandledBy!==form)existing.formHandledBy='unknown';
   if(existing.category!==result){existing.category='unknown';delete existing.assistanceActor;}
   else if(result==='assisted'&&existing.assistanceActor!==actor)existing.assistanceActor='unspecified';
   continue;
  }
  unique.set(key,{jobId:job.id,company:job.company,title:job.title,url:job.url,received:job.received,category:result,agent,sourcedBy:source,formHandledBy:form,...(actor?{assistanceActor:actor}:{})});
 }
 const receipts=[...unique.values()];
 const agentConfirmed={og:0,pickle:0,jobappagent:0};
 for(const row of receipts)if(row.category==='independent'&&row.agent&&Object.hasOwn(agentConfirmed,row.agent))agentConfirmed[row.agent]++;
 const cohort=receipts.slice(0,25);
 return {configured:true,agentConfirmed,since:anchor.since,historicalSends,historicalConfirmed:confirmedBaseline.size,
  newConfirmed:receipts.length,totalConfirmed:confirmedBaseline.size+receipts.length,totalSends:historicalSends+receipts.length,
  ...summarize(receipts),receipts:receipts.slice(-50).reverse(),
  milestone:{target:25,confirmed:cohort.length,...summarize(cohort),receipts:cohort}};
}
