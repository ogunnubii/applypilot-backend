import {DatabaseSync} from 'node:sqlite';
import {resolve} from 'node:path';
import {anchorCampaignAttribution,campaignAttribution,markCampaignContribution,recordLedgerReceipt} from './campaign-attribution.js';
import {enrollMilestoneEmail} from './milestone-email.js';
import {registerCampaignLedgerFunctions} from './campaign-ledger.js';

const [action,email,...args]=process.argv.slice(2);
if(!action||!email)throw Error('Usage: node campaign-attribution-cli.js report|anchor|batch-source|job-source|job-help|direct-submit|email-milestone EMAIL [arguments]');
const db=new DatabaseSync(resolve(process.env.DATABASE_PATH||'./data/applypilot.sqlite'),{readOnly:action==='report'});
try{
 db.exec('PRAGMA busy_timeout=5000');
 registerCampaignLedgerFunctions(db);
 const user=db.prepare('SELECT id FROM users WHERE lower(email)=lower(?)').get(email);
 if(!user)throw Error('Account not found in this installation.');
 let result;
 if(action==='report')result=campaignAttribution(db,user.id);
 else if(action==='ledger-receipt'){
  if(args.length!==2)throw Error('Usage: node campaign-attribution-cli.js ledger-receipt EMAIL ENTRY_ID EMPLOYER_MESSAGE_LINK');
  result=recordLedgerReceipt(db,user.id,Number(args[0]),args[1]);
 }else if(action==='email-milestone'){
  if(args.length!==1||args[0]!=='50')throw Error('Usage: node campaign-attribution-cli.js email-milestone EMAIL 50');
  result=enrollMilestoneEmail(db,user.id,50);
 }else if(action==='anchor'){
  const [lane,since,expected,...extraIds]=args;
  result=anchorCampaignAttribution(db,user.id,lane,since,Number(expected),extraIds.map(Number));
 }else{
  const [target,reference,happenedAt]=args;
  result=markCampaignContribution(db,user.id,action,target,reference,happenedAt);
 }
 console.log(JSON.stringify(result,null,2));
}finally{db.close();}
