import {createHash, randomUUID} from 'node:crypto';
import {readFileSync, statSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {metadataFor} from './job-intelligence.js';
import {publicJobContextUrl} from './google-research.js';
import {canonicalJobURL} from './form-policy.js';
import {priorApplication} from './application-dedup.js';
import {employerHold} from './employer-limits.js';
import {companyApplicationPolicy} from './company-application-policy.js';
import {hasSubmissionEvidence} from './single-application.js';
import {currentScopeAssessment} from './search-scope.js';
import {excludesFrench, frenchApplication} from './language-policy.js';
import {reserveCampaignEmailSlot} from './automatic-campaign.js';
import {gmailApplicationTransport, applicationMime} from './gmail-application-transport.js';

const approvedChallenge = 'Approved employer email';
const hash = value => createHash('sha256').update(value).digest('hex');
const flat = value => String(value || '').replace(/\s+/g,' ').trim();
const maxBytes = 6 * 1024 * 1024;
const emailPattern = /[a-z\d][a-z\d._%+'-]*@[a-z\d.-]+\.[a-z]{2,}/gi;
function address(value) {
  const email = String(value || '').toLowerCase();
  if (email.length > 254 || email.match(emailPattern)?.[0] !== email || !email) throw Error('One exact email address is required.');
  return email;
}
export function installEmployerEmail(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS employer_email_approvals (
    job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE, user_id TEXT NOT NULL, settings TEXT NOT NULL, digest TEXT NOT NULL,
    approved_at TEXT NOT NULL, state TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '');
  CREATE TABLE IF NOT EXISTS employer_email_attempts (
    job_id TEXT PRIMARY KEY REFERENCES jobs(id), user_id TEXT NOT NULL, applicant_id TEXT NOT NULL, state TEXT NOT NULL,
    source_url TEXT NOT NULL, recipient TEXT NOT NULL, sender TEXT NOT NULL, message_id TEXT NOT NULL UNIQUE,
    digest TEXT NOT NULL, attempted_at TEXT NOT NULL, gmail_id TEXT, bounce_id TEXT); `);
}
function atomic(db, callback) {
  db.exec('BEGIN IMMEDIATE');
  try { const result = callback(); db.exec('COMMIT'); return result; }
  catch (error) { db.exec('ROLLBACK'); throw error; }
}
function getJob(db, uid, id) {
  const job = db.prepare('SELECT * FROM jobs WHERE id=? AND user_id=?').get(id,uid);
  if (!job) throw Error('Job not found for the mailbox owner.');
  return job;
}
function eligible(db, job) {
  if (hasSubmissionEvidence(db,job) || job.local_owner || job.handoff_available || job.attempts || priorApplication(db,job.user_id,job))
    throw Error('A previous attempt, other application or browser already owns this role.');
  if (!['saved','queued'].includes(job.status) && !(job.status === 'paused' && job.challenge === approvedChallenge))
    throw Error('Choose an untouched saved job or an approved email job.');
  const policy = companyApplicationPolicy(db,job.applicant_id,job);
  if (!policy.allowed) throw Error(policy.message);
  const hold = employerHold(db,job);
  if (hold) throw Error(hold.message);
  if (currentScopeAssessment(db,job)?.eligibility?.eligible === false || excludesFrench(db,job.user_id) && frenchApplication(job))
    throw Error('This posting conflicts with the saved search scope.');
}
function prepare(db, uid, id, settings) {
  const job = getJob(db,uid,id);
  eligible(db,job);
  const profile = db.prepare('SELECT * FROM applicants WHERE id=? AND user_id=?').get(job.applicant_id,uid);
  if (!profile?.consent || !profile.name?.trim() || !profile.resume_path) throw Error('A consenting applicant, saved name, email and PDF resume are required.');
  const source = publicJobContextUrl(settings.sourceUrl);
  const meta = metadataFor(job);
  const age = Date.now() - Date.parse(meta.checkedAt);
  if (!source || new URL(source).pathname === '/' || canonicalJobURL(source) !== canonicalJobURL(job.url) ||
    !meta.sourceUrl || canonicalJobURL(source) !== canonicalJobURL(meta.sourceUrl) || meta.available !== true ||
    !Number.isFinite(age) || age < 0 || age >= 86400000 || meta.eligibility?.eligible === false)
    throw Error('Refresh the exact employer posting and its saved description before approving an email.');
  const recipient = address(settings.recipient), instruction = flat(settings.instruction);
  const addresses = instruction.match(emailPattern) || [];
  const directive = /\b(?:apply\s+(?:by\s+(?:e-?mail(?:ing)?|sending)|via\s+e-?mail|at)|(?:send|submit|e-?mail|forward)\s+(?:us\s+)?(?:your\s+|a\s+|an\s+|the\s+)?(?:updated\s+)?(?:r[eé]sum[eé]|cv|application))\b/i;
  const description = flat(meta.description);
  const start = description.toLowerCase().indexOf(instruction.toLowerCase());
  const after = description.slice(start+instruction.length);
  if (instruction.length < 12 || instruction.length > 500 || start < 0 || !directive.test(instruction) ||
    addresses.length !== 1 || addresses[0].toLowerCase() !== recipient ||
    instruction.toLowerCase().endsWith(recipient) && /^[a-z\d_+@-]|^\.[a-z\d]/i.test(after) ||
    /\b(?:not|never|no longer|do not|don't|accommodation|questions?|inquir(?:y|ies)|example)\b/i.test(instruction) ||
    /(?:\bnot|\bnever|\bdon't)\s*$/i.test(description.slice(Math.max(0,start-20),start)))
    throw Error('Quote the exact affirmative employer instruction to apply by email, including its single hiring address.');
  const sender = address(profile.email);
  const subject = settings.subject ?? ('Application for ' + job.title + ' - ' + profile.name);
  const body = settings.body ?? ('Hello ' + job.company + ' hiring team,\n\nPlease consider my application for ' + job.title +
    '. I have attached my resume. You can reach me at ' + sender + '.\n\nThank you,\n' + profile.name);
  if (typeof subject !== 'string' || !subject.trim() || subject.length > 200 || /[\r\n\x00-\x1f]/.test(subject)
    || typeof body !== 'string' || !body.trim() || body.length > 8000 || body.includes('\0')) throw Error('Check the application subject and message.');
  if (statSync(profile.resume_path).size > maxBytes) throw Error('The saved PDF exceeds 6 MB.');
  const pdf = readFileSync(profile.resume_path);
  if (pdf.length > maxBytes || pdf.subarray(0,5).toString() !== '%PDF-') throw Error('The saved resume must be a PDF.');
  const preview = {jobId:id, applicantId:profile.id, company:job.company, title:job.title, sourceUrl:source, instruction,
    recipient,sender,subject,body,resumeSha256:hash(pdf)};
  return {preview:{...preview,approvalDigest:hash(JSON.stringify(preview))},pdf,job};
}
export function previewEmployerEmail(db,uid,id,settings) { return prepare(db,uid,id,settings).preview; }
export function approveEmployerEmail(db,uid,id,settings,approvalDigest) {
  return atomic(db,() => {
    const {preview} = prepare(db,uid,id,settings);
    if (approvalDigest !== preview.approvalDigest) throw Error('Inspect the current message, recipient, employer instruction and saved PDF digest before authorizing.');
    db.prepare(`INSERT INTO employer_email_approvals VALUES(?,?,?,?,?,'approved','') ON CONFLICT(job_id) DO UPDATE
      SET settings=excluded.settings,digest=excluded.digest,approved_at=excluded.approved_at,state='approved',detail=''`)
      .run(id,uid,JSON.stringify({sourceUrl:preview.sourceUrl,recipient:preview.recipient,instruction:preview.instruction,
        ...(settings.subject !== undefined ? {subject:settings.subject} : {}), ...(settings.body !== undefined ? {body:settings.body} : {})}),approvalDigest,new Date().toISOString());
    db.prepare('UPDATE jobs SET status=\'paused\',challenge=?,updated_at=? WHERE id=?').run(approvedChallenge,new Date().toISOString(),id);
    return {state:'approved',jobId:id};
  });
}
export function withdrawEmployerEmail(db,uid,id) {
  return atomic(db,() => {
    getJob(db,uid,id);
    const change = db.prepare("UPDATE employer_email_approvals SET state='withdrawn',detail='' WHERE job_id=? AND user_id=? AND state IN ('approved','held')").run(id,uid);
    if (!change.changes) throw Error('Only an unsent email approval can be withdrawn.');
    db.prepare("UPDATE jobs SET status='saved',challenge=NULL WHERE id=? AND status='paused' AND challenge=? AND local_attempt_at IS NULL").run(id,approvedChallenge);
    return {state:'withdrawn',jobId:id};
  });
}
export function emailAttemptStatus(db,uid,id) {
  getJob(db,uid,id);
  const attempt = db.prepare('SELECT state,source_url,recipient,sender,message_id,attempted_at,gmail_id,bounce_id FROM employer_email_attempts WHERE user_id=? AND job_id=?').get(uid,id);
  if (attempt) return {...attempt, receiptUrl:attempt.gmail_id ? 'https://mail.google.com/mail/?authuser=' + encodeURIComponent(attempt.sender) + '#all/' + encodeURIComponent(attempt.gmail_id) : null};
  return db.prepare('SELECT state,detail,approved_at FROM employer_email_approvals WHERE user_id=? AND job_id=?').get(uid,id) || {state:'unapproved'};
}
function updateEvidence(db,uid,id,state,gmailId) {
  if (!gmailId || typeof gmailId !== 'string' || !/^[a-z\d_-]{1,128}$/i.test(gmailId)) throw Error('Gmail did not return a message ID.');
  return atomic(db,() => {
    const column = state === 'bounced' ? 'bounce_id' : 'gmail_id';
    const update = db.prepare('UPDATE employer_email_attempts SET state=?, ' + column + "=? WHERE job_id=? AND user_id=? AND state IN (" +
      (state === 'bounced' ? "'uncertain','sent'" : "'uncertain'") + ')').run(state,gmailId,id,uid);
    if (update.changes) {
      const at = new Date().toISOString();
      const detail = state === 'bounced' ? 'Gmail delivery failure verified' : 'Gmail sent; employer acknowledgment pending';
      db.prepare("UPDATE jobs SET challenge=?,updated_at=? WHERE id=? AND status='needs_review' AND challenge IN ('Email delivery uncertain','Gmail sent; employer acknowledgment pending')").run(detail,at,id);
      db.prepare('INSERT INTO events(job_id,at,type,message) VALUES(?,?,?,?)').run(id,at,'employer_email_' + state,detail + '. Gmail message ' + gmailId);
    }
    return emailAttemptStatus(db,uid,id);
  });
}
export async function sendApprovedEmployerEmail(db,uid,id,transport) {
  if (transport.ownerId !== uid) throw Error('This mailbox belongs to another local owner.');
  const current = emailAttemptStatus(db,uid,id);
  if (current.state !== 'approved') return current;
  // Provider reads are safe before reserving. Only the winner submits after COMMIT.
  const mailbox = address(await transport.mailbox());
  const {preview,pdf,messageId} = atomic(db,() => {
    const auth = db.prepare("SELECT * FROM employer_email_approvals WHERE job_id=? AND user_id=? AND state='approved'").get(id,uid);
    if (!auth || Date.now()-Date.parse(auth.approved_at) >= 86400000) throw Error('Email approval expired or was withdrawn.');
    const {job,preview,pdf} = prepare(db,uid,id,JSON.parse(auth.settings));
    if (job.challenge !== approvedChallenge || job.status !== 'paused' || auth.digest !== preview.approvalDigest) throw Error('Approved posting, message, profile or PDF changed; review it again.');
    if (currentScopeAssessment(db,job)?.eligibility?.eligible !== true) throw Error('A current eligible structured search is required for automatic delivery.');
    if (preview.sender !== mailbox) throw Error('Authenticated Gmail address differs from the approved applicant email.');
    reserveCampaignEmailSlot(db,job);
    const at = new Date().toISOString(), messageId = '<applypilot.' + randomUUID() + '@' + mailbox.split('@')[1] + '>';
    db.prepare("INSERT INTO employer_email_attempts VALUES(?,?,?,'uncertain',?,?,?,?,?,?,NULL,NULL)").run(id,uid,job.applicant_id,preview.sourceUrl,preview.recipient,mailbox,messageId,auth.digest,at);
    db.prepare("UPDATE employer_email_approvals SET state='reserved' WHERE job_id=?").run(id);
    db.prepare("INSERT INTO autonomous_attempts VALUES(?,'employer-email',?)").run(id,at);
    db.prepare("UPDATE jobs SET status='needs_review',local_attempt_at=?,local_phase='uncertain',challenge='Email delivery uncertain',updated_at=? WHERE id=?").run(at,at,id);
    db.prepare("INSERT INTO events(job_id,at,type,message) VALUES(?,?,'submission_started','One employer email reserved before delivery; never resend automatically.')").run(id,at);
    return {preview,pdf,messageId};
  });
  try {
    const result = await transport.send(applicationMime(preview,pdf,messageId));
    return updateEvidence(db,uid,id,'sent',result.id);
  } catch { return emailAttemptStatus(db,uid,id); } // Lost response, failure or crash always retains the slot.
}
export async function reconcileEmployerEmail(db,uid,id,transport,bounceMessageId) {
  const attempt = db.prepare('SELECT * FROM employer_email_attempts WHERE job_id=? AND user_id=?').get(id,uid);
  if (!attempt || transport.ownerId !== uid || address(await transport.mailbox()) !== attempt.sender) throw Error('This attempt must be reconciled using its original mailbox.');
  if (attempt.state === 'bounced') return emailAttemptStatus(db,uid,id);
  if (bounceMessageId) return updateEvidence(db,uid,id,'bounced',(await transport.bounce(attempt,bounceMessageId)).id);
  const sent = attempt.state === 'uncertain' && await transport.sent(attempt);
  return sent ? updateEvidence(db,uid,id,'sent',sent.id) : emailAttemptStatus(db,uid,id);
}
export async function processApprovedEmployerEmail(db,transport) {
  const row = db.prepare(`SELECT a.* FROM employer_email_approvals a JOIN jobs j ON j.id=a.job_id
    JOIN automatic_campaigns c ON c.user_id=a.user_id AND c.applicant_id=j.applicant_id
    WHERE a.state='approved' AND a.user_id=? AND c.enabled=1 AND c.mode='automatic' ORDER BY j.match_score DESC,a.approved_at LIMIT 1`).get(transport.ownerId);
  if (!row) return;
  try { return await sendApprovedEmployerEmail(db,row.user_id,row.job_id,transport); }
  catch (error) {
    db.prepare("UPDATE employer_email_approvals SET state='held',detail=? WHERE job_id=? AND state='approved' AND digest=? AND approved_at=?")
      .run(String(error.message).slice(0,400),row.job_id,row.digest,row.approved_at);
  }
}

async function cli([action,uid,id,file,approvalDigest]) {
  if (!uid || !id || !['preview','approve','withdraw','status','reconcile'].includes(action))
    throw Error('Use preview|approve|withdraw|status|reconcile OWNER_ID JOB_ID [instructions.json | bounceMessageId] [approvalDigest].');
  const {db} = await import('./db.js');
  installEmployerEmail(db);
  if (action === 'status') return emailAttemptStatus(db,uid,id);
  if (action === 'reconcile') return reconcileEmployerEmail(db,uid,id,gmailApplicationTransport(),file);
  if (action === 'withdraw') return withdrawEmployerEmail(db,uid,id);
  if (!file) throw Error('Provide the employer-instruction JSON file.');
  const settings = JSON.parse(readFileSync(file,'utf8'));
  if (action === 'preview') return previewEmployerEmail(db,uid,id,settings);
  if (uid !== process.env.APPLYPILOT_GMAIL_OWNER_ID) throw Error('Choose the configured mailbox owner.');
  return approveEmployerEmail(db,uid,id,settings,approvalDigest);
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  cli(process.argv.slice(2)).then(result => console.log(JSON.stringify(result,null,2))).catch(e => {console.error(e.message); process.exitCode=1;});
}
