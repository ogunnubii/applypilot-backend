const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {JSDOM} = require('jsdom');

test('campaign controls show historical totals, handoffs, a continuous milestone and a separate finite stop', async () => {
  const dom = new JSDOM('<section></section>', {runScripts:'outside-only'});
  try {
    const {window} = dom, doc = window.document;
    window.eval(readFileSync('web/campaign-controls.js','utf8'));
    const campaign = {enabled:false}, calls = [];
    const api = async (route, method='GET') => {
      calls.push({route, method});
      if (route === '/campaign-ledger') return {lanes:[{lane:'test group',portal:13,email:12,total:25}]};
      return {items:[{employer:'Example',role:'Platform',outcome:'held',status:'Missing required answer',posting_url:'https://example.com/jobs/1'}]};
    };
    const box = doc.querySelector('section'), controls = window.ApplyPilotCampaignControls.mount(box,campaign,api);
    const start = doc.createElement('button'); controls.bind(start);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(controls.startOptions().submission_limit,null);
    assert.equal(controls.startOptions().ledger_lane,'test group');
    assert.equal(doc.querySelector('progress').value,25);
    assert.equal(doc.querySelector('progress').max,50);
    assert.match(controls.textContent,/13 portal-confirmed · 12 emailed/);
    assert.equal(controls.querySelector('a').href,'https://example.com/jobs/1');
    const toggle = controls.querySelector('[type=checkbox]');
    toggle.checked = false; toggle.onchange();
    assert.equal(start.disabled,true);
    const target = controls.querySelector('[type=number]'); target.value='30'; target.oninput();
    assert.equal(start.disabled,false);
    assert.equal(controls.startOptions().submission_limit,30);
    assert.deepEqual(calls.map(call=>call.method),['GET','GET']);
  } finally {dom.window.close();}
});
