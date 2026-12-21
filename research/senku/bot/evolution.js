import {currentBaselineBound} from './early-baseline.js';
import { QUALIFICATION_RULE, qualifiesDuel } from './qualification.js';
import { breedGenome, diversity } from './genomes.js';
import { TRAIN_POSITIONS, VALIDATION_POSITIONS } from './arena.js';
import { Random } from './random.js';
import { MODE } from './mode.js';
import { PROTOCOL_ID, benchmarkJobs, benchmarkGamesPerModel, selectDuelOpponent, SCHEDULER_VERSION, CYCLE_VERSION } from './protocol.js';

export const DEFAULT_CONFIG = {seed:2026121501,population:24,maxRounds:50,candidates:6,iterations:80,generations:0,
  depth:3,continuationCandidates:2,guards:2,continuationGuards:1,family:'SENKU',date:'261215',mode:MODE,duelGames:5,parallelGames:3,evaluationProtocol:PROTOCOL_ID,schedulerVersion:SCHEDULER_VERSION,qualificationRule:QUALIFICATION_RULE,cycleVersion:CYCLE_VERSION};
export function validateConfig(config) {
  for(const [key,min,max] of [['seed',0,4294967295],['population',4,128],['maxRounds',1,50],['candidates',2,20],['iterations',10,1000],['generations',0,100000],['depth',1,3],['continuationCandidates',1,6],['guards',1,3],['continuationGuards',1,2],['duelGames',5,5],['parallelGames',1,4]])
    if(!Number.isInteger(config[key])||config[key]<min||config[key]>max)throw new Error(`Invalid ${key}.`);
  if(!/^[A-Z][A-Z0-9]{0,20}$/.test(config.family)||!/^\d{6}$/.test(config.date))throw new Error('Invalid run family/date.');
  if(config.evaluationProtocol!==PROTOCOL_ID)throw new Error('Evaluation protocol differs; migrate the checkpoint explicitly.');
  if(config.mode!==MODE)throw new Error('Mode/source mismatch.');
  return config;
}
export function createEvolution(config,runId,rulesFingerprint,baselineModels=[]) {
  config=validateConfig({...DEFAULT_CONFIG,...config});
  if(baselineModels.length!==3||new Set(baselineModels.map(g=>g.id)).size!==3||baselineModels.some(g=>g.random||g.searchDepth!==3||g.provenance?.rulesFingerprint!==rulesFingerprint))throw new Error('Three unique compatible three-round DOGG baselines required.');
  const rng=new Random(config.seed),genomes=structuredClone(baselineModels),population=[],champions=[];
  for(let serial=1;serial<=config.population+5;serial++){
    const g=breedGenome({...config,runId,serial,generation:0,rng,strength:serial<=5?.35:.1});
    genomes.push(g);(serial<=5?champions:population).push(g.id);
  }
  return {schemaVersion:2,protocolId:PROTOCOL_ID,schedulerVersion:SCHEDULER_VERSION,qualificationRule:QUALIFICATION_RULE,cycleVersion:CYCLE_VERSION,rulesFingerprint,runId,config,createdAt:new Date().toISOString(),generation:0,serial:config.population+5,rngState:rng.state,
    genomes,population,baselines:baselineModels.map(g=>g.id),champions,possibleChampions:[],qualifiedIds:[],champion:champions[0],championBenchmark:null,
    baselineScores:{},qualificationHistory:[],tournaments:[],hallOfFame:[],history:[],recentMatches:[],
    total:{matches:0,rounds:0,kingCaptures:0,doubleCaptures:0,unfinished:0,captureRounds:0,cancellations:0,decisions:0,repetitionDraws:0,defensesUsed:0,defenseBlocks:0,defenseCancellations:0},evaluation:null,status:'running'};
}
export function statistics(matches,id) {
  let wins=0,losses=0,draws=0,unfinished=0,winningRounds=0;
  for(const m of matches){const color=m.subject===id&&m.subjectColor?m.subjectColor:m.white===id?'white':m.black===id?'black':null;if(!color)continue;
    if(m.kind==='unfinished')unfinished++;else if(!m.winner)draws++;else if(m.winner===color){wins++;winningRounds+=m.rounds;}else losses++;}
  const games=wins+losses+draws+unfinished;
  return {games,wins,losses,draws,unfinished,score:games?(wins+.5*(draws+unfinished))/games:null,winRate:games?wins/games:null,avgWinRounds:wins?winningRounds/wins:null};
}
const compare=(a,b)=>(b.stats.score??-1)-(a.stats.score??-1)||b.stats.wins-a.stats.wins||(a.stats.avgWinRounds??Infinity)-(b.stats.avgWinRounds??Infinity)||a.id.localeCompare(b.id);
function rankedIds(state,ids){
  const matches=state.evaluation?.results.filter(m=>m.phase==='league')??[];
  return ids.map(id=>({...state.genomes.find(g=>g.id===id),stats:(()=>{const result=statistics(matches.filter(m=>m.subject===id),id);return result.games===benchmarkGamesPerModel(state)?result:{...result,score:null,winRate:null,avgWinRounds:null};})()})).sort(compare);
}
export function rankedPopulation(state){return rankedIds(state,state.population);}

function pair(subject,opponent,start,phase,seed,extra={}){return ['white','black'].map(color=>({phase,subject,opponent,subjectColor:color,white:color==='white'?subject:opponent,black:color==='black'?subject:opponent,seed:seed>>>0,start,...extra}));}
/** Results from completed fixtures can be reused during a scheduler-only update.
 * Previously cached scores do not replace this generation's model evaluation. */
export function missingBenchmarkJobs(state, id, phase) {
  const rows=state.evaluation?.results??[];
  return benchmarkJobs(state,id,phase).filter(job=>!rows.some(m=>
    m.subject===id && m.phase===phase && m.opponent===job.opponent &&
    m.subjectColor===job.subjectColor && m.seed===job.seed && m.start.fen===job.start.fen));
}
function refreshLeader(state){state.champion=[...state.champions].sort((a,b)=>(state.baselineScores[b]?.score??-1)-(state.baselineScores[a]?.score??-1)||a.localeCompare(b))[0];state.championBenchmark=state.baselineScores[state.champion]??null;}
export function beginGeneration(state){
  const order=[...new Set([...state.population,...(state.pendingRequalification??[])])];
  state.pendingRequalification=[];
  state.evaluation={phase:'calibration',cursor:0,jobs:[],results:[],candidateIndex:0,candidates:order,
    remainingModels:[...order],processedModels:[],completedJobs:[],candidateBatch:0,batches:[],currentSubject:null,challenger:null};
  state.evaluation.jobs.push(...state.champions.filter(id=>!state.baselineScores[id]).flatMap(id=>benchmarkJobs(state,id,'incumbent')));
  if(!state.evaluation.jobs.length)beginValidation(state);
}
function scheduleDuel(state,id){
  const e=state.evaluation;
  if(state.champions.includes(id)||state.qualifiedIds.includes(id))return false;
  const threshold=Math.min(...state.champions.map(c=>state.baselineScores[c]?.score??NaN));
  const benchmark=state.baselineScores[id];
  if(!Number.isFinite(threshold)||benchmark?.games!==benchmarkGamesPerModel(state))throw new Error('Complete champion and candidate benchmarks before qualification.');
  if(benchmark.score<threshold)return false;
  e.phase='duel';e.challenger=id;e.threshold=threshold;e.duelChampions=[selectDuelOpponent(state)];
  const extraColor=(state.generation+e.candidateIndex)%2;
  e.jobs.push(...Array.from({length:5},(_,j)=>{
    const opponent=e.duelChampions[0],color=(j+extraColor)%2?'black':'white';
    return {phase:'duel',subject:id,opponent,subjectColor:color,white:color==='white'?id:opponent,black:color==='black'?id:opponent,
      seed:(state.config.seed+state.generation*10007+j*17)>>>0,start:VALIDATION_POSITIONS[j%VALIDATION_POSITIONS.length]};
  }));
  return true;
}
function finishModel(state){const e=state.evaluation;if(e.currentSubject&&!e.processedModels.includes(e.currentSubject))e.processedModels.push(e.currentSubject);e.currentSubject=null;e.challenger=null;e.earlyRejectedCurrent=false;}
function nextModel(state){
  const e=state.evaluation;
  while(e.remainingModels.length){
    const id=e.remainingModels.shift();e.candidateIndex++;e.currentSubject=id;
    const phase=state.population.includes(id)?'league':'requalification';
    const missing=missingBenchmarkJobs(state,id,phase);
    if(missing.length){e.phase=phase;e.jobs.push(...missing);return true;}
    if(scheduleDuel(state,id))return true;
    finishModel(state);
  }
  nextCandidateBatch(state);return nextModel(state);
}
/** Start model-by-model evaluation as soon as incumbent calibration is complete. */
export function beginValidation(state){refreshLeader(state);if(state.possibleChampions.length>=5){scheduleTournament(state);return true;}return nextModel(state);}
function scheduleTournament(state){
  const e=state.evaluation, challengers=state.possibleChampions.splice(0,5), entrants=[...state.champions,...challengers];
  if(new Set(entrants).size!==10)throw new Error('Tournament requires ten unique models.');
  if(state.possibleChampions.length){state.pendingRequalification=[...new Set([...(state.pendingRequalification??[]),...state.possibleChampions])];state.possibleChampions=[];}
  e.skippedCandidates=[...e.remainingModels];e.remainingModels=[];
  const id=state.tournaments.length;e.phase='tournament';e.tournament={id,entrants,challengers,incumbents:[...state.champions]};
  for(let i=0;i<10;i++)for(let j=i+1;j<10;j++)e.jobs.push(...pair(entrants[i],entrants[j],TRAIN_POSITIONS[(state.generation+id)%TRAIN_POSITIONS.length],'tournament',state.config.seed+7000000+id*10007+i*101+j*17,{tournamentId:id}));
}
/** Used by a stopped-checkpoint correction after recovering saved candidates. */
export function startRecoveredTournament(state){
  if(state.possibleChampions.length<5)return false;
  if(!state.evaluation)beginGeneration(state);
  const e=state.evaluation;
  if(e.phase==='tournament')return true;
  if(e.cursor!==e.results.length)throw new Error('Cannot recover a tournament from an inconsistent cursor.');
  e.jobs=e.jobs.slice(0,e.cursor);
  if(e.currentSubject&&!e.remainingModels.includes(e.currentSubject))e.remainingModels.unshift(e.currentSubject);
  e.currentSubject=null;e.challenger=null;
  scheduleTournament(state);return true;
}
export function advanceEvaluation(state){
  const e=state.evaluation;
  if(e.cursor!==e.jobs.length)throw new Error('Finish scheduled matches first.');
  if(e.phase==='calibration')return beginValidation(state);
  if(['league','requalification'].includes(e.phase)){if(!e.earlyRejectedCurrent&&scheduleDuel(state,e.currentSubject))return true;finishModel(state);return nextModel(state);}
  if(e.phase==='duel'){
    const wins=e.duelChampions.map(id=>({id,stats:statistics(e.results.filter(m=>m.phase==='duel'&&m.subject===e.challenger&&m.opponent===id),e.challenger)}));
    const beaten=wins.filter(g=>qualifiesDuel(g.stats));
    const record={protocolId:PROTOCOL_ID,qualificationRule:QUALIFICATION_RULE,generation:state.generation,id:e.challenger,baseline:state.baselineScores[e.challenger],threshold:e.threshold,duels:wins,qualified:beaten.length>0};
    state.qualificationHistory.push(record);
    if(beaten.length){state.possibleChampions.push(e.challenger);state.qualifiedIds.push(e.challenger);}
    finishModel(state);
    if(state.possibleChampions.length>=5){scheduleTournament(state);return true;}
    return nextModel(state);
  }
  if(e.phase==='tournament'){
    const t=e.tournament, matches=e.results.filter(m=>m.phase==='tournament'&&m.tournamentId===t.id);
    const standings=t.entrants.map(id=>({id,stats:statistics(matches,id),incumbent:t.incumbents.includes(id)})).sort((a,b)=>(b.stats.score-a.stats.score)||b.stats.wins-a.stats.wins||Number(b.incumbent)-Number(a.incumbent)||a.id.localeCompare(b.id));
    state.champions=standings.slice(0,5).map(g=>g.id);
    state.tournaments.push({...t,protocolId:PROTOCOL_ID,generation:state.generation,games:matches.length,standings,selected:[...state.champions],tieBreak:'score, outright wins, incumbent, immutable ID'});
    state.hallOfFame.push(...state.champions.filter(id=>!state.hallOfFame.includes(id)));refreshLeader(state);
    e.phase='complete';e.finishedByTournament=true;return false;
  }
  return false;
}
export function recordMatch(state,job,match){
  const {trace,...compact}=match;
  const e=state.evaluation,jobIndex=e.jobs.indexOf(job);
  if(jobIndex<0)throw new Error('Unknown scheduled job.');
  e.completedJobs??=Array.from({length:e.cursor},(_,i)=>i);
  if(e.completedJobs.includes(jobIndex))throw new Error('Match result already recorded.');
  e.completedJobs.push(jobIndex);
  const record={...compact,protocolId:PROTOCOL_ID,phase:job.phase,subject:job.subject,opponent:job.opponent,subjectColor:job.subjectColor,tournamentId:job.tournamentId,generation:state.generation,id:`${state.runId}/${PROTOCOL_ID}/${state.generation}/${jobIndex}`};
  state.evaluation.results.push(record);state.evaluation.cursor++;
  const t=state.total;t.matches++;t.rounds+=match.rounds;for(const k of ['cancellations','decisions','defensesUsed','defenseBlocks','defenseCancellations'])t[k]+=match[k]??0;
  if(match.kind==='king-capture'){t.kingCaptures++;t.captureRounds+=match.rounds;}else if(match.kind==='double-capture')t.doubleCaptures++;else if(match.kind==='threefold-repetition')t.repetitionDraws++;else t.unfinished++;
  if(['incumbent','league','requalification'].includes(job.phase)){const rows=state.evaluation.results.filter(m=>m.subject===job.subject&&['incumbent','league','requalification'].includes(m.phase));if(rows.length===benchmarkGamesPerModel(state)){state.baselineScores[job.subject]=statistics(rows,job.subject);refreshLeader(state);}}
  const bound=currentBaselineBound(state);
  if(bound?.reject&&!e.earlyRejectedCurrent){
    const pending=e.jobs.map((j,i)=>({j,i})).filter(({j,i})=>!e.completedJobs.includes(i)&&j.subject===e.currentSubject&&j.phase===e.phase);
    if(pending.length){const cut=pending[0].i;if(e.jobs.slice(cut).some((j,i)=>e.completedJobs.includes(cut+i)||j.subject!==e.currentSubject||j.phase!==e.phase))throw new Error('Cannot skip non-tail baseline jobs.');
      e.jobs.length=cut;e.earlyRejectedCurrent=true;state.earlyBaselineRejections??=[];state.earlyBaselineRejections.push({id:e.currentSubject,generation:state.generation,...bound,skipped:pending.length});state.total.baselineGamesSkipped=(state.total.baselineGamesSkipped??0)+pending.length;
    }
  }
  state.recentMatches=[record,...state.recentMatches].slice(0,20);return {...record,trace};
}
function breedEvaluatedPopulation(state,ranked,childGeneration,retainElites=true){
  if(!ranked.length)throw new Error('No evaluated models available to breed.');
  const rng=new Random(state.rngState),next=retainElites?ranked.slice(0,2).map(g=>g.id):[];
  const tournament=()=>Array.from({length:3},()=>ranked[rng.int(Math.ceil(ranked.length/2))]).sort((a,b)=>ranked.indexOf(a)-ranked.indexOf(b))[0];
  while(next.length<state.config.population){const immigrant=next.length===state.config.population-1;const g=breedGenome({...state.config,runId:state.runId,serial:++state.serial,generation:childGeneration,parents:immigrant?[]:[tournament(),tournament()],rng,strength:immigrant?.25:.07});state.genomes.push(g);next.push(g.id);}
  state.rngState=rng.state;state.population=next;
}
function nextCandidateBatch(state){
  const e=state.evaluation,ranked=rankedPopulation(state).filter(g=>g.stats.games===benchmarkGamesPerModel(state));
  e.batches.push({batch:e.candidateBatch,population:[...state.population],evaluated:ranked.map(g=>g.id)});
  const parents=ranked.length?ranked:state.champions.map(id=>({...state.genomes.find(g=>g.id===id),stats:state.baselineScores[id]})).sort(compare);
  e.batches.at(-1).breedingSource=ranked.length?'evaluated candidates':'champions';
  breedEvaluatedPopulation(state,parents,state.generation,ranked.length>0);
  e.candidateBatch++;e.currentSubject=null;e.challenger=null;
  e.remainingModels=state.population.filter(id=>!e.processedModels.includes(id));
  e.candidates.push(...e.remainingModels);
}
export function finishGeneration(state){
  if(state.evaluation.phase!=='complete'||!state.evaluation.finishedByTournament)throw new Error('A generation ends only after its mini league.');
  if(!state.evaluation.finishedByTournament&&!rankedPopulation(state).some(g=>g.stats.games===benchmarkGamesPerModel(state)))throw new Error('Cannot breed from an entirely unevaluated population.');
  const population=rankedPopulation(state),ranked=population.filter(g=>g.stats.games===benchmarkGamesPerModel(state)),allCandidates=rankedIds(state,[...new Set(state.evaluation.candidates)]),allEvaluated=allCandidates.filter(g=>g.stats.games===benchmarkGamesPerModel(state)),league=state.evaluation.results.filter(m=>m.phase==='league'),captures=league.filter(m=>m.kind==='king-capture');refreshLeader(state);
  state.history.push({protocolId:PROTOCOL_ID,generation:state.generation,qualificationRule:QUALIFICATION_RULE,candidateBatches:state.evaluation.candidateBatch+1,best:allEvaluated[0]?.stats.score??null,mean:allEvaluated.length?allEvaluated.reduce((n,g)=>n+g.stats.score,0)/allEvaluated.length:null,
    bestGenome:ranked[0]?.id??state.champion,bestGenomeName:ranked[0]?.name??state.genomes.find(g=>g.id===state.champion).name,exhibitionKind:ranked.length?'population-best':'champion',
    champion:state.champion,championName:state.genomes.find(g=>g.id===state.champion).name,champions:[...state.champions],possibleChampions:[...state.possibleChampions],benchmark:state.championBenchmark.score,
    championBenchmarks:state.champions.map(id=>({id,...state.baselineScores[id]})),promotionPolicy:PROTOCOL_ID,finishedByTournament:Boolean(state.evaluation.finishedByTournament),
    avgCaptureRounds:captures.length?captures.reduce((n,m)=>n+m.rounds,0)/captures.length:null,captures:captures.length,
    unfinished:league.filter(m=>m.kind==='unfinished').length/league.length,doubleCaptures:league.filter(m=>m.kind==='double-capture').length/league.length,repetition:league.filter(m=>m.kind==='threefold-repetition').length/league.length,
    defenseBlocks:league.reduce((n,m)=>n+(m.defenseBlocks??0),0),blockRate:league.reduce((n,m)=>n+(m.defenseBlocks??0),0)/Math.max(1,league.reduce((n,m)=>n+(m.decisions??0),0)),
    evaluatedPopulation:allEvaluated.length,skippedPopulation:allCandidates.length-allEvaluated.length,elites:Math.min(2,ranked.length),diversity:diversity(population),genomes:allCandidates.map(g=>({id:g.id,name:g.name,evaluated:g.stats.games===benchmarkGamesPerModel(state),...g.stats})),finishedAt:new Date().toISOString()});
  breedEvaluatedPopulation(state,ranked,state.generation+1);
  state.possibleChampions=[];
  // Old recovered overflow is evidence to re-test, never admission to a new pool.
  for(const id of state.pendingRequalification??[])state.qualifiedIds=state.qualifiedIds.filter(x=>x!==id);
  state.generation++;state.evaluation=null;
}
export function publicSnapshot(state,live=null){const {genomes,evaluation,baselineScores,...rest}=state;const get=id=>genomes.find(g=>g.id===id);const ids=new Set([state.champion,...state.champions,...state.history.flatMap(s=>s.champions??[s.champion])]);
  return {...rest,benchmarkGamesPerModel:benchmarkGamesPerModel(state),genomesCount:genomes.length,championGenome:get(state.champion),championGenomes:genomes.filter(g=>ids.has(g.id)),
    championPool:state.champions.map(id=>({...get(id),benchmark:baselineScores[id]})),possibleChampionPool:state.possibleChampions.map(id=>({...get(id),benchmark:baselineScores[id]})),
    baselinePool:state.baselines.map(get),population:rankedPopulation(state),evaluation:evaluation?{phase:evaluation.phase,done:evaluation.cursor,scheduled:evaluation.jobs.length+(['tournament','complete'].includes(evaluation.phase)?0:(evaluation.remainingModels??[]).reduce((n,id)=>n+missingBenchmarkJobs(state,id,state.population.includes(id)?'league':'requalification').length,0)),completedModels:evaluation.processedModels?.length??0,candidateBatch:evaluation.candidateBatch??0,phaseDone:evaluation.phase==='tournament'?evaluation.results.filter(m=>m.phase==='tournament'&&m.tournamentId===evaluation.tournament.id).length:evaluation.phase==='calibration'?evaluation.results.filter(m=>m.phase==='incumbent').length:evaluation.cursor,phaseTotal:evaluation.phase==='tournament'?90:evaluation.phase==='calibration'?evaluation.jobs.filter(j=>j.phase==='incumbent').length:null,challenger:evaluation.challenger}:null,activeChallengers:evaluation?.phase==='tournament'?evaluation.tournament.challengers.map(get):[],cyclePhase:evaluation?.phase==='tournament'?'mini-league':evaluation?.phase==='calibration'?'calibration':'candidate-search',live,updatedAt:new Date().toISOString()};}
