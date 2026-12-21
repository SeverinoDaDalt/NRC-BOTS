export const GENES = {
  pawn: [1, 0.4, 2.5], knight: [3, 1, 7], bishop: [3.2, 1, 7], rook: [5, 2, 11], queen: [9, 4, 20],
  center: [0.12, -0.5, 1], advance: [0.18, -0.4, 1.5], pursuit: [0.7, -1, 4],
  frozen: [0.9, 0, 4], kingThreat: [4, 0, 14], shelter: [0.25, -0.5, 2],
};
export const BASELINE = Object.freeze({ id: 'baseline', name: 'Founding-Rook', generation: -1, parents: [], weights: Object.fromEntries(Object.entries(GENES).map(([key, [value]]) => [key, value])) });
export const RANDOM_BOT = Object.freeze({ id: 'random', name: 'Random-Sparrow', generation: -1, parents: [], random: true, weights: BASELINE.weights });
const adjectives = ['Amber', 'Azure', 'Coral', 'Jade', 'Ivory', 'Indigo', 'Crimson', 'Silver', 'Copper', 'Violet', 'Golden', 'Onyx'];
const nouns = ['Rook', 'Fox', 'Knight', 'Falcon', 'Bishop', 'Lynx', 'Pawn', 'Owl', 'Dragon', 'Wolf', 'Comet', 'Raven'];

export function breedGenome({ runId, serial, generation, parents = [], rng, strength = 0.12, family = 'SENKU', date = '261215', mode = 'defense', sessionTag = '' }) {
  const weights = {};
  for (const [key, [initial, min, max]] of Object.entries(GENES)) {
    const source = parents.length ? parents[rng.int(parents.length)].weights[key] : initial;
    const value = source + rng.gaussian() * (max - min) * strength;
    weights[key] = Math.round(Math.max(min, Math.min(max, value)) * 100000) / 100000;
  }
  const suffix = String(serial).padStart(6, '0');
  return { id: `${runId}/g${String(generation).padStart(4, '0')}-${suffix}`,
    name: `${family}-${date}-${mode === 'defense' ? 'D' : 'N'}${suffix}${sessionTag ? '-'+sessionTag : ''}`, family, date, mode, searchDepth: 3,
    generation, parents: parents.map((parent) => parent.id), weights };
}

export function diversity(genomes) {
  return Object.entries(GENES).reduce((total, [key, [, min, max]]) => {
    const mean = genomes.reduce((sum, genome) => sum + genome.weights[key], 0) / genomes.length;
    return total + Math.sqrt(genomes.reduce((sum, genome) => sum + (genome.weights[key] - mean) ** 2, 0) / genomes.length) / (max - min);
  }, 0) / Object.keys(GENES).length;
}
