// The Windows owner launcher runs this once per explicit Start, never at logon.
import {createHash, randomBytes, randomUUID} from 'node:crypto';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {installLibrary} from './answer-library.js';
import {hashPassword, verifyPassword} from './auth.js';
import {importBundle, normalizeBundle} from './profile-import.js';
import {configureCampaignDiscovery} from './campaign-discovery.js';
import {previewCampaignLedger, importCampaignLedger} from './campaign-ledger.js';
import {automaticCampaign, recheckImportedCampaignLimit, startAutomaticCampaign, stopAutomaticCampaign} from './automatic-campaign.js';

const sum = bytes => createHash('sha256').update(bytes).digest('hex');

async function localAccount(db, email, dataDir) {
  const users = db.prepare('SELECT id,email,password_hash FROM users').all();
  const account = users.find(row => row.email.toLowerCase() === email);
  if (account) return {id:account.id};
  if (users.length) throw Error('This installation belongs to another account. Select the installation for the email in campaign.json.');
  const path = join(dataDir, 'owner-login.txt');
  const password = randomBytes(24).toString('base64url');
  try {
    await writeFile(path, email+'\n'+password+'\n', {flag:'wx',mode:0o600});
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    // Recover from interruption after writing the credentials but before the database insert.
    const [savedEmail, savedPassword] = (await readFile(path,'utf8')).trim().split(/\r?\n/);
    if (savedEmail !== email || !savedPassword) throw Error('A different local owner-login file already exists.');
    return insert(savedPassword);
  }
  return insert(password);
  function insert(secret) {
    const id=randomUUID();
    const inserted=db.prepare('INSERT OR IGNORE INTO users(id,email,password_hash,created_at) VALUES(?,?,?,?)')
      .run(id,email,hashPassword(secret),new Date().toISOString());
    if (inserted.changes) return {id, loginPath:path};
    const row=db.prepare('SELECT id,password_hash FROM users WHERE email=?').get(email);
    if (!row || !verifyPassword(secret,row.password_hash)) throw Error('Account configuration changed during setup. Reopen the launcher.');
    return {id:row.id,loginPath:path};
  }
}

export async function activateLocalCampaign(db, folder, environment = process.env) {
  const origin = new URL(environment.PUBLIC_ORIGIN || 'http://localhost:8080');
  if (environment.BIND_HOST !== '127.0.0.1' || !['127.0.0.1','localhost'].includes(origin.hostname) || origin.protocol !== 'http:')
    throw Error('Use the loopback-only ApplyPilot launcher on your own computer.');
  const read = file => readFile(join(folder,file));
  const [settings, bundle, resume, csv] = await Promise.all([
    read('campaign.json').then(JSON.parse), read('applicant.json').then(JSON.parse),
    read('resume.pdf'), read('tracker.csv').then(bytes=>bytes.toString('utf8'))
  ]);
  const {fields,answers}=normalizeBundle(bundle);
  installLibrary(db);
  const email=String(settings.account_email || fields.email || '').trim().toLowerCase();
  if (!fields.name || !fields.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw Error('The owner import must identify the applicant name, application email and local account.');
  if (settings.mode !== 'continuous' || !settings.ledger_lane || !fields.focus || !answers['Work authorization - Canada'])
    throw Error('The owner import needs a continuous campaign, tracker group, saved target roles and Canadian work-authorization answer.');
  if (resume.length > 10*1024*1024 || resume.subarray(0,5).toString() !== '%PDF-')
    throw Error('The selected resume must be a PDF of 10 MiB or less.');
  if (typeof settings.resume_sha256 !== 'string' || sum(resume) !== settings.resume_sha256)
    throw Error('The resume has changed since this owner import was prepared.');
  const groups=previewCampaignLedger(csv).lanes;
  if (!groups.some(group=>group.lane===settings.ledger_lane)) throw Error('The selected tracker group was not found.');
  const dataDir=dirname(resolve(environment.DATABASE_PATH || './data/applypilot.sqlite'));
  await mkdir(dataDir,{recursive:true,mode:0o700});
  const account=await localAccount(db,email,dataDir);
  const profiles=db.prepare('SELECT * FROM applicants WHERE user_id=?').all(account.id);
  const matching=profiles.filter(p=>p.email.toLowerCase()===fields.email.toLowerCase());
  if (matching.length>1 || !matching.length && profiles.length)
    throw Error('Choose the matching applicant in Settings. The installer could not identify one unique saved profile.');
  const previous=automaticCampaign(db,account.id);
  if (previous && previous.applicant_id !== matching[0]?.id) throw Error('A campaign belongs to another saved profile.');
  if (previous?.ledger_lane && previous.ledger_lane !== settings.ledger_lane)
    throw Error('The existing campaign uses a different tracker group. Review it in Settings.');
  const moveBrowser = previous?.executor === 'browser';
  if (moveBrowser && db.prepare("SELECT 1 FROM jobs WHERE user_id=? AND (status='running' OR status='local_browser' AND local_phase IN ('ready','verifying')) LIMIT 1").get(account.id))
    throw Error('Finish the in-progress application in your existing browser before switching this campaign to the PC worker.');
  if (matching[0]?.resume_path) {
    const existing=await readFile(matching[0].resume_path);
    if (sum(existing)!==settings.resume_sha256) throw Error('Your saved resume differs from the kit. Choose the resume in Settings before starting.');
  }
  const uploadDir=resolve(environment.UPLOAD_DIR || join(dataDir,'resumes'));
  await mkdir(uploadDir,{recursive:true,mode:0o700});
  const path=matching[0]?.resume_path || join(uploadDir,settings.resume_sha256+'.pdf');
  if (!matching[0]?.resume_path) {
    try { await writeFile(path,resume,{flag:'wx',mode:0o600}); }
    catch(error){if(error.code!=='EEXIST'||sum(await readFile(path))!==settings.resume_sha256)throw error;}
  }
  const profile=importBundle(db,account.id,bundle,{applicantId:matching[0]?.id});
  // Check eligibility before changing execution mode or waking either executor.
  const discovery={applicant_id:profile.applicant,include_sponsored_remote:settings.include_sponsored_remote===true};
  configureCampaignDiscovery(db,account.id,{...discovery,action:'preview'});
  if (moveBrowser && previous.enabled) stopAutomaticCampaign(db,account.id);
  const lanes=settings.dedupe_all_groups===true ? groups.map(group=>group.lane) : [settings.ledger_lane];
  for (const lane of lanes) importCampaignLedger(db,account.id,{csv,lane},recheckImportedCampaignLimit);
  configureCampaignDiscovery(db,account.id,{...discovery,action:'start'});
  const current=automaticCampaign(db,account.id);
  if (current?.enabled && (!current.continuous || current.mode!=='automatic' || current.ledger_lane!==settings.ledger_lane))
    stopAutomaticCampaign(db,account.id);
  const oldProfile=db.prepare('SELECT consent,execution_mode,resume_path FROM applicants WHERE id=? AND user_id=?').get(profile.applicant,account.id);
  db.prepare("UPDATE applicants SET consent=1, execution_mode='cloud', resume_path=? WHERE id=? AND user_id=?")
    .run(path,profile.applicant,account.id);
  try {
    const campaign=startAutomaticCampaign(db,account.id,{applicant_id:profile.applicant,mode:'automatic',auto_submit:true,
      submission_limit:null,ledger_lane:settings.ledger_lane,...(current?.mode==='prepare_only'||moveBrowser?{expected_batch:current.current_batch}:{}),
      ...(moveBrowser?{change_executor:true}:{})});
    return {campaign,loginPath:account.loginPath,origin:origin.origin};
  }catch(error){
    db.prepare('UPDATE applicants SET consent=?,execution_mode=?,resume_path=? WHERE id=? AND user_id=?')
      .run(oldProfile.consent,oldProfile.execution_mode,oldProfile.resume_path,profile.applicant,account.id);
    throw error;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url)===resolve(process.argv[1])) {
  const {db}=await import('./db.js');
  try {
    if(process.argv[2]!=='--owner-import'||!process.argv[3])throw Error('Run the Windows continuous launcher or pass --owner-import directory.');
    const result=await activateLocalCampaign(db,resolve(process.argv[3]));
    console.log('Continuous campaign enabled. '+result.campaign.totals.completed+' completed. Dashboard: '+result.origin+'/assistant?view=settings#automatic-campaign');
    if(result.loginPath)console.log('Your local dashboard credentials are in '+result.loginPath);
  }catch(error){console.error(error.message);process.exitCode=1;}
  finally{db.close();}
}
