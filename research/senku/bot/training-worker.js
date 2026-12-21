import {baselineBatchSize} from './early-baseline.js';
import {pendingJobs,rollingPool} from './match-pool.js';
import { QUALIFICATION_RULE } from './qualification.js';
import { Worker, parentPort, workerData } from 'node:worker_threads';
import { readFile, writeFile, rename, mkdir, appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { createEvolution, beginGeneration, beginValidation, recordMatch, advanceEvaluation, finishGeneration, publicSnapshot } from './evolution.js';
import { playMatch } from './arena.js';
import { PROTOCOL_ID, SCHEDULER_VERSION, CYCLE_VERSION } from './protocol.js';
import { RULES_VERSION } from './mode.js';

const { dataDir, config, rulesFingerprint } = workerData;
await mkdir(dataDir, { recursive: true });
const checkpoint = join(dataDir, 'checkpoint.json');
let state;
try { state = JSON.parse(await readFile(checkpoint, 'utf8')); }
catch (error) { if (error.code !== 'ENOENT') throw error; }
if (state && (state.schemaVersion !== 2 || state.cycleVersion !== CYCLE_VERSION || state.protocolId !== PROTOCOL_ID || state.qualificationRule !== QUALIFICATION_RULE || state.schedulerVersion !== SCHEDULER_VERSION || state.rulesFingerprint !== rulesFingerprint || state.config.maxRounds > 50)) throw new Error('Checkpoint rules/schema/evaluation protocol differ. Choose a new --data-dir to keep this run intact.');
state ??= createEvolution(config, `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomBytes(3).toString('hex')}`, rulesFingerprint, JSON.parse(await readFile(join(dataDir, 'baselines.json'), 'utf8')).models);
const control=new SharedArrayBuffer(4),flags=new Int32Array(control);
let paused = false, stopping = false, live = null, lastPublish = 0;
state.status = 'running';
parentPort.on('message', (message) => {
  if (message.action === 'pause') {paused = true;Atomics.store(flags,0,1);state.status='paused';void save();publish(true);}
  if (message.action === 'resume') {paused = false;Atomics.store(flags,0,0);state.status='running';publish(true);}
  if (message.action === 'stop') { stopping = true; paused = false;Atomics.store(flags,0,2); }
});
let saveQueue=Promise.resolve();
function save(){saveQueue=saveQueue.then(saveNow);return saveQueue;}
async function saveNow() {
  await writeFile(`${checkpoint}.tmp`, JSON.stringify(state));
  await rename(`${checkpoint}.tmp`, checkpoint);
  const champion = state.genomes.find((g) => g.id === state.champion);
  await writeFile(join(dataDir, 'champion.json.tmp'), JSON.stringify({ rulesVersion: RULES_VERSION, rulesFingerprint, evaluationProtocol:PROTOCOL_ID, runId: state.runId, genome: champion, benchmark: state.championBenchmark }, null, 2));
  await rename(join(dataDir, 'champion.json.tmp'), join(dataDir, 'champion.json'));
  await writeFile(join(dataDir, 'champions.json.tmp'), JSON.stringify({rulesVersion:RULES_VERSION,rulesFingerprint,evaluationProtocol:PROTOCOL_ID,runId:state.runId,champions:state.champions.map(id=>({genome:state.genomes.find(g=>g.id===id),benchmark:state.baselineScores[id]}))},null,2));
  await rename(join(dataDir,'champions.json.tmp'),join(dataDir,'champions.json'));
}
function publish(force = false) {
  if (force || performance.now() - lastPublish > 400) {
    lastPublish = performance.now();
    parentPort.postMessage({ type: 'state', state: publicSnapshot(state, live) });
  }
}
async function beforeRound() {
  while (paused && !stopping) {
    if (state.status !== 'paused') { state.status = 'paused'; await save(); publish(true); }
    await setTimeout(100);
  }
  if (!stopping) state.status = 'running';
  publish();
}

function runJob(job){return new Promise((accept,reject)=>{
      const get=id=>state.genomes.find(g=>g.id===id);
      const worker=new Worker(new URL('./match-worker.js',import.meta.url),{workerData:{control,match:{...state.config,white:get(job.white),black:get(job.black),seed:job.seed,start:job.start}}});
      let returned=false;
      worker.on('message',message=>{
        if(message.type==='round'){live={...message.round,phase:job.phase};publish();}
        else {returned=true;accept(message.match??null);}
      });
      worker.once('error',reject);worker.once('exit',code=>{if(!returned)reject(new Error(`Match worker exited ${code}.`));});
    });
}
async function recordJob(job,match){
  const record=recordMatch(state,job,match);
  await appendFile(join(dataDir,'matches.jsonl'),`${JSON.stringify(record)}\n`);
  await save();publish();
}

await save(); publish(true);
while (!stopping && (!state.config.generations || state.generation < state.config.generations)) {
  await beforeRound();
  if (stopping) break;
  if (!state.evaluation) beginGeneration(state);
  if(state.evaluation.cursor===state.evaluation.jobs.length){advanceEvaluation(state);await save();publish(true);}
  while (state.evaluation.cursor < state.evaluation.jobs.length) {
    await beforeRound();
    // A shutdown finishes the in-flight match, checkpoints it, then exits.
    if (stopping) break;
    if(state.evaluation.phase==='tournament'){
      const jobs=pendingJobs(state.evaluation);
      if(jobs.some(job=>job.phase!=='tournament'))throw new Error('Candidate games cannot run during a mini league.');
      let recordQueue=Promise.resolve();
      await rollingPool(jobs,{concurrency:state.config.parallelGames??3,run:runJob,shouldStop:()=>stopping,
        onResult:(job,match)=>{recordQueue=recordQueue.then(()=>recordJob(job,match));return recordQueue;}});
    }else{
      const batch=pendingJobs(state.evaluation).slice(0,baselineBatchSize(state));
      const results=await Promise.all(batch.map(runJob));
      for(let i=0;i<results.length;i++)if(results[i])await recordJob(batch[i],results[i]);
    }
    if(stopping)break;
    if(state.evaluation.cursor===state.evaluation.jobs.length)advanceEvaluation(state);
    await save();publish();
  }
  if (stopping) break;
  finishGeneration(state);
  await save(); publish(true);
}
state.status = stopping ? 'stopped' : 'complete';
await save(); publish(true);
parentPort.close();
