import { chooseMove } from './policy.js';
import { Random } from './random.js';

self.onmessage = ({ data }) => {
  try { self.postMessage({ move: chooseMove(data.position, data.color, data.genome, new Random(data.seed), data.search) }); }
  catch (error) { self.postMessage({ error: error.message }); }
};
