import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {chromium} from 'playwright';
import {openHostedPosting, readHostedDocument, HOSTED_DOCUMENT_TIMEOUT,temporaryOpeningFailure} from '../hosted-document.js';
import {hostedFormState} from '../hosted-form-state.js';
import {transientPreparationFailure} from '../automatic-campaign.js';

// A sequence of document states models the same per-frame polls as Playwright.
// Run the actual readiness predicate with layout information for each state.
function documentFixture(states) {
 const calls = {polls:0, disposed:0};
 const page = {
  async waitForFunction(predicate, argument, options) {
   assert.equal(argument, null);
   assert.ok(options.timeout > 0 && options.polling > 0);
   for (const state of states) {
    calls.polls++;
    const body = state && {
     innerText:state.text || '',
     querySelector:selector => selector === 'form' && state.form,
     querySelectorAll:selectors => Object.entries(state.elements || {})
      .filter(([tag]) => selectors.split(',').includes(tag))
      .map(([,shown]) => ({getClientRects:() => shown ? [{}] : []})),
    };
    const result = runInNewContext('(' + predicate.toString() + ')()', {
     document:{body}, getComputedStyle:() => ({visibility:'visible'}),
    });
    if (result) return {jsonValue:async () => result, dispose:async () => {calls.disposed++;}};
   }
   throw Object.assign(new Error('document poll expired'), {name:'TimeoutError'});
  },
 };
 return {page,calls};
}

test('preparation waits through missing, blank and loading bodies then uses one rendered snapshot', async () => {
 const {page,calls} = documentFixture([null, {text:'  '}, {text:'Loading application…'}, {text:'Email address', form:true}]);
 assert.deepEqual(await readHostedDocument(page), {text:'Email address', issue:null});
 assert.deepEqual(calls, {polls:4, disposed:1});
});

test('textless visible inputs, embeds and challenges pass through to the normal form checks', async () => {
 for (const tag of ['input','iframe','.g-recaptcha','.h-captcha']) {
  const {page,calls} = documentFixture([{elements:{[tag]:false}}, {elements:{[tag]:true}}]);
  assert.deepEqual(await readHostedDocument(page), {text:'',issue:null});
  assert.equal(calls.polls, 2);
 }
});

test('status-identified errors stay parked and only an exhausted document read gets the recovery marker', async () => {
 const {page,calls} = documentFixture([null]);
 assert.equal((await readHostedDocument(page,{status:403})).issue.code,403);
 assert.equal(calls.polls,0);
 assert.equal((await readHostedDocument(documentFixture([{text:'503 Service Unavailable'}]).page)).issue.code,503);
 await assert.rejects(() => readHostedDocument(page,{timeout:250}), {message:HOSTED_DOCUMENT_TIMEOUT});
 assert.ok(transientPreparationFailure('Worker stopped: ' + HOSTED_DOCUMENT_TIMEOUT));
 const closed = new Error('Target closed');
 await assert.rejects(() => readHostedDocument({waitForFunction:async () => {throw closed;}}), error => error === closed);
 assert.equal(transientPreparationFailure('Worker stopped: locator.click: Timeout 15000ms exceeded.'),'');
});

test('the initial GET commits before readiness and preserves the employer response status', async () => {
 const url = 'https://employer.test/posting';
 for (const status of [200,403,503]) {
  const {page,calls} = documentFixture([null,{text:'Loading…'},{text:'Email address',form:true}]);
  const operations = [];
  page.goto = async (target, options) => {
   assert.equal(target, url);
   assert.equal(options.waitUntil, 'commit');
   assert.ok(options.timeout > 0);
   operations.push('GET');
   return {status:() => status};
  };
  page.waitForTimeout = async () => { operations.push('settle'); };
  const result = await openHostedPosting(page, url);
  assert.deepEqual(operations, ['GET','settle']);
  if (status === 200) {
   assert.deepEqual(result, {text:'Email address',issue:null});
   assert.equal(calls.polls, 3);
  } else {
   assert.equal(result.issue.code, status);
   assert.equal(calls.polls, 0);
  }
 }
});

const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || chromium.executablePath();

test('recovered GETs give the same employer job more render time and alternate its verified routes', async () => {
 const posting = 'https://jobs.ashbyhq.com/example/11111111-1111-4111-b111-111111111111';
 const entry = posting + '/application';
 for (const [attempt, candidate, expected] of [[0,posting,entry],[1,posting,posting],[2,posting,entry],[1,posting.replace('example','other'),entry]]) {
  const calls = [];
  const page = {
   goto:async (target, options) => {calls.push(target);assert.equal(options.waitUntil,'commit');return {status:()=>200};},
   waitForTimeout:async () => {},
   waitForFunction:async (_predicate,_argument,{timeout}) => {
    assert.equal(timeout,attempt ? 60000 : 30000);
    return {jsonValue:async()=>({text:'Application form',hasForm:true}),dispose:async()=>{}};
   },
  };
  assert.deepEqual(await openHostedPosting(page,entry,{postingUrl:candidate,recoveryAttempt:attempt}),{text:'Application form',issue:null});
  assert.deepEqual(calls,[expected]);
 }
});

test('only an initial temporary HTTP response from the same verified application schedules a retry', async () => {
 const url = 'https://jobs.lever.co/example/11111111-1111-4111-b111-111111111111';
 const later = 'Tue, 12 Jan 2027 10:00:00 GMT';
 for (const [status,target,header,eligible] of [
  [500,url,null,true],[502,url,null,true],[503,url,later,true],[504,url,'120',true],
  [503,url,'not a date',false],[503,url.replace('example','other'),null,false],
  [403,url,null,false],[429,url,null,false],[404,url,null,false],[410,url,null,false],
 ]) {
  const before = Date.now();
  const page = {
   goto:async () => ({status:()=>status,url:()=>target,headers:()=>({'retry-after':header})}),
   waitForTimeout:async () => {},
  };
  const opening = await openHostedPosting(page,url);
  assert.equal(opening.issue.code,status);
  const failure = temporaryOpeningFailure(opening.temporaryOpening);
  assert.equal(!!failure,eligible);
  if (header === later) assert.equal(failure.retryAt,Date.parse(later));
  if (header === '120') assert(failure.retryAt>=before+120000);
 }
});

test('hosted document preparation reads the live frame without changing pages or submitting', {
 skip: !existsSync(executablePath) && 'Chromium is not installed',
}, async t => {
 const browser = await chromium.launch({headless:true, executablePath});
 t.after(() => browser.close());
 const page = await browser.newPage();

 await t.test('a slow deferred script does not block inspection of an already rendered posting', async () => {
  const fixture = await browser.newPage();
  let releaseScript;
  const scriptGate = new Promise(resolve => { releaseScript = resolve; });
  let domReady = false;
  let requests = 0;
  await fixture.route('https://employer.test/**', async route => {
   if (route.request().url().endsWith('/favicon.ico')) return route.fulfill({status:204});
   if (route.request().url().endsWith('/deferred.js')) {
    await scriptGate;
    return route.fulfill({contentType:'application/javascript',body:''});
   }
   requests++;
   return route.fulfill({
    contentType:'text/html',
    body:'<head><script defer src="/deferred.js"></script></head><body><form><label>Email<input type="email"></label></form></body>',
   });
  });
  fixture.once('domcontentloaded', () => { domReady = true; });
  // Release the script even if the initial GET regresses to waiting for it.
  const deadline = setTimeout(releaseScript, 8000);
  try {
   const opening = await openHostedPosting(fixture, 'https://employer.test/posting');
   assert.equal(opening.issue, null);
   assert.match(opening.text, /Email/);
   assert.equal(domReady, false);
   assert.equal(requests, 1);
  } finally {
   releaseScript();
   clearTimeout(deadline);
   await fixture.waitForLoadState('domcontentloaded');
   await fixture.close();
  }
 });

 await t.test('a replaced body and a loading shell wait for the rendered form', async () => {
  await page.setContent('<body>Loading application…</body>');
  await page.evaluate(() => {
   document.body.remove();
   setTimeout(() => {
    document.documentElement.append(document.createElement('body'));
    document.body.innerText = 'Loading form…';
    setTimeout(() => {
     document.body.innerHTML = '<form><label>Email<input type="email"></label><button>Submit</button></form>';
     document.querySelector('form').onsubmit = event => {event.preventDefault(); window.submitCount++;};
    }, 100);
   }, 50);
   window.submitCount = 0;
  });
  const result = await readHostedDocument(page, {timeout:5000});
  assert.match(result.text, /Email/);
  assert.equal(result.issue, null);
  assert.equal(await page.evaluate(() => window.submitCount), 0);
 });

 await t.test('textless iframe and challenge markers reach the normal form checks', async () => {
  await page.setContent('<iframe title="challenge" srcdoc="<p>Challenge</p>"></iframe>');
  const result = await readHostedDocument(page, {timeout:3000});
  assert.equal(result.issue, null);
  assert.equal((await page.evaluate(hostedFormState)).captcha, true);
  assert.match((await readHostedDocument(page.frames()[1], {timeout:3000})).text, /Challenge/);
 });

 await t.test('blank success responses expire, while HTTP errors retain their outcome', async () => {
  await page.setContent('');
  assert.equal((await readHostedDocument(page, {status:403})).issue.code, 403);
  await assert.rejects(() => readHostedDocument(page, {status:200, timeout:300}), {message:HOSTED_DOCUMENT_TIMEOUT});
  assert.ok(transientPreparationFailure('Worker stopped: ' + HOSTED_DOCUMENT_TIMEOUT));
  assert.equal(transientPreparationFailure('Worker stopped: locator.click: Timeout 15000ms exceeded.'), '');
 });
});
