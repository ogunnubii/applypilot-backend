import test from 'node:test';
import assert from 'node:assert/strict';
import {jobAppAgentFormUrl,jobAppAgentReceipt,runJobAppAgent} from './jobappagent-worker.js';

const job = {url:'https://jobs.ashbyhq.com/example/01234567-89ab-cdef-0123-456789abcdef',company:'Example',title:'Platform Engineer',applicant_id:'candidate'};
const formUrl = job.url + '/application';
const profile = {id:'candidate',consent:1,email:'candidate@example.org',resume_path:'fixture.pdf'};

test('direct ATS URLs only; never converts an arbitrary landing page into an apply target', () => {
  assert.equal(jobAppAgentFormUrl(job.url),formUrl);
  assert.equal(jobAppAgentFormUrl(formUrl),formUrl);
  assert.equal(jobAppAgentFormUrl(job.url.replace('example','Blackpoint%20Cyber')),formUrl.replace('example','Blackpoint%20Cyber'));
  assert.equal(jobAppAgentFormUrl(job.url.replace('example','a%2Fb')),null);
  assert.equal(jobAppAgentFormUrl('https://job-boards.greenhouse.io/acme/jobs/123'), 'https://job-boards.greenhouse.io/acme/jobs/123');
  assert.match(jobAppAgentFormUrl(job.url.replace('jobs.ashbyhq.com','jobs.eu.lever.co')), /\/apply$/);
  for (const url of [job.url.replace('jobs.', 'jobs.fake'),job.url + '/confirmation',job.url.replace('https:', 'http:'),'https://jobs.ashbyhq.com/example','https://jobs.lever.co/','https://a@jobs.ashbyhq.com/example/x']) assert.equal(jobAppAgentFormUrl(url),null);
});

test('receipt must name successful intake, belong to the role and follow this reservation', () => {
  const original = {job,url:formUrl,text:'Your application has been received.',reserved:true,finalPresent:false};
  assert.equal(jobAppAgentReceipt(original).text,original.text);
  for (const changes of [{text:'Success'},{text:'Thank you for applying. Your application was not submitted.'},{text:'You already applied. Thank you for applying.'},{url:job.url.replace('example','another')},{text:'',url:job.url + '/confirmation'},{reserved:false},{earlierReceipt:true},{finalPresent:true},{formPresent:true}]) assert.equal(jobAppAgentReceipt({...original,...changes}),null);
});

function fixture({status=200,before='Apply for this role',after='Thank you for applying.',questions=['Email address'],mark=true,throwReservation=false, preparation={}, formPresent=false}={}) {
  let clicked=false;
  const sequence=[];
  const selector=()=>({count:async()=>0,innerText:async()=>clicked?after:before});
  const body=selector();
  const button={count:async()=>clicked?0:1,isEnabled:async()=>true,click:async options=>{
    if(!options.trial){assert.equal(sequence.at(-1),'reserved');clicked=true;sequence.push('clicked');}
  }};
  const page={
    url:()=>formUrl, goto:async()=>({status:()=>status}), setDefaultTimeout(){},waitForTimeout:async()=>{},
    locator(query){
      if(query==='body')return body;
      if(query.startsWith('form:visible'))return {filter:()=>({count:async()=>Number(formPresent)})};
      if(query.includes('input[autocomplete=email]'))return {count:async()=>1,evaluateAll:async()=>true};
      if(query.includes('button'))return {and:()=>({filter:()=>button})};
      return selector();
    },
    getByRole:()=>button,
    evaluate:async()=>({signIn:false,captcha:false,questions,missing:[],pending:false})
  };
  const options = {
    browser:{newContext:async()=>({newPage:async()=>page,close:async()=>sequence.push('closed')})},
    prepareFields:async()=>{sequence.push('filled');return preparation;},
    onPrepared:async()=>sequence.push('prepared'),
    beforeSubmit:async()=>{if(throwReservation)throw Error('reservation response lost');sequence.push('reserved');return mark;}
  };
  return {options, sequence};
}

test('upstream probes drive form preparation, durable reservation and a single receipt-bearing click', async()=>{
  const {options,sequence}=fixture();
  const outcome=await runJobAppAgent(job,profile,options);
  assert.equal(outcome.status,'confirmed',outcome.message);
  assert.deepEqual(sequence,['filled','prepared','reserved','clicked','closed']);
});

test('declined reservation, verification, earlier receipt, retryable failure and unclear submission stay separate',async()=>{
  for(const [settings,expected,clicked] of [
    [{mark:false},'held',false],[{throwReservation:true},'uncertain',false],[{questions:['CAPTCHA']},'held',false],
    [{before:'Your application has been received.'},'held',false],[{status:503},'retryable',false],[{status:404},'held',false],
    [{preparation:{applicantWritingRequired:true}},'held',false],[{preparation:{check:{pending:true}}},'held',false],
    [{formPresent:true},'uncertain',true],
    [{after:'One more step. Please verify you are human.'},'uncertain',true]
  ]) {
    const {options,sequence}=fixture(settings);
    const outcome=await runJobAppAgent(job,profile,options);
    assert.equal(outcome.status,expected, outcome.message);
    assert.equal(sequence.includes('clicked'),clicked);
    assert.equal(sequence.filter(item=>item==='clicked').length,Number(clicked));
    assert.ok(!outcome.receipt);
  }
});

// Browser requests, including navigations to employer-format URLs, are fulfilled
// inside this fixture. No network connection or candidate data is used.
test('Chromium fixture fills the applicant contact, uploads a résumé and observes the employer receipt', {timeout:45000}, async t=>{
  const {chromium}=await import('playwright');
  const {existsSync}=await import('node:fs');
  const {mkdtemp,writeFile,rm}=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const binary=process.env.APPLYPILOT_TEST_CHROMIUM || chromium.executablePath();
  if(!existsSync(binary)){t.skip('Chromium is not installed in this test environment.');return;}
  const browser=await chromium.launch({executablePath:binary,headless:true});
  t.after(()=>browser.close());
  const dir=await mkdtemp(join(tmpdir(),'jobappagent-fixture-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const resume=join(dir,'fixture.pdf');
  await writeFile(resume,'%PDF-1.4\nowned test file');
  const observed=[];
  const html=`<form id="application"><label>Email address <input type="email" required></label>
    <label>Resume <input type="file" name="resume" required></label>
    <button type="submit">Submit application</button></form>
    <script>document.querySelector("form").addEventListener("submit",async ev=>{
      ev.preventDefault();
      await window.observe([document.querySelector("input[type=email]").value,document.querySelector("input[type=file]").files[0].name]);
      document.body.textContent='Thank you for applying.';
    });</script>`;
  const host={newContext:async opts=>{
    const context=await browser.newContext({...opts,serviceWorkers:'block'});
    await context.exposeFunction('observe',v=>observed.push(v));
    await context.route('**/*',route=>route.request().url()===formUrl
      ?route.fulfill({status:200,contentType:'text/html',body:html}):route.abort());
    return context;
  }};
  const result=await runJobAppAgent(job,{...profile,resume_path:resume},{
    browser:host,onPrepared:()=>observed.push('prepared'),beforeSubmit:()=>{observed.push('reserved');return true;}
  });
  assert.equal(result.status,'confirmed',JSON.stringify(result));
  assert.equal(result.receipt.text,'Thank you for applying.');
  assert.deepEqual(observed,['prepared','reserved',[profile.email,'fixture.pdf']]);
});
