const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');

const context = {};
runInNewContext(readFileSync(require.resolve('../extension/policy.js'), 'utf8'), context);
const { receipt } = context.ApplyPilotPolicy;
const acknowledgment = 'We wanted to let you know we received your application, and we are delighted that you would consider joining our team.';
const panel = `Software Engineer – Infrastructure Security\nSuccess\nThank you for your interest in WorkOS! ${acknowledgment} Our team will review your application and will be in touch.`;

test('preserves the employer sentence from WorkOS’s success panel or captured evidence', () => {
  for (const text of [panel, acknowledgment, `Browser extension observed: ${acknowledgment}`]) {
    assert.equal(receipt(text), acknowledgment);
  }
});

test('does not credit pending, failed, contradictory, or hypothetical submissions', () => {
  for (const text of [`${panel} Your application is pending.`, `${panel} Your application has not been submitted.`, `${panel} We did not receive your application.`, `If successful, the page will say:\n${acknowledgment}`, `“${acknowledgment}”`, acknowledgment.replace('we received', 'we may receive')]) {
    assert.equal(receipt(text), '', text);
  }
});

test('ignores generic thanks and preserves previously supported receipts', () => {
  assert.equal(receipt('Success\nThank you for your interest in WorkOS!'), '');
  for (const text of ['Your application has been received.', 'Thank you for applying!', 'Your application was sent to ExampleCo.']) {
    assert.equal(receipt(text), text);
  }
});
