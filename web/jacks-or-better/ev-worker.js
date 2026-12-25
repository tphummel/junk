// Scores hands off the main thread: the page sends a hand and gets back what it was worth (see handExpectation).
import { handExpectation } from './coach.js';

self.onmessage = (e) => {
  const { id, dealt, held, bet } = e.data;
  self.postMessage({ id, ...handExpectation(dealt, held, bet) });
};
