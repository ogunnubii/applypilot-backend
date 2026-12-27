(()=>{
const P=globalThis.ApplyPilotPolicy;
if(globalThis.__applypilotAgentLoaded)return;globalThis.__applypilotAgentLoaded=true;
let packet,bar,note,started=false,initialReceipt=false,attempted=false,timer,busy=false,stopped=false,lastStep='',stepAt=0,submitAt=0,pageWaitAt=Date.now();
const aiTried=new Map(),aiIssues=new Map();
let assistanceSent=false,submissionRecording=false,lastNativeSubmitClickAt=0,automaticSubmissionInProgress=false;
let monitorFailures=0,monitorRetryAt=0,pendingReceipt='';
const norm=P.normalize;
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const visible=e=>!!e?.isConnected&&!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden'&&getComputedStyle(e).display!=='none';
const compact=value=>String(value||'').replace(/\s+/g,' ').trim();
const protectedQuestion=value=>P.sensitive(value)||/\b(?:date of birth|birth date|dob|age|race|ethnic(?:ity| origin)?|gender|sex(?:ual)?|sexual orientation|disabilit(?:y|ies)|veteran|religion|marital status|nationality|medical|health condition)\b/i.test(String(value));
function isRequired(e){
 const title=questionTitle(e),ashby=title?.classList.contains('ashby-application-form-question-title')&&[...title.classList].some(c=>/^_required_/.test(c));
 return !!(e?.required||e?.getAttribute?.('aria-required')==='true'||e?.closest?.('[role="radiogroup"][aria-required="true"],[role="group"][aria-required="true"],fieldset[aria-required="true"]')||ashby||controlRole(e)==='combobox'&&(e.querySelector?.('[required],[aria-required="true"]')||e.closest?.('.select__container')?.querySelector('input[required]')));
}
const isChecked=e=>e?.checked===true||e?.getAttribute?.('aria-checked')==='true'||e?.getAttribute?.('aria-selected')==='true';
const controlRole=e=>e?.tagName==='SELECT'?'':e?.getAttribute?.('role')||'';
const labelText=e=>{if(!e)return '';const c=e.cloneNode(true);c.querySelectorAll('input,select,textarea,button,script,style,[aria-hidden="true"],[role="option"],[role="radio"],[role="checkbox"],[role="combobox"],[role="button"]').forEach(n=>n.remove());return compact(c.textContent);};
function referencedText(e,attribute){return compact((e.getAttribute(attribute)||'').split(/\s+/).filter(Boolean).map(id=>{const node=document.getElementById(id);return attribute==='aria-labelledby'?labelText(node):node?.textContent||'';}).join(' '));}
function questionContainer(e){return e.closest?.('.ashby-application-form-texting-consent-description,.ashby-application-form-field-entry,.ashby-application-form-input-radio-group,[data-field-entry-id],[data-automation-id*="formField"],[data-automation-id*="question"],.application-question,[class*="application-question"],[class*="form-field"],[class*="formField"],.field-wrapper,.field,[role="radiogroup"],[role="group"],fieldset');}
function questionTitle(e){const container=questionContainer(e);return container?.querySelector?.(':scope > .ashby-application-form-question-title,:scope > legend,:scope > .application-label,:scope > label,:scope > [data-automation-id*="label"],:scope > [class*="question-label"],:scope > [class*="field-label"]')||container?.querySelector?.('.application-label,[data-automation-id*="label"],[class*="question-label"],[class*="field-label"]');}
function normalizeDescriptor(value){return norm(value).replace(/\b(?:optional|required)\b/g,'').replace(/\s+/g,' ').trim();}
function descriptors(e,metadata=true){
 const values=[],add=value=>{value=compact(value);if(value&&normalizeDescriptor(value)!=='required field'&&!values.some(v=>normalizeDescriptor(v)===normalizeDescriptor(value)))values.push(value);};
 const container=questionContainer(e),containerLabel=labelText(questionTitle(e));
 const group=e.closest?.('fieldset,[role="radiogroup"],[role="group"]');
 if(e.type==='radio'||controlRole(e)==='radio'){add(group?.querySelector?.(':scope > legend')?.textContent);add(group&&referencedText(group,'aria-labelledby'));add(group?.getAttribute?.('aria-label'));add(containerLabel);}
 add(referencedText(e,'aria-labelledby'));add(e.labels?.length?[...e.labels].map(labelText).join(' '):labelText(e.closest?.('label')));add(e.getAttribute?.('aria-label'));
 add(containerLabel);
 if(!values.length)add(labelText(container));if(!values.length)add(referencedText(e,'aria-describedby'));if(metadata){add(e.placeholder);add(e.name);add(e.id);}
 return values.length?values:['Required field'];
}
const label=e=>descriptors(e)[0];
const protectedField=e=>descriptors(e).some(protectedQuestion)||protectedQuestion(referencedText(e,'aria-describedby'));
function controlHasValue(e){
 if(!e)return false;if(e.type==='checkbox'||e.type==='radio')return !!e.checked;if(e.type==='file')return !!e.files?.length;
 if(e.isContentEditable)return !!compact(e.textContent);if(e.tagName==='SELECT')return [...e.selectedOptions].some(o=>o.value&&!o.disabled);
 return typeof e.value==='string'&&!!e.value.trim();
}
function ambiguousHelp(e,fields=controls()){
 const question=normalizeDescriptor(label(e)),help=referencedText(e,'aria-describedby');
 if(help&&/^(?:additional (?:details|information)|details|please explain|please describe|answer)$/.test(question))return true;
 const descriptions=new Set(fields.filter(other=>normalizeDescriptor(label(other))===question).map(other=>referencedText(other,'aria-describedby')).filter(Boolean));
 return descriptions.size>1;
}
async function send(action,data={}){const r=await chrome.runtime.sendMessage({action,...data});if(!r?.ok)throw Object.assign(Error(r?.error||'ApplyPilot connection unavailable'),{status:r?.status});return r.data;}
async function recordAssistance(){if(!started||assistanceSent)return;try{await send('assistance');assistanceSent=true;}catch{/* The boundary remains unknown if tracking cannot sync. */}}
function bodyText(){return [...document.body.childNodes].filter(e=>e.nodeType===3||e.nodeType===1&&e!==bar&&!e.matches('script,style,noscript,template')&&visible(e)).map(e=>e.nodeType===3?e.textContent:e.innerText||'').join('\n');}
function siteIssue(){return P.employerPageIssue({title:document.title,text:bodyText(),hasForm:controls().length>0||!!document.querySelector('form')});}
const nativeSite=()=>P.nativeBoard?.(location.href)||P.nativeContinuation?.(location.href)||null;
// On LinkedIn/Indeed a generic confirmation is not enough: it must belong to this job.
function receipt(){const text=bodyText(),line=P.receipt(text);if(!line)return '';const site=nativeSite();if(site&&!P.nativeReceiptMatches(site,text,packet?.job||{}))return '';return line;}
const textOf=selector=>{for(const e of document.querySelectorAll(selector))if(visible(e)&&compact(e.innerText||e.textContent))return compact(e.innerText||e.textContent);return '';};
function easyApplyButtons(){
 const found=[...document.querySelectorAll('button')].filter(e=>!bar?.contains(e)&&visible(e)&&!e.disabled&&e.getAttribute('aria-disabled')!=='true'&&/^easy apply$/i.test(buttonName(e)));
 // LinkedIn repeats the same button in its sticky header; distinct targets are ambiguous.
 return new Set(found.map(e=>e.getAttribute('aria-label')||'')).size<=1?found:[];
}
function indeedApplyButtons(){
 // Indeed Apply is a button, or (on regional sites such as ca.indeed.com) an
 // anchor to smartapply.indeed.com. An anchor counts only when it continues
 // this exact job (no jk, or the page's jk); another job's link never does.
 const smartApply=e=>e.tagName==='A'&&!!e.href&&P.nativeContinuation?.(e.href)&&P.continuationOf?.(e.href,location.href);
 const found=[...document.querySelectorAll('#indeedApplyButton,button,[role="button"],a[href]')].filter(e=>!bar?.contains(e)&&visible(e)&&!e.disabled&&e.getAttribute('aria-disabled')!=='true'&&(e.tagName==='A'?smartApply(e)&&(e.id==='indeedApplyButton'||/^apply now\b/i.test(buttonName(e))):e.id==='indeedApplyButton'||/^apply now$/i.test(buttonName(e))));
 // A button wrapping its own anchor is one control.
 return [...new Set(found)].filter((e,_,all)=>!all.some(o=>o!==e&&o.contains(e)));
}
const externalApply=site=>[...document.querySelectorAll('a,button,[role="button"]')].some(e=>!bar?.contains(e)&&visible(e)&&(site==='linkedin'?/^apply$/i.test(buttonName(e))&&/company website|on company site|external/i.test(e.getAttribute('aria-label')||e.getAttribute('title')||'apply on company website'):/^apply on company site$/i.test(buttonName(e))));
// A read-only snapshot of the bound job page; nothing is clicked or filled.
function postingSnapshot(){
 const site=nativeSite(),top=textOf('.job-details-jobs-unified-top-card__container--two-pane,.jobs-unified-top-card,.job-details-jobs-unified-top-card__primary-description-container,[data-testid="jobsearch-JobInfoHeader"],.jobsearch-JobInfoHeader-title-container')||compact(bodyText()).slice(0,1500);
 const title=textOf(site==='linkedin'?'.job-details-jobs-unified-top-card__job-title h1,.jobs-unified-top-card__job-title,h1':'[data-testid="jobsearch-JobInfoHeader-title"],.jobsearch-JobInfoHeader-title,h1').replace(/\s*-\s*job post$/i,'');
 const company=textOf(site==='linkedin'?'.job-details-jobs-unified-top-card__company-name,.jobs-unified-top-card__company-name,[data-company-name="true"]':'[data-testid="inlineHeader-companyName"],[data-company-name="true"],.jobsearch-CompanyInfoContainer a');
 const where=textOf(site==='linkedin'?'[data-testid="job-location"],.job-details-jobs-unified-top-card__bullet,.job-details-jobs-unified-top-card__primary-description-container .tvm__text:first-child,.job-details-jobs-unified-top-card__tertiary-description-container .tvm__text:first-child':'[data-testid="inlineHeader-companyLocation"],[data-testid="job-location"],#jobLocationText');
 const pills=[...document.querySelectorAll('button,span,li,div')].filter(e=>!bar?.contains(e)&&visible(e)&&e.children.length<=2).map(e=>compact(e.innerText||e.textContent)).filter(t=>t&&t.length<=40);
 // LinkedIn's current header shows workplace and job type as preference pills.
 // Read them from the header so "Hybrid" in a similar-jobs list cannot interfere.
 const header=site==='linkedin'?[...document.querySelectorAll('.job-details-fit-level-preferences,.job-details-preferences-and-skills,.job-details-jobs-unified-top-card__job-insight')].filter(visible):[];
 const headerPills=header.flatMap(h=>[...h.querySelectorAll('button,span,li,strong')].map(e=>compact(e.innerText||e.textContent)).filter(t=>t&&t.length<=40));
 const places=new Set((headerPills.some(t=>/^(?:remote|hybrid|on-?site)$/i.test(t))?headerPills:pills).map(t=>t.toLowerCase()).filter(t=>['remote','hybrid','on-site','onsite'].includes(t)).map(t=>t==='onsite'?'on-site':t));
 const workplace=/\bhybrid\b/i.test(where)?'hybrid':/\bon-?site\b|\bin-person\b/i.test(where)?'on-site':places.size===1?[...places][0]:/\bremote\b/i.test(where)&&!places.size?'remote':'';
 const salaryText=pills.find(t=>/\$\s?[\d,.]+\s*k?[^$]{0,24}(?:-|–|—|to)\s*\$\s?[\d,.]+\s*k?\s*(?:\/\s*|\s+(?:a|an|per)\s+)(?:yr|year|hr|hour|mo|month|week|day)\b/i.test(t))||'';
 const description=textOf(site==='linkedin'?'#job-details,.jobs-description__content,.jobs-box__html-content':'#jobDescriptionText,[data-testid="jobDescriptionText"]').slice(0,24000);
 const signals=pills.filter(t=>/actively (?:recruiting|hiring)|urgently hiring|hiring multiple|early applicant|typically responds|responds within/i.test(t)).slice(0,10);
 const nativeApply=site==='linkedin'?easyApplyButtons().length>0:indeedApplyButtons().length===1;
 return {url:location.href,title,company,location:where,workplace,description,salaryText,
  postedText:(top.match(/(?:reposted\s+|posted\s+)?(?:(?<!\d)\d+\+?\s+(?:minute|hour|day|week|month)s?\s+ago|just posted|today)\b/i)||[''])[0],
  applicantsText:(top.match(/(?:over\s+)?(?<!\d)\d[\d,]*\+?\s+(?:applicants|people clicked apply)/i)||[''])[0],
  signals,nativeApply,external:!nativeApply&&externalApply(site)};
}
let postingChecked=false,nativeStepsVerified=0,stepsAdvanced=0;
// Bounded multi-step progression: a form that keeps offering Next is stopped for review.
const MAX_FORM_STEPS=12;
// LinkedIn/Indeed end with a read-only review page. It is accepted as final
// only after this run verified every earlier step and the page is open in the
// bound application (modal or Indeed Apply).
const nativeFormOpen=()=>nativeSite()==='linkedin'&&!!applicationRoot()||nativeSite()==='indeed-apply';
const nativeReviewOnly=()=>nativeFormOpen()&&nativeStepsVerified>0&&[...(applicationRoot()?.querySelectorAll('h1,h2,h3,h4,[role="heading"]')||[])].some(e=>visible(e)&&/^review your application$/i.test(compact(e.textContent)));
// A challenge, sign-in or board limit visible right now. Always read live,
// never from an earlier report.
function liveChallenge(){
 const native=nativeSite()?P.nativeBlocker(bodyText()):null;if(native)return native;
 if([...document.querySelectorAll('iframe[src*="captcha"],iframe[title*="challenge" i],.g-recaptcha,.h-captcha,[data-sitekey]')].some(visible))return {kind:'verification',message:'CAPTCHA requires you'};
 return null;
}
async function checkNativePosting(){
 const site=nativeSite();if(postingChecked||attempted||!['linkedin','indeed'].includes(site))return true;
 // A verification page is not the posting: report it, never assess it.
 const challenge=liveChallenge();
 if(challenge){if(!bar)mount();started=true;if(challenge.kind==='rate-limit'){stopped=true;clearInterval(timer);await send('site-error',{code:429,native:true,empty:false,initial:false});note.textContent=challenge.message;return false;}await report(challenge.message,[],true);return false;}
 const result=await send('posting',postingSnapshot());postingChecked=result.eligible===true;
 if(result.eligible===true)return true;
 if(!bar)mount();started=true;await report(result.blocker||'This posting is outside your saved scope.',[],true);return false;
}
function nativeResumeSelected(){
 const root=applicationRoot();if(!root)return false;
 return [...root.querySelectorAll('input[type="radio"]:checked,[aria-checked="true"],[aria-selected="true"]')].some(e=>{let n=e;for(let i=0;i<5&&n;i++,n=n.parentElement)if(/\bresume\b|\.(?:pdf|docx?)\b/i.test(n.textContent||''))return true;return false;});
}
function setValue(e,value){
 if(e.maxLength>=0&&String(value).length>e.maxLength){fieldErrors.push(label(e)+': saved answer exceeds the employer’s character limit.');return false;}
 if(e.matches?.('[contenteditable="true"]')){e.textContent=String(value);e.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:String(value)}));e.dispatchEvent(new Event('change',{bubbles:true}));return true;}
 const proto=e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:e.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype;
 Object.getOwnPropertyDescriptor(proto,'value').set.call(e,value);e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));return true;
}
const nativeExpected=new WeakMap(),multiExpected=new WeakMap(),fieldEdits=new WeakMap(),programmaticFields=new WeakSet();
function fieldValue(e){return e.matches('[contenteditable="true"]')?e.textContent:e.value;}
function equivalentValue(e,actual,expected){
 if(String(actual)===String(expected))return true;
 // Formatting may change phone punctuation, but never its digits, country
 // code, or extension. No locale-dependent date parsing or numeric rounding.
 return P.fieldKind(label(e))==='phone'&&/^[+\d\s().-]+$/.test(String(actual))&&/^[+\d\s().-]+$/.test(String(expected))&&String(actual).replace(/\D/g,'')===String(expected).replace(/\D/g,'');
}
async function fillNative(e,value){
 if(e.readOnly)return false;
 const edit=fieldEdits.get(e);let expected=String(value);
 if(P.fieldKind(label(e))==='phone'&&e.pattern&&/^[+\d\s().-]+$/.test(expected)){
  const probe=e.cloneNode();probe.value=expected;
  if(!probe.validity.valid){for(const unformatted of [expected.replace(/[\s().-]/g,''),expected.replace(/\D/g,'')]){probe.value=unformatted;if(probe.validity.valid){expected=unformatted;break;}}}
 }
 nativeExpected.set(e,expected);programmaticFields.add(e);e.focus();if(!setValue(e,expected)){e.blur();programmaticFields.delete(e);return false;}e.blur();
 await pause(60);programmaticFields.delete(e);if(fieldEdits.get(e)!==edit)return false;
 if(!e.isConnected||!equivalentValue(e,fieldValue(e),expected)||e.getAttribute('aria-invalid')==='true'||e.willValidate&&e.validity?.valid===false){
  fieldErrors.push(label(e)+': employer did not retain a valid saved answer.');return false;
 }
 return true;
}
function answer(e){
 if(isCoverLetterField(e))return null;
 const allQuestions=descriptors(e);if(protectedField(e)||ambiguousHelp(e))return null;
 const visibleQuestions=descriptors(e,false).filter(q=>q!=='Required field');
 // Prefer the employer's actual question. Generic ids such as "name" must
 // not turn First name into a conflicting Full name answer.
 const questions=visibleQuestions.length?visibleQuestions:allQuestions;
 // A generic id/name must not override conflicting saved aliases from the
 // visible question (for example, City=Toronto and Current city=Ottawa).
 const kinds=[...new Set(questions.map(P.fieldKind).filter(Boolean))];
 // Timezone aliases have their own all-pairs conflict check in knownAnswer;
 // a saved IANA zone and its captured display label may be the same fact.
 for(const kind of kinds){if(kind==='timezone')continue;const values=[...new Set(Object.keys(packet.answers||{}).filter(q=>P.fieldKind(q)===kind&&!protectedQuestion(q)).map(q=>String(packet.answers[q]).trim()).filter(Boolean))];if(values.length>1)return null;}
 const answers=[...new Set(questions.map(q=>P.knownAnswer(q,packet.profile,packet.answers)).filter(v=>v!==null&&v!==undefined&&String(v)!=='').map(String))];
 if(answers.length===1)return answers[0];if(answers.length>1)return null;
 const token=(e.autocomplete||'').split(' ').pop(),kind={'given-name':'first name','family-name':'last name','name':'full name','email':'email','tel':'phone','address-level2':'city','address-level1':'province','postal-code':'postal code','country-name':'country'}[token];
 return kind?P.knownAnswer(kind,packet.profile,packet.answers):null;
}

const completedCustom=new WeakMap(),uncommittedCustom=new WeakMap();
let attemptedCustom=new WeakMap(),fieldErrors=[];
function customValue(e){
 const reactSelect=e.closest('[class*="select__control"]'),container=reactSelect||e.closest('[role="combobox"]')||e.parentElement?.parentElement;
 // React Select's data-value and input.value contain search text, not a
 // committed answer. Its selected label survives when the input resets blank.
 const selected=container?.querySelector('[class*="single-value"],[class*="singleValue"]')||(!reactSelect&&container?.querySelector('[data-value]:not([data-value=""]),[aria-selected="true"]'));
 const text=compact(selected?.textContent||e.getAttribute('aria-valuetext')||((!reactSelect&&e.getAttribute('aria-expanded')!=='true'&&e.matches('input'))?e.value:'')||(!e.matches('input')?labelText(e):''));
 return /^(select|choose)(\b|\.\.\.)/i.test(text)?'':text;
}
function isCustomMulti(e){
 const ids=((e.getAttribute('aria-controls')||'')+' '+(e.getAttribute('aria-owns')||'')).split(/\s+/).filter(Boolean);
 return e.getAttribute('aria-multiselectable')==='true'||ids.some(id=>document.getElementById(id)?.getAttribute('aria-multiselectable')==='true')||!!e.closest('[class*="select__control"]')?.querySelector('[class*="multi-value"],[class*="multiValue"],[class*="value-container--is-multi"]');
}
function customComplete(e){
 if(controlRole(e)!=='combobox'||isCustomMulti(e)||e.getAttribute('aria-invalid')==='true'||uncommittedCustom.has(e))return false;const selected=customValue(e),saved=completedCustom.get(e);
 if(saved!==undefined)return !!selected&&P.optionMatches(label(e),selected,saved,packet.profile);
 // An editable input can hold a user's unfinished location search even after
 // its menu closes. Only an actual selected label/value or our verified click
 // establishes commitment; preserve unexplained text and request review.
 if(e.matches('input')&&!e.readOnly&&!e.getAttribute('aria-valuetext')&&!e.closest('[class*="select__control"]')?.querySelector('[class*="single-value"],[class*="singleValue"]'))return false;
 return !!selected;
}
function optionNodes(e,before=null){
 const ids=((e.getAttribute('aria-controls')||'')+' '+(e.getAttribute('aria-owns')||'')).split(/\s+/).filter(Boolean);
 const controlled=ids.flatMap(id=>[...(document.getElementById(id)?.querySelectorAll('[role="option"]')||[])]);
 let candidates=controlled;if(!ids.length&&before){candidates=[...document.querySelectorAll('[role="option"]')].filter(o=>visible(o)&&!before.has(o));const groups=new Set(candidates.map(o=>o.closest('[role="listbox"],[role="menu"]')||o.parentElement));if(groups.size!==1)return [];}
 return [...new Set(candidates)].filter(o=>!bar?.contains(o)&&visible(o)&&o.getAttribute('aria-disabled')!=='true');
}
function openDropdown(e){
 const before=new Set([...document.querySelectorAll('[role="option"]')].filter(visible));programmaticFields.add(e);e.focus();
 if(e.getAttribute('aria-expanded')!=='true'){
  // HTMLElement.click() omits the mousedown that opens React Select menus.
  if(e.closest('[class*="select__control"]')){e.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0}));e.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,cancelable:true,button:0}));}
  if(e.getAttribute('aria-expanded')!=='true')e.click();
 }
 return before;
}
function closeDropdown(e){e.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',bubbles:true}));if(document.activeElement===e)e.blur();programmaticFields.delete(e);}
function validOptionLabel(value){const text=compact(value);return text&&!/^(?:select|choose)(?:\b|\.{3}|…)/i.test(text);}
async function dropdownChoices(e){
 if(e.tagName==='SELECT')return [...e.options].filter(o=>!o.disabled&&o.value&&validOptionLabel(o.textContent)).map(o=>compact(o.textContent));
 const before=openDropdown(e);let options=[];
 for(let i=0;i<12;i++){options=optionNodes(e,before).map(o=>compact(o.textContent||o.getAttribute('aria-label'))).filter(validOptionLabel);if(options.length)break;await pause(75);}
 closeDropdown(e);return options;
}
async function fillCombobox(e,a){
 if(customComplete(e))return false;if(e.matches('input')&&e.value?.trim()&&e.getAttribute('aria-expanded')!=='true'&&!uncommittedCustom.has(e))return false;
 if(attemptedCustom.get(e)===String(a))return false;attemptedCustom.set(e,String(a));const edit=fieldEdits.get(e),before=openDropdown(e),initial=e.matches('input')?e.value:'';let typed=false;
 for(let retry=0;retry<24;retry++){
  if(isCustomMulti(e)||fieldEdits.get(e)!==edit){closeDropdown(e);return false;}
  const matches=optionNodes(e,before).filter(o=>P.optionMatches(label(e),o.textContent||o.getAttribute('aria-label'),a,packet.profile));if(matches.length>1)break;
  if(matches.length===1){matches[0].click();for(let verify=0;verify<10;verify++){if(fieldEdits.get(e)!==edit){closeDropdown(e);return false;}if(P.optionMatches(label(e),customValue(e),a,packet.profile)&&e.getAttribute('aria-expanded')!=='true'&&e.getAttribute('aria-invalid')!=='true'){uncommittedCustom.delete(e);completedCustom.set(e,String(a));if(document.activeElement===e)e.blur();programmaticFields.delete(e);return true;}await pause(50);}break;}
  if(retry===1&&e.matches('input')&&!e.readOnly){uncommittedCustom.set(e,String(a));setValue(e,a);typed=true;}await pause(75);
 }
 if(typed&&e.value===String(a)){setValue(e,initial);if(!initial)uncommittedCustom.delete(e);}closeDropdown(e);
 return false;
}
async function fillMultiSelect(e){
 if([...e.selectedOptions].some(o=>o.value&&!o.disabled&&validOptionLabel(o.textContent))||e.readOnly||protectedField(e)||ambiguousHelp(e))return false;
 const options=[...e.options].map((option,index)=>({label:compact(option.textContent),value:option.value,index,disabled:option.disabled||option.closest('optgroup')?.disabled||!option.value||!validOptionLabel(option.textContent)}));
 const selected=P.savedOptionSelections?.(label(e),options,packet.answers);if(!selected?.length)return false;const edit=fieldEdits.get(e);
 multiExpected.set(e,selected.map(option=>({value:option.value,label:option.label})));programmaticFields.add(e);e.focus();for(const option of e.options)option.selected=selected.some(saved=>e.options[saved.index]===option);e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));e.blur();await pause(60);programmaticFields.delete(e);if(fieldEdits.get(e)!==edit)return false;
 if(selected.every(option=>e.options[option.index]?.selected)&&e.selectedOptions.length===selected.length&&e.validity.valid)return true;
 fieldErrors.push(label(e)+': employer did not retain every saved selection.');return false;
}
async function fillRoleCheckbox(e,a){
 if(isChecked(e)||protectedQuestion(label(e))||!/^(yes|true)$/i.test(String(a)))return false;e.click();for(let i=0;i<8;i++){if(isChecked(e))return true;await pause(40);}return false;
}
function roleRadioGroup(e){const root=e.closest('[role="radiogroup"],[role="group"],fieldset')||e.parentElement;return [...(root?.querySelectorAll('[role="radio"]')||[e])].filter(o=>visible(o)&&!o.disabled&&o.getAttribute('aria-disabled')!=='true');}
const optionText=e=>compact(e.getAttribute('aria-label')||referencedText(e,'aria-labelledby')||labelText(e.closest('label'))||e.textContent||e.value);
async function fillRoleRadios(fields){
 let count=0;const seen=new Set();
 for(const e of fields.filter(e=>controlRole(e)==='radio')){
  const group=roleRadioGroup(e),root=group[0]?.closest('[role="radiogroup"],[role="group"],fieldset')||group[0]?.parentElement;if(seen.has(root))continue;seen.add(root);
  if(group.some(isChecked))continue;const a=answer(group[0]);if(a===null)continue;const matches=group.filter(o=>P.optionMatches(label(group[0]),optionText(o),a,packet.profile));if(matches.length!==1)continue;
  matches[0].click();for(let i=0;i<8&&!isChecked(matches[0]);i++)await pause(40);if(isChecked(matches[0]))count++;
 }
 return count;
}

async function updateAttentionPosition(){
 if(!bar||!packet?.job?.id)return;let counter=bar.querySelector('.attention-position');if(!counter){counter=document.createElement('div');counter.className='attention-position';counter.style.cssText='font-weight:750;font-size:17px;margin-bottom:8px';counter.setAttribute('role','status');bar.prepend(counter);}
 try{const data=await send('attention-position');counter.hidden=!data.position;if(data.position)counter.textContent=data.position+'/'+data.total+' · Needs your input';}catch{counter.hidden=true;}
}
function mount(){
 document.getElementById('applypilot-local-controls')?.remove();bar=document.createElement('aside');bar.id='applypilot-local-controls';bar.style.cssText='position:fixed;bottom:16px;right:16px;max-width:360px;z-index:2147483647;background:#12253b;color:white;padding:16px;border-radius:12px;box-shadow:0 3px 18px #0008;font:14px system-ui';
 const heading=document.createElement('strong');heading.textContent='ApplyPilot · '+packet.job.title;note=document.createElement('p');note.setAttribute('role','status');
 bar.append(heading,note);document.body.append(bar);updateAttentionPosition();
 const saving=document.createElement('small');saving.id='applypilot-answer-save-status';saving.setAttribute('role','status');saving.textContent='Answers save automatically as you type.';bar.append(saving);
}
function applicationRoot(){
 const board=nativeSite();
 if(board==='linkedin')return [...document.querySelectorAll('[role="dialog"]')].find(e=>visible(e)&&(e.matches('.jobs-easy-apply-modal,[data-test-modal-id="easy-apply-modal"]')||!!e.querySelector('.jobs-easy-apply-content,.jobs-easy-apply-modal__content')||/^apply to\b/i.test(compact(e.querySelector('h1,h2,h3')?.textContent))))||null;
 if(board==='indeed')return null; // the job page itself is not the application form
 if(board==='indeed-apply')return document.querySelector('main')||document;
 const site=P.customApplication?.(location.href);
 if(site==='randstad')return document.querySelector('#applicationForm');
 if(site==='jfrog')return document.querySelector('#job-form-2');
 if(site==='iitjobs')return [...document.querySelectorAll('[role="dialog"],.MuiDialog-paper,.MuiDrawer-paper')].find(e=>visible(e)&&/quick apply|application/i.test(e.querySelector('h1,h2,h3,h4,h5,h6')?.textContent||''))||null;
 return document;
}
function controlVisible(e){return visible(e)||e.type==='file'&&visible(questionContainer(e)||e.closest('label')||[...e.labels||[]].find(visible));}
function controls(){return [...(applicationRoot()?.querySelectorAll('input,select,textarea,[contenteditable="true"],[role="combobox"],[role="checkbox"],[role="radio"]')||[])].filter(e=>!bar?.contains(e)&&!(e.type==='file'?e.parentElement:e).closest('[aria-hidden="true"]')&&controlVisible(e)&&!e.disabled&&!e.matches(':disabled')&&e.getAttribute('aria-disabled')!=='true');}
function formAnswers(){
 const rows=[];for(const e of controls()){
  const q=label(e),role=controlRole(e);if(protectedField(e)||ambiguousHelp(e)||/password|one.?time|verification code|captcha/i.test(q)||['password','file','hidden','submit','button'].includes(e.type))continue;
  let value='';if(role==='combobox'){if(!customComplete(e))continue;value=customValue(e);}else if(role==='radio'||e.type==='radio'){if(!isChecked(e))continue;value=optionText(e);}else if(role==='checkbox'||e.type==='checkbox'){if(!isChecked(e))continue;value='Yes';}else if(e.tagName==='SELECT'){if(!e.value||e.selectedOptions[0]?.disabled)continue;value=e.multiple?JSON.stringify([...e.selectedOptions].map(option=>compact(option.textContent))):e.selectedOptions[0]?.textContent;}else value=e.matches?.('[contenteditable="true"]')?e.textContent:e.value;
  if(typeof value==='string'&&value.trim())rows.push({question:q,answer:value.trim().slice(0,4000)});
 }return rows.slice(0,120);
}
function controlComplete(e,fields){
 const role=controlRole(e);if(ambiguousHelp(e,fields))return false;if(multiExpected.has(e)){const expected=multiExpected.get(e),actual=[...e.selectedOptions];if(actual.length!==expected.length||!expected.every(saved=>actual.some(option=>option.value===saved.value&&compact(option.textContent)===saved.label)))return false;}if(nativeExpected.has(e)&&!equivalentValue(e,fieldValue(e),nativeExpected.get(e)))return false;if(e.getAttribute('aria-invalid')==='true'||e.willValidate&&e.validity?.valid===false)return false;if(role==='combobox')return customComplete(e);if(role==='checkbox'||e.type==='checkbox')return isChecked(e);if(role==='radio')return roleRadioGroup(e).some(isChecked);if(e.type==='radio')return e.name?fields.some(o=>o.type==='radio'&&o.name===e.name&&o.form===e.form&&o.checked):e.checked;
 if(e.type==='file')return !!e.files?.length;if(e.tagName==='SELECT')return e.selectedOptions.length>0&&[...e.selectedOptions].every(option=>option.value&&!option.disabled&&!option.closest('optgroup')?.disabled&&validOptionLabel(option.textContent))&&!(e.validity&&!e.validity.valid);if(e.matches?.('[contenteditable="true"]'))return !!compact(e.textContent);return !!compact(e.value)&&!(e.validity&&!e.validity.valid);
}
function formProgress(){
 const fields=controls(),groups=new Map(),forms=[...document.forms];for(const e of fields.filter(isRequired)){const key=e.type==='radio'&&e.name?'radio:'+forms.indexOf(e.form)+':'+e.name:controlRole(e)==='radio'?roleRadioGroup(e)[0]:e;groups.set(key,(groups.get(key)||false)||controlComplete(e,fields));}
 return {required:groups.size,filled:[...groups.values()].filter(Boolean).length};
}
let applicantWritingHold=false;
function writingHandoff(){
 if(!applicantWritingHold)applicantWritingHold=!!packet?.job?.applicantWritingRequired||P.applicantWritingRequired(bodyText());
 return applicantWritingHold;
}
function review(){
 if(writingHandoff())return {fields:[],reason:P.applicantWritingMessage};
 const fields=controls(),required=fields.filter(isRequired),captcha=[...document.querySelectorAll('iframe[src*="captcha"],iframe[title*="challenge" i],.g-recaptcha,.h-captcha,[data-sitekey]')].some(visible);
 const login=fields.some(e=>e.type==='password'||e.autocomplete==='one-time-code'||/\b(verification code|authentication code|one.time code)\b/i.test(label(e)));
 const sensitive=required.some(protectedField),custom=required.some(e=>['combobox','checkbox','radio'].includes(controlRole(e))&&!controlComplete(e,fields));
 // An optional field is never a blocker: unknown optional answers stay blank.
 // Ambiguous wording matters only on a required field or one already holding a value.
 const optionalBlank=e=>!isRequired(e)&&!nativeExpected.has(e)&&!multiExpected.has(e)&&!controlHasValue(e);
 const missing=[...new Set(fields.filter(e=>(isRequired(e)||ambiguousHelp(e,fields)&&!optionalBlank(e)||nativeExpected.has(e)||multiExpected.has(e)||e.getAttribute('aria-invalid')==='true'||e.willValidate&&e.validity?.valid===false)&&!controlComplete(e,fields)).map(label))];
 const ambiguous=fields.filter(e=>ambiguousHelp(e,fields)&&!optionalBlank(e));
 const errors=[...document.querySelectorAll('[aria-invalid="true"],[role="alert"]')].filter(visible).filter(e=>e.getAttribute('aria-invalid')==='true'||/required|invalid|error/i.test(e.innerText||''));
 const embedded=[...document.querySelectorAll('iframe')].filter(visible).some(e=>!/captcha|challenge/i.test(e.src)&&e.getBoundingClientRect().height>150);
 const pending=[...(applicationRoot()?.querySelectorAll('form[aria-busy="true"],[role="form"][aria-busy="true"],input[aria-busy="true"],.application-question [aria-busy="true"],.field-wrapper [aria-busy="true"],.ashby-application-form-field-entry [aria-busy="true"],form [role="progressbar"],form progress')||[])].some(e=>visible(e)&&(e.tagName!=='PROGRESS'||!e.hasAttribute('value')||e.value<e.max));
 return {fields:missing,reason:ambiguous.length?'Question needs clarification: '+[...new Set(ambiguous.map(e=>label(e)+' — '+referencedText(e,'aria-describedby')))].join('; '):fieldErrors.length?'Could not fill: '+fieldErrors.join('; '):captcha?'CAPTCHA requires you':login?'Sign-in or MFA requires you':sensitive?'Sensitive, legal, or demographic response requires you':custom?'Required custom form control requires review':embedded?'Embedded form requires review':pending?'Employer form is still processing an answer or upload':missing.length?'Needs your input: '+missing.join('; '):errors.length?'Employer validation needs review':''};
}
function isCoverLetterField(e){return /\bcover[\s_-]*letter\b/i.test(label(e).replace(/([a-z])([A-Z])/g,'$1 $2'));}
let letterTried=new WeakMap();
async function fillCoverLetters(){
 let count=0;
 for(const e of controls().filter(isCoverLetterField)){
  if(!isRequired(e)||attempted||protectedField(e)||ambiguousHelp(e)||controlComplete(e,controls())||/\b(?:resume|cv|curriculum)\b/i.test(label(e))||!e.matches('textarea,input[type="text"],input:not([type]),input[type="file"],[contenteditable="true"]'))continue;
  const question=label(e),help=referencedText(e,'aria-describedby'),accept=e.accept||'',url=location.href,edit=fieldEdits.get(e),key=question+'|'+help+'|'+accept;
  if(letterTried.get(e)===key)continue;letterTried.set(e,key);
  try{
   const result=await send('cover-letter',{question,required:true,format:e.type==='file'?'file':'text',accept,maxLength:e.maxLength>=0?e.maxLength:4000,fieldHelp:help.slice(0,2000)}),state=await send('state');
   if(result.manualSubmit)packet.autonomousSubmit=false;
   if(attempted||state.attempted||location.href!==url||!e.isConnected||!controlVisible(e)||!isRequired(e)||label(e)!==question||referencedText(e,'aria-describedby')!==help||(e.accept||'')!==accept||fieldEdits.get(e)!==edit||controlComplete(e,controls()))continue;
   if(!result.answer){aiIssues.set(question,result.reason||'Save your professional background or provide your own cover letter.');continue;}
   if(e.type==='file'){
    const file=result.file;if(!file||!/^cover-letter\.(pdf|docx)$/i.test(file.name))throw Error('Cover-letter document is unavailable.');
    if(accept&&!accept.split(',').some(t=>{t=t.trim().toLowerCase();return t==='*/*'||t==='application/*'||t===file.mimeType||t.startsWith('.')&&file.name.toLowerCase().endsWith(t);}))throw Error('The cover-letter format is not accepted by this employer.');
    const dt=new DataTransfer();dt.items.add(new File([Uint8Array.from(atob(file.base64),c=>c.charCodeAt(0))],file.name,{type:file.mimeType}));e.files=dt.files;e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));await pause(60);
    if(!e.files?.length)throw Error('The employer did not retain the cover-letter attachment.');count++;
   }else if(await fillNative(e,result.answer))count++;
   packet.applicationOnlyQuestions=[...new Set([...(packet.applicationOnlyQuestions||[]),question])];aiIssues.delete(question);
  }catch(error){aiIssues.set(question,error.message);}
 }
 return count;
}
async function fillPass(){
 if(!packet)packet=await send('packet');if(!bar)mount();let count=0;fieldErrors=[];if(siteIssue())return 0;const fields=controls();if(fields.length||document.querySelector('form'))await send('form-opened');
 for(const e of fields){
  try{
   const role=controlRole(e),a=answer(e);if(role==='combobox'){if(isCustomMulti(e))continue;if(a!==null&&await fillCombobox(e,a))count++;continue;}if(role==='checkbox'){if(a!==null&&await fillRoleCheckbox(e,a))count++;continue;}if(role==='radio')continue;
   if(e.tagName==='SELECT'&&e.multiple){if(await fillMultiSelect(e))count++;continue;}if(!e.matches('input,select,textarea,[contenteditable="true"]')||['hidden','password','file','checkbox','submit','button','radio','reset','image'].includes(e.type)||(compact(e.matches('[contenteditable="true"]')?e.textContent:e.value)&&!(e.tagName==='SELECT'&&(e.selectedOptions[0]?.disabled||/^(select|choose)(\b|\.\.\.)/i.test(compact(e.selectedOptions[0]?.textContent))))))continue;
   if(a===null||a===undefined||a==='')continue;if(e.maxLength>=0&&String(a).length>e.maxLength){fieldErrors.push(label(e)+': saved answer exceeds the employer’s character limit.');continue;}if(e.tagName==='SELECT'){const opts=[...e.options].filter(o=>!o.disabled&&!o.closest('optgroup')?.disabled&&o.value&&validOptionLabel(o.textContent)&&P.optionMatches(label(e),o.textContent,a,packet.profile));if(opts.length!==1)continue;if(await fillNative(e,opts[0].value))count++;}else if(await fillNative(e,a))count++;
  }catch{if(isRequired(e))fieldErrors.push(label(e)+' (field could not accept the saved value)');}
 }
 for(const e of fields.filter(e=>e.type==='checkbox'&&!e.checked)){const a=answer(e);if(a!==null&&/^(yes|true)$/i.test(String(a))&&!protectedQuestion(label(e))){e.click();if(e.checked)count++;}}
 const forms=[...document.forms],groups=new Map();for(const e of fields.filter(e=>e.type==='radio')){const key=forms.indexOf(e.form)+':'+e.name;if(!e.name)continue;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(e);}
 for(const group of groups.values()){if(group.some(e=>e.checked))continue;const a=answer(group[0]);if(a===null)continue;const match=group.filter(e=>P.optionMatches(label(group[0]),optionText(e),a,packet.profile));if(match.length===1){match[0].click();if(match[0].checked)count++;}}
 count+=await fillRoleRadios(fields);
 const files=[...(applicationRoot()?.querySelectorAll('input[type="file"]')||[])].filter(e=>controlVisible(e)&&!e.disabled&&!e.matches(':disabled')&&!/cover|portfolio/i.test(label(e)+' '+e.name+' '+e.id)&&/resume|cv|curriculum/i.test(label(e)+' '+e.name+' '+e.id));
 if(files.length===1&&!files[0].files.length&&packet.resume?.base64&&!(nativeSite()&&nativeResumeSelected())){const r=packet.resume,mime=/\.pdf$/i.test(r.name)?'application/pdf':'application/vnd.openxmlformats-officedocument.wordprocessingml.document';if(files[0].accept&&!files[0].accept.split(',').some(type=>{type=type.trim().toLowerCase();return type.startsWith('.')?r.name.toLowerCase().endsWith(type):type===mime||type==='application/*'||type==='*/*';})){fieldErrors.push(label(files[0])+': saved resume format is not accepted.');return count;}const bytes=Uint8Array.from(atob(r.base64),c=>c.charCodeAt(0)),dt=new DataTransfer();dt.items.add(new File([bytes],r.name,{type:mime}));files[0].files=dt.files;files[0].dispatchEvent(new Event('input',{bubbles:true}));files[0].dispatchEvent(new Event('change',{bubbles:true}));await pause(60);if(files[0].files?.length)count++;else fieldErrors.push(label(files[0])+': employer did not retain the resume attachment.');}
 count+=await fillCoverLetters();
 if(count)note.textContent=count+' additional fields filled.';if(count)await send('progress',{fields:[],message:'Filled '+count+' fields on the employer form.',blocked:false,filled:count});return count;
}
// AI results are application-only and are never allowed to overwrite a user's edit.
async function prepareMissingAnswers(){
 if((!packet?.aiAssistance&&!packet?.savedFactsAvailable)||attempted||siteIssue())return 0;
 let prepared=0;
 for(const e of controls()){
  const fields=controls(),q=label(e),key=norm(q);
  if(isCoverLetterField(e))continue;
  // Optional questions are never drafted: unknown optional answers stay blank.
  if(!isRequired(e))continue;
  if(prepared>=12)break;
  const dropdown=e.tagName==='SELECT'||controlRole(e)==='combobox';
  if(attempted||!visible(e)||e.maxLength===0||controlComplete(e,fields)||protectedField(e)||ambiguousHelp(e,fields)||!dropdown&&answer(e)!==null||e.multiple||isCustomMulti(e)||q==='Required field'||q.length<3||q.length>4000||['file','password','checkbox','hidden','submit'].includes(e.type)||e.type==='button'&&!dropdown||controlRole(e)==='checkbox')continue;
  if(!e.matches('input,select,textarea,[contenteditable="true"],[role="combobox"],[role="radio"]'))continue;
  if(aiTried.has(key)&&Date.now()-aiTried.get(key)<60000)continue;
  aiTried.set(key,Date.now());const url=location.href,question=q,help=referencedText(e,'aria-describedby'),edit=fieldEdits.get(e);note.textContent='Preparing: '+q;
  try{
   const choices=dropdown?await dropdownChoices(e):e.type==='radio'?fields.filter(o=>o.type==='radio'&&o.name===e.name&&o.form===e.form).map(optionText):controlRole(e)==='radio'?roleRadioGroup(e).map(optionText):[];
   if(dropdown&&(!choices.length||choices.length>80||new Set(choices.map(norm)).size!==choices.length||choices.some(c=>c.length>200))){if(isRequired(e))aiIssues.set(question,'The dropdown options could not be read unambiguously. Please choose this one yourself.');continue;}
   const result=await send('answer',{question,choices,answerFormat:e.type==='number'?'number':'text',maxLength:e.maxLength>0?e.maxLength:4000,fieldHelp:help.slice(0,2000)}),state=await send('state');
   if(attempted||state.attempted||location.href!==url||!visible(e)||label(e)!==question||referencedText(e,'aria-describedby')!==help||protectedField(e)||ambiguousHelp(e)||fieldEdits.get(e)!==edit||controlComplete(e,controls()))continue;
   if(dropdown){const current=await dropdownChoices(e);if(JSON.stringify(current)!==JSON.stringify(choices)||!visible(e)||controlComplete(e,controls())||!choices.includes(result.answer?.trim()))continue;}
   if(typeof result.answer==='string'&&result.answer.trim()){
    packet.answers=packet.answers||{};Object.defineProperty(packet.answers,question,{value:result.answer.trim(),enumerable:true,configurable:true,writable:true});
    packet.applicationOnlyQuestions=[...new Set([...(packet.applicationOnlyQuestions||[]),question])];attemptedCustom.delete(e);aiIssues.delete(question);prepared++;
   }else if(isRequired(e))aiIssues.set(question,result.reason||'Save the missing fact in your profile.');
  }catch(error){if(isRequired(e))aiIssues.set(question,error.message);}
 }
 return prepared;
}
// Let conditional controls settle and fill newly revealed fields before calling
// a step blocked. Each pass uses a fresh DOM and never clicks navigation/Submit.
async function fill(){
 if(attempted||siteIssue())return fillWithFacts();
 // Long AI requests are still active preparation. Keep the local worker alive
 // without changing readiness, clearing missing questions, or claiming success.
 let heartbeatBusy=false;
 const pulse=async()=>{if(heartbeatBusy||attempted)return;heartbeatBusy=true;try{await send('preparation-heartbeat');}catch{}finally{heartbeatBusy=false;}};
 const heartbeat=setInterval(pulse,15000);void pulse();
 try{return await fillWithFacts();}finally{clearInterval(heartbeat);}
}
async function fillWithFacts(){
 if(!packet)packet=await send('packet');attempted=attempted||!!packet.job.attempted;if(!bar)mount();
 let total=0;
 if(packet.excludeFrench&&P.frenchApplication({title:packet.job.title,language:document.documentElement.lang,required_fields_json:JSON.stringify(controls().map(label))})){stopped=true;clearInterval(timer);note.textContent='French-language application excluded by your preference.';await send('progress',{blocked:true,fields:controls().map(label),formLanguage:'fr',message:note.textContent});return 0;}
 let previous='',stable=0;
 for(let pass=0;pass<6;pass++){
  if(writingHandoff()){await report(P.applicantWritingMessage);return total;}
  if(attempted&&(!packet.autofillOnly||receipt()))break;
  let filled=await fillPass();total+=filled;
  const prepared=await prepareMissingAnswers();
  if(prepared){const added=await fillPass();filled+=added;total+=added;}
  if(!filled&&!prepared&&!total)break;
  const current=signature();stable=!filled&&!prepared&&current===previous?stable+1:0;previous=current;
  if(stable>=2)break;
  await pause(180);
 }
 return total;
}
async function report(reason,fields=[],blocked=true){note.textContent=reason;if(blocked&&!attempted){stopped=true;clearInterval(timer);}
 // The exact blocker is persisted once; an identical repeat is not re-sent.
 const reportKey=JSON.stringify([location.href,reason,[...fields].sort(),blocked]);if(blocked&&reportKey===lastBlockedReport)return;lastBlockedReport=blocked?reportKey:'';
 await send('progress',{fields,message:reason,blocked,step:stepsAdvanced+1,progress:formProgress(),readyForSubmit:blocked&&fields.length===0&&readyForMySubmit()});if(blocked)await updateAttentionPosition();}
function signature(){return location.href+'|'+controls().map(e=>label(e)+':'+e.type+':'+controlRole(e)).join('|')+'|'+buttons().map(e=>buttonName(e)).join('|');}
function buttons(){const root=P.customApplication?.(location.href)||nativeSite()?applicationRoot():document;return [...(root?.querySelectorAll('button,input[type="submit"],[role="button"]')||[])].filter(e=>!bar?.contains(e)&&visible(e)&&!e.disabled&&e.getAttribute('aria-disabled')!=='true');}
const buttonName=e=>compact(e.innerText||e.value||e.getAttribute('aria-label'));
const isSubmitAction=e=>/^(?:submit(?: my| your| the)?(?: application)?|send(?: my| the)? application|complete application)$/i.test(buttonName(e))||!!P.customApplication?.(location.href)&&hasApplicationFields()&&/^(?:apply|apply now)$/i.test(buttonName(e));
const isNextAction=e=>/^(?:next(?: step)?|continue(?: application)?|save\s*(?:&|and)\s*continue|save and next|review(?: application)?|proceed)$/i.test(buttonName(e))||!!nativeSite()&&/^(?:review your application|continue to next step)$/i.test(buttonName(e));
function hasApplicationFields(){return controls().some(e=>!['hidden','submit','button','reset','image','search'].includes(e.type)&&e.getAttribute('role')!=='searchbox');}
// Submit only when a visible resume upload actually holds the saved resume (same
// file name and size), or the board already shows a selected resume.
function resumeAttachment(){
 const inputs=[...(applicationRoot()?.querySelectorAll('input[type="file"]')||[])].filter(e=>controlVisible(e)&&!/cover|portfolio/i.test(label(e)+' '+e.name+' '+e.id)&&/resume|cv|curriculum/i.test(label(e)+' '+e.name+' '+e.id));
 if(!inputs.length)return {ok:true};
 if(nativeSite()&&nativeResumeSelected())return {ok:true};
 const r=packet?.resume,expectedSize=r?.base64?Math.floor(r.base64.replace(/=+$/,'').length*3/4):null;
 for(const e of inputs){const f=e.files?.[0];if(!f)continue;if(!r?.name||f.name===r.name&&(expectedSize===null||f.size===expectedSize))return {ok:true};return {ok:false,reason:'The attached resume ('+f.name+') is not your saved resume. Check it before submitting.'};}
 return inputs.some(isRequired)||r?.base64?{ok:false,reason:'Your resume is not attached to this form.'}:{ok:true};
}
function readyForMySubmit(){if(!resumeAttachment().ok)return false;const check=review(),actions=buttons(),p=formProgress(),reviewOnly=p.required===0&&nativeReviewOnly();return !attempted&&!initialReceipt&&(hasApplicationFields()||reviewOnly)&&!check.reason&&(p.required>0&&p.required===p.filled||reviewOnly)&&actions.filter(isSubmitAction).length===1&&!actions.some(isNextAction);}
function preparationMessage(check){
 if(check.reason)return check.reason;
 if(!hasApplicationFields())return 'The application form is not open yet. Open Application or Apply to begin autofill.';
 const actions=buttons();
 if(readyForMySubmit())return 'Ready to submit - all supported fields are filled. Review the form, then click Submit.';
 return 'This step is filled. Continue to the next employer step; autofill will prepare fields as they appear.';
}
function applicationEntry(){
 // Open an empty entry page, never advance a populated step. Ashby exposes
 // both an Application tab and an Apply button; prefer its unique tab.
 if(hasApplicationFields())return null;
 const board=nativeSite();
 if(board==='linkedin'){const found=easyApplyButtons();return found[0]||null;}
 if(board==='indeed'){const found=indeedApplyButtons();return found.length===1?found[0]:null;}
 const custom=P.customApplication?.(location.href);
 if(custom){
  if(applicationRoot()?.querySelector('input[type="file"]'))return null;
  const candidates=[...document.querySelectorAll('button')].filter(e=>visible(e)&&!e.disabled&&/^(?:apply|apply now)$/i.test(buttonName(e)));
  // The observed iitjobs header/footer buttons open the same Quick Apply modal.
  if(custom==='iitjobs'&&candidates.length===2&&candidates.every(e=>/^apply now$/i.test(buttonName(e))))return candidates[0];
  return candidates.length===1?candidates[0]:null;
 }
 if(location.hostname==='jobs.ashbyhq.com'){
  const tab=document.querySelector('[role="tab"]#job-application-form');
  if(tab&&visible(tab)&&tab.getAttribute('aria-selected')!=='true'&&!tab.disabled)return tab;
 }
 const entries=buttons().filter(e=>/^(?:apply|apply now|apply for this job|start application)$/i.test(buttonName(e)));
 return entries.length===1?entries[0]:null;
}
async function advance(){
 if(!bar)mount();
 // Capture the receipt before a backend/state check can fail. Once attempted,
 // this branch performs evidence synchronization only, including after Stop.
 if(attempted&&!initialReceipt){pendingReceipt=pendingReceipt||receipt();if(pendingReceipt){const result=await send('receipt',{receipt:pendingReceipt});note.textContent=result?.pending?(result.needsReview?'Employer receipt saved in this browser. Sign in or review synchronization; do not resubmit.':'Employer receipt saved in this browser. Synchronization will retry automatically; do not resubmit.'):'Employer receipt verified. Application submitted.';stopped=true;clearInterval(timer);return;}}
 const state=await send('state');attempted=attempted||state.attempted;
 if(state.flowElsewhere){stopped=true;clearInterval(timer);note.textContent='Continuing in the Indeed application tab.';return;}
 const blocker=nativeSite()&&!attempted?P.nativeBlocker(bodyText()):null;
 if(blocker?.kind==='rate-limit'){stopped=true;clearInterval(timer);await send('site-error',{code:429,native:true,empty:false,initial:false});note.textContent=blocker.message;return;}
 if(blocker)return report(blocker.message);
 const issue=siteIssue();if(issue){stopped=true;clearInterval(timer);const result=await send('site-error',{code:issue.code,empty:controls().length===0&&!document.querySelector('form'),initial:lastStep===''});note.textContent=result.message;return;}
 const text=receipt();if(text&&!initialReceipt&&attempted){await send('receipt',{receipt:text});note.textContent='Employer receipt verified. Application submitted.';stopped=true;clearInterval(timer);return;}
 if(attempted){if(!submitAt)submitAt=Date.now();note.textContent=Date.now()-submitAt>30000?'Submission uncertain. Check the employer receipt before retrying.':'Awaiting employer confirmation. Your Submit click is not yet a confirmed submission.';return;}
 await send('progress',{fields:[],message:'Preparing the selected employer form',blocked:false,progress:formProgress()});
 const check=review();if(check.fields.length){const issue=check.fields.map(q=>aiIssues.get(q)).find(Boolean);if(issue)check.reason+=' · '+issue;}if(initialReceipt)return report('An existing receipt is visible. Verify this application manually.');
 if(!check.reason&&!hasApplicationFields()&&!nativeFormOpen()){
  const entry=applicationEntry(),current=signature();
  if(entry&&lastStep===''){await send('step',{entry:true});lastStep=current;stepAt=Date.now();pageWaitAt=Date.now();entry.click();note.textContent='Opening the employer application form.';return;}
  if(Date.now()-pageWaitAt<(nativeSite()==='indeed'?30000:20000)){note.textContent='Waiting for the employer application form to load.';return;}
  return report(preparationMessage(check),check.fields);
 }
 if(!state.automatic||state.autofillOnly&&!state.prepareSteps){await report(preparationMessage(check),check.fields,true);return;}
 if(check.reason)return report(check.reason,check.fields);
 const signatureNow=signature();if(lastStep===signatureNow){if(Date.now()-stepAt>15000)await report('This step did not advance. Check employer validation.');return;}
 const bs=buttons(),submit=bs.filter(isSubmitAction),next=bs.filter(isNextAction);
 if(!controls().length&&!bs.some(b=>isSubmitAction(b)||isNextAction(b)||/^(?:apply|apply now|apply for this job|start application)$/i.test(buttonName(b)))&&Date.now()-pageWaitAt<20000){note.textContent='Waiting for the employer form to load…';return;}
 if(submit.length===1&&next.length===0){
  if(!controls().length&&!document.querySelector('form')&&!nativeReviewOnly())return report('Cannot identify the final application form.');await send('capture',{fields:formAnswers()});const finalCheck=review();if(finalCheck.reason)return report(finalCheck.reason,finalCheck.fields);
  const finalButtons=buttons(),finalSubmit=finalButtons.filter(isSubmitAction);if(finalSubmit.length!==1||finalButtons.some(isNextAction))return report('The form changed before final review. Review this step.');{const attachment=resumeAttachment();if(!attachment.ok)return report(attachment.reason,['Resume'],true);}if(!readyForMySubmit())return report('Review the employer form: required fields or the final action could not be verified.',[],true);if(packet.autonomousSubmit!==true||state.autonomousSubmit!==true)return report('Ready to submit — all supported fields are filled. Review the form, then click Submit.',[],true);
  if(P.submissionDeclaration(bodyText()))return report('The final Submit action includes an employer declaration. Review and submit this form yourself.');
  const before=bodyText(),grant=await send('attempt',{before,automatic:true,human:false,clickId:crypto.randomUUID()});
  attempted=true;submitAt=Date.now();if(grant?.permitted!==true)return report('Submission authorization was not confirmed. Check the employer receipt before retrying.');
  const recheck=review();if(recheck.reason)return report('Form changed after submission authorization. '+recheck.reason,recheck.fields);
  automaticSubmissionInProgress=true;finalSubmit[0].click();note.textContent='Submitted to the employer; waiting for its receipt.';startReceiptMonitor();return;
 }
 if(next.length===1&&submit.length===0){if(!controls().length&&!nativeFormOpen())return report('Cannot identify fields for this step.');if(stepsAdvanced>=MAX_FORM_STEPS)return report('Stopped after '+MAX_FORM_STEPS+' form steps without reaching the final step. Review this application yourself.');stepsAdvanced++;await send('capture',{fields:formAnswers()});await send('step');if(nativeSite()){const p=formProgress();if(p.required===p.filled)nativeStepsVerified++;}lastStep=signatureNow;stepAt=Date.now();next[0].click();return;}
 const apply=bs.filter(e=>/^(?:apply|apply now|apply for this job|start application)$/i.test(buttonName(e)));if(!controls().length&&apply.length===1&&lastStep===''){await send('step');lastStep=signatureNow;stepAt=Date.now();apply[0].click();return;}await report('Application action is unfamiliar or ambiguous. Continue manually.');
}
function startReceiptMonitor(){stopped=false;clearInterval(timer);timer=setInterval(monitor,2500);}
async function observeManualSubmission(){
 const clickId=crypto.randomUUID();
 submissionRecording=true;attempted=true;submitAt=Date.now();if(note)note.textContent='Awaiting employer confirmation. Your Submit click is not yet a confirmed submission.';
 // Observe the user's native action; never cancel, replay, or synthesize Submit.
 startReceiptMonitor();
 try{await send('attempt',{before:bodyText(),human:true,clickId});}
 catch(error){if(note)note.textContent='Your click was sent to the employer. ApplyPilot could not record it: '+error.message+'. Check the employer confirmation.';}
 finally{submissionRecording=false;}
}
async function monitor(){if(!started||busy||stopped||Date.now()<monitorRetryAt)return;busy=true;try{if(!attempted)await fill();await advance();monitorFailures=0;monitorRetryAt=0;}catch(e){
 if(attempted&&(!e.status||e.status>=500||e.status===429)){
  monitorRetryAt=Date.now()+Math.min(60000,2500*2**Math.min(monitorFailures++,5));
  if(note)note.textContent='Receipt synchronization is reconnecting. The application will not be submitted again.';
 }else{stopped=true;clearInterval(timer);if(note)note.textContent='Connection or form error: '+e.message;await send('progress',{fields:[],message:e.message,blocked:true}).catch(()=>{});}
}finally{busy=false;}}
// Recheck saved answers in the existing form. Explicit preparation campaigns may
// advance non-submit steps; the final action still requires its separate grant.
let savedRefreshBusy=false,lastRefreshSignature='',formChanged=false,formChangeTimer;
// Loop guards: ApplyPilot's own edits are not "form changes"; an unchanged
// answer set is refilled at most MAX_REFILLS times; an identical blocker is
// reported once. New saved answers or a genuinely different form reset them.
const MAX_REFILLS=2;let selfEditUntil=0,refills=0,refillSnapshot='',lastBlockedReport='';
const answerSnapshot=p=>JSON.stringify([p?.profile,p?.answers,p?.aiAssistance,p?.applicationOnlyQuestions,p?.autonomousSubmit,p?.prepareSteps]);
async function refreshPausedAnswers(){
 if(document.activeElement?.matches?.('input,select,textarea,[contenteditable="true"]'))return;
 if(!started||!stopped||busy||savedRefreshBusy||submissionRecording||attempted||siteIssue()||receipt())return;
 savedRefreshBusy=true;busy=true;
 try{
  const state=await send('state');if(state.attempted){attempted=true;if(!state.autofillOnly)return;}if(!state.refreshEnabled)return;
  const latest=await send('packet');if(latest.job.attempted){attempted=true;if(!latest.autofillOnly)return;}
  const formSignature=signature();
  if(answerSnapshot(latest)===answerSnapshot(packet)&&formSignature===lastRefreshSignature&&!formChanged){const check=review();await report(preparationMessage(check),check.fields,true);return;}
  const snapshotNow=answerSnapshot(latest);
  if(snapshotNow!==refillSnapshot){refillSnapshot=snapshotNow;refills=0;}
  if(refills>=MAX_REFILLS){const check=review();await report(preparationMessage(check),check.fields,true);return;}
  refills++;
  lastRefreshSignature=formSignature;formChanged=false;
  packet=latest;busy=true;attemptedCustom=new WeakMap();
  if(!await checkNativePosting())return;
  // Reuse saved facts and bounded AI preparation, preserving existing field values.
  selfEditUntil=Date.now()+60000;try{await fill();}finally{selfEditUntil=Date.now()+1500;}const check=review();
  if((packet.autonomousSubmit===true||packet.prepareSteps===true)&&state.refreshEnabled&&!check.reason){stopped=false;await advance();if(!stopped)startReceiptMonitor();}else await report(preparationMessage(check),check.fields,true);
 }catch{/* Keep the existing form and edits intact when the connection is unavailable. */}
 finally{busy=false;savedRefreshBusy=false;}
}
if(!siteIssue()){
 setInterval(refreshPausedAnswers,30000);
 new MutationObserver(changes=>{
  if(busy||Date.now()<selfEditUntil)return;
  if(!changes.some(c=>!bar?.contains(c.target)&&(c.type==='attributes'||[...c.addedNodes,...c.removedNodes].some(n=>n!==bar))))return;
  formChanged=true;clearTimeout(formChangeTimer);
  formChangeTimer=setTimeout(()=>{if(packet?.autofillOnly)refreshPausedAnswers();},750);
 }).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['required','aria-required','aria-invalid','aria-busy','hidden','disabled','aria-disabled','style','class']});
}
async function resumeFill(){
 if(busy)throw Error('Form preparation is already running. Wait for it to finish.');busy=true;clearInterval(timer);pageWaitAt=Date.now();
 try{packet=await send('packet');attempted=attempted||!!packet.job.attempted||!!(await send('state')).attempted;
  if(!started){initialReceipt=!attempted&&(!!receipt()||!!nativeSite()&&(!!P.receipt(bodyText())||P.nativeAlreadyApplied(bodyText())));started=true;}
  if(initialReceipt&&nativeSite()){if(!bar)mount();await report('An existing application is shown for this job. Verify it on the job board; it will not be submitted again.');return;}
  if(!await checkNativePosting())return;
  stopped=false;attemptedCustom=new WeakMap();letterTried=new WeakMap();if(!attempted)await fill();await advance();if(!stopped)timer=setInterval(monitor,2500);
 }finally{busy=false;}
}
async function begin(){try{await resumeFill();}catch(e){if(packet){if(!bar)mount();note.textContent=e.message;if(attempted){started=true;startReceiptMonitor();}else await send('progress',{fields:[],message:e.message,blocked:true}).catch(()=>{});}/* Unlinked tabs remain untouched and can be linked later. */}}

const pendingHumanAnswers=new Map();let answerSaveTimer,answerSaveBusy=false;
async function flushHumanAnswers(){
 if(answerSaveBusy||!pendingHumanAnswers.size)return;answerSaveBusy=true;
 const status=document.getElementById('applypilot-answer-save-status');
 try{for(const [question,entry] of [...pendingHumanAnswers]){if(status)status.textContent='Saving answer...';const result=await send('autosave',{question,answer:entry.answer,resume:entry.resume});if(pendingHumanAnswers.get(question)===entry)pendingHumanAnswers.delete(question);if(status)status.textContent=result.pending?'Saved on this browser; database sync will retry.':'Saved automatically';}}
 catch(e){if(status)status.textContent='Answer not synced: '+e.message+' - retrying.';}
 finally{answerSaveBusy=false;if(pendingHumanAnswers.size)answerSaveTimer=setTimeout(flushHumanAnswers,5000);}
}
function humanAnswerChanged(e){
 if(!started||!e.isTrusted||e.type==='focusout'&&programmaticFields.has(e.target)||bar?.contains(e.target)||!e.target.matches?.('input,select,textarea,[contenteditable="true"],[role="combobox"],[role="checkbox"],[role="radio"]'))return;
 recordAssistance();fieldEdits.set(e.target,(fieldEdits.get(e.target)||0)+1);nativeExpected.delete(e.target);multiExpected.delete(e.target);uncommittedCustom.delete(e.target);completedCustom.delete(e.target);const q=label(e.target);if(protectedField(e.target))return;
 const row=formAnswers().find(r=>r.question===q);if(!row)return;pendingHumanAnswers.set(q,{answer:row.answer,resume:e.type!=='input'});
 clearTimeout(answerSaveTimer);answerSaveTimer=setTimeout(flushHumanAnswers,e.type==='input'?650:0);
}
for(const type of ['input','change','focusout'])document.addEventListener(type,humanAnswerChanged,true);
document.addEventListener('click',e=>{if(!e.isTrusted||!started||bar?.contains(e.target))return;const control=e.target.closest?.('[role="checkbox"],[role="radio"],[role="combobox"]');if(control)setTimeout(()=>humanAnswerChanged({isTrusted:true,type:'change',target:control}),100);},true);

document.addEventListener('click',e=>{
 const b=e.target.closest?.('button,input[type="submit"],[role="button"]');if(!started||!e.isTrusted||!b||bar?.contains(b))return;
 recordAssistance();if(isSubmitAction(b)&&(!b.form||b.form.checkValidity())){lastNativeSubmitClickAt=Date.now();void observeManualSubmission();}
},true);
document.addEventListener('submit',e=>{
 if(!started||!e.isTrusted||automaticSubmissionInProgress)return;
 const form=e.target,submitter=e.submitter&&isSubmitAction(e.submitter)?e.submitter:buttons().find(b=>b.form===form&&isSubmitAction(b));
 if(submitter&&Date.now()-lastNativeSubmitClickAt>1000){recordAssistance();void observeManualSubmission();}
},true);
chrome.runtime.onMessage.addListener((m,sender,reply)=>{
 if(m.action==='preparation-status'){reply({busy:!!busy,stopped:!!stopped,attempted:!!attempted,started:!!started,jobId:packet?.job?.id,url:location.href,readyForSubmit:!!started&&!busy&&readyForMySubmit(),challenge:liveChallenge()?.message||''});return;}
 if(m.action==='fill'){resumeFill().then(()=>reply({ok:true})).catch(e=>reply({error:e.message}));return true;}
});
// Read-only listing inspection (LinkedIn/Indeed job page opened by the helper for
// one saved job). Reads the posting and reports it; never fills, clicks, uploads
// or claims. A board limit or verification page is reported, not bypassed.
async function inspectListing(){
 const site=nativeSite();if(site!=='linkedin'&&site!=='indeed')return false;
 let role;try{role=await chrome.runtime.sendMessage({action:'listing-role'});}catch{return false;}
 if(!role?.ok||role.data?.inspect!==true)return false;
 for(let i=0;i<24;i++){if(P.nativeBlocker(bodyText()))break;const snap=postingSnapshot();if(snap.title&&snap.company)break;await new Promise(r=>setTimeout(r,500));}
 const blocker=P.nativeBlocker(bodyText());
 if(blocker){await send('listing-limit',{kind:blocker.kind}).catch(()=>{});return true;}
 const text=bodyText(),alreadyApplied=!!P.receipt(text)||P.nativeAlreadyApplied(text);
 await send('listing-check',{...postingSnapshot(),alreadyApplied}).catch(()=>{});
 return true;
}
inspectListing().then(inspected=>{if(!inspected)begin();}).catch(()=>begin());
})();
