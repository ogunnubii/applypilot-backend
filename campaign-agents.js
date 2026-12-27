// Discovery and browser execution share the existing per-applicant duplicate
// guards. Each claimed application keeps the same executor across restarts.
export const campaignAgents = Object.freeze({og:'OG', pickle:'Pickle', jobappagent:'JobAppAgent'});
const ids = Object.keys(campaignAgents);

export function installCampaignAgents(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS agent_preferences(
    user_id TEXT NOT NULL REFERENCES users(id), agent TEXT NOT NULL, enabled INTEGER NOT NULL,
    PRIMARY KEY(user_id,agent));
    CREATE TABLE IF NOT EXISTS agent_assignments(
    job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE, user_id TEXT NOT NULL,
    agent TEXT NOT NULL, assigned_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS agent_assignments_owner ON agent_assignments(user_id,assigned_at);
    CREATE TABLE IF NOT EXISTS jobappagent_search(
    user_id TEXT PRIMARY KEY REFERENCES users(id), cursor INTEGER NOT NULL, next_at TEXT NOT NULL,
    token TEXT, message TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS jobappagent_batches(
    batch_id TEXT PRIMARY KEY REFERENCES funnel_batches(id) ON DELETE CASCADE, user_id TEXT NOT NULL,
    applicant_id TEXT NOT NULL, discovered_at TEXT NOT NULL);`);
}

export function setAgentEnabled(db, uid, id, enabled) {
  if (!Object.hasOwn(campaignAgents,id) || typeof enabled !== 'boolean') throw Error('Choose an agent and a valid on/off setting.');
  db.prepare(`INSERT INTO agent_preferences VALUES (?,?,?) ON CONFLICT(user_id,agent)
    DO UPDATE SET enabled=excluded.enabled`).run(uid,id,Number(enabled));
}

export function agentEnabled(db, uid, id) {
  const pref=db.prepare('SELECT enabled FROM agent_preferences WHERE user_id=? AND agent=?').get(uid,id);
  if(pref) return pref.enabled===1;
  if(id==='pickle') return db.prepare('SELECT enabled FROM pickle_schedules WHERE user_id=?').get(uid)?.enabled===1;
  return true;
}

function supportedByThird(url) {
  try { return ['jobs.ashbyhq.com','boards.greenhouse.io','job-boards.greenhouse.io','jobs.lever.co','jobs.eu.lever.co'].includes(new URL(url).hostname); }
  catch { return false; }
}

// Prefer roles found by the agent's own search. Rotate the common queue so
// OG and JobAppAgent can also execute shared jobs using their own form paths.
// Pickle earns credit on its own discoveries, which use the common hosted submitter.
export function chooseAgentJob(db, uid, ranked, eligible) {
  const latest=db.prepare('SELECT agent FROM agent_assignments WHERE user_id=? ORDER BY assigned_at DESC,rowid DESC LIMIT 1').get(uid);
  const next=(ids.indexOf(latest?.agent)+1)%ids.length;
  const order=[...ids.slice(next),...ids.slice(0,next)].filter(id=>agentEnabled(db,uid,id));
  if (!order.length) return null;
  const assignment=db.prepare('SELECT agent FROM agent_assignments WHERE user_id=? AND job_id=?');
  const origin=db.prepare(`SELECT CASE WHEN j.batch_id IS NOT NULL THEN 'jobappagent' ELSE 'pickle' END AS agent
    FROM funnel_items f LEFT JOIN jobappagent_batches j ON j.batch_id=f.batch_id AND j.user_id=f.user_id AND j.applicant_id=f.applicant_id
    LEFT JOIN pickle_discovery_batches p ON p.batch_id=f.batch_id AND p.user_id=f.user_id AND p.applicant_id=f.applicant_id
    WHERE f.job_id=? AND f.user_id=? AND f.status!='duplicate' AND (j.batch_id IS NOT NULL OR p.batch_id IS NOT NULL) LIMIT 1`);
  const options=ranked.map(job=>{
    const saved=assignment.get(uid,job.id)?.agent;
    const owner=saved || (eligible(job) ? origin.get(job.id,uid)?.agent : 'og');
    return {job,owner,third:supportedByThird(job.url)};
  });
  for(const id of order) {
    const fit=entry=>id!=='jobappagent'||entry.third;
    const pick=options.find(entry=>entry.owner===id&&fit(entry)) ||
      (id!=='pickle' && options.find(entry=>!entry.owner&&fit(entry)));
    if(pick) return {job:pick.job,agent:id};
  }
  return null;
}

export function recordAgentClaim(db, job, agent, at) {
  if (!db.isTransaction) throw Error('An agent must claim inside the job transaction.');
  db.prepare('INSERT INTO agent_assignments VALUES(?,?,?,?) ON CONFLICT(job_id) DO NOTHING').run(job.id,job.user_id,agent,at);
}

export function agentOverview(db, uid, report) {
  const running = db.prepare(`SELECT 1 FROM automatic_campaigns c JOIN applicants a ON a.id=c.applicant_id AND a.user_id=c.user_id
    WHERE c.user_id=? AND c.enabled=1 AND c.mode='automatic' AND c.executor='hosted' AND a.consent=1
      AND COALESCE((SELECT running FROM autopilot_state WHERE user_id=c.user_id),1)=1`).get(uid);
  const stats = db.prepare(`SELECT a.agent,COUNT(DISTINCT t.job_id) AS attempted,
    SUM(j.status IN ('paused','needs_review')) AS held FROM agent_assignments a
    JOIN jobs j ON j.id=a.job_id AND j.user_id=a.user_id
    LEFT JOIN autonomous_attempts t ON t.job_id=j.id AND t.owner='hosted-worker'
    WHERE a.user_id=? GROUP BY a.agent`).all(uid);
  const agents=ids.map(id=>{
    const s=stats.find(x=>x.agent===id);
    return {id,name:campaignAgents[id],enabled:agentEnabled(db,uid,id),attempted:s?.attempted||0,held:s?.held||0,
      confirmed:report.configured ? report.agentConfirmed[id] : null,
      detail:id==='jobappagent' ? db.prepare('SELECT message FROM jobappagent_search WHERE user_id=?').get(uid)?.message||'' :
        id==='pickle' ? db.prepare('SELECT last_message FROM pickle_schedules WHERE user_id=?').get(uid)?.last_message||'' : ''};
  });
  return {agents,campaignEnabled:!!running,campaignConfirmed:report.totalConfirmed??null,
    unattributed:report.configured?report.totalConfirmed-agents.reduce((n,a)=>n+a.confirmed,0):null};
}
