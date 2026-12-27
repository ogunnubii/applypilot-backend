import test from 'node:test';
import assert from 'node:assert/strict';
import {employmentContext} from '../employment-answers.js';
import {hostedFieldAnswer,hostedOptionChoice} from '../hosted-form.js';
import {automaticTextAnswer} from '../automatic-answer.js';

const afterOffer='How soon can you join after receiving an offer?';
const earliestStart='How soon are you available to start?';
function applicant(company,availability,application={}){
 const facts=availability===undefined?{}:{'Available to start':availability};
 const profile={answers_json:JSON.stringify(facts)};
 const job={company,answers_json:JSON.stringify(application)};
 return {...profile,employment_context:employmentContext(profile,job)};
}

test('two ShyftLabs fields and a second employer use the same explicitly saved start availability',async()=>{
 const profile=applicant('ShyftLabs','Immediately');
 for(const field of [{label:afterOffer+'✱',type:'text',required:true},{label:earliestStart,type:'textarea',required:false}]){
  assert.deepEqual(hostedFieldAnswer(field,profile),{kind:'employment',answer:'Immediately'});
 }
 const other=applicant('Second employer','Immediately'), question='How soon could you start work?';
 const options=[{index:0,label:'Select one',disabled:true},{index:1,label:'Immediately'},{index:2,label:'Two weeks'}];
 assert.equal(hostedOptionChoice({label:question,type:'select'},options,other),options[1]);
 assert.deepEqual(await automaticTextAnswer({profile:other,job:{},question,answers:{}}),{answer:'Immediately',source:'saved'});
});

test('missing facts, conditions, units and different commitments cannot generate a start answer',async()=>{
 let modelCalls=0;
 const profile={...applicant('Other',undefined),ai_consent:true};
 for(const [question,fieldHelp] of [[afterOffer,''],[earliestStart,''],['How soon could you start after relocating?',''],[earliestStart,'The start date is conditional on receiving clearance.']]){
  const result=await automaticTextAnswer({profile,job:{},question,fieldHelp,answers:{},draft:async()=>{modelCalls++;return {answer:'Made-up availability'};}});
  assert.equal(result.answer,null);
 }
 assert.equal(modelCalls,0);
 const dateProfile=applicant('Other','2027-04-01');
 assert.equal(hostedFieldAnswer({label:afterOffer,type:'text'},dateProfile),null);
 assert.equal(hostedFieldAnswer({label:earliestStart,type:'date'},dateProfile).answer,'2027-04-01');
 assert.equal(hostedFieldAnswer({label:afterOffer,type:'date'},applicant('Other','Immediately')),null);
 assert.equal(hostedFieldAnswer({label:earliestStart,type:'number'},applicant('Other','Immediately')),null);
 assert.equal(hostedFieldAnswer({label:afterOffer,type:'text'},applicant('Other','After my current project ends')),null);
 assert.equal(hostedFieldAnswer({label:'What is your notice period?',type:'text'},applicant('Other','Immediately')),null);
 assert.equal(hostedFieldAnswer({label:earliestStart,description:'After obtaining a new work permit.'},applicant('Other','Immediately')),null);
 const explicit=applicant('Other','2027-04-01',{[afterOffer]:'Three weeks after receiving an offer'});
 assert.equal(hostedFieldAnswer({label:afterOffer,type:'text'},explicit).answer,'Three weeks after receiving an offer');
});

test('the stored phrase Available immediately works in both employer fields without losing its wording',async()=>{
 const profile=applicant('ShyftLabs','Available immediately');
 for(const field of [{label:afterOffer+'✱',type:'text'},{label:earliestStart,type:'textarea'}]){
  assert.equal(hostedFieldAnswer(field,profile)?.answer,'Available immediately');
  assert.deepEqual(await automaticTextAnswer({profile,job:{},question:field.label,answers:{}}),
   {answer:'Available immediately',source:'saved'});
 }
 const options=[{label:'Immediately'},{label:'Two weeks'}];
 assert.equal(hostedOptionChoice({label:'How soon could you start work?',type:'select'},options,profile),options[0]);
 for(const unavailable of [undefined,'Not available immediately','Available immediately if clearance is approved','Available immediately after relocating','2027-04-01']){
  assert.equal(hostedFieldAnswer({label:afterOffer,type:'text'},applicant('Other',unavailable)),null);
 }
});
