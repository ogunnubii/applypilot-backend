import {applicationEvidence} from './operation-evidence.js';
import {postingKey} from './application-dedup.js';
import {canonicalJobURL} from './form-policy.js';

export function installCampaignAttribution(db){
 db.exec(`CREATE TABLE IF NOT EXISTS campaign_attribution_baselines(
  user_id TEXT PRIMARY KEY, since TEXT NOT NULL, lane TEXT NOT NULL, identities TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS campaign_attribution_marks(
  user_id TEXT NOT NULL, kind TEXT NOT NULL, target TEXT NOT NULL, happened_at TEXT NOT NULL,
  recorded_at TEXT NOT NULL, reference TEXT NOT NULL, PRIMARY KEY(user_id,kind,target));`);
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

const helpTypes=new Set(['human_assistance','answer_saved','resumed','manual_submission','manual_submission_retry','manual_confirmation']);
function category(db,uid,job,events,marks,sourceBatch){
 const own=(marks.get(job.id)||[]).filter(mark=>mark.happened_at<=job.received);
 const automaticIntent=events.some(e=>e.type==='automatic_submission');
 const automatic=automaticIntent&&events.some(e=>e.type==='completion_tracking');
 const manual=events.some(e=>e.type==='manual_submission'||e.type==='manual_submission_retry');
 const direct=own.some(mark=>mark.kind==='direct-submit');
 if(direct)return automaticIntent?'unknown':'directChatGPT';
 if(!automatic||manual)return 'unknown';
 if(own.some(mark=>mark.kind==='job-source'||mark.kind==='job-help')||sourceBatch?.marked)return 'assisted';
 if(sourceBatch)return 'unknown';
 if(events.some(e=>helpTypes.has(e.type)||['assistance_boundary','paused','needs_review'].includes(e.type)||e.type==='queued'&&e.message.startsWith('Missing answers saved')||e.type==='submitted'&&e.message.includes('human handoff')))return 'unknown';
 // Only the server's discovery event ties a role to an existing account-owned search.
 const found=events.find(e=>e.type==='discovered');
 if(found){
  let record;try{record=JSON.parse(found.message)}catch{return 'unknown';}
  if(typeof record?.searchId==='string'&&db.prepare('SELECT 1 FROM searches WHERE id=? AND user_id=? AND applicant_id=?').get(record.searchId,uid,job.applicant_id))return 'independent';
 }
 return 'unknown';
}

export function campaignAttribution(db,uid){
 const anchor=db.prepare('SELECT since,identities FROM campaign_attribution_baselines WHERE user_id=?').get(uid);
 if(!anchor)return {configured:false};
 const historicalSends=JSON.parse(anchor.identities).length;
 const counts={independent:0,assisted:0,directChatGPT:0,unknown:0};
 const marks=new Map();
 for(const mark of db.prepare("SELECT kind,target,happened_at FROM campaign_attribution_marks WHERE user_id=? AND kind!='batch-source'").all(uid)){
  if(!marks.has(mark.target))marks.set(mark.target,[]);
  marks.get(mark.target).push(mark);
 }
 const entries=db.prepare(`SELECT j.id,j.applicant_id,j.title,j.company,j.url,j.confirmation,e.rowid AS receipt_id,e.at
  FROM jobs j JOIN events e ON e.job_id=j.id AND e.rowid=(SELECT MIN(r.rowid) FROM events r WHERE r.job_id=j.id AND r.type IN ('submitted','manual_confirmation'))
  WHERE j.user_id=? AND julianday(e.at)>julianday(?) ORDER BY julianday(e.at),e.rowid`).all(uid,anchor.since);
 const historical=db.prepare(`SELECT 1 FROM json_each(?) b WHERE campaign_ledger_match(?,?,?,json_extract(b.value,'$[0]'),json_extract(b.value,'$[1]'),json_extract(b.value,'$[2]'),json_extract(b.value,'$[3]'))>0 LIMIT 1`);
 const trail=db.prepare('SELECT type,message FROM events WHERE job_id=? AND rowid<=? ORDER BY rowid');
 const sourced=db.prepare(`SELECT MAX(m.target IS NOT NULL) AS marked FROM funnel_items f LEFT JOIN campaign_attribution_marks m
  ON m.user_id=f.user_id AND m.target=f.batch_id AND m.kind='batch-source' AND julianday(m.happened_at)<=julianday(?)
  WHERE f.user_id=? AND f.job_id=? AND f.status!='duplicate' HAVING COUNT(*)>0`);
 const unique=new Map();
 for(const job of entries){
  if(!applicationEvidence({...job,receipt_event:true}).confirmed||historical.get(anchor.identities,job.company,job.title,job.url))continue;
  let key;try{key=postingKey(job.url)||canonicalJobURL(job.url)}catch{continue;}
  job.received=new Date(job.at).toISOString();
  const result=category(db,uid,job,trail.all(job.id,job.receipt_id),marks,sourced.get(job.at,uid,job.id));
  const existing=unique.get(key);
  if(existing){if(existing.category!==result)existing.category='unknown';continue;}
  unique.set(key,{jobId:job.id,company:job.company,title:job.title,url:job.url,received:job.received,category:result});
 }
 const receipts=[...unique.values()];
 for(const receipt of receipts)counts[receipt.category]++;
 return {configured:true,since:anchor.since,historicalSends,newConfirmed:receipts.length,totalSends:historicalSends+receipts.length,counts,receipts:receipts.slice(-50).reverse()};
}
