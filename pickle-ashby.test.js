import {after,test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {runPicklePreview} from './pickle-engine.js';
import {searchPickleAshby} from './pickle-ashby.js';

const scratch=mkdtempSync(join(tmpdir(),'pickle-public-board-'));
process.env.DATABASE_PATH=join(scratch,'test.sqlite');
const {listBoard}=await import('./discovery.js');
const {db}=await import('./db.js');
after(()=>{db.close();rmSync(scratch,{recursive:true,force:true});});
const requisition=n=>'00000000-0000-4000-a000-'+String(n).padStart(12,'0');
const row=(n,extra={})=>{
  const url='https://jobs.ashbyhq.com/docker/'+requisition(n);
  return {title:'Senior Platform Engineer',location:'United States',isListed:true,jobUrl:url,applyUrl:url+'/application',...extra};
};
const canada=row(1,{secondaryLocations:[{location:'Toronto',address:{addressCountry:'CA'}}],isRemote:true});

test('separate Ashby reader shares the native feed, returns official Canadian job URL, and emits no applicant data',async t=>{
  const rows=[row(2),canada,row(1,{jobUrl:canada.applyUrl}),row(3,{isListed:false}),row(4,{isListed:undefined}),
    row(5,{jobUrl:'https://jobs.ashbyhq.com/cohere/'+requisition(5)}),row(6,{jobUrl:'https://unrelated.example/'}),
    row(7,{jobUrl:canada.jobUrl+'/other'}),row(8,{title:'Enterprise Account Executive'})];
  let reads=0;
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    reads++;assert.equal(String(url),'https://api.ashbyhq.com/posting-api/job-board/docker?includeCompensation=true');
    assert.equal(init.method??'GET','GET');assert.deepEqual(init.headers,{accept:'application/json'});assert.equal(init.body,undefined);
    return new Response(JSON.stringify({apiVersion:'1',jobs:rows}));
  });
  const existing=await listBoard('https://jobs.ashbyhq.com/docker');
  assert.equal(existing.find(item=>item.location.includes('Toronto')).url,canada.applyUrl);
  const result=await runPicklePreview({employer:'docker',query:'DevOps'});
  assert.equal(reads,1);assert.equal(result.source.kind,'ashby');assert.equal(result.employer,'docker');
  assert.equal(result.upstream.version,'0.3.0');assert.equal(result.total,2);
  assert.deepEqual(result.jobs.map(j=>j.url),[canada.jobUrl,row(2).jobUrl]);
  assert.equal(result.jobs[0].company,'Docker');assert.equal(result.jobs[0].remote,true);
  assert.match(result.jobs[0].location,/Canada/);
});

test('bounds output, rejects other boards before network and keeps mixed-case official board paths',async()=>{
  await assert.rejects(searchPickleAshby('unknown','DevOps',()=>assert.fail('unexpected request')),{status:400});
  const jobs=Array.from({length:30},(_,index)=>row(index,{title:'Staff Infrastructure Engineer',
    jobUrl:'https://jobs.ashbyhq.com/Cohere/'+requisition(index)+'/application'}));
  const r=await searchPickleAshby('cohere','infrastructure',async id=>{assert.equal(id,'cohere');return jobs;});
  assert.equal(r.total,30);assert.equal(r.jobs.length,20);
  assert.equal(r.jobs[0].url,'https://jobs.ashbyhq.com/Cohere/'+requisition(0));
});

test('preserves an employer-listed Canadian location nested in a secondary postal address',async()=>{
  const posting=row(1,{secondaryLocations:[
    {location:'Remote',address:{postalAddress:{addressCountry:'United States'}}},
    {location:'Toronto',address:{postalAddress:{addressCountry:'Canada'}}}
  ]});
  const {jobs}=await searchPickleAshby('docker','Platform',async()=>[posting]);
  assert.match(jobs[0].location,/Toronto; Canada/);
});
