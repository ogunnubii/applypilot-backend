import {randomUUID} from 'node:crypto';
import {normalizeSearchScope,ontarioLocation} from './search-scope.js';
import {parseIntent} from './discovery.js';
import {canDiscoverFromCanada} from './tech-search.js';

const localGta = ['Toronto','Greater Toronto','GTA','York Region','North York','Etobicoke','Scarborough','Vaughan','Markham','Richmond Hill','Aurora','Newmarket','Mississauga','Brampton','Oakville','Burlington','Pickering','Ajax','Whitby','Oshawa','Milton','Caledon'];
const instruction = 'Worldwide remote discovery from Canada using saved roles';

export function configureCampaignDiscovery(db,uid,{applicant_id,action,include_sponsored_remote=false}={}) {
  if (!['preview','start'].includes(action)) throw Error('Choose preview or start for worldwide discovery.');
  db.exec(action === 'start' ? 'BEGIN IMMEDIATE' : 'BEGIN');
  try {
    const applicant = db.prepare('SELECT * FROM applicants WHERE user_id=? AND id=?').get(uid,applicant_id);
    if (!applicant || !canDiscoverFromCanada(applicant)) throw Error('Save Yes for Work authorization - Canada in the applicant profile.');
    const saved = db.prepare(`SELECT * FROM searches WHERE user_id=? AND applicant_id=? AND enabled=1
      AND discovery_only=0 AND scope_json IS NOT NULL ORDER BY created_at DESC,id DESC LIMIT 1`).get(uid,applicant_id);
    const prior = saved && normalizeSearchScope(JSON.parse(saved.scope_json));
    const autoRoles = db.prepare('SELECT instruction FROM searches WHERE user_id=? AND applicant_id=? AND auto_generated=1 ORDER BY created_at DESC LIMIT 1').get(uid,applicant_id);
    const roleText = applicant.focus?.trim() || autoRoles?.instruction;
    if (!prior && !roleText) throw Error('Save target roles in the profile or upload a resume with recognized roles.');
    const inGta = ontarioLocation(applicant.location) && localGta.some(place => new RegExp('\\b' + place + '\\b','i').test(applicant.location || ''));
    const scope = normalizeSearchScope({...(!prior && include_sponsored_remote===true ? {foreignSponsorship:true,foreignWorkplaces:['remote']} : {}),...prior, roles:prior?.roles ?? parseIntent(roleText).roles,
      localPlaces:prior?.localPlaces ?? (inGta ? localGta : []),remotePlaces:[...new Set([...(prior?.remotePlaces||[]),'canada'])],
      remoteWorldwide:true, remoteFromCountry:'canada', authorizedCountries:[...new Set([...(prior?.authorizedCountries||[]),'canada'])],
      allowEmploymentFallback:prior?.allowEmploymentFallback ?? true, preferRemote:true,preferBusinessContract:true});
    const existing = db.prepare('SELECT id,enabled FROM searches WHERE user_id=? AND applicant_id=? AND discovery_only=1 LIMIT 1').get(uid,applicant_id);
    const locations = scope.localPlaces.length ? ', plus the saved local work area' : '';
    const foreign = scope.foreignSponsorship ? ' Includes advertised foreign sponsorship for the saved work arrangements.' : '';
    const summary = 'Searches employer boards for ' + scope.roles.join(', ') + ' where the posting permits remote work from Canada' + locations + '.' + foreign;
    const result = {summary,scope,enabled:!!existing?.enabled,id:existing?.id || null};
    if (action === 'start') {
      result.id ||= randomUUID();
      if (existing) db.prepare('UPDATE searches SET enabled=1,auto_queue=0,scope_json=?,boards_json=? WHERE id=?').run(JSON.stringify(scope),saved?.boards_json || '[]',existing.id);
      else db.prepare(`INSERT INTO searches(id,user_id,applicant_id,instruction,boards_json,scope_json,discovery_only,auto_queue,enabled,created_at)
        VALUES(?,?,?,?,?,?,1,0,1,?)`).run(result.id,uid,applicant_id,instruction,saved?.boards_json||'[]',JSON.stringify(scope),new Date().toISOString());
      result.enabled = true;
    }
    db.exec('COMMIT'); return result;
  } catch(error) { db.exec('ROLLBACK'); throw error; }
}
