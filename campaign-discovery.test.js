import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {currentSearchScope,normalizeSearchScope,scopedWorkEligibility} from './search-scope.js';
const work=mkdtempSync(join(tmpdir(),'applypilot-worldwide-'));
process.env.DATABASE_PATH=join(work,'test.sqlite');
const {db}=await import('./db.js');
const {configureCampaignDiscovery}=await import('./campaign-discovery.js');
const {runSearch}=await import('./discovery.js');
after(()=>{db.close();rmSync(work,{recursive:true,force:true});});
function add(id,answers={}) {
  db.prepare("INSERT INTO users VALUES(?,?,'unused','2026')").run(id,id+'@fixture.org');
  db.prepare("INSERT INTO applicants(id,user_id,name,email,location,focus,answers_json,created_at) VALUES(?,?,'Fixture',?,'Toronto, Ontario, Canada','Platform Engineer',?,'2026')").run(id,id,id+'@fixture.org',JSON.stringify(answers));
}
test('preview does not mutate, start is idempotent and saving results never enables application queuing',async()=>{
 add('owner',{'Work authorization - Canada':'Yes'});const req={applicant_id:'owner'};
 const preview=configureCampaignDiscovery(db,'owner',{...req,action:'preview'});
 assert.equal(preview.id,null);assert.equal(preview.scope.remoteWorldwide,true);assert.ok(preview.scope.localPlaces.includes('toronto'));
 assert.equal(preview.scope.foreignSponsorship,undefined);assert.equal(preview.scope.minimumAnnualCAD,undefined);
 assert.ok(scopedWorkEligibility({title:'Platform Engineer',remote:true,location:'Worldwide',description:'Fully remote worldwide.'},preview.scope).eligible);
 assert.ok(!scopedWorkEligibility({title:'Platform Engineer',remote:true,location:'United States',description:'US-only remote.'},preview.scope).eligible);
 const one=configureCampaignDiscovery(db,'owner',{...req,action:'start'});assert.equal(one.id,configureCampaignDiscovery(db,'owner',{...req,action:'start'}).id);
 const search=db.prepare('SELECT enabled,auto_queue,discovery_only FROM searches WHERE id=?').get(one.id);
 assert.deepEqual({...search},{enabled:1,auto_queue:0,discovery_only:1});
 assert.equal(db.prepare('SELECT COUNT(*) n FROM pipeline_preferences').get().n,0);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM automatic_campaigns').get().n,0);
 db.prepare("UPDATE applicants SET answers_json='{}' WHERE id='owner'").run();
 assert.equal(currentSearchScope(db,{user_id:'owner',applicant_id:'owner'}),null);
 assert.match((await runSearch(one.id,'owner')).errors[0],/authorization/);
 assert.equal(db.prepare('SELECT enabled FROM searches WHERE id=?').get(one.id).enabled,0);
});
test('prior location, salaries, sponsorship, board sources and submission scope stay intact',()=>{
 add('other',{'Work authorization - Canada':'Yes'});
 const scope=normalizeSearchScope({roles:['SRE'],localPlaces:['Ontario'],remotePlaces:['canada'],remoteFromCountry:'canada',authorizedCountries:['canada'],
   minimumAnnualCAD:130000,foreignSponsorship:true,foreignWorkplaces:['remote','hybrid'],allowEmploymentFallback:true});
 db.prepare("INSERT INTO searches(id,user_id,applicant_id,instruction,boards_json,scope_json,created_at) VALUES('active','other','other','saved',?,?, '2025')").run('["https://jobs.lever.co/fixture"]',JSON.stringify(scope));
 const started=configureCampaignDiscovery(db,'other',{action:'start',applicant_id:'other'});
 assert.equal(started.scope.minimumAnnualCAD,130000);assert.deepEqual(started.scope.foreignWorkplaces,['remote','hybrid']);
 assert.deepEqual(started.scope.localPlaces,['ontario']);assert.deepEqual(started.scope.roles,['SRE']);
 assert.equal(db.prepare('SELECT boards_json FROM searches WHERE id=?').get(started.id).boards_json,'["https://jobs.lever.co/fixture"]');
 assert.deepEqual(currentSearchScope(db,{user_id:'other',applicant_id:'other'}),scope);
 assert.equal(db.prepare("SELECT enabled FROM searches WHERE id='active'").get().enabled,1);
});
test('Canadian residence or another owner cannot supply the missing authorization fact',()=>{
 add('missing');assert.throws(()=>configureCampaignDiscovery(db,'missing',{applicant_id:'missing',action:'start'}),/authorization/);
 assert.throws(()=>configureCampaignDiscovery(db,'missing',{applicant_id:'other',action:'start'}),/authorization/);
});
