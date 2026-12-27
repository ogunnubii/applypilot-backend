import {pickleAshbyBoards, searchPickleAshby} from './pickle-ashby.js';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const enginePath = fileURLToPath(new URL('./pickle-engine/preview.py', import.meta.url));
const revision = '89a87dfcd4867b184532bb0bbb478a5ee07bfc9d';
const repository = 'https://github.com/Pickle-Pixel/ApplyPilot';
export const pickleUpstream = Object.freeze({
  repository, revision, version: '0.3.0', sourceUrl: `${repository}/tree/${revision}`,
  license: 'AGPL-3.0-only', licenseUrl: `${repository}/blob/${revision}/LICENSE`
});
export const pickleEmployers = Object.freeze(
  JSON.parse(readFileSync(new URL('./pickle-engine/boards.json', import.meta.url), 'utf8')).map(Object.freeze).concat(pickleAshbyBoards)
);

function previewError(status, message) {
  return Object.assign(new Error(message), { status, statusCode: status });
}

const cache = new Map();
let activeKey = '';
let pending;

async function workdaySearch(board, query) {
  let output;
  try {
    output = await run('/usr/bin/python3', ['-I', '-B', enginePath, board.id, query], {
      timeout: 11000, killSignal: 'SIGKILL', maxBuffer: 65536,
      env: { LANG: 'C.UTF-8', HOME: '/nonexistent', APPLYPILOT_DIR: '/nonexistent' }
    });
  } catch (err) {
    if (err.killed) throw previewError(504, 'The employer search timed out.');
    let detail;
    try { detail = JSON.parse(err.stdout || '{}').error; } catch { /* no usable employer response */ }
    throw previewError(502, detail || 'The public employer search is unavailable.');
  }
  const { jobs, total } = JSON.parse(output.stdout);
  return {source:{kind:'upstream-workday',name:'Pickle-Pixel Workday discovery',url:pickleUpstream.sourceUrl},jobs,total};
}

async function searchBoard(board,query){
  const result=board.kind==='ashby'?await searchPickleAshby(board.id,query):await workdaySearch(board,query);
  return {...result,upstream:pickleUpstream,employers:pickleEmployers,employer:board.id,query,fetchedAt:new Date().toISOString()};
}

export async function runPicklePreview({ employer = 'td', query = 'DevOps' } = {}) {
  const board = pickleEmployers.find(item => item.id === employer);
  if (!board) throw previewError(400, 'Select an employer from the list.');
  if (typeof query !== 'string' || !/^[\p{L}\p{N}][\p{L}\p{N} #+.&-]{0,63}$/u.test(query.trim())) {
    throw previewError(400, 'Enter up to 64 characters of job search terms.');
  }
  query = query.trim().replace(/ +/g, ' ');
  const key = board.id + '\n' + query;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.time < 5 * 60_000) return cached.result;
  if (activeKey === key) return pending;
  if (activeKey) throw previewError(429, 'Another preview is running. Try again in a moment.');
  activeKey = key;
  pending = searchBoard(board, query).then(result => {
    if (cache.size >= 20) cache.delete(cache.keys().next().value);
    cache.set(key, { result, time: Date.now() });
    return result;
  }).finally(() => { activeKey = ''; pending = undefined; });
  return pending;
}
