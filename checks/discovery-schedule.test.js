import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {DISCOVERY_BACKLOG,nextAutomaticSearch,runAutomaticSearchTick,pruneExpiredDiscoveryFeeds} from '../discovery-schedule.js';

const start=Date.parse('2026-12-01T12:00:00Z');
const time=minute=>start+minute*60000;

function fixture(t){
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 db.exec(`
   CREATE TABLE searches(id PRIMARY KEY,user_id,applicant_id,created_at,last_run,last_error,enabled DEFAULT 1);
   CREATE TABLE autopilot_state(user_id PRIMARY KEY,running);
   CREATE TABLE jobs(id PRIMARY KEY,user_id,applicant_id,status);
   CREATE TABLE automatic_campaigns(id PRIMARY KEY,user_id,applicant_id,current_batch,executor,enabled,mode);
   CREATE TABLE automatic_members(job_id PRIMARY KEY,user_id,campaign_id,batch_number,outcome);
   INSERT INTO automatic_campaigns VALUES('c','u','p',2,'hosted',1,'automatic');
 `);
 function search(id,applicant='p',user='u'){
  db.prepare('INSERT INTO searches(id,user_id,applicant_id,created_at) VALUES(?,?,?,?)').run(id,user,applicant,new Date(time(-30)).toISOString());
 }
 function queue(count){
  for(let i=0;i<count;i++){
   db.prepare("INSERT INTO jobs VALUES(?,'u','p','queued')").run(i);
   db.prepare("INSERT INTO automatic_members VALUES(?,'u','c',2,'pending')").run(i);
  }
 }
 async function tick(minute){
  const calls=[];
  await runAutomaticSearchTick(db,async(id,user)=>{
   calls.push([id,user]);
   db.prepare('UPDATE searches SET last_run=? WHERE id=?').run(new Date(time(minute)).toISOString(),id);
  },time(minute),60);
  return calls;
 }
 return {db,search,queue,tick};
}

test('one search gets each tick; profiles rotate fairly under backlog and refill immediately as the queue drains',async t=>{
 const f=fixture(t);
 f.search('a');f.search('b');f.queue(DISCOVERY_BACKLOG.queuedJobs);
 assert.deepEqual(await f.tick(0),[['a','u']]);
 assert.deepEqual(await f.tick(1),[]);
 f.search('other','p2');
 assert.deepEqual(await f.tick(2),[['other','u']]);
 f.db.exec("UPDATE searches SET enabled=0 WHERE id='other'");
 assert.deepEqual(await f.tick(9),[]);
 assert.deepEqual(await f.tick(10),[['b','u']]);
 assert.deepEqual(await f.tick(11),[]);
 f.db.exec("UPDATE jobs SET status='running' WHERE id=0");
 assert.deepEqual(await f.tick(12),[['a','u']]);
 f.db.exec("UPDATE jobs SET status='needs_review'");
 assert.deepEqual(await f.tick(13),[['b','u']]);
});

test('only pending queued jobs in the active hosted automatic batch count; stopped owners never crowd out other users',async t=>{
 const f=fixture(t);
 f.search('a');f.search('b');f.queue(DISCOVERY_BACKLOG.queuedJobs);
 await f.tick(0);
 const due=()=>nextAutomaticSearch(f.db,time(1),60)?.id;
 assert.equal(due(),undefined);
 for(const [disable,restore] of [
  ["UPDATE automatic_campaigns SET enabled=0","UPDATE automatic_campaigns SET enabled=1"],
  ["UPDATE automatic_campaigns SET executor='browser'","UPDATE automatic_campaigns SET executor='hosted'"],
  ["UPDATE automatic_campaigns SET mode='prepare_only'","UPDATE automatic_campaigns SET mode='automatic'"],
  ["UPDATE automatic_members SET batch_number=1 WHERE job_id=0","UPDATE automatic_members SET batch_number=2 WHERE job_id=0"],
  ["UPDATE automatic_members SET outcome='blocked' WHERE job_id=0","UPDATE automatic_members SET outcome='pending' WHERE job_id=0"]
 ]){
  f.db.exec(disable);assert.equal(due(),'b');f.db.exec(restore);
 }
 f.db.exec("INSERT INTO autopilot_state VALUES('u',0)");
 f.search('another','p3','another-user');
 assert.deepEqual(await f.tick(1),[['another','another-user']]);
});

test('an early dispatch failure yields to another due search and does not write over newer results',async t=>{
 const f=fixture(t);f.search('a');f.search('b');
 await assert.rejects(runAutomaticSearchTick(f.db,async()=>{throw Error('invalid saved search');},time(0),60),/invalid saved search/);
 assert.equal(f.db.prepare("SELECT last_error FROM searches WHERE id='a'").get().last_error,'invalid saved search');
 assert.deepEqual(await f.tick(1),[['b','u']]);
 const advanced=new Date(time(3)).toISOString();
 await assert.rejects(runAutomaticSearchTick(f.db,async(id)=>{
  f.db.prepare("UPDATE searches SET last_run=?,last_error='later result' WHERE id=?").run(advanced,id);
  throw Error('older dispatch');
 },time(2),60),/older dispatch/);
 assert.equal(f.db.prepare("SELECT last_error FROM searches WHERE id='a'").get().last_error,'later result');
});

test('scheduled pruning drops only expired idle payloads and preserves shared in-flight refreshes and longer TTLs',async()=>{
 const source=readFileSync(new URL('../discovery.js',import.meta.url),'utf8');
 const implementation=source.slice(source.indexOf('async function cachedJSON('),source.indexOf('export function sourceBatch('));
 const cache=new Map(),pending=new Map();
 let resolve,calls=0;
 const clock={now:()=>start};
 const read=new Function('feedCache','pendingFeeds','readJSON','Date',implementation+';return cachedJSON;')(
  cache,pending,()=>{calls++;return new Promise(done=>{resolve=done;});},clock);
 const first=read('shared',60000),second=read('shared',3600000);
 cache.set('short',{at:start-61000,ttl:60000});
 cache.set('shared',{at:start-61000,ttl:60000});
 cache.set('fresh',{at:start-59999,ttl:60000});
 pruneExpiredDiscoveryFeeds(cache,pending,start);
 assert.deepEqual([...cache.keys()].sort(),['fresh','shared']);
 assert.equal(calls,1);
 resolve({jobs:[]});
 assert.equal(await first,await second);
 assert.equal(cache.get('shared').ttl,3600000);
 assert.equal(await read('shared',7200000),cache.get('shared').data);
 pruneExpiredDiscoveryFeeds(cache,pending,start+3600000);
 assert.deepEqual([...cache.keys()],['shared']);
 pruneExpiredDiscoveryFeeds(cache,pending,start+7200000);
 assert.equal(cache.size,0);
});
