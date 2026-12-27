import assert from 'node:assert/strict';
import test from 'node:test';
import {openAshbyApplicationTab} from '../hosted-ashby-entry.js';

const posting = 'https://jobs.ashbyhq.com/example/engineering-123';
function example({url = posting, href = '/example/engineering-123/application', tabs = 1} = {}) {
  let address = url;
  let clicks = 0;
  const tab = {
    count: async () => tabs,
    getAttribute: async key => key === 'href' ? href : null,
    click: async () => { clicks++; address = new URL(href, address).href; }
  };
  return {
    url: () => address,
    clicks: () => clicks,
    getByRole(role, options) {
      assert.equal(role, 'tab');
      assert.deepEqual(options, {name: 'Application', exact: true});
      return tab;
    },
    waitForURL: async predicate => { assert.ok(predicate(new URL(address))); }
  };
}

test('opens the employer-provided Ashby tab, once, on the matching job', async () => {
  const page = example();
  assert.equal(await openAshbyApplicationTab(page, posting), true);
  assert.equal(await openAshbyApplicationTab(page, posting), false);
  assert.equal(page.clicks(), 1);
});

test('declines to navigate without a unique tab or outside Ashby', async () => {
  for (const page of [example({tabs: 0}), example({tabs: 2}), example({href: null}),
    example({url: 'https://jobs.lever.co/example/engineering-123'}), example({url: posting + '/thanks'})]) {
    assert.equal(await openAshbyApplicationTab(page, posting), false);
    assert.equal(page.clicks(), 0);
  }
});

test('refuses a tab that targets another job, site, or confirmation page', async () => {
  for (const href of ['/example/another-job/application', 'https://other.test/example/engineering-123/application', posting + '/thanks']) {
    const page = example({href});
    await assert.rejects(openAshbyApplicationTab(page, posting), /different posting/);
    assert.equal(page.clicks(), 0);
  }
});
