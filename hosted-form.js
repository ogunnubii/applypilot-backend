import {fieldKind,knownAnswer,normalize,optionMatches,savedAnswer,sensitive} from './local-policy.js';
import {approvedEmploymentAnswer,asksStartTiming} from './employment-answers.js';

// Hosted automation is deliberately narrower than the answer library. These
// are stable contact/profile facts; employment eligibility, compensation and
// voluntary self-identification always remain human decisions.
const PROFILE_KINDS=new Set(['name','first','last','email','phone','location','timezone','city','region','country','postal','linkedin','github','website','school','degree','discipline']);
const CANONICAL={name:'Full name',first:'First name',last:'Last name',email:'Email address',phone:'Phone number',location:'Current location',timezone:'Time zone',city:'City',region:'Province / State',country:'Country',postal:'Postal code',linkedin:'LinkedIn',github:'GitHub',website:'Website',school:'School',degree:'Degree',discipline:'Field of study'};
const AUTOCOMPLETE={name:'name','given-name':'first','family-name':'last',email:'email',tel:'phone','address-level2':'city','address-level1':'region','postal-code':'postal','country-name':'country'};

function policyText(value){return String(value||'').normalize('NFKC').replace(/([a-z\d])([A-Z])/g,'$1 $2').replace(/[_/.*?\u2731:()-]+/g,' ').replace(/\s+/g,' ').trim();}
const THIRD_PARTY_CONTACT=/\b(?:emergency|alternate|secondary) contact\b|\b(?:reference|referee|recommender|supervisor|manager|recruiter|parent|guardian|spouse|partner|employer|company)(?:'s)?\b|\b(?:next of kin|contact (?:person|for another person))\b/i;
const GENERIC_QUESTION=/^(?:(?:please )?(?:select|choose)(?: one| an? option| one of the following)?(?: below)?|(?:please )?make a selection|selection|option|required field)$/i;

export function protectedHostedQuestion(value){
 const q=policyText(value);
 return asksStartTiming(q)||sensitive(q)||/\b(?:captcha|security question|assessment|test question|quiz|date of birth|birth date|age|race|racial|ethnic(?:ity)?|ancestry|national origin|country of origin|nationality|hispanic|latin(?:o|a|x)|indigenous|aboriginal|native american|gender|male|female|non binary|transgender|sex(?:ual orientation)?|pronouns?|lgbtq?|disabilit(?:y|ies)|veteran|military status|religion|marital status|voluntary self identification|equal employment|eeo|salary|compensation|desired pay|expected pay|pay expectation|pay rate|hourly rate|wages?|remuneration|bonus|equity|work authori[sz](?:ation|ed)|authori[sz]ed to work|eligible to work|work eligibility|employment eligibility|right to work|permission to work|legally (?:permitted|allowed|eligible) to work|work permit|sponsor(?:ship)?|sponorship|visa|citizen(?:ship)?|immigration|criminal|convict(?:ed|ion)|felony|background check|security clearance|consent|agree|agreement|accept(?:ance)?|acknowledg(?:e|ement)|certif(?:y|ication)|attest(?:ation)?|declar(?:e|ation)|signature|arbitration|non compete|conflict of interest)\b/i.test(q)||/\b(?:over|at least)\s+(?:18|eighteen)\b/i.test(q);
}

const textParts=field=>[field?.label,field?.ariaLabel,field?.name,field?.id,field?.placeholder].map(x=>String(x||'').trim()).filter(Boolean);
const autocompleteKind=field=>AUTOCOMPLETE[String(field?.autocomplete||'').toLowerCase().trim().split(/\s+/).pop()];

// Exact personal-profile wording observed on hosted employer forms. Keep this
// anchored: a legal declaration, another person's name or relocation preference
// is not the applicant's saved name/current location.
function profileKind(value){
 const spaced=policyText(value),q=spaced.toLowerCase().replace(/^(?:applicant|candidate|user|profile)\s+/,'').replace(/\s+required$/,'');
 // These observed labels explicitly accept alternative professional links.
 // LinkedIn is one accepted choice, so use the saved LinkedIn fact unchanged.
 if(/^(?:linkedin profile or website|linkedin, portfolio, personal website, github)$/.test(q.replace(/\blinked in\b/g,'linkedin').replace(/\bgit hub\b/g,'github')))return 'linkedin';
 // Some employer forms spell the capital I as a lower-case l. Recognize only
 // the personal profile label; declarations and third-party contacts stay held.
 if(/^(?:your )?linkedln(?: profile)?(?: url| link)?$/.test(q))return 'linkedin';
 const direct=fieldKind(value)||fieldKind(spaced)||fieldKind(q);if(direct)return direct;
 if(/^(?:(?:please )?(?:enter|provide) )?(?:your )?(?:(?:full )?legal name|legal full name)$/.test(q))return 'name';
 if(/^(?:your )?full name legal$/.test(q))return 'name';
 if(/^(?:your )?legal (?:first|given) name$/.test(q))return 'first';
 if(/^(?:your )?legal (?:last|family) name$/.test(q))return 'last';
 if(/^(?:where are you (?:currently )?(?:located|based)|where do you live|what is your current location|(?:please )?(?:enter|provide) your current location|your current location)$/.test(q))return 'location';
 return null;
}

export function hostedFieldKind(field){
 if(field?.ambiguous||field?.contextRequired)return null;
 const parts=textParts(field),context=policyText([...parts,field?.description||''].join(' '));if(protectedHostedQuestion(context)||THIRD_PARTY_CONTACT.test(context))return null;
 const kinds=parts.map(profileKind).filter(Boolean);
 const token=autocompleteKind(field);if(token)kinds.push(token);
 const type=String(field?.type||'').toLowerCase();if(type==='email')kinds.push('email');if(type==='tel')kinds.push('phone');
 const unique=[...new Set(kinds)];
 if(unique.some(kind=>['location','timezone'].includes(kind))&&/\b(?:relocat(?:e|ed|ing|ion)|preferred|preference|willing|availability|available to|overlap|work schedule)\b/i.test(context))return null;
 return unique.length===1&&PROFILE_KINDS.has(unique[0])?unique[0]:null;
}

function trustedAnswer(kind,profile,answers){
 if(kind==='timezone')return knownAnswer(CANONICAL[kind],profile,answers);
 const direct=knownAnswer(CANONICAL[kind],profile,{});
 const saved=[...new Set(Object.entries(answers||{}).filter(([question,value])=>profileKind(question)===kind&&!protectedHostedQuestion(question)&&!THIRD_PARTY_CONTACT.test(policyText(question))&&['string','number','boolean'].includes(typeof value)&&String(value).trim()).map(([,value])=>String(value).trim()))];
 const comparable=value=>{
  if(kind==='phone'){
   const phone=String(value).trim().replace(/[\s().-]/g,'');
   // Formatting is not a conflicting fact. Local ten-digit numbers may
   // match +1 only when the applicant explicitly lives in Canada.
   const canada=/\bcanada\s*$/i.test(String(profile?.location||''))||/^canada$/i.test(String(profile?.country||answers?.Country||'').trim());
   if(canada&&/^(?:\+?1)?[2-9]\d{2}[2-9]\d{6}$/.test(phone))return '+1'+phone.slice(-10);
   if(/^\+?\d+$/.test(phone))return phone;
   return String(value).trim();
  }
  if(kind==='linkedin')try{
   const url=new URL(String(value));
   if(['http:','https:'].includes(url.protocol)&&['linkedin.com','www.linkedin.com'].includes(url.hostname)&&!url.username&&!url.password&&!url.port&&/^\/in\/[^/]+\/?$/.test(url.pathname)&&[...url.searchParams.keys()].every(key=>key.startsWith('utm_')))
    return 'linkedin.com'+url.pathname.replace(/\/$/,'').toLowerCase();
  }catch{}
  return normalize(value);
 };
 const normalized=new Set(saved.map(comparable));if(normalized.size>1)return null;
 if(direct&&saved.length&&comparable(direct)!==comparable(saved[0]))return null;
 return direct||saved[0]||null;
}

export function hostedFieldAnswer(field,profile,answers={}){
 if(field?.ambiguous||field?.contextRequired)return null;
 const employment=approvedEmploymentAnswer(field,profile);if(employment)return employment;
 const kind=hostedFieldKind(field);if(!kind)return null;
 const answer=trustedAnswer(kind,profile,answers);return answer===null?null:{kind,answer:String(answer)};
}

function questionFor(field){return textParts(field)[0]||'';}

export function hostedOptionChoice(field,options,profile,answers={}){
 if(field?.ambiguous||field?.contextRequired)return null;
 const question=questionFor(field),optionContext=(options||[]).flatMap(option=>[option?.label,option?.value]).join(' ');
 const employment=approvedEmploymentAnswer(field,profile);
 if(employment){const matches=(options||[]).filter(o=>!o.disabled&&[employment.answer,...employment.qualifiedAnswers||[]].some(answer=>normalize(o.label)===normalize(answer)));return matches.length===1?matches[0]:null;}
 const questionContext=policyText([...textParts(field),field?.description||''].join(' '));
 if(!question||protectedHostedQuestion(questionContext+' '+optionContext))return null;
 const trusted=hostedFieldAnswer(field,profile,answers);
 // A conflicting or disallowed profile fact must not fall through to an
 // exact saved answer for the same label. Routine custom questions retain it.
 if(!trusted&&(GENERIC_QUESTION.test(policyText(question))||textParts(field).some(part=>PROFILE_KINDS.has(profileKind(part)))))return null;
 const answer=trusted?.answer??savedAnswer(question,answers);if(answer===null||answer===undefined||answer==='')return null;
 const matches=(options||[]).filter(option=>!option.disabled&&(trusted?optionMatches(CANONICAL[trusted.kind],option.label,answer,profile):normalize(option.label)===normalize(answer)||String(option.value)===String(answer)));
 return matches.length===1?matches[0]:null;
}

export function approvedHostedRadioIndex(options,answers={},profile={}){
 if(options?.some(option=>option.ambiguous||option.contextRequired))return -1;
 const questions=[...new Set((options||[]).map(option=>normalize(option.question)).filter(Boolean))];
 const context=(options||[]).flatMap(option=>[option?.question,option?.description,option?.label,option?.value]).join(' ');
 if(questions.length!==1||GENERIC_QUESTION.test(policyText(options?.[0]?.question)))return -1;
 const employment=approvedEmploymentAnswer({label:options[0].question,description:options[0].description},profile);
 if(employment){const matches=options.map((option,index)=>({option,index})).filter(({option})=>!option.disabled&&[employment.answer,...employment.qualifiedAnswers||[]].some(answer=>normalize(option.label)===normalize(answer)));return matches.length===1?matches[0].index:-1;}
 if(protectedHostedQuestion(context))return -1;
 const answer=savedAnswer(options[0].question,answers);if(answer===null)return -1;
 const matches=(options||[]).map((option,index)=>({option,index})).filter(({option})=>!option.disabled&&normalize(option.label)===normalize(answer));
 return matches.length===1?matches[0].index:-1;
}

export function approvedHostedCheckbox(question,answers={}){
 const context=policyText(question);if(!context||GENERIC_QUESTION.test(context)||protectedHostedQuestion(context))return null;
 const answer=savedAnswer(question,answers);if(answer===null||answer===undefined)return null;
 const normalized=normalize(String(answer));
 if(['yes','true','checked','check','on','1'].includes(normalized))return true;
 if(['no','false','unchecked','off','0'].includes(normalized))return false;
 return null;
}

// A portal-rendered combobox may put its options anywhere in the document.
// Prefer the list explicitly named by aria-controls/aria-owns. When the
// control supplies neither relationship, accept only options that became
// visible after the control opened and that belong to one option container.
export function scopedHostedComboboxOptions(options,{scopeIds=[],opened=false}={}){
 if(!opened)return [];
 const ids=[...new Set((scopeIds||[]).map(String).filter(Boolean))];
 if(ids.length)return (options||[]).filter(option=>(option.scopeIds||[]).some(id=>ids.includes(String(id))));
 const fresh=(options||[]).filter(option=>option.newlyVisible&&option.group!==null&&option.group!==undefined&&String(option.group)!=='');
 return new Set(fresh.map(option=>String(option.group))).size===1?fresh:[];
}

export function requiredUnansweredRadioGroups(radios=[]){
 const groups=new Map();for(const radio of radios){const key=`${radio.form??-1}:${radio.name||radio.question||''}`;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(radio);}
 const missing=[];for(const group of groups.values())if(group.some(radio=>radio.required)&&!group.some(radio=>radio.checked))missing.push(group[0].name||group[0].question||'Radio question');
 return [...new Set(missing)];
}
