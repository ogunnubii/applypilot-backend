import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {applicantWritingRequired,jobRequiresApplicantWriting,pageRequiresApplicantWriting,parkApplicantWriting} from '../applicant-writing.js';
import {resolvePendingAnswers} from '../pending-answers.js';
import {submissionDeclaration} from '../local-policy.js';

const notice = 'During this application process I agree to use only my own words. I understand that plagiarism, the use of AI or other generated content will disqualify my application.';

test('an explicit own-writing requirement covers the application and final automatic submit', async () => {
  for (const text of [notice, 'Do not use generative AI to write your application answers.',
    'All written responses must be in your own words.']) assert(applicantWritingRequired(text), text);
  for (const text of ['Describe Kubernetes in your own words.', 'You may use AI to write your application.',
    'We build tools to detect AI-generated content.', 'Enter your name.', 'What degree did you earn?'])
    assert.equal(applicantWritingRequired(text), false, text);
  assert(submissionDeclaration(notice));
  assert(jobRequiresApplicantWriting({required_fields_json:JSON.stringify(['Your name',notice])}));
  const form = {evaluate:async()=> 'First name',parentFrame:()=>true,page:()=>({mainFrame:()=>({evaluate:async()=>notice})})};
  assert(await pageRequiresApplicantWriting(form));
  assert.equal(await pageRequiresApplicantWriting({evaluate:async()=>'First name'}),false);
});

test('a legacy writing-restricted form is handed off before any answer is prepared; an uncertain submission stays parked', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec("CREATE TABLE jobs(id,user_id DEFAULT 'u',status DEFAULT 'needs_review',local_phase,local_attempt_at,confirmation,handoff_available DEFAULT 0,challenge DEFAULT 'Missing answers',required_fields_json,job_metadata_json,updated_at,answers_json DEFAULT '{}'); CREATE TABLE events(job_id,at,type,message); CREATE TABLE autonomous_attempts(job_id);");
    const insert=db.prepare('INSERT INTO jobs(id,required_fields_json,job_metadata_json) VALUES(?,?,?)');
    for(const id of ['new','attempted']) insert.run(id,JSON.stringify(['Describe your degree',notice]),'{}');
    db.prepare('INSERT INTO autonomous_attempts VALUES(?)').run('attempted');
    const read=id=>db.prepare('SELECT * FROM jobs WHERE id=?').get(id);
    let calls=0;
    await resolvePendingAnswers(db,{answer:async()=>{calls++;return {answer:'never'};}});
    assert.equal(calls,0);
    assert.equal(read('new').challenge,'Applicant writing required');
    assert.deepEqual(JSON.parse(read('new').required_fields_json),[]);
    assert.deepEqual(JSON.parse(read('new').answers_json),{});
    assert(jobRequiresApplicantWriting(read('new')));
    parkApplicantWriting(db,read('new'));
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM events').get().n,1);
    assert.equal(read('attempted').challenge,'Missing answers');
    parkApplicantWriting(db,read('attempted'));
    assert.equal(read('attempted').challenge,'Missing answers');
  } finally { db.close(); }
});
