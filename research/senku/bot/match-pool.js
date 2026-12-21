/** Completed indices are durable; out-of-order results never repeat on resume. */
export function pendingJobs(evaluation) {
  const completed=new Set(evaluation.completedJobs??Array.from({length:evaluation.cursor},(_,i)=>i));
  return evaluation.jobs.filter((_,index)=>!completed.has(index));
}
/** Independent slots immediately pick another job instead of waiting for a batch. */
export async function rollingPool(jobs,{concurrency,run,onResult,shouldStop=()=>false}) {
  let next=0;
  async function slot(){
    while(next<jobs.length&&!shouldStop()){
      const job=jobs[next++],result=await run(job);
      if(result!==null)await onResult(job,result);
    }
  }
  await Promise.all(Array.from({length:Math.min(concurrency,jobs.length)},()=>slot()));
}
