import assert from 'node:assert/strict';
import {test} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {officialLeverEntry,listedLeverApplicationUrl,freshHostedEntry} from '../hosted-listed-entry.js';
import {canonicalJobURL} from '../form-policy.js';

const id='a0000000-0000-4000-8000-000000000001';
const board='https://jobs.lever.co/fictional-employer';
const url=board+'/'+id;
const apply=url+'/apply';
const fixture={id,hostedUrl:url,applyUrl:apply,text:'Senior Platform Engineer'};

test('an official Lever response must match region, organization, both URLs, UUID and the requested source',()=>{
 for(const region of ['jobs.lever.co','jobs.eu.lever.co']){
  const source=board.replace('jobs.lever.co',region);
  const job={...fixture,hostedUrl:source+'/'+id,applyUrl:source+'/'+id+'/apply'};
  assert.equal(officialLeverEntry(job,source),job.applyUrl);
  assert.equal(officialLeverEntry(job,job.hostedUrl),job.applyUrl);
  assert.equal(canonicalJobURL(job.applyUrl),job.hostedUrl);
 }
 for(const foreign of [apply.replace('jobs.lever.co','jobs.eu.lever.co'),apply.replace('fictional-employer','another'),apply.replace(id,id.replace(/^a/,'b')),url,apply+'?redirect=outside',apply+'#continue',apply.replace('https://','https://user@'),apply.replace('.co/','.co:8080/'),apply.replace('.co/','.co.evil.test/')])assert.equal(officialLeverEntry({...fixture,applyUrl:foreign},board),null,foreign);
 for(const source of [board.replace('jobs.lever.co','jobs.eu.lever.co'),board.replace('fictional-employer','other'),url.replace(id,id.replace(/^a/,'b'))])assert.equal(officialLeverEntry(fixture,source),null,source);
 assert.equal(officialLeverEntry({...fixture,id:id.replace(/^a/,'b')},board),null);
 assert.equal(officialLeverEntry({...fixture,applyUrl:undefined},board),null);
 assert.equal(officialLeverEntry({...fixture,hostedUrl:undefined},board),null);
 assert.equal(listedLeverApplicationUrl('https://jobs.ashbyhq.com/company/'+id,'https://jobs.ashbyhq.com/company/'+id+'/apply'),null);
});

test('only verified Lever metadata enters fresh preparation; held jobs and submit evidence keep their original route',t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec('CREATE TABLE autonomous_attempts(job_id); CREATE TABLE events(job_id,type,message)');
 const job={id:'j',url,status:'queued',job_metadata_json:JSON.stringify({leverListedApplicationUrl:apply})};
 assert.equal(freshHostedEntry(db,job),apply);
 assert.equal(freshHostedEntry(db,{...job,job_metadata_json:JSON.stringify({sourceUrl:apply})}),url);
 for(const override of [{status:'needs_review'},{handoff_available:1},{local_attempt_at:'yesterday'},{challenge:'Unconfirmed submission'},{job_metadata_json:JSON.stringify({leverListedApplicationUrl:apply,applicantWritingRequired:true})}])assert.equal(freshHostedEntry(db,{...job,...override}),url);
 db.exec("INSERT INTO events VALUES('j','submission_started','')");
 assert.equal(freshHostedEntry(db,job),url);
});

test('native Lever board and per-posting refresh preserve the supplied entry and never substitute an unverified URL',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'applypilot-lever-refresh-'));process.env.DATABASE_PATH=join(dir,'fixture.sqlite');
 const {listBoard,detailForJob,runSearch}=await import('../discovery.js');
 const {db}=await import('../db.js');t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
 const requests=[];
 t.mock.method(globalThis,'fetch',async value=>{
  const api=new URL(value);requests.push(api);
  if(api.origin!=='https://api.lever.co')return new Response(JSON.stringify({jobs:[]}));
  if(!api.pathname.includes('fictional-employer'))return new Response('[]');
  const data=api.pathname.endsWith('/'+id)?fixture:api.searchParams.has('limit')?[fixture]:{...fixture,id:'different'};
  return new Response(JSON.stringify(data));
 });
 const [listed]=await listBoard(board);
 assert.equal(listed.leverListedApplicationUrl,apply);assert.equal(canonicalJobURL(listed.url),url);
 const refreshed=await detailForJob({url,company:'fictional-employer'});
 assert.equal(refreshed.leverListedApplicationUrl,apply);assert.equal(refreshed.url,url);
 const other=await detailForJob({url:url.replace(id,id.replace(/^a/,'b')),company:'fictional-employer'});
 assert.equal(other.leverListedApplicationUrl,null);assert.equal(requests.length,3);

 // Existing metadata was freshly checked today, but predates the verified form link.
 const current=new Date().toISOString(),old=new Date(Date.now()-20*60000).toISOString();
 db.exec(`INSERT INTO users VALUES('owner','owner@example.test','fixture','2026');
  INSERT INTO applicants(id,user_id,name,email,focus,consent,created_at) VALUES('p','owner','Applicant','owner@example.test','Platform Engineer',1,'2026');
  INSERT INTO searches(id,user_id,applicant_id,instruction,boards_json,source_cursor,created_at) VALUES('search','owner','p','Platform Engineer','[]',1,'2026');
  CREATE TABLE IF NOT EXISTS language_preferences(user_id TEXT PRIMARY KEY,exclude_french INTEGER);
  CREATE TABLE IF NOT EXISTS application_archive(job_id TEXT PRIMARY KEY,previous_status TEXT,archived_at TEXT);`);
 db.prepare(`INSERT INTO jobs(id,user_id,applicant_id,title,company,url,normalized_url,status,created_at,updated_at,metadata_attempt_at,job_metadata_json)
  VALUES('legacy','owner','p','Senior Platform Engineer','fictional-employer',?,?,'queued',?,?,?,?)`)
  .run(url,url,current,current,old,JSON.stringify({checkedAt:current,available:true,foundVia:'job-funnel'}));
 await runSearch('search','owner');
 const legacy=db.prepare("SELECT * FROM jobs WHERE id='legacy'").get();
 const evidence=JSON.parse(legacy.job_metadata_json);
 assert.equal(evidence.leverListedApplicationUrl,apply);assert.equal(evidence.foundVia,'job-funnel');
 assert.equal(legacy.url,url);assert.equal(legacy.normalized_url,url);assert.equal(legacy.attempts,0);assert.equal(legacy.status,'queued');
 assert.equal(freshHostedEntry(db,legacy),apply);

 const {installFunnel,createFunnelBatch,processFunnel}=await import('../job-funnel.js');
 installFunnel(db);
 for(const [company,verified] of [['native-funnel',true],['paste-only',false]]){
  const link=url.replace('fictional-employer',company),form=link+'/apply';
  createFunnelBatch(db,'owner',{applicant_id:'p',links:form});
  await processFunnel(db,{resolve:async()=>({url:link,title:'Staff Platform Engineer',company,location:'London, UK',
   description:'Kubernetes infrastructure. We offer visa sponsorship.',employmentType:'Full time',
   ...(verified?{leverListedApplicationUrl:form}:{})})});
  const row=db.prepare('SELECT * FROM jobs WHERE applicant_id=? AND normalized_url=?').get('p',link);
  const meta=JSON.parse(row.job_metadata_json);
  assert.equal(meta.leverListedApplicationUrl,verified?form:undefined);assert.equal(row.url,link);
 }
});
