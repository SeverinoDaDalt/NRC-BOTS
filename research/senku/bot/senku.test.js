import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout} from 'node:timers/promises';
import {BASELINE,GENES} from './genomes.js';
import {MODE} from './mode.js';
import {createEvolution,beginGeneration,recordMatch,advanceEvaluation,finishGeneration,statistics,publicSnapshot,rankedPopulation} from './evolution.js';
import {createPosition} from '../game_rules/variant-position.js';
import {analyzeRound,chooseMove,gameResult} from './policy.js';
import {selectableMoves} from '../game_rules/rule-analysis.js';
import {Random} from './random.js';
import {selectBaselines} from './baselines.js';
import {doggName,namedLegacy} from './naming.js';
import {PROTOCOL_ID,CYCLE_VERSION,SCHEDULER_VERSION,benchmarkJobs,selectDuelOpponent} from './protocol.js';
import {migrateEvaluationProtocol} from './protocol-migration.js';
import {migrateStreamingScheduler} from './streaming-migration.js';
import {pendingJobs,rollingPool} from './match-pool.js';
import {QUALIFICATION_RULE,duelPoints,qualifiesDuel} from './qualification.js';
import {migrateQualificationScoring} from './qualification-migration.js';
import {startTrainingServer,rulesFingerprint} from './training-server.js';
const baselineModels=Array.from({length:3},(_,i)=>({...structuredClone(BASELINE),id:`dogg/${i}`,name:`DOGG-261213-${i}`,searchDepth:3,trainingSearchDepth:1,provenance:{rulesFingerprint:'fingerprint'}}));
const fresh=(population=4)=>createEvolution({population},'2026-12-15T00-00-00-test','fingerprint',baselineModels);
const win=j=>({kind:'king-capture',winner:j.subjectColor});
const lose=j=>({kind:'king-capture',winner:j.subjectColor==='white'?'black':'white'});
const draw=()=>({kind:'double-capture',winner:null});
function put(s,j,outcome){return recordMatch(s,j,{white:j.white,black:j.black,seed:j.seed,start:j.start,rounds:1,cancellations:0,decisions:2,...outcome(j,s),trace:[]});}
function block(s,outcome){while(s.evaluation.cursor<s.evaluation.jobs.length){const j=s.evaluation.jobs[s.evaluation.cursor];put(s,j,outcome);}return advanceEvaluation(s);}
function firstDuel(s){beginGeneration(s);block(s,draw);assert.equal(s.evaluation.phase,'league');block(s,draw);assert.equal(s.evaluation.phase,'duel');}
function untilTournamentOrEnd(s){let limit=100;while(!['complete','tournament'].includes(s.evaluation.phase)&&--limit)block(s,s.evaluation.phase==='duel'?win:draw);assert.ok(limit);}

test('new state keeps three fixed depth-3 baselines and five distinct random genomes without random-move opponents',()=>{
 const s=fresh();assert.equal(s.schedulerVersion,SCHEDULER_VERSION);assert.equal(s.champions.length,5);assert.equal(new Set(s.champions).size,5);assert.equal(s.population.length,4);assert.equal(s.genomes.some(g=>g.random),false);
 assert.ok(s.genomes.filter(g=>g.name.startsWith('SENKU')).every(g=>g.searchDepth===3&&/^SENKU-261215-[DN]\d{6}$/.test(g.name)));
 beginGeneration(s);assert.equal(s.evaluation.jobs.length,15);assert.equal(s.evaluation.phase,'calibration');
 const fixture=structuredClone(baselineModels);fixture[0].provenance.rulesFingerprint='wrong';assert.throws(()=>createEvolution({},'id','fingerprint',fixture),/compatible/);
});
test('after calibration, a candidate duels immediately after its three games, before any second model game',()=>{
 const s=fresh();firstDuel(s);const results=s.evaluation.results;
 assert.equal(results.filter(m=>m.phase==='incumbent').length,15);assert.equal(results.filter(m=>m.phase==='league').length,3);
 assert.equal(new Set(results.filter(m=>m.phase==='league').map(m=>m.subject)).size,1);assert.equal(s.evaluation.challenger,s.population[0]);
 const pending=s.evaluation.jobs.slice(s.evaluation.cursor);assert.equal(pending.length,5);assert.ok(pending.every(j=>j.phase==='duel'&&j.subject===s.population[0]));
 block(s,win);assert.deepEqual(s.possibleChampions,[s.population[0]]);assert.equal(s.evaluation.phase,'league');assert.equal(s.evaluation.currentSubject,s.population[1]);
});
test('champion qualification counts half-point draws and requires strictly more than 2.5/5 points',()=>{
 const cases=[{wins:1,losses:0,draws:4,unfinished:0,pass:true},{wins:2,losses:1,draws:2,unfinished:0,pass:true},
  {wins:0,losses:0,draws:5,unfinished:0,pass:false},{wins:1,losses:1,draws:3,unfinished:0,pass:false},
  {wins:2,losses:3,draws:0,unfinished:0,pass:false},{wins:3,losses:2,draws:0,unfinished:0,pass:true},
  {wins:1,losses:0,draws:0,unfinished:4,pass:true}];
 for(const c of cases){assert.equal(qualifiesDuel({games:5,...c}),c.pass,JSON.stringify(c));}
 assert.equal(duelPoints({wins:1,draws:4,unfinished:0}),3);assert.equal(qualifiesDuel({games:4,wins:3,draws:1}),false);
 for(const tie of [false,true]){const state=fresh();firstDuel(state);const id=state.evaluation.challenger;let i=0;
  block(state,j=>{const n=i++;return n===0?win(j):tie&&n===1?lose(j):draw();});
  assert.equal(state.possibleChampions.includes(id),!tie);assert.equal(state.qualificationHistory[0].qualified,!tie);assert.equal(state.qualificationHistory[0].qualificationRule,QUALIFICATION_RULE);
 }
});
test('failed baseline gate skips the duel and moves directly to the next model',()=>{
 const s=fresh();beginGeneration(s);block(s,win);block(s,lose);
 assert.equal(s.evaluation.phase,'league');assert.equal(s.evaluation.currentSubject,s.population[1]);assert.equal(s.qualificationHistory.length,0);assert.equal(s.evaluation.jobs.some(j=>j.phase==='duel'),false);
});
test('five candidates trigger the 90-game league before remaining models; finish immediately and breed only evaluated parents',()=>{
 const s=fresh(24);const originalPopulation=[...s.population];beginGeneration(s);untilTournamentOrEnd(s);assert.equal(s.evaluation.phase,'tournament');
 assert.equal(s.evaluation.results.filter(m=>m.phase==='league').length,15);assert.equal(s.evaluation.results.filter(m=>m.phase==='duel').length,25);
 const t=s.evaluation.tournament,pending=s.evaluation.jobs.slice(s.evaluation.cursor);assert.equal(pending.length,90);assert.equal(new Set(t.entrants).size,10);assert.equal(s.evaluation.skippedCandidates.length,19);
 const pairs=new Map();for(const j of pending){const key=[j.white,j.black].sort().join('|');pairs.set(key,(pairs.get(key)??0)+1);}assert.equal(pairs.size,45);assert.ok([...pairs.values()].every(n=>n===2));
 const target=t.challengers[0];block(s,j=>({kind:'king-capture',winner:j.white===target?'white':j.black===target?'black':'white'}));assert.equal(s.evaluation.phase,'complete');assert.equal(s.evaluation.finishedByTournament,true);assert.ok(s.champions.includes(target));assert.equal(s.champions.length,5);assert.equal(s.tournaments[0].games,90);
 const gameCount=s.total.matches;assert.equal(advanceEvaluation(s),false);assert.equal(s.total.matches,gameCount);finishGeneration(s);
 assert.equal(s.generation,1);assert.equal(s.history[0].evaluatedPopulation,5);assert.equal(s.history[0].skippedPopulation,19);assert.equal(s.history[0].mean,.5);assert.ok(s.history[0].genomes.slice(5).every(g=>g.score===null));
 assert.equal(s.population.length,24);const tested=new Set(originalPopulation.slice(0,5));for(const g of s.genomes.filter(g=>g.generation===1))assert.ok(g.parents.every(id=>tested.has(id)));
});
test('candidate batches keep searching within the same generation until five qualify',()=>{
 let s=fresh();const champs=[...s.champions];beginGeneration(s);let limit=30;
 while(s.evaluation.candidateBatch===0&&--limit)block(s,s.evaluation.phase==='duel'?win:draw);
 assert.ok(limit);assert.equal(s.generation,0);assert.equal(s.history.length,0);assert.equal(s.possibleChampions.length,4);assert.deepEqual(s.champions,champs);
 s=JSON.parse(JSON.stringify(s));untilTournamentOrEnd(s);assert.equal(s.evaluation.phase,'tournament');assert.equal(s.possibleChampions.length,0);
 block(s,()=>({kind:'king-capture',winner:'white'}));finishGeneration(s);assert.equal(s.generation,1);assert.equal(s.possibleChampions.length,0);assert.equal(s.tournaments.length,1);
});
test('one evaluated model is enough for early completion; no untested model becomes an elite',()=>{
 const s=fresh();const prior=Array.from({length:4},(_,i)=>({...structuredClone(BASELINE),id:`previous/${i}`,name:`Previous${i}`,generation:-1,searchDepth:3}));s.genomes.push(...prior);s.possibleChampions=prior.map(g=>g.id);s.qualifiedIds=[...s.possibleChampions];for(const g of prior)s.baselineScores[g.id]={games:3,score:.5};
 beginGeneration(s);untilTournamentOrEnd(s);assert.equal(s.evaluation.phase,'tournament');assert.equal(s.evaluation.results.filter(m=>m.phase==='league').length,3);block(s,()=>({kind:'king-capture',winner:'white'}));const only=s.population[0];finishGeneration(s);
 assert.equal(s.history[0].elites,1);assert.equal(s.history[0].evaluatedPopulation,1);assert.equal(s.population.length,4);for(const g of s.genomes.filter(g=>g.generation===1))assert.ok(g.parents.every(id=>id===only));
});
test('exhausting 24 candidates cannot end a generation without a mini league',()=>{
 const s=fresh(24);beginGeneration(s);let limit=40;
 while(s.evaluation.candidateBatch===0&&--limit)block(s,s.evaluation.phase==='calibration'?win:lose);
 assert.ok(limit);assert.equal(s.evaluation.results.filter(m=>m.phase==='league').length,24);assert.equal(s.total.matches,39);
 assert.equal(s.generation,0);assert.equal(s.history.length,0);assert.equal(s.tournaments.length,0);assert.equal(s.possibleChampions.length,0);assert.equal(s.evaluation.phase,'league');
 assert.throws(()=>finishGeneration(s),/only after/);
});
test('one seeded color per baseline is comparable across models and stable across checkpoints',()=>{
 const s=fresh(),a=benchmarkJobs(s,s.population[0],'league'),b=benchmarkJobs(s,s.champions[0],'incumbent');assert.deepEqual(a.map(j=>[j.opponent,j.subjectColor,j.start,j.seed]),b.map(j=>[j.opponent,j.subjectColor,j.start,j.seed]));assert.deepEqual(a,benchmarkJobs(JSON.parse(JSON.stringify(s)),s.population[0],'league'));assert.equal(a.length,3);assert.equal(new Set(a.map(j=>j.start.name)).size,1);
});
test('one assigned champion and its RNG survive checkpoint/restart',()=>{
 const s=fresh();firstDuel(s);assert.equal(s.evaluation.duelChampions.length,1);assert.equal(new Set(s.evaluation.jobs.slice(s.evaluation.cursor).map(j=>j.opponent)).size,1);
 const resumed=JSON.parse(JSON.stringify(s));assert.deepEqual(resumed.evaluation.jobs,s.evaluation.jobs);for(let i=0;i<20;i++)assert.equal(selectDuelOpponent(s),selectDuelOpponent(resumed));
});
test('scheduler migration retains all completed fixtures, totals, scores and IDs and immediately qualifies an already benchmarked model',()=>{
 const s=fresh();delete s.schedulerVersion;delete s.config.schedulerVersion;const jobs=[...s.champions.flatMap(id=>benchmarkJobs(s,id,'incumbent')),...s.population.flatMap(id=>benchmarkJobs(s,id,'league'))];s.evaluation={phase:'league',cursor:0,jobs,results:[],candidateIndex:0,candidates:[],challenger:null};
 for(let i=0;i<19;i++)put(s,jobs[i],draw);const before=JSON.stringify(s),m=migrateStreamingScheduler(s,{at:'2026-12-15T00:00:00Z',archivePath:'archive'});
 assert.equal(JSON.stringify(s),before);assert.equal(m.runId,s.runId);assert.deepEqual(m.genomes,s.genomes);assert.deepEqual(m.population,s.population);assert.deepEqual(m.baselineScores,s.baselineScores);assert.deepEqual(m.total,s.total);assert.deepEqual(m.evaluation.results,s.evaluation.results);assert.equal(m.evaluation.cursor,19);assert.equal(m.evaluation.jobs.length,19);assert.deepEqual(migrateStreamingScheduler(m),m);
 advanceEvaluation(m);assert.equal(m.evaluation.phase,'duel');assert.equal(m.evaluation.challenger,m.population[0]);assert.equal(m.evaluation.jobs.length,24);assert.equal(m.evaluation.results.filter(r=>r.phase==='league').length,4);
 const ranked=rankedPopulation(m);assert.equal(ranked[0].id,m.population[0]);assert.equal(ranked.find(g=>g.id===m.population[1]).stats.score,null);
});
test('scheduler migration resumes an in-progress assigned duel without rerolling or replaying results',()=>{
 const s=fresh();firstDuel(s);put(s,s.evaluation.jobs[s.evaluation.cursor],win);put(s,s.evaluation.jobs[s.evaluation.cursor],win);delete s.schedulerVersion;delete s.config.schedulerVersion;
 const m=migrateStreamingScheduler(s);assert.equal(m.rngState,s.rngState);assert.deepEqual(m.evaluation.duelChampions,s.evaluation.duelChampions);assert.deepEqual(m.evaluation.results,s.evaluation.results);assert.equal(m.evaluation.jobs.length-m.evaluation.cursor,3);block(m,win);assert.equal(m.possibleChampions.length,1);assert.equal(m.qualificationHistory.length,1);
});
test('unfinished remains separate from a draw, with half-point benchmark scoring',()=>{assert.equal(statistics([{white:'x',black:'y',kind:'unfinished',winner:null,rounds:50}],'x').score,.5);assert.equal(statistics([{white:'x',black:'y',kind:'unfinished',winner:null,rounds:50}],'x').draws,0);});
test('DOGG names are traceable aliases without mutating frozen data',()=>{const g={id:'old/g0080-001784',name:'Copper-Bishop-001784'},saved={runId:'2026-12-13T00-test',genomes:[g]},before=JSON.stringify(saved);assert.match(doggName(g,saved.runId,'defense'),/^DOGG-261213-D001784-[a-f0-9]{6}$/);assert.equal(namedLegacy({genome:g},saved,'defense').genome.name,doggName(g,saved.runId,'defense'));assert.equal(JSON.stringify(saved),before);});
test('fixed baseline selection is deterministic, strong, diverse and uses depth 3',()=>{
 const genomes=Array.from({length:50},(_,i)=>({...structuredClone(BASELINE),id:`old/g0000-${i}`,name:`Old${i}`,generation:0,weights:Object.fromEntries(Object.entries(GENES).map(([k,[v,min,max]])=>[k,min+(max-min)*i/50]))}));const checkpoint={rulesFingerprint:'fp',runId:'2026-12-13T00-test',genomes,history:[{genomes:genomes.map((g,i)=>({id:g.id,games:10,wins:i<25?8:1,losses:0,draws:i<25?2:9,unfinished:0,avgWinRounds:i+1}))}]};const a=selectBaselines(checkpoint,MODE,'fp');assert.deepEqual(a,selectBaselines(checkpoint,MODE,'fp'));assert.equal(a.models.length,3);assert.ok(a.models.every(g=>g.selectionStats.score===.9&&g.searchDepth===3));assert.throws(()=>selectBaselines(checkpoint,MODE,'wrong'),/fingerprint/);
});
test('actual search reaches three complete rounds, remains legal/deterministic, input unchanged',()=>{
 const pos=createPosition('7k/8/8/8/8/8/1P4p1/K7 w - - 0 1'),before=structuredClone(pos),options={depth:3,candidates:2,continuationCandidates:1,iterations:10};assert.equal(analyzeRound(pos,options).stats.maximumPly,3);for(const color of ['white','black']){const a=chooseMove(pos,color,BASELINE,new Random(17),options),b=chooseMove(pos,color,BASELINE,new Random(17),options);assert.deepEqual(a,b);const {defense,...attack}=a;assert.ok(selectableMoves(pos,color).some(m=>JSON.stringify(m)===JSON.stringify(attack)));}assert.deepEqual(pos,before);const repetition={...pos,repetitionCount:3};assert.ok(gameResult(repetition));assert.equal(analyzeRound(repetition,{depth:3}).stats.transitions,0);
});
test('real worker checkpoints, pauses, stops and resumes the same streaming schedule',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'senku-worker-test-'));let server;
 try{const fingerprint=await rulesFingerprint(),models=structuredClone(baselineModels).map(g=>({...g,provenance:{rulesFingerprint:fingerprint}}));await writeFile(join(dir,'baselines.json'),JSON.stringify({models}));server=await startTrainingServer({port:0,dataDir:dir,config:{population:4,candidates:2,continuationCandidates:1,iterations:10,maxRounds:1,parallelGames:2}});const url=`http://127.0.0.1:${server.server.address().port}`;let state;for(let i=0;i<120;i++){state=await(await fetch(url+'/api/state')).json();if(state.total?.matches>=2)break;await setTimeout(200);}assert.ok(state.total?.matches>=2,JSON.stringify(state.error));const id=state.runId;await fetch(url+'/api/control',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'pause'})});for(let i=0;i<50;i++){state=await(await fetch(url+'/api/state')).json();if(state.status==='paused')break;await setTimeout(100);}assert.equal(state.status,'paused');await server.close();server=null;const saved=JSON.parse(await readFile(join(dir,'checkpoint.json')));assert.equal(saved.runId,id);assert.equal(saved.schedulerVersion,SCHEDULER_VERSION);const prior=saved.total.matches;
 server=await startTrainingServer({port:0,dataDir:dir});const next=`http://127.0.0.1:${server.server.address().port}`;for(let i=0;i<120;i++){state=await(await fetch(next+'/api/state')).json();if(state.total?.matches>prior)break;await setTimeout(200);}assert.equal(state.runId,id);assert.ok(state.total.matches>prior);assert.equal(state.config.population,4);await server.close();server=null;
 }finally{if(server)await server.close();await rm(dir,{recursive:true,force:true});}
});
test('benchmark-protocol migration still preserves genes and invalidates incomparable old scores',()=>{
 const s=fresh();delete s.protocolId;delete s.config.evaluationProtocol;const extra=Array.from({length:2},(_,i)=>({...structuredClone(baselineModels[0]),id:`dogg/extra${i}`}));s.genomes.push(...extra);s.baselines.push(...extra.map(g=>g.id));for(const g of s.genomes.filter(g=>s.baselines.includes(g.id)))g.searchDepth=1;s.baselineScores[s.champions[0]]={score:1,games:30};const m=migrateEvaluationProtocol(s);assert.equal(m.baselines.length,3);assert.deepEqual(m.baselineScores,{});assert.deepEqual(m.genomes.map(g=>[g.id,g.weights]),s.genomes.map(g=>[g.id,g.weights]));
});
test('match IDs remain unique across scheduler change and checkpoint continuation',()=>{const s=fresh();beginGeneration(s);const a=put(s,s.evaluation.jobs[0],draw),b=put(s,s.evaluation.jobs[1],draw);assert.ok(a.id.includes(PROTOCOL_ID));assert.notEqual(a.id,b.id);});


test('fresh reset has no previous run state and new traceable identities',()=>{
 const a=createEvolution({seed:11,sessionTag:'abc123'},'fresh-a','fingerprint',baselineModels),b=createEvolution({seed:12,sessionTag:'def456'},'fresh-b','fingerprint',baselineModels);
 for(const x of [a,b]){assert.equal(x.cycleVersion,CYCLE_VERSION);assert.equal(x.generation,0);assert.equal(x.total.matches,0);assert.equal(x.history.length,0);assert.equal(x.tournaments.length,0);assert.equal(x.qualificationHistory.length,0);assert.equal(x.possibleChampions.length,0);assert.equal(x.champions.length,5);assert.equal(x.population.length,24);}
 assert.notEqual(a.genomes[3].name,b.genomes[3].name);assert.notDeepEqual(a.genomes[3].weights,b.genomes[3].weights);
});
test('mini-league workers immediately refill free slots and keep all results',async()=>{
 const events=[],results=[];let active=0,peak=0;
 await rollingPool([0,1,2,3,4,5],{concurrency:3,run:async id=>{active++;peak=Math.max(peak,active);events.push('start'+id);await setTimeout(id===0?80:5);active--;events.push('end'+id);return id;},onResult:async(id,result)=>results.push(result)});
 assert.equal(peak,3);assert.ok(events.indexOf('start3')<events.indexOf('end0'));assert.deepEqual(results.slice().sort(),[0,1,2,3,4,5]);
});
test('out-of-order completed games persist and are not replayed after restart',()=>{
 const s=fresh();beginGeneration(s);const jobs=s.evaluation.jobs;
 const two=put(s,jobs[2],draw),zero=put(s,jobs[0],draw);assert.notEqual(two.id,zero.id);
 const resumed=JSON.parse(JSON.stringify(s)),pending=pendingJobs(resumed.evaluation);
 assert.equal(pending.length,13);assert.ok(!pending.includes(resumed.evaluation.jobs[0]));assert.ok(!pending.includes(resumed.evaluation.jobs[2]));assert.ok(pending.includes(resumed.evaluation.jobs[1]));
 put(resumed,resumed.evaluation.jobs[1],draw);assert.equal(resumed.evaluation.cursor,3);assert.deepEqual(resumed.evaluation.completedJobs.slice().sort(),[0,1,2]);
});
test('mini-league phase owns every pending job and exposes an independent 0..90 counter',()=>{
 const s=fresh(24);beginGeneration(s);untilTournamentOrEnd(s);
 assert.equal(s.evaluation.phase,'tournament');assert.ok(pendingJobs(s.evaluation).every(j=>j.phase==='tournament'));let snapshot=publicSnapshot(s);assert.equal(snapshot.cyclePhase,'mini-league');assert.equal(snapshot.activeChallengers.length,5);assert.equal(snapshot.evaluation.phaseDone,0);assert.equal(snapshot.evaluation.phaseTotal,90);
 const jobs=pendingJobs(s.evaluation);put(s,jobs[2],draw);snapshot=publicSnapshot(s);assert.equal(snapshot.evaluation.phaseDone,1);assert.equal(snapshot.evaluation.phaseTotal,90);
});

test('early baseline bounds reject only when matching the champion gate is impossible',async()=>{
 const {baselineBound,baselineBatchSize}=await import('./early-baseline.js');
 assert.equal(baselineBound(0,1,3,1).reject,true);assert.equal(baselineBound(.5,1,3,1).reject,true);
 assert.equal(baselineBound(0,1,3,2/3).reject,false);assert.equal(baselineBound(0,2,3,2/3).reject,true);
 const s=fresh();beginGeneration(s);block(s,win);assert.equal(baselineBatchSize(s),1);const before=s.total.matches;put(s,s.evaluation.jobs[s.evaluation.cursor],lose);assert.equal(s.total.matches,before+1);assert.equal(s.total.baselineGamesSkipped,2);assert.equal(s.evaluation.jobs.length,s.evaluation.cursor);advanceEvaluation(s);assert.equal(s.evaluation.phase,'league');assert.equal(s.qualificationHistory.length,0);
 const low=fresh();beginGeneration(low);block(low,lose);assert.equal(baselineBatchSize(low),3);
});
