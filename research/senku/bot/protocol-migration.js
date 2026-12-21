import { PROTOCOL_ID, PREVIOUS_PROTOCOL_ID } from './protocol.js';

/** Operate on a stopped checkpoint copy, never on a running worker's state.
 * Scores from distinct opponents/search budgets are never compared or merged. */
export function migrateEvaluationProtocol(original,{at=new Date().toISOString(),archivePath=''}={}) {
  if(original.protocolId===PROTOCOL_ID)return structuredClone(original);
  const state=structuredClone(original);
  if(state.schemaVersion!==2||state.baselines.length!==5||state.champions.length!==5)throw new Error('Unexpected legacy SENKU checkpoint.');
  const previousProtocol=state.protocolId??PREVIOUS_PROTOCOL_ID;
  const pending=[...new Set([...(state.possibleChampions??[]),...(state.evaluation?.phase==='tournament'?state.evaluation.tournament?.challengers??[]:[])])].filter(id=>!state.champions.includes(id));
  state.baselines=state.baselines.slice(0,3);
  for(const id of state.baselines){const g=state.genomes.find(g=>g.id===id);if(!g||g.random)throw new Error('Missing compatible DOGG baseline.');g.trainingSearchDepth??=g.searchDepth;g.searchDepth=3;}
  state.protocolId=PROTOCOL_ID;state.config.evaluationProtocol=PROTOCOL_ID;
  state.pendingRequalification=pending;
  state.qualifiedIds=(state.qualifiedIds??[]).filter(id=>!pending.includes(id));
  state.possibleChampions=[];state.baselineScores={};state.championBenchmark=null;
  state.evaluation=null;state.status='stopped';
  state.trainingEvents??=[];
  state.trainingEvents.push({type:'evaluation-protocol',generation:state.generation,at,protocolId:PROTOCOL_ID,previousProtocol,
    description:'Evaluation updated: 3 DOGG baselines at depth 3; 1 opening position and 1 seeded color; 1 random champion per candidate. Previous partial evaluation archived; genomes retained.',
    archivePath,previousCompletedGames:original.evaluation?.cursor??0,requalificationCandidates:pending});
  for(const row of state.history)row.protocolId??=previousProtocol;
  for(const row of state.qualificationHistory)row.protocolId??=previousProtocol;
  for(const row of state.tournaments)row.protocolId??=previousProtocol;
  for(const row of state.recentMatches)row.protocolId??=previousProtocol;
  return state;
}
