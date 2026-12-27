import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {installAccountPolicy} from '../account-policy.js';
import {installCampaignAttribution} from '../campaign-attribution.js';
import {registerCampaignLedgerFunctions} from '../campaign-ledger.js';
import {installMilestoneEmail,enrollMilestoneEmail,sendMilestoneEmails} from '../milestone-email.js';

const env={RESEND_API_KEY:'fixture',BLOCKER_EMAIL_FROM:'sender@example.test',PUBLIC_ORIGIN:'https://dashboard.example.test'};
const time=1_700_000_000_000;
function fixture(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,email TEXT);
    INSERT INTO users VALUES('owner','owner@example.test'),('second','second@example.test');
    CREATE TABLE jobs(id TEXT PRIMARY KEY,user_id,applicant_id,title,company,url,confirmation,created_at);
    CREATE TABLE events(job_id,at,type,message);
    CREATE TABLE funnel_batches(id,user_id,created_at);
    CREATE TABLE funnel_items(user_id,job_id,batch_id,status);
    CREATE TABLE campaign_ledger_entries(id INTEGER PRIMARY KEY,user_id,lane,employer_key,role_key,req_key,posting_key,outcome);
    CREATE TABLE searches(id,user_id,applicant_id);`);
  installAccountPolicy(db);installCampaignAttribution(db);registerCampaignLedgerFunctions(db);installMilestoneEmail(db);
  db.exec("INSERT INTO public_account_security VALUES('owner','2025-01-01'),('second',NULL)");
  const baseline=Array.from({length:25},(_,i)=>['baseline','role'+i,'','greenhouse:baseline:'+i]);
  for(const row of baseline)db.prepare("INSERT INTO campaign_ledger_entries(user_id,lane,employer_key,role_key,req_key,posting_key,outcome) VALUES('owner','base',?,?,?,?,'portal')").run(...row);
  db.prepare("INSERT INTO campaign_attribution_baselines VALUES('owner','2025-01-01','base',?)").run(JSON.stringify(baseline));
  function application(i,{jobId='j'+i,confirmed=true}={}){
    db.prepare("INSERT INTO jobs VALUES(?,'owner','profile',?,'Independent employer',?,?,'2025-02-01')").run(
      jobId,'Role '+i,'https://boards.greenhouse.io/fixture/jobs/'+(1000+i),confirmed?'Your application has been received.':'');
    db.prepare("INSERT INTO events VALUES(?,'2025-02-03',?,'')").run(jobId,confirmed?'submitted':'submission_started');
  }
  const calls=[];
  const fetchImpl=async(url,options)=>{calls.push({url,...options});return {ok:true,json:async()=>({id:'email-1'})};};
  return {db,application,calls,tick:options=>sendMilestoneEmails(db,{env,fetchImpl,time,...options})};
}

test('only opt-in owner receives one email at or above the real unique confirmed total',async t=>{
  const {db,application,calls,tick}=fixture(t);
  for(let i=0;i<24;i++)application(i);
  await tick();assert.equal(calls.length,0);
  enrollMilestoneEmail(db,'owner');enrollMilestoneEmail(db,'owner');
  application(0,{jobId:'duplicate'});application(99,{confirmed:false});
  await tick();assert.equal(calls.length,0);
  application(24);application(25);
  await Promise.all([tick(),tick()]);
  enrollMilestoneEmail(db,'owner');await tick({time:time+86400000});
  assert.equal(calls.length,1);
  const mail=JSON.parse(calls[0].body);
  assert.deepEqual(mail.to,['owner@example.test']);
  assert.match(mail.subject,/50 confirmed/);
  assert.equal(db.prepare('SELECT state,provider_id FROM campaign_milestone_emails').get().provider_id,'email-1');
});

test('pending delivery reuses the same provider key and frozen payload across workers',async t=>{
  const {db,application,calls,tick}=fixture(t);
  for(let i=0;i<25;i++)application(i);
  enrollMilestoneEmail(db,'owner');
  let request;
  await tick({fetchImpl:async(url,options)=>{request=options;throw Error('Lost response')}});
  await tick({time:time+1000});assert.equal(calls.length,0);
  await tick({time:time+300001,env:{...env,BLOCKER_EMAIL_FROM:'changed@example.test'}});
  assert.equal(calls.length,1);
  assert.equal(calls[0].headers['Idempotency-Key'],request.headers['Idempotency-Key']);
  assert.equal(calls[0].body,request.body);
  assert.equal(db.prepare('SELECT state FROM campaign_milestone_emails').get().state,'sent');
});

test('sent email without an employer receipt cannot trigger the 50-confirmation email',async t=>{
 const {db,application,calls,tick}=fixture(t);
 db.exec("UPDATE campaign_ledger_entries SET outcome='email' WHERE id=1");
 for(let i=0;i<25;i++)application(i);
 enrollMilestoneEmail(db,'owner');
 await tick();assert.equal(calls.length,0);
 application(25);
 await tick();assert.equal(calls.length,1);
});

test('a possible send outside the provider key lifetime waits for review',async t=>{
  const {db,application,calls,tick}=fixture(t);
  for(let i=0;i<25;i++)application(i);
  enrollMilestoneEmail(db,'owner');
  await tick({fetchImpl:async()=>{throw Error('Service disconnected')}});
  await tick({time:time+24*3600000});
  assert.equal(calls.length,0);
  assert.equal(db.prepare('SELECT state FROM campaign_milestone_emails').get().state,'review');
});

test('account notification security, pinned recipient and opt-in are enforced',async t=>{
  const {db,application,calls,tick}=fixture(t);
  assert.throws(()=>enrollMilestoneEmail(db,'second'),/ownership/);
  assert.throws(()=>enrollMilestoneEmail(db,'missing'),/ownership/);
  for(let i=0;i<25;i++)application(i);
  await tick();assert.equal(calls.length,0);
  enrollMilestoneEmail(db,'owner');
  await tick({env:{}});assert.equal(calls.length,0);
  assert.equal(db.prepare('SELECT state FROM campaign_milestone_emails').get().state,'ready');
  db.exec("UPDATE public_account_security SET email_verified_at=NULL WHERE user_id='owner'");
  await tick();assert.equal(calls.length,0);
  db.exec("UPDATE public_account_security SET email_verified_at='2025-02-03' WHERE user_id='owner'; UPDATE users SET email='different@example.test' WHERE id='owner'");
  assert.throws(()=>enrollMilestoneEmail(db,'owner'),/email changed/);
  await tick();assert.equal(calls.length,0);
});
