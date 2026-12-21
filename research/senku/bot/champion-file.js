import {RULES_VERSION} from './mode.js';
import { GENES } from './genomes.js';

/** Treat imported JSON as data, and accept only this ruleset's finite genome. */
export function readChampionExport(data, fingerprint) {
  if (!data || data.rulesVersion !== RULES_VERSION || data.rulesFingerprint !== fingerprint) throw new Error('This champion uses different NRC rules. V4 champions work at http://localhost:8014/play; original BEF/AFT champions at http://localhost:8010/play. Export a V5 champion to play here.');
  const genome = data.genome;
  if (!genome || typeof genome.id !== 'string' || !genome.id.length || genome.id.length > 200 || typeof genome.name !== 'string' || !genome.name.length || genome.name.length > 120 || genome.random) throw new Error('Invalid champion identity.');
  if (!genome.weights || Object.keys(genome.weights).length !== Object.keys(GENES).length) throw new Error('The champion has missing or unknown evaluation weights.');
  const weights = {};
  for (const [name, [, min, max]] of Object.entries(GENES)) {
    const value = genome.weights[name];
    if (!Number.isFinite(value) || value < min || value > max) throw new Error(`Invalid champion weight: ${name}.`);
    weights[name] = value;
  }
  return { searchDepth:genome.searchDepth ?? 3, id: genome.id, name: genome.name, weights, generation: Number.isInteger(genome.generation) ? genome.generation : -1 };
}
