import { PROTOCOL_ID } from './protocol.js';
import { QUALIFICATION_RULE, qualifiesDuel } from './qualification.js';
import { startRecoveredTournament } from './evolution.js';

/** Reuse recorded duel outcomes. No games, genes, benchmark scores or completed
 * generation history are recomputed. Original decisions remain in the backup
 * and in each rescored qualification record's previousDecision field. */
export function migrateQualificationScoring(original,{at=new Date().toISOString(),archivePath=''}={}) {
  if(original.qualificationRule===QUALIFICATION_RULE)return structuredClone(original);
  if(original.protocolId!==PROTOCOL_ID)throw new Error('Incompatible benchmark protocol.');
  const state=structuredClone(original),recovered=[];
  state.qualificationRule=QUALIFICATION_RULE;state.config.qualificationRule=QUALIFICATION_RULE;
  for(const q of state.qualificationHistory){
    if(q.protocolId!==PROTOCOL_ID)continue;
    const passedBaseline=q.baseline?.score>=q.threshold;
    const passedDuel=q.duels.some(d=>qualifiesDuel(d.stats));
    const qualified=passedBaseline&&passedDuel;
    q.previousDecision??={qualified:q.qualified,rule:q.qualificationRule??'three-outright-wins'};
    q.qualificationRule=QUALIFICATION_RULE;q.qualified=qualified;q.rescoredAt=at;
    if(qualified&&!state.qualifiedIds.includes(q.id)&&!state.champions.includes(q.id)){
      state.qualifiedIds.push(q.id);state.possibleChampions.push(q.id);recovered.push(q.id);
    }
  }
  state.qualificationChanges??=[];
  state.qualificationChanges.push({generation:state.generation,at,rule:QUALIFICATION_RULE,recovered,archivePath,
    description:'Champion qualification now uses more than 2.5/5 points: wins1, draws/unfinished0.5, losses0. Saved compatible duels rescored without replay.'});
  if(state.possibleChampions.length>=5)startRecoveredTournament(state);
  state.status='stopped';return state;
}
