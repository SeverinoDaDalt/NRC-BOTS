export const QUALIFICATION_RULE = 'match-points-over-half-v4';
export function duelPoints(stats) {
  return (stats.wins??0)+.5*((stats.draws??0)+(stats.unfinished??0));
}
/** Five completed results, and STRICTLY more than half of the five points.
 * Capped games retain their existing half-point score, without becoming draws. */
export function qualifiesDuel(stats) {
  return stats.games===5 && duelPoints(stats)>2.5;
}
