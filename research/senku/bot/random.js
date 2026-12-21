/** Serializable PRNG: match replay and checkpoint resume never use Math.random. */
export class Random {
  constructor(seed = 1) { this.state = seed >>> 0; }
  next() {
    let value = this.state += 0x6D2B79F5;
    this.state >>>= 0;
    value = Math.imul(value ^ value >>> 15, value | 1);
    value ^= value + Math.imul(value ^ value >>> 7, value | 61);
    return ((value ^ value >>> 14) >>> 0) / 4294967296;
  }
  int(size) { return Math.floor(this.next() * size); }
  gaussian() { return Math.sqrt(-2 * Math.log(Math.max(Number.EPSILON, this.next()))) * Math.cos(2 * Math.PI * this.next()); }
}

export function sample(probabilities, rng) {
  let value = rng.next();
  for (let index = 0; index < probabilities.length; index++) {
    value -= probabilities[index];
    if (value <= 0) return index;
  }
  return probabilities.length - 1;
}
