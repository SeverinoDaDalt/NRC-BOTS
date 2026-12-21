import { VALIDATION_POSITIONS } from './arena.js';
import { Random } from './random.js';

export const PROTOCOL_ID = 'senku-3baselines-depth3-onecolor-randomchampion-v2';
export const PREVIOUS_PROTOCOL_ID = 'five-champion-league-v1';
export function benchmarkGamesPerModel(state) { return state.baselines.length; }
/** One seeded color draw per baseline fixture, reused for all models and cached
 * champion scores. A fresh process/checkpoint produces exactly the same jobs. */
export function benchmarkJobs(state, subject, phase) {
  return state.baselines.map((opponent,index) => {
    const seed = (state.config.seed + 900000 + index * 1009) >>> 0;
    const color = new Random(seed).int(2) ? 'black' : 'white';
    return {protocolId:PROTOCOL_ID, phase, subject, opponent, subjectColor:color,
      white:color==='white'?subject:opponent, black:color==='black'?subject:opponent,
      seed,start:VALIDATION_POSITIONS[0]};
  });
}
/** Draw one champion uniformly and persist the draw by scheduling its five jobs.
 * Advancing the serializable RNG makes interrupted/resumed draws reproducible. */
export function selectDuelOpponent(state) {
  const rng=new Random(state.rngState);
  const id=state.champions[rng.int(state.champions.length)];
  state.rngState=rng.state;
  return id;
}

export const SCHEDULER_VERSION = 'immediate-qualification-v3';

export const CYCLE_VERSION = 'five-candidates-exclusive-league-v5';
