import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {apiServer} from './server.js';
// A second launcher that loses the port race never starts a worker.
if(!apiServer.listening)await once(apiServer,'listening');
let stopping=false,child=null;
function launch(){if(stopping)return;child=spawn(process.execPath,['worker.js'],{cwd:import.meta.dirname,stdio:['inherit','inherit','inherit','ipc'],env:{...process.env,APPLYPILOT_MANAGED_WORKER:'true'}});child.on('exit',(code)=>{if(stopping)return;console.error(`Worker exited (${code}); restarting shortly`);setTimeout(launch,3000)})}
if(process.env.LOCAL_BROWSER_ONLY==='true'){
 const {runDueSearches}=await import('./discovery.js');let busy=false;const tick=async()=>{if(busy)return;busy=true;try{await runDueSearches()}catch(e){console.error('Discovery:',e.message)}finally{busy=false}};setInterval(tick,60000);tick();
}else launch();process.on('SIGTERM',()=>{stopping=true;child?.kill('SIGTERM');setTimeout(()=>process.exit(0),1000)});
