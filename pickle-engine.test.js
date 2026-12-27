import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { pickleEmployers, pickleUpstream, runPicklePreview } from './pickle-engine.js';

test('pinned Pickle preview rejects unknown boards and non-search input before discovery', async () => {
  assert.equal(pickleUpstream.revision, '89a87dfcd4867b184532bb0bbb478a5ee07bfc9d');
  assert.ok(pickleEmployers.some(board => board.id === 'td'));
  await assert.rejects(runPicklePreview({ employer: 'https://example.com' }), { status: 400 });
  await assert.rejects(runPicklePreview({ employer: 'td', query: 'a@example.com' }), { status: 400 });
});

test('pristine upstream discovery produces bounded first-party listings using an offline HTTP fixture', () => {
  const suite = fileURLToPath(new URL('./pickle-engine/test_preview.py', import.meta.url));
  execFileSync('/usr/bin/python3', ['-I', '-B', suite], { stdio: 'pipe', timeout: 5000 });
});
