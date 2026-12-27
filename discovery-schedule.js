// One owner/profile can have several searches over many of the same boards.
// Space those scans while its hosted campaign already has enough work to claim.
export const DISCOVERY_BACKLOG = Object.freeze({queuedJobs: 5, intervalSeconds: 600});

export function nextAutomaticSearch(db, time, intervalSeconds) {
  // Allow one second of timer jitter at either cadence.
  const cutoff = seconds => new Date(time - (seconds - 1) * 1000).toISOString();
  const hasPreferences=db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='agent_preferences'").get();
  const ownerEnabled=hasPreferences?"AND NOT EXISTS (SELECT 1 FROM agent_preferences p WHERE p.user_id=s.user_id AND p.agent='og' AND p.enabled=0)":"";
  return db.prepare(`
    WITH busy_profiles AS (
      SELECT c.user_id, c.applicant_id
      FROM jobs j
      JOIN automatic_members m ON m.job_id=j.id AND m.user_id=j.user_id
      JOIN automatic_campaigns c ON c.id=m.campaign_id AND c.user_id=j.user_id
        AND c.applicant_id=j.applicant_id AND c.current_batch=m.batch_number
      WHERE j.status='queued' AND m.outcome='pending'
        AND c.enabled=1 AND c.mode='automatic' AND c.executor='hosted'
      GROUP BY c.user_id, c.applicant_id
      HAVING COUNT(*) >= ?
    )
    SELECT s.id,s.user_id,s.last_run
    FROM searches s
    LEFT JOIN autopilot_state a ON a.user_id=s.user_id
    WHERE s.enabled=1 AND COALESCE(a.running,1)=1 ${ownerEnabled}
      AND (s.last_run IS NULL OR s.last_run <= ?)
      AND NOT EXISTS (
        SELECT 1 FROM busy_profiles b
        JOIN searches recent ON recent.user_id=b.user_id AND recent.applicant_id=b.applicant_id
        WHERE b.user_id=s.user_id AND b.applicant_id=s.applicant_id
          AND recent.enabled=1 AND recent.last_run > ?
      )
    ORDER BY COALESCE(s.last_run,s.created_at),s.created_at,s.id
    LIMIT 1
  `).get(DISCOVERY_BACKLOG.queuedJobs,cutoff(intervalSeconds),cutoff(DISCOVERY_BACKLOG.intervalSeconds));
}

export async function runAutomaticSearchTick(db, run, time, intervalSeconds) {
  const search = nextAutomaticSearch(db,time,intervalSeconds);
  if (!search) return;
  try {
    await run(search.id,search.user_id);
  } catch (error) {
    // Preflight errors can occur before the normal dispatch timestamp. Record
    // that attempt so one stale search cannot monopolize all subsequent ticks.
    db.prepare('UPDATE searches SET last_run=?,last_error=? WHERE id=? AND user_id=? AND last_run IS ?')
      .run(new Date(time).toISOString(),String(error.message || error).slice(0,600),search.id,search.user_id,search.last_run);
    throw error;
  }
}

export function pruneExpiredDiscoveryFeeds(feeds, inFlight, time) {
  // The feed cache is capped at 3,000 entries. An in-flight replacement
  // retains its previous value until the fetch settles.
  for (const [url, entry] of feeds) {
    if (time - entry.at >= entry.ttl && !inFlight.has(url)) feeds.delete(url);
  }
}
