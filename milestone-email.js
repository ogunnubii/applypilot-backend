import {createHash} from 'node:crypto';
import {canEmailAccount} from './account-policy.js';
import {campaignAttribution} from './campaign-attribution.js';
import {emailConfigured,submissionRecipient} from './notifications.js';

const retryDelay = 5 * 60 * 1000;
// Resend retains a deduplication key for 24h. Leave room for clock skew.
const retryWindow = 23 * 60 * 60 * 1000;

export function installMilestoneEmail(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS campaign_milestone_emails(
    user_id TEXT NOT NULL REFERENCES users(id), threshold INTEGER NOT NULL CHECK(threshold=50),
    recipient TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'watching',
    payload TEXT, first_attempt INTEGER, next_attempt INTEGER NOT NULL DEFAULT 0,
    provider_id TEXT, sent_at TEXT, last_error TEXT,
    PRIMARY KEY(user_id,threshold))`);
}

// The operator enrolls a specific owner only on explicit request. The caller
// cannot supply an address or cause an unrelated account to receive mail.
export function enrollMilestoneEmail(db,userId,threshold=50) {
  if (threshold !== 50) throw Error('The supported campaign milestone is 50.');
  const user = db.prepare('SELECT email FROM users WHERE id=?').get(userId);
  if (!user || !canEmailAccount(db,userId)) throw Error('Mailbox ownership must be verified.');
  const recipient = submissionRecipient(user.email);
  if (!recipient) throw Error('The account needs an email address.');
  if (!campaignAttribution(db,userId).configured) throw Error('Configure the receipt scorecard first.');
  db.prepare(`INSERT INTO campaign_milestone_emails(user_id,threshold,recipient)
    VALUES(?,?,?) ON CONFLICT(user_id,threshold) DO NOTHING`).run(userId,threshold,recipient);
  const row = db.prepare('SELECT state,recipient FROM campaign_milestone_emails WHERE user_id=? AND threshold=?').get(userId,threshold);
  if (row.recipient !== recipient) throw Error('The account email changed since enrollment.');
  return row;
}

export async function sendMilestoneEmails(db,{env=process.env,fetchImpl=fetch,time=Date.now()}={}) {
  const configured = emailConfigured(env);
  const rows = db.prepare(`SELECT m.* FROM campaign_milestone_emails m JOIN users u ON u.id=m.user_id
    WHERE m.state IN ('watching','ready','pending') AND m.next_attempt<=? AND lower(trim(u.email))=m.recipient`).all(time);
  let sent = 0;
  for (const row of rows) {
    if (!canEmailAccount(db,row.user_id)) continue;
    const identity = [row.user_id,row.threshold];
    if (row.first_attempt !== null && time - row.first_attempt >= retryWindow) {
      db.prepare(`UPDATE campaign_milestone_emails SET state='review',last_error='Delivery uncertain; check provider logs.'
        WHERE user_id=? AND threshold=? AND state='pending' AND next_attempt<=?`).run(...identity,time);
      continue;
    }
    if (row.state === 'watching') {
      const score = campaignAttribution(db,row.user_id);
      if (!score.configured || score.totalConfirmed < row.threshold) continue;
      db.prepare("UPDATE campaign_milestone_emails SET state='ready' WHERE user_id=? AND threshold=? AND state='watching'").run(...identity);
    }
    if (!configured) continue;
    const payload = row.payload || JSON.stringify({
      from:env.BLOCKER_EMAIL_FROM,to:[row.recipient],
      subject:`ApplyPilot reached ${row.threshold} confirmed applications`,
      text:`Your ApplyPilot tracker reached ${row.threshold} confirmed job applications.\n\nView your applications: ${new URL('/assistant',env.PUBLIC_ORIGIN)}`
    });
    // Persist both the frozen body and a short lease before any network I/O.
    const claimed = db.prepare(`UPDATE campaign_milestone_emails SET state='pending',payload=COALESCE(payload,?),
      first_attempt=COALESCE(first_attempt,?),next_attempt=?
      WHERE user_id=? AND threshold=? AND state IN ('ready','pending') AND next_attempt<=?`).run(
      payload,time,time+retryDelay,...identity,time);
    if (!claimed.changes) continue;
    const key = createHash('sha256').update(JSON.stringify(identity)).digest('hex');
    try {
      const response = await fetchImpl('https://api.resend.com/emails',{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
        headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'applypilot-milestone-'+key},
        body:payload
      });
      if (!response.ok) throw Error('Email provider returned HTTP '+response.status);
      const {id} = await response.json();
      if (typeof id !== 'string' || !id.trim()) throw Error('Email provider acknowledgment missing.');
      db.prepare(`UPDATE campaign_milestone_emails SET state='sent',sent_at=?,provider_id=?,last_error=NULL
        WHERE user_id=? AND threshold=? AND state='pending'`).run(new Date(time).toISOString(),id,...identity);
      sent++;
    } catch {
      db.prepare(`UPDATE campaign_milestone_emails SET last_error='Delivery unconfirmed; retry with the same provider key.'
        WHERE user_id=? AND threshold=? AND state='pending' AND next_attempt=?`).run(...identity,time+retryDelay);
    }
  }
  return {configured,sent};
}
