# ApplyPilot

**Windows PC:** see [WINDOWS.md](WINDOWS.md). Double-click `ApplyPilot.cmd`, load the `extension` folder, and use the dashboard Start/Stop switch.

## Continuous applications

Open **Settings → Automatic applications**. Choose your saved applicant profile, resume and execution mode. Under **Import application history**, select your private tracker CSV and the group whose progress you want to carry forward. Imported evidence and handoffs stay in the application database.

1. Use **Start worldwide job discovery** to scan the supported sources with your saved roles and geographic eligibility. **Preview eligible jobs** shows the next matches and why other saved openings were skipped.
2. Select **Run until I stop it** and start automatic applications. The worker continues through fresh batches and checks for new openings as they arrive. The progress bar shows the next milestone. For a fixed campaign, clear the checkbox and enter a total that includes the imported history.
3. **Finish on your computer** lists openings that need a required answer, a verification step or a receipt check. The job link reopens the posting. A live takeover or a saved employer draft can preserve form entries when the employer supports it.
4. Use **Stop automatic applications** to pause new attempts. ApplyPilot can still record a confirmation for a submission already sent. A missing receipt holds that opening against a repeat.

Portal receipts and applications sent by email have separate counts. An uncertain click or a bounced email adds zero to the completed total. Qualified jobs are ordered using saved workplace and contract preferences, strength of fit, and comparable published CAD pay. The search covers supported employer boards and imported openings. Employers that require an account, human verification, or an unsaved answer may need your input.

The worker, tracker, ranking, and saved-answer flow run without a ChatGPT subscription or model key. Optional AI features have separate provider settings. Hosted runs need the service and its persistent data volume online. Browser-mode runs need the connected Chrome or Edge profile and ApplyPilot helper online. See [employer email setup](docs/employer-email.md) for verified email application instructions.

## LinkedIn Easy Apply, Indeed Apply and direct employer sites (helper 0.7.0)

ApplyPilot can apply to LinkedIn Easy Apply and Indeed Apply jobs in the applicant's
own signed-in Chrome/Edge profile, alongside direct employer applications through the
existing Greenhouse, Lever, Ashby, Workday, SmartRecruiters, Workable, BambooHR and
Recruitee adapters. Add a job by its board link (`linkedin.com/jobs/view/<id>` or
`indeed.com/viewjob?jk=<key>`); it is stored by the board's own job id, so tracking
parameters and country subdomains never create a second job. Search-result pages are
not accepted. Job boards are not scraped; discovery of direct employer jobs continues
to use the existing employer boards and job funnel.

- **Local browser only.** The hosted worker, hosted campaigns and hosted single-job
  mode never open LinkedIn or Indeed. No board credentials reach the backend.
- **Posting check first.** Before any form is opened the extension reads the bound job
  page (title, company, location, workplace type, description, posted pay, posting age,
  applicant count, recruiting badges) and the server assesses it deterministically:
  Cloud/DevOps/SRE/Platform title; listed as Remote (hybrid, on-site or unknown are
  skipped); the enabled structured scope must explicitly allow working from the saved
  location (Thornhill is recognized as York Region, Ontario). "Remote" alone is not
  treated as worldwide or as Canada, and a "work from anywhere" benefit is not
  worldwide eligibility. With `allowEmploymentFallback:false` a Canadian engagement
  needs explicit B2B/C2C/incorporated evidence. An optional scope field
  `minimumAnnualCAD` (for example 60000) rejects only known CAD pay whose annual
  maximum is below it; unknown or non-CAD pay is recorded as unknown and never
  converted. With `foreignSponsorship: true`, a role outside Canada qualifies only when
  its posting explicitly offers visa sponsorship for its single named country, in one
  of the scope's `foreignWorkplaces` (default `["remote"]`; add `"hybrid"`/`"on-site"`
  for relocation). Authorization and sponsorship questions for such roles are answered
  only from the saved facts *Work authorization - outside Canada* and *Visa sponsorship
  required - outside Canada*. External "Apply on company site" jobs are blocked with a request for the
  direct employer link.
- **Ranking.** Eligible checked postings are ordered by known pay (compared within one
  currency; unknown pay after known pay), then the existing role-fit score, then
  hiring-speed signals that cite their page text (posting age, applicant count,
  "Actively recruiting"/"Urgently hiring"/multiple openings). These are ordering
  points, never interview or hiring probabilities.
- **Answers.** Saved profile facts and exact saved answers only. For LinkedIn and Indeed
  jobs the packet disables AI assistance and the answer, research and drafting paths
  return "save your answer" instead of generating one. Unknown required answers become
  recorded blockers; other eligible jobs continue. An already-selected board resume is
  reused instead of uploading another copy.
- **Submission.** Automatic final Submit still requires the explicit automatic-submission
  opt-in and the same durable reservation (`autonomous_attempts`), plus a fresh (≤24 h)
  eligible posting check for this job. One attempt per job; uncertain outcomes are never
  retried. LinkedIn's final review page is accepted only after this run verified every
  earlier step. Only a fresh confirmation for this job counts: LinkedIn must name the
  same employer ("Your application was sent to <company>"); Indeed's receipt must appear
  in the bound Indeed Apply tab beside the job's title or company. An existing "Applied"
  state blocks the job for review.
- **Indeed Apply continuation.** smartapply.indeed.com does not identify the job, so it
  is accepted only in the tab the bound Indeed job opened right after the extension's
  own Apply click, and never if its `jk` names another job.
- **Limits and verification.** CAPTCHA, sign-in, MFA and "verify you are human" pages
  stop for the applicant; nothing is bypassed. A board-reported application limit pauses
  that board for 12 hours while other boards continue. Automatic openings on each board
  are spaced at least 2 minutes apart and capped at 25 per rolling 24 hours.
- **Attribution and duplicates.** Each job records how it was found (`foundVia`:
  `direct-discovery`, `job-funnel`, `linkedin`, `indeed`). `/api/operations` adds
  `bySource` counts (`direct`, `linkedin`, `indeed`), so direct employer confirmations
  are reported separately. The existing repeat guard blocks the same employer role across
  sources (for example a LinkedIn posting and the employer's Greenhouse requisition).

- **Submission summaries by email.** Settings → enter an address (for example your own
  inbox) to receive one email for each application confirmed after you saved it, for
  direct employer sites and LinkedIn/Indeed alike. It contains job facts only: role,
  company, job link, where it was applied and found, location, posted pay, eligibility
  reason, hiring signals, the applicant profile name and email, submission time and the
  employer's confirmation text. It never includes saved answers, phone, resume or form
  contents, and uncertain or unconfirmed outcomes are not reported as submitted.
  Delivery uses the existing Resend outbox (`RESEND_API_KEY`, `BLOCKER_EMAIL_FROM`,
  HTTPS `PUBLIC_ORIGIN`) with one email per job and address and idempotent retries.
  API: `PUT /api/notifications {"submissionEmail":"you@example.com"}` (empty string turns it off).

Fixture checks: `checks/native-board.test.js`, `checks/native-easy-apply.test.cjs`,
`checks/native-background.test.cjs` and `checks/native-board-api.test.js`. They use
synthetic jsdom pages, fixture Chrome APIs and an isolated SQLite database; no job
board or employer is contacted and no application is sent. Live LinkedIn/Indeed markup
changes frequently; selectors and receipts need supervised validation before relying
on unattended runs.

## Required cover letters (helper 0.6.37)

When an active application requires a clearly identified cover letter, ApplyPilot
prepares a short letter naming the saved role and company, using verbatim relevant
sentences from the applicant's saved Professional background or confirmed experience
entries. No model or external provider is used, and job requirements never become
applicant claims. Optional letters are left empty. If professional facts, role
identity or space are insufficient, the form asks for the missing information or
the applicant's own letter.

Chrome and hosted preparation support required text boxes and PDF/DOCX upload
fields, choose an accepted format, and preserve populated fields and existing
application-specific letters. A resume is never substituted for a cover letter.
Unsupported upload formats and ambiguous combined resume/letter fields require
manual handling. PDF generation uses the installed Playwright Chromium;
DOCX generation does not need a browser.

Letters remain scoped to their owner, applicant and job. Review the saved text
under **Review cover letter** in the application card and edit the employer form
before submitting. Changes to profile facts, confirmed experience or role context
mark previews stale and trigger fresh preparation for empty fields. Existing
employer-form edits remain untouched. Cover-letter preparation never queues a
paused application or authorizes submission; an application with a prepared
letter requires the applicant's final review and manual Submit click, including
when an automatic campaign was already enabled.

`npm test` includes service, document extraction and isolated API checks.
`node checks/cover-letter-browser-smoke.cjs` runs 20 fully intercepted
Chrome/hosted scenarios; optionally set `TEST_BROWSER_PATH` to Chrome or Edge.
No real employer application is sent by these checks.

ApplyPilot keeps the existing Node 24 API, SQLite database, discovery service, Playwright worker, dashboard and Manifest V3 extension. Applications use saved applicant facts and exact approved answers. The form worker no longer generates application answers with an AI model; the existing advisory chat remains separate.

## Guarded autonomous applications

Automatic submission is off by default. In Applications, choose **Enable automatic submission** explicitly for the selected job workflow. The authorization panel identifies the saved applicant profile, resume and approved answers shared with the listed employer application forms. Batch mode can use this opt-in; starting/resetting a batch returns to manual submission. Discovery and automatic preparation alone do not authorize submission.

The optional **Continue with other eligible jobs when a form needs my input** setting continues to untouched eligible jobs when required answers, employer declarations, CAPTCHA, sign-in or unsupported forms block an application before submission. Blocked jobs remain visible for review. In hosted mode their pre-submit browser sessions are closed to free capacity; answer corrections can be saved and preparation requested again. Without this option the selected blocked job remains selected. A possible submission without a recognized receipt always stops the selected workflow for review and cannot be automatically retried.

The cloud worker honors the profile's execution mode; choosing a Windows browser does not silently transfer applications to a cloud browser. The current extension supports the same explicit guarded final-submit authorization. Neither workflow guesses missing factual answers, accepts protected declarations, or solves verification challenges.

Each automatic attempt is durably reserved before its single Submit click. Applicant consent, current authorization, active batch, application eligibility, employer limits and previous attempt evidence are rechecked before reservation. Only a new recognized receipt for the same employer job counts as Submitted. Filled/prepared pages and clicks without a receipt do not count as successful applications. This is bounded automation for supported forms, not a guarantee that every employer application can be completed unattended.

Older sections below describe the manual-submit default. An explicit autonomous opt-in is the only exception to those final-submit stops.

## Windows quick start

1. Install Node.js 24 or newer (including npm).
2. Extract or clone this repository, open PowerShell in its directory, and run `./start-local.ps1 -Install`. The script creates a private `.env.local` with random session and registration secrets, starts the API and discovery on localhost:8080, and binds only to 127.0.0.1. It does not launch a separate automation browser.
3. Open **http://localhost:8080/setup** (or the port you chose with `-Port`, e.g. `./start-local.ps1 start -Port 8088`) in your normal Chrome or Edge profile. Use the registration code printed on the first run (also stored in `.env.local`) to create an account, or sign in. Save your truthful profile and PDF/DOCX resume. Choose **My Windows browser**.
4. Add real direct application links, or create a discovery search. PDF role extraction needs the existing Poppler `pdftotext` utility; if unavailable, the resume is still stored and attachable, and you can create a search manually.
5. Load `extension/` as an unpacked extension in `chrome://extensions` or `edge://extensions` with Developer mode enabled. Choose **This PC (localhost)** in its popup and set the local port (default 8080). Keep the dashboard signed in and open.
6. Review jobs in the dashboard. **Start routine applications** prepares jobs explicitly queued by searches with **Automatically prepare strong matches** enabled. Review-only Found jobs stay closed until you choose **Prepare automatically** for that job. ApplyPilot fills supported steps and stops at the employer's final Submit control. You review the form and click Submit yourself. **Stop automation** stops subsequent preparation.

Your ordinary browser profile supplies its existing site logins. Cookies and passwords are not copied to the backend. Install in each browser profile you intend to use; Chrome and Edge maintain separate extension state.

After Windows/browser restart, rerun the script, reopen the dashboard and sign in if necessary. Reopen blocked applications from the extension; restored tabs are rebound only when their job URL is unambiguous. Automation is stopped on browser startup so uncertain applications can be reviewed. Saved queue items and submission intent remain durable. OS-level automatic startup is not installed.

## What changed

- Persistent local extension records replace session-only bindings. Records contain job IDs, URLs, tab bindings, queue state and submission intent, not cached resumes, applicant answers or bearer tokens.
- Browser ownership on the server prevents a second browser installation from claiming the same local application. Claims use conditional updates; local jobs never automatically fall back to cloud execution.
- Local queues continue after a blocked form. The blocked tab stays available for human action. A 90-second nonresponsive-tab watchdog advances the queue; network/authentication failures stop it with an error. Periodic automation opens only jobs explicitly queued by an automatic search. Review-only Found jobs stay closed unless you choose **Prepare automatically** for that job.
- A shared allowlist adds Ashby, SmartRecruiters, Workable, BambooHR and Recruitee to Greenhouse, Lever and Workday. Native controls plus exact-answer ARIA dropdowns, radios and checkboxes are supported. Embedded forms, SSO/redirects that lose job identity, and ambiguous pages still stop for review.
- Native inputs, selects, radios, routine custom controls and identified resume uploads use profile facts or exact saved answers. Safe Next/Continue/Review steps can advance automatically, with a 15-step bound. Unknown mandatory facts are not inferred. ApplyPilot never clicks the final Submit control.
- CAPTCHA, MFA/passwords, payment fields, required sensitive questions and legal attestations require direct user interaction. Static privacy or legal footer text no longer blocks unrelated routine fields.
- The applicant's final Submit click writes durable intent on the PC and server before the click is replayed. A recognized new employer receipt associated with the same job is required for Submitted status. A click without a recognized receipt remains uncertain, and resubmission is prohibited.
- Missing answers can be saved just for a job or explicitly remembered for the applicant. Exact question matching avoids transferring facts between applicants or guessing related answers.
- The dashboard shows Found, Applying, Submitted, Blocked, Interview, Rejected and Offer with distinct colors and filters. Interview/Rejected/Offer are user-recorded employer outcomes, not inferred from email.
- Cloud startup requeues only interrupted pre-submit work. Interrupted submission stays blocked. Ready-to-submit cloud sessions are kept for up to 12 hours. When all three live slots are waiting for the applicant's final Submit click, new preparation pauses instead of closing a filled form.
- Existing normalized-URL uniqueness and event logging remain. Completed employer outcomes and local ownership are protected during duplicate migration.

## Hosted discovery + local Windows execution

Back up your persistent database/resume volume and deploy the updated backend and dashboard together. Run `./package-extension.ps1` on Windows before publishing `web/` so its extension download contains the updated build. Retain your existing SESSION_SECRET, REGISTRATION_CODE, PUBLIC_ORIGIN, SERVICE_ORIGIN, DATABASE_PATH and UPLOAD_DIR. Run one API/worker service replica on the shared persistent disk; distributed workers are not supported.

Use the backend's `/setup` page to choose **My Windows browser** for the applicant. Existing applicants default to Cloud to preserve their current behavior. The cloud worker skips queued jobs for Local applicants; hosted discovery continues to save or queue them. Select **Hosted ApplyPilot** in the extension and leave the signed-in Netlify dashboard open. The extension is configured for this repository's existing Netlify and Railway URLs.

The extension and updated backend must be rolled out together: local endpoints now require a per-installation device ID. Legacy local sessions without an intent marker are treated as uncertain on upgrade. Lost/uninstalled browser profiles are not automatically granted a replacement claim; review the employer receipt and use manual confirmation. No cookies, unsaved cloud form edits or CAPTCHA state transfer from cloud to PC.

For a different hosting domain or localhost port, edit the extension environment constants and manifest permissions before loading. Avoid changing servers within a browser profile that already has tracked records; use another profile.

To run the cloud worker locally, use the existing `npm start` with a configured environment and installed Playwright Chromium. Local-only startup does not need a Playwright browser download. The existing Docker/Railway deployment path is retained.

## Verification

`npm ci` then `npm test` runs API/ownership/duplicate tests, restart recovery, exact-answer policy tests, extension background lifecycle/queue tests, DOM form fixtures and the dashboard fixture.

Optional real browser smoke test:
```powershell
$env:TEST_BROWSER_PATH = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
node checks/browser-smoke.cjs
```
Without TEST_BROWSER_PATH it uses Playwright's installed Chromium. All employer navigation in this test is intercepted with a synthetic page; no real applications are sent. The smoke test exercises real form events, two steps, PDF attachment, final-submit interception, durable intent, and receipt detection after the test's trusted click.

The implemented checks do not establish reliability on every live ATS variant. Installed-extension integration, real login/SSO flows and employer-specific receipts still need supervised validation. No production deployment, real job application, paid API call, or migration of the user's live database is part of these tests.

## Data and limitations

Keep `.env*`, resumes and SQLite data private. Back up `data/` using SQLite-safe backup procedures. A standard browser does not run while Windows is off, and the extension needs the authenticated dashboard to sync. Session tokens are not persisted by the extension; session expiry requires sign-in.

Discovery uses Greenhouse, Lever, and Ashby employer boards plus public job feeds. Infrastructure, reliability, cloud, systems, and support searches also scan a curated set of relevant public employer boards. Comparable roles are saved for review; only strong role-family matches in compatible locations are auto-queued. Additional ATS allowlisting is for application handling, not new vendor discovery integrations. Closed or unfamiliar forms and unrecognized receipts require manual review. Only known direct job URL aliases are collapsed; cross-postings with different employer IDs may still require duplicate review.

The extension operates on permitted top-level employer pages only. Custom widgets, nested frames, native passkeys and OS dialogs may require manual completion. The backend does not cryptographically verify employer receipts; it records authenticated extension observations or explicit applicant verification, together with event history.

Chrome restricts remote debugging of its default profile. The extension is the supported normal-profile path rather than attempting to attach Playwright to the user's default data directory: https://developer.chrome.com/blog/remote-debugging-port

## Blocker notifications
Users can enable blocker emails in Applications. Set RESEND_API_KEY and BLOCKER_EMAIL_FROM to a verified sender in the backend hosting variables; PUBLIC_ORIGIN must be the HTTPS website origin. Delivery remains inactive and the dashboard says so until configured. Emails contain the job title, employer, broad blocker category and an authenticated dashboard link, never resumes or application answers. The durable outbox suppresses unchanged blockers and retries transient errors with a stable provider idempotency key for up to 23 hours. Beyond that, uncertain delivery requires operator review. Run a single API replica, as documented above. Existing blocked applications are included when a user opts in. Resolved blockers and disabled preferences are skipped. A held browser session can expire; the link still opens the saved job and offers preparation of a new session when appropriate.

Routine review/next screens continue automatically. Marketing references to certification, signatures, or payment products do not alone require approval; actual declarations, agreement actions, sensitive identifiers, CAPTCHA/MFA, missing facts and uncertain submissions remain gated.

## Answer memory and AI drafts
Both hosted and extension workflows use the same profile-scoped approved answer library. Hosted forms capture answers before advancing and before final review. A receipt after the applicant's Submit click confirms captured history; conflicts and application-specific facts are not silently reused. Historical applications without captured fields cannot reconstruct answers.

AI drafts are opt-in per profile in Setup. Add verified professional background and approve reusable answers. The server needs OPENAI_API_KEY and OPENAI_MODEL with Responses API structured-output support. Requests send the question, job title/company and up to 60 approved ordinary answers to OpenAI, use store:false, time out after 30 seconds, and are capped at 30 requests per user per UTC day. Keys stay on the server. Drafts must cite supplied facts; the dashboard leaves them unsaved until reviewed, while the hosted worker may use a supported draft in a routine application. No CAPTCHA solving, test answering, or guessed personal facts. Missing configuration is shown explicitly. Tests mock the provider; no paid requests are made.

Public company and role drafting can use Gemini URL Context over the exact sanitized public job page. Set GEMINI_API_KEY on the backend and optionally GEMINI_MODEL (defaults to gemini-2.5-flash). Each applicant must separately enable this provider in Profile setup. ApplyPilot sends only the public job-page URL and employer question; it never sends profile data, contact details, resumes, or saved answers, and questions containing identifiers or extra URLs are rejected. URL Context is limited to one application's public job page and produces a cited, application-only draft that is never promoted into the reusable answer library. The dashboard leaves the draft editable for review; the hosted worker may fill a supported public company or role question automatically after the separate profile opt-in. Personal facts, work authorization, sponsorship, salary, availability, legal or demographic questions, assessments, and CAPTCHA remain outside this flow. Free-tier Gemini requests may be reviewed and used to improve Google's products, so this path deliberately excludes applicant information. Gemini API use is limited to adults in supported regions; this private registration-code deployment assumes the applicant is 18 or older and outside the EEA, Switzerland, and UK unless the Gemini project has active billing.

## Found-job pipeline and completion breakdown

The Applications dashboard can enable automatic queueing for every Found job belonging to the signed-in account. Enabling it queues the existing backlog and disables the account's single-job focus. Discovery filters still decide which new roles are found; match rank sets processing order rather than a one-job-per-cycle limit. The durable preference is checked by discovery and every minute by the API. Prior attempts, existing sessions and receipts are held for review, duplicates stay excluded, and closed or unsupported postings receive an explicit blocker. The preference does not grant missing applicant consent or bypass employer verification.

Confirmed receipts retain the historical automatic, applicant-assisted and unknown completion groups. Version 0.6.7 records trusted form interactions without transmitting field contents and classifies the applicant's final Submit click as assisted. Older automatic-submit events remain visible for historical reporting; new hosted and extension runs stop before final Submit. Interview and other later outcomes do not add to these counts.


Employer application limits can be reported from the dashboard using the employer's message. Holds are scoped to the applicant and employer board, preserving other tenants on the same ATS. A stated window uses a conservative hold from the first observation, not a claimed exact employer reset date; repeated reports do not extend it. New queue entries and browser continuation are blocked during the hold. Historical receipts and submission attempts remain intact. Hosted-page and API checks recognize explicit application-limit refusals and never treat them as submission receipts. Update the browser helper to 0.6.7 so routine preparation always stops at final Submit.

ApplyPilot also reserves at most five applications per applicant and company in a rolling 60-day window. The earliest five queued or started requisitions keep their slots; later matches remain in Found until a slot opens. Started requisition history survives application-record deletion, and localized URLs for the same employer requisition are treated as one application. Operators can change the defaults with `SAME_COMPANY_APPLICATION_LIMIT` and `SAME_COMPANY_WINDOW_DAYS`.

## Saved-answer recovery

With automatic queueing enabled, the API checks eligible paused local forms every minute. It can resolve common wording for contact/profile fields (for example, “Please provide a link to your LinkedIn profile”) from approved, non-conflicting saved facts. It never sends those facts to an AI provider. A continuation is requested only when all recorded missing answers are available; prior attempts, receipts, employer limits, withdrawn consent and company limits remain held. Recovery counts describe prepared answers, never submissions. Browser helper 0.6.7 also makes up to four bounded passes to fill newly revealed conditional fields before reporting missing answers. Final Submit remains manual.

The dashboard’s **Your next steps** summary separates prepared forms awaiting a final Submit click from missing answers, employer-site steps, employer limits and browser checks. Each count filters the relevant applications. Design references and attribution are recorded in OPEN_SOURCE_NOTES.md.

## Gemini form preparation (0.6.7)
The browser helper requests supported unanswered fields from the server, using cited public job context or separately consented professional facts. Native text/select and supported custom controls use exact saved values; no answer replaces user edits. Drafts remain application-specific. Unknown facts and verification stay visible for the applicant. Conditional steps are rechecked and final Submit is always manual. Enable Gemini professional-fact drafting in Profile; public-page consent alone never permits sending applicant facts. Paused forms are checked every minute, with per-question retry cooldowns and existing duplicate/attempt/continuation guards.

### Separate accounts and sessions

Public `/signup` creates an independent account with an email address and a 12–128 character password. `/login` and `/assistant` use the same private app shell. Signup never adopts, copies, or resets an existing user's profiles, resumes, answers, jobs or history. The original `/api/register` invitation-code route remains available when `REGISTRATION_CODE` is configured. Set `PUBLIC_SIGNUP=false` to disable public account creation; existing users can still sign in.

Keep the existing `SESSION_SECRET` (at least 32 characters), SQLite database and resume volume on deployment. Account changes are additive: a durable logout denylist, account-attempt throttling, and ownership checks for new/changed job and search relationships. Existing unexpired signed tokens remain valid unless explicitly logged out. `/api/logout` revokes the presented session across API and hosted handoff access; ordinary tokens expire after 12 hours and opt-in remembered tokens after 30 days. The app and private API responses carry `X-Robots-Tag: noindex, nofollow`; authentication, not crawler directives, protects user data.

No email-verification or password-recovery mail service is configured by this change. Signup must not be described as verifying mailbox ownership. Add a verified recovery flow before offering password-reset promises. API authorization still applies to the companion extension; users sign into their own account and must not share tokens. Account throttling uses the socket address rather than trusting arbitrary forwarded headers, so many users behind a shared reverse proxy can share the IP limit (40 account attempts per ten minutes, plus 12 per email). Configure trusted-proxy-aware limiting deliberately before high-volume launch.

New public accounts are recorded separately and cannot opt into blocker emails or have pending blocker emails sent until mailbox ownership is verified. There is currently no email-verification endpoint, so this remains unavailable for new public accounts. Previously existing accounts and invitation-code registrations retain their established notification behavior. Public registration and its security marker are saved in one transaction.

For a reverse proxy, `AUTH_TRUSTED_PROXY_IPS` optionally accepts a comma-separated allowlist of exact proxy IP addresses (no wildcard/CIDR). Only when the direct socket peer is allowlisted does account throttling inspect `X-Forwarded-For`; it walks from the nearest proxy to the first untrusted address, rejects malformed chains, and normalizes IPv4-mapped peers. Leave this unset unless the deployed proxy IPs and its append/overwrite behavior have been verified. Do not copy a browser-supplied forwarding header or trust arbitrary peers. If Railway cannot provide stable, verifiable peer addresses, retain the conservative shared-IP fallback and use platform edge limiting before high-volume public launch. No production proxy configuration is changed by this patch.

## Structured search scopes

In signed-in Setup, expand **Import structured search scope (advanced)** below
the search instructions. Paste either a scope object or an object containing
`scope`, then use **Save search and find jobs**. This uses the existing signed-in
form; no token extraction or developer console is needed. Use the Applications
search controls to pause superseded searches.

`POST /api/searches` accepts an optional `scope` object alongside `applicant_id`,
`instruction`, `boards`, and `auto_queue`. The scope stores `roles` (canonical
query titles), `aliases` (original matching titles), `localPlaces`, `remotePlaces`,
`remoteWorldwide`, `remoteFromCountry`, `authorizedCountries`, `includeRelatedRoles`,
`preferBusinessContract`, `allowEmploymentFallback`, `preferRemote`, and
`preferSponsorship`. Title lists are case-insensitively deduplicated; up to 2,000
entries per list and 300 characters per title are supported. Instructions up to
100,000 characters are preserved; oversized input is rejected, never truncated.

This first structured eligibility implementation supports `remoteFromCountry:
"canada"`. Set `authorizedCountries: ["canada"]` only from verified applicant
facts. For Ontario on-site/hybrid plus worldwide remote discovery, use
`localPlaces: ["ontario"]`, `remotePlaces: ["canada"]`, and `remoteWorldwide: true`.
US-only remote and foreign work-authorization requirements remain ineligible.
Sponsorship is a preference backed by posting evidence, never a visa promise.
Business-contract preference precedes employee fallback, then remote and
sponsorship preferences, then employer diversity and fit. Existing submission
and employer-policy guards still apply. Title matching does not establish skills
or supply answers to qualifications questions.

The latest enabled structured search for an applicant also rechecks pending
selection and final automatic reservation against its location/eligibility scope.
Historical receipts and uncertain attempts are not rewritten or retried. Disable
superseded searches when replacing a search so their discovery work does not keep
refreshing older rankings. Older searches without a structured scope retain their
legacy interpretation; no existing search is silently converted.

### Leave a support-only batch without discarding applications

In Applications, choose the applicant under **Use saved search queue**, then click
that button. This explicit transition disables the support-only batch and pauses
work focus/automatic submission. It clears only the old selection; jobs, batch
membership, searches, receipts, attempts, and answers remain intact. A running or
verifying application blocks the transition until resolved. Reenable automation
separately when ready. Only untouched, fresh, strong eligible matches verified
against the currently enabled structured scope can enter this queue; run that
search again after changing scope or upgrading from legacy discovery metadata.
Old uncertain attempts remain available for receipt review and cannot be retried.
