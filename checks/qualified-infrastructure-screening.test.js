import test from 'node:test';
import assert from 'node:assert/strict';
import {matches,matchAssessment} from '../matching.js';
import {normalizeSearchScope,scopeIntent,roleFit} from '../search-scope.js';
import {jobIntelligence} from '../job-intelligence.js';

const scope=normalizeSearchScope({
 roles:['DevOps Engineer','Staff Infrastructure Engineer'],localPlaces:['Toronto'],remotePlaces:['Canada'],
 remoteFromCountry:'canada',authorizedCountries:['canada'],allowEmploymentFallback:true
});
const intent=scopeIntent(scope);
const posting=(title,location='Toronto, Canada')=>({title,location,description:'Full-time work with our engineering team.'});

test('security and reordered infrastructure engineering specialties survive intake and the pre-application recheck',()=>{
 for(const title of ['DevSecOps Engineer','Staff Software Engineer, Infrastructure','Staff SWE, Infra']){
  const result=jobIntelligence(posting(title),intent);
  assert.equal(result.matched,true,title);
  assert.equal(result.strong,true,title);
  assert.equal(result.eligibility.eligible,true,title);
  assert.equal(roleFit(title,scope).fit,true,title);
 }
});

test('screening describes the failing constraint and preserves level, occupation and Canadian eligibility',()=>{
 assert.equal(matchAssessment(posting('Senior Frontend Developer'),intent).mismatch,'title');
 assert.equal(matchAssessment(posting('DevSecOps Engineer','Paris, France'),intent).mismatch,'location');
 assert.equal(matchAssessment(posting('DevSecOps Engineer',''),intent).mismatch,'location');
 for(const title of ['Director of DevSecOps','DevSecOps Sales Engineer','Intern, DevSecOps Engineer']){
  assert.equal(matchAssessment(posting(title),intent).strong,false,title);
 }
 const us=jobIntelligence({...posting('DevSecOps Engineer','Remote Canada'),description:'Must be authorized to work in the United States.'},intent);
 assert.equal(us.eligibility.eligible,false);
 assert.equal(matches(posting('Frontend Software Engineer'),intent),false);
});

test('an explicitly allowed sponsored on-site role is screened by its actual eligibility',()=>{
 const onsite=scopeIntent(normalizeSearchScope({...scope,foreignSponsorship:true,foreignWorkplaces:['on-site']}));
 const sponsored={...posting('DevSecOps Engineer','Paris, France'),description:'We offer visa sponsorship.'};
 assert.equal(matches(sponsored,onsite),true);
 assert.equal(matches(sponsored,intent),false);
 assert.equal(matches({...sponsored,description:'No visa sponsorship is available.'},onsite),false);
});

test('an exact-role Canada/GTA search retains reordered infrastructure roles and separates seniority from fit',()=>{
 const exactScope=normalizeSearchScope({...scope,roles:['Senior DevOps Engineer','Site Reliability Engineer',
  'Cloud Engineer','Platform Engineer','Infrastructure Engineer','Cloud Support Engineer','Technical Support Engineer',
  'Production Support Engineer','Linux Systems Administrator','MLOps Engineer'],aliases:[],includeRelatedRoles:false,
  localPlaces:['Toronto','Richmond Hill','Markham','Vaughan'],remoteWorldwide:true});
 const exactIntent=scopeIntent(exactScope);
 for(const title of ['DevSecOps Engineer','Senior DevSecOps Engineer','Software Engineer, Infrastructure']){
  assert.equal(jobIntelligence(posting(title),exactIntent).strong,true,title);
  assert.equal(roleFit(title,exactScope).fit,true,title);
 }
 const staff=jobIntelligence(posting('Staff Software Engineer, Infrastructure'),exactIntent);
 assert.equal(staff.matched,true);
 assert.equal(staff.strong,false,'staff level was not selected');
 const security=jobIntelligence(posting('Senior Security Developer, Cloud Security'),exactIntent);
 assert.equal(security.matched,false,'cloud security alone does not establish an infrastructure engineering role');
});
