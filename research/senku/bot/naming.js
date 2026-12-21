import { createHash } from 'node:crypto';
/** Labels are aliases. Immutable genome IDs and frozen historical files survive. */
export function doggName(genome, runId, mode) {
  const date = runId.slice(2, 10).replaceAll('-', '');
  const suffix = genome.id.split('/').at(-1).match(/-(\d+)$/)?.[1] ?? createHash('sha256').update(genome.id).digest('hex').slice(0, 8);
  return `DOGG-${date}-${mode === 'defense' ? 'D' : 'N'}${suffix}-${createHash('sha256').update(runId).digest('hex').slice(0,6)}`;
}
export function namedLegacy(value, checkpoint, mode) {
  const names = new Map(checkpoint.genomes.map(g => [g.name, doggName(g, checkpoint.runId, mode)]));
  function visit(v) {
    if (typeof v === 'string') return names.get(v) ?? v;
    if (Array.isArray(v)) return v.map(visit);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, visit(x)]));
    return v;
  }
  return visit(value);
}
