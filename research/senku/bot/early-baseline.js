export const EARLY_BASELINE_VERSION='baseline-upper-bound-v6';
/** Optimistic bound counts every unplayed fixture as a win. Equality survives. */
export function baselineBound(points,played,total,threshold){
  const remaining=Math.max(0,total-played),upper=(points+remaining)/total;
  return {points,played,total,remaining,lower:points/total,upper,threshold,
    reject:played>0&&remaining>0&&upper<threshold};
}
function matchPoints(rows){
  return rows.reduce((sum,m)=>{
    if(m.kind==='unfinished'||m.winner===null||m.winner===undefined)return sum+.5;
    return sum+(m.winner===m.subjectColor?1:0);
  },0);
}
export function currentBaselineBound(state){
  const e=state.evaluation;
  if(!e||!['league','requalification'].includes(e.phase)||!e.currentSubject)return null;
  const scores=state.champions.map(id=>state.baselineScores[id]?.score);
  if(scores.some(score=>!Number.isFinite(score)))return null;
  const rows=e.results.filter(m=>m.subject===e.currentSubject&&m.phase===e.phase);
  return baselineBound(matchPoints(rows),rows.length,state.baselines.length,Math.min(...scores));
}
/** Start enough fixtures to make a rejection possible, never an entire group
 * whose later games could be skipped. Low gates retain existing parallelism. */
export function baselineBatchSize(state){
  const bound=currentBaselineBound(state),parallel=state.config.parallelGames??3;
  if(!bound)return parallel;
  for(let n=1;n<=bound.remaining;n++)if((bound.points+bound.remaining-n)/bound.total<bound.threshold)return Math.min(parallel,n);
  return Math.min(parallel,bound.remaining);
}
