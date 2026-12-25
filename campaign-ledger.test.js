import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {campaignLedgerItems, campaignLedgerLanes, campaignLedgerProblem, campaignLedgerSummary,
  importCampaignLedger, installCampaignLedger, previewCampaignLedger} from './campaign-ledger.js';
import {externalPreparationProblem} from './preparation-handoff.js';

const columns = 'record_type,lane,employer,role,requisition,posting_url,status,submitted_at,confirmation_evidence,notes'.split(',');
const portal = 'Employer portal and email confirmed application submitted';
const email = 'Application sent by email; awaiting employer acknowledgment';
const bounced = 'Application email bounced; excluded from submitted total';
const link = 'https://job-boards.greenhouse.io/fictional/jobs/421789';
function csv(rows) {
  const encode = value => '"' + String(value ?? '').replaceAll('"','""') + '"';
  const defaults = {record_type: 'Application', lane: 'current', employer: 'Fictional Inc.', role: 'Support Engineer',
    requisition: '421789', posting_url: link, status: portal, submitted_at: '2026-01-01', confirmation_evidence: 'Employer success page', notes: 'Private note'};
  return '\uFEFF' + [columns.join(','), ...rows.map(row => columns.map(c => encode(({...defaults, ...row})[c])).join(','))].join('\r\n');
}
function fixture(t) {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY); INSERT INTO users VALUES('owner'),('other');
    CREATE TABLE jobs(id TEXT PRIMARY KEY,user_id TEXT,company TEXT,title TEXT,url TEXT,status TEXT,challenge TEXT,local_attempt_at TEXT);`);
  installCampaignLedger(db); return db;
}
function native(db,id,{user='owner',company='Fictional',title='Support Engineer',url=link,status='saved'}={}) {
  db.prepare('INSERT INTO jobs(id,user_id,company,title,url,status) VALUES(?,?,?,?,?,?)').run(id,user,company,title,url,status);
}
const save = (db, rows, lane='current', uid='owner') => importCampaignLedger(db,uid,{csv:csv(rows),lane});

test('names the selected campaign and distinguishes portal confirmations, sent mail and holds', t => {
  const db = fixture(t);
  const rows = [{confirmation_evidence:'Success, "thank you"\nrecorded'},
    {employer:'Mail',requisition:'B',posting_url:'',status:email},
    {employer:'Back',requisition:'C',posting_url:'',status:bounced},
    {employer:'Consent',requisition:'D',posting_url:'',status:'Draft held; awaiting consent'},
    {employer:'Missing receipt',requisition:'E',posting_url:'',confirmation_evidence:''},
    {employer:'Missing date',requisition:'F',posting_url:'',submitted_at:''},
    {employer:'Code',requisition:'G',posting_url:'',confirmation_evidence:'Verification email only'},
    {lane:'older',status:portal}, {record_type:'Opening balance'}, {record_type:'Receipt reconciliation'}];
  const preview=previewCampaignLedger(csv(rows)); const expected={lane:'current',rows:7,portal:1,email:1,total:2,held:5};
  assert.deepEqual(preview.lanes[0],expected);
  assert.deepEqual(save(db,rows),{...expected,imported:7});
  assert.deepEqual(save(db,rows),{...expected,imported:0});
  assert.deepEqual(campaignLedgerLanes(db,'owner'),[expected]); assert.deepEqual(campaignLedgerLanes(db,'other'),[]);
  const items=campaignLedgerItems(db,'owner','current');
  assert.equal(items[0].confirmation_evidence, 'Success, "thank you"\nrecorded');
  assert.equal(items[2].outcome,'bounced');
  assert.doesNotMatch(JSON.stringify(items), /Private note/);
  assert.deepEqual(campaignLedgerItems(db,'other','current'),[]);
  assert.throws(()=>save(db,rows,'missing'),{status:400});
});

test('preserves portal and bounce evidence on repeated or out-of-order imports',t=>{
  const db=fixture(t);
  assert.equal(save(db,[{status:email}]).email,1);
  assert.equal(save(db,[{status:bounced,submitted_at:'',confirmation_evidence:'Returned by mail server'}]).total,0);
  assert.equal(save(db,[{status:email}]).total,0);
  assert.equal(save(db,[{}]).portal,1);
  assert.equal(save(db,[{status:bounced}]).portal,1);
  assert.equal(save(db,[{status:'Draft held',confirmation_evidence:''}]).portal,1);
  assert.equal(campaignLedgerItems(db,'owner','current')[0].confirmation_evidence,'Employer success page');
});

test('exact ATS identities, older saved jobs, held drafts and uncertain receipts fence this owner only', t => {
  const db=fixture(t);
  native(db,'queued',{status:'queued'}); native(db,'completed',{status:'submitted'}); native(db,'other',{user:'other'});
  const result=save(db,[{status:'Prior submission unclear',submitted_at:'',confirmation_evidence:''}]); assert.equal(result.held,1);
  assert.equal(db.prepare('SELECT status FROM jobs WHERE id=?').get('queued').status,'duplicate');
  assert.equal(db.prepare('SELECT status FROM jobs WHERE id=?').get('completed').status,'submitted');
  assert.equal(db.prepare('SELECT status FROM jobs WHERE id=?').get('other').status,'saved');
  native(db,'renamed',{company:'Changed display',title:'Changed title',url:'https://boards.greenhouse.io/fictional/jobs/421789?gh_src=source'});
  assert.equal(db.prepare('SELECT status FROM jobs WHERE id=?').get('renamed').status,'duplicate');
  assert.throws(()=>db.exec("UPDATE jobs SET status='running' WHERE id='renamed'"),/tracker/);
  assert.throws(()=>db.exec("UPDATE jobs SET local_attempt_at='now' WHERE id='renamed'"),/tracker/);
  const j=db.prepare('SELECT * FROM jobs WHERE id=?').get('renamed');assert.match(externalPreparationProblem(db,j),/tracker/);
  native(db,'distinct',{url:link.replace('421789','555555')});
  assert.equal(db.prepare('SELECT status FROM jobs WHERE id=?').get('distinct').status,'saved');
  assert.equal(campaignLedgerProblem(db,{...j,user_id:'other'}),'');
});

test('generic company links do not merge different jobs, regional LinkedIn jobs match a renamed candidate',t=>{
  const db=fixture(t), generic='https://ca.linkedin.com/company/fictional';
  const linked='https://ca.linkedin.com/jobs/view/support-at-fictional-9876543210';
  const r=save(db,[{requisition:'',posting_url:generic}, {role:'Frontend',requisition:'',posting_url:generic},
    {role:'DevOps',requisition:'LinkedIn 9876543210',posting_url:linked}]);
  assert.equal(r.total,3);
  native(db,'new',{title:'Other role',url:generic});
  native(db,'renamed',{title:'Other role',company:'New alias',url:'https://www.linkedin.com/jobs/view/9876543210'});
  assert.equal(db.prepare("SELECT status FROM jobs WHERE id='new'").get().status,'saved');
  assert.equal(db.prepare("SELECT status FROM jobs WHERE id='renamed'").get().status,'duplicate');
});

test('excludes native receipts one-to-one and only within the bound lane and owner',t=>{
  const db=fixture(t);
  native(db,'a',{status:'submitted'});native(db,'b',{user:'other',status:'submitted'});
  save(db,[{}, {requisition:'555555',posting_url:link.replace('421789','555555'),status:email}]);
  assert.equal(campaignLedgerSummary(db,'owner','current',{excludeJobIds:['a','b']}).total,1);
  assert.equal(campaignLedgerSummary(db,'owner','current',{excludeJobIds:['b']}).total,2);
  assert.equal(campaignLedgerSummary(db,'owner','older',{excludeJobIds:['a']}).total,0);
  const retained={company:'Fictional',title:'Support Engineer',url:link};
  assert.equal(campaignLedgerSummary(db,'owner','current',{excludeJobIds:['a'],excludeJobs:[retained]}).email,1);
  db.exec("DELETE FROM jobs WHERE id='a'");
  assert.equal(campaignLedgerSummary(db,'owner','current',{excludeJobs:[retained]}).email,1);
});
test('rejects invalid CSV before writing or activating work, uninstalled DB has empty summaries',t=>{
  const db=fixture(t);
  assert.throws(()=>importCampaignLedger(db,'owner',{lane:'current',csv:csv([{}])+'"'}),{status:400});
  assert.throws(()=>previewCampaignLedger('a,b\n1,2'),{status:400});
  assert.deepEqual(campaignLedgerLanes(db,'owner'),[]);
  const old=new DatabaseSync(':memory:'); t.after(()=>old.close());
  assert.equal(campaignLedgerSummary(old,'owner','current').total,0);
});
