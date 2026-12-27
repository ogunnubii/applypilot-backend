import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {ashbyPosting} from '../ashby-posting.js';
import {listedAshbyApplicationUrl,freshHostedEntry} from '../hosted-listed-entry.js';

const board='https://jobs.ashbyhq.com/supabase';
const posting=board+'/11111111-1111-4111-b111-111111111111';
const entry=posting+'/application';

function setup(t, meta={sourceUrl:entry}) {
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 db.exec('CREATE TABLE events(job_id,type,message); CREATE TABLE autonomous_attempts(job_id);');
 return {db, job:{id:'one',status:'queued',url:posting,job_metadata_json:JSON.stringify(meta)},
  record:(type,message,id='one')=>db.prepare('INSERT INTO events VALUES(?,?,?)').run(id,type,message)};
}

test('the native board validates its supplied apply link and falls back to the published posting',()=>{
 const data={title:'Platform Engineer',jobUrl:posting,applyUrl:entry};
 assert.equal(ashbyPosting(data,'supabase').ashbyListedApplicationUrl,entry);
 assert.equal(ashbyPosting({...data,applyUrl:entry.replace('supabase','other')},'supabase').url,posting);
 assert.equal(ashbyPosting({...data,applyUrl:undefined},'supabase').ashbyListedApplicationUrl,null);
 assert.equal(ashbyPosting(data,'different').ashbyListedApplicationUrl,null);
});

test('routing requires an HTTPS employer host, exact organization and requisition, and an explicit application route',()=>{
 assert.equal(listedAshbyApplicationUrl(posting,entry),entry);
 for(const bad of [posting,entry+'/submit',entry.replace('supabase','other'),entry.replace('11111111','21111111'),entry.replace('jobs.ashbyhq.com','jobs.ashbyhq.com.evil.test'),entry.replace('https:','http:'),entry.replace('https://','https://user@'),entry.replace('.com/','.com:8000/'),entry+'?redirect=outside',entry+'#submit'])assert.equal(listedAshbyApplicationUrl(posting,bad),null,bad);
 assert.equal(listedAshbyApplicationUrl(posting.replace('/supabase/','/a%2fb/'),entry.replace('/supabase/','/a%2fb/')),null);
 const spaced=posting.replace('supabase','Blackpoint%20Cyber');
 assert.equal(listedAshbyApplicationUrl(spaced,spaced+'/application','Blackpoint Cyber'),spaced+'/application');
});

test('historical metadata requires a native discovery event for the same employer and job',t=>{
 const {db,job,record}=setup(t);
 for(const candidate of [board.replace('supabase','other'),board.replace('.com','.com.evil.test'),'https://third-party.test',entry])record('discovered',JSON.stringify({source:candidate}));
 record('discovered','malformed JSON');record('discovered',JSON.stringify({source:board}),'other-job');
 assert.equal(freshHostedEntry(db,job),posting);
 record('discovered',JSON.stringify({source:board}));
 assert.equal(freshHostedEntry(db,job),entry);
});

test('new authenticated board metadata works on independently queued fresh preparation, including a safe normal recovery',t=>{
 const {db,job}=setup(t,{ashbyListedApplicationUrl:entry});
 assert.equal(freshHostedEntry(db,job),entry);
 assert.equal(freshHostedEntry(db,{...job,attempts:2}),entry);
 assert.equal(freshHostedEntry(db,{...job,job_metadata_json:JSON.stringify({sourceUrl:entry,ashbyListedApplicationUrl:null})}),posting);
});

test('a held form, recorded intent, terminal state, local owner or employer-authoring restriction is untouched',t=>{
 const {db,job,record}=setup(t,{ashbyListedApplicationUrl:entry});
 for(const override of [{status:'running'},{status:'submitted'},{status:'needs_review'},{challenge:'Unconfirmed submission'},{confirmation:'Employer receipt'},{local_owner:'local'},{handoff_available:1},{local_attempt_at:'yesterday'},{local_phase:'uncertain'},{job_metadata_json:JSON.stringify({ashbyListedApplicationUrl:entry,applicantWritingRequired:true})}])assert.equal(freshHostedEntry(db,{...job,...override}),posting);
 for(const type of ['submission_started','manual_submission','automatic_submission','applicant_reported_submission','submitted','manual_confirmation']){
  record(type,'existing record');assert.equal(freshHostedEntry(db,job),posting);db.exec('DELETE FROM events');
 }
 db.prepare('INSERT INTO autonomous_attempts VALUES(?)').run(job.id);
 assert.equal(freshHostedEntry(db,job),posting);
});

test('the hosted worker uses this URL solely to open a fresh browser, and discovery keeps its canonical key',()=>{
 const worker=readFileSync(new URL('../worker.js',import.meta.url),'utf8');
 const discovery=readFileSync(new URL('../discovery.js',import.meta.url),'utf8');
 assert.match(worker,/resumed \? await readHostedDocument\(page\) : await openHostedPosting\(page,freshHostedEntry\(db,job\),\{postingUrl:job.url,recoveryAttempt\}\)/);
 assert.match(discovery,/if\(existing&&!supplemental\)saveMetadata\(existing.id,metadata,job\)/);
 assert.match(discovery,/if\(result.changes\)\{saveMetadata\(jobId,metadata,job\)/);
 assert.match(discovery,/String\(job.company\).slice\(0,200\),url,url,/);
});
