import {ashbyPosting} from './ashby-posting.js';
import {roleFit} from './search-scope.js';
import {technologyRole} from './tech-search.js';

export const pickleAshbyBoards=Object.freeze([
  ['cohere','Cohere'], ['docker','Docker'], ['ashby','Ashby'], ['baseten','Baseten'],
  ['lightspeedhq','Lightspeed'], ['remarcable-inc','Remarcable'], ['homebase','Homebase'], ['workos','WorkOS']
].map(([id,name])=>Object.freeze({id,name,kind:'ashby'})));
const terms=text=>String(text||'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim().split(/ +/).filter(Boolean);
const devopsFamily={roles:['DevOps Engineer'],includeRelatedRoles:true};
const canada=/\b(?:Canada|Toronto|GTA|Mississauga|Montr[eé]al|Waterloo|Ottawa|Calgary|Edmonton)\b/i;
const uuid=/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

function posting(jobUrl,boardId){
  try{
    const u=new URL(jobUrl);
    const parts=u.pathname.replace(/\/$/,'').split('/');
    if(parts.length===4&&parts[3]==='application')parts.pop();
    if(u.origin!=='https://jobs.ashbyhq.com'||u.username||u.password||u.search||u.hash||parts.length!==3||
       parts[1].toLowerCase()!==boardId||!uuid.test(parts[2]))return null;
    u.pathname=parts.join('/');
    return u.href;
  }catch{return null;}
}

async function publicBoard(id){
  // The hosted reader shares public-feed requests, cooldowns and response-size limits.
  const {publicAshbyPostings}=await import('./discovery.js');
  return publicAshbyPostings(id);
}

export async function searchPickleAshby(employer,query,read=publicBoard){
  const board=pickleAshbyBoards.find(item=>item.id===employer);
  if(!board)throw Object.assign(new Error('Unknown Ashby board.'),{status:400});
  const source={kind:'ashby',name:'Public Ashby job board',url:'https://jobs.ashbyhq.com/'+board.id};
  const words=terms(query);
  const devops=/^dev\s*ops(?: engineer(?:ing)?)?$/i.test(query.trim());
  const jobs=[],seen=new Set();
  for(const raw of await read(board.id)){
    if(raw?.isListed!==true)continue;
    const url=posting(raw.jobUrl,board.id);
    if(!url||typeof raw.title!=='string'||!raw.title.trim())continue;
    const title=raw.title.trim().slice(0,240),titleWords=terms(title);
    const related=devops&&technologyRole(title)&&roleFit(title,devopsFamily).fit;
    if(!related&&(!words.length||!words.every(word=>titleWords.some(token=>token.startsWith(word)))))continue;
    const identity=url.toLowerCase().replace(/\/$/,'');
    if(seen.has(identity))continue;
    seen.add(identity);
    const normalized=ashbyPosting(raw,board.id);
    const second=Array.isArray(raw.secondaryLocations)?raw.secondaryLocations:[];
    const countries=[raw,...second].map(place=>place?.address?.postalAddress?.addressCountry??place?.address?.addressCountry);
    let location=normalized.location;
    if(!/\bCanada\b/i.test(location)&&countries.some(x=>typeof x==='string'&&/^(?:CA|CAN|Canada)$/i.test(x))){
      location=[location,'Canada'].filter(Boolean).join('; ');
    }
    jobs.push({title,company:board.name,location:location.slice(0,500),url,
      remote:normalized.remote,postedOn:String(raw.publishedAt||'').slice(0,70)});
  }
  jobs.sort((a,b)=>Number(canada.test(b.location))-Number(canada.test(a.location)));
  return {source,total:jobs.length,jobs:jobs.slice(0,20)};
}
