import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {chromium} from 'playwright';
import {readHostedDocument, HOSTED_DOCUMENT_TIMEOUT} from '../hosted-document.js';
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

const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || chromium.executablePath();

test('hosted document preparation reads the live frame without changing pages or submitting', {
 skip: !existsSync(executablePath) && 'Chromium is not installed',
}, async t => {
 const browser = await chromium.launch({headless:true, executablePath});
 t.after(() => browser.close());
 const page = await browser.newPage();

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
