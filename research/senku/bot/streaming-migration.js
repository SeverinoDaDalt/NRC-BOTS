import { PROTOCOL_ID, SCHEDULER_VERSION } from './protocol.js';
import { missingBenchmarkJobs } from './evolution.js';

/** A scheduling change leaves the benchmark protocol, results and scores intact.
 * Call only on a stopped checkpoint copy, after saving its original data. */
export function migrateStreamingScheduler(original,{at=new Date().toISOString(),archivePath=''}={}) {
  if(original.schedulerVersion===SCHEDULER_VERSION)return structuredClone(original);
  if(original.protocolId!==PROTOCOL_ID)throw new Error('Apply the compatible depth-3/three-baseline protocol before updating its scheduler.');
  const state=structuredClone(original),old=original.evaluation;
  state.schedulerVersion=SCHEDULER_VERSION;state.config.schedulerVersion=SCHEDULER_VERSION;
  state.schedulerChanges??=[];
  state.schedulerChanges.push({generation:state.generation,at,version:SCHEDULER_VERSION,archivePath,
    description:'Each model qualifies immediately after its three baseline games. Five possible champions start the mini league and end the generation. Completed results and scores retained.'});
  if(!old){state.status='stopped';return state;}
  if(old.cursor!==old.results.length||old.cursor>old.jobs.length)throw new Error('Checkpoint job/result cursor is inconsistent.');
  const processed=[...new Set(state.qualificationHistory.filter(q=>q.generation===state.generation&&q.protocolId===PROTOCOL_ID).map(q=>q.id))];
  const ongoing=old.phase==='duel'?old.challenger:null;
  const order=[...new Set([...state.population,...(state.pendingRequalification??[])])];
  state.pendingRequalification=[];
  const e=state.evaluation={...old,candidates:order,remainingModels:order.filter(id=>!processed.includes(id)&&id!==ongoing),processedModels:processed,currentSubject:ongoing,
    jobs:old.jobs.slice(0,old.cursor),results:old.results,cursor:old.cursor,candidateIndex:old.candidateIndex??0};
  if(old.phase==='tournament'){
    e.remainingModels=[];e.jobs.push(...old.jobs.slice(old.cursor));
  }else if(old.phase==='duel'){
    const pending=old.jobs.slice(old.cursor);
    if(pending.some(job=>job.phase!=='duel'||job.subject!==ongoing))throw new Error('Unexpected queued jobs after an active duel.');
    e.jobs.push(...pending);
  }else if(old.phase==='complete'){
    e.remainingModels=[];
  }else if(old.phase==='league'){
    e.phase='calibration';e.challenger=null;e.currentSubject=null;
    e.jobs.push(...state.champions.filter(id=>!state.baselineScores[id]).flatMap(id=>missingBenchmarkJobs(state,id,'incumbent')));
  }else throw new Error(`Unsupported previous evaluation phase: ${old.phase}`);
  state.status='stopped';return state;
}
