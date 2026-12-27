import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pickleEmployers} from './pickle-engine.js';

const dir=mkdtempSync(join(tmpdir(),'pickle-schedule-test-'));
process.env.DATABASE_PATH=join(dir,'fixture.sqlite');
const {db}=await import('./db.js');
const {createFunnelBatch,installFunnel}=await import('./job-funnel.js');
const {installAutomaticCampaign}=await import('./automatic-campaign.js');
const {installPickleSchedule,getPickleSchedule,setPickleSchedule,runPickleScheduleTick}=await import('./pickle-schedule.js');
installFunnel(db);
installAutomaticCampaign(db);
installPickleSchedule(db);
after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});

const DAY=86400_000;
let time=Date.parse('2026-11-01T00:00:00Z');
const clock=()=>time;
const applicant=uid=>'app-'+uid;
function owner(uid) {
  const id=applicant(uid),date=new Date(time).toISOString();
  db.prepare('INSERT INTO users VALUES(?,?,?,?)').run(uid,uid+'@example.test','test',date);
  db.prepare(`INSERT INTO applicants(id,user_id,name,email,consent,resume_path,created_at)
    VALUES(?,?,?,?,1,'test.pdf',?)`).run(id,uid,uid,uid+'@example.test',date);
  const scope={roles:['Senior DevOps Engineer','SRE'],aliases:[],localPlaces:['ontario'],remotePlaces:['canada'],
    remoteWorldwide:true,remoteFromCountry:'canada',authorizedCountries:['canada']};
  db.prepare('INSERT INTO searches(id,user_id,applicant_id,instruction,boards_json,scope_json,created_at) VALUES(?,?,?,?,?,?,?)')
    .run('search-'+uid,uid,id,'DevOps','[]',JSON.stringify(scope),date);
  db.prepare(`INSERT INTO automatic_campaigns(user_id,id,applicant_id,enabled,created_at)
    VALUES(?,?,?,1,?)`).run(uid,'campaign-'+uid,id,date);
}
const job=(key,location='Toronto, ON',title='Senior DevOps Engineer')=>({
  title,location,company:'TD Bank',url:'https://td.wd3.myworkdayjobs.com/TD_Bank_Careers/job/Toronto/'+key
});
const config={enabled:true,employer:'td',query:'DevOps'};
const count=(name,uid)=>db.prepare('SELECT COUNT(*) AS n FROM '+name+' WHERE user_id=?').get(uid).n;

test('imports at most three relevant Canadian jobs daily through native intake; resumes safely after duplicate results', async()=>{
  const uid='scheduled';owner(uid);owner('other');
  assert.equal(getPickleSchedule(db,uid).enabled,false);
  setPickleSchedule(db,uid,config,clock);
  assert.equal(getPickleSchedule(db,'other').enabled,false);
  const found=[job('us','Remote, USA'),job('foreign','Ontario, California'),job('sales','Toronto, ON','Cloud Sales Executive'),
    job('unspecified','4 locations'),job('A'),job('A'),job('B','Remote, Canada','SRE'),job('C'),job('D')];
  let calls=0;
  const search=async input=>{calls++;assert.deepEqual(input,{employer:'td',query:'DevOps'});return {jobs:found};};
  assert.equal((await runPickleScheduleTick(db,{search,clock})).added,3);
  assert.equal(count('funnel_items',uid),3);
  assert.equal(count('pickle_discovery_batches',uid),1);
  assert.equal(count('campaign_attribution_marks',uid),0);
  assert.equal(count('jobs',uid),0);
  assert.equal(getPickleSchedule(db,uid,clock).lastAdded,3);
  setPickleSchedule(db,uid,{enabled:false},clock);setPickleSchedule(db,uid,config,clock);
  assert.equal(await runPickleScheduleTick(db,{search,clock}),null);assert.equal(calls,1);
  time+=DAY;
  assert.equal((await runPickleScheduleTick(db,{search,clock})).added,1);
  assert.equal(count('funnel_items',uid),4);
  assert.equal(count('pickle_discovery_batches',uid),2);
  setPickleSchedule(db,uid,{enabled:false},clock);
});

test('in-flight changes invalidate the lease; paused campaign sends no search or intake; two due owners claim separately',async()=>{
  for(const uid of ['active','paused']){owner(uid);setPickleSchedule(db,uid,config,clock);}
  db.prepare("UPDATE automatic_campaigns SET enabled=0 WHERE user_id='paused'").run();
  let release;
  const first=runPickleScheduleTick(db,{clock,search:()=>new Promise(resolve=>{release=resolve;})});
  assert.equal(getPickleSchedule(db,'active',clock).running,true);
  const paused=await runPickleScheduleTick(db,{clock,search:()=>{throw Error('disabled campaign searched');}});
  assert.equal(paused.added,0);
  setPickleSchedule(db,'active',{enabled:false},clock);
  release({jobs:[job('stale')]});
  assert.equal((await first).added,0);
  assert.equal(count('funnel_items','active'),0);
  assert.equal(count('funnel_items','paused'),0);
  assert.equal(await runPickleScheduleTick(db,{clock,search:()=>assert.fail()}),null);
});

test('asserted campaign or applicant changes during the HTTP request block intake, and recovery respects the daily lease',async()=>{
  const uid='changed';owner(uid);setPickleSchedule(db,uid,config,clock);
  const result=await runPickleScheduleTick(db,{clock,search:async()=>{
    db.prepare('UPDATE applicants SET consent=0 WHERE user_id=?').run(uid);
    return {jobs:[job('stale')]};
  }});
  assert.equal(result.added,0);
  assert.equal(count('funnel_items',uid),0);
  const expired=new Date(time+2000).toISOString();
  db.prepare(`UPDATE pickle_schedules SET lease_token='interrupted',lease_until=? WHERE user_id=?`).run(expired,uid);
  time+=3000;
  assert.match(getPickleSchedule(db,uid,clock).lastMessage,/interrupted/);
  assert.equal(await runPickleScheduleTick(db,{clock,search:()=>assert.fail()}),null);
});

test('a provenance write failure rolls back the native batch and its links, with no second search that day',async()=>{
  const uid='atomic';owner(uid);setPickleSchedule(db,uid,config,clock);
  db.exec(`CREATE TRIGGER refuse_test_provenance BEFORE INSERT ON pickle_discovery_batches
    WHEN NEW.user_id='atomic' BEGIN SELECT RAISE(ABORT,'simulated write failure'); END;`);
  try {
    await assert.rejects(runPickleScheduleTick(db,{clock,search:async()=>({jobs:[job('rollback')]})}),/simulated write failure/);
    for(const table of ['funnel_items','funnel_batches','pickle_discovery_batches'])assert.equal(count(table,uid),0);
    const status=getPickleSchedule(db,uid,clock);assert.equal(status.running,false);
    assert.match(status.lastMessage,/did not finish/);
    assert.equal(await runPickleScheduleTick(db,{clock,search:()=>assert.fail()}),null);
  } finally {db.exec('DROP TRIGGER refuse_test_provenance');}
});

test('an existing daily schedule can opt into a persistent, bounded employer rotation without other owners changing',async()=>{
  const uid='rotating';owner(uid);owner('daily-neighbor');
  for (const id of [uid,'daily-neighbor']) {
    setPickleSchedule(db,id,{...config,employer:'cohere'},clock);
    db.prepare('UPDATE pickle_schedules SET next_run_at=? WHERE user_id=?')
      .run(new Date(time+DAY).toISOString(),id);
  }
  const interval=15*60*1000, start=time;
  const rotation={enabled:true,mode:'rotation'};
  const upgraded=setPickleSchedule(db,uid,rotation,clock);
  assert.equal(upgraded.mode,'rotation');
  assert.equal(upgraded.employer,'cohere');
  assert.equal(upgraded.nextRunAt,new Date(start).toISOString());
  const requests=[];
  const fixtureJob={company:'Docker',title:'Senior DevOps Engineer',location:'Toronto, ON',
    url:'https://jobs.ashbyhq.com/docker/b4444444-4444-4444-8444-444444444444'};
  const search=async request=>{
    requests.push(request);
    if(requests.length===1)throw Error('upstream temporarily unavailable');
    return {jobs:[fixtureJob,fixtureJob]};
  };
  await assert.rejects(runPickleScheduleTick(db,{clock,search}),/temporarily unavailable/);
  assert.deepEqual(requests[0],{employer:'cohere',query:'DevOps'});
  for(let index=1;index<=pickleEmployers.length;index++) {
    time=start+index*interval-1;
    assert.equal(await runPickleScheduleTick(db,{clock,search}),null);
    time+=1;
    // Reinstalling on a restart or saving the same settings may not rewind the cursor.
    installPickleSchedule(db);
    setPickleSchedule(db,uid,rotation,clock);
    const outcome=await runPickleScheduleTick(db,{clock,search});
    assert.equal(outcome.added,index===1?1:0);
  }
  assert.equal(new Set(requests.slice(0,-1).map(r=>r.employer)).size,pickleEmployers.length);
  assert.equal(requests.at(-1).employer,'cohere');
  assert.notEqual(requests.at(-1).query,'DevOps');
  assert.deepEqual(db.prepare('SELECT employer,query FROM pickle_discovery_batches WHERE user_id=?').get(uid),
    Object.assign(Object.create(null),requests[1]));
  assert.equal(count('funnel_items',uid),1);
  assert.equal(count('campaign_attribution_marks',uid),0);
  assert.equal(getPickleSchedule(db,'daily-neighbor',clock).mode,'daily');
  assert.equal(getPickleSchedule(db,'daily-neighbor',clock).nextRunAt,new Date(start+DAY).toISOString());
  setPickleSchedule(db,uid,{enabled:false},clock);
  time+=interval;
  assert.equal(await runPickleScheduleTick(db,{clock,search}),null);
});

test('only explicit global remote locations advance and rediscovered legacy exclusions return to screening once',async()=>{
  const uid='worldwide';owner(uid);setPickleSchedule(db,uid,config,clock);
  const original=job('legacy'), worldwide={...job('global','Worldwide'),remote:true};
  const old=createFunnelBatch(db,uid,{applicant_id:applicant(uid),links:original.url});
  db.prepare("UPDATE funnel_items SET status='excluded',message='Role is outside the requested technology and IT categories.' WHERE batch_id=?").run(old.id);
  const found=[{...job('except','Remote Worldwide (excluding Canada)'),remote:true},
    {...job('usonly','Remote US only'),remote:true},{...job('regional','Remote, anywhere in the US'),remote:true},
    job('unknown','4 locations'),job('remote','Remote'),worldwide,original];
  const clockNow=()=>time;
  const opts={clock:clockNow,search:async()=>({jobs:found})};
  assert.equal((await runPickleScheduleTick(db,opts)).added,1);
  const rows=db.prepare('SELECT url,status,batch_id FROM funnel_items WHERE user_id=? ORDER BY url').all(uid);
  assert.deepEqual(rows.map(row=>row.url),[worldwide.url,original.url].sort());
  assert.equal(rows.find(row=>row.url===original.url).batch_id,old.id);
  assert.ok(rows.every(row=>row.status==='pending'));
  db.prepare("UPDATE funnel_items SET status='excluded',message='The employer title does not match the requested roles.' WHERE url=?").run(original.url);
  const countBefore=count('pickle_discovery_batches',uid);
  db.prepare('UPDATE pickle_schedules SET next_run_at=? WHERE user_id=?').run(new Date(time).toISOString(),uid);
  assert.equal((await runPickleScheduleTick(db,opts)).added,0);
  assert.equal(count('pickle_discovery_batches',uid),countBefore);
  assert.equal(db.prepare('SELECT status FROM funnel_items WHERE url=?').get(original.url).status,'excluded');
  assert.equal(count('campaign_attribution_marks',uid),0);
});
