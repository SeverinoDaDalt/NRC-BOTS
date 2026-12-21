import { setImmediate } from 'node:timers/promises';
import { createPosition, INITIAL_POSITION } from '../game_rules/variant-position.js';
import { resolveRound } from '../game_rules/simultaneous-resolution.js';
import { selectableMoves } from '../game_rules/rule-analysis.js';
import { analyzeRound, chooseFromAnalysis, gameResult, randomAction, chooseMove } from './policy.js';
import { Random } from './random.js';

export const TRAIN_POSITIONS = [
  { name: 'Initial board', fen: INITIAL_POSITION },
  { name: 'Open center', fen: 'r2qk2r/ppp2ppp/2npbn2/4p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w kq - 0 1' },
  { name: 'Rook pursuit', fen: '6k1/5pp1/8/3r4/4R3/8/5PP1/6K1 w - - 0 1' },
  { name: 'Queen skirmish', fen: '5k2/8/3q2p1/2p5/4P3/2Q3P1/8/5K2 w - - 0 1' },
];
export const VALIDATION_POSITIONS = [
  { name: 'Benchmark opening', fen: 'rnbqkbnr/ppp2ppp/8/3pp3/3PP3/8/PPP2PPP/RNBQKBNR w KQkq - 0 1' },
  { name: 'Benchmark endgame', fen: '7k/6p1/3r4/8/8/3R4/1P6/K7 w - - 0 1' },
  { name: 'Benchmark attack', fen: '4k3/3p1p2/2n5/2b5/5B2/5N2/2P1P3/3K4 w - - 0 1' },
];

/** Both decisions see the same BEF. Neither receives the other chosen move. */
export async function playMatch({ white, black, seed, start, maxRounds = 50, candidates = 6, iterations = 80, depth = 3, continuationCandidates = 2, guards = 2, continuationGuards = 1, onRound = () => {}, beforeRound = async () => {} }) {
  if (!Number.isInteger(maxRounds) || maxRounds < 1 || maxRounds > 50) throw new Error('Games must have a round limit from 1 to 50.');
  let position = createPosition(start.fen);
  const rng = { white: new Random(seed), black: new Random(seed ^ 0x9E3779B9) };
  const trace = [];
  let cancellations = 0, decisions = 0, defensesUsed = 0, defenseBlocks = 0, defenseCancellations = 0;
  const started = performance.now();
  for (let round = 1; round <= maxRounds; round++) {
    await beforeRound();
    const options = { candidates, iterations, depth, continuationCandidates, guards, continuationGuards };
    const analyses = new Map();
    const moves = ['white', 'black'].map((color) => {
      const genome = color === 'white' ? white : black;
      if(genome.searchDepth===1)return chooseMove(position,color,genome,rng[color],options);
      const searchDepth = genome.searchDepth ?? depth;
      if (!analyses.has(searchDepth)) analyses.set(searchDepth, analyzeRound(position, { ...options, depth: searchDepth }));
      return chooseFromAnalysis(analyses.get(searchDepth), color, genome, rng[color], options);
    });
    const result = resolveRound(position, moves);
    trace.push(moves);
    cancellations += result.history.filter((move) => move.outcome === 'cancelled').length;
    decisions += moves.filter((move) => !move.pass).length;
    defensesUsed += result.history.filter((move)=>move.defense && !move.defense.pass).length;
    defenseCancellations += result.history.filter((move)=>move.defense?.status==='cancelled').length;
    defenseBlocks += result.history.filter((move)=>['Protected target: attacker frozen','Protected square: attacker frozen'].includes(move.reason)).length;
    position = result.position;
    const end = gameResult(position);
    onRound({ position, moves: result.history, round, start: start.name, white: white.name, black: black.name });
    if (end || round === maxRounds) return { ...end, kind: end?.kind ?? 'unfinished', winner: end?.winner ?? null,
      white: white.id, black: black.id, seed, start, rounds: round, cancellations, decisions, defensesUsed, defenseBlocks, defenseCancellations,
      durationMs: performance.now() - started, trace };
    await setImmediate();
  }
}
