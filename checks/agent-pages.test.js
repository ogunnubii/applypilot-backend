import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {JSDOM} from 'jsdom';

const source = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const hosts = [['assistant-page.html', 'assistant-client.js'], ['web/progress.html', 'web/progress.js']];

for (const [page, client] of hosts) {
  test(page + ' serves a distinct signed-in JobAppAgent page with shared receipts and isolated controls', async () => {
    const dom = new JSDOM(source(page), {url: 'https://example.test/assistant?view=jobappagent', runScripts: 'outside-only'});
    const win = dom.window;
    try {
      const hits = [];
      const state = {campaignEnabled: false, campaignConfirmed: 5, unattributed: 2,
        agents: ['og','pickle','jobappagent'].map((id, i) => ({id, enabled:true, attempted:4, held:0, confirmed:i, detail:''}))};
      win.fetch = async (url, init) => {
        const path = new URL(url,win.location.href).pathname;
        hits.push([path,init.method]);
        assert.equal(init.headers.Authorization,'Bearer test-session');
        if (path === '/api/agents/jobappagent' && init.method === 'PUT') {
          state.agents[2].enabled = JSON.parse(init.body).enabled;
        }
        return {ok:true,json:async()=>path==='/api/me'?{user:{email:'fixture@example.test'}}:state};
      };
      win.sessionStorage.setItem('applypilot-token','test-session');
      win.eval(source('web/agent-pages.js'));
      win.eval(source(client));
      await new Promise(resolve => setImmediate(resolve));
      const panel = win.document.querySelector('#agent-pages');
      const get = key => panel.querySelector('[data-agent-field="'+key+'"]');
      assert.deepEqual(hits,[['/api/me','GET'],['/api/agents/overview','GET']]);
      assert.equal(win.document.body.dataset.view,'jobappagent');
      assert.equal(panel.hidden,false);
      assert.deepEqual([...panel.querySelectorAll('nav a')].map(el=>el.getAttribute('href')), ['?view=og','?view=pickle','?view=jobappagent']);
      assert.equal(panel.querySelector('[aria-current=page]').dataset.agentId,'jobappagent');
      assert.equal(get('total').textContent,'5');
      assert.equal(get('others').textContent,'2');
      assert.equal(get('state').textContent,'Campaign paused');
      await get('toggle').onclick();
      assert.deepEqual(hits.slice(-2),[['/api/agents/jobappagent','PUT'],['/api/agents/overview','GET']]);
      assert.equal(get('toggle').textContent,'Enable JobAppAgent');
      state.campaignConfirmed = null;
      state.unattributed = null;
      state.agents[2].confirmed = null;
      await get('reload').onclick();
      assert.equal(get('total').textContent,'—');
      assert.equal(get('others').textContent,'—');
      assert.match(panel.querySelector('[aria-current=page]').getAttribute('aria-label'), /unavailable/);
    } finally { win.close(); }
  });
}
