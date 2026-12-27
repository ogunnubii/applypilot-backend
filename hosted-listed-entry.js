const postingPath = /^\/([^/]+)\/([a-z0-9][a-z0-9_-]{0,127})(\/application)?\/?$/i;
const hostedRequisition = /^\/[^/]+\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}(?:\/application)?\/?$/i;

function hostedUrl(value) {
 if (typeof value !== 'string') return null;
 try {
  const url = new URL(value);
  if (!['https://jobs.ashbyhq.com','https://jobs.lever.co','https://jobs.eu.lever.co'].includes(url.origin) || url.username || url.password) return null;
  return url;
 } catch { return null; }
}

function boardName(segment) {
 try {
  const name = decodeURIComponent(segment);
  return /^[a-z0-9][a-z0-9._ ~-]*$/i.test(name) ? name : null;
 } catch { return null; }
}

// Only an explicitly supplied application route for the exact employer listing.
export function listedAshbyApplicationUrl(posting, candidate, board) {
 const from = hostedUrl(posting), to = hostedUrl(candidate);
 if (from?.hostname !== 'jobs.ashbyhq.com' || !to || from.origin !== to.origin || to.search || to.hash) return null;
 const start = postingPath.exec(from.pathname), end = postingPath.exec(to.pathname);
 if (!start || !end || end[3] !== '/application' || start[2] !== end[2]) return null;
 const company = boardName(start[1]);
 if (!company || company !== boardName(end[1]) || (board !== undefined && (typeof board !== 'string' || board.toLowerCase() !== company.toLowerCase()))) return null;
 return to.href;
}

// A Lever entry needs the native board's exact origin, board name and UUID.
export function listedLeverApplicationUrl(posting, candidate) {
 const from = hostedUrl(posting), to = hostedUrl(candidate);
 if (!from || from.hostname === 'jobs.ashbyhq.com' || !to || from.origin !== to.origin || to.search || to.hash) return null;
 const path = from.pathname.replace(/\/apply\/?$/, '').replace(/\/$/, '');
 if (!hostedRequisition.test(path) || path.split('/').length !== 3 || !boardName(path.split('/')[1])) return null;
 return to.pathname.replace(/\/$/, '') === path + '/apply' ? to.href : null;
}

export function officialLeverEntry(listing, source) {
 const entry = listedLeverApplicationUrl(listing.hostedUrl, listing.applyUrl);
 if (!entry || typeof listing.id !== 'string') return null;
 const expected = hostedUrl(source), actual = new URL(entry);
 if (!expected || expected.origin !== actual.origin || expected.search || expected.hash) return null;
 const [,board,id] = actual.pathname.split('/');
 if (id !== listing.id) return null;
 const boardMatches = expected.pathname.replace(/\/$/, '') === '/' + board;
 return boardMatches || listedLeverApplicationUrl(source, entry) ? entry : null;
}

function matchingDiscoveryBoard(source, postingUrl) {
 const board = hostedUrl(source), posting = hostedUrl(postingUrl);
 if (!board || board.search || board.hash || !posting || board.origin !== posting.origin) return false;
 const listed = /^\/([^/]+)\/?$/.exec(board.pathname), job = postingPath.exec(posting.pathname);
 return !!(listed && job && boardName(listed[1]) && boardName(listed[1]) === boardName(job[1]));
}

export function freshHostedEntry(db, job) {
 const fallback = job.url;
 const posting = hostedUrl(fallback);
 if (!posting) return fallback;
 const lever = posting.hostname !== 'jobs.ashbyhq.com';
 if (!lever && !hostedRequisition.test(posting.pathname)) return fallback;
 if (job.status !== 'queued' || job.challenge || job.local_attempt_at || job.local_owner ||
     job.handoff_available || job.confirmation || ['verifying','uncertain','submitted'].includes(job.local_phase)) return fallback;
 let metadata;
 try { metadata = JSON.parse(job.job_metadata_json || '{}'); } catch { return fallback; }
 if (!metadata || metadata.available === false || metadata.applicantWritingRequired) return fallback;
 const stamped = Object.hasOwn(metadata, lever ? 'leverListedApplicationUrl' : 'ashbyListedApplicationUrl');
 const entry = lever ? listedLeverApplicationUrl(fallback, metadata.leverListedApplicationUrl) :
  listedAshbyApplicationUrl(fallback, stamped ? metadata.ashbyListedApplicationUrl : metadata.sourceUrl);
 if (!entry) return fallback;
 if (!stamped) {
  // Older campaigns retained the original source URL but did not stamp its origin.
  const sourceEvents = db.prepare("SELECT message FROM events WHERE job_id=? AND type='discovered'").all(job.id);
  const fromEmployerBoard = sourceEvents.some(({message}) => {
   try { return matchingDiscoveryBoard(JSON.parse(message).source, fallback); } catch { return false; }
  });
  if (!fromEmployerBoard) return fallback;
 }
 const submitted = db.prepare(`
  SELECT 1 FROM autonomous_attempts WHERE job_id=?
  UNION ALL SELECT 1 FROM events WHERE job_id=? AND type IN
   ('submission_started','manual_submission','automatic_submission','applicant_reported_submission','submitted','manual_confirmation')
  LIMIT 1`).get(job.id, job.id);
 return submitted ? fallback : entry;
}
