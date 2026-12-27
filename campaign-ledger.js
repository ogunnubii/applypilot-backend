import {companyKey} from './application-history.js';
import {applicationRoleKey, postingKey} from './application-dedup.js';
import {canonicalJobURL} from './form-policy.js';

const columns = ['record_type','lane','employer','role','requisition','posting_url','status','submitted_at','confirmation_evidence'];
const displayFields = 'employer,role,requisition,posting_url,status,outcome,submitted_at,confirmation_evidence';
const outcomes = new Map([
  ['employer portal confirmed application submitted', 'portal'],
  ['employer portal and email confirmed application submitted', 'portal'],
  ['application sent by email; awaiting employer acknowledgment', 'email'],
  ['application sent by email; awaiting recruiter acknowledgment', 'email'],
  ['delivered by email; recruiter out-of-office reply; application intake unconfirmed', 'email'],
]);
const priority = {held: 0, email: 1, bounced: 2, portal: 3};
function invalid(message) { throw Object.assign(new Error(message), {status: 400}); }

// Preserve quoted commas, line breaks and doubled quotes in exported evidence.
function readCsv(input) {
  if (typeof input !== 'string' || Buffer.byteLength(input) > 2_000_000) invalid('Choose a tracker CSV under 2 MB.');
  const csv = input.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [], value = '', quoted = false, closed = false;
  for (let i = 0; i < csv.length; i++) {
    const c = csv[i];
    if (quoted) {
      if (c !== '"') value += c;
      else if (csv[i + 1] === '"') { value += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (c === ',' || c === '\n' || c === '\r') {
      row.push(value.trim()); value = ''; closed = false;
      if (c !== ',') {
        if (c === '\r' && csv[i + 1] === '\n') i++;
        if (row.some(Boolean)) rows.push(row);
        row = [];
        if (rows.length > 2501) invalid('Import at most 2,500 tracker rows at once.');
      }
    } else if (closed) invalid('Unexpected content after a quoted CSV field.');
    else if (c === '"') {
      if (value) invalid('Unexpected quote in a CSV field.');
      quoted = true;
    } else value += c;
  }
  if (quoted) invalid('A quoted CSV field is incomplete.');
  row.push(value.trim()); if (row.some(Boolean)) rows.push(row);
  if (rows.length > 2501) invalid('Import at most 2,500 tracker rows at once.');
  const headers = (rows.shift() || []).map(s => s.toLowerCase());
  if (columns.some(name => !headers.includes(name)) || new Set(headers).size !== headers.length)
    invalid('Choose a tracker CSV with application, lane, status, date and evidence columns.');
  return rows.map((cells, i) => {
    if (cells.length !== headers.length) invalid('Unexpected number of fields on tracker record ' + (i + 2) + '.');
    return Object.fromEntries(columns.map(name => [name, cells[headers.indexOf(name)]]));
  });
}

function cleanLink(raw) {
  if (!raw) return '';
  try {
    const u = new URL(raw);
    if (u.protocol === 'https:' && !u.username && !u.password) return u.href;
  } catch {}
  return ''; // Keep the receipt and role when the original link is unavailable.
}
function postingIdentity(link) {
  if (!link) return '';
  try {
    const url = new URL(canonicalJobURL(link));
    const ats = postingKey(url.href);
    if (ats) return ats;
    const regional = /^(?:(?:www|[a-z]{2})\.)?linkedin\.com$/.test(url.hostname);
    const linkedInId = regional && url.pathname.match(/^\/jobs\/view\/(?:[^/]+-)?(\d{6,20})(?:\/apply)?\/?$/i)?.[1];
    if (linkedInId) return 'linkedin:' + linkedInId;
    const workable = url.hostname === 'apply.workable.com' && url.pathname.match(/^\/([^/]+)\/j\/([\da-f]+)(?:\/apply)?\/?$/i);
    if (workable) return 'workable:' + workable[1].toLowerCase() + ':' + workable[2].toLowerCase();
    // Only an individual posting gets a URL identity. Company, profile and
    // board home pages can be shared by any number of unrelated openings.
    if (/\/(?:jobs?|careers?|postings?|vacanc(?:y|ies))\/[^/]+\/?$/i.test(url.pathname)
      && !/\/(?:search|list|openings|apply|all|posting|jobs|careers|job-search)\/?$/i.test(url.pathname))
      return 'url:' + url.href;
  } catch {}
  return '';
}
function norm(value) { return String(value || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim(); }
function labelKey(fn, value) { return fn(value) || norm(value); }
function evidenceOutcome(row) {
  const status = norm(row.status);
  if (/\bbounc(?:ed|e)\b|undeliverable/.test(status)) return 'bounced';
  const outcome = outcomes.get(status);
  if (!outcome || !/^\d{4}-\d{2}-\d{2}(?:$|T)/i.test(row.submitted_at) || !Number.isFinite(Date.parse(row.submitted_at))) return 'held';
  const evidence = norm(row.confirmation_evidence);
  if (!evidence || /\b(?:not sent|unsent|not submitted|draft only|verification (?:code|email) only|no evidence)\b/.test(evidence)) return 'held';
  return outcome;
}
function entry(row) {
  if (!row.lane || row.lane.length > 200) invalid('Each application row needs a lane of up to 200 characters.');
  if (row.employer.length > 200 || row.role.length > 500 || /[\u0000-\u001f]/.test(row.employer + row.role))
    invalid('Employer and role must be single-line names of up to 200 and 500 characters.');
  const posting_url = cleanLink(row.posting_url);
  const employer_key = labelKey(companyKey, row.employer);
  const role_key = labelKey(applicationRoleKey, row.role);
  const req_key = norm(row.requisition);
  const posting_key = postingIdentity(posting_url);
  return {...row, posting_url, employer_key, role_key, req_key, posting_key, outcome: evidenceOutcome(row)};
}
function compatible(a, b) {
  if (a.posting_key && a.posting_key === b.posting_key) return true;
  if (a.employer_key !== b.employer_key) return false;
  if (a.req_key && b.req_key) return a.req_key === b.req_key;
  if (a.posting_key && b.posting_key) return false;
  return !!a.role_key && a.role_key === b.role_key;
}
function merge(old, next) {
  // A delayed bounce supersedes a sent copy. Re-importing the old export
  // cannot reinstate it. A confirmed portal submission stands on its own.
  const best = priority[old.outcome] > priority[next.outcome] ? old : next;
  return {...best, id: old.id, req_key: next.req_key || old.req_key, requisition: next.requisition || old.requisition,
    posting_key: next.posting_key || old.posting_key, posting_url: next.posting_url || old.posting_url};
}
function combined(existing, records) {
  const entries = existing.slice();
  for (const record of records) {
    const candidates = entries.filter(old => compatible(old, record));
    if (candidates.length > 1) invalid('Ambiguous tracker match. Add distinct requisitions or posting links and import again.');
    if (candidates.length) entries[entries.indexOf(candidates[0])] = merge(candidates[0], record);
    else entries.push(record);
  }
  return entries;
}
function byLane(csv) {
  const lanes = new Map();
  for (const row of readCsv(csv)) {
    if (norm(row.record_type) !== 'application') continue;
    const record = entry(row);
    // Older tracker rows sometimes name only the employer. They cannot
    // identify an opening or safely contribute to its campaign total.
    if (!record.employer_key || !(record.role_key || record.req_key || record.posting_key)) continue;
    if (!lanes.has(record.lane)) lanes.set(record.lane, []);
    lanes.get(record.lane).push(record);
  }
  if (!lanes.size) invalid('The tracker has no Application records.');
  return lanes;
}
function counts(lane, records) {
  const portal = records.filter(r => r.outcome === 'portal').length;
  const email = records.filter(r => r.outcome === 'email').length;
  return {lane, rows: records.length, portal, email, total: portal + email, held: records.length - portal - email};
}
export function previewCampaignLedger(csv) {
  return {lanes: Array.from(byLane(csv), ([lane, records]) => counts(lane, combined([], records)))};
}

function nativeMatches(company, title, url, employer, role, requisition, posting) {
  const nativePosting = postingIdentity(url);
  if (posting && nativePosting === posting) return 2;
  // Some imported Ashby records have only the posting UUID and an employer's
  // legal name. The board can display a different name for the same posting.
  if (!posting && nativePosting.startsWith('ashby:') && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(requisition)
    && nativePosting.split(':').at(-1) === norm(requisition)) return 2;
  if (labelKey(companyKey, company) !== employer) return 0;
  const id = nativePosting && !nativePosting.startsWith('url:') && nativePosting.split(':').at(-1);
  if (id && requisition && norm(requisition).split(/\s+/).includes(id)) return 2;
  if (nativePosting && posting && nativePosting.split(':')[0] === posting.split(':')[0]) return 0;
  if (id && requisition && /^(?:[0-9]+|[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})$/i.test(requisition)) return 0;
  return Number(!!role && labelKey(applicationRoleKey, title) === role);
}
export function registerCampaignLedgerFunctions(db) {
  db.function('campaign_ledger_match', {deterministic: true}, nativeMatches);
}
const jobMatch = job => `EXISTS(SELECT 1 FROM campaign_ledger_entries l WHERE l.user_id=${job}.user_id AND
  campaign_ledger_match(${job}.company,${job}.title,${job}.url,l.employer_key,l.role_key,l.req_key,l.posting_key)>0)`;
export function installCampaignLedger(db) {
  registerCampaignLedgerFunctions(db);
  db.exec(`CREATE TABLE IF NOT EXISTS campaign_ledger_entries (
    id INTEGER PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), lane TEXT NOT NULL,
    employer TEXT NOT NULL, role TEXT NOT NULL, requisition TEXT NOT NULL, posting_url TEXT NOT NULL,
    status TEXT NOT NULL, outcome TEXT NOT NULL CHECK(outcome IN ('portal','email','bounced','held')),
    submitted_at TEXT NOT NULL, confirmation_evidence TEXT NOT NULL, employer_key TEXT NOT NULL,
    role_key TEXT NOT NULL, req_key TEXT NOT NULL, posting_key TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS campaign_ledger_owner ON campaign_ledger_entries(user_id,lane);
    CREATE TRIGGER IF NOT EXISTS campaign_ledger_skip_new AFTER INSERT ON jobs
    WHEN NEW.status IN ('saved','queued','running','local_browser') AND ${jobMatch('NEW')}
    BEGIN UPDATE jobs SET status='duplicate',challenge='Opening held by imported campaign tracker' WHERE id=NEW.id; END;
    CREATE TRIGGER IF NOT EXISTS campaign_ledger_block_queue BEFORE UPDATE OF status ON jobs
    WHEN NEW.status IN ('queued','running','local_browser') AND ${jobMatch('NEW')}
    BEGIN SELECT RAISE(ABORT,'Opening held by imported campaign tracker'); END;
    CREATE TRIGGER IF NOT EXISTS campaign_ledger_block_attempt BEFORE UPDATE OF local_attempt_at ON jobs
    WHEN OLD.local_attempt_at IS NULL AND NEW.local_attempt_at IS NOT NULL AND ${jobMatch('NEW')}
    BEGIN SELECT RAISE(ABORT,'Opening held by imported campaign tracker'); END;`);
}
function installed(db) {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='campaign_ledger_entries'").get();
}
export function campaignLedgerProblem(db, job) {
  if (!job?.user_id || !installed(db)) return '';
  const held = db.prepare(`SELECT 1 FROM campaign_ledger_entries WHERE user_id=? AND
    campaign_ledger_match(?,?,?,employer_key,role_key,req_key,posting_key)>0 LIMIT 1`)
    .get(job.user_id, job.company, job.title, job.url);
  return held ? 'Opening held by imported campaign tracker' : '';
}
export function campaignLedgerLanes(db, uid) {
  if (!installed(db)) return [];
  return db.prepare('SELECT DISTINCT lane FROM campaign_ledger_entries WHERE user_id=? ORDER BY lane')
    .all(uid).map(({lane}) => campaignLedgerSummary(db, uid, lane));
}
export function campaignLedgerItems(db, uid, lane) {
  if (!lane || !installed(db)) return [];
  return db.prepare(`SELECT ${displayFields} FROM campaign_ledger_entries WHERE user_id=? AND lane=? ORDER BY id`).all(uid, lane);
}
// A posting/requisition identity outranks an employer-title match. An
// ambiguous fallback cannot reconcile a local job or clear its handoff.
export function campaignLedgerOutcomeForJob(db, uid, lane, job) {
  if (!lane || !installed(db)) return null;
  const rows = db.prepare(`SELECT outcome, campaign_ledger_match(?,?,?,employer_key,role_key,req_key,posting_key) AS confidence
    FROM campaign_ledger_entries WHERE user_id=? AND lane=? AND confidence>0
    ORDER BY confidence DESC,id LIMIT 2`).all(job.company, job.title, job.url, uid, lane);
  if (!rows.length || rows[0].confidence === rows[1]?.confidence) return null;
  return rows[0].outcome;
}
export function campaignLedgerSummary(db, uid, lane, {excludeJobIds = [], excludeJobs = []} = {}) {
  if (!lane || !installed(db)) return counts(lane, []);
  const entries = db.prepare('SELECT * FROM campaign_ledger_entries WHERE user_id=? AND lane=?').all(uid, lane);
  if (!excludeJobIds.length && !excludeJobs.length) return counts(lane, entries);
  const jobs = db.prepare('SELECT company,title,url FROM jobs WHERE user_id=? AND id IN (SELECT value FROM json_each(?))').all(uid, JSON.stringify(excludeJobIds));
  const overlapping = new Set();
  const identities = new Set();
  jobs.push(...excludeJobs);
  for (const job of jobs) {
    const identity = JSON.stringify([job.company, job.title, job.url]);
    if (identities.has(identity)) continue;
    identities.add(identity);
    const candidates = entries.filter(e => !overlapping.has(e.id) && ['portal','email'].includes(e.outcome));
    const scored = candidates.map(e => ({id: e.id, match: nativeMatches(job.company, job.title, job.url, e.employer_key, e.role_key, e.req_key, e.posting_key)}));
    const exact = scored.filter(r => r.match === 2);
    const matches = exact.length ? exact : scored.filter(r => r.match === 1);
    // Never subtract two tracker receipts for a single native application.
    if (matches.length === 1) overlapping.add(matches[0].id);
  }
  return counts(lane, entries.filter(e => !overlapping.has(e.id)));
}
export function importCampaignLedger(db, uid, {csv, lane} = {}, recheckLimit) {
  const records = byLane(csv).get(lane);
  if (!records) invalid('Choose a lane listed in this tracker.');
  db.exec('BEGIN IMMEDIATE');
  try {
    const old = db.prepare('SELECT * FROM campaign_ledger_entries WHERE user_id=? AND lane=?').all(uid, lane);
    const entries = combined(old, records);
    const fields = [...displayFields.split(','), 'employer_key','role_key','req_key','posting_key'];
    const insert = db.prepare(`INSERT INTO campaign_ledger_entries(user_id,lane,${fields.join(',')}) VALUES(?,?,${fields.map(() => '?').join(',')})`);
    const update = db.prepare(`UPDATE campaign_ledger_entries SET ${fields.map(f => f + '=?').join(',')} WHERE id=? AND user_id=?`);
    for (const e of entries) {
      const values = fields.map(f => e[f]);
      if (!e.id) insert.run(uid, lane, ...values);
      else update.run(...values, e.id, uid);
    }
    db.prepare(`UPDATE jobs SET status='duplicate',challenge='Opening held by imported campaign tracker' WHERE user_id=?
      AND status IN ('saved','queued') AND local_attempt_at IS NULL AND ${jobMatch('jobs')}`).run(uid);
    recheckLimit?.(db, uid);
    db.exec('COMMIT');
    return {...counts(lane, entries), imported: entries.length - old.length};
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}
