import {randomUUID} from 'node:crypto';
import {pickleEmployers, runPicklePreview} from './pickle-engine.js';
import {createFunnelBatch} from './job-funnel.js';
import {safeFunnelURL} from './funnel-links.js';
import {currentSearchScope, roleFit, scopeLocationAllowed} from './search-scope.js';
import {technologyRole} from './tech-search.js';
import {companyApplicationPolicy} from './company-application-policy.js';

const DAY = 24 * 60 * 60 * 1000;
const LEASE = 30_000;
const iso = ms => new Date(ms).toISOString();

export function installPickleSchedule(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS pickle_schedules(
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    enabled INTEGER NOT NULL, employer TEXT NOT NULL, query TEXT NOT NULL,
    next_run_at TEXT NOT NULL, last_run_at TEXT, lease_token TEXT, lease_until TEXT,
    last_added INTEGER NOT NULL DEFAULT 0, last_message TEXT NOT NULL DEFAULT '');
    CREATE INDEX IF NOT EXISTS pickle_schedules_due ON pickle_schedules(next_run_at,user_id) WHERE enabled=1;
    CREATE TABLE IF NOT EXISTS pickle_discovery_batches(
      batch_id TEXT PRIMARY KEY REFERENCES funnel_batches(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL, applicant_id TEXT NOT NULL, employer TEXT NOT NULL,
      query TEXT NOT NULL, discovered_at TEXT NOT NULL);`);
}

export function getPickleSchedule(db, uid, clock=Date.now) {
  const r=db.prepare('SELECT * FROM pickle_schedules WHERE user_id=?').get(uid);
  return {enabled:!!r?.enabled, employer:r?.employer??'td', query:r?.query??'DevOps',
    lastRunAt:r?.last_run_at??null, nextRunAt:r?.enabled?r.next_run_at:null,
    lastAdded:r?.last_added??0, lastMessage:r?.lease_token && r.lease_until<=iso(clock())?
      'The last search was interrupted. The next daily check is scheduled.':r?.last_message??'',
    running:!!(r?.lease_token && r.lease_until>iso(clock()))};
}

export function setPickleSchedule(db, uid, input, clock=Date.now) {
  const old=getPickleSchedule(db,uid,clock);
  const {enabled,employer=old.employer,query=old.query}=input??{};
  if (typeof enabled!=='boolean' || !pickleEmployers.some(x=>x.id===employer) || typeof query!=='string' ||
      !/^[\p{L}\p{N}][\p{L}\p{N} #+.&-]{0,63}$/u.test(query.trim())) {
    throw Object.assign(new Error('Choose a listed employer, valid job search terms and an enabled setting.'),{status:400});
  }
  const terms=query.trim().replace(/ +/g,' ');
  db.prepare(`INSERT INTO pickle_schedules(user_id,enabled,employer,query,next_run_at) VALUES(?,?,?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET enabled=excluded.enabled,employer=excluded.employer,
    query=excluded.query,lease_token=NULL,lease_until=NULL,
    last_message=CASE WHEN lease_token IS NOT NULL THEN 'Settings changed before import.' ELSE last_message END
    WHERE enabled!=excluded.enabled OR employer!=excluded.employer OR query!=excluded.query`)
    .run(uid,Number(enabled),employer,terms,iso(clock()));
  return getPickleSchedule(db,uid,clock);
}

function activeOwner(db,uid) {
  const owner=db.prepare(`SELECT c.id AS campaign_id,p.id AS applicant_id,p.user_id
    FROM automatic_campaigns c JOIN applicants p ON p.id=c.applicant_id AND p.user_id=c.user_id
    WHERE c.user_id=? AND c.enabled=1 AND c.mode='automatic' AND c.executor='hosted'
    AND p.execution_mode='cloud' AND p.consent=1 AND trim(p.email)!='' AND trim(p.resume_path)!=''`).get(uid);
  if (!owner) return null;
  const scope=currentSearchScope(db,owner);
  return scope?.authorizedCountries.includes('canada')?{...owner,scope}:null;
}

function canadaLocation(location) {
  if (/\b(?:outside|except|excluding|not in)\s+canada\b/i.test(location)) return false;
  if (/\bCanada\b/i.test(location)) return true;
  if (/\b(?:United States|USA|California|Oregon|Ohio|Illinois|England|New York|Washington)\b/i.test(location)) return false;
  return /\b(?:Greater Toronto Area|Toronto|GTA|Mississauga|Markham|Vaughan|Brampton|Oakville|Scarborough|Etobicoke)\b(?:\s*[,–-]\s*(?:Ontario|ON)\b|$)/i.test(location) ||
    /\b(?:Montr[eé]al|Vancouver|Calgary|Edmonton|Ottawa|Winnipeg|Halifax|Waterloo)\s*,\s*(?:QC|BC|AB|ON|MB|NS|Quebec|Québec|British Columbia|Alberta|Ontario|Manitoba|Nova Scotia)\b/i.test(location);
}

function freshLinks(db,owner,jobs) {
  const already=db.prepare(`SELECT 1 FROM funnel_items WHERE user_id=? AND applicant_id=? AND url=?
    UNION ALL SELECT 1 FROM jobs WHERE user_id=? AND applicant_id=? AND normalized_url=? LIMIT 1`);
  const links=new Set();
  for (const job of jobs.slice(0,20)) {
    if (!job?.url||!canadaLocation(job.location)||!scopeLocationAllowed(job,owner.scope)||
        !technologyRole(job.title)||!roleFit(job.title,owner.scope).fit) continue;
    const url=safeFunnelURL(job.url);
    if (already.get(owner.user_id,owner.applicant_id,url,owner.user_id,owner.applicant_id,url)) continue;
    const candidate={...job,user_id:owner.user_id,applicant_id:owner.applicant_id,normalized_url:url};
    if (!companyApplicationPolicy(db,owner.applicant_id,candidate).allowed) continue;
    links.add(url);
    if (links.size===3) break;
  }
  return [...links];
}

export async function runPickleScheduleTick(db,{search=runPicklePreview,clock=Date.now}={}) {
  const start=clock(), at=iso(start);
  const due=db.prepare(`SELECT user_id,employer,query FROM pickle_schedules WHERE enabled=1 AND next_run_at<=?
    ORDER BY next_run_at,user_id LIMIT 1`).get(at);
  if (!due) return null;
  const uid=due.user_id,token=randomUUID();
  const claim=db.prepare(`UPDATE pickle_schedules SET lease_token=?,lease_until=?,last_run_at=?,next_run_at=?,
    last_added=0,last_message='Search started.' WHERE user_id=? AND enabled=1 AND employer=? AND query=?
    AND next_run_at<=? AND (lease_token IS NULL OR lease_until<=?)`).run(
    token,iso(start+LEASE),at,iso(start+DAY),uid,due.employer,due.query,at,at);
  if (!claim.changes) return null;
  const finish=(added,message)=>db.prepare(`UPDATE pickle_schedules SET lease_token=NULL,lease_until=NULL,
    last_added=?,last_message=? WHERE user_id=? AND lease_token=?`).run(added,message,uid,token);
  try {
    const owner=activeOwner(db,uid);
    if (!owner) {
      finish(0,'Waiting for an active hosted campaign with an eligible saved profile and search.');
      return {added:0};
    }
    const found=await search({employer:due.employer,query:due.query});
    db.exec('BEGIN IMMEDIATE');
    try {
      const stillClaimed=db.prepare('SELECT 1 FROM pickle_schedules WHERE user_id=? AND enabled=1 AND lease_token=? AND lease_until>?')
        .get(uid,token,iso(clock()));
      const current=stillClaimed?activeOwner(db,uid):null;
      let batch;
      if (current?.campaign_id===owner.campaign_id && current.applicant_id===owner.applicant_id) {
        const links=freshLinks(db,current,found.jobs);
        if (links.length) {
          batch=createFunnelBatch(db,uid,{applicant_id:current.applicant_id,links:links.join('\n')});
          db.prepare('INSERT INTO pickle_discovery_batches VALUES(?,?,?,?,?,?)')
            .run(batch.id,uid,current.applicant_id,due.employer,due.query,iso(clock()));
        }
      }
      const added=batch?.added??0;
      finish(added,current ? (added?'Added to the application queue.':'No new matching Canadian openings.') :
        'Search stopped before import because the campaign, settings or lease changed.');
      db.exec('COMMIT');
      return {added,batchId:batch?.id??null};
    } catch(error) {db.exec('ROLLBACK');throw error;}
  } catch(error) {
    finish(0,'Search did not finish. The next daily check is scheduled.');
    throw error;
  }
}
