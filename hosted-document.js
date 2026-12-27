import {employerPageIssue,sameApplication} from './local-policy.js';

export const HOSTED_DOCUMENT_TIMEOUT = 'The employer document did not render readable content during preparation.';

// Only for the first GET of a new employer posting. Deferred scripts can hold
// DOMContentLoaded after the employer document and its controls are readable.
export async function openHostedPosting(page, url, {postingUrl = url, recoveryAttempt = 0} = {}) {
 // A verified direct application route and its original job posting can hydrate
 // differently. Change entry only on the first durable preparation recovery.
 const target = recoveryAttempt === 1 && sameApplication(url, postingUrl) ? postingUrl : url;
 const response = await page.goto(target, {waitUntil:'commit', timeout:45000});
 await page.waitForTimeout(1200);
 const status = response?.status();
 const result = await readHostedDocument(page, {status, timeout:recoveryAttempt > 0 ? 60000 : 30000});
 // Tag only a temporary HTTP response to this exact initial GET. A later
 // status page or a submitted form must never authorize reopening the job.
 if (result.issue?.retryable && result.issue.code === status && sameApplication(response.url?.(), target)) {
  const header = response.headers()['retry-after']?.trim();
  const until = header && (/^\d+$/.test(header) ? Date.now() + Number(header) * 1000 : Date.parse(header));
  if (!header || (Number.isFinite(until) && until <= Date.parse('9999-12-31T23:59:59.999Z'))) {
   result.temporaryOpening = `The initial employer page returned HTTP ${status} before form preparation.` +
    (header ? ` Retry after ${new Date(until).toISOString()}.` : '');
  }
 }
 return result;
}

export function temporaryOpeningFailure(message) {
 const match = /^The initial employer page returned HTTP (500|502|503|504) before form preparation\.(?: Retry after (\S+)\.)?$/.exec(message || '');
 if (!match) return null;
 const retryAt = match[2] ? Date.parse(match[2]) : 0;
 return Number.isFinite(retryAt) ? {reason:`Temporary employer HTTP ${match[1]} before form preparation`, retryAt} : null;
}

export async function readHostedDocument(page, {status = 0, timeout = 20000} = {}) {
 const statusIssue = employerPageIssue({status});
 if (statusIssue) return {text: '', issue: statusIssue};

 // A navigation or client-rendered form can replace body while the page is open.
 // Wait for one useful snapshot in the same frame, without reloading or clicking.
 const handle = await page.waitForFunction(() => {
  const body = document.body;
  if (!body) return false;
  const text = body.innerText || '';
  const visible = element => element.getClientRects().length > 0 &&
   !['hidden', 'collapse'].includes(getComputedStyle(element).visibility);
  const hasControl = [...body.querySelectorAll('input,textarea,select')].some(visible);
  const opening = text.trim();
  const loading = !opening || /^loading(?: (?:application|form|page|job))?[.\s…]*$/i.test(opening);
  if (loading && !hasControl && ![...body.querySelectorAll('button,iframe,.g-recaptcha,.h-captcha')].some(visible)) return false;
  return {text, hasForm: !!body.querySelector('form') || hasControl};
 }, null, {timeout, polling: 250}).catch(error => {
  if (error.name === 'TimeoutError') throw new Error(HOSTED_DOCUMENT_TIMEOUT, {cause: error});
  throw error;
 });
 try {
  const {text, hasForm} = await handle.jsonValue();
  return {text, issue: employerPageIssue({status, text, hasForm})};
 } finally {
  await handle.dispose();
 }
}
