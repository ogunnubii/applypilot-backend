import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const defaults = {employers:[{key:'td',name:'TD'}],defaultEmployer:'td',defaultQuery:'DevOps',upstream:{url:'https://example.test/pickle'}};
const off = {enabled:false,employer:'td',query:'DevOps',lastAdded:0};
const jobs = [
  {title:'Cloud Engineer',company:'TD',location:'Toronto',url:'https://example.test/jobs/1'},
  {title:'Platform Engineer',url:'https://example.test/jobs/2'},
  {title:'Invalid link',url:'javascript:alert(1)'}
];

function element(tagName) {
  return {tagName,textContent:'',children:[],disabled:false,dataset:{},style:{},classList:{add(){},remove(){}},
    insertBefore(node){this.children.unshift(node);},append(...nodes){this.children.push(...nodes);},replaceChildren(...nodes){this.children=nodes;},
    setAttribute(name,value){this[name]=value;},getAttribute(name){return this[name];},removeAttribute(){},
    querySelectorAll(){return [];},querySelector(){return this;},contains(){return false;}};
}

function fixture() {
  const panel = element('section');
  const ctx = vm.createContext({document:{createElement:element},URL});
  vm.runInContext(source('web/pickle-view.js'),ctx);
  return {panel,mount:ctx.ApplyPilotPickle.mount};
}

test('loads defaults, searches on demand, and imports only explicit individual picks',async()=>{
  const {panel,mount} = fixture(), calls=[];
  let imports = 0;
  const api = async (path,method='GET',payload) => {
    calls.push([path,method,JSON.parse(JSON.stringify(payload??null))]);
    if(path==='/pickle/schedule') return off;
    if(method==='GET') return defaults;
    if(path==='/pickle/preview') return {jobs,total:10,source:{name:'Ashby'}};
    return ++imports===1 ? {added:1,repeated:0} : {added:0,repeated:1};
  };
  await mount(panel,api,()=>true);
  const [, ,form,,status,,resultSource,results,sourceLink] = panel.children;
  assert.deepEqual(calls,[['/pickle/preview','GET',null],['/pickle/schedule','GET',null]]);
  assert.equal(sourceLink.children[0].href,defaults.upstream.url);
  const [employer,query,search] = form.children;
  assert.equal(employer.children[0].value,'td');
  assert.equal(query.children[0].value,'DevOps');
  assert.equal(search.disabled,false);
  assert.equal(query.children[0].maxLength,64);
  query.children[0].value='  engineer  ';
  await form.onsubmit({preventDefault(){}});
  assert.equal(status.textContent,'Showing 3 of 10 openings.');
  assert.equal(resultSource.hidden,false);
  assert.equal(resultSource.textContent,'Source · Ashby');
  assert.equal(sourceLink.children[0].href,defaults.upstream.url);
  assert.equal(calls.length,3);
  const [first,second,unsafe]=results.children;
  assert.equal(unsafe.children.length,1);
  assert.equal(unsafe.children[0].children[0].tagName,'strong');
  assert.equal(first.children[0].children[0].href,jobs[0].url);
  await first.children[1].onclick();
  await first.children[1].onclick();
  await second.children[1].onclick();
  assert.equal(first.children[1].textContent,'Added for screening');
  assert.equal(second.children[1].textContent,'Already in intake');
  assert.deepEqual(calls.slice(2),[
    ['/pickle/preview','POST',{employer:'td',query:'engineer'}],
    ['/pickle/import','POST',{employer:'td',query:'engineer',url:jobs[0].url}],
    ['/pickle/import','POST',{employer:'td',query:'engineer',url:jobs[1].url}]
  ]);
});

test('shows a plain-language retry message for rate limits and preserves other search errors',async()=>{
  const {panel,mount}=fixture();
  const failures=[
    Object.assign(Error('The employer returned HTTP 429.'),{status:502}),
    Object.assign(Error('Request failed.'),{status:429}),
    Object.assign(Error('Choose an employer from the list.'),{status:400})
  ];
  const api=async(path,method)=>{
    if(method==='POST')throw failures.shift();
    return path==='/pickle/schedule'?off:defaults;
  };
  await mount(panel,api,()=>true);
  const [,description,form,,status]=panel.children;
  assert.doesNotMatch(description.textContent,/Workday/);
  const submit=()=>form.onsubmit({preventDefault(){}});
  await submit();assert.match(status.textContent,/limiting requests.*try again/i);
  await submit();assert.match(status.textContent,/too many requests.*try again/i);
  await submit();assert.equal(status.textContent,'Choose an employer from the list.');
});

test('retries a failed catalog and ignores an outstanding search after signout',async()=>{
  const {panel,mount}=fixture();
  let catalogCalls=0, current=true;
  const response=Promise.withResolvers();
  const api=async (path,method)=>{
    if(path==='/pickle/schedule')return off;
    if(method==='POST')return response.promise;
    if(++catalogCalls===1)throw Error('Unavailable');
    return defaults;
  };
  await mount(panel,api,()=>current);
  const [,,form,,status,retry,,results]=panel.children;
  assert.equal(retry.hidden,false);
  assert.equal(form.children[2].disabled,true);
  await retry.onclick();
  const pending=form.onsubmit({preventDefault(){}});
  current=false;
  response.resolve({jobs,total:3});await pending;
  assert.equal(results.children.length,0);
  assert.equal(status.textContent,'Searching openings…');
});


test('only explicit controls update the saved daily criteria and turn them off',async()=>{
  const {panel,mount}=fixture(), changes=[];
  const api=async(path,method,body)=>{
    if(path==='/pickle/preview')return defaults;
    if(method!=='POST')return off;
    changes.push(JSON.parse(JSON.stringify(body)));
    return {...body,running:body.enabled,nextRunAt:'2027-01-04T15:00:00Z',
      lastRunAt:'2027-01-03T15:00:00Z',lastAdded:2,lastMessage:'Checked five openings.'};
  };
  await mount(panel,api,()=>true);
  const [,,form,daily]=panel.children;
  const [summary,,details,save,stop,,status]=daily.children;
  assert.deepEqual(changes,[]);
  assert.equal(stop.hidden,true);
  assert.equal(summary.textContent,'Daily search · Off');
  const query=form.children[1].children[0];
  query.value='  Terraform ';
  await save.onclick();
  assert.equal(summary.textContent,'Daily search · On');
  assert.match(details.textContent,/TD · Terraform/);
  assert.match(details.textContent,/2 added for screening/);
  assert.match(details.textContent,/Next run/);
  assert.equal(stop.hidden,false);
  query.value='Platform';
  await save.onclick();
  query.value='different preview';
  await stop.onclick();
  assert.equal(status.textContent,'Daily search turned off.');
  assert.deepEqual(changes,[{enabled:true,employer:'td',query:'Terraform'},
    {enabled:true,employer:'td',query:'Platform'},{enabled:false,employer:'td',query:'Platform'}]);
});

test('the owner can enable a rotation from the dashboard and see its cadence',async()=>{
  const {panel,mount}=fixture(), changes=[];
  await mount(panel,async (path,method,body)=>{
    if(path==='/pickle/preview')return defaults;
    if(method!=='POST')return off;
    changes.push({...body});
    return {...body,employerCount:16};
  },()=>true);
  const daily=panel.children[3];
  await daily.children.at(-1).onclick();
  assert.deepEqual(changes,[{enabled:true,employer:'td',query:'DevOps',mode:'rotation'}]);
  assert.equal(daily.children[0].textContent,'Employer rotation · On');
  assert.match(daily.children[2].textContent,/16 employers every 15 minutes/);
});

test('a slow or unavailable schedule leaves the one-off search usable and can be reloaded',async()=>{
  const {panel,mount}=fixture(), gate=Promise.withResolvers();
  let scheduleCalls=0;
  const api=async(path,method)=>{
    if(path==='/pickle/schedule')return ++scheduleCalls===1?gate.promise:off;
    return method==='POST'?{jobs:[],total:0}:defaults;
  };
  const ready=mount(panel,api,()=>true);
  await new Promise(resolve=>setImmediate(resolve));
  const [,,form,daily,status]=panel.children;
  const [,,,save,,reload,scheduleStatus]=daily.children;
  assert.equal(save.disabled,true);
  assert.equal(form.children[2].disabled,false);
  await form.onsubmit({preventDefault(){}});
  assert.match(status.textContent,/No openings matched/);
  gate.reject(Error('Unavailable'));await ready;
  assert.equal(reload.hidden,false);
  assert.equal(form.children[2].disabled,false);
  assert.match(scheduleStatus.textContent,/Unavailable/);
  await reload.onclick();
  assert.equal(save.disabled,false);
  assert.equal(reload.hidden,true);
});

for(const [html,asset] of [['assistant-page.html','assistant-client.js'],['web/progress.html','web/progress.js']]){
  test(asset+' shows the isolated route with an existing login and starts no worker polling',async()=>{
    const map=new Map(), requests=[],timers=[];
    const select=key=>{if(!map.has(key))map.set(key,element('div'));return map.get(key);};
    select('.focus-back').href='/assistant';
    const doc={querySelector:select,getElementById:()=>null,querySelectorAll:()=>[],createElement:element,createTextNode:element,body:element('body')};
    const storage={getItem:()=>null,setItem(){},removeItem(){}};
    const ctx=vm.createContext({document:doc,URLSearchParams,URL,location:new URL('https://example.test/assistant?view=pickle'),
      window:{addEventListener(){}},localStorage:storage,sessionStorage:storage,setInterval:(fn,time)=>timers.push(time),ApplyPilotPolicy:{attentionOrder:rows=>rows},console});
    const markup=source(html);
    assert.match(markup,/<a [^>]*href="\?view=pickle"[^>]*>Pickle<\/a>/);
    assert.match(markup,/<section [^>]*id="pickle-panel"/);
    assert.ok(markup.includes('src="/pickle-view.js" defer'));
    vm.runInContext(source('web/pickle-view.js'),ctx);
    vm.runInContext(source(asset),ctx);
    assert.equal(doc.body.dataset.view,'pickle');
    ctx.api=async path=>{requests.push(path);return path==='/me'?{user:{email:'fixture@example.test'}}:path==='/pickle/schedule'?off:defaults;};
    await vm.runInContext("token='fixture';restoreAuthenticatedWorkspace()",ctx);
    await vm.runInContext('refresh(true)',ctx);
    assert.deepEqual(requests,['/me','/pickle/preview','/pickle/schedule']);
    assert.deepEqual(timers,[]);
    assert.equal(select('#workspace').hidden,false);
    assert.equal(select('#pickle-panel').children[0].textContent,'Pickle');
  });
}
