// Upstream JobAppAgent v3.8.26 (MIT), commit 24b4d16aa97244e14299dfac7fc3ccf9ee4a5ca0.
// Its ATS module supplies browser probes and blockers. ApplyPilot hosts the browser,
// provides verified applicant facts and owns the durable reservation and receipt ledger.
import {buildSubmitProbePlan, detectAbsoluteBlockers, detectConfirmation} from './vendor/jobappagent/submit-adapters.mjs';
import {hostedFormState} from './hosted-form-state.js';
import {hostedFieldAnswer, hostedFieldKind, hostedOptionChoice, protectedHostedQuestion} from './hosted-form.js';
import {fillHostedText} from './hosted-input.js';
import {declineLeverCookies} from './hosted-submission.js';
import {applicationLimit} from './employer-limits.js';
import {applicantWritingRequired, jobRequiresApplicantWriting, pageRequiresApplicantWriting} from './applicant-writing.js';
import {sameApplication, receipt, savedAnswer, submissionDeclaration} from './local-policy.js';

const FINAL_LABEL = /^(?:submit(?: (?:my |your )?application)?|send application|complete application)$/i;
const EXISTING = /\b(?:already (?:applied|submitted an application)|previously applied)\b/i;
const NEGATIVE = /\b(?:couldn['’]t submit|could not submit|unable to submit|failed to submit|not (?:been )?(?:received|submitted)|flagged as possible spam)\b/i;
const hold = message => ({status: 'held', message});
const uncertain = message => ({status: 'uncertain', message});
const retryable = message => ({status: 'retryable', message});

export function jobAppAgentFormUrl(raw) {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    const parts = url.pathname.split('/').filter(Boolean);
    const board = decodeURIComponent(parts[0] || '');
    if (!/^[\p{L}\p{N}][\p{L}\p{N} ._-]*$/u.test(board)) return null;
    if (['boards.greenhouse.io', 'job-boards.greenhouse.io'].includes(url.hostname)) {
      if (parts.length !== 3 || parts[1] !== 'jobs' || !/^\d+$/.test(parts[2])) return null;
    } else {
      const suffix = url.hostname === 'jobs.ashbyhq.com' ? 'application' :
        ['jobs.lever.co', 'jobs.eu.lever.co'].includes(url.hostname) ? 'apply' : null;
      if (!suffix || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(parts[1] || '') ||
          parts.length > 3 || (parts[2] && parts[2] !== suffix)) return null;
      url.pathname = '/' + [parts[0], parts[1], suffix].join('/');
    }
    url.hash = '';
    return url.href;
  } catch { return null; }
}

function identityMatches(url, job) {
  return sameApplication(url, job.url);
}

// A matched selector or URL alone is deliberately insufficient for the campaign count.
export function jobAppAgentReceipt({job, url, text, finalPresent, formPresent, earlierReceipt, reserved}) {
  if (!reserved || earlierReceipt || finalPresent || formPresent || !identityMatches(url, job) || EXISTING.test(text) || NEGATIVE.test(text)) return null;
  const evidence = receipt(text);
  if (!evidence) return null;
  const upstream = detectConfirmation({pageUrl:url, pageText:text});
  // Account for actual confirmation wording outside the upstream generic pattern.
  const alternate = /^(?:your application (?:was |has been )?(?:successfully )?received|we wanted to let you know we received your application|thanks for applying)/i;
  if (!upstream.confirmed && !alternate.test(evidence)) return null;
  return {url, text:evidence, observedAt:new Date().toISOString()};
}

async function probe(page, plan) {
  const state = await page.evaluate(hostedFormState);
  const text = await page.locator('body').innerText();
  const challenge = await page.locator([...plan.blockerSelectors, 'iframe[src*="challenges.cloudflare.com"]', '.cf-turnstile'].map(s => s + ':visible').join(',')).count();
  // Upstream's field classifier takes the live question/visible challenge scope;
  // a privacy link or a recruiting FAQ in an unrelated footer is not a form question.
  const result = detectAbsoluteBlockers({pageUrl:page.url(), visibleTexts:state.questions, matchedBlockerSelectors:challenge ? ['active challenge'] : []});
  let blocker = result.blockers.join(', ');
  if (state.signIn || state.captcha || /\b(?:verify (?:you are|you're) human|confirm you are not a robot)\b/i.test(text)) blocker ||= 'employer verification';
  if (applicantWritingRequired(text)) blocker ||= 'employer requires applicant-written answers';
  if (submissionDeclaration(text)) blocker ||= 'employer declaration';
  if (applicationLimit(text) || NEGATIVE.test(text)) blocker ||= 'employer refused or limited applications';
  if (EXISTING.test(text)) blocker ||= 'an earlier application already exists';
  return {state, text, blocker};
}

async function submitButton(page, plan) {
  const eligible = page.locator(plan.submitSelectors.join(',')).and(page.getByRole('button', {name:FINAL_LABEL})).filter({visible:true});
  return await eligible.count() === 1 ? eligible : null;
}

async function prepareFromProfile(page, profile, job) {
  const answers = JSON.parse(profile.answers_json || '{}');
  const controls = page.locator('input:visible:not([type=file]), textarea:visible, select:visible');
  for (const control of await controls.all()) {
    if (!identityMatches(page.url(), job)) return {identityChanged:true};
    const field = await control.evaluate(hostedFormState);
    if (field.ambiguous || field.contextRequired || !await control.isEditable() || await control.inputValue()) continue;
    const options = await control.evaluate(el => el.tagName === 'SELECT' ? Array.from(el.options, (o,index) => ({index,label:o.textContent.trim(),disabled:o.disabled,value:o.value})) : null);
    if (options) {
      const choice = hostedOptionChoice(field, options, profile, answers);
      if (choice) await control.selectOption({index:choice.index});
      continue;
    }
    const selected = hostedFieldAnswer(field, profile, answers);
    if (selected) await fillHostedText(control, selected.answer, {kind:selected.kind});
    else if (field.required && !hostedFieldKind(field) && !protectedHostedQuestion([field.label,field.description,field.name].join(' ')) && ['text','textarea'].includes(field.type)) {
      const exact = savedAnswer(field.label, answers);
      if (exact) await fillHostedText(control, exact);
    }
  }
  // Only explicitly labelled resume fields can receive the private document.
  const files = page.locator('input[type=file]:enabled');
  const matches = [];
  for (const file of await files.all()) {
    const field = await file.evaluate(hostedFormState);
    const label = [field.label,field.id,field.name].join(' ');
    if (/(?:\br[eé]sum[eé]\b|\bcv\b)/i.test(label) && !/cover.?letter|portfolio/i.test(label)) matches.push(file);
  }
  if (matches.length === 1 && identityMatches(page.url(), job) && !await matches[0].evaluate(e=>e.files.length)) await matches[0].setInputFiles(profile.resume_path);
  return {};
}

function preparationIssue(result) {
  if (result?.applicantWritingRequired) return 'Employer requires applicant-written answers.';
  if (result?.identityChanged || result?.withdrawn) return 'The job or permission changed during preparation.';
  if (result?.uploadIssue) return result.uploadIssue;
  if (result?.check?.captcha || result?.check?.signIn) return 'Employer verification or sign-in requires attention.';
  if (result?.check?.pending) return 'The employer is still validating the form.';
  if (result?.check?.missing?.length) return 'Unanswered employer question: ' + result.check.missing[0];
  if (result?.unknown?.length) return 'Unanswered employer question: ' + result.unknown[0];
  return '';
}

export async function runJobAppAgent(job, profile, {browser, beforeSubmit, onPrepared, signal, prepareFields = prepareFromProfile} = {}) {
  const url = jobAppAgentFormUrl(job?.url);
  if (!url) return hold('JobAppAgent supports direct Greenhouse, Ashby and Lever job forms.');
  if (!profile?.consent || !profile.email || !profile.resume_path || !job?.company || !job?.title) return hold('The role or consented applicant profile is incomplete.');
  if ((profile.id && job.applicant_id && profile.id !== job.applicant_id) || (profile.user_id && job.user_id && profile.user_id !== job.user_id)) return hold('Role and applicant ownership did not match.');
  if (jobRequiresApplicantWriting(job)) return hold('Employer requires applicant-written answers.');
  if (typeof beforeSubmit !== 'function') return hold('Submission tracking is unavailable.');
  const plan = buildSubmitProbePlan(url);
  let context, reservationStarted = false, phase = 'loading';
  const abort = () => { if (context) void context.close().catch(()=>{}); };
  const assertActive = () => { if (signal?.aborted) throw new Error('Stopped'); };
  try {
    assertActive();
    signal?.addEventListener('abort', abort, {once:true});
    context = await browser.newContext({acceptDownloads:false, locale:'en-CA', viewport:{width:1100,height:800}});
    assertActive();
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const nav = await page.goto(url, {waitUntil:'domcontentloaded', timeout:30000});
    if (nav?.status() === 429 || nav?.status() >= 500) return retryable('Employer form temporarily unavailable before submission.');
    if (nav?.status() >= 400 || !identityMatches(page.url(), job)) return hold('Employer form is closed, restricted, or redirected to another job.');
    await declineLeverCookies(page);
    const body = page.locator('body');
    const wait = ms => page.waitForTimeout(ms);
    // React boards frequently paint an empty shell before rendering the form.
    const formInputs = page.locator('input[type=email]:visible, input[name=email]:visible, input[autocomplete=email]:visible, input[type=file], input[type=text]:visible');
    for (let i=0; i<30 && !await formInputs.count(); i++) {
      const scan = await probe(page, plan);
      if (scan.blocker || receipt(scan.text)) return hold(scan.blocker || 'A receipt was visible before submission.');
      await wait(300);
    }
    if (!await formInputs.count()) return retryable('Employer form did not finish loading before submission.');
    phase = 'preparing';
    const scan = await probe(page, plan);
    if (scan.blocker || receipt(scan.text)) return hold(scan.blocker || 'A receipt was visible before submission.');
    if (!identityMatches(page.url(), job)) return hold('Employer changed the job during form loading.');
    const issue = preparationIssue(await prepareFields(page, profile, job, wait, () => pageRequiresApplicantWriting(page)));
    if (issue) return hold(issue);
    let button = await submitButton(page, plan);
    if (!button) return hold('No unique final application Submit button was visible.');
    const readiness = async () => {
      if (!identityMatches(page.url(),job)) return 'Employer changed the job before submission.';
      const state = await probe(page, plan);
      if (state.blocker || state.state.missing.length || state.state.pending || receipt(state.text)) return state.blocker || state.state.missing[0] || 'The employer form is not ready.';
      const verifiedContact = await page.locator('input[type=email]:visible, input[autocomplete=email]:visible,input[name=email i]:visible').evaluateAll((els,email) => els.some(el => el.value.trim().toLowerCase() === email.trim().toLowerCase()), profile.email);
      if (!verifiedContact) return 'The employer form did not retain the verified applicant email.';
      if (!await button.isEnabled()) return 'The employer did not enable Submit.';
      return '';
    };
    // Validate after scrolling as well; it can cause deferred fields to mount.
    const initial = await readiness();
    if (initial) return hold(initial);
    await button.click({trial:true, timeout:5000});
    for (let i = 0; i < 4; i++) {
      await wait(500);
      const reason = await readiness();
      if (reason) return hold(reason);
    }
    assertActive();
    await onPrepared?.();
    assertActive();
    reservationStarted = true;
    if (await beforeSubmit() !== true) { reservationStarted = false; return hold('The campaign declined the final submission reservation.'); }
    assertActive();
    if (!identityMatches(page.url(),job) || await readiness()) return uncertain('The form changed after reservation. Check the employer before another attempt.');
    await button.click({timeout:10000});
    for (let i=0; i<30; i++) {
      await wait(500);
      assertActive();
      if (!identityMatches(page.url(),job)) return uncertain('Submission redirected away from this role before confirmation.');
      const text = await body.innerText();
      button = await submitButton(page, plan);
      const formPresent = await page.locator('form:visible,[role=form]:visible,.ashby-application-form-container:visible')
        .filter({has:page.locator('input[type=email]:visible, input[autocomplete=email]:visible, input[name=email i]:visible, input[type=file], textarea:visible')}).count() > 0;
      const evidence = jobAppAgentReceipt({job,url:page.url(),text,finalPresent:!!button,formPresent,earlierReceipt:false,reserved:true});
      if (evidence) return {status:'confirmed',receipt:evidence,message:'Employer confirmed the JobAppAgent submission.'};
      if ((await probe(page, plan)).blocker) break;
    }
    return uncertain('Submit was attempted once. Awaiting an employer receipt.');
  } catch {
    if (reservationStarted) return uncertain('The submission reservation exists. Check for an employer receipt before any retry.');
    return phase === 'loading' && !signal?.aborted ? retryable('Browser or employer form failed to load before submission.') : hold('Form preparation stopped before submission.');
  } finally {
    signal?.removeEventListener('abort', abort);
    if (context) await context.close().catch(()=>{});
  }
}
