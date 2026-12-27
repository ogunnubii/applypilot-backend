import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {installCampaignAttribution,anchorCampaignAttribution,markCampaignContribution,campaignAttribution,recordLedgerReceipt} from '../campaign-attribution.js';
import {registerCampaignLedgerFunctions} from '../campaign-ledger.js';

const before='2025-01-01T00:00:00Z',since='2025-01-02T00:00:00Z',during='2025-01-03T00:00:00Z',after='2025-01-04T00:00:00Z';
function fixture(){
 const db=new DatabaseSync(':memory:');
 installCampaignAttribution(db);registerCampaignLedgerFunctions(db);
 db.exec(`CREATE TABLE jobs(id TEXT PRIMARY KEY,user_id,applicant_id,title,company,url,confirmation,created_at);
 CREATE TABLE events(job_id,at,type,message);CREATE TABLE searches(id,user_id,applicant_id);
 CREATE TABLE funnel_batches(id,user_id,created_at);CREATE TABLE funnel_items(user_id,job_id,batch_id,status);
 CREATE TABLE campaign_ledger_entries(id INTEGER PRIMARY KEY,user_id,lane,employer_key,role_key,req_key,posting_key,outcome,submitted_at);
 INSERT INTO searches VALUES('builtin','u','p'),('unrelated','x','p');
 INSERT INTO funnel_batches VALUES('sourced','u','2025-01-03T00:00:00Z'),('unmarked','u','2025-01-03T00:00:00Z');
 INSERT INTO campaign_ledger_entries VALUES(1,'u','base','acme','firstrole','','greenhouse:acme:641','portal','2025-01-01'),(2,'u','base','acme','secondrole','','greenhouse:acme:642','held','2025-01-01'),(3,'u','base','acme','notsent','','','held',NULL);`);
 const job=(id,num)=>db.prepare('INSERT INTO jobs VALUES(?,?,?,?,?,?,?,?)').run(id,'u','p',id,'Acme','https://boards.greenhouse.io/acme/jobs/'+num,'Thank you for applying! Your application has been received.',during);
 const event=(id,type,message='',at=during)=>db.prepare('INSERT INTO events VALUES(?,?,?,?)').run(id,at,type,message);
 const discover=(id,search='builtin')=>event(id,'discovered',JSON.stringify({searchId:search}));
 const automatic=id=>{event(id,'completion_tracking');event(id,'automatic_submission');};
 const receipt=(id,type='submitted')=>event(id,type,'Application received',after);
 return {db,job,event,discover,automatic,receipt};
}
test('operator marks and receipt evidence give disjoint, deduplicated totals separate from the historical baseline',()=>{
 const {db,job,event,discover,automatic,receipt}=fixture();
 try{
  assert.equal(campaignAttribution(db,'u').configured,false);
  assert.throws(()=>anchorCampaignAttribution(db,'u','base',since,2));
  anchorCampaignAttribution(db,'u','base',since,2,[2]);
  anchorCampaignAttribution(db,'u','base',since,2,[2]);
  assert.throws(()=>anchorCampaignAttribution(db,'u','base',after,2,[2]));
  for(const [idx,id] of ['independent','assisted-source','assisted-help','direct','unattributed','unknown-actor','duplicate-origin','foreign-search','unconfirmed','direct-conflict','audit-after-receipt'].entries())job(id,700+idx);
  for(const id of ['independent','duplicate-origin','assisted-help','unknown-actor','audit-after-receipt','direct-conflict'])discover(id);
  discover('foreign-search','unrelated');
  for(const id of ['independent','duplicate-origin','assisted-source','assisted-help','unattributed','unknown-actor','foreign-search','audit-after-receipt','direct-conflict'])automatic(id);
  event('unknown-actor','human_assistance');
  markCampaignContribution(db,'u','batch-source','sourced','Operator sourced links');
  markCampaignContribution(db,'u','job-help','assisted-help','Operator resolved a job-specific blocker',during);
  markCampaignContribution(db,'u','direct-submit','direct','Manually reviewed employer receipt',during);
  markCampaignContribution(db,'u','direct-submit','direct-conflict','Conflicting recorded direct claim',during);
  assert.throws(()=>markCampaignContribution(db,'x','job-help','independent','Other account',during));
  db.exec("INSERT INTO funnel_items VALUES('u','assisted-source','sourced','queued'),('u','duplicate-origin','sourced','duplicate'),('u','unattributed','unmarked','queued')");
  for(const row of db.prepare("SELECT id FROM jobs WHERE id!='unconfirmed'").all())receipt(row.id,row.id==='direct'?'manual_confirmation':'submitted');
  markCampaignContribution(db,'u','job-help','audit-after-receipt','Later maintenance','2025-01-05T00:00:00Z');
  job('duplicate',700);discover('duplicate');automatic('duplicate');receipt('duplicate');
  job('old-email',642);receipt('old-email');job('old-portal',641);receipt('old-portal');
  job('old-date',210);event('old-date','submitted','Receipt',before);
  job('placeholder',755);db.exec("UPDATE jobs SET confirmation='placeholder' WHERE id='placeholder'");receipt('placeholder');
  const report=campaignAttribution(db,'u');
  assert.deepEqual(report.counts,{independent:3,assisted:3,directChatGPT:1,unknown:3});
  assert.equal(report.receipts.find(r=>r.jobId==='unknown-actor').assistanceActor,'unspecified');
  assert.equal(report.receipts.find(r=>r.jobId==='assisted-help').assistanceActor,'chatgpt');
  assert.equal(report.newConfirmed,10);assert.equal(report.historicalSends,2);assert.equal(report.totalSends,12);
  assert.equal(campaignAttribution(db,'x').configured,false);
 }finally{db.close();}
});

test('historical sends earn receipt credit once per opening, including late employer replies',t=>{
 const {db,job,receipt}=fixture();t.after(()=>db.close());
 const uuid='25458dd7-018d-4064-87c8-52bc3547ab94';
 db.prepare("UPDATE campaign_ledger_entries SET req_key=?,posting_key='' WHERE id=1").run(uuid);
 db.exec("UPDATE campaign_ledger_entries SET outcome='email' WHERE id=2");
 anchorCampaignAttribution(db,'u','base',since,2);
 job('renamed',123);db.prepare("UPDATE jobs SET url=?,company='Board slug' WHERE id='renamed'").run('https://jobs.ashbyhq.com/other/'+uuid);
 receipt('renamed');
 const score=()=>campaignAttribution(db,'u');
 assert.equal(score().totalConfirmed,1);assert.equal(score().newConfirmed,0);
 const ref='https://mail.google.com/mail/u/0/#all/123abcd';
 assert.throws(()=>recordLedgerReceipt(db,'x',2,ref));
 recordLedgerReceipt(db,'u',2,ref);recordLedgerReceipt(db,'u',2,ref);
 assert.equal(score().historicalConfirmed,2);
 job('later',642);receipt('later');
 assert.equal(score().totalConfirmed,2);assert.equal(score().newConfirmed,0);
});

test('public intake cannot set attribution; operator intake adds its mark in the same transaction',async t=>{
 const {mkdtemp,rm}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join}=await import('node:path');
 const dir=await mkdtemp(join(tmpdir(),'applypilot-sourced-funnel-'));
 process.env.DATABASE_PATH=join(dir,'db.sqlite');
 process.env.PUBLIC_ORIGIN='http://127.0.0.1';
 process.env.PORT='0';process.env.BIND_HOST='127.0.0.1';
 process.env.SESSION_SECRET='test-fixture-secret-never-used-outside-this-process';
 const {apiServer}=await import('../server.js');
 if(!apiServer.listening)await (await import('node:events')).once(apiServer,'listening');
 const {db}=await import('../db.js'),{createFunnelBatch}=await import('../job-funnel.js'),{issueToken}=await import('../auth.js');
 t.after(async()=>{await new Promise(resolve=>apiServer.close(resolve));db.close();await rm(dir,{recursive:true,force:true});});
 const date=new Date().toISOString();
 db.prepare('INSERT INTO users(id,email,password_hash,created_at) VALUES(?,?,?,?)').run('owner','owner@example.test','unused',date);
 db.prepare('INSERT INTO applicants(id,user_id,name,created_at) VALUES(?,?,?,?)').run('profile','owner','Owner',date);
 const base='http://127.0.0.1:'+apiServer.address().port+'/api',headers={Authorization:'Bearer '+issueToken('owner'),'Content-Type':'application/json'};
 assert.equal((await fetch(base+'/campaign-attribution')).status,401);
 assert.deepEqual(await (await fetch(base+'/campaign-attribution',{headers})).json(),{configured:false});
 // Use links already in the fixture, so an asynchronous intake tick never contacts a real employer.
 const {id}=createFunnelBatch(db,'owner',{applicant_id:'profile',links:'https://jobs.lever.co/sample/12345'},'Operator sourced opening');
 db.exec("UPDATE funnel_items SET status='closed'");
 const response=await fetch(base+'/funnel',{method:'POST',headers,body:JSON.stringify({applicant_id:'profile',links:'https://jobs.lever.co/sample/12345',source:'independent',operatorReference:'Forged input'})});
 assert.equal(response.status,201);
 const marks=db.prepare('SELECT target,kind FROM campaign_attribution_marks').all();
 assert.equal(marks.length,1);assert.equal(marks[0].target,id);assert.equal(marks[0].kind,'batch-source');
 assert.throws(()=>createFunnelBatch(db,'owner',{applicant_id:'profile',links:'https://jobs.lever.co/sample/12345'},''));
 assert.equal(db.prepare('SELECT count(*) AS n FROM funnel_batches').get().n,2);
});

test('independent recovery needs a complete pre-submit worker trail; bare handoffs and ambiguous attempts stay unknown',()=>{
 const {db,job,event,discover,automatic,receipt}=fixture();
 try{
  anchorCampaignAttribution(db,'u','base',since,2,[2]);
  const types=['full','no-closure','no-schedule','no-requeue','handoff','human','unknown-error','two-intents','late-recovery','manual-only','answer'];
  for(const [idx,type] of types.entries()){
   job(type,900+idx);discover(type);event(type,'completion_tracking');
   if(type==='manual-only'){event(type,'manual_submission');receipt(type,'manual_confirmation');continue;}
   if(type==='late-recovery')event(type,'automatic_submission');
   event(type,'needs_review',type==='unknown-error'?'Needs review from you':'Worker stopped: browser process restarted before submission.');
   if(type!=='no-closure')event(type,'handoff_closed');
   if(type!=='no-schedule')event(type,'automatic_recovery_scheduled');
   if(type!=='no-requeue')event(type,'automatic_preparation_recovery');
   if(type==='handoff')event(type,'handoff');
   if(type==='human')event(type,'human_assistance');
   if(type==='answer')event(type,'answer_saved');
   if(type!=='late-recovery')event(type,'automatic_submission');
   if(type==='two-intents')event(type,'automatic_submission');
   receipt(type);
  }
  // Two distinct requisitions with the same title at the same employer must both
  // survive deduplication, even when an older historical job has that title.
  for(const [id,num] of [['new-first',941],['new-second',942]]){
   job(id,num);db.prepare("UPDATE jobs SET title='First role' WHERE id=?").run(id);
   discover(id);automatic(id);receipt(id);
  }
  const rows=campaignAttribution(db,'u').receipts;
  for(const row of rows){
   const expected=['full','new-first','new-second'].includes(row.jobId)?'independent':['human','answer'].includes(row.jobId)?'assisted':'unknown';
   assert.equal(row.category,expected,row.jobId);
   if(expected==='assisted')assert.equal(row.assistanceActor,'unspecified');
  }
  assert.equal(rows.length,types.length+2);
 }finally{db.close();}
});

test('ChatGPT sourcing and independent ApplyPilot completion credit both on the same confirmed application',()=>{
 const {db,job,event,discover,receipt}=fixture();
 try{
  anchorCampaignAttribution(db,'u','base',since,2,[2]);
  markCampaignContribution(db,'u','batch-source','sourced','Operator sourced the verified jobs');
  const fromBatch=id=>db.prepare("INSERT INTO funnel_items VALUES('u',?,'sourced','queued')").run(id);
  for(const [idx,id] of ['source-only','source-and-help','native','unmarked','handoff','incomplete','manual','late-marker','manual-close'].entries()){
   job(id,1000+idx);
   if(id==='native'||id==='late-marker')discover(id);
   else if(id==='unmarked')db.prepare("INSERT INTO funnel_items VALUES('u',?,'unmarked','queued')").run(id);
   else if(id!=='manual')fromBatch(id);
   if(id==='manual'){
    markCampaignContribution(db,'u','direct-submit',id,'Manual employer receipt',during);
    receipt(id,'manual_confirmation');continue;
   }
   event(id,'completion_tracking');
   if(id==='source-and-help')markCampaignContribution(db,'u','job-help',id,'Answered this specific employer question',during);
   if(id==='handoff')event(id,'handoff');
   if(id==='manual-close')event(id,'handoff_closed','Live browser closed by applicant');
   if(id!=='incomplete')event(id,'prepared');
   event(id,'submission_started');event(id,'automatic_submission');receipt(id);
   if(id==='late-marker')markCampaignContribution(db,'u','job-source',id,'Source provided after confirmation','2025-01-05T00:00:00Z');
  }
  const r=campaignAttribution(db,'u'),rows=Object.fromEntries(r.receipts.map(x=>[x.jobId,x]));
  assert.deepEqual(r.contributions.source,{chatgpt:5,applypilot:2,unknown:2});
  assert.deepEqual(r.contributions.forms,{applypilot:4,chatgptAssisted:1,assisted:0,directChatGPT:1,unknown:3});
  assert.equal(r.contributions.chatgptSourcedApplyPilotCompleted,1);
  assert.equal(r.contributions.chatgptContributed,6);
  assert.equal(rows['source-only'].category,'assisted');assert.equal(rows['source-only'].formHandledBy,'applypilot');
  assert.equal(rows.handoff.sourcedBy,'chatgpt');assert.equal(rows.handoff.formHandledBy,'unknown');
  assert.equal(rows.unmarked.sourcedBy,'unknown');assert.equal(rows.unmarked.formHandledBy,'applypilot');
  assert.deepEqual(r.milestone.contributions,r.contributions);
 }finally{db.close();}
});

test('the first 25 unique receipts retain their own totals after the milestone',()=>{
 const {db,job,event,discover,receipt}=fixture();
 try{
  anchorCampaignAttribution(db,'u','base',since,2,[2]);
  for(let i=0;i<27;i++){
   const id='role-'+i;job(id,1300+i);
   if(i<25)discover(id);
   else markCampaignContribution(db,'u','job-source',id,'Operator supplied a new job',during);
   for(const type of ['completion_tracking','prepared','submission_started','automatic_submission'])event(id,type);
   receipt(id);
  }
  const r=campaignAttribution(db,'u');
  assert.equal(r.totalSends,29);assert.equal(r.counts.assisted,2);
  assert.equal(r.milestone.confirmed,25);assert.equal(r.milestone.target,25);
  assert.equal(r.milestone.counts.independent,25);
  assert.equal(r.milestone.contributions.chatgptContributed,0);
  assert.equal(r.contributions.chatgptSourcedApplyPilotCompleted,2);
  assert.equal(r.milestone.receipts.at(-1).jobId,'role-24');
 }finally{db.close();}
});

test('scheduled intake needs matching owner, profile and timely provenance; only a complete native form earns full independence',()=>{
 const {db,job,event,receipt}=fixture();
 try{
  anchorCampaignAttribution(db,'u','base',since,2,[2]);
  db.exec(`ALTER TABLE funnel_items ADD COLUMN applicant_id TEXT;
   ALTER TABLE funnel_batches ADD COLUMN applicant_id TEXT;
   CREATE TABLE pickle_discovery_batches(batch_id PRIMARY KEY,user_id,applicant_id,employer,query,discovered_at);`);
  const cases=['native','unknown-batch','foreign-owner','foreign-profile','foreign-item','foreign-batch',
    'marked','helper','direct','missing-preparation','late-source','ambiguous-source','prior-duplicate','no-receipt'];
  for(const [index,id] of cases.entries()){
   job(id,1500+index);
   const batch=id+'-batch';
   db.prepare('INSERT INTO funnel_batches(id,user_id,created_at,applicant_id) VALUES(?,?,?,?)')
    .run(batch,id==='foreign-batch'?'other':'u',during,'p');
   db.prepare('INSERT INTO funnel_items(user_id,job_id,batch_id,status,applicant_id) VALUES(?,?,?,?,?)')
    .run('u',id,batch,id==='prior-duplicate'?'duplicate':'queued',id==='foreign-item'?'other':'p');
   if(id!=='unknown-batch'){
    db.prepare('INSERT INTO pickle_discovery_batches VALUES(?,?,?,?,?,?)')
     .run(batch,id==='foreign-owner'?'other':'u',id==='foreign-profile'?'other':'p','td','DevOps',id==='late-source'?'2025-01-03T08:00:00Z':during);
   }
   if(id==='ambiguous-source')db.prepare("INSERT INTO funnel_items VALUES('u',?,'unmarked','queued','p')").run(id);
   if(id==='marked')markCampaignContribution(db,'u','batch-source',batch,'Job links sourced by ChatGPT',during);
   if(id==='helper')markCampaignContribution(db,'u','job-help',id,'Answered an employer-specific question',during);
   if(id==='direct'){
    markCampaignContribution(db,'u','direct-submit',id,'Submitted directly to employer',during);
    receipt(id,'manual_confirmation');continue;
   }
   for(const type of ['saved','completion_tracking','prepared','submission_started','automatic_submission']){
    if(id!=='missing-preparation'||type!=='prepared')event(id,type);
   }
   if(id!=='no-receipt')receipt(id);
  }
  const report=campaignAttribution(db,'u');
  const rows=Object.fromEntries(report.receipts.map(row=>[row.jobId,row]));
  assert.deepEqual([rows.native.sourcedBy,rows.native.formHandledBy,rows.native.category],['applypilot','applypilot','independent']);
  for(const id of ['unknown-batch','foreign-owner','foreign-profile','foreign-item','foreign-batch','late-source','ambiguous-source','prior-duplicate']){
   assert.equal(rows[id].sourcedBy,'unknown',id);assert.equal(rows[id].category,'unknown',id);
  }
  assert.deepEqual([rows.marked.sourcedBy,rows.marked.category],['chatgpt','assisted']);
  assert.deepEqual([rows.helper.sourcedBy,rows.helper.formHandledBy,rows.helper.category],['applypilot','chatgptAssisted','assisted']);
  assert.deepEqual([rows.direct.sourcedBy,rows.direct.formHandledBy,rows.direct.category],['applypilot','directChatGPT','directChatGPT']);
  assert.deepEqual([rows['missing-preparation'].sourcedBy,rows['missing-preparation'].category],['applypilot','unknown']);
  assert.equal(rows['no-receipt'],undefined);
  assert.equal(report.counts.independent,1);
 }finally{db.close();}
});
