import {HOSTED_DOCUMENT_TIMEOUT,temporaryOpeningFailure} from './hosted-document.js';
import {randomUUID} from 'node:crypto';
import {preparationCandidateProblem,rotateTitles} from './preparation-campaign.js';
import {currentSearchScope} from './search-scope.js';
import {prioritizeApplications} from './application-diversity.js';
import {metadataFor} from './job-intelligence.js';
import {rankAutomaticJobs} from './campaign-ranking.js';
import {campaignLedgerSummary,campaignLedgerLanes,campaignLedgerProblem,campaignLedgerOutcomeForJob} from './campaign-ledger.js';
import {freshNativeAssessment} from './native-posting.js';
import {externalPreparationProblem} from './preparation-handoff.js';
import {sameApplication} from './application-dedup.js';
import {operationSnapshot} from './operation-evidence.js';
import {jobRequiresApplicantWriting,applicantWritingMessage} from './applicant-writing.js';

export function installAutomaticCampaign(db){
 const standalone=!db.isTransaction;
 if(standalone)db.exec('BEGIN IMMEDIATE');
 try{
  db.exec(`CREATE TABLE IF NOT EXISTS automatic_campaigns(user_id TEXT PRIMARY KEY,id TEXT NOT NULL UNIQUE,applicant_id TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 0,batch_size INTEGER NOT NULL DEFAULT 20,current_batch INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS automatic_batches(campaign_id TEXT NOT NULL,number INTEGER NOT NULL,opened_at TEXT NOT NULL,closed_at TEXT,PRIMARY KEY(campaign_id,number));
 CREATE TABLE IF NOT EXISTS automatic_members(job_id TEXT PRIMARY KEY,user_id TEXT NOT NULL,campaign_id TEXT NOT NULL,batch_number INTEGER NOT NULL,position INTEGER NOT NULL,title_group TEXT NOT NULL,outcome TEXT NOT NULL DEFAULT 'pending',reason TEXT,selected_at TEXT NOT NULL,settled_at TEXT);
 CREATE TABLE IF NOT EXISTS automatic_submission_slots(campaign_id TEXT NOT NULL,job_id TEXT NOT NULL,company TEXT,title TEXT,url TEXT,PRIMARY KEY(campaign_id,job_id));
 CREATE TABLE IF NOT EXISTS automatic_preparation_recovery(job_id TEXT PRIMARY KEY,retries INTEGER NOT NULL DEFAULT 0,next_at TEXT,last_failure INTEGER NOT NULL);`);
  const slotColumns=db.prepare('PRAGMA table_info(automatic_submission_slots)').all();
  for(const name of ['company','title','url'])if(!slotColumns.some(c=>c.name===name))db.exec('ALTER TABLE automatic_submission_slots ADD COLUMN '+name+' TEXT');
  if(!slotColumns.some(c=>c.name==='url')){
   db.exec('UPDATE automatic_submission_slots SET (company,title,url)=(SELECT company,title,url FROM jobs WHERE id=automatic_submission_slots.job_id)');
  }
  const columns=db.prepare('PRAGMA table_info(automatic_campaigns)').all();
  if(!columns.some(c=>c.name==='mode'))db.exec("ALTER TABLE automatic_campaigns ADD COLUMN mode TEXT NOT NULL DEFAULT 'automatic'");
  if(!columns.some(c=>c.name==='submission_limit'))db.exec("ALTER TABLE automatic_campaigns ADD COLUMN submission_limit INTEGER NOT NULL DEFAULT 20");
  if(!columns.some(c=>c.name==='continuous'))db.exec('ALTER TABLE automatic_campaigns ADD COLUMN continuous INTEGER NOT NULL DEFAULT 0');
  if(!columns.some(c=>c.name==='executor'))db.exec("ALTER TABLE automatic_campaigns ADD COLUMN executor TEXT NOT NULL DEFAULT 'hosted'");
  if(!columns.some(c=>c.name==='ledger_lane'))db.exec('ALTER TABLE automatic_campaigns ADD COLUMN ledger_lane TEXT');
  if(standalone)db.exec('COMMIT');
 }catch(error){if(standalone)db.exec('ROLLBACK');throw error;}
}
const defaultSubmissionLimit=20;
const capMessage='Submission limit reached. Pending receipt checks already use a slot.';
function submissionSlots(db,c){
 const attempted=db.prepare(`SELECT job_id FROM automatic_submission_slots WHERE campaign_id=? UNION SELECT j.id FROM automatic_members m JOIN jobs j ON j.id=m.job_id
 WHERE m.campaign_id=? AND (j.local_attempt_at IS NOT NULL OR COALESCE(j.confirmation,'')<>''
 OR j.local_phase IN ('verifying','uncertain','submitted') OR j.challenge IN ('Unconfirmed submission','Submission in progress')
 OR EXISTS(SELECT 1 FROM autonomous_attempts a WHERE a.job_id=j.id)
 OR EXISTS(SELECT 1 FROM events e WHERE e.job_id=j.id AND e.type IN ('submission_started','manual_submission','automatic_submission','applicant_reported_submission','submitted','manual_confirmation')))`).all(c.id,c.id);
 const removed=c.ledger_lane?db.prepare('SELECT s.company,s.title,s.url FROM automatic_submission_slots s WHERE s.campaign_id=? AND s.url IS NOT NULL AND NOT EXISTS(SELECT 1 FROM jobs j WHERE j.id=s.job_id)').all(c.id):[];
 const imported=campaignLedgerSummary(db,c.user_id,c.ledger_lane,{excludeJobIds:attempted.map(row=>row.job_id),excludeJobs:removed});
 return attempted.length+imported.total;
}
function maxSubmissions(c){return c.continuous?Infinity:c.submission_limit??defaultSubmissionLimit;}
export function recheckImportedCampaignLimit(db,uid){
 const c=automaticCampaign(db,uid);
 if(c?.enabled&&c.mode==='automatic'&&!c.continuous&&submissionSlots(db,c)>=maxSubmissions(c))db.prepare('UPDATE automatic_campaigns SET enabled=0 WHERE user_id=?').run(uid);
}
const now=()=>new Date().toISOString();
function installed(db){return !!db.prepare("SELECT 1 FROM sqlite_master WHERE name='automatic_campaigns' AND type='table'").get();}
export function automaticCampaign(db,uid){return installed(db)?db.prepare('SELECT * FROM automatic_campaigns WHERE user_id=?').get(uid):null;}
export function automaticMember(db,j){return j&&installed(db)?db.prepare('SELECT * FROM automatic_members WHERE job_id=? AND user_id=?').get(j.id,j.user_id):null;}
function submissionStarted(db,j){return !!j.local_attempt_at||['verifying','uncertain','submitted'].includes(j.local_phase)||['Submission in progress','Unconfirmed submission'].includes(j.challenge)||!!db.prepare('SELECT 1 FROM autonomous_attempts WHERE job_id=?').get(j.id)||!!db.prepare("SELECT 1 FROM events WHERE job_id=? AND type IN ('submission_started','manual_submission','automatic_submission','applicant_reported_submission','submitted','manual_confirmation') LIMIT 1").get(j.id);}
function receiptRoute(db,uid,id){
 if(!db.prepare("SELECT 1 FROM sqlite_master WHERE name='employer_receipts' AND type='table'").get())return null;
 const observed=db.prepare('SELECT receipt_url FROM employer_receipts WHERE user_id=? AND job_id=?').get(uid,id)?.receipt_url;
 try{return observed?new URL(observed).hostname:null;}catch{return null;}
}
function memberProblem(db,j,executor){
 const reserved=campaignLedgerProblem(db,j)||externalPreparationProblem(db,j);if(reserved)return reserved;
 const problem=preparationCandidateProblem(db,j,{fresh:false});if(problem)return problem;
 if(metadataFor(j).manualReview||globalThis.ApplyPilotPolicy.customApplication(j.url))return 'This employer form requires manual review.';
 if(globalThis.ApplyPilotPolicy.nativeBoard(j.url)){
  if(executor!=='browser')return 'LinkedIn and Indeed applications run only in your own browser.';
  if(!freshNativeAssessment(metadataFor(j)))return 'A fresh eligible LinkedIn/Indeed posting check in your browser is required.';
 }
 return '';
}
export function automaticClaimProblem(db,j){
 const c=automaticCampaign(db,j.user_id);if(!c)return null;
 const member=automaticMember(db,j);
 if(!c.enabled)return 'Automatic campaign is stopped.';
 if(c.mode==='automatic'&&!c.continuous&&submissionSlots(db,c)>=maxSubmissions(c))return capMessage;
 if(!member||member.campaign_id!==c.id||member.batch_number!==c.current_batch||member.outcome!=='pending')return 'This job is outside the current automatic batch.';
 const local=c.executor==='browser';
 const mode=db.prepare('SELECT execution_mode FROM applicants WHERE id=? AND user_id=?').get(c.applicant_id,c.user_id)?.execution_mode;
 if(mode!==(local?'local':'cloud'))return 'The saved profile execution mode changed. Review the campaign before continuing.';
 if(!local&&(j.local_owner||j.status==='local_browser'))return 'This application belongs to an existing local browser.';
 if(local&&(j.status==='running'||j.local_owner&&j.status!=='local_browser'))return 'This application belongs to another executor.';
 if(local&&j.status==='local_browser'&&(!j.local_owner||j.local_phase!=='ready'))return 'This browser application needs review.';
 if(local&&db.prepare("SELECT 1 FROM jobs WHERE user_id=? AND status='local_browser' AND local_phase='ready' AND id!=? LIMIT 1").get(j.user_id,j.id))return 'Another browser application is running.';
 if(db.prepare("SELECT 1 FROM jobs WHERE user_id=? AND status='running' AND id!=? LIMIT 1").get(j.user_id,j.id))return 'Another hosted application is running.';
 if(!['queued',local?'local_browser':'running'].includes(j.status))return 'This application is parked for review.';
 return memberProblem(db,j,c.executor);
}
// The caller holds BEGIN IMMEDIATE through both the slot and the submit intent.
// A rollback releases both; after commit even a failed/uncertain send keeps its slot.
function reserveCampaignSlot(db,c,j){
 if(!db.isTransaction)throw Error('Reserve a campaign slot inside the submission transaction.');
 const limit=maxSubmissions(c);
 const used=c.continuous?0:submissionSlots(db,c);
 if(!c.enabled||used>=limit)throw Error(capMessage);
 db.prepare('INSERT INTO automatic_submission_slots(campaign_id,job_id,company,title,url) VALUES(?,?,?,?,?)').run(c.id,j.id,j.company,j.title,j.url);
 if(used+1>=limit)db.prepare('UPDATE automatic_campaigns SET enabled=0 WHERE id=?').run(c.id);
}
export function recordAutomaticSubmissionSlot(db,j){
 const c=automaticCampaign(db,j.user_id);
 if(c?.mode==='automatic'&&automaticMember(db,j))reserveCampaignSlot(db,c,j);
}
export function reserveCampaignEmailSlot(db,j){
 const c=automaticCampaign(db,j.user_id);
 if(!c?.enabled||c.mode!=='automatic'||c.applicant_id!==j.applicant_id)throw Error('Employer email requires an active automatic campaign for this profile.');
 const problem=campaignLedgerProblem(db,j)||externalPreparationProblem(db,j);
 if(problem)throw Error(problem);
 if(submissionStarted(db,j)||j.confirmation)throw Error('A prior submission attempt is protected from retries.');
 reserveCampaignSlot(db,c,j);
}
export function automaticAllowsSubmit(db,j){return automaticCampaign(db,j.user_id)?.mode==='automatic'&&!!automaticMember(db,j)&&automaticClaimProblem(db,j)==='';}

// A numbered preparation batch is an explicit mode change, never permission
// to retry an earlier form. Expected batch makes repeated HTTP requests safe.
export function startManualBatch(db,uid,{applicant_id,mode,auto_submit,batch_size=20,expected_batch}={}){
 if(mode!=='prepare_only'||auto_submit!==false||batch_size!==20)throw Error('Choose preparation only; final Submit stays with you.');
 const old=automaticCampaign(db,uid),p=db.prepare('SELECT * FROM applicants WHERE id=? AND user_id=?').get(applicant_id,uid);
 if(!old||old.applicant_id!==applicant_id||old.current_batch!==expected_batch)throw Error('Refresh the campaign before starting its next batch.');
 if(old.enabled)throw Error('Stop the current campaign first.');
 if(!p?.consent||!p.email||!p.resume_path||p.execution_mode!=='cloud'||!currentSearchScope(db,{user_id:uid,applicant_id}))throw Error('A saved hosted profile, resume, consent and enabled search are required.');
 if(db.prepare("SELECT 1 FROM jobs WHERE user_id=? AND status='running'").get(uid))throw Error('Wait for the current form to settle.');
 db.exec('BEGIN IMMEDIATE');try{
  db.prepare('UPDATE automatic_batches SET closed_at=COALESCE(closed_at,?) WHERE campaign_id=? AND number=?').run(now(),old.id,old.current_batch);
  db.prepare("UPDATE automatic_members SET outcome='deferred',reason='Previous batch closed by applicant; history and attempts preserved.',settled_at=? WHERE campaign_id=? AND batch_number=? AND outcome='pending'").run(now(),old.id,old.current_batch);
  db.prepare("UPDATE automatic_campaigns SET mode='prepare_only',executor='hosted',current_batch=current_batch+1,enabled=1 WHERE user_id=?").run(uid);
  db.prepare('UPDATE preparation_campaigns SET enabled=0 WHERE user_id=?').run(uid);
  db.prepare('UPDATE application_batch_preferences SET enabled=0 WHERE user_id=?').run(uid);
  db.prepare('UPDATE work_focus SET enabled=0,auto_submit=0,skip_blocked=0,job_id=NULL WHERE user_id=?').run(uid);
  db.exec('COMMIT');
 }catch(error){db.exec('ROLLBACK');throw error;}
 return populateAutomaticCampaign(db,uid);
}

export function startAutomaticCampaign(db,uid,{applicant_id,mode,auto_submit,batch_size=20,submission_limit,ledger_lane,expected_batch,change_executor}={}){
 if(!((mode==='automatic'&&auto_submit===true)||(mode==='prepare_only'&&auto_submit===false))||batch_size!==20)throw Error('Explicitly authorize automatic submission in batches of 20, or resume preparation only.');
 if(submission_limit!==undefined&&(mode!=='automatic'||submission_limit!==null&&(!Number.isSafeInteger(submission_limit)||submission_limit<1)))throw Error('Choose a positive whole number for the automatic submission limit or select continuous operation.');
 if(ledger_lane!==undefined&&(typeof ledger_lane!=='string'||!ledger_lane.trim()||mode!=='automatic'))throw Error('Choose an imported ledger lane for the automatic campaign.');
 db.exec('BEGIN IMMEDIATE');try{
  const p=db.prepare('SELECT * FROM applicants WHERE id=? AND user_id=?').get(applicant_id,uid),scope=currentSearchScope(db,{user_id:uid,applicant_id});
  if(!p?.consent||!p.email||!p.resume_path||!['cloud','local'].includes(p.execution_mode)||mode==='prepare_only'&&p.execution_mode!=='cloud'||!scope)throw Error('A saved profile, resume, consent and enabled structured search are required. Preparation-only batches require hosted execution.');
  const executor=p.execution_mode==='local'?'browser':'hosted';
  const old=automaticCampaign(db,uid);
  if(old&&old.applicant_id!==applicant_id)throw Error('Resume this campaign with its original applicant.');
  const newBatch=old&&!old.enabled&&old.current_batch===expected_batch;
  const migrating=change_executor===true&&newBatch&&old.executor==='browser'&&executor==='hosted'&&old.mode==='automatic'&&mode==='automatic';
  if(change_executor!==undefined&&!migrating)throw Error('Stop the browser campaign and select its current batch before changing execution mode.');
  if(migrating&&db.prepare("SELECT 1 FROM jobs WHERE user_id=? AND status='local_browser' AND local_phase IN ('ready','verifying') LIMIT 1").get(uid))throw Error('An existing browser application is still open or verifying. Let it settle before changing execution mode.');
  const switching=newBatch&&old.mode==='prepare_only'&&mode==='automatic'||migrating;
  if(old&&old.mode!==mode&&!switching)throw Error('Resume with the existing batch mode or explicitly start a new batch after stopping.');
  if(expected_batch!==undefined&&expected_batch!==old?.current_batch)throw Error('Refresh the campaign before starting its next batch.');
  if(old&&old.executor!==executor&&!switching)throw Error('Resume with the original campaign execution environment.');
  // An explicit null authorizes continuous operation; omitted preserves the
  // prior authorization, including the bounded default on migrated accounts.
  const limit=submission_limit===null?Infinity:submission_limit??maxSubmissions(old??{});
  const continuous=limit===Infinity;
  const finiteLimit=continuous?(old?.submission_limit??defaultSubmissionLimit):limit;
  let lane=ledger_lane?.trim()??old?.ledger_lane??null;
  if(!lane&&mode==='automatic'){
   const lanes=campaignLedgerLanes(db,uid);
   if(lanes.length>1)throw Error('Choose the imported ledger lane for this campaign.');
   lane=lanes[0]?.lane??null;
  }
  if(old?.ledger_lane&&old.ledger_lane!==lane)throw Error('Resume this campaign with its original ledger lane.');
  if(old?.enabled&&(limit!==maxSubmissions(old)||lane!==old.ledger_lane))throw Error('Stop the campaign before changing its submission settings.');
  const ledger=campaignLedgerSummary(db,uid,lane);
  if(lane&&!ledger.rows)throw Error('Import the selected ledger lane before starting the campaign.');
  const used=!continuous&&old?submissionSlots(db,{...old,ledger_lane:lane}):ledger.total;
  if(mode==='automatic'&&used>=limit)throw Error('Choose a limit above the slots already used in this campaign, or leave it stopped.');
  if(db.prepare("SELECT 1 FROM jobs WHERE user_id=? AND (status='running' OR status='local_browser' AND local_phase='ready' AND local_owner IS NOT NULL AND local_attempt_at IS NULL) LIMIT 1").get(uid))throw Error('Let the currently running application settle before switching campaigns.');
  if(switching){
   db.prepare('UPDATE automatic_batches SET closed_at=COALESCE(closed_at,?) WHERE campaign_id=? AND number=?').run(now(),old.id,old.current_batch);
   db.prepare("UPDATE automatic_members SET outcome='deferred',reason='Previous batch closed; application history and browser ownership preserved.',settled_at=? WHERE campaign_id=? AND batch_number=? AND outcome='pending'").run(now(),old.id,old.current_batch);
  }
  if(old)db.prepare('UPDATE automatic_campaigns SET enabled=1,mode=?,current_batch=current_batch+?,continuous=?,submission_limit=?,ledger_lane=?,executor=? WHERE user_id=?').run(mode,switching?1:0,continuous?1:0,finiteLimit,lane,executor,uid);
  else db.prepare('INSERT INTO automatic_campaigns(user_id,id,applicant_id,enabled,batch_size,current_batch,created_at,mode,continuous,submission_limit,ledger_lane,executor) VALUES(?,?,?,1,20,1,?,?,?,?,?,?)').run(uid,randomUUID(),applicant_id,now(),mode,continuous?1:0,finiteLimit,lane,executor);
  db.prepare('UPDATE preparation_campaigns SET enabled=0 WHERE user_id=?').run(uid);
  db.prepare('UPDATE application_batch_preferences SET enabled=0 WHERE user_id=?').run(uid);
  db.prepare('UPDATE work_focus SET enabled=0,auto_submit=0,skip_blocked=0,job_id=NULL WHERE user_id=?').run(uid);
  db.exec('COMMIT');
 }catch(error){db.exec('ROLLBACK');throw error;}
 return populateAutomaticCampaign(db,uid);
}
export function stopAutomaticCampaign(db,uid){db.prepare('UPDATE automatic_campaigns SET enabled=0 WHERE user_id=?').run(uid);return automaticSnapshot(db,uid);}

// Explicit recovery is limited to a current-batch form that never reached
// submission. Keep the same job/member and record assistance; a changed label
// or challenge can never erase a durable attempt or employer receipt.
function explicitRecoveryProblem(db,c,j,m){
 if(!c?.enabled||!m||m.campaign_id!==c.id||m.batch_number!==c.current_batch||m.outcome!=='blocked')return 'Only a blocked form in the active batch can resume.';
 if(!j||!['paused','needs_review','queued'].includes(j.status))return 'Only a parked form can resume; a running application cannot restart.';
 if(j.local_owner||j.handoff_available||j.confirmation||submissionStarted(db,j)||db.prepare('SELECT 1 FROM automatic_submission_slots WHERE job_id=? LIMIT 1').get(j.id))return 'An existing browser or possible submission is protected from restarting.';
 // A previously queued job may have cleared its challenge. Only accept its
 // original disposition if it names an independently recoverable step.
 const challenge=j.challenge||m.reason;
 if(!['Missing answers','Form validation','Sensitive action','Worker error','Employer declaration'].includes(challenge))return 'This employer step is deferred.';
 if(jobRequiresApplicantWriting(j))return applicantWritingMessage;
 if(challenge==='Worker error'&&c.executor==='hosted'){
  const failure=db.prepare("SELECT rowid AS id,message FROM events WHERE job_id=? AND type='needs_review' ORDER BY rowid DESC LIMIT 1").get(j.id);
  if(!failure||(!transientPreparationFailure(failure.message)&&failure.message!=='Worker stopped: database is locked'))return 'The worker could not establish a preparation-only failure.';
  if(!db.prepare("SELECT 1 FROM events WHERE job_id=? AND rowid>? AND type='handoff_closed' LIMIT 1").get(j.id,failure.id))return 'Closure of the failed browser has not been recorded.';
 }
 return memberProblem(db,j,c.executor);
}
export function recoverAutomaticPreparation(db,uid,jobId){
 db.exec('BEGIN IMMEDIATE');try{
  const c=automaticCampaign(db,uid),j=db.prepare('SELECT * FROM jobs WHERE id=? AND user_id=?').get(jobId,uid),m=automaticMember(db,j);
  const problem=explicitRecoveryProblem(db,c,j,m);if(problem)throw Error(problem);
  db.prepare("UPDATE jobs SET status='queued',challenge=NULL,updated_at=? WHERE id=?").run(now(),j.id);
  db.prepare("UPDATE automatic_members SET outcome='pending',reason=NULL,settled_at=NULL WHERE job_id=?").run(j.id);
  db.prepare("INSERT INTO events(job_id,at,type,message) VALUES(?,?,'human_assistance','Preparation explicitly resumed after review; any eventual completion is assisted.')").run(j.id,now());
  db.exec('COMMIT');return {ok:true};
 }catch(error){db.exec('ROLLBACK');throw error;}
}

export function transientPreparationFailure(message){
 const text=String(message||'');
 // Only preparation reads and the specifically identified opening link are
 // recoverable. A generic click timeout could have followed a Submit action.
 if(/^Worker stopped: locator\.(?:evaluate|evaluateAll|inputValue|innerText|textContent): Timeout \d+ms exceeded\.(?:\r?\n|$)/.test(text))return 'Temporary employer-form read timeout before submission';
 if(/^Worker stopped: locator\.blur: Timeout \d+ms exceeded\./.test(text)&&text.includes(`waiting for locator('input:not([role="combobox"]):visible').nth(`))return 'Temporary timeout validating a filled profile field before submission';
 const openingSelectors=["waiting for getByRole('link', { name: /^apply for this job$/i }).first()","waiting for getByRole('button', { name: /^(apply|apply now|apply for this job)$/i })"];
 if(/^Worker stopped: locator\.click: Timeout \d+ms exceeded\./.test(text)&&openingSelectors.some(selector=>text.includes(selector)))return 'Temporary timeout opening the employer application form';
 if(/^Worker stopped: (?:[A-Za-z][\w.]*: )?Target crashed(?:\r?\n|$)/.test(text))return 'Employer browser crashed before submission';
 if(/^Worker stopped: page\.goto: (?:net::ERR_(?:CONNECTION_RESET|CONNECTION_CLOSED|CONNECTION_TIMED_OUT|TIMED_OUT|NAME_NOT_RESOLVED)\b|Timeout \d+ms exceeded\.)/.test(text))return 'Temporary employer-page navigation failure';
 if(text==='JobAppAgent could not load the employer form before submission.')return 'Temporary JobAppAgent navigation failure before submission';
 if(text==='Worker stopped: '+HOSTED_DOCUMENT_TIMEOUT)return 'Temporary blank employer document before submission';
 if(text==='Worker stopped: browser process restarted before submission.')return 'Worker restarted before submission';
 return '';
}

function recoverTransientPreparation(db,c,j,m,date){
 if(m.batch_number!==c.current_batch||!['pending','blocked'].includes(m.outcome)||j.status!=='needs_review'||!['Worker error','Employer site unavailable'].includes(j.challenge))return null;
 if(j.local_owner||j.handoff_available||j.confirmation||submissionStarted(db,j))return null;
 if(jobRequiresApplicantWriting(j))return {outcome:'blocked',reason:applicantWritingMessage};
 if(db.prepare('SELECT execution_mode FROM applicants WHERE id=? AND user_id=?').get(j.applicant_id,j.user_id)?.execution_mode!=='cloud')return null;
 const failure=db.prepare("SELECT rowid AS failure_id,message FROM events WHERE job_id=? AND type='needs_review' ORDER BY rowid DESC LIMIT 1").get(j.id);
 const opening=j.challenge==='Employer site unavailable'?temporaryOpeningFailure(failure?.message):null;
 const cause=opening?.reason||(j.challenge==='Worker error'&&transientPreparationFailure(failure?.message));if(!cause)return null;
 const problem=memberProblem(db,j,c.executor);if(problem)return {outcome:'blocked',reason:'Automatic recovery held: '+problem};
 // The worker has to close the failed context before another one can be opened.
 if(!db.prepare("SELECT 1 FROM events WHERE job_id=? AND rowid>? AND type='handoff_closed' LIMIT 1").get(j.id,failure.failure_id))return {outcome:'blocked',reason:'Automatic recovery held: closure of the failed browser has not been recorded.'};
 let recovery=db.prepare('SELECT * FROM automatic_preparation_recovery WHERE job_id=?').get(j.id);
 if((recovery?.retries||0)>=2){
  if(recovery.last_failure!==failure.failure_id){
   db.prepare('UPDATE automatic_preparation_recovery SET next_at=NULL,last_failure=? WHERE job_id=?').run(failure.failure_id,j.id);
   db.prepare("INSERT INTO events(job_id,at,type,message) VALUES(?,?,'automatic_recovery_exhausted','Two automatic preparation recoveries were used. This form is deferred; other eligible jobs continue.')").run(j.id,date);
  }
  return {outcome:'blocked',reason:'Automatic recovery exhausted: two preparation retries used; other jobs continue.'};
 }
 if(!recovery||recovery.last_failure!==failure.failure_id){
  const next=new Date(Math.max(Date.parse(date)+((recovery?.retries||0)?120000:30000),opening?.retryAt||0)).toISOString();
  db.prepare('INSERT INTO automatic_preparation_recovery(job_id,retries,next_at,last_failure) VALUES(?,0,?,?) ON CONFLICT(job_id) DO UPDATE SET next_at=excluded.next_at,last_failure=excluded.last_failure').run(j.id,next,failure.failure_id);
  db.prepare("INSERT INTO events(job_id,at,type,message) VALUES(?,?,'automatic_recovery_scheduled',?)").run(j.id,date,cause+'. A bounded preparation recovery is scheduled for '+next+'. No submission retry is permitted.');
  recovery=db.prepare('SELECT * FROM automatic_preparation_recovery WHERE job_id=?').get(j.id);
 }
 if(!recovery.next_at)return null;
 if(recovery.next_at>date)return {reason:cause+'. Automatic preparation recovery scheduled for '+recovery.next_at};
 db.prepare('UPDATE automatic_preparation_recovery SET retries=retries+1,next_at=NULL WHERE job_id=?').run(j.id);
 db.prepare("UPDATE jobs SET status='queued',challenge=NULL,updated_at=? WHERE id=?").run(date,j.id);
 db.prepare("INSERT INTO events(job_id,at,type,message) VALUES(?,?,'automatic_preparation_recovery',?)").run(j.id,date,cause+'. Requeued the same unsubmitted application ('+(recovery.retries+1)+'/2).');
 return {reason:'Automatic preparation recovery queued; submission protections remain active.'};
}

function recoverDiscoveryEligibility(db,c,date){
 // A discovery-only false negative can resolve after fresh metadata arrives.
 // This is never a reset of an opened form, selected member or attempted job.
 const rows=db.prepare(`SELECT * FROM jobs j WHERE user_id=? AND applicant_id=?
 AND status='needs_review' AND challenge='Pipeline needs attention' AND attempts=0
 AND local_owner IS NULL AND local_attempt_at IS NULL AND COALESCE(local_phase,'') IN ('','ready')
 AND handoff_available=0 AND COALESCE(confirmation,'')=''
 AND NOT EXISTS(SELECT 1 FROM automatic_members m WHERE m.job_id=j.id)
 AND EXISTS(SELECT 1 FROM events e WHERE e.job_id=j.id AND e.type='discovered')
 AND NOT EXISTS(SELECT 1 FROM events e WHERE e.job_id=j.id AND e.type IN ('running','prepared','completion_tracking','human_assistance','local_browser'))`).all(c.user_id,c.applicant_id);
 for(const j of rows){
  const last=db.prepare("SELECT message FROM events WHERE job_id=? AND type='needs_review' ORDER BY rowid DESC LIMIT 1").get(j.id);
  if(last?.message!=='This job does not meet the saved work eligibility requirements.'||metadataFor(j).eligibility?.eligible!==true||memberProblem(db,j,c.executor))continue;
  db.prepare("UPDATE jobs SET status='saved',challenge=NULL,updated_at=? WHERE id=?").run(date,j.id);
  db.prepare("INSERT INTO events(job_id,at,type,message) VALUES(?,?,'discovery_eligibility_recovered','Fresh employer metadata now passes the approved scope. No form was previously opened or attempted; discovery history is retained.')").run(j.id,date);
 }
}

// Batch boundaries and each terminal disposition are persisted independently of
// the browser. An unresolved receipt settles scheduling, never duplicate safety.
export function populateAutomaticCampaign(db,uid){
 let c=automaticCampaign(db,uid);if(!c?.enabled)return automaticSnapshot(db,uid);
 db.exec('BEGIN IMMEDIATE');try{
  // Re-read the durable state inside the write lock. Stop and another worker
  // may have committed since the fast path above.
  c=automaticCampaign(db,uid);
  if(!c.enabled){db.exec('COMMIT');return automaticSnapshot(db,uid);}
  const evidence=new Map(operationSnapshot(db,uid).applications.map(j=>[j.id,j]));
  for(const m of db.prepare('SELECT * FROM automatic_members WHERE campaign_id=?').all(c.id)){
   const j=db.prepare('SELECT * FROM jobs WHERE id=? AND user_id=?').get(m.job_id,uid);if(!j)continue;
   let outcome=m.outcome,reason=m.reason;
   if(evidence.get(j.id)?.confirmed){outcome='confirmed';reason='Attributable employer receipt recorded.';}
   else if(['pending','ready'].includes(m.outcome)){
    if(j.status==='running'||c.executor==='browser'&&j.status==='local_browser'&&j.local_owner&&j.local_phase==='ready'&&!submissionStarted(db,j))continue;
    if(submissionStarted(db,j)){outcome='unresolved';reason='Submission outcome is protected from retries; receipt review required.';}
    else if(['duplicate','archived'].includes(j.status)){outcome=j.status;reason='Excluded with history preserved.';}
    else if(c.mode==='prepare_only'&&j.challenge==='Ready to submit'){outcome='ready';reason=j.handoff_available?'Prepared form is available for your Submit click.':'Prepared form is no longer live; no submission was made.';}
    else if(['paused','needs_review','local_browser'].includes(j.status)){outcome='blocked';reason=j.challenge||'The employer form needs review.';}
    else{reason=memberProblem(db,j,c.executor);if(reason)outcome='deferred';}
   }
   const recovery=c.executor==='hosted'&&!evidence.get(j.id)?.confirmed&&recoverTransientPreparation(db,c,j,m,now());
   if(recovery){outcome=recovery.outcome||'pending';reason=recovery.reason;}
   if(outcome!==m.outcome||reason!==m.reason)db.prepare('UPDATE automatic_members SET outcome=?,reason=?,settled_at=? WHERE job_id=?').run(outcome,reason,outcome==='pending'?null:now(),j.id);
  }
  if(c.mode==='automatic'&&!c.continuous&&submissionSlots(db,c)>=maxSubmissions(c)){
   db.prepare('UPDATE automatic_campaigns SET enabled=0 WHERE user_id=?').run(uid);
   db.exec('COMMIT');
   return automaticSnapshot(db,uid);
  }
  let batch=db.prepare('SELECT * FROM automatic_members WHERE campaign_id=? AND batch_number=? ORDER BY position').all(c.id,c.current_batch);
  if(c.mode==='automatic'&&batch.length===20&&batch.every(m=>m.outcome!=='pending')){
   db.prepare('UPDATE automatic_batches SET closed_at=COALESCE(closed_at,?) WHERE campaign_id=? AND number=?').run(now(),c.id,c.current_batch);
   db.prepare('UPDATE automatic_campaigns SET current_batch=current_batch+1 WHERE user_id=?').run(uid);c={...c,current_batch:c.current_batch+1};batch=[];
  }
  db.prepare('INSERT OR IGNORE INTO automatic_batches VALUES(?,?,?,NULL)').run(c.id,c.current_batch,now());
  if(batch.length<20){
   recoverDiscoveryEligibility(db,c,now());
   const scope=currentSearchScope(db,{user_id:uid,applicant_id:c.applicant_id});
   if(scope){
    const rows=db.prepare("SELECT * FROM jobs WHERE user_id=? AND applicant_id=? AND status IN ('saved','queued') AND NOT EXISTS(SELECT 1 FROM automatic_members m WHERE m.job_id=jobs.id)").all(uid,c.applicant_id).filter(j=>!preparationCandidateProblem(db,j)&&!memberProblem(db,j,c.executor));
    const history=db.prepare('SELECT title_group FROM automatic_members WHERE campaign_id=?').all(c.id);
    const rank=c.mode==='automatic'?rankAutomaticJobs:rotateTitles;
    const ordered=uniqueFresh(rank(prioritizeApplications(db,uid,rows),scope.roles,history));
    for(const [i,j] of ordered.slice(0,20-batch.length).entries()){
     db.prepare("INSERT INTO automatic_members VALUES(?,?,?,?,?,?,'pending',NULL,?,NULL)").run(j.id,uid,c.id,c.current_batch,batch.length+i+1,j.title_group,now());
     if(j.status==='saved')db.prepare("UPDATE jobs SET status='queued',updated_at=? WHERE id=?").run(now(),j.id);
    }
   }
  }
  db.exec('COMMIT');
 }catch(error){db.exec('ROLLBACK');throw error;}
 return automaticSnapshot(db,uid);
}
export function automaticSnapshot(db,uid){
 const c=automaticCampaign(db,uid);if(!c)return {enabled:false,mode:'manual'};
 const evidence=new Map(operationSnapshot(db,uid).applications.map(j=>[j.id,j]));
 const members=db.prepare(`SELECT m.*,j.title,j.company,j.url,j.status,j.confirmation,
 EXISTS(SELECT 1 FROM events e WHERE e.job_id=j.id AND e.type='prepared') AS prepared,
 (SELECT MIN(at) FROM events e WHERE e.job_id=j.id AND e.type IN ('submitted','manual_confirmation')) AS receipt_at
 FROM automatic_members m JOIN jobs j ON j.id=m.job_id WHERE m.campaign_id=? ORDER BY batch_number,position`).all(c.id).map(m=>({...m,evidence:evidence.get(m.job_id)||{},submission_route:evidence.get(m.job_id)?.confirmed?receiptRoute(db,uid,m.job_id):null}));
 const emailJobs=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='employer_email_attempts'").get()?
  db.prepare(`SELECT e.job_id,e.state,COALESCE(j.title,s.title) AS title,COALESCE(j.company,s.company) AS company,COALESCE(j.url,s.url) AS url
   FROM employer_email_attempts e JOIN automatic_submission_slots s ON s.job_id=e.job_id
   LEFT JOIN jobs j ON j.id=e.job_id WHERE s.campaign_id=? AND e.user_id=?`).all(c.id,uid):[];
 const emailStates=new Map(emailJobs.map(job=>[job.job_id,job.state]));
 const portalIds=new Set(members.filter(m=>m.evidence.confirmed).map(m=>m.job_id));
 const exclude=new Set(portalIds),sent=new Set(),outcomes=new Map();
 function trackerOutcome(job){
  if(!outcomes.has(job.job_id))outcomes.set(job.job_id,campaignLedgerOutcomeForJob(db,uid,c.ledger_lane,job));
  return outcomes.get(job.job_id);
 }
 for(const job of emailJobs){
  if(portalIds.has(job.job_id))continue;
  const tracked=trackerOutcome(job);
  if(tracked==='portal')continue;
  // A delivery failure supersedes any earlier Sent-folder evidence.
  if(job.state==='bounced'&&tracked==='email'){exclude.add(job.job_id);continue;}
  if(tracked!=='bounced'&&job.state==='sent'){
   sent.add(job.job_id);exclude.add(job.job_id);
  }
 }
 const imported=campaignLedgerSummary(db,uid,c.ledger_lane,{excludeJobIds:[...exclude]});
 const totals={selected:members.length,prepared:0,attempted:0,confirmed:portalIds.size+imported.portal,automatic:0,assisted:0,unknown:0,blocked:0,deferred:0,unresolved:0};
 totals.portal_confirmed=totals.confirmed;
 totals.email_sent=sent.size+imported.email;
 totals.completed=totals.portal_confirmed+totals.email_sent;
 const handoffs=[];
 function currentOutcome(job){
  if(portalIds.has(job.job_id))return 'confirmed';
  const tracked=trackerOutcome(job);
  if(tracked==='portal')return 'confirmed';
  const email=emailStates.get(job.job_id);
  if(email==='bounced'||tracked==='bounced')return 'bounced';
  if(sent.has(job.job_id)||tracked==='email')return 'email_sent';
  return null;
 }
 // Reconcile even after a stop. The stored receipt may arrive much later than
 // the reservation, and manual submissions and email delivery remain distinct.
 for(const m of members){
  if(m.prepared)totals.prepared++;
  for(const key of ['attempted','automatic','assisted','unknown'])if(m.evidence[key])totals[key]++;
  const outcome=currentOutcome(m);
  if(outcome==='confirmed'){m.outcome=outcome;m.reason='Attributable employer receipt recorded.';continue;}
  if(outcome==='email_sent'){m.outcome=outcome;m.reason='Email sent; employer acknowledgment pending.';continue;}
  if(outcome==='bounced'){m.outcome='unresolved';m.reason='Employer email bounced.';}
  else if(!c.enabled&&m.evidence.attempted&&m.outcome==='pending'){m.outcome='unresolved';m.reason='Receipt review required.';}
  if(m.outcome==='blocked')totals.blocked++;
  if(['deferred','duplicate','archived'].includes(m.outcome))totals.deferred++;
  if(m.outcome==='unresolved')totals.unresolved++;
  if(['blocked','unresolved','ready','deferred'].includes(m.outcome)||!c.enabled&&m.outcome==='pending')handoffs.push(m);
 }
 const memberIds=new Set(members.map(m=>m.job_id));
 for(const job of emailJobs){
  if(memberIds.has(job.job_id))continue;
  totals.attempted++;
  const outcome=currentOutcome(job);
  if(outcome==='confirmed'||outcome==='email_sent')continue;
  totals.unresolved++;
  handoffs.push({...job,outcome:'unresolved',reason:outcome==='bounced'?'Employer email bounced.':'Employer email send needs verification.'});
 }
 const current=members.filter(m=>m.batch_number===c.current_batch);
 for(const member of current){
  if(member.outcome!=='blocked'||!c.enabled)continue;
  const job=db.prepare('SELECT * FROM jobs WHERE id=? AND user_id=?').get(member.job_id,uid);
  member.can_resume_preparation=!explicitRecoveryProblem(db,c,job,member);
 }
 const ready=current.filter(m=>m.outcome==='ready'&&db.prepare('SELECT handoff_available FROM jobs WHERE id=?').get(m.job_id)?.handoff_available).length;
 const slots=c.mode==='automatic'?submissionSlots(db,c):null;
 return {id:c.id,applicant_id:c.applicant_id,enabled:!!c.enabled,mode:c.mode,continuous:c.mode==='automatic'&&!!c.continuous,submission_limit:c.mode==='automatic'&&!c.continuous?maxSubmissions(c):null,submission_slots:slots,limit_reached:slots!==null&&slots>=maxSubmissions(c),executor:c.executor,ledger_lane:c.ledger_lane,batch_size:20,current_batch:c.current_batch,selected:current.length,ready,settled:current.filter(m=>m.outcome!=='pending').length,supply_needed:20-current.length,totals,batches:db.prepare('SELECT number,opened_at,closed_at FROM automatic_batches WHERE campaign_id=? ORDER BY number').all(c.id),handoffs,members:members.slice(-40)};
}

function uniqueFresh(rows){
 const result=[];
 for(const job of rows)if(!result.some(other=>sameApplication(job,other)||job.normalized_url&&job.normalized_url===other.normalized_url))result.push(job);
 return result;
}

// A preview never opens forms or mutates the queue. Global repeat protections
// still run again when the worker claims a form and reserves a Submit click.
export function previewAutomaticCampaign(db,uid,applicant_id){
 const p=db.prepare('SELECT * FROM applicants WHERE id=? AND user_id=?').get(applicant_id,uid);
 if(!p?.consent||!p.email||!p.resume_path||!['local','cloud'].includes(p.execution_mode))throw Error('Choose a saved profile with a resume and consent.');
 const scope=currentSearchScope(db,{user_id:uid,applicant_id});
 if(!scope)throw Error('An enabled structured search is required.');
 const c=automaticCampaign(db,uid);
 const rows=db.prepare(`SELECT * FROM jobs WHERE user_id=? AND applicant_id=? AND status IN ('saved','queued')
 AND NOT EXISTS(SELECT 1 FROM automatic_members m WHERE m.job_id=jobs.id)`).all(uid,applicant_id);
 const eligible=[],by_reason=new Map();
 for(const job of rows){
  const problem=preparationCandidateProblem(db,job)||memberProblem(db,job,p.execution_mode==='local'?'browser':'hosted');
  if(problem)by_reason.set(problem,(by_reason.get(problem)||0)+1);
  else eligible.push(job);
 }
 const history=c?db.prepare('SELECT title_group FROM automatic_members WHERE campaign_id=?').all(c.id):[];
 const ordered=uniqueFresh(rankAutomaticJobs(prioritizeApplications(db,uid,eligible),scope.roles,history));
 if(ordered.length<eligible.length)by_reason.set('Duplicate posting in the fresh queue.',eligible.length-ordered.length);
 return {fresh_eligible:ordered.length,skipped:rows.length-ordered.length,
  reasons:[...by_reason].map(([reason,count])=>({reason,count})).sort((a,b)=>b.count-a.count),
  next:ordered.slice(0,5).map(({title,company,url})=>({title,company,route:new URL(url).hostname}))};
}
