import { parentPort, workerData } from 'node:worker_threads';
import { buildSelfPlayReplay } from './replay.js';

parentPort.postMessage(await buildSelfPlayReplay(workerData));
parentPort.close();
