import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync,writeFileSync,mkdirSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';

test('PC activation imports private files once, starts continuous mode and preserves receipts across restarts', () => {
  const dir=mkdtempSync(join(tmpdir(),'applypilot-activation-')), kit=join(dir,'owner-import'), database=join(dir,'data','test.sqlite');
  mkdirSync(kit);
  const pdf=Buffer.from('%PDF-1.4\nprivate fixture');
  const settings={ledger_lane:'selected',mode:'continuous',resume_sha256:createHash('sha256').update(pdf).digest('hex')};
  const env={...process.env,DATABASE_PATH:database,UPLOAD_DIR:join(dir,'resumes'),BIND_HOST:'127.0.0.1',PUBLIC_ORIGIN:'http://localhost:8080',SESSION_SECRET:'local-test-fixture-only-'.repeat(3)};
  const call=()=>spawnSync(process.execPath,['activate-local-campaign.js','--owner-import',kit],{env,encoding:'utf8'});
  const store=(file,data)=>writeFileSync(join(kit,file),typeof data==='string'||Buffer.isBuffer(data)?data:JSON.stringify(data));
  try {
    store('campaign.json',settings);store('resume.pdf',pdf);
    store('applicant.json',{profile:{name:'Test Applicant',email:'owner@example.org',location:'Toronto, Ontario, Canada',focus:'Cloud Engineer',answers:{'Work authorization - Canada':'Yes'}}});
    store('tracker.csv','lane,record_type,employer,role,requisition,posting_url,status,submitted_at,confirmation_evidence\nselected,Application,Example,Cloud Engineer,123,https://example.com/jobs/123,Submitted,2026-01-01,Employer application confirmation page\n');
    for(let run=0;run<2;run++){
      const result=call();assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/Continuous campaign enabled/);
    }
    const db=new DatabaseSync(database);
    try{
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n,1);
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM applicants').get().n,1);
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM searches WHERE enabled=1').get().n,1);
      assert.deepEqual({...db.prepare('SELECT enabled,continuous,ledger_lane,executor FROM automatic_campaigns').get()},
        {enabled:1,continuous:1,ledger_lane:'selected',executor:'hosted'});
      const login=readFileSync(join(dir,'data','owner-login.txt'),'utf8');
      assert.equal(login.split('\n')[0],'owner@example.org');assert(login.split('\n')[1].length>=24);
      store('resume.pdf',Buffer.from('%PDF-changed'));
      const rejected=call();assert.notEqual(rejected.status,0);assert.match(rejected.stderr,/resume has changed/);
    }finally{db.close();}
  } finally {rmSync(dir,{recursive:true,force:true});}
});
