import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {setImmediate as nextTurn} from 'node:timers/promises';
import test from 'node:test';
import vm from 'node:vm';

function dashboard(asset){
  const elements=new Map(),timers=new Map(),requests=[],me=[];
  function node(){return {style:{},dataset:{},children:[],value:'',textContent:'',
    append(){},insertBefore(){},replaceChildren(){},querySelector(){return null;},
    removeAttribute(){},setAttribute(){},contains(){return false;}};}
  function select(key){if(!elements.has(key))elements.set(key,node());return elements.get(key);}
  const document={getElementById:()=>null,querySelector:select,querySelectorAll:()=>[],createElement:node,createTextNode:node,body:node()};
  const storage={getItem:()=>null,setItem(){},removeItem(){}};
  const ctx=vm.createContext({document,window:{addEventListener(){}},location:new URL('https://example.test/assistant'),
    localStorage:storage,sessionStorage:storage,URLSearchParams,setInterval:(fn,time)=>timers.set(time,fn),
    ApplyPilotPolicy:{attentionOrder:rows=>rows},console});
  vm.runInContext(readFileSync(new URL('../'+asset,import.meta.url),'utf8'),ctx);
  // Exercise the real polling, authentication, loading and workspace rendering.
  // Secondary panels are independent of this request cycle.
  const panels=['notificationSettings','autopilotControl','importControl','refreshFunnel','updateDiscovery',
    'updateAIStatus','renderHistoryOverview','renderBrowserReadiness','renderMissingAnswers','renderContinuationQueue',
    'drainContinuations','renderLibraryLauncher','renderBatchControl','renderFocusControl','renderPreparationCampaign',
    'renderArchiveControl','placeWorkspacePanel','renderOperations','renderNextMatch','renderPipeline','renderEmployerLimits',
    'renderCooldownHistory','renderHomeSummary','renderAutomaticCampaign','applyFilters','revealLinkedJob'];
  for(const name of panels)if(typeof ctx[name]==='function')ctx[name]=()=>{};
  ctx.api=async path=>{
    if(path==='/jobs'||path==='/me'){
      const gate=Promise.withResolvers();
      (path==='/jobs'?requests:me).push(gate);return gate.promise;
    }
    if(path==='/application-history')return {records:[]};
    if(path==='/status')return {workerOnline:true};
    return {};
  };
  const run=code=>vm.runInContext(code,ctx);
  select('#workspace').hidden=true;
  run("token='first'");
  return {select,timers,requests,me,run};
}
for(const asset of ['assistant-client.js','web/progress.js']){
  test(asset+' coalesces slow ticks, refreshes after mutations and never renders a previous session',async()=>{
    const {select,timers,requests,me,run}=dashboard(asset);
    const current=run('refresh()');
    for(let i=0;i<12;i++)timers.get(15000)();
    assert.equal(requests.length,1);
    requests[0].resolve({jobs:[]});await current;
    assert.equal(select('#workspace').hidden,false);
    assert.match(select('#worker-state').textContent,/Worker connected/);

    const old=run('refresh()'), afterMutation=run('refresh(true)'), afterAnother=run('refresh(true)');
    assert.equal(afterMutation,afterAnother);
    timers.get(15000)();assert.equal(requests.length,2);
    select('#workspace').hidden=true;
    requests[1].resolve({jobs:[]});await old;await nextTurn();
    assert.equal(select('#workspace').hidden,true);
    assert.equal(requests.length,3);
    requests[2].resolve({jobs:[]});await afterMutation;
    assert.equal(select('#workspace').hidden,false);

    const prevAccount=run('refresh()'),prevSessionCheck=run('restoreAuthenticatedWorkspace()');
    run("token='second'");const newAccount=run('refresh()');
    select('#workspace').hidden=true;
    requests[3].resolve({jobs:[]});await prevAccount;
    me[0].reject(Object.assign(new Error('expired'),{status:401}));await prevSessionCheck;
    assert.equal(run('token'),'second');assert.equal(select('#workspace').hidden,true);
    requests[4].resolve({jobs:[]});await newAccount;assert.equal(select('#workspace').hidden,false);

    const inFlight=run('refresh()'),queued=run('refresh(true)');
    run("token=''");select('#workspace').hidden=true;
    requests[5].resolve({jobs:[]});await Promise.all([inFlight,queued]);
    assert.equal(select('#workspace').hidden,true);assert.equal(requests.length,6);
  });
}
