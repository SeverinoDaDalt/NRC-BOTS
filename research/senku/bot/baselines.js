import { GENES } from './genomes.js';
import { doggName } from './naming.js';

/** Strong historical candidates first; farthest-first selection inside that
 * group balances standardized genes AND observed outcome/length statistics. */
export function selectBaselines(checkpoint, mode, fingerprint) {
  if (checkpoint.rulesFingerprint !== fingerprint) throw new Error('DOGG rules fingerprint differs.');
  const observations = new Map();
  for (const step of checkpoint.history) for (const g of step.genomes) {
    if (!observations.has(g.id)) observations.set(g.id, []);
    observations.get(g.id).push(g);
  }
  const candidates = checkpoint.genomes.filter(g => g.generation >= 0 && !g.random && observations.has(g.id)).map(g => {
    const rows = observations.get(g.id), games = rows.reduce((n, r) => n + r.games, 0);
    const wins = rows.reduce((n, r) => n + r.wins, 0), losses = rows.reduce((n, r) => n + r.losses, 0);
    const draws = rows.reduce((n, r) => n + r.draws, 0), unfinished = rows.reduce((n, r) => n + r.unfinished, 0);
    const avgWinRounds = wins ? rows.reduce((n, r) => n + (r.avgWinRounds ?? 0) * r.wins, 0) / wins : 50;
    return { ...g, name: doggName(g, checkpoint.runId, mode), originalName: g.name, searchDepth: 3, trainingSearchDepth: 1,
      provenance: { runId: checkpoint.runId, genomeId: g.id, rulesFingerprint: fingerprint },
      selectionStats: { games, score: (wins + .5 * (draws + unfinished)) / games, winRate: wins / games,
        lossRate: losses / games, drawRate: draws / games, unfinishedRate: unfinished / games, avgWinRounds } };
  }).sort((a,b) => b.selectionStats.score - a.selectionStats.score || b.selectionStats.games - a.selectionStats.games || a.id.localeCompare(b.id));
  if (candidates.length < 3) throw new Error('Need three evaluated compatible DOGG genomes.');
  // Only top 10% (at least 25) eligible: diversity cannot pull in a weak tail.
  const pool = candidates.slice(0, Math.max(25, Math.ceil(candidates.length * .1)));
  const vector = g => [...Object.entries(GENES).map(([key,[,min,max]]) => (g.weights[key]-min)/(max-min)),
    ...['winRate','lossRate','drawRate','unfinishedRate'].map(key => g.selectionStats[key]), g.selectionStats.avgWinRounds / 50];
  const distance = (a,b) => Math.sqrt(vector(a).reduce((sum,v,i) => sum + (v-vector(b)[i])**2, 0));
  const selected = [pool[0]];
  while (selected.length < 3) {
    const remaining = pool.filter(g => !selected.some(s => s.id===g.id));
    remaining.sort((a,b) => Math.min(...selected.map(s => distance(b,s))) - Math.min(...selected.map(s => distance(a,s))) || b.selectionStats.score-a.selectionStats.score || a.id.localeCompare(b.id));
    selected.push(remaining[0]);
  }
  return { algorithm: 'top-decile-performance-then-farthest-genes-and-outcomes-v1', eligible:pool.length, candidates:candidates.length,
    sourceRunId:checkpoint.runId, rulesFingerprint:fingerprint, inferenceDepth:3, trainingDepth:1, models:selected };
}
