// Attack (garbage sent in versus) and score (solo) tables.

const LINE_ATTACK = [0, 0, 1, 2, 4];
const SPIN_ATTACK = [0, 2, 4, 6];
const MINI_ATTACK = [0, 0, 1];
const COMBO_ATTACK = [0, 0, 1, 1, 1, 2, 2, 3, 3, 4, 4, 4, 5];

/** Lines of garbage a clear sends. */
export function attackFor({ lines, spin, b2b, combo, allClear }) {
  if (lines === 0) return 0;
  let attack;
  if (spin === 'full') attack = SPIN_ATTACK[lines] ?? 6;
  else if (spin === 'mini') attack = MINI_ATTACK[lines] ?? 1;
  else attack = LINE_ATTACK[lines];
  if (b2b) attack += 1;
  attack += COMBO_ATTACK[Math.min(Math.max(combo, 0), COMBO_ATTACK.length - 1)];
  if (allClear) attack += 10;
  return attack;
}

const LINE_SCORE = [0, 100, 300, 500, 800];
const SPIN_SCORE = [400, 800, 1200, 1600];
const MINI_SCORE = [100, 200, 400];
const ALL_CLEAR_SCORE = [0, 800, 1200, 1800, 2000];

/** Points for a lock in the modern modes. */
export function scoreFor({ lines, spin, b2b, combo, allClear, level }) {
  let base;
  if (spin === 'full') base = SPIN_SCORE[lines] ?? 1600;
  else if (spin === 'mini') base = MINI_SCORE[lines] ?? 400;
  else base = LINE_SCORE[lines];
  if (b2b) base *= 1.5;
  let score = base * level;
  if (lines > 0 && combo > 0) score += 50 * combo * level;
  if (allClear) score += ALL_CLEAR_SCORE[lines] * level;
  return Math.floor(score);
}

/** Points for a clear in Classic. */
export function classicScoreFor(lines, level) {
  return [0, 40, 100, 300, 1200][lines] * (level + 1);
}

/** The name players see for a clear, e.g. "T-SPIN DOUBLE" or "QUAD". */
export function clearName({ lines, spin }) {
  const words = ['', 'SINGLE', 'DOUBLE', 'TRIPLE', 'QUAD'];
  if (spin === 'full') return lines ? `T-SPIN ${words[lines]}` : 'T-SPIN';
  if (spin === 'mini') return lines ? `MINI T-SPIN ${words[lines]}` : 'MINI T-SPIN';
  return words[lines] || '';
}
