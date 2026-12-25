import assert from 'node:assert/strict';
import test, {after} from 'node:test';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {installEmployerEmail,previewEmployerEmail,approveEmployerEmail,withdrawEmployerEmail,processApprovedEmployerEmail,
  emailAttemptStatus,sendApprovedEmployerEmail,reconcileEmployerEmail} from './employer-email.js';
import {normalizeSearchScope} from './search-scope.js';
import {gmailApplicationTransport, matchesBounce} from './gmail-application-transport.js';

const work = mkdtempSync(join(tmpdir(),'applypilot-email-test-'));
process.env.DATABASE_PATH = join(work,'test.sqlite');
const {db} = await import('./db.js');
installEmployerEmail(db);
after(() => {db.close(); rmSync(work,{recursive:true,force:true});});

let serial = 0;
function fixture() {
  const num = ++serial, uid = 'owner' + num, id = 'job' + num, pid = 'profile' + num, at = new Date().toISOString();
  const sourceUrl = 'https://careers.fixture.org/jobs/platform-' + num, recipient = 'hiring@fixture.org';
  const instruction = 'Please send your resume to ' + recipient + ' to apply.';
  const pdfPath = join(work,id + '.pdf'), pdf = Buffer.from('%PDF-1.5\nFixture only.\n%%EOF'); writeFileSync(pdfPath,pdf);
  db.prepare("INSERT INTO users VALUES(?,?,'fixture',?)").run(uid,uid+'@fixture.org',at);
  db.prepare("INSERT INTO applicants(id,user_id,name,email,resume_path,consent,created_at) VALUES(?,?,'Fixture Applicant',?,?,1,?)").run(pid,uid,uid+'@fixture.org',pdfPath,at);
  db.prepare(`INSERT INTO jobs(id,user_id,applicant_id,title,company,url,normalized_url,job_metadata_json,created_at,updated_at)
    VALUES(?,?,?,'Platform Engineer','Fixture Employer',?,?,?,?,?)`).run(id,uid,pid,sourceUrl,sourceUrl,JSON.stringify({description:instruction+' Fully remote in Canada. Full-time employment.',location:'Remote, Canada',remote:true,sourceUrl,available:true,checkedAt:at}),at,at);
  db.prepare(`INSERT INTO automatic_campaigns(id,user_id,applicant_id,enabled,created_at,submission_limit) VALUES(?,?,?,1,?,1)`).run('campaign'+num,uid,pid,at);
  const scope = normalizeSearchScope({roles:['Platform Engineer'],remotePlaces:['canada'],remoteFromCountry:'canada',authorizedCountries:['canada'],allowEmploymentFallback:true});
  db.prepare("INSERT INTO searches(id,user_id,applicant_id,instruction,boards_json,scope_json,created_at) VALUES(?,?,?,'test role','[]',?,?)").run('s'+num,uid,pid,JSON.stringify(scope),at);
  const settings = {sourceUrl,recipient,instruction};
  const approve = () => approveEmployerEmail(db,uid,id,settings,previewEmployerEmail(db,uid,id,settings).approvalDigest);
  let count=0,raw;
  const transport = {ownerId:uid,mailbox:async()=>uid+'@fixture.org',send:async(value)=>{count++; raw=value; return {id:'abc123'};}};
  return {uid,id,settings,pdfPath,pdf,approve,transport,count:()=>count,raw:()=>raw};
}
test('only the exact approved employer instruction, address and profile PDF qualify', () => {
  const f=fixture(), preview = previewEmployerEmail(db,f.uid,f.id,f.settings);
  assert.match(preview.body,/Platform Engineer/);
  assert.throws(()=>previewEmployerEmail(db,f.uid,f.id,{...f.settings,recipient:'other@fixture.org'}),/instruction/);
  assert.throws(()=>previewEmployerEmail(db,f.uid,f.id,{...f.settings,sourceUrl:f.settings.sourceUrl+'-other'}),/exact employer/);
  assert.throws(()=>previewEmployerEmail(db,f.uid,f.id,{...f.settings,instruction:'Questions? Contact hiring@fixture.org.'}),/instruction/);
  assert.throws(()=>approveEmployerEmail(db,f.uid,f.id,f.settings,'wrong'),/Inspect/);
  assert.throws(()=>previewEmployerEmail(db,'other',f.id,f.settings),/not found/);
  assert.throws(()=>previewEmployerEmail(db,f.uid,f.id,{...f.settings,subject:'application\r\nBcc: another@fixture.org'}),/subject/);
  f.approve(); assert.equal(withdrawEmployerEmail(db,f.uid,f.id).state,'withdrawn');
  assert.equal(emailAttemptStatus(db,f.uid,f.id).state,'withdrawn');
});
test('worker atomically claims final global slot, attaches the exact PDF, and records a Gmail receipt only once', async () => {
  const f=fixture(); f.approve();
  await Promise.all([processApprovedEmployerEmail(db,f.transport),processApprovedEmployerEmail(db,f.transport)]);
  assert.equal(f.count(),1);
  const status=emailAttemptStatus(db,f.uid,f.id);
  assert.equal(status.state,'sent'); assert.equal(status.gmail_id,'abc123'); assert.match(status.receiptUrl,/#all\/abc123$/);
  assert.equal(db.prepare('SELECT enabled FROM automatic_campaigns WHERE user_id=?').get(f.uid).enabled,0);
  const mime=Buffer.from(f.raw(),'base64url').toString();
  assert.ok(mime.includes('Message-ID: '+status.message_id));
  assert.ok(mime.includes(f.pdf.toString('base64')));
  assert.equal(db.prepare("SELECT COUNT(*) n FROM events WHERE job_id=? AND type='submitted'").get(f.id).n,0);
  await sendApprovedEmployerEmail(db,f.uid,f.id,f.transport);
  assert.equal(f.count(),1);
});
test('stopped campaigns, wrong mailbox and changed PDF produce no send or intent', async () => {
  const f=fixture(); f.approve();
  db.prepare('UPDATE automatic_campaigns SET enabled=0 WHERE user_id=?').run(f.uid);
  await processApprovedEmployerEmail(db,f.transport);
  assert.equal(emailAttemptStatus(db,f.uid,f.id).state,'approved');
  db.prepare('UPDATE automatic_campaigns SET enabled=1 WHERE user_id=?').run(f.uid);
  await processApprovedEmployerEmail(db,{...f.transport,mailbox:async()=>'different@fixture.org'});
  assert.match(emailAttemptStatus(db,f.uid,f.id).detail,/differs/);
  f.approve(); writeFileSync(f.pdfPath,'%PDF-1.6 replacement');
  await processApprovedEmployerEmail(db,f.transport);
  assert.match(emailAttemptStatus(db,f.uid,f.id).detail,/changed/);
  assert.equal(f.count(),0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM autonomous_attempts WHERE job_id=?').get(f.id).n,0);
});
test('lost response persists as uncertain, then Gmail Sent and bounce reconcile without resending',async()=>{
  const f=fixture();f.approve();let sends=0;
  const transport={...f.transport,send:async()=>{sends++;throw Error('socket lost');},sent:async()=>({id:'sent1'}),bounce:async()=>({id:'bounce2'})};
  await processApprovedEmployerEmail(db,transport);
  assert.equal(emailAttemptStatus(db,f.uid,f.id).state,'uncertain');
  assert.equal((await sendApprovedEmployerEmail(db,f.uid,f.id,transport)).state,'uncertain');
  assert.equal((await reconcileEmployerEmail(db,f.uid,f.id,transport)).state,'sent');
  assert.equal((await reconcileEmployerEmail(db,f.uid,f.id,transport,'bounce2')).state,'bounced');
  assert.equal((await reconcileEmployerEmail(db,f.uid,f.id,transport)).state,'bounced');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM automatic_submission_slots WHERE job_id=?').get(f.id).n,1);
  assert.equal(sends,1);
});
test('Gmail DSN requires the permanent failed recipient and original ID',()=>{
  const make=(failed,id,action='failed')=>({labelIds:['INBOX'],payload:{mimeType:'multipart/report',
    headers:[{name:'Content-Type',value:'multipart/report; report-type=delivery-status'}],parts:[
    {mimeType:'message/delivery-status',body:{data:Buffer.from('Final-Recipient: rfc822; '+failed+'\r\nAction: '+action+'\r\nStatus: 5.1.1\r\n').toString('base64url')}},
    {mimeType:'text/rfc822-headers',body:{data:Buffer.from('Message-ID: '+id+'\r\n').toString('base64url')}}]}});
  const a={recipient:'jobs@fixture.org',message_id:'<unique@fixture.org>'};
  assert.ok(matchesBounce(make(a.recipient,a.message_id),a));
  assert.ok(!matchesBounce(make(a.recipient,'<other@fixture.org>'),a));
  assert.ok(!matchesBounce(make('other@fixture.org',a.message_id),a));
  assert.ok(!matchesBounce(make(a.recipient,a.message_id,'delayed'),a));
});
test('production Gmail transport uses authenticated me endpoints and requires a matching Sent identity',async()=>{
  const paths=[];
  const a={message_id:'<unique@fixture.org>',sender:'owner@fixture.org',recipient:'jobs@fixture.org'};
  const payload=to=>({id:'1',labelIds:['SENT'],payload:{headers:[{name:'Message-ID',value:a.message_id},{name:'From',value:a.sender},{name:'To',value:to}]}});
  let resultTo=a.recipient;
  const transport=gmailApplicationTransport({APPLYPILOT_GMAIL_OWNER_ID:'owner',APPLYPILOT_GMAIL_ACCESS_TOKEN:'unit-test'},async(url,opts)=>{
    paths.push(new URL(url).pathname);assert.equal(opts.headers.Authorization,'Bearer unit-test');
    const result = url.endsWith('/profile')?{emailAddress:a.sender}:url.includes('/messages?')?{messages:[{id:'1'}]}:
      url.endsWith('/messages/send')?{id:'1'}:payload(resultTo);
    return {ok:true,json:async()=>result};
  });
  assert.equal(await transport.mailbox(),a.sender);assert.equal((await transport.sent(a)).id,'1');
  resultTo='other@fixture.org';assert.equal(await transport.sent(a),null);
  resultTo='another@fixture.org, Candidate <'+a.recipient+'>';assert.equal(await transport.sent(a),null);
  assert.equal((await transport.send('ZmFrZQ')).id,'1');assert.ok(paths.every(p=>p.startsWith('/gmail/v1/users/me/')));
});
