import { createPosition } from '../game_rules/variant-position.js';
import { playMatch, TRAIN_POSITIONS } from './arena.js';

/** An exhibition match, isolated from league results and all training counters. */
export async function buildSelfPlayReplay({ genome, generation, config, seed, exhibitionKind = 'population-best' }) {
  const start = TRAIN_POSITIONS[0];
  const frames = [{ position: createPosition(start.fen), moves: [], round: 0 }];
  const result = await playMatch({ ...config, white: genome, black: genome, seed, start,
    onRound: ({ position, moves, round }) => frames.push({ position, moves, round }) });
  return { generation, exhibitionKind, genome: { id: genome.id, name: genome.name, generation: genome.generation },
    seed, start, maxRounds: config.maxRounds, kind: result.kind, winner: result.winner, rounds: result.rounds, frames };
}
