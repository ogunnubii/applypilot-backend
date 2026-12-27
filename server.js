import {setAgentEnabled,agentOverview} from './campaign-agents.js';
import {runJobAppAgentSearch} from './jobappagent-search.js';
import {installPickleSchedule, getPickleSchedule, setPickleSchedule, runPickleScheduleTick} from './pickle-schedule.js';
import {createPickleWorkspace} from './pickle-workspace.js';
import {pickleEmployers, pickleUpstream, runPicklePreview} from './pickle-engine.js';
import {campaignAttribution} from './campaign-attribution.js';
import {jobRequiresApplicantWriting,parkApplicantWriting,applicantWritingMessage} from './applicant-writing.js';
import {configureCampaignDiscovery} from './campaign-discovery.js';
import {createHash} from 'node:crypto';
import {resolvePendingAnswers} from './pending-answers.js';
import {exportPreparationLedger,reservePreparation} from './preparation-handoff.js';
import {parkUnresolvedAttempt,unresolvedAttemptState,unresolvedAttemptMarker} from './unresolved-attempts.js';
import {installReceiptSync,syncLocalReceipt} from './receipt-sync.js';
import {previewCampaignLedger,importCampaignLedger,campaignLedgerItems,campaignLedgerLanes} from './campaign-ledger.js';
import {recheckImportedCampaignLimit,automaticClaimProblem,previewAutomaticCampaign,automaticCampaign,automaticMember,automaticSnapshot,startManualBatch,startAutomaticCampaign,stopAutomaticCampaign,populateAutomaticCampaign,recoverAutomaticPreparation} from './automatic-campaign.js';
import {preparationCampaign,preparationMember,startPreparationCampaign,populatePreparationCampaign,preparationSnapshot,preparationClaimProblem,recordPreparationProgress} from './preparation-campaign.js';
import {searchInstruction,normalizeSearchScope,setSearchRemotePreference} from './search-scope.js';
import {canEmailAccount} from './account-policy.js';
import {servePublicSite} from './public-site.js';
import {populateBatch,batchSnapshot,resetSupportBatch,nextBatch,inActiveBatch,batchPreferences} from './application-batches.js';
import {canCapture} from './answer-library.js';
import {submissionDeclaration} from './local-policy.js';
import {ensureFocusedJob,focusSnapshot,setWorkFocus,startOneApplication,useSavedSearchQueue,savedSearchQueueState,savedSearchClaimProblem,focusAllowsSubmit,saveFormProgress,reserveAutonomousAttempt} from './single-application.js';
import {installFunnel,createFunnelBatch,funnelStatus,retryFunnelItem,processFunnel,enableWorldwideDiscovery} from './job-funnel.js';
import {loadManualApplication} from './manual-applications.js';
import {experienceFor,saveExperience,deleteExperience} from './experience-library.js';
import {installLanguagePolicy,excludesFrench,frenchApplication,archiveFrench,setFrenchExclusion} from './language-policy.js';
import {installManualSubmitRecords,recordManualSubmit,recordReportedSubmission} from './manual-submit-record.js';
import {fillPendingFactQuestions} from './paused-fact-fill.js';
import {prepareFormAnswer} from './form-answer.js';
import {installCoverLetters,prepareCoverLetter,coverLetterPreview,hasCoverLetter} from './cover-letter.js';
import {hasFactDraft} from './draft-provenance.js';
import {installSavedRecovery,recoverSavedAnswers,savedRecoveryStatus} from './saved-answer-recovery.js';
import {applicationLimit,applicationQuota,employerHold,employerLimits,employerQuotas,recordEmployerLimit} from './employer-limits.js';
import {companyApplicationPolicy,deferForCompanyLimit,isCompanyApplicationPolicyError,markExactRequisitionDuplicate} from './company-application-policy.js';
import {pipelineStatus,setPipeline,queueFoundApplications,queueEnabledPipelines} from './application-pipeline.js';
import {autopilotState,setAutopilot,autopilotStopped,recordBrowserCheckin} from './autopilot.js';
import {importBundle} from './profile-import.js';
import {listingCheckDue,recordListingCheck} from './native-listing.js';
import {priorApplication} from './application-dedup.js';
import {prioritizeApplications} from './application-diversity.js';
import {installResumeEditor,prepareResumeEdit,saveResumeEdit,previousResumePath} from './resume-editor.js';
import {installPublicFill,fillPendingPublicQuestions,publicFillStatus,testPublicDrafting} from './public-answer-fill.js';
import {metadataFor} from './job-intelligence.js';
import {installContinuations,requestContinuation,listContinuations,claimContinuation,settleContinuation,cancelContinuation} from './continuation-queue.js';
import {operationSnapshot} from './operation-evidence.js';
import {splitApplicationCooldowns,hideCooldownActions} from './application-cooldowns.js';
import {officialCareers} from './official-careers.js';
import {extensionArchive} from './extension-package.js';
import {importHistory,historyEmployerHolds,releaseHistoryEmployerHold} from './application-history.js';
import {installArchive,archiveApplications,restoreApplication} from './application-archive.js';
import {installLibrary,captureAnswers,updateLibrary,deleteLibrary,confirmLibrary,canReuse,reusableAnswers} from './answer-library.js';
import {installDrafts,draftForJob,draftAnswer} from './answer-drafts.js';
import {hasResearchDraftForQuestion,installResearch,isResearchDraft,markResearchDraftUsed,researchForJob} from './google-research.js';
import {researchConsentWithdrawn} from './research-consent.js';
import {deleteApplication} from './delete-application.js';
import {supported,sameApplication,boundApplication,nativeBoard,nativeReceiptMatches,receipt as employerReceipt} from './local-policy.js';
import {assessNativePosting} from './native-posting.js';
import {currentSearchScope,currentScopeAssessment} from './search-scope.js';
import {rememberAnswers} from './local-state.js';
import {installMilestoneEmail,sendMilestoneEmails} from './milestone-email.js';
import {installNotifications,emailConfigured,sendBlockerEmails,sendSubmissionEmails,submissionRecipient} from './notifications.js';
import {chat} from './assistant.js';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';import {randomUUID} from 'node:crypto';import {mkdir,writeFile,unlink} from 'node:fs/promises';import {join,resolve,extname} from 'node:path';import {db,event,now,normalizeURL} from './db.js';import {nativeOpenURL} from './form-policy.js';import {readToken,revokeToken} from './auth.js';
import {installAccounts,allowAuthAttempt,authClientAddress,normalizeEmail,createAccount,loginAccount} from './account-security.js';
installAccounts(db);authClientAddress({socket:{},headers:{}});
import {parseBoards,parseIntent,profileSearchInstruction,runSearch,SEARCH_INTERVAL_SECONDS,DISCOVERY_BACKLOG} from './discovery.js';
import {resumeRoles,resumeText} from './resume.js';
import {answersInbox,saveInboxAnswer} from './answers-inbox.js';
import {connectionStatus} from './connection-status.js';
installNotifications(db);installMilestoneEmail(db);installLibrary(db);installDrafts(db);installResearch(db);db.exec('CREATE TABLE IF NOT EXISTS work_focus(user_id TEXT PRIMARY KEY,enabled INTEGER NOT NULL DEFAULT 0,job_id TEXT)');
installArchive(db);installLanguagePolicy(db);installManualSubmitRecords(db);installContinuations(db);installPublicFill(db);installResumeEditor(db);installSavedRecovery(db);installReceiptSync(db);installCoverLetters(db);
installFunnel(db);let funnelBusy=false;async function funnelTick(){if(funnelBusy)return;funnelBusy=true;try{await processFunnel(db);}catch(error){console.error('Job funnel:',error.message);}finally{funnelBusy=false}}
const funnelTimer=setInterval(funnelTick,30000);funnelTimer.unref();setTimeout(funnelTick,2000).unref();
const savedRecoveryTick=()=>{try{recoverSavedAnswers(db);}catch(error){console.error('Saved-answer recovery:',error.message);}};
const savedRecoveryTimer=setInterval(savedRecoveryTick,60000);savedRecoveryTimer.unref();setTimeout(savedRecoveryTick,2000).unref();
const pipelineTimer=setInterval(()=>{try{queueEnabledPipelines(db);}catch(error){console.error('Application pipeline:',error.message);}},60000);pipelineTimer.unref();
let publicFillBusy=false;
async function publicFillTick(){if(publicFillBusy)return;publicFillBusy=true;try{await resolvePendingAnswers(db);await fillPendingPublicQuestions(db);await fillPendingFactQuestions(db);}catch(error){console.error('Public answer drafting:',error.message);}finally{publicFillBusy=false;}}
const publicFillTimer=setInterval(publicFillTick,60000);publicFillTimer.unref();setTimeout(publicFillTick,1500).unref();
let emailBusy=false;
const emailTimer=setInterval(async()=>{if(emailBusy)return;emailBusy=true;try{await sendBlockerEmails(db)}catch{console.error('Blocker notification delivery failed')};try{await sendSubmissionEmails(db)}catch{console.error('Submission notification delivery failed')};try{await sendMilestoneEmails(db)}catch{console.error('Milestone notification delivery failed')}finally{emailBusy=false}},60000);emailTimer.unref();
// Browser campaigns rely on polling to advance. Hosted campaigns advance in
// the application worker; dashboard refreshes must not contend for its write lock.
function dashboardCampaign(uid){
 const campaign=automaticCampaign(db,uid);
 const snapshot=campaign?.enabled&&campaign.executor==='browser'?populateAutomaticCampaign(db,uid):automaticSnapshot(db,uid);
 if(snapshot.id){
  const receipts=campaignAttribution(db,uid);
  if(receipts.configured)snapshot.campaignConfirmed=receipts.totalConfirmed;
 }
 return snapshot;
}
const factsDiagnosticRuns=new Map();
const origin=process.env.PUBLIC_ORIGIN;if(!origin)throw Error('Set PUBLIC_ORIGIN');const uploadDir=resolve(process.env.UPLOAD_DIR||'./data/resumes');const limit=6*1024*1024;
const send=(res,status,data)=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify(data))};
async function body(req,max=100000){let chunks=[],size=0;for await(let chunk of req){size+=chunk.length;if(size>max)throw Error('Request too large');chunks.push(chunk)}return Buffer.concat(chunks)}
const text=(v,max=500)=>String(v??'').trim().slice(0,max);
const ownJob=(uid,id)=>db.prepare('SELECT * FROM jobs WHERE id=? AND user_id=?').get(id,uid);
function companyPolicyBlock(res,job,policy){
 if(policy.duplicate)markExactRequisitionDuplicate(db,job,policy);
 else deferForCompanyLimit(db,job,policy);
 send(res,409,{error:policy.message});return true;
}
function companyTransitionCheck(res,job){
 const policy=companyApplicationPolicy(db,job.applicant_id,job);
 return policy.allowed?false:companyPolicyBlock(res,job,policy);
}
function companyTransitionFailure(res,job,error){
 if(!isCompanyApplicationPolicyError(error))throw error;
 const current=db.prepare('SELECT * FROM jobs WHERE id=?').get(job.id)||job;
 let policy=companyApplicationPolicy(db,current.applicant_id,current);
 if(policy.allowed)policy={...policy,allowed:false,duplicate:/Exact requisition/i.test(String(error.message||error)),message:String(error.message||error)};
 return companyPolicyBlock(res,current,policy);
}
function createResumeSearch(uid,applicant,roles){
  const instruction=profileSearchInstruction(applicant,roles);
  const existing=db.prepare('SELECT id FROM searches WHERE user_id=? AND applicant_id=? AND auto_generated=1').get(uid,applicant.id);
  const id=existing?.id||randomUUID();
  if(existing)db.prepare("UPDATE searches SET instruction=?,enabled=1,last_run=NULL,last_error=NULL WHERE id=?").run(instruction,id);
  else db.prepare('INSERT INTO searches(id,user_id,applicant_id,instruction,boards_json,auto_queue,auto_generated,created_at) VALUES(?,?,?,?,?,0,1,?)').run(id,uid,applicant.id,instruction,'[]',now());
  setImmediate(()=>runSearch(id,uid).catch(e=>console.error('Resume search:',e.message)));
  return instruction;
}
const allowedOrigins=new Set([origin,process.env.SERVICE_ORIGIN,'https://applypilot-jobs.pages.dev'].filter(Boolean));
const localContinuous=process.env.APPLYPILOT_LOCAL_CONTINUOUS==='true'&&process.env.LOCAL_BROWSER_ONLY!=='true'&&process.env.BIND_HOST==='127.0.0.1';
installPickleSchedule(db);
async function tickThirdSearch() {
  try {await runJobAppAgentSearch(db);} catch(error) {console.error('JobAppAgent discovery:',error.message);}
}
setInterval(tickThirdSearch,60_000).unref();
setTimeout(tickThirdSearch,15_000).unref();
async function tickPickleSchedule() {
  try { await runPickleScheduleTick(db); }
  catch (error) { console.error('Pickle daily search:', error.message); }
}
setInterval(tickPickleSchedule, 5 * 60 * 1000).unref();
setTimeout(tickPickleSchedule, 10000).unref();
const bootTime=Date.now();
const pickle = createPickleWorkspace({
  employers: pickleEmployers,
  upstream: pickleUpstream,
  search: runPicklePreview,
  addOpening(uid, job) {
    const active = automaticCampaign(db, uid);
    const profiles = db.prepare('SELECT id FROM applicants WHERE user_id=? ORDER BY created_at LIMIT 2').all(uid);
    const applicantId = active?.enabled ? active.applicant_id : profiles.length === 1 ? profiles[0].id : null;
    if (!applicantId) throw Object.assign(new Error('Select an active campaign with an applicant profile first.'), {status:409});
    const candidate = { ...job, user_id: uid, applicant_id: applicantId, normalized_url: normalizeURL(job.url) };
    const existing = db.prepare('SELECT id FROM jobs WHERE user_id=? AND applicant_id=? AND normalized_url=?').get(uid,applicantId,candidate.normalized_url);
    if (existing || priorApplication(db,uid,candidate) || !companyApplicationPolicy(db,applicantId,candidate).allowed) return {added:0,repeated:1};
    const queued = createFunnelBatch(db, uid, { applicant_id: applicantId, links: job.url });
    if (queued.added) setImmediate(funnelTick);
    return {added: queued.added, repeated: queued.repeated};
  }
});
export const apiServer=createServer(async(req,res)=>{res.setHeader('x-robots-tag','noindex, nofollow');res.setHeader('referrer-policy','no-referrer');res.setHeader('x-content-type-options','nosniff');const requestOrigin=req.headers.origin;if(requestOrigin&&!allowedOrigins.has(requestOrigin))return send(res,403,{error:'Origin not allowed'});res.setHeader('access-control-allow-origin',requestOrigin||origin);res.setHeader('vary','Origin');res.setHeader('access-control-allow-headers','authorization,content-type,x-applypilot-device');res.setHeader('access-control-allow-methods','GET,POST,PUT,DELETE,OPTIONS');if(req.method==='OPTIONS'){res.writeHead(204);res.end();return}
try{let path=new URL(req.url,'http://localhost').pathname;if(await servePublicSite(req,res))return;if(req.method==='GET'&&['/assistant','/signup','/login','/assistant.js'].includes(path)){res.writeHead(200,{'content-type':path.endsWith('.js')?'text/javascript; charset=utf-8':'text/html; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'"});res.end(await readFile(new URL(path.endsWith('.js')?'./assistant-client.js':'./assistant-page.html',import.meta.url)));return;}
if(req.method==='GET'&&path==='/form-policy.js'){res.writeHead(200,{'content-type':'text/javascript; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'});res.end(await readFile(new URL('./extension/policy.js',import.meta.url)));return;}
if(req.method==='GET'&&path==='/campaign-controls.js'){res.writeHead(200,{'content-type':'text/javascript; charset=utf-8','cache-control':'no-store'});res.end(await readFile(new URL('./web/campaign-controls.js',import.meta.url)));return;}
if(req.method==='GET'&&['/dashboard-panels.js','/pickle-view.js','/agent-pages.js'].includes(path)){res.writeHead(200,{'content-type':'text/javascript; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'});res.end(await readFile(new URL('./web'+path,import.meta.url)));return;}
if(req.method==='GET'&&['/preparation-handoff','/preparation-handoff.js'].includes(path)){
 res.writeHead(200,{'content-type':path.endsWith('.js')?'text/javascript; charset=utf-8':'text/html; charset=utf-8','cache-control':'no-store','content-security-policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"});res.end(await readFile(new URL(path.endsWith('.js')?'./web/preparation-handoff.js':'./web/preparation-handoff.html',import.meta.url)));return;
}
if(req.method==='GET'&&['/setup','/setup.js'].includes(path)){
 res.writeHead(200,{'content-type':path.endsWith('.js')?'text/javascript; charset=utf-8':'text/html; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data: blob:; frame-ancestors 'none'"});res.end(await readFile(new URL(path.endsWith('.js')?'./web/setup.js':'./web/setup.html',import.meta.url)));return;
}
if(req.method==='GET'&&path==='/applypilot-local.zip'){const archive=await extensionArchive();res.writeHead(200,{'content-type':'application/zip','content-disposition':'attachment; filename="applypilot-local-0.7.5.zip"','cache-control':'no-store','x-content-type-options':'nosniff'});res.end(archive);return;}
if(req.method==='GET'&&path==='/local-browser.html'){res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'});res.end(await readFile(new URL('./web/local-browser.html',import.meta.url)));return;}
if(path==='/api/health')return send(res,200,{ok:true,localContinuous,localWorkerOnline:localContinuous&&Date.parse(db.prepare('SELECT heartbeat FROM worker_status WHERE id=1').get()?.heartbeat)>=Math.max(bootTime,Date.now()-45000),commit:process.env.RAILWAY_GIT_COMMIT_SHA||null,release:'2026-10-12-canadian-location-recovery',extensionVersion:'0.7.5',aiConfigured:!!(process.env.OPENAI_API_KEY&&process.env.OPENAI_MODEL),googleResearchConfigured:!!process.env.GEMINI_API_KEY});
if(['/api/signup','/api/register','/api/login'].includes(path)&&req.method==='POST'){
 const input=JSON.parse(await body(req,4096));
 if(!input||typeof input!=='object'||Array.isArray(input))return send(res,400,{error:'Enter your email and password.'});
 if(!allowAuthAttempt(db,authClientAddress(req),normalizeEmail(input.email)))return send(res,429,{error:'Too many account attempts. Try again in ten minutes.'});
 if(path==='/api/login'){const result=loginAccount(db,input);return send(res,result?200:401,result||{error:'Invalid credentials'});}
 if(path==='/api/register'&&(!process.env.REGISTRATION_CODE||input.registration_code!==process.env.REGISTRATION_CODE))return send(res,403,{error:'Registration code required'});
 if(path==='/api/signup'&&process.env.PUBLIC_SIGNUP==='false')return send(res,403,{error:'New account signup is currently unavailable.'});
 try{return send(res,201,createAccount(db,input,{publicSignup:path==='/api/signup'}));}catch(error){return send(res,error.status||400,{error:error.message});}
}
const authToken=req.headers.authorization?.replace(/^Bearer /i,'');
let uid=readToken(authToken,db);if(!uid)return send(res,401,{error:'Sign in required'});
if(path==='/api/agents/overview'&&req.method==='GET')return send(res,200,agentOverview(db,uid,campaignAttribution(db,uid)));
const agentRoute=path.match(/^\/api\/agents\/(og|pickle|jobappagent)$/);
if(agentRoute&&req.method==='PUT'){
 let data;
 try{data=JSON.parse(await body(req,1024));if(typeof data?.enabled!=='boolean')throw Error();}
 catch{return send(res,400,{error:'Send an enabled setting of true or false.'});}
 const id=agentRoute[1];
 db.exec('BEGIN IMMEDIATE');
 try{
   setAgentEnabled(db,uid,id,data.enabled);
   if(id==='pickle')setPickleSchedule(db,uid,{enabled:data.enabled,...(!getPickleSchedule(db,uid).lastRunAt?{mode:'rotation'}:{})});
   db.exec('COMMIT');
 }catch(error){db.exec('ROLLBACK');throw error;}
 return send(res,200,{id,enabled:data.enabled});
}
if (['/api/pickle/preview','/api/pickle/import','/api/pickle/schedule'].includes(path)) {
  if (req.method === 'GET' && path.endsWith('/schedule')) return send(res,200,getPickleSchedule(db,uid));
  if (req.method === 'GET' && path.endsWith('/preview')) return send(res,200,pickle.config);
  if (req.method !== 'POST') return send(res,405,{error:'Method not allowed'});
  let data;
  try { data = JSON.parse(await body(req,2048)); }
  catch { return send(res,400,{error:'Send a small JSON search request.'}); }
  try {
    if (path.endsWith('/schedule')) {
      db.exec('BEGIN IMMEDIATE');
      try{const schedule=setPickleSchedule(db,uid,data);setAgentEnabled(db,uid,'pickle',schedule.enabled);db.exec('COMMIT');return send(res,200,schedule);}
      catch(error){db.exec('ROLLBACK');throw error;}
    }
    const result = path.endsWith('/preview') ? await pickle.preview(uid,data) : pickle.add(uid,data);
    return send(res,200,result);
  } catch (error) {
    const status = [400,409,429,502,503,504].includes(error.status) ? error.status : 503;
    return send(res,status,{error: error.status === status ? error.message : 'Pickle could not finish this request. Try again in a moment.'});
  }
}
if(path==='/api/me'&&req.method==='GET')return send(res,200,{user:{...db.prepare('SELECT id,email FROM users WHERE id=?').get(uid),emailVerified:false}});
if(path==='/api/logout'&&req.method==='POST'){revokeToken(db,authToken);return send(res,200,{ok:true});}
if(path==='/api/preparation-handoff/ledger'&&req.method==='GET'){
 try{return send(res,200,exportPreparationLedger(db,uid));}catch(error){return send(res,409,{error:'Protected history could not be exported completely. Preparation remains blocked.',code:error.code||'incomplete_projection'});}
}
if(path==='/api/preparation-handoff/reserve'&&req.method==='POST'){
 try{return send(res,200,reservePreparation(db,uid,JSON.parse(await body(req,10000))));}catch(error){return send(res,409,{error:'Preparation reservation requires a fresh protection check.',code:error.code||'reservation_failed'});}
}


if(path==='/api/ai-status'&&req.method==='GET')return send(res,200,publicFillStatus(db,uid));
if(path==='/api/ai-facts-test'&&req.method==='POST'){
 const last=factsDiagnosticRuns.get(uid)||0;if(Date.now()-last<60000)return send(res,429,{error:'Wait one minute before testing again.'});
 const p=db.prepare('SELECT * FROM applicants WHERE user_id=? AND gemini_facts_consent=1 ORDER BY created_at LIMIT 1').get(uid);if(!p)return send(res,400,{error:'Enable Gemini professional-fact drafting in your saved profile first.'});
 factsDiagnosticRuns.set(uid,Date.now());try{return send(res,200,await draftAnswer({question:'Briefly describe your technical background and skills.',profile:p,job:{title:'Professional background check',company:''},answers:reusableAnswers(db,p)}));}catch(error){return send(res,400,{error:error.message});}
}
if(path==='/api/ai-test'&&req.method==='POST'){try{return send(res,200,await testPublicDrafting(db,uid));}catch(e){return send(res,400,{error:e.message});}}

if(path==='/api/import'&&req.method==='POST'){try{const x=JSON.parse(await body(req,2000000));return send(res,200,importBundle(db,uid,x.bundle??x,{applicantId:x.applicant_id||null}));}catch(e){return send(res,400,{error:e.message});}}
if(path==='/api/application-history'&&req.method==='GET')return send(res,200,{records:db.prepare("SELECT h.id,h.company,h.title,h.status,h.source_status,h.source,h.notes,h.imported_at,h.work_mode,h.country,h.interview_at,h.interview_stage,COALESCE((SELECT json_group_array(u.url_key) FROM external_history_urls u WHERE u.user_id=h.user_id AND u.history_id=h.id),'[]') AS urls_json FROM external_application_history h WHERE h.user_id=? ORDER BY h.company,h.title").all(uid).map(({urls_json,...r})=>({...r,urls:JSON.parse(urls_json)})),holds:historyEmployerHolds(db,uid),counts:{protections:db.prepare('SELECT COUNT(*) AS n FROM external_application_history WHERE user_id=?').get(uid).n,countedAsSubmitted:0}});
// Releasing a hold is the applicant's decision after checking the employer's own records.
if(path==='/api/employer-holds/release'&&req.method==='POST'){const x=JSON.parse(await body(req));return releaseHistoryEmployerHold(db,uid,x.employer_key)?send(res,200,{released:true,holds:historyEmployerHolds(db,uid)}):send(res,404,{error:'No active hold for that employer.'});}
if(path==='/api/application-history'&&req.method==='POST'){try{const x=JSON.parse(await body(req,1500000));return send(res,200,importHistory(db,uid,x.rows));}catch(e){return send(res,400,{error:e.message});}}
if(path==='/api/application-archive'&&req.method==='GET')return send(res,200,{jobs:db.prepare("SELECT j.id,j.title,j.company,j.url,a.archived_at FROM jobs j JOIN application_archive a ON a.job_id=j.id WHERE j.user_id=? AND j.status='archived' ORDER BY a.archived_at DESC").all(uid)});
if(path==='/api/application-archive'&&req.method==='POST'){try{const x=JSON.parse(await body(req));return send(res,200,archiveApplications(db,uid,x.ids));}catch(e){return send(res,400,{error:e.message});}}
const restoreArchiveRoute=path.match(/^\/api\/application-archive\/([a-f0-9-]+)\/restore$/);
if(restoreArchiveRoute&&req.method==='POST'){try{return send(res,200,restoreApplication(db,uid,restoreArchiveRoute[1]));}catch(e){return send(res,409,{error:e.message});}}

const deleteRoute=path.match(/^\/api\/jobs\/([a-f0-9-]+)$/);
if(deleteRoute&&req.method==='DELETE'){const x=JSON.parse(await body(req));if(x.confirm!==deleteRoute[1])return send(res,400,{error:'Confirm permanent deletion of this application'});try{if(unresolvedAttemptMarker(db,uid,deleteRoute[1]))return send(res,409,{error:'This unresolved application is protected. Its attempt history and duplicate barrier must be retained.'});return send(res,200,deleteApplication(db,uid,deleteRoute[1]));}catch(e){return send(res,409,{error:e.message});}}
if(path==='/api/notifications'&&['GET','PUT'].includes(req.method)){
 const emailAllowed=canEmailAccount(db,uid);
 if(req.method==='PUT'){const x=JSON.parse(await body(req));const hasRecipient=Object.hasOwn(x,'submissionEmail');
  if(typeof x.enabled!=='boolean'&&!hasRecipient)return send(res,400,{error:'Choose whether to enable blocker emails'});
  if((x.enabled||hasRecipient&&x.submissionEmail)&&!emailAllowed)return send(res,403,{error:'Email notifications are unavailable until mailbox ownership can be verified.'});
  if(typeof x.enabled==='boolean')db.prepare('INSERT INTO notification_preferences(user_id,enabled) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET enabled=excluded.enabled').run(uid,x.enabled?1:0);
  if(hasRecipient){let recipient;try{recipient=submissionRecipient(x.submissionEmail);}catch(e){return send(res,400,{error:e.message});}
   const current=db.prepare('SELECT email FROM submission_email_preferences WHERE user_id=?').get(uid)?.email||'';
   // Changing the address starts a new window: earlier applications are not re-sent.
   if(!recipient)db.prepare('DELETE FROM submission_email_preferences WHERE user_id=?').run(uid);
   else if(recipient!==current)db.prepare('INSERT INTO submission_email_preferences(user_id,email,since) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET email=excluded.email,since=excluded.since').run(uid,recipient,now());}
 }
 const enabled=!!db.prepare('SELECT enabled FROM notification_preferences WHERE user_id=?').get(uid)?.enabled,submissionEmail=db.prepare('SELECT email FROM submission_email_preferences WHERE user_id=?').get(uid)?.email||'';
 return send(res,200,{submissionEmail:emailAllowed?submissionEmail:'',submissionFailed:db.prepare("SELECT COUNT(*) AS n FROM submission_emails s JOIN jobs j ON j.id=s.job_id WHERE j.user_id=? AND s.last_error IS NOT NULL").get(uid).n,enabled:emailAllowed&&enabled,configured:emailAllowed&&emailConfigured(),emailVerificationRequired:!emailAllowed,failed:db.prepare("SELECT COUNT(*) AS n FROM blocker_emails b JOIN jobs j ON j.id=b.job_id WHERE j.user_id=? AND b.last_error IS NOT NULL").get(uid).n});
}
const experienceRoute=path.match(/^\/api\/applicants\/([a-f0-9-]+)\/experience(?:\/([a-f0-9-]+))?$/);
if(experienceRoute){try{const [,applicant,id]=experienceRoute;if(!db.prepare('SELECT id FROM applicants WHERE id=? AND user_id=?').get(applicant,uid))return send(res,404,{error:'Profile not found.'});
 if(req.method==='GET'&&!id)return send(res,200,{facts:experienceFor(db,uid,applicant)});
 if(req.method==='DELETE'&&id){deleteExperience(db,uid,applicant,id);return send(res,200,{ok:true});}
 if(req.method==='POST'&&!id||req.method==='PUT'&&id){const result=saveExperience(db,uid,applicant,JSON.parse(await body(req)),id);db.prepare("UPDATE public_fill_attempts SET attempted_at='1970-01-01' WHERE state='needs_review' AND job_id IN (SELECT id FROM jobs WHERE user_id=? AND applicant_id=? AND local_attempt_at IS NULL)").run(uid,applicant);return send(res,200,result);}
 return send(res,405,{error:'Unsupported operation.'});
}catch(error){return send(res,400,{error:error.message});}}
const draftRoute=path.match(/^\/api\/jobs\/([a-f0-9-]+)\/draft-answer$/);
if(draftRoute&&req.method==='POST'){try{const x=JSON.parse(await body(req));return send(res,200,await draftForJob(db,uid,draftRoute[1],x.question));}catch(e){return send(res,400,{error:e.message});}}
const researchRoute=path.match(/^\/api\/jobs\/([a-f0-9-]+)\/research-answer$/);
if(researchRoute&&req.method==='POST'){try{const x=JSON.parse(await body(req));return send(res,200,await researchForJob(db,uid,researchRoute[1],x.question));}catch(e){return send(res,400,{error:e.message});}}
if(path==='/api/saved-answer-recovery'&&req.method==='GET')return send(res,200,savedRecoveryStatus(db,uid));
if(path==='/api/answer-library'&&req.method==='GET')return send(res,200,{answers:db.prepare('SELECT a.*,j.company,j.title FROM answer_history a JOIN jobs j ON j.id=a.job_id WHERE a.user_id=? ORDER BY a.updated_at DESC LIMIT 500').all(uid).map(a=>({...a,canReuse:canReuse(a.question)}))});
const libraryRoute=path.match(/^\/api\/answer-library\/([a-f0-9-]+)$/);
if(libraryRoute&&['PUT','DELETE'].includes(req.method)){try{if(req.method==='DELETE')deleteLibrary(db,uid,libraryRoute[1]);else{const x=JSON.parse(await body(req));updateLibrary(db,uid,libraryRoute[1],x.answer,x.reuse===true);}return send(res,200,{ok:true});}catch(e){return send(res,400,{error:e.message});}}
const unresolvedRoute=path.match(/^\/api\/jobs\/([a-f0-9-]+)\/park-unresolved$/);
if(unresolvedRoute&&['GET','POST'].includes(req.method)){try{if(req.method==='GET')return send(res,200,unresolvedAttemptState(db,uid,unresolvedRoute[1]));const input=JSON.parse(await body(req));return send(res,200,parkUnresolvedAttempt(db,uid,unresolvedRoute[1],input.evidence));}catch(e){return send(res,e.message==='Application not found.'?404:409,{error:e.message});}}
if(path==='/api/saved-search-queue'&&req.method==='GET'){try{return send(res,200,savedSearchQueueState(db,uid,{applicant_id:new URL(req.url,'http://localhost').searchParams.get('applicant_id')||undefined}));}catch(e){return send(res,409,{error:e.message||'Could not read saved search queue state'});}}
if(path==='/api/application-batch'&&['GET','POST'].includes(req.method)){try{if(req.method==='GET')return send(res,200,populateBatch(db,uid)||{enabled:false});if(preparationCampaign(db,uid)?.enabled)return send(res,409,{error:'Pause the Chrome preparation campaign before changing queue modes.'});const x=JSON.parse(await body(req));if(x.action==='saved-search')return send(res,200,useSavedSearchQueue(db,uid,x));if(x.action==='next')return send(res,200,nextBatch(db,uid));if(x.action!=='reset')throw Error('Choose reset or next batch');const result=resetSupportBatch(db,uid,x);return send(res,200,result);}catch(e){return send(res,409,{error:e.message});}}
if(path==='/api/work-focus/start-one'&&req.method==='POST'){try{const input=JSON.parse(await body(req));return send(res,200,startOneApplication(db,uid,input.job_id));}catch(e){return send(res,409,{error:e.message});}}
if(path==='/api/work-focus/prepare-one'&&req.method==='POST'){try{const input=JSON.parse(await body(req));return send(res,200,startOneApplication(db,uid,input.job_id,{auto_submit:false}));}catch(e){return send(res,409,{error:e.message});}}
if(path==='/api/work-focus'&&['GET','PUT'].includes(req.method)){try{return send(res,200,req.method==='PUT'?setWorkFocus(db,uid,JSON.parse(await body(req))):ensureFocusedJob(db,uid));}catch(e){return send(res,409,{error:e.message});}}
if(path==='/api/campaign-ledger'&&req.method==='GET')return send(res,200,{lanes:campaignLedgerLanes(db,uid)});
if(path==='/api/campaign-ledger/items'&&req.method==='GET'){
 const lane=new URL(req.url,'http://localhost').searchParams.get('lane');
 return send(res,200,{items:campaignLedgerItems(db,uid,lane)});
}
if(['/api/campaign-ledger/preview','/api/campaign-ledger/import'].includes(path)&&req.method==='POST'){
 try{
  const input=JSON.parse(await body(req,2*1024*1024));
  if(typeof input.csv!=='string'||Buffer.byteLength(input.csv)>1024*1024)return send(res,400,{error:'Choose a CSV of 1 MiB or less.'});
  if(path.endsWith('/preview'))return send(res,200,previewCampaignLedger(input.csv));
  return send(res,200,importCampaignLedger(db,uid,{csv:input.csv,lane:input.lane},recheckImportedCampaignLimit));
 }catch(error){return send(res,400,{error:error.message});}
}
if(path==='/api/automatic-campaign/preview'&&req.method==='GET'){
 const applicantId=new URL(req.url,'http://localhost').searchParams.get('applicant_id');
 try{return send(res,200,previewAutomaticCampaign(db,uid,applicantId));}catch(error){return send(res,400,{error:error.message});}
}
if(path==='/api/automatic-campaign/manual-batch'&&req.method==='POST'){try{return send(res,200,startManualBatch(db,uid,JSON.parse(await body(req))));}catch(error){return send(res,409,{error:error.message});}}
if(path==='/api/automatic-campaign/recover'&&req.method==='POST'){try{const input=JSON.parse(await body(req));return send(res,200,recoverAutomaticPreparation(db,uid,input.job_id));}catch(error){return send(res,409,{error:error.message});}}
if(path==='/api/automatic-campaign'&&['GET','POST','PUT'].includes(req.method)){
 try{
  if(req.method==='GET')return send(res,200,dashboardCampaign(uid));
  const input=JSON.parse(await body(req));
  if(req.method==='POST')return send(res,200,startAutomaticCampaign(db,uid,input));
  if(input.enabled!==false)throw Error('Explicit Start / resume authorization is required.');
  return send(res,200,stopAutomaticCampaign(db,uid));
 }catch(error){return send(res,409,{error:error.message});}
}
if(path==='/api/preparation-campaign'&&['GET','POST','PUT'].includes(req.method)){
 try{
  if(req.method==='GET')return send(res,200,populatePreparationCampaign(db,uid));
  const input=JSON.parse(await body(req));
  if(req.method==='POST'){if(automaticCampaign(db,uid)?.enabled)throw Error('Stop automatic batches before selecting manual preparation.');return send(res,200,startPreparationCampaign(db,uid,input));}
  if(input.enabled!==false)throw Error('Use Start / resume to enable the campaign.');
  db.prepare('UPDATE preparation_campaigns SET enabled=0 WHERE user_id=?').run(uid);return send(res,200,preparationSnapshot(db,uid));
 }catch(error){return send(res,409,{error:error.message});}
}
if(path==='/api/chat'&&req.method==='POST')return send(res,200,await chat(uid,JSON.parse(await body(req))));
if(path==='/api/status'&&req.method==='GET'){const heartbeat=db.prepare('SELECT heartbeat FROM worker_status WHERE id=1').get()?.heartbeat;return send(res,200,{workerOnline:!!heartbeat&&Date.now()-Date.parse(heartbeat)<45000,heartbeat:heartbeat||null,queue:db.prepare("SELECT status,COUNT(*) AS count FROM jobs WHERE user_id=? AND status NOT IN ('duplicate','archived') GROUP BY status").all(uid),connection:connectionStatus(db,uid)});}
const continuationCheck=job=>employerHold(db,job)?.message||(researchConsentWithdrawn(db,job.id,job.applicant_id)?'Drafting consent changed. Review saved answers before continuing.':'');
if(path==='/api/campaign-attribution'&&req.method==='GET')return send(res,200,campaignAttribution(db,uid));
if(path==='/api/answers-inbox'&&req.method==='GET')return send(res,200,answersInbox(db,uid));
if(path==='/api/answers-inbox/answer'&&req.method==='POST'){
 let x;try{x=JSON.parse(await body(req));}catch{return send(res,400,{error:'Invalid answer request'});}
 try{return send(res,200,saveInboxAnswer(db,uid,String(x?.jobId||''),{question:x?.question,answer:x?.answer,remember:x?.remember===true,formKey:x?.formKey,also:x?.also??[],check:continuationCheck}));}
 catch(error){return send(res,error.status||400,{error:error.message});}
}
if(path==='/api/continuations'&&req.method==='GET')return send(res,200,{requests:listContinuations(db,uid)});
if(path==='/api/continuations/claim'&&req.method==='POST')return send(res,200,{request:claimContinuation(db,uid,continuationCheck)});
const continuationRoute=path.match(/^\/api\/jobs\/([a-f0-9-]+)\/continuation$/);
if(continuationRoute){
 if(req.method==='POST')return send(res,200,requestContinuation(db,uid,continuationRoute[1],continuationCheck));
 if(req.method==='DELETE')return send(res,200,cancelContinuation(db,uid,continuationRoute[1]));
 if(req.method==='PUT'){const x=JSON.parse(await body(req));return send(res,200,settleContinuation(db,uid,continuationRoute[1],x.claimId,x.result));}
}

if(path==='/api/employer-limits'&&req.method==='GET'){const quotas=employerQuotas(db,uid);return send(res,200,{limits:quotas.filter(q=>q.hold_until===null||q.hold_until>now()),quotas});}
if(path==='/api/employer-limits'&&req.method==='POST'){const x=JSON.parse(await body(req));return send(res,200,recordEmployerLimit(db,uid,text(x.jobId,60),text(x.message,4000)));}
const heldRoute=path.match(/^\/api\/jobs\/([a-f0-9-]+)\/(queue|continue|continuation|local\/(claim|packet|step|attempt|research-answer|answer|cover-letter)|handoff\/(open|click|drag|upload|text|key|resume))$/);
if(heldRoute&&(req.method==='POST'||heldRoute[2]==='local/packet'&&req.method==='GET')){
 const heldJob=ownJob(uid,heldRoute[1]),held=heldJob&&employerHold(db,heldJob);
 // Reopening the view of an already-retained browser is read-only. A hold
 // still blocks creation, input, resume and submission; it does not hide evidence.
 if(held&&heldRoute[2]==='handoff/open'&&heldJob.handoff_available)return send(res,200,{available:true,readOnly:true});
 if(heldJob&&excludesFrench(db,uid)&&frenchApplication(heldJob)&&['queue','continue','local/claim'].includes(heldRoute[2]))return send(res,409,{error:'French-language applications are excluded by your preference.'});
 if(held&&!(heldRoute[2]==='local/packet'&&heldJob.local_attempt_at))return send(res,409,{error:held.message+' Applications to this employer are paused; other employers can continue.'});
 if(heldJob&&['queue','continue','local/claim','handoff/open'].includes(heldRoute[2])){
  const blocked=companyTransitionCheck(res,heldJob);if(blocked)return blocked;
 }
}
if(path==='/api/language-preference'&&req.method==='PUT'){const x=JSON.parse(await body(req));return send(res,200,setFrenchExclusion(db,uid,x.excludeFrench));}
if(path==='/api/autopilot'&&req.method==='GET'){
 recordBrowserCheckin(db,uid,req.headers['x-applypilot-device']);
 return send(res,200,autopilotState(db,uid));
}
if(path==='/api/autopilot'&&req.method==='PUT'){const x=JSON.parse(await body(req));try{return send(res,200,setAutopilot(db,uid,x.running,x.source));}catch(error){return send(res,400,{error:error.message});}}
if(path==='/api/pipeline'&&req.method==='GET'){const rows=db.prepare("SELECT * FROM jobs WHERE user_id=? AND status='saved'").all(uid),visible=splitApplicationCooldowns(db,uid,prioritizeApplications(db,uid,rows));return send(res,200,{...pipelineStatus(db,uid),found:visible.jobs.length,deferred:visible.deferred.length});}
if(path==='/api/pipeline'&&req.method==='PUT'){const x=JSON.parse(await body(req));if(x.enabled===true&&autopilotStopped(db,uid))return send(res,409,{error:'ApplyPilot is stopped. Start it to queue found jobs automatically.'});try{return send(res,200,setPipeline(db,uid,x.enabled));}catch(error){return send(res,400,{error:error.message});}}
if(path==='/api/pipeline/queue-found'&&req.method==='POST')return send(res,200,queueFoundApplications(db,uid));

if(path==='/api/operations'&&req.method==='GET'){
 const rows=db.prepare("SELECT * FROM jobs WHERE user_id=? AND status NOT IN ('archived','duplicate','submitted','interview','rejected','offer')").all(uid);
 const {deferred}=splitApplicationCooldowns(db,uid,rows);
 return send(res,200,hideCooldownActions(operationSnapshot(db,uid),deferred.map(job=>job.id)));
}
if(path==='/api/activity'&&req.method==='GET')return send(res,200,{events:db.prepare('SELECT e.at,e.type,e.message,j.id AS job_id,j.title,j.company,j.applicant_id FROM events e JOIN jobs j ON j.id=e.job_id WHERE j.user_id=? AND j.status NOT IN (\'archived\',\'duplicate\') ORDER BY e.id DESC LIMIT 100').all(uid)});
if(path==='/api/me')return send(res,200,{email:db.prepare('SELECT email FROM users WHERE id=?').get(uid)?.email});
if(path==='/api/funnel'&&req.method==='GET')return send(res,200,funnelStatus(db,uid));
const manualFunnel=path.match(/^\/api\/funnel\/([a-f0-9-]+)\/manual$/);
if(manualFunnel&&req.method==='POST')return send(res,201,loadManualApplication(db,uid,manualFunnel[1],JSON.parse(await body(req))));
if(path==='/api/funnel'&&req.method==='POST'){const result=createFunnelBatch(db,uid,JSON.parse(await body(req,1100000)));setImmediate(funnelTick);return send(res,201,result);}
if(path==='/api/campaign-discovery'&&req.method==='POST'){
 const x=JSON.parse(await body(req));
 try{return send(res,200,configureCampaignDiscovery(db,uid,x));}
 catch(error){return send(res,400,{error:error.message});}
}
if(path==='/api/funnel/discovery'&&req.method==='POST'){const x=JSON.parse(await body(req)),result=enableWorldwideDiscovery(db,uid,x.applicant_id);setImmediate(()=>runSearch(result.id,uid).catch(error=>console.error('Worldwide discovery:',error.message)));return send(res,200,result);}
const funnelRetry=path.match(/^\/api\/funnel\/([a-f0-9-]+)\/retry$/);
if(funnelRetry&&req.method==='POST'){const result=retryFunnelItem(db,uid,funnelRetry[1]);setImmediate(funnelTick);return send(res,200,result);}
if(path==='/api/searches'&&req.method==='GET')return send(res,200,{intervalSeconds:SEARCH_INTERVAL_SECONDS,backlog:DISCOVERY_BACKLOG,searches:db.prepare('SELECT * FROM searches WHERE user_id=? ORDER BY created_at DESC').all(uid).map(s=>({...s,boards:JSON.parse(s.boards_json),boards_json:undefined,last_result:s.last_result_json?JSON.parse(s.last_result_json):null,last_result_json:undefined}))});
if(path==='/api/searches'&&req.method==='POST'){
  const x=JSON.parse(await body(req,1000000)),p=db.prepare('SELECT id FROM applicants WHERE id=? AND user_id=?').get(x.applicant_id,uid);
  if(!p)return send(res,400,{error:'Select your applicant profile'});
  const scope=normalizeSearchScope(x.scope),instruction=searchInstruction(x.instruction||(scope?scope.roles.join(', '):'')),boards=parseBoards(x.boards);if(!scope)parseIntent(instruction);
  const id=randomUUID();db.prepare('INSERT INTO searches(id,user_id,applicant_id,instruction,boards_json,auto_queue,created_at,scope_json) VALUES(?,?,?,?,?,?,?,?)').run(id,uid,p.id,instruction,JSON.stringify(boards),x.auto_queue===true?1:0,now(),scope?JSON.stringify(scope):null);
  return send(res,201,{id});
}
const searchPreferenceRoute=path.match(/^\/api\/searches\/([a-f0-9-]+)\/preferences$/);
if(searchPreferenceRoute&&req.method==='PUT'){
 const result=setSearchRemotePreference(db,uid,searchPreferenceRoute[1],JSON.parse(await body(req)));
 return result?send(res,200,result):send(res,404,{error:'Search not found'});
}
let searchRoute=path.match(/^\/api\/searches\/([a-f0-9-]+)\/(run|toggle)$/);
if(searchRoute&&req.method==='POST'){
  const s=db.prepare('SELECT * FROM searches WHERE id=? AND user_id=?').get(searchRoute[1],uid);if(!s)return send(res,404,{error:'Search not found'});
  if(searchRoute[2]==='toggle'){db.prepare('UPDATE searches SET enabled=? WHERE id=?').run(s.enabled?0:1,s.id);return send(res,200,{enabled:!s.enabled})}
  return send(res,200,await runSearch(s.id,uid));
}
if(path==='/api/applicants'&&req.method==='GET')return send(res,200,{applicants:db.prepare('SELECT id,user_id,name,email,phone,location,focus,execution_mode,answers_json,consent,ai_consent,google_research_consent,gemini_facts_consent,resume_path IS NOT NULL AS has_resume FROM applicants WHERE user_id=?').all(uid).map(p=>({...p,answers:JSON.parse(p.answers_json),reusableAnswers:{...reusableAnswers(db,p)},answers_json:undefined,user_id:undefined,resume_path:undefined}))});
if(path==='/api/applicants'&&req.method==='POST'){let x=JSON.parse(await body(req)),id=randomUUID();db.prepare('INSERT INTO applicants(id,user_id,name,email,phone,location,focus,answers_json,consent,ai_consent,google_research_consent,gemini_facts_consent,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,uid,text(x.name,150),text(x.email,254),text(x.phone,50),text(x.location,150),text(x.focus,300),JSON.stringify(x.answers||{}),x.consent===true?1:0,x.ai_consent===true?1:0,x.google_research_consent===true?1:0,x.gemini_facts_consent===true?1:0,now());db.prepare('UPDATE applicants SET execution_mode=? WHERE id=?').run(x.execution_mode==='local'?'local':'cloud',id);return send(res,201,{id})}
let m=path.match(/^\/api\/applicants\/([a-f0-9-]+)$/);if(m&&req.method==='PUT'){let x=JSON.parse(await body(req)),p=db.prepare('SELECT * FROM applicants WHERE id=? AND user_id=?').get(m[1],uid);if(!p)return send(res,404,{error:'Applicant not found'});db.prepare('UPDATE applicants SET name=?,email=?,phone=?,location=?,focus=?,answers_json=?,consent=?,ai_consent=?,google_research_consent=?,gemini_facts_consent=? WHERE id=?').run(text(x.name,150),text(x.email,254),text(x.phone,50),text(x.location,150),text(x.focus,300),JSON.stringify(x.answers||{}),x.consent===true?1:0,x.ai_consent===true?1:0,x.google_research_consent===true?1:0,(x.gemini_facts_consent===undefined?!!p.gemini_facts_consent:x.gemini_facts_consent===true)?1:0,p.id);if(['local','cloud'].includes(x.execution_mode))db.prepare('UPDATE applicants SET execution_mode=? WHERE id=?').run(x.execution_mode,p.id);return send(res,200,{ok:true})}

const resumeEditRoute=path.match(/^\/api\/applicants\/([a-f0-9-]+)\/resume-edit$/);
if(resumeEditRoute&&req.method==='POST'){
 const x=JSON.parse(await body(req,100000));
 if(x.action==='preview')return send(res,200,await prepareResumeEdit(db,uid,resumeEditRoute[1],x.text));
 if(x.action==='save')return send(res,200,await saveResumeEdit(db,uid,resumeEditRoute[1],x.draftId,uploadDir));
 return send(res,400,{error:'Choose preview or save'});
}
const previousResumeRoute=path.match(/^\/api\/applicants\/([a-f0-9-]+)\/resume-previous$/);
if(previousResumeRoute&&req.method==='GET'){
 const file=previousResumePath(db,uid,previousResumeRoute[1]);
 if(!file)return send(res,404,{error:'No previous resume version is saved'});
 const bytes=await readFile(file),ext=extname(file).toLowerCase();
 return send(res,200,{name:'previous-resume'+ext,mime:ext==='.pdf'?'application/pdf':'application/vnd.openxmlformats-officedocument.wordprocessingml.document',base64:bytes.toString('base64')});
}

m=path.match(/^\/api\/applicants\/([a-f0-9-]+)\/resume$/);
if(m&&req.method==='GET'){
 const p=db.prepare('SELECT name,resume_path FROM applicants WHERE id=? AND user_id=?').get(m[1],uid);
 if(!p)return send(res,404,{error:'Applicant not found'});
 if(!p.resume_path)return send(res,404,{error:'No resume has been uploaded for this profile'});
 const bytes=await readFile(p.resume_path),ext=extname(p.resume_path).toLowerCase();if(bytes.length>limit)throw Error('Resume too large');
 let extracted='',previewNotice='';try{extracted=(await resumeText(p.resume_path,ext)).slice(0,100000);}catch{previewNotice='Text preview is unavailable. Download the original file to inspect it.';}
 return send(res,200,{name:'resume'+ext,applicant:p.name,mime:ext==='.pdf'?'application/pdf':'application/vnd.openxmlformats-officedocument.wordprocessingml.document',bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),base64:bytes.toString('base64'),text:extracted,hasPrevious:!!previousResumePath(db,uid,m[1]),previewNotice});
}
if(m&&req.method==='POST'){let p=db.prepare('SELECT * FROM applicants WHERE id=? AND user_id=?').get(m[1],uid);if(!p)return send(res,404,{error:'Applicant not found'});let kind=req.headers['content-type'],ext=kind==='application/pdf'?'.pdf':kind==='application/vnd.openxmlformats-officedocument.wordprocessingml.document'?'.docx':null;if(!ext)return send(res,415,{error:'Use PDF or DOCX'});let bytes=await body(req,limit);if(bytes.length<100)return send(res,400,{error:'Resume appears empty'});if(ext==='.pdf'&&!bytes.subarray(0,5).equals(Buffer.from('%PDF-')))return send(res,400,{error:'Invalid PDF'});if(ext==='.docx'&&!bytes.subarray(0,2).equals(Buffer.from('PK')))return send(res,400,{error:'Invalid DOCX'});await mkdir(uploadDir,{recursive:true,mode:0o700});let file=join(uploadDir,randomUUID()+ext);await writeFile(file,bytes,{mode:0o600});db.prepare('UPDATE applicants SET resume_path=? WHERE id=?').run(file,p.id);if(p.resume_path)await unlink(p.resume_path).catch(()=>{});let roles=[],instruction='',resumeNotice='';try{roles=await resumeRoles(file,ext);if(roles.length)instruction=createResumeSearch(uid,p,roles);else resumeNotice='No clear role titles found in the resume. Add a search manually.'}catch(e){console.error('Resume parsing:',e.message);resumeNotice='Resume saved, but its text could not be read. Add a search manually.'}return send(res,200,{ok:true,roles,instruction,resumeNotice})}
if(path==='/api/jobs'&&req.method==='GET'){const automatic=dashboardCampaign(uid);const preparation=populatePreparationCampaign(db,uid);const memberMap=new Map((preparation.members||[]).map(m=>[m.job_id,m]));const batch=populateBatch(db,uid);const focused=ensureFocusedJob(db,uid);const rows=db.prepare(`SELECT id,applicant_id,normalized_url,title,company,url,status,notes,confirmation,challenge,created_at,updated_at,required_fields_json,answers_json,handoff_available,local_phase,local_attempt_at,attempts,match_score,job_metadata_json,metadata_attempt_at,(SELECT COUNT(*) FROM manual_submit_clicks c WHERE c.job_id=jobs.id) AS manual_submit_clicks,(SELECT execution_mode FROM applicants WHERE id=jobs.applicant_id AND user_id=jobs.user_id) AS execution_mode,(SELECT message FROM events WHERE job_id=jobs.id AND type IN ('paused','needs_review') ORDER BY id DESC LIMIT 1) AS blocker_message,(SELECT message FROM events WHERE job_id=jobs.id ORDER BY id DESC LIMIT 1) AS last_message FROM jobs WHERE user_id=? AND status NOT IN ('duplicate','archived') AND (NOT EXISTS(SELECT 1 FROM work_focus f WHERE f.user_id=jobs.user_id AND f.enabled=1) OR id=(SELECT job_id FROM work_focus f WHERE f.user_id=jobs.user_id) OR EXISTS(SELECT 1 FROM work_focus f WHERE f.user_id=jobs.user_id AND f.enabled=1 AND f.skip_blocked=1) AND (status IN ('paused','needs_review') OR status='local_browser' AND local_phase='blocked') OR EXISTS(SELECT 1 FROM work_focus f WHERE f.user_id=jobs.user_id AND f.search_queue_only=1) AND (local_attempt_at IS NOT NULL OR attempts>0 OR local_phase IN ('uncertain','verifying') OR challenge IN ('Unconfirmed submission','Submission in progress')) OR status IN ('submitted','interview','rejected','offer')) ORDER BY match_score DESC,discovery_priority,created_at DESC`).all(uid).filter(j=>!batch?.enabled||batch.job_ids.includes(j.id)||['submitted','interview','rejected','offer'].includes(j.status)).map(job=>{let questions=[];try{questions=JSON.parse(job.required_fields_json||'[]')}catch{}return {...job,preparation:memberMap.get(job.id)||null,...(preparation.enabled&&memberMap.has(job.id)?{execution_mode:'local'}:{}),automatic_member:!!automaticMember(db,{...job,user_id:uid}),has_cover_letter:hasCoverLetter(db,job.id),official_careers:officialCareers(job),employer_hold:employerHold(db,{...job,user_id:uid}),listing_check_due:listingCheckDue(db,{...job,user_id:uid}),metadata:metadataFor(job),editing_questions:db.prepare('SELECT question FROM answer_save_state WHERE job_id=? AND editing=1').all(job.id).map(r=>r.question),draft_needs:Object.fromEntries(db.prepare("SELECT question,json_extract(result_json,'$.reason') AS reason FROM professional_draft_cache WHERE job_id=? AND json_extract(result_json,'$.answer')=''").all(job.id).map(row=>[row.question,row.reason])),application_only_questions:[...new Set(questions.filter(question=>typeof question==='string'&&!canReuse(question)))]};});const ranked=prioritizeApplications(db,uid,rows).map(j=>({...j,queue_position:preparation.enabled?(memberMap.get(j.id)?.position??100000+j.queue_position):j.queue_position}));return send(res,200,{...splitApplicationCooldowns(db,uid,ranked),focus:focused,batch,preparation,automatic,
 // Read-only listing checks are listed separately from the (possibly focused or
 // parked) application list, so a fresh LinkedIn/Indeed card can be verified at all.
 listing_checks:db.prepare("SELECT * FROM jobs WHERE user_id=? AND status IN ('saved','queued') AND local_attempt_at IS NULL AND (url LIKE 'https://www.linkedin.com/jobs/view/%' OR url LIKE 'https://%indeed.com/viewjob?jk=%') ORDER BY created_at LIMIT 200").all(uid).filter(job=>listingCheckDue(db,job)).slice(0,10).map(job=>({id:job.id,url:job.url,title:job.title,company:job.company}))});}
// Read-only listing check from the applicant's browser for one untouched saved
// LinkedIn/Indeed job. Never claims, fills or applies.
{const listing=path.match(/^\/api\/jobs\/([a-f0-9-]{36})\/listing-check$/);if(listing&&req.method==='POST'){const x=JSON.parse(await body(req,200000));const r=recordListingCheck(db,uid,listing[1],x);return send(res,r.status,r.status===200?{eligible:r.eligible,blocker:r.blocker,reasons:r.reasons}:{error:r.error});}}
if(path==='/api/jobs/board-import'&&req.method==='POST'){
 // Jobs the applicant chose to add from a LinkedIn/Indeed results page. Saved
 // (not applied) with the card's visible text; repeats across sources are
 // caught by the same identity, duplicate and history guards as any job.
 const x=JSON.parse(await body(req,200000));
 if(!['linkedin','indeed'].includes(x.board)||!Array.isArray(x.jobs)||!x.jobs.length||x.jobs.length>50)return send(res,400,{error:'Add 1–50 LinkedIn or Indeed jobs at a time.'});
 const last=db.prepare("SELECT MAX(e.at) AS at FROM events e JOIN jobs j ON j.id=e.job_id WHERE j.user_id=? AND e.type='board_import'").get(uid)?.at;
 if(last&&Date.now()-Date.parse(last)<20000)return send(res,429,{error:'Wait a few seconds before adding another page.'});
 const profiles=db.prepare("SELECT id FROM applicants WHERE user_id=? AND execution_mode='local' ORDER BY created_at").all(uid);
 const p=x.applicant_id?profiles.find(r=>r.id===x.applicant_id):profiles.length===1?profiles[0]:null;
 if(!p)return send(res,400,{error:profiles.length?'Choose which local profile these jobs are for.':'Set a profile to My Windows browser first.'});
 const result={added:0,existing:0,duplicates:0,rejected:0,ids:[]},date=now();
 for(const item of x.jobs){
  let url,openURL;try{url=normalizeURL(String(item?.url||''));openURL=nativeOpenURL(String(item?.url||''));}catch{result.rejected++;continue;}
  if(nativeBoard(url)!==x.board){result.rejected++;continue;}
  if(db.prepare('SELECT 1 FROM jobs WHERE applicant_id=? AND normalized_url=?').get(p.id,url)){result.existing++;continue;}
  const id=randomUUID(),meta={foundVia:x.board+'-search',boardCard:{title:text(item.title,200),company:text(item.company,200),location:text(item.location,200),seenAt:date}};
  try{db.prepare('INSERT INTO jobs(id,user_id,applicant_id,title,company,url,normalized_url,notes,job_metadata_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(id,uid,p.id,text(item.title,200),text(item.company,200),openURL,url,'',JSON.stringify(meta),date,date);}catch{result.existing++;continue;}
  event(id,'board_import','Added from a '+(x.board==='linkedin'?'LinkedIn':'Indeed')+' results page');
  const row=db.prepare('SELECT * FROM jobs WHERE id=?').get(id);
  if(row.status==='duplicate'){result.duplicates++;continue;}
  if(priorApplication(db,uid,row)){db.prepare("UPDATE jobs SET status='duplicate',challenge='Already applied or in progress',updated_at=? WHERE id=?").run(date,id);event(id,'duplicate','Same employer role already applied or in progress through another source.');result.duplicates++;continue;}
  result.added++;result.ids.push(id);
 }
 return send(res,200,result);
}
if(path==='/api/jobs'&&req.method==='POST'){let x=JSON.parse(await body(req)),p=db.prepare('SELECT id FROM applicants WHERE id=? AND user_id=?').get(x.applicant_id,uid);if(!p)return send(res,400,{error:'Select your applicant profile'});let url=normalizeURL(x.url),openURL=nativeBoard(url)?nativeOpenURL(x.url):url,id=randomUUID(),date=now();if(!supported(url))return send(res,400,{error:'Use a supported direct employer application link. Aggregator listings are not accepted.'});try{db.prepare('INSERT INTO jobs(id,user_id,applicant_id,title,company,url,normalized_url,notes,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,uid,p.id,text(x.title,200),text(x.company,200),openURL,url,text(x.notes,2000),date,date)}catch{return send(res,409,{error:'Job already tracked for this applicant'})}event(id,'saved','Job added');return send(res,201,{id})}
// Local browser mode owns the application until a receipt is recorded.
const letterRoute=path.match(/^\/api\/jobs\/([a-f0-9-]+)\/cover-letter$/);
if(letterRoute&&req.method==='GET'){
 if(!ownJob(uid,letterRoute[1]))return send(res,404,{error:'Application not found.'});
 return send(res,200,{coverLetter:coverLetterPreview(db,uid,letterRoute[1])});
}
let localRoute=path.match(/^\/api\/jobs\/([a-f0-9-]+)\/local\/(claim|packet|progress|answer|cover-letter|research-answer|research-used|step|attempt|submitted|capture|assistance|posting)$/);
if(localRoute){
 const j=ownJob(uid,localRoute[1]);if(!j)return send(res,404,{error:'Job not found'});
 const focus=db.prepare('SELECT job_id FROM work_focus WHERE user_id=? AND enabled=1').get(uid);if(focus&&focus.job_id!==j.id&&['claim','packet','step'].includes(localRoute[2]))return send(res,409,{error:'This application is parked while you work on one job at a time.'});
 if(!inActiveBatch(db,j)&&['claim','packet','step','answer','cover-letter'].includes(localRoute[2]))return send(res,409,{error:'This application is outside your active batch.'});
 const action=localRoute[2],owner=req.headers['x-applypilot-device'];
 if(unresolvedAttemptMarker(db,uid,j.id)&&action!=='submitted')return send(res,409,{error:'This unresolved application is parked. Only a genuine employer receipt can reconcile it; execution and retries are blocked.'});
 if(typeof owner!=='string'||!/^[a-f0-9-]{36}$/.test(owner))return send(res,400,{error:'Update the extension and reconnect this browser'});
 if(action==='claim'&&req.method==='POST'){
  if(automaticMember(db,j)&&automaticCampaign(db,uid)?.executor!=='browser')return send(res,409,{error:'This automatic campaign application belongs to the hosted worker.'});
  const automaticProblem=automaticMember(db,j)&&automaticClaimProblem(db,j);if(automaticProblem)return send(res,409,{error:automaticProblem});
  const savedQueueProblem=preparationClaimProblem(db,j)??savedSearchClaimProblem(db,j);if(savedQueueProblem)return send(res,409,{error:savedQueueProblem});
  // Before a form opens: weak role fit or a scope contradiction (for example
  // "remote" with required office attendance) is a recorded blocker, not a fill.
  if(j.status!=='local_browser'&&!j.local_attempt_at){const held=employerHold(db,j);if(held)return send(res,409,{error:held.message||'This employer is held.'});const scoped=currentScopeAssessment(db,j);if(scoped?.eligibility?.eligible===false){db.prepare("UPDATE jobs SET status='needs_review',challenge=?,updated_at=? WHERE id=? AND status IN ('saved','queued')").run(text(scoped.eligibility.reason,300),now(),j.id);event(j.id,'blocked_before_open',scoped.eligibility.reason);return send(res,409,{error:scoped.eligibility.reason});}}
  if(j.status==='local_browser'){
   if(j.local_owner&&j.local_owner!==owner)return send(res,409,{error:'This application belongs to another browser. Complete it there or record an employer receipt.'});
   if(researchConsentWithdrawn(db,j.id,j.applicant_id))return send(res,403,{error:'AI answer drafting consent was withdrawn'});
   db.prepare("UPDATE jobs SET local_owner=?,local_attempt_at=CASE WHEN local_owner IS NULL THEN COALESCE(local_attempt_at,?) ELSE local_attempt_at END WHERE id=?").run(owner,now(),j.id);
   const current=db.prepare('SELECT local_attempt_at FROM jobs WHERE id=?').get(j.id);
   return send(res,200,{ok:true,attempted:!!current.local_attempt_at,phase:j.local_phase});
  }
  if(!['saved','queued','paused','needs_review'].includes(j.status)||['Unconfirmed submission','Submission in progress'].includes(j.challenge))return send(res,409,{error:'Wait for the worker or check the employer receipt before opening a local application'});
  if(metadataFor(j).available===false)return send(res,409,{error:'This employer posting is no longer available. Choose a current match.'});
  if(!supported(j.url))return send(res,400,{error:'Use a supported direct employer application link'});
  const p=db.prepare('SELECT * FROM applicants WHERE id=? AND user_id=?').get(j.applicant_id,uid);
  if(!p?.consent||!p.email||!p.resume_path)return send(res,400,{error:'Applicant consent, email and resume required'});
  if(researchConsentWithdrawn(db,j.id,p.id))return send(res,403,{error:'AI answer drafting consent was withdrawn'});
  if(j.handoff_available){
   try{const r=await fetch('http://127.0.0.1:8081/'+j.id+'/close',{method:'POST',headers:{authorization:req.headers.authorization,'content-type':'application/json'},body:'{}',signal:AbortSignal.timeout(20000)});if(!r.ok)throw Error();}
   catch{return send(res,409,{error:'Close the existing live session before switching to your browser'});}
  }
  let result;try{result=db.prepare("UPDATE jobs SET status='local_browser',handoff_available=0,challenge='Local browser',local_owner=?,local_phase='ready',updated_at=? WHERE id=? AND status=? AND COALESCE(challenge,'')=COALESCE(?,'')").run(owner,now(),j.id,j.status,j.challenge);}
  catch(error){companyTransitionFailure(res,j,error);return;}
  if(!result.changes)return send(res,409,{error:'Application changed. Refresh before continuing'});
  event(j.id,'local_browser','Opening in your browser. Cloud retries disabled for this application.');return send(res,200,{ok:true});
 }
 if(j.local_owner!==owner)return send(res,409,{error:'Application belongs to another browser'});
 if(['submitted','interview','rejected','offer'].includes(j.status)&&action==='attempt')return send(res,200,{ok:true,confirmed:true});
 if(j.status!=='local_browser'&&!(action==='submitted'&&['submitted','interview','rejected','offer'].includes(j.status)))return send(res,409,{error:'This application is not active in your browser'});
 if(action==='assistance'&&req.method==='POST'){
   const x=JSON.parse(await body(req));
   if(!['human','tracking','partial'].includes(x.kind))return send(res,400,{error:'Unknown assistance record'});
   if(x.kind==='human'&&!db.prepare("SELECT 1 FROM events WHERE job_id=? AND type='human_assistance'").get(j.id))event(j.id,'human_assistance','Applicant interacted with the employer form.');
   if(x.kind==='tracking'&&!j.local_attempt_at&&!db.prepare("SELECT 1 FROM events WHERE job_id=? AND type IN ('completion_tracking','assistance_boundary','filled','human_assistance')").get(j.id))event(j.id,'completion_tracking','Form assistance tracking started before a fresh employer page.');
   if(x.kind==='partial'&&!db.prepare("SELECT 1 FROM events WHERE job_id=? AND type IN ('completion_tracking','assistance_boundary')").get(j.id))event(j.id,'assistance_boundary','An existing employer page was reused; earlier assistance is unknown.');
   return send(res,200,{ok:true});
  }
  if(action==='capture'&&req.method==='POST'){const x=JSON.parse(await body(req)),fields=Array.isArray(x.fields)?x.fields.filter(f=>typeof f?.question==='string'&&!hasResearchDraftForQuestion(db,j.id,f.question.trim())&&!hasFactDraft(db,j.id,f.question.trim())):x.fields;return send(res,200,{saved:captureAnswers(db,j,fields)});}
 if(action==='packet'&&req.method==='GET'){
  const p=db.prepare('SELECT * FROM applicants WHERE id=? AND user_id=?').get(j.applicant_id,uid);
  if(!p?.consent)return send(res,403,{error:'Applicant consent required'});
  if(researchConsentWithdrawn(db,j.id,p.id))return send(res,403,{error:'AI answer drafting consent was withdrawn'});
  const bytes=await readFile(p.resume_path);if(bytes.length>limit)throw Error('Resume too large');
  const applicationAnswers=JSON.parse(j.answers_json||'{}');if(!p.google_research_consent)for(const [question,answer] of Object.entries(applicationAnswers))if(isResearchDraft(db,j.id,question,answer))delete applicationAnswers[question];
  const campaign=preparationCampaign(db,uid),member=preparationMember(db,j);
  return send(res,200,{prepareSteps:!!(campaign?.enabled&&member&&member.campaign_id===campaign.id&&!member.excluded_at),autonomousSubmit:metadataFor(j).manualReview||globalThis.ApplyPilotPolicy.customApplication(j.url)?false:focusAllowsSubmit(db,j),job:{id:j.id,url:j.url,title:j.title,company:j.company,attempted:!!j.local_attempt_at,phase:j.local_phase,applicantWritingRequired:jobRequiresApplicantWriting(j)},profile:{name:p.name,email:p.email,phone:p.phone,location:p.location},answers:{...reusableAnswers(db,p),...applicationAnswers},savedFactsAvailable:true,nativeBoard:nativeBoard(j.url),aiAssistance:(nativeBoard(j.url)?!!(p.gemini_facts_consent&&process.env.GEMINI_API_KEY):true)&&!!((p.google_research_consent||p.gemini_facts_consent)&&process.env.GEMINI_API_KEY||p.ai_consent&&process.env.OPENAI_API_KEY&&process.env.OPENAI_MODEL),applicationOnlyQuestions:db.prepare('SELECT question FROM research_drafts WHERE job_id=? UNION SELECT question FROM fact_drafts WHERE job_id=?').all(j.id,j.id).map(row=>row.question),excludeFrench:excludesFrench(db,uid),resume:{name:'resume'+extname(p.resume_path),bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),base64:bytes.toString('base64')}});
 }
 if(action==='cover-letter'&&req.method==='POST'){
  const x=JSON.parse(await body(req));
  try{return send(res,200,await prepareCoverLetter(db,uid,j.id,{question:text(x.question,4000),required:x.required===true,format:x.format,accept:text(x.accept,2000),maxLength:Number.isInteger(x.maxLength)&&x.maxLength>=0?Math.min(x.maxLength,4000):4000,fieldHelp:text(x.fieldHelp,2000),expectedOwner:owner,check:job=>{
   const focus=db.prepare('SELECT job_id FROM work_focus WHERE user_id=? AND enabled=1').get(uid),campaign=preparationCampaign(db,uid),member=preparationMember(db,job);
   return focus&&focus.job_id!==job.id?'This application is parked.':member&&(!campaign?.enabled||member.excluded_at||member.campaign_id!==campaign.id)?'This preparation campaign is paused.':employerHold(db,job)?.message||((policy=>policy.allowed?'':policy.message)(companyApplicationPolicy(db,job.applicant_id,job)))||'';
  }}));}catch(error){return send(res,400,{error:error.message});}
 }
 if(action==='posting'&&req.method==='POST'){
  // The applicant's browser reports what the bound LinkedIn/Indeed job page
  // shows. The assessment is deterministic and is saved with the job so the
  // submission reservation can require a fresh, eligible check.
  if(!nativeBoard(j.url))return send(res,400,{error:'Posting checks apply to LinkedIn and Indeed jobs.'});
  if(j.local_attempt_at)return send(res,409,{error:'A submission may already have occurred. Check the employer receipt.'});
  const x=JSON.parse(await body(req)),meta=metadataFor(j);
  const assessment=assessNativePosting(j,x,currentSearchScope(db,j));
  if(assessment.title&&!j.title)db.prepare('UPDATE jobs SET title=? WHERE id=?').run(text(assessment.title,200),j.id);
  if(assessment.company&&!j.company)db.prepare('UPDATE jobs SET company=? WHERE id=?').run(text(assessment.company,200),j.id);
  const fresh=db.prepare('SELECT * FROM jobs WHERE id=?').get(j.id);
  const prior=assessment.eligible?priorApplication(db,uid,fresh):null;
  const result=prior?{...assessment,eligible:false,blocker:'Already applied or in progress for this employer role through another source. Repeat application blocked.',reasons:[...assessment.reasons,'Cross-source duplicate']}:assessment;
  const merged={...meta,native:result,foundVia:meta.foundVia||nativeBoard(j.url),...(result.eligible?{}:{eligibility:{eligible:false,reason:result.blocker}}),...(result.eligible?{description:String(x.description||'').slice(0,24000),location:result.location,remote:result.workplace==='remote',pay:result.pay,eligibility:result.eligibility,available:true,checkedAt:result.checkedAt}:{})};
  db.prepare('UPDATE jobs SET job_metadata_json=?,updated_at=? WHERE id=?').run(JSON.stringify(merged),now(),j.id);
  event(j.id,'posting_checked',result.eligible?'Job-board posting checked: '+result.reasons.join('; '):'Job-board posting blocked: '+result.blocker);
  return send(res,200,{eligible:result.eligible,blocker:result.blocker,reasons:result.reasons,rank:result.rank||null});
 }
 if(action==='answer'&&req.method==='POST'){
  const x=JSON.parse(await body(req));try{return send(res,200,await prepareFormAnswer(db,uid,j.id,x.question,{expectedOwner:owner,choices:x.choices,answerFormat:x.answerFormat==='number'?'number':'text',maxLength:Number.isInteger(x.maxLength)&&x.maxLength>0?Math.min(x.maxLength,4000):4000,fieldHelp:text(x.fieldHelp,2000),check:job=>{const focus=db.prepare('SELECT job_id FROM work_focus WHERE user_id=? AND enabled=1').get(uid);return focus&&focus.job_id!==job.id?'This application is parked.':employerHold(db,job)?.message||((policy=>policy.allowed?'':policy.message)(companyApplicationPolicy(db,job.applicant_id,job)))||'';}}));}catch(error){return send(res,400,{error:error.message});}
 }
 if(action==='research-answer'&&req.method==='POST'){
  // Web research is not used on LinkedIn/Indeed; Gemini professional-fact drafting is (via /local/answer).
  if(nativeBoard(j.url))return send(res,403,{error:'Web research is not used for LinkedIn and Indeed applications. Routine professional questions use Gemini with your saved facts.'});
  const x=JSON.parse(await body(req)),question=text(x.question,4000);if(!question)return send(res,400,{error:'A public job-page question is required'});
  try{
   if(!db.prepare('SELECT google_research_consent FROM applicants WHERE id=? AND user_id=?').get(j.applicant_id,uid)?.google_research_consent)return send(res,403,{error:'Enable Google public job-page drafting in profile setup first.'});
   const answers=JSON.parse(j.answers_json||'{}'),saved=Object.entries(answers).find(([,answer])=>typeof answer==='string'&&isResearchDraft(db,j.id,question,answer));
   if(saved)return send(res,200,{answer:saved[1],requiresReview:true,citations:[]});
   const result=await researchForJob(db,uid,j.id,question);if(!result.answer)return send(res,200,result);
   Object.defineProperty(answers,question,{value:result.answer,enumerable:true,configurable:true,writable:true});db.prepare('UPDATE jobs SET answers_json=?,updated_at=? WHERE id=?').run(JSON.stringify(answers),now(),j.id);
   return send(res,200,result);
  }catch(error){return send(res,400,{error:error.message});}
 }
 if(action==='research-used'&&req.method==='POST'){
  const x=JSON.parse(await body(req)),questions=Array.isArray(x.questions)?x.questions.filter(question=>typeof question==='string'&&question.trim()&&question.length<=4000).slice(0,100):[];
  if(!questions.length)return send(res,400,{error:'Research-backed fields required'});
  let marked=0;for(const question of questions)if(markResearchDraftUsed(db,j.id,question))marked++;
  if(!marked)return send(res,400,{error:'Research provenance not found for these fields'});
  if(researchConsentWithdrawn(db,j.id,j.applicant_id))return send(res,403,{error:'AI answer drafting consent was withdrawn'});
  return send(res,200,{marked});
 }
 if(action==='step'&&req.method==='POST'){
  const automaticProblem=automaticMember(db,j)&&automaticClaimProblem(db,j);if(automaticProblem)return send(res,409,{error:automaticProblem});
  const campaign=preparationCampaign(db,uid),member=preparationMember(db,j);
  if(member&&(!campaign?.enabled||member.excluded_at||member.campaign_id!==campaign.id))return send(res,409,{error:'This preparation campaign is paused or this form is outside its current selection.'});
  const p=db.prepare('SELECT consent FROM applicants WHERE id=?').get(j.applicant_id);
  if(!p?.consent)return send(res,403,{error:'Applicant consent was withdrawn'});
  if(researchConsentWithdrawn(db,j.id,j.applicant_id))return send(res,403,{error:'AI answer drafting consent was withdrawn'});
  return send(res,200,{ok:true});
 }
 if(action==='attempt'&&req.method==='POST'){
  const x=JSON.parse(await body(req));
  if(typeof x.before!=='string'||!boundApplication(x.url,j.url))return send(res,409,{error:'Application identity requires review before recording an employer limit or submission.'});
  if(applicationLimit(x.before)){recordEmployerLimit(db,uid,j.id,x.before,{source:'Employer page observed by browser helper'});return send(res,409,{error:'Employer application limit reached. Other employers can continue.'});}
  if(applicationQuota(x.before)){recordEmployerLimit(db,uid,j.id,x.before,{source:'Employer policy observed before submission'});if(employerHold(db,j))return send(res,409,{error:'This employer’s recorded submission window is full. Other employers can continue.'});}

  const p=db.prepare('SELECT consent FROM applicants WHERE id=?').get(j.applicant_id);
  if(!p?.consent)return send(res,403,{error:'Applicant consent was withdrawn'});
  if(researchConsentWithdrawn(db,j.id,j.applicant_id))return send(res,403,{error:'AI answer drafting consent was withdrawn'});
  if(typeof x.before!=='string'||!boundApplication(x.url,j.url)||employerReceipt(x.before))return send(res,409,{error:'Application requires human review before submission'});
  if(x.human!==true){if(submissionDeclaration(x.before))return send(res,409,{error:'The employer declaration needs your review and Submit click.'});if(x.automatic!==true)return send(res,409,{error:'A submission authorization is required.'});try{return send(res,200,reserveAutonomousAttempt(db,j.id,uid,owner));}catch(e){return send(res,409,{error:e.message});}}
  return send(res,200,recordManualSubmit(db,j,x.clickId||'legacy',x.humanAssisted===true));
 }
 if(action==='progress'&&req.method==='POST'){
  const x=JSON.parse(await body(req)),fields=Array.isArray(x.fields)?x.fields.filter(v=>typeof v==='string').slice(0,100).map(v=>text(v,4000)):[];
  saveFormProgress(db,j.id,x.progress);
  recordPreparationProgress(db,j,x);
  const message=text(x.message,500)||'Continue in your employer tab';
  if(excludesFrench(db,uid)&&frenchApplication({...j,language:x.formLanguage==='fr'?'fr':'',required_fields_json:JSON.stringify(fields)})){db.prepare('UPDATE jobs SET required_fields_json=?,job_metadata_json=? WHERE id=?').run(JSON.stringify(fields),JSON.stringify({...metadataFor(j),frenchApplication:true}),j.id);archiveFrench(db,uid);return send(res,200,{ok:true,excluded:true});}
  if(applicationLimit(message)){recordEmployerLimit(db,uid,j.id,message,{source:'Employer page reported by browser helper'});return send(res,200,{ok:true,held:true});}
  const held=employerHold(db,j);if(held)return send(res,409,{error:held.message});
   if(j.local_attempt_at)return send(res,200,{ok:true,awaitingReceipt:true});
   if(x.blocked===true&&message===applicantWritingMessage){parkApplicantWriting(db,j);return send(res,200,{ok:true,applicantWritingRequired:true});}
   if(x.blocked===true&&!j.local_attempt_at&&!db.prepare("SELECT 1 FROM events WHERE job_id=? AND type='assistance_boundary'").get(j.id))event(j.id,'assistance_boundary','The employer form paused for review; completion may need applicant assistance.');
  const previous=db.prepare("SELECT message FROM events WHERE job_id=? AND type='local_browser' ORDER BY id DESC LIMIT 1").get(j.id)?.message;
  // Persist the exact blocker (message, fields, step, page) with a repeat count,
  // so the same stop is shown, not re-run, and a changed one is visible.
  if(x.blocked===true){const meta=metadataFor(j),prior=meta.lastBlocker||{},step=Number.isInteger(x.step)&&x.step>0&&x.step<100?x.step:null;
   const same=prior.message===message&&JSON.stringify(prior.fields||[])===JSON.stringify(fields)&&prior.step===step;
   db.prepare('UPDATE jobs SET job_metadata_json=? WHERE id=?').run(JSON.stringify({...meta,lastBlocker:{message,fields,step,url:typeof x.url==='string'?x.url.slice(0,500):'',at:now(),repeats:same?(prior.repeats||1)+1:1}}),j.id);}
  db.prepare('UPDATE jobs SET required_fields_json=?,local_phase=?,updated_at=? WHERE id=?').run(JSON.stringify(fields),j.local_attempt_at?(x.blocked===true?'uncertain':'verifying'):x.blocked===true?'blocked':'ready',now(),j.id);
  if(message!==previous){event(j.id,'local_browser',message);if(Number.isInteger(x.filled)&&x.filled>0&&x.filled<=150)event(j.id,'filled','Filled '+x.filled+' saved fields in the employer browser');}return send(res,200,{ok:true});
 }
 if(action==='submitted'&&req.method==='POST'){
  const x=JSON.parse(await body(req)),receipt=text(x.receipt,300);
  if(applicationLimit(x.receipt)){recordEmployerLimit(db,uid,j.id,x.receipt,{source:'Employer response reported by browser helper'});return send(res,409,{error:'The employer limit message is not a submission receipt.'});}
  if(!j.local_attempt_at||!boundApplication(x.url,j.url)||x.afterSubmit!==true||!employerReceipt(receipt))return send(res,400,{error:'An employer receipt after submission is required'});
  if(nativeBoard(j.url)==='linkedin'&&!nativeReceiptMatches('linkedin',receipt,j))return send(res,400,{error:'A LinkedIn confirmation naming this employer is required'});
  try{const result=syncLocalReceipt(db,j.id,uid,owner,x);confirmLibrary(db,j);return send(res,200,result);}catch(error){return send(res,409,{error:error.message});}
 }
 return send(res,405,{error:'Method not allowed'});
}
let handoffRoute=path.match(/^\/api\/jobs\/([a-f0-9-]+)\/handoff\/(open|view|click|drag|upload|text|key|scroll|resume|close)$/);
if(handoffRoute&&req.method==='POST'){
 const j=ownJob(uid,handoffRoute[1]);if(!j)return send(res,404,{error:'Job not found'});
 const action=handoffRoute[2];
 if(action==='open'){
  if(researchConsentWithdrawn(db,j.id,j.applicant_id))return send(res,403,{error:'AI answer drafting consent was withdrawn'});
  if(j.handoff_available)return send(res,200,{available:true});
  if(!['paused','needs_review'].includes(j.status)||['Unconfirmed submission','Submission in progress'].includes(j.challenge))return send(res,409,{error:'This application cannot restart until its submission status is checked'});
  const p=db.prepare('SELECT * FROM applicants WHERE id=? AND user_id=?').get(j.applicant_id,uid);
  if(!p?.consent||!p.email||!p.resume_path)return send(res,400,{error:'Applicant consent, email and resume required'});
  if(!supported(j.url))return send(res,400,{error:'Supported employer link required'});
  try{db.prepare("UPDATE jobs SET status='queued',challenge=NULL,updated_at=? WHERE id=? AND status IN ('paused','needs_review')").run(now(),j.id);}
  catch(error){companyTransitionFailure(res,j,error);return;}
  event(j.id,'queued','Preparing a live application browser for applicant takeover');return send(res,200,{preparing:true});
 }
 if(!j.handoff_available)return send(res,409,{error:'The live browser has expired or restarted. Reopen the application to prepare another.'});
 const input=await body(req,action==='upload'?9000000:20000);
 try{const response=await fetch('http://127.0.0.1:8081/'+j.id+'/'+action,{method:'POST',headers:{authorization:req.headers.authorization,'content-type':'application/json'},body:input.length?input:'{}',signal:AbortSignal.timeout(20000)});const result=await response.json();if(response.ok&&['click','drag','upload','text','key'].includes(action)&&!db.prepare("SELECT 1 FROM events WHERE job_id=? AND type='human_assistance'").get(j.id))event(j.id,'human_assistance','Applicant interacted with the live employer form.');return send(res,response.status,result);}
 catch{return send(res,503,{error:'The live browser is unavailable. Check the worker status and try again.'})}
}
let continueRoute=path.match(/^\/api\/jobs\/([a-f0-9-]+)\/continue$/);
if(continueRoute&&req.method==='POST'){
 const j=ownJob(uid,continueRoute[1]);if(!j)return send(res,404,{error:'Job not found'});
 if(j.handoff_available)return send(res,409,{error:'Use Take over and Resume worker to continue in the existing browser'});
 if(!['needs_review','paused'].includes(j.status)||['Unconfirmed submission','Submission in progress','CAPTCHA','Sign-in'].includes(j.challenge))return send(res,409,{error:'This application requires employer-site action before it can continue'});
 const p=db.prepare('SELECT * FROM applicants WHERE id=? AND user_id=?').get(j.applicant_id,uid);
 if(!p?.consent||!p.email||!p.resume_path)return send(res,400,{error:'Applicant consent, email and resume required'});
 if(researchConsentWithdrawn(db,j.id,p.id))return send(res,403,{error:'AI answer drafting consent was withdrawn'});
 if(!supported(j.url))return send(res,400,{error:'A supported employer application link is required'});
 const x=JSON.parse(await body(req)),entries=Object.entries(x.answers||{});
 if(!entries.length||entries.length>100)return send(res,400,{error:'Enter the missing answers'});
 if(!p.google_research_consent&&entries.some(([question])=>hasResearchDraftForQuestion(db,j.id,question)))return send(res,403,{error:'AI answer drafting consent was withdrawn'});
 const answers=JSON.parse(j.answers_json||'{}');for(const [question,answer] of entries){if(typeof answer!=='string'||!question.trim()||question.length>4000||!answer.trim()||answer.length>4000)return send(res,400,{error:'Complete each answer (maximum 4,000 characters)'});Object.defineProperty(answers,question,{value:answer.trim(),enumerable:true,configurable:true,writable:true});}
 if(Object.keys(answers).length>100)return send(res,400,{error:'Answer limit reached'});
 let result;try{result=db.prepare("UPDATE jobs SET answers_json=?,status='queued',challenge=NULL,updated_at=? WHERE id=? AND status=? AND COALESCE(challenge,'')=COALESCE(?,'')").run(JSON.stringify(answers),now(),j.id,j.status,j.challenge);}
 catch(error){companyTransitionFailure(res,j,error);return;}
 if(!result.changes)return send(res,409,{error:'Application changed. Refresh to see its current status'});
 for(const [question] of entries)markResearchDraftUsed(db,j.id,question);
 if(x.remember===true)rememberAnswers(j.applicant_id,entries.filter(([q])=>canReuse(q.trim())&&!hasResearchDraftForQuestion(db,j.id,q.trim())&&!hasFactDraft(db,j.id,q.trim())));
 event(j.id,'queued','Missing answers saved; application queued to continue');return send(res,200,{ok:true});
}
let answerRoute=path.match(/^\/api\/jobs\/([a-f0-9-]+)\/answers$/);
if(answerRoute){const j=ownJob(uid,answerRoute[1]);if(!j)return send(res,404,{error:'Job not found'});
 if(req.method==='GET')return send(res,200,{answers:JSON.parse(j.answers_json||'{}')});
 if(req.method==='PUT'){
  if(['running','queued','submitted','interview','rejected','offer','archived','duplicate'].includes(j.status))return send(res,409,{error:'Answers cannot change while queued, running or submitted'});
  const x=JSON.parse(await body(req)),question=text(x.question,4000),answer=text(x.answer,4000);
  if(!question||!answer)return send(res,400,{error:'Enter the exact question and your answer'});
  if(x.autosave===true&&!canCapture(question))return send(res,400,{error:'Complete this protected question directly with the employer.'});
  const answers=JSON.parse(j.answers_json||'{}');if(Object.keys(answers).length>=100&&!Object.hasOwn(answers,question))return send(res,400,{error:'Answer limit reached'});
  Object.defineProperty(answers,question,{value:answer,enumerable:true,configurable:true,writable:true});
  db.prepare('UPDATE jobs SET answers_json=?,updated_at=? WHERE id=?').run(JSON.stringify(answers),now(),j.id);
  markResearchDraftUsed(db,j.id,question);
  if(x.autosave===true)db.prepare('INSERT INTO answer_save_state VALUES(?,?,?) ON CONFLICT(job_id,question) DO UPDATE SET editing=excluded.editing').run(j.id,question,x.resume===true?0:1);
  const reusable=x.remember===true&&(!x.autosave||x.resume===true)&&canReuse(question)&&!hasResearchDraftForQuestion(db,j.id,question)&&!hasFactDraft(db,j.id,question);
  if(reusable)rememberAnswers(j.applicant_id,[[question,answer]]);
  event(j.id,'answer_saved',reusable?'Saved applicant-approved answer for reuse':'Saved an answer for this application');if(x.autosave===true&&x.resume===true){
   const latest=ownJob(uid,j.id),questions=JSON.parse(latest.required_fields_json||"[]"),a=JSON.parse(latest.answers_json||"{}");
   if(questions.length&&questions.every(q=>canCapture(q)&&a[q]?.trim())&&!db.prepare('SELECT 1 FROM answer_save_state WHERE job_id=? AND editing=1').get(j.id)&&!latest.local_attempt_at&&!["CAPTCHA","Sign-in","Sensitive action","Unconfirmed submission","Submission in progress","Upload needs review","Ready to submit"].includes(latest.challenge)){
    try{if(latest.status==="local_browser")requestContinuation(db,uid,j.id,continuationCheck);
    else if(["paused","needs_review"].includes(latest.status)&&!employerHold(db,latest)&&!researchConsentWithdrawn(db,latest.id,latest.applicant_id)){
     if(latest.handoff_available){fetch("http://127.0.0.1:8081/"+j.id+"/resume",{method:"POST",headers:{authorization:req.headers.authorization,"content-type":"application/json"},body:"{}",signal:AbortSignal.timeout(10000)}).catch(()=>{});}
     else if(db.prepare("SELECT consent FROM applicants WHERE id=?").get(latest.applicant_id)?.consent){db.prepare("UPDATE jobs SET status=?,challenge=NULL,updated_at=? WHERE id=? AND status=?").run("queued",now(),j.id,latest.status);event(j.id,"queued","All recorded answers autosaved; resuming preparation.");}
    }}catch{/* Answers remain saved when a browser or employer step cannot resume. */}
   }
  }return send(res,200,{ok:true,reusable});
 }
}
let outcomeRoute=path.match(/^\/api\/jobs\/([a-f0-9-]+)\/outcome$/);
if(outcomeRoute&&req.method==='PUT'){
 const j=ownJob(uid,outcomeRoute[1]);if(!j)return send(res,404,{error:'Job not found'});
 const x=JSON.parse(await body(req));
 if(!['submitted','interview','rejected','offer'].includes(j.status)||!['interview','rejected','offer'].includes(x.status))return send(res,409,{error:'Record an employer receipt first, then choose Interview, Rejected or Offer'});
 db.prepare('UPDATE jobs SET status=?,updated_at=? WHERE id=?').run(x.status,now(),j.id);event(j.id,x.status,'Applicant recorded employer outcome');return send(res,200,{ok:true});
}
let jobLink=path.match(/^\/api\/jobs\/([a-f0-9-]+)\/application-link$/);
if(jobLink&&req.method==='PUT'){
  const j=ownJob(uid,jobLink[1]);if(!j)return send(res,404,{error:'Job not found'});
  if(!['saved','paused','needs_review'].includes(j.status)||['Unconfirmed submission','Submission in progress'].includes(j.challenge))return send(res,409,{error:'Review this application before changing its link'});
  const x=JSON.parse(await body(req)),url=normalizeURL(x.url),host=new URL(url).hostname;
  if(!supported(url))return send(res,400,{error:'Use a direct Greenhouse, Lever, or Workday employer application link'});
  try{db.prepare("UPDATE jobs SET url=?,normalized_url=?,status='saved',challenge=NULL,updated_at=? WHERE id=?").run(url,url,now(),j.id)}catch{return send(res,409,{error:'This employer job is already tracked'})}
  event(j.id,'link_updated','Direct employer application link added');return send(res,200,{ok:true});
}
m=path.match(/^\/api\/jobs\/([a-f0-9-]+)\/queue$/);if(m&&req.method==='POST'){let j=ownJob(uid,m[1]);if(!j)return send(res,404,{error:'Job not found'});if(priorApplication(db,uid,j))return send(res,409,{error:'This role was already applied to or is in progress. Repeat application blocked.'});if(j.handoff_available)return send(res,409,{error:'Resume the existing live browser instead of queuing a duplicate attempt'});if(metadataFor(j).available===false)return send(res,409,{error:'This employer posting is no longer available. Choose a current match.'});if(!supported(j.url))return send(res,400,{error:'Add the direct employer application link before queuing'});if(['Unconfirmed submission','Submission in progress'].includes(j.challenge))return send(res,409,{error:'The employer may have received this application. Check the employer site and record confirmation before trying again.'});let p=db.prepare('SELECT * FROM applicants WHERE id=? AND user_id=?').get(j.applicant_id,uid);if(!p.consent||!p.email||!p.resume_path)return send(res,400,{error:'Applicant consent, email and resume required'});if(researchConsentWithdrawn(db,j.id,p.id))return send(res,403,{error:'AI answer drafting consent was withdrawn'});if(!['saved','needs_review','paused'].includes(j.status))return send(res,409,{error:'This job cannot be queued from its current state'});try{db.prepare("UPDATE jobs SET status='queued',challenge=NULL,updated_at=? WHERE id=?").run(now(),j.id);}catch(error){companyTransitionFailure(res,j,error);return;}event(j.id,'queued','Application queued');return send(res,200,{ok:true})}
m=path.match(/^\/api\/jobs\/([a-f0-9-]+)\/confirm$/);if(m&&req.method==='POST'){let j=ownJob(uid,m[1]);if(!j)return send(res,404,{error:'Job not found'});if(['queued','running'].includes(j.status))return send(res,409,{error:'Wait until the worker finishes before recording a manual confirmation'});let x=JSON.parse(await body(req)),receipt=text(x.receipt,300);if(applicationLimit(x.receipt)){recordEmployerLimit(db,uid,j.id,x.receipt);return send(res,409,{error:'The employer limit message is not a submission receipt.'});}if(!employerReceipt(receipt)||/placeholder|example\.com|github\.com|not (?:yet )?(?:submitted|confirmed)|unconfirmed|simulat|test receipt/i.test(receipt))return send(res,400,{error:'Paste the employer message confirming that your application was received or submitted. Profile links and placeholders are not receipts.'});db.prepare("UPDATE jobs SET status='submitted',confirmation=?,challenge=NULL,updated_at=? WHERE id=?").run('Applicant verified: '+receipt,now(),j.id);confirmLibrary(db,j);event(j.id,'manual_confirmation','Applicant recorded employer confirmation: '+receipt);return send(res,200,{ok:true})}
m=path.match(/^\/api\/jobs\/([a-f0-9-]+)\/report-submitted$/);if(m&&req.method==='POST'){const x=JSON.parse(await body(req));if(x.reported!==true)return send(res,400,{error:'Confirm that you already submitted this application.'});return send(res,200,recordReportedSubmission(db,uid,m[1]));}
m=path.match(/^\/api\/jobs\/([a-f0-9-]+)\/events$/);if(m&&req.method==='GET'){if(!ownJob(uid,m[1]))return send(res,404,{error:'Job not found'});return send(res,200,{events:db.prepare('SELECT at,type,message FROM events WHERE job_id=? ORDER BY id').all(m[1])})}
return send(res,404,{error:'Not found'});
}catch(e){console.error(e);return send(res,e.message==='Request too large'?413:400,{error:e.message||'Request failed'})}}).listen(Number(process.env.PORT||8080),process.env.BIND_HOST||'0.0.0.0',()=>console.log('ApplyPilot API listening'));
