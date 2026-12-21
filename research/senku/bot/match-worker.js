import { parentPort, workerData } from 'node:worker_threads';
import { setTimeout } from 'node:timers/promises';
import { playMatch } from './arena.js';
const flags=new Int32Array(workerData.control);
try {
 const match=await playMatch({...workerData.match,beforeRound:async()=>{
   while(Atomics.load(flags,0)===1)await setTimeout(100);
   if(Atomics.load(flags,0)===2)throw new Error('NRC_STOP');
 },onRound:round=>parentPort.postMessage({type:'round',round})});
 parentPort.postMessage({type:'result',match});
} catch(error){if(error.message!=='NRC_STOP')throw error;parentPort.postMessage({type:'aborted'});}
parentPort.close();
