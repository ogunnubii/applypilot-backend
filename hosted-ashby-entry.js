import {sameApplication} from './local-policy.js';

// Ashby can render an Apply button inside a link as well as a dedicated
// Application tab. Open the tab only when it points to this exact posting.
export async function openAshbyApplicationTab(page, jobUrl) {
  const current = new URL(page.url());
  if (current.hostname !== 'jobs.ashbyhq.com' || !sameApplication(current.href, jobUrl)) return false;
  const postingPath = current.pathname.replace(/\/$/, '');
  if (!/^\/[^/]+\/[^/]+$/.test(postingPath)) return false;

  const tab = page.getByRole('tab', {name: 'Application', exact: true});
  if (await tab.count() !== 1) return false;
  const href = await tab.getAttribute('href');
  if (!href) return false;
  const destination = new URL(href, current);
  if (destination.pathname.replace(/\/$/, '') !== postingPath + '/application' ||
      !sameApplication(destination.href, jobUrl)) {
    throw new Error('The application tab points to a different posting. Review the employer link.');
  }

  await tab.click();
  await page.waitForURL(url => url.pathname.replace(/\/$/, '') === destination.pathname.replace(/\/$/, '') &&
    sameApplication(url.href, jobUrl), {timeout: 30000, waitUntil: 'commit'});
  return true;
}
