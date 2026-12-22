// Piece shapes and rotation kicks.
// Coordinates are [x, y] inside the piece's box, with y growing downward.
// Rotation states: 0 = spawn, 1 = clockwise, 2 = upside down, 3 = counter-clockwise.

export const TYPES = ['I', 'O', 'T', 'S', 'Z', 'J', 'L'];
export const TYPE_ID = { I: 1, O: 2, T: 3, S: 4, Z: 5, J: 6, L: 7 };
export const ID_TYPE = [null, 'I', 'O', 'T', 'S', 'Z', 'J', 'L'];
export const GARBAGE = 8;

const BASE = {
  I: { size: 4, cells: [[0, 1], [1, 1], [2, 1], [3, 1]] },
  O: { size: 2, cells: [[0, 0], [1, 0], [0, 1], [1, 1]] },
  T: { size: 3, cells: [[1, 0], [0, 1], [1, 1], [2, 1]] },
  S: { size: 3, cells: [[1, 0], [2, 0], [0, 1], [1, 1]] },
  Z: { size: 3, cells: [[0, 0], [1, 0], [1, 1], [2, 1]] },
  J: { size: 3, cells: [[0, 0], [0, 1], [1, 1], [2, 1]] },
  L: { size: 3, cells: [[2, 0], [0, 1], [1, 1], [2, 1]] },
};

export const SIZE = {};
/** SHAPES[type][rot] = [[x, y], ...] */
export const SHAPES = {};

for (const type of TYPES) {
  const { size, cells } = BASE[type];
  SIZE[type] = size;
  const states = [cells];
  for (let r = 1; r < 4; r++) {
    // Rotating the box clockwise maps (x, y) to (size - 1 - y, x).
    states.push(states[r - 1].map(([x, y]) => [size - 1 - y, x]));
  }
  SHAPES[type] = type === 'O' ? [cells, cells, cells, cells] : states;
}

// Standard wall kicks for 90-degree turns, written with y pointing up
// (the way they are usually published) and flipped to y-down below.
const KICKS_JLSTZ_UP = {
  '0>1': [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  '1>0': [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  '1>2': [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  '2>1': [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  '2>3': [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  '3>2': [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  '3>0': [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  '0>3': [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
};
const KICKS_I_UP = {
  '0>1': [[0, 0], [-2, 0], [1, 0], [-2, -1], [1, 2]],
  '1>0': [[0, 0], [2, 0], [-1, 0], [2, 1], [-1, -2]],
  '1>2': [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]],
  '2>1': [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]],
  '2>3': [[0, 0], [2, 0], [-1, 0], [2, 1], [-1, -2]],
  '3>2': [[0, 0], [-2, 0], [1, 0], [-2, -1], [1, 2]],
  '3>0': [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]],
  '0>3': [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]],
};
// LanStack's own 180-degree kicks (y up): try in place, then nudge up, sideways, down.
const KICKS_180_UP = [[0, 0], [0, 1], [1, 0], [-1, 0], [0, -1], [1, 1], [-1, 1]];
const KICKS_180_I_UP = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]];

const flip = (list) => list.map(([x, y]) => [x, -y]);
const toDown = (table) => Object.fromEntries(Object.entries(table).map(([k, v]) => [k, flip(v)]));
const KICKS_JLSTZ = toDown(KICKS_JLSTZ_UP);
const KICKS_I = toDown(KICKS_I_UP);
const KICKS_180 = flip(KICKS_180_UP);
const KICKS_180_I = flip(KICKS_180_I_UP);

/** Kick tests (y-down offsets) for turning `type` from rotation `from` to `to`. */
export function kicks(type, from, to) {
  if (type === 'O') return [[0, 0]];
  if ((from + 2) % 4 === to) return type === 'I' ? KICKS_180_I : KICKS_180;
  return (type === 'I' ? KICKS_I : KICKS_JLSTZ)[`${from}>${to}`];
}
