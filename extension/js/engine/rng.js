import { TYPES } from './pieces.js';

/** Small seeded random number generator (mulberry32). Same seed, same numbers. */
export class Rng {
  constructor(seed) {
    this.state = seed >>> 0;
  }
  next() {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(n) {
    return Math.floor(this.next() * n);
  }
}

/** Seven-bag: every run of seven pieces holds each piece once, shuffled. */
export function bagRandomizer(rng) {
  let bag = [];
  return () => {
    if (bag.length === 0) {
      bag = TYPES.slice();
      for (let i = bag.length - 1; i > 0; i--) {
        const j = rng.int(i + 1);
        [bag[i], bag[j]] = [bag[j], bag[i]];
      }
    }
    return bag.pop();
  };
}

/** Old-school: any piece, but a repeat of the last one gets one reroll. */
export function rerollRandomizer(rng) {
  let last = null;
  return () => {
    let type = TYPES[rng.int(7)];
    if (type === last) type = TYPES[rng.int(7)];
    last = type;
    return type;
  };
}

export function randomSeed() {
  return (Math.random() * 4294967296) >>> 0;
}
