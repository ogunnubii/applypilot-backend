import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';

test('hosted dashboard reads remain available while the worker holds its write transaction',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'applypilot-dashboard-'));
 process.env.DATABASE_PATH=join(directory,'test.sqlite');
 process.env.PUBLIC_ORIGIN='http://127.0.0.1';
 process.env.PORT='0';
 process.env.BIND_HOST='127.0.0.1';
 process.env.SESSION_SECRET='test-fixture-secret-never-used-outside-this-process';
 const {apiServer}=await import('../server.js');
 if(!apiServer.listening)await once(apiServer,'listening');
 const {db}=await import('../db.js');
 const {issueToken}=await import('../auth.js');
 const writer=new DatabaseSync(process.env.DATABASE_PATH);
 t.after(async()=>{
  writer.close();
  await new Promise(resolve=>apiServer.close(resolve));
  db.close();
  await rm(directory,{recursive:true,force:true});
 });
 const date=new Date().toISOString();
 db.exec('PRAGMA busy_timeout=25');
 db.prepare('INSERT INTO users(id,email,password_hash,created_at) VALUES(?,?,?,?)').run('owner','owner@example.test','unused',date);
 db.prepare('INSERT INTO applicants(id,user_id,name,created_at) VALUES(?,?,?,?)').run('profile','owner','Owner',date);
 db.prepare("INSERT INTO automatic_campaigns(user_id,id,applicant_id,enabled,created_at,executor) VALUES('owner','campaign','profile',1,?,'hosted')").run(date);
 const token=issueToken('owner');
 const read=async path=>{
  const response=await fetch('http://127.0.0.1:'+apiServer.address().port+'/api/'+path,{headers:{Authorization:'Bearer '+token}});
  const result=await response.json();
  assert.equal(response.status,200,result.error);
  return result;
 };
 writer.exec('BEGIN IMMEDIATE');
 try{
  assert.equal((await read('automatic-campaign')).executor,'hosted');
  assert.equal((await read('jobs')).automatic.id,'campaign');
  assert.equal((await read('work-focus')).enabled,false);
 }finally{writer.exec('ROLLBACK');}
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM automatic_batches').get().n,0);
 // Local/browser campaigns have no hosted claimant and still advance on poll.
 db.exec("UPDATE automatic_campaigns SET executor='browser' WHERE id='campaign'");
 assert.equal((await read('automatic-campaign')).executor,'browser');
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM automatic_batches').get().n,1);
});
