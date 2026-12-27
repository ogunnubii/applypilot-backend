import './extension/policy.js';

export const {applicantWritingRequired, applicantWritingMessage} = globalThis.ApplyPilotPolicy;

export function jobRequiresApplicantWriting(job) {
  let metadata = {};
  try { metadata = JSON.parse(job?.job_metadata_json || '{}') || {}; } catch {}
  return metadata.applicantWritingRequired === true ||
    applicantWritingRequired(metadata.description) || applicantWritingRequired(job?.required_fields_json);
}

// Only preparation is parked. A possible or recorded submission keeps its original state.
export function parkApplicantWriting(db, job) {
  const result = db.prepare(`
    UPDATE jobs SET
      status=CASE WHEN status='local_browser' THEN status ELSE 'needs_review' END,
      local_phase=CASE WHEN status='local_browser' THEN 'blocked' ELSE local_phase END,
      challenge='Applicant writing required', required_fields_json='[]',
      job_metadata_json=json_set(CASE WHEN json_valid(job_metadata_json) THEN job_metadata_json ELSE '{}' END,'$.applicantWritingRequired',json('true')),
      updated_at=?
    WHERE id=? AND user_id=? AND status IN ('running','paused','queued','needs_review','local_browser')
      AND local_attempt_at IS NULL AND COALESCE(confirmation,'')=''
      AND COALESCE(local_phase,'') NOT IN ('verifying','uncertain','submitted')
      AND COALESCE(challenge,'') NOT IN ('Submission in progress','Unconfirmed submission','Applicant writing required')
      AND NOT EXISTS(SELECT 1 FROM autonomous_attempts WHERE job_id=jobs.id)
      AND NOT EXISTS(SELECT 1 FROM events WHERE job_id=jobs.id AND type IN ('submission_started','manual_submission','automatic_submission','applicant_reported_submission','submitted','manual_confirmation'))
  `).run(new Date().toISOString(), job.id, job.user_id);
  if (result.changes) db.prepare("INSERT INTO events(job_id,at,type,message) VALUES(?,?,'needs_review',?)")
    .run(job.id, new Date().toISOString(), applicantWritingMessage);
}

export async function pageRequiresApplicantWriting(page) {
  const readText = () => document.body?.innerText || '';
  if (applicantWritingRequired(await page.evaluate(readText))) return true;
  return typeof page.parentFrame === 'function' && !!page.parentFrame() &&
    applicantWritingRequired(await page.page().mainFrame().evaluate(readText));
}
