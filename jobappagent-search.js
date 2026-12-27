import {randomUUID} from 'node:crypto';
import {activeOwner,freshLinks} from './pickle-schedule.js';
import {createFunnelBatch} from './job-funnel.js';
import {agentEnabled} from './campaign-agents.js';

// Public employer boards only. Each search rotates independently of OG's
// saved searches and Pickle's employer/query rotation.
const boards=[
  'https://jobs.lever.co/caseware','https://jobs.ashbyhq.com/hiive','https://job-boards.greenhouse.io/gitlab',
  'https://jobs.ashbyhq.com/top-hat','https://jobs.lever.co/newton','https://job-boards.greenhouse.io/grafanalabs',
  'https://jobs.ashbyhq.com/hopper','https://jobs.lever.co/smiledigitalhealth','https://job-boards.greenhouse.io/cloudflare',
  'https://jobs.ashbyhq.com/n8n','https://job-boards.greenhouse.io/elastic','https://jobs.ashbyhq.com/supabase'
];
const iso=ms=>new Date(ms).toISOString();

export async function runJobAppAgentSearch(db,{list,clock=Date.now}={}) {
  const start=clock(), now=iso(start), token=randomUUID();
  const due=db.prepare(`SELECT c.user_id,COALESCE(s.cursor,0) AS cursor FROM automatic_campaigns c
    JOIN applicants a ON a.id=c.applicant_id AND a.user_id=c.user_id
    LEFT JOIN jobappagent_search s ON s.user_id=c.user_id
    LEFT JOIN agent_preferences p ON p.user_id=c.user_id AND p.agent='jobappagent'
    LEFT JOIN autopilot_state m ON m.user_id=c.user_id
    WHERE c.enabled=1 AND c.mode='automatic' AND c.executor='hosted' AND a.consent=1 AND a.execution_mode='cloud'
    AND COALESCE(p.enabled,1)=1 AND COALESCE(m.running,1)=1 AND (s.next_at IS NULL OR s.next_at<=?)
    ORDER BY COALESCE(s.next_at,''),c.user_id LIMIT 1`).get(now);
  if(!due) return;
  const uid=due.user_id, board=boards[due.cursor%boards.length];
  const claimed=db.prepare(`INSERT INTO jobappagent_search(user_id,cursor,next_at,token,message) VALUES (?,?,?,?,'Searching an employer board.')
    ON CONFLICT(user_id) DO UPDATE SET cursor=excluded.cursor,next_at=excluded.next_at,token=excluded.token,message=excluded.message
    WHERE jobappagent_search.next_at<=?`).run(uid,due.cursor+1,iso(start+10*60_000),token,now);
  if(!claimed.changes) return;
  const finish=message=>db.prepare('UPDATE jobappagent_search SET token=NULL,message=? WHERE user_id=? AND token=?').run(message,uid,token);
  try {
    const owner=activeOwner(db,uid);
    if(!owner){finish('Waiting for an eligible saved profile and search.');return;}
    const read=list || (await import('./discovery.js')).listBoard;
    const openings=await read(board);
    db.exec('BEGIN IMMEDIATE');
    try {
      const live=activeOwner(db,uid);
      if(!live||live.applicant_id!==owner.applicant_id||live.campaign_id!==owner.campaign_id||!agentEnabled(db,uid,'jobappagent')||
        db.prepare('SELECT running FROM autopilot_state WHERE user_id=?').get(uid)?.running===0||
        !db.prepare('SELECT 1 FROM jobappagent_search WHERE user_id=? AND token=? AND next_at>?').get(uid,token,iso(clock()))){
        finish('Search settings changed before import.'); db.exec('COMMIT'); return;
      }
      // Screen the employer's entire listing before the shared bounded intake.
      const links=freshLinks(db,live,openings.filter(job=>typeof job.title==='string'&&job.url),{scanLimit:500});
      let added=0;
      if(links.length){
        const batch=createFunnelBatch(db,uid,{applicant_id:live.applicant_id,links:links.join('\n')});
        db.prepare('INSERT INTO jobappagent_batches VALUES(?,?,?,?)').run(batch.id,uid,live.applicant_id,iso(clock()));
        added=batch.added;
      }
      finish(`Checked ${board.split('/').at(-1)}. ${added} new matching opening${added===1?'':'s'}.`);
      db.exec('COMMIT');
    } catch(error){db.exec('ROLLBACK');throw error;}
  } catch(error){finish('Employer search was interrupted. The next board is scheduled.');throw error;}
}
