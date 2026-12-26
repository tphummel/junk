// Scores a session off the main thread: the page sends its hands and gets back what they were worth (see sessionWorth).
import { sessionWorth } from './coach.js';

self.onmessage = (e) => {
  const { id, hands } = e.data;
  self.postMessage({ id, worth: sessionWorth(hands) });
};
