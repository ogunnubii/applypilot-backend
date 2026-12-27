import {employerPageIssue} from './local-policy.js';

export const HOSTED_DOCUMENT_TIMEOUT = 'The employer document did not render readable content during preparation.';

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
