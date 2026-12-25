// Regression checks for the Windows launcher. CI has no Windows PowerShell, so
// these guard the constructs that broke (or would break) on PowerShell 5.1.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const ps1=readFileSync(new URL('../start-local.ps1',import.meta.url),'utf8');
const cmd=readFileSync(new URL('../ApplyPilot.cmd',import.meta.url),'utf8');
const code=ps1.split(/\r?\n/).filter(line=>!/^\s*#/.test(line));

test('no JavaScript is passed to node on the command line (PowerShell 5.1 strips its inner quotes)',()=>{
 // The original bug: node -p 'process.versions.node.split(".")[0]' arrived as split(.) and threw.
 for(const line of code)assert(!/\bnode(?:\.exe)?\b[^#\n]*\s(?:-p|-e|--print|--eval)\b/i.test(line),line);
 for(const line of code.filter(l=>/&\s*node\b/i.test(l)))assert(!line.includes('"'),'node arguments must not contain double quotes: '+line);
 assert(!/\bnode(?:\.exe)?\b[^\r\n]*\s(?:-p|-e)\b/i.test(cmd));
});

test('Node version check uses node --version and accepts 24+',()=>{
 assert.match(ps1,/\$version = \[string\]\(& node --version\)/);
 const pattern=/'\^v\(\\d\+\)\\\.'/;assert.match(ps1,pattern,'expected the ^v(\\d+)\\. pattern');
 const major=v=>(v.match(/^v(\d+)\./)||[])[1];
 assert.equal(major('v24.21.0'),'24');assert.equal(major('v100.0.1'),'100');assert.equal(major('24.0.0'),undefined);
 assert.match(ps1,/\[int\]\$Matches\[1\] -lt 24/);
});

test('secrets come from the .NET RNG and .env.local is written without a byte-order mark',()=>{
 assert.match(ps1,/RandomNumberGenerator\]::Create\(\)/);
 assert.match(ps1,/New-Object System\.Text\.UTF8Encoding \$false/);
 assert.match(ps1,/WriteAllLines\(\$envFile, \[string\[\]\]\$lines, \$utf8\)/);
 for(const line of code)assert(!/Set-Content[^\n]*\.env\.local/i.test(line)&&!/Out-File[^\n]*\.env\.local/i.test(line),line);
});

test('configurable port: -Port is validated, saved, and never confused with the resolved port',()=>{
 assert.match(ps1,/\[int\]\$Port = 0/);
 assert.match(ps1,/\$value -ge 1024 -and \$value -le 65535/);
 // PowerShell variables are case-insensitive: assigning "$port" would overwrite the -Port parameter.
 for(const line of code.filter(l=>!/^\s*\[int\]\$Port = 0,$/.test(l)))assert(!/\$port\s*=/i.test(line.replace(/\$portRequested/gi,'')),line);
 assert.match(ps1,/\$appPort = if \(\$portRequested\) \{ \$Port \} elseif \(Test-PortValue \$savedPort\) \{ \$savedPort \} else \{ 8080 \}/);
 assert.match(ps1,/\$url = "http:\/\/localhost:\$appPort"/);
 assert.match(ps1,/PORT = \$appPort; PUBLIC_ORIGIN = \$url; SERVICE_ORIGIN = \$url/,'port and origins stay in step');
 assert(!/localhost:8080/.test(code.join('\n')),'no hard-coded local origin');
});

test('a port used by another program is reported, never stopped or reused',()=>{
 assert.match(ps1,/function Test-PortFree/);
 assert.match(ps1,/ConnectAsync\('127\.0\.0\.1', \$appPort\)/);
 assert.match(ps1,/IPAddress\]::Loopback\), \$appPort/);
 assert(!/IPAddress\]::Any/.test(code.join('\n')),'no 0.0.0.0 bind (firewall prompt)');
 assert.match(ps1,/already used by another program[^"]*leaves it running/);
 // The only process ApplyPilot stops is the one recorded in its own PID file, and only if it is node.
 const stops=code.filter(l=>/Stop-Process/.test(l));assert.deepEqual(stops.map(l=>l.trim()),['Stop-Process -Id $p.Id']);
 assert.match(ps1,/\$p\.ProcessName -match '\^node'/);
});

test('ApplyPilot.cmd forwards arguments (quoted paths intact) and defaults to start',()=>{
 assert(cmd.includes('\r\n'),'CRLF line endings for cmd.exe');
 assert.match(cmd,/start-local\.ps1" start\r?\n/);
 assert.match(cmd,/start-local\.ps1" %\*\r?\n/);
 assert(!/set "AP_ARGS=%\*"/.test(cmd),'arguments are not re-parsed through a variable');
 assert.match(cmd,/-ExecutionPolicy Bypass -File/);
});

test('import uses the same .env.local (and therefore the same database and port)',()=>{
 assert.match(ps1,/\$importArgs = @\('--env-file=\.env\.local', 'import-local\.js', \$File\)/);
 const importer=readFileSync(new URL('../import-local.js',import.meta.url),'utf8');
 assert.match(importer,/process\.env\.PUBLIC_ORIGIN/);
});

test('Gemini key setup reads a hidden prompt, writes only .env.local and never prints the key',()=>{
 const start=ps1.search(/^\s+'gemini'\s+\{/m),block=ps1.slice(start,ps1.slice(start).search(/^\s+'shortcut'\s+\{/m)+start);
 assert(start>0&&block.length>100,'gemini command block found');
 assert.match(block,/Read-Host [^\n]*-AsSecureString/);assert.match(block,/ZeroFreeBSTR/);
 assert.match(block,/Set-EnvValues \(\[ordered\]@\{ GEMINI_API_KEY = \$key \}\)/);
 for(const [,printed] of block.matchAll(/(?:Write-Host|Write-Output|Out-File|Add-Content)\s+([^;}\r\n]+)/g))assert(!/\$key\b/.test(printed),'key printed: '+printed);
 assert.match(ps1,/'doctor'\s+\{ Assert-Node; Initialize-Env; & node --env-file=\.env\.local doctor\.js \}/);
});

test('continuous Windows launcher uses the local DB, pinned Chromium, a live worker heartbeat and a separate sign-in wakeup',()=>{
 const path=new URL('../Start-ApplyPilot-Continuous.cmd',import.meta.url);
 const script=readFileSync(path,'utf8');
 assert(script.includes('\r\n'));assert.match(script,/start-local\.ps1" continuous %\*/);
 const block=ps1.slice(ps1.indexOf('function Start-Continuous {'),ps1.indexOf('function Invoke-LocalAction {'));
 assert.match(block,/BIND_HOST = '127\.0\.0\.1'/);assert.match(block,/LOCAL_BROWSER_ONLY = 'false'/);
 assert.match(block,/node node_modules\/playwright\/cli\.js install chromium/);
 assert.match(block,/if \(-not \$AtLogon\) \{\s*\$activateArgs = @\('--env-file=\.env\.local','activate-local-campaign\.js','--owner-import',\$OwnerImport\)/);
 assert.match(block,/if \(\$AtLogon -and .*'APPLYPILOT_LOCAL_CONTINUOUS'.*'true'\) \{ return \}/);
 assert.match(ps1,/GetFolderPath\('Startup'\)/);assert.match(ps1,/continuous -AtLogon -NoBrowser/);
 assert.match(block,/if \(\$EnableStartup\) \{ Set-ContinuousStartup \$true/);
 assert.match(block,/\.localWorkerOnline -eq \$true/);
 assert.match(ps1,/\$mutex\.WaitOne\(30000\)/);
});

test('PowerShell 5.1 sign-in startup leaves a never-activated install untouched',{skip:process.platform!=='win32'},async()=>{
 const {mkdtemp,copyFile,readdir,rm}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join}=await import('node:path'),{spawnSync}=await import('node:child_process');
 const dir=await mkdtemp(join(tmpdir(),'applypilot dormant '));
 try{
  const launcher=join(dir,'start-local.ps1');await copyFile(new URL('../start-local.ps1',import.meta.url),launcher);
  const result=spawnSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',launcher,'continuous','-AtLogon','-NoBrowser'],{encoding:'utf8'});
  assert.equal(result.status,0,result.stderr||result.stdout);
  assert.deepEqual(await readdir(dir),['start-local.ps1']);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('the service supervisor acquires the API socket before starting a managed worker',async()=>{
 const {mkdtemp,copyFile,writeFile,rm,access}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join}=await import('node:path'),{spawn}=await import('node:child_process'),{createServer}=await import('node:net'),{once}=await import('node:events');
 const dir=await mkdtemp(join(tmpdir(),'applypilot-supervisor-')),other=createServer();
 try{
  other.listen(0,'127.0.0.1');await once(other,'listening');
  await copyFile(new URL('../start.js',import.meta.url),join(dir,'start.js'));
  await writeFile(join(dir,'package.json'),'{"type":"module"}');
  await writeFile(join(dir,'server.js'),"import {createServer} from 'node:net';export const apiServer=createServer().listen(Number(process.env.PORT),'127.0.0.1');");
  await writeFile(join(dir,'worker.js'),"import {writeFileSync} from 'node:fs';writeFileSync('unexpected-worker','started');");
  const child=spawn(process.execPath,['start.js'],{cwd:dir,env:{...process.env,LOCAL_BROWSER_ONLY:'false',PORT:String(other.address().port)},stdio:'ignore'});
  const [code]=await once(child,'exit');
  assert.notEqual(code,0);await assert.rejects(access(join(dir,'unexpected-worker')));
  const worker=readFileSync(new URL('../worker.js',import.meta.url),'utf8');
  assert.match(worker,/if\(!process.connected\)process.exit\(0\);\s*process.once\('disconnect',\(\)=>process.exit\(0\)\)/);
 }finally{other.close();await rm(dir,{recursive:true,force:true});}
});
