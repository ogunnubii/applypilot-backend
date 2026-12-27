import test from 'node:test';
import assert from 'node:assert/strict';
import { createPickleWorkspace } from './pickle-workspace.js';

const employer = 'td';
const query = 'DevOps';
const listing = { title:'Cloud Engineer', company:'TD', location:'Toronto', url:'https://example.org/jobs/123' };
function fixture(runSearch = async () => ({jobs:[listing]})) {
  let time = 1;
  let requests = 0;
  const imported = new Set();
  const workspace = createPickleWorkspace({
    employers:[{id:employer,name:'TD'}], upstream:{version:'test'}, clock:() => time,
    async search(input) { requests++; return runSearch(input); },
    addOpening(uid, job) {
      const key = uid + '/' + job.url;
      if (imported.has(key)) return { added:0, repeated:1 };
      imported.add(key);
      return { added:1, repeated:0 };
    }
  });
  return {workspace, imported, setTime(value) { time = value; }, requests:() => requests};
}
test('preview is read-only and import requires an exact result recently shown to this owner', async () => {
  const f = fixture();
  const data = {employer,query};
  const input = {...data, url:listing.url};
  await f.workspace.preview('one', data);
  await f.workspace.preview('one', data);
  assert.equal(f.requests(), 1);
  assert.equal(f.imported.size, 0);
  assert.throws(() => f.workspace.add('two',input), {status:409});
  assert.throws(() => f.workspace.add('one',{...input,url:listing.url+'/other'}), {status:409});
  assert.deepEqual(f.workspace.add('one',input), {added:1,repeated:0});
  assert.deepEqual(f.workspace.add('one',input), {added:0,repeated:1});
  f.setTime(16*60*1000);
  assert.throws(() => f.workspace.add('one',input), {status:409});
});
test('invalid criteria are rejected before searching and concurrent owner searches are bounded', async () => {
  let finish;
  const f = fixture(() => new Promise(resolve => { finish = resolve; }));
  await assert.rejects(f.workspace.preview('one',{employer:'other',query}), {status:400});
  await assert.rejects(f.workspace.preview('one',{employer,query:'a'.repeat(65)}), {status:400});
  const first = f.workspace.preview('one',{employer,query});
  await assert.rejects(f.workspace.preview('one',{employer,query:'Platform'}),{status:429});
  finish({jobs:[]});
  await first;
  assert.equal(f.requests(),1);
});
