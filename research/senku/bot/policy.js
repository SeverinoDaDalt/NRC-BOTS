import { chooseMove as chooseDoggMove } from './dogg-policy.js';
import { MODE } from './mode.js';
import { selectableMoves, projectMove } from '../game_rules/rule-analysis.js';
import { resolveRound } from '../game_rules/simultaneous-resolution.js';
import { isBefAttacked } from '../game_rules/bef-attacks.js';
import { coordinates } from '../game_rules/variant-position.js';
import { BASELINE } from './genomes.js';
import { sample } from './random.js';
import { defenseMoves, defensePosition } from '../game_rules/defense-moves.js';
import { isThreefold } from '../game_rules/repetition.js';

const material = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen' };
export function gameResult(position) {
  const kings = position.board.filter((piece) => piece.type === 'k');
  return kings.length === 2 ? isThreefold(position) ? {kind:'threefold-repetition',winner:null} : null : { kind: kings.length ? 'king-capture' : 'double-capture', winner: kings[0]?.color ?? null };
}

/** All features use public, immutable positions; terminal rewards cannot evolve. */
export function features(position) {
  const result = gameResult(position);
  if (result) return { terminal: result.winner === 'white' ? 1 : result.winner === 'black' ? -1 : 0 };
  const values = Object.fromEntries(Object.keys(BASELINE.weights).map((key) => [key, 0]));
  const kings = Object.fromEntries(position.board.filter((piece) => piece.type === 'k').map((piece) => [piece.color, coordinates(piece.square)]));
  for (const piece of position.board) {
    const sign = piece.color === 'white' ? 1 : -1;
    const [x, y] = coordinates(piece.square);
    if (material[piece.type]) values[material[piece.type]] += sign;
    if (piece.type !== 'k') {
      values.center += sign * (7 - Math.abs(3.5 - x) - Math.abs(3.5 - y)) / 7;
      const enemy = kings[piece.color === 'white' ? 'black' : 'white'];
      values.pursuit += sign * (14 - Math.abs(x - enemy[0]) - Math.abs(y - enemy[1])) / 14;
    }
    if (piece.type === 'p') values.advance += sign * (piece.color === 'white' ? y - 1 : 6 - y) / 6;
    if (piece.frozenUntil >= position.round) values.frozen -= sign;
    if (piece.type === 'k') {
      if (isBefAttacked(position, piece.square, piece.color === 'white' ? 'black' : 'white')) values.kingThreat -= sign;
      values.shelter += sign * position.board.filter((other) => other.color === piece.color && other.type !== 'k' && Math.max(...coordinates(other.square).map((v, index) => Math.abs(v - [x, y][index]))) === 1).length;
    }
  }
  return values;
}

export function evaluate(values, genome) {
  if ('terminal' in values) return values.terminal;
  return 0.8 * Math.tanh(Object.entries(genome.weights).reduce((sum, [key, weight]) => sum + weight * values[key], 0) / 18);
}

/** Fixed public shortlist keeps search budgets equal across genomes. */
export function shortlist(position, color, limit = 6) {
  const legal = selectableMoves(position, color);
  if (!legal.length) return [{ color, pass: true }];
  const sign = color === 'white' ? 1 : -1;
  const ranked = legal.map((move) => ({ move, score: sign * evaluate(features(projectMove(position, move)), BASELINE) }))
    .sort((a, b) => b.score - a.score || JSON.stringify(a.move).localeCompare(JSON.stringify(b.move)));
  // Keep a deterministic alternative to give quiet/underpromotion moves a chance.
  const offset = (position.round * 17 + position.board.reduce((sum, piece) => sum + piece.square.charCodeAt(0) + Number(piece.square[1]), 0)) % ranked.length;
  const selected = ranked.slice(0, limit);
  if (ranked.length > limit && !selected.some((entry) => entry.move === ranked[offset].move)) selected[limit - 1] = ranked[offset];
  // Direct king captures must never be removed by the quiet-move alternative.
  for (const entry of ranked) {
    if (position.board.some((piece) => piece.type === 'k' && piece.color !== color && piece.square === entry.move.to) && !selected.includes(entry)) selected.push(entry);
  }
  return selected.map((entry) => entry.move);
}

/** Regret matching returns average mixed strategies for a zero-sum payoff table. */
export function solveMatrix(matrix, iterations = 80) {
  const rows = matrix.length, columns = matrix[0].length;
  const rowRegret = Array(rows).fill(0), columnRegret = Array(columns).fill(0);
  const rowTotal = Array(rows).fill(0), columnTotal = Array(columns).fill(0);
  const strategy = (regrets) => {
    const positive = regrets.map((v) => Math.max(0, v));
    const sum = positive.reduce((a, b) => a + b, 0);
    return positive.map((v) => sum ? v / sum : 1 / positive.length);
  };
  for (let turn = 0; turn < iterations; turn++) {
    const row = strategy(rowRegret), column = strategy(columnRegret);
    const rowValues = matrix.map((entries) => entries.reduce((sum, v, j) => sum + v * column[j], 0));
    const columnValues = column.map((_, j) => matrix.reduce((sum, entries, i) => sum + entries[j] * row[i], 0));
    const expected = rowValues.reduce((sum, v, i) => sum + v * row[i], 0);
    row.forEach((v, i) => { rowTotal[i] += v; rowRegret[i] += rowValues[i] - expected; });
    column.forEach((v, j) => { columnTotal[j] += v; columnRegret[j] += expected - columnValues[j]; });
  }
  return { white: rowTotal.map((v) => v / iterations), black: columnTotal.map((v) => v / iterations) };
}

/** A level is a complete simultaneous attack/defense resolution. Width is
 * explicit at root and continuation nodes; depth never silently falls back. */
export function actionsFor(position, color, options = {}, ply = 0) {
  const attacks = shortlist(position, color, ply ? options.continuationCandidates ?? 2 : options.candidates ?? 6);
  if (MODE === 'no-defense') return attacks;
  const width = ply ? options.continuationGuards ?? 1 : options.guards ?? 2;
  return attacks.flatMap((move) => {
    const guards = rankedDefenses(position, color, move).slice(0, width);
    // At the root, compare guarding with deliberately skipping defense.
    if (!ply && guards.length) guards[guards.length - 1] = { pass: true, color };
    if (!guards.length) guards.push({ pass: true, color });
    return guards.map((defense) => ({ ...move, defense }));
  });
}

export function analyzeRound(position, options = {}) {
  const depth = options.depth ?? 1;
  if (!Number.isInteger(depth) || depth < 1 || depth > 3) throw new Error('Depth must be 1, 2 or 3.');
  const started = performance.now();
  const stats = { depth, nodes: 0, leaves: 0, transitions: 0, maximumPly: 0 };
  function visit(state, remaining, ply) {
    stats.nodes++; stats.maximumPly = Math.max(stats.maximumPly, ply);
    if (!remaining || gameResult(state)) { stats.leaves++; return { terminal: features(state) }; }
    const white = actionsFor(state, 'white', options, ply), black = actionsFor(state, 'black', options, ply);
    const children = white.map((a) => black.map((b) => {
      stats.transitions++;
      return visit(resolveRound(state, [a, b]).position, remaining - 1, ply + 1);
    }));
    return { white, black, children };
  }
  const result = visit(position, depth, 0);
  return { ...result, stats: { ...stats, elapsedMs: performance.now() - started } };
}

function solveAnalysis(analysis, genome, iterations) {
  if (analysis.terminal) return { value: evaluate(analysis.terminal, genome) };
  const matrix = analysis.children.map((row) => row.map((child) => solveAnalysis(child, genome, iterations).value));
  const strategy = solveMatrix(matrix, iterations);
  const value = matrix.reduce((sum, row, i) => sum + strategy.white[i] * row.reduce((total, v, j) => total + strategy.black[j] * v, 0), 0);
  return { value, strategy, matrix };
}
export function searchPosition(position, genome, options = {}) {
  const analysis = analyzeRound(position, options);
  return { ...solveAnalysis(analysis, genome, options.iterations ?? 80), actions: {white:analysis.white, black:analysis.black}, stats:analysis.stats };
}

/** Guard priorities inspect public threats only; never the opponent's selected attack. */
export function rankedDefenses(position,color,attack) {
  const expected = defensePosition(position,attack);
  const enemy = color === 'white' ? 'black' : 'white';
  const values = {p:1,n:3,b:3,r:5,q:9,k:100};
  const byId = new Map(expected.board.map((piece) => [piece.id,piece]));
  const unique = new Map();
  const arrivals = new Map();
  for(const move of selectableMoves(position,enemy)) {
    const piece=position.board.find((piece)=>piece.square===move.from&&piece.color===enemy);
    for(const to of [move.to,move.castle?.to].filter(Boolean)) arrivals.set(to,Math.max(arrivals.get(to) ?? 0,values[piece.type]));
  }
  for (const guard of defenseMoves(position,color,attack)) {
    const key=guard.protectedId ?? `square:${guard.to}`;
    if (!unique.has(key)) unique.set(key,guard);
  }
  const priority = (guard) => {
    const target=byId.get(guard.protectedId);
    if(target)return (isBefAttacked(expected,target.square,enemy) ? 1000 : 0) + values[target.type]*20;
    const original=position.board.find((piece)=>piece.square===guard.to&&piece.color===color);
    return (arrivals.has(guard.to) ? 500+arrivals.get(guard.to) : 0) + (original ? values[original.type]*5 : 0);
  };
  return [...unique.values()].sort((a,b) => priority(b)-priority(a) || a.to.localeCompare(b.to));
}

export function randomAction(position,color,rng) {
  const legal = selectableMoves(position,color);
  const move = legal.length ? legal[rng.int(legal.length)] : {pass:true,color};
  if (MODE === 'no-defense') return move;
  const guards = defenseMoves(position,color,move);
  const index = rng.int(guards.length+1);
  return {...move,defense:guards[index] ?? {pass:true,color}};
}

export function chooseFromAnalysis(analysis, color, genome, rng, options = {}) {
  if (analysis.terminal) throw new Error('The game is over.');
  const { strategy } = solveAnalysis(analysis, genome, options.iterations ?? 80);
  return analysis[color][sample(strategy[color], rng)];
}

/** No hidden opponent selections enter this policy. */
export function chooseMove(position, color, genome, rng, options = {}) {
  if (gameResult(position)) throw new Error('The game is over.');
  if(genome.searchDepth===1)return chooseDoggMove(position,color,genome,rng,options);
  return chooseFromAnalysis(analyzeRound(position, { ...options, depth: genome.searchDepth ?? options.depth ?? 3 }), color, genome, rng, options);
}
