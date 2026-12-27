import {scopedWorkEligibility,ontarioLocation,postingCountry} from './search-scope.js';
// Employer eligibility questions use explicit applicant answers, never model
// inference, search preferences, nationality or an inferred immigration status.
const clean=value=>String(value??'').normalize('NFKC').replace(/[\u2013\u2014]/g,'-').replace(/[?*✱\s]+$/g,'').replace(/\s+/g,' ').trim().toLowerCase();
export const EMPLOYMENT_KEYS={availability:'Available to start',canadaAuthorization:'Work authorization - Canada',canadaRestrictions:'Work authorization restrictions - Canada',canadaSponsorship:'Visa sponsorship now or in future - Canada',foreignAuthorization:'Work authorization - outside Canada',foreignSponsorship:'Visa sponsorship required - outside Canada',startup:'Start-up environment experience',over18:'Over 18 - applicant confirmed',currentEmployer:'Current employer',currentTitle:'Current job title'};
const yesNo=value=>/^(yes|no)$/i.test(String(value||'').trim())?String(value).trim().toLowerCase()==='yes'?'Yes':'No':null;
// A timing question can carry extra conditions. Recognize the subject broadly
// to keep it out of drafting, and map only the exact questions below to facts.
export function asksStartTiming(value){
 return /\bhow soon (?:(?:can|could) you (?:start|join)|are you available to (?:start|join))\b/i.test(String(value||''));
}
function questionKind(value){
 const q=clean(value);
 if(/^(?:your )?current(?:\s*\/\s*most recent| or most recent)? (?:company(?: name)?|employer(?: name)?)$/.test(q))return 'currentEmployer';
 if(/^(?:your )?current(?:\s*\/\s*most recent| or most recent)? (?:job )?title$/.test(q))return 'currentTitle';
 if(/^are you (?:over (?:the age of )?(?:18|eighteen)(?: years old| years of age)?|at least (?:18|eighteen)(?: years old| years of age)?)$/.test(q))return 'adult';
 if(/^(?:what are your salary expectations|(?:your )?(?:expected|desired) (?:annual )?salary)(?: in cad| \(cad\))?$/.test(q))return 'salary';
 if(/^do you have experience working in a start-up environment$/.test(q))return 'startup';
 if(/^are you physically located in canada and legally authorized to work in canada for any employer$/.test(q))return 'canadaAnyEmployer';
 if(/^are you (?:legally )?authori[sz]ed to work in canada without restrictions?$/.test(q))return 'canadaUnrestricted';
 if(/^will you now or in the future require (?:visa )?sponsorship (?:to work (?:in|within) canada|in order to begin or continue employment in (?:the )?canada)$/.test(q))return 'sponsorship';
 if(/^how soon (?:(?:can|could) you start|are you available to start)(?: work| employment| a new role)?$/.test(q))return 'startTiming';
 if(/^how soon (?:can|could) you (?:join|start) after (?:receiving|accepting) an offer$/.test(q))return 'offerTiming';
 if(/^(?:when (?:can|could) you start(?: a new role| work| employment)?|(?:what is your )?(?:earliest start date|availability to start|available to start|notice period))$/.test(q))return 'availability';
 if(/^will you be legally authori[sz]ed to work in the country in which you will be based for this role by your anticipated employment start date$/.test(q))return 'authorizationByStart';
 if(/^will you require employer sponsorship for a visa or work authori[sz]ation,? either now or in the future$/.test(q))return 'sponsorshipNowOrFuture';
 const foreign='(?:the )?(?:united states(?: of america)?|u\\.?s\\.?a?\\.?|usa|united kingdom|uk|germany|ireland|netherlands|the netherlands|france|australia|singapore|japan|sweden|denmark|switzerland|spain|portugal|poland|new zealand|united arab emirates|uae)';
 if(new RegExp('^are you (?:currently )?(?:legally )?(?:authori[sz]ed|eligible|permitted) to work in '+foreign+'$').test(q))return 'foreignAuthorizationNamed';
 if(new RegExp('^(?:will you now or in the future|do you(?: now or in the future)?) require (?:visa )?sponsorship(?: for (?:an? )?(?:employment )?visa(?: status)?)?(?: (?:to work )?in '+foreign+')$').test(q))return 'foreignSponsorshipNamed';
 const where='(?:canada|the country you are applying for|the (?:country|location) (?:where|in which) (?:the|this) (?:job|role|position) is (?:located|based)|this country)';
 if(new RegExp('^are you (?:legally )?(?:authori[sz]ed|eligible|permitted) to work in '+where+'$').test(q))return 'authorization';
 if(new RegExp('^(?:will you now or in the future|do you(?: now or in the future)?) require (?:visa )?sponsorship(?: for (?:an? )?(?:employment )?visa(?: status)?)?(?: in '+where+')?$').test(q))return 'sponsorship';
 return null;
}
function canadaJob(job){
 let m;try{m=JSON.parse(job?.job_metadata_json||'{}');}catch{return false;}
 const location=String(m.location||'');
 // Multi-country/global roles do not establish the country of employment.
 if(/\b(?:united states|us|usa|uk|united kingdom|france|germany|india|australia|worldwide|global|anywhere|europe)\b|\bu\.s\.?(?=\W|$)|\bOntario\s*,\s*(?:CA|OR)\b/i.test(location))return false;
 return /\b(?:canada|ontario|british columbia|alberta|quebec|nova scotia|new brunswick|manitoba|saskatchewan|newfoundland|prince edward island)\b/i.test(location)||ontarioLocation(location)&&/\bON\b/.test(location)||clean(m.country)==='canada'&&!location.includes('/');
}
// The one country outside Canada a job is located in, or null when unclear.
function foreignJobCountry(job){
 let m;try{m=JSON.parse(job?.job_metadata_json||'{}');}catch{return null;}
 const country=postingCountry(m.location||'');
 return country&&country!=='canada'?country:null;
}
function selectedCanadianRemoteJob(job,scope){
 // An explicit Canada remote-search choice can select the Canadian option in
 // a multi-country posting. Residence alone does not establish this choice,
 // and it never supplies the applicant's authorization or sponsorship facts.
 if(scope?.remoteFromCountry!=='canada'||!scope.authorizedCountries?.includes('canada'))return false;
 let metadata;try{metadata=JSON.parse(job?.job_metadata_json||'{}');}catch{return false;}
 if(metadata.remote!==true||!/\bcanada\b/i.test(metadata.location||''))return false;
 const posting={...metadata,title:job.title};
 return scopedWorkEligibility(posting,scope).eligible===true;
}
export function employmentContext(profile,job,scope=null,{annualSalaryTargetCAD}={}){
 let saved={},application={};try{saved=JSON.parse(profile?.answers_json||'{}');application=JSON.parse(job?.answers_json||'{}');}catch{}
 const storedTarget=saved['Minimum annual salary target (CAD)'];
 const salaryTarget=storedTarget===undefined||storedTarget===''?annualSalaryTargetCAD:/^\d+$/.test(String(storedTarget))?Number(storedTarget):null;
 const isCanada=canadaJob(job)||selectedCanadianRemoteJob(job,scope);
 return {canada:isCanada,foreignCountry:isCanada?null:foreignJobCountry(job),locatedInCanada:clean(saved.Country)==='canada',annualSalaryTargetCAD:Number.isSafeInteger(salaryTarget)&&salaryTarget>0&&salaryTarget<=10000000?salaryTarget:null,facts:Object.fromEntries(Object.values(EMPLOYMENT_KEYS).filter(k=>typeof saved[k]==='string').map(k=>[k,saved[k]])),application};
}
export function approvedEmploymentAnswer(field,profile){
 const context=profile?.employment_context;if(!context)return null;
 const question=field?.label||field?.ariaLabel||'',kind=questionKind(question);if(!kind)return null;
 // Field help can introduce a different country, attestation or time scope.
 // Leave such compound statements for explicit review.
 if(String(field.description||'').trim())return null;
 const entries=Object.entries(context.application||{}).filter(([q])=>clean(q)===clean(question));
 if(new Set(entries.map(([,a])=>clean(a))).size>1)return null;
 const exact=entries.length?String(entries[0][1]).trim():null;
 if(kind==='authorizationByStart'||kind==='sponsorshipNowOrFuture'){
  if(!context.canada)return null;
  const byStart=kind==='authorizationByStart';
  const answer=yesNo(exact??context.facts[byStart?EMPLOYMENT_KEYS.canadaAuthorization:EMPLOYMENT_KEYS.canadaSponsorship]);
  // Current permission meets a by-start requirement. Lacking it today does
  // not establish whether the applicant will gain it before starting.
  if(!answer||byStart&&!exact&&answer==='No')return null;
  return {kind:'employment',answer};
 }
 if(kind==='canadaAnyEmployer'||kind==='canadaUnrestricted'){
  if(!context.canada)return null;
  if(exact)return yesNo(exact)?{kind:'employment',answer:yesNo(exact)}:null;
  return (kind==='canadaUnrestricted'||context.locatedInCanada)&&yesNo(context.facts[EMPLOYMENT_KEYS.canadaAuthorization])==='Yes'&&clean(context.facts[EMPLOYMENT_KEYS.canadaRestrictions])==='no restrictions'?{kind:'employment',answer:'Yes'}:null;
 }
 if(kind==='startup'){const answer=yesNo(exact??context.facts[EMPLOYMENT_KEYS.startup]);return answer?{kind:'employment',answer}:null;}
 if(kind==='salary'){
  if(exact)return {kind:'employment',answer:exact};
  if(!context.canada||!context.annualSalaryTargetCAD||['number','select','combobox','radio'].includes(field.type))return null;
  // A saved minimum is a floor, not current pay, a currency conversion or an
  // hourly rate. State its currency, period and meaning in a plain text answer.
  return {kind:'employment',answer:'At least CAD '+context.annualSalaryTargetCAD.toLocaleString('en-CA')+' per year, depending on the role and total compensation.'};
 }
 if(kind==='currentEmployer'||kind==='currentTitle'){
  const saved=context.facts[EMPLOYMENT_KEYS[kind]],value=exact??saved;
  // Historical employment is not automatically current employment. Only the
  // dedicated current-profile fact or this application's explicit answer counts.
  if(exact&&saved&&clean(exact)!==clean(saved))return null;
  return typeof value==='string'&&value.trim()&&value.length<=200?{kind:'employment',answer:value.trim()}:null;
 }
 if(kind==='adult'){
  // Only an explicit age-threshold answer is usable. No inference from dates,
  // degree, work history, consent checkboxes, or another age threshold.
  const answer=yesNo(exact??context.facts[EMPLOYMENT_KEYS.over18]);
  // Not over 18 does not establish whether someone is at least 18.
  if(!exact&&answer==='No'&&/at least/i.test(question))return null;
  return answer?{kind:'employment',answer}:null;
 }
 if(kind==='startTiming'||kind==='offerTiming'){
  const answer=(exact??context.facts[EMPLOYMENT_KEYS.availability])?.trim();
  if(!answer||answer.length>120)return null;
  // An earliest calendar date or conditional availability does not define a
  // duration after a future offer. Preserve any answer saved for this job.
  const immediate=/^(?:available )?immediately\.?$/i.test(answer);
  if(kind==='offerTiming'&&exact===null&&!immediate)return null;
  if(field.type==='number'||field.type==='date'&&!/^\d{4}-\d{2}-\d{2}$/.test(answer))return null;
  if(immediate&&answer.toLowerCase()!=='immediately')return {kind:'employment',answer,qualifiedAnswers:['Immediately']};
  return {kind:'employment',answer};
 }
 if(kind==='availability'){
  const value=exact??context.facts[EMPLOYMENT_KEYS.availability];
  // A notice period is a duration, not a date or the word Immediately.
  if(/notice period/i.test(question)&&!exact)return null;
  if(!value||value.length>120)return null;
  return {kind:'employment',answer:value};
 }
 // Outside Canada: the applicant's saved facts for every country other than
 // Canada. Used only when the question names such a country, or when it asks
 // about the job's country and that is one known country outside Canada.
 if(kind==='foreignAuthorizationNamed'||kind==='foreignSponsorshipNamed'||!context.canada&&context.foreignCountry&&(kind==='authorization'||kind==='sponsorship')&&!/\bcanada\b/i.test(question)){
  const key=/uthorization/i.test(kind)?EMPLOYMENT_KEYS.foreignAuthorization:EMPLOYMENT_KEYS.foreignSponsorship;
  // Only the saved outside-Canada fact; an answer typed for another country never carries over.
  const answer=yesNo(context.facts[key]);return answer?{kind:'employment',answer}:null;
 }
 // Even exact application answers require a clear country, so identical
 // wording copied from an old job cannot assert authorization elsewhere.
 if(!context.canada)return null;
 if(kind==='authorization'&&exact&&/^yes, with (?:no restrictions|restrictions \(details to be provided later\))$/i.test(exact))return {kind:'employment',answer:exact};
 const key=kind==='authorization'?EMPLOYMENT_KEYS.canadaAuthorization:EMPLOYMENT_KEYS.canadaSponsorship;
 const answer=yesNo(exact??context.facts[key]);
 return answer?{kind:'employment',answer,...(kind==='authorization'&&answer==='Yes'&&clean(context.facts[EMPLOYMENT_KEYS.canadaRestrictions])==='no restrictions'?{qualifiedAnswers:['Yes, with no restrictions']}: {})}:null;
}
