import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

const dir=mkdtempSync(join(tmpdir(),'applypilot-agents-'));
process.env.DATABASE_PATH=join(dir,'campaign.sqlite');
const {db}=await import('../db.js');
const {installFunnel}=await import('../job-funnel.js');
const {setPickleSchedule,installPickleSchedule}=await import('../pickle-schedule.js');
const {installCampaignAgents,setAgentEnabled,chooseAgentJob,recordAgentClaim,agentOverview}=await import('../campaign-agents.js');
const {campaignAttribution}=await import('../campaign-attribution.js');
const {runJobAppAgentSearch}=await import('../jobappagent-search.js');
installFunnel(db);installPickleSchedule(db);installCampaignAgents(db);
after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
const at='2026-12-01T12:00:00.000Z';
function owner(u){
 db.prepare('INSERT INTO users VALUES(?,?,?,?)').run(u,u+'@example.test','test',at);
 db.prepare('INSERT INTO applicants(id,user_id,name,email,consent,resume_path,created_at) VALUES(?,?,?,?,1,?,?)')
   .run(u,u,'Test',u+'@example.test','fixture.pdf',at);
 const scope={roles:['SRE'],localPlaces:['ontario'],remotePlaces:['canada'],remoteWorldwide:false,remoteFromCountry:'canada',authorizedCountries:['canada']};
 db.prepare('INSERT INTO searches(id,user_id,applicant_id,instruction,boards_json,scope_json,created_at) VALUES(?,?,?,?,?,?,?)')
   .run(u,u,u,'SRE','[]',JSON.stringify(scope),at);
 db.prepare('INSERT INTO automatic_campaigns(user_id,id,applicant_id,enabled,created_at) VALUES(?,?,?,1,?)').run(u,u,u,at);
 db.prepare('INSERT INTO campaign_attribution_baselines VALUES(?,?,?,?)').run(u,'2020-01-01T00:00:00Z','campaign','[]');
 setPickleSchedule(db,u,{enabled:true,mode:'rotation'});
}
function job(u,n){
 const id=u+'-'+n,url='https://job-boards.greenhouse.io/acme/jobs/'+n;
 db.prepare('INSERT INTO jobs(id,user_id,applicant_id,title,company,url,normalized_url,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)')
  .run(id,u,u,'Site Reliability Engineer','Acme '+n,url,url,at,at);
 return db.prepare('SELECT * FROM jobs WHERE id=?').get(id);
}
test('a shared queue rotates the executors, retains the original job owner, and respects each account pause',()=>{
 owner('lanes');const jobs=[1,2,3,4].map(n=>job('lanes',n));
 const discovered=jobs[1];
 db.prepare('INSERT INTO funnel_batches(id,user_id,applicant_id,created_at,received,repeated,rejected) VALUES(?,?,?,?,1,0,0)').run('batch','lanes','lanes',at);
 db.prepare('INSERT INTO pickle_discovery_batches VALUES(?,?,?,?,?,?)').run('batch','lanes','lanes','td','SRE',at);
 db.prepare('INSERT INTO funnel_items(id,batch_id,user_id,applicant_id,url,status,job_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)')
  .run('item','batch','lanes','lanes',discovered.url,'queued',discovered.id,at,at);
 function claim(j){
   db.exec('BEGIN IMMEDIATE');
   try{const pick=chooseAgentJob(db,'lanes',[j],()=>true);
     if(pick)recordAgentClaim(db,j,pick.agent,at);
     db.exec('COMMIT');return pick?.agent;
   }catch(e){db.exec('ROLLBACK');throw e;}
 }
 assert.deepEqual(jobs.slice(0,3).map(claim),['og','pickle','jobappagent']);
 assert.equal(claim(jobs[2]),'jobappagent');
 setAgentEnabled(db,'lanes','jobappagent',false);
 assert.equal(claim(jobs[2]),undefined);
 assert.equal(claim(jobs[3]),'og');
 db.prepare('UPDATE automatic_campaigns SET enabled=0 WHERE user_id=?').run('lanes');
});
test('third discovery has its own durable cadence, matches and deduplicates, and abandons paused in-flight results',async()=>{
 const uid='third';owner(uid);
 let time=Date.parse(at),calls=0;const clock=()=>time;
 const post={title:'Site Reliability Engineer',location:'Toronto, ON',company:'Acme',url:'https://job-boards.greenhouse.io/acme/jobs/1234'};
 const list=async()=>{calls++;return [{...post,location:'US only'},post,post];};
 await runJobAppAgentSearch(db,{list,clock});await runJobAppAgentSearch(db,{list,clock});
 assert.equal(calls,1);
 const count=name=>db.prepare('SELECT COUNT(*) AS n FROM '+name+' WHERE user_id=?').get(uid).n;
 assert.equal(count('jobappagent_batches'),1); assert.equal(count('funnel_items'),1);
 time+=600000;
 await runJobAppAgentSearch(db,{clock,list:async()=>{setAgentEnabled(db,uid,'jobappagent',false);return [{...post,url:post.url+'2'}];}});
 assert.equal(count('jobappagent_batches'),1);
 db.prepare('UPDATE automatic_campaigns SET enabled=0 WHERE user_id=?').run(uid);
});
test('only independent durable receipts are credited to the actual executor; campaign retains assisted receipts',()=>{
 const uid='scores';owner(uid);
 for(const [i,agent] of ['og','pickle','jobappagent','jobappagent','jobappagent'].entries()){
   const j=job(uid,200+i), end='2026-12-01T12:01:00.000Z';
   db.exec('BEGIN IMMEDIATE');recordAgentClaim(db,j,agent,at);db.exec('COMMIT');
   const event=(type,message='')=>db.prepare('INSERT INTO events(job_id,at,type,message) VALUES(?,?,?,?)').run(j.id,end,type,message);
   event('discovered',JSON.stringify({searchId:uid}));event('completion_tracking');event('prepared');
   if(i===3)event('human_assistance');
   event('submission_started');event('automatic_submission');
   db.prepare('INSERT INTO autonomous_attempts VALUES(?,?,?)').run(j.id,'hosted-worker',at);
   if(i===4)continue;
   db.prepare("UPDATE jobs SET status='submitted',confirmation='Thank you for applying.' WHERE id=?").run(j.id);
   db.prepare('INSERT INTO employer_receipts VALUES(?,?,?,?,?,?,?,?,?,NULL)').run(j.id,uid,'hosted-worker',j.url,j.url,at,'Thank you for applying.',end,end);
   event('submitted','Employer confirmed receipt.');
 }
 const report=campaignAttribution(db,uid),overview=agentOverview(db,uid,report);
 assert.equal(overview.campaignConfirmed,4);assert.equal(overview.unattributed,1);
 assert.deepEqual(overview.agents.map(a=>a.confirmed),[1,1,1]);
 assert.deepEqual(overview.agents.map(a=>a.attempted),[1,1,3]);
});
