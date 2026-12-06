// Kociemba two-phase coordinates and tables, written from scratch for this
// entry. Coordinates are the standard ones (corner twist, edge flip, slice
// edges, corner/edge permutations), but every table here is built by my own
// decode -> apply move -> encode transitions, and every pruning table by my
// own queue BFS. No table is shipped; all are generated at startup.
//
// Coordinate conventions (all my own choice of encoding):
//   twist   0..2186   base-3 digits of co[0..6] (co[7] follows from the sum)
//   flip    0..2047   base-2 digits of eo[0..10]
//   slice   0..11879  a * 24 + b: a = combination rank of the four slice-edge
//                       slots counted FROM THE END (so a = 0 exactly when the
//                       slice edges sit in the slice), b = Lehmer rank of the
//                       slice edges ordered by decreasing slot
//   corners 0..20159  a * 720 + b: a = combination rank of the slots holding
//                       corners 0..5 (scanning from slot 0), b = Lehmer rank
//                       of those corners in increasing slot order
//   edges6  0..20159  same, for edges 0..5 among slots 0..7
//   slicePos 0..494   the `a` part of slice

import { MOVES } from './cube.mjs';

// ---- small combinatorics -------------------------------------------------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800, 479001600];
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK.push([]);
  for (let k = 0; k <= 12; k++) {
    if (k < 0 || k > n) CNK[n][k] = 0;
    else if (k === 0 || k === n) CNK[n][k] = 1;
    else CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
  }
}

/** Lehmer rank of `seq` (a permutation of 0..k-1). */
function permRank(seq) {
  const k = seq.length;
  let r = 0;
  const used = new Uint8Array(k);
  for (let i = 0; i < k; i++) {
    let smaller = 0;
    for (let v = 0; v < seq[i]; v++) if (!used[v]) smaller++;
    r += smaller * FACT[k - 1 - i];
    used[seq[i]] = 1;
  }
  return r;
}

/** Inverse of permRank: the permutation of 0..k-1 with rank r. */
function permUnrank(r, k) {
  const avail = [];
  for (let i = 0; i < k; i++) avail.push(i);
  const out = new Array(k);
  for (let i = 0; i < k; i++) {
    const f = FACT[k - 1 - i];
    const q = (r / f) | 0;
    r -= q * f;
    out[i] = avail.splice(q, 1)[0];
  }
  return out;
}

/**
 * Combination rank, scanning slots from the START: for the sorted slot list
 * `slots` (k of them, ascending), rank = sum_j C(slots[j], j+1).
 */
function combRankFromStart(slots) {
  let r = 0;
  for (let j = 0; j < slots.length; j++) r += CNK[slots[j]][j + 1];
  return r;
}

/** Inverse of combRankFromStart (standard combinadic unranking). */
function combUnrankFromStart(r, n, k) {
  const slots = [];
  let remaining = k;
  for (let j = n - 1; j >= 0 && remaining > 0; j--) {
    const c = CNK[j][remaining];
    if (r >= c) {
      slots.push(j);
      r -= c;
      remaining--;
    }
  }
  slots.reverse();
  return slots;
}

/**
 * Combination rank counted FROM THE END: mirror the set (slot s -> n-1-s)
 * and take its from-start rank. This is 0 exactly when the tracked slots
 * are the last k slots -- the property the slice coordinate needs.
 */
function combRankFromEnd(slots, n) {
  const mirrored = slots.map((s) => n - 1 - s).reverse();
  return combRankFromStart(mirrored);
}

/** Inverse of combRankFromEnd: the k tracked slots (ascending) with rank r. */
function combUnrankFromEnd(r, n, k) {
  return combUnrankFromStart(r, n, k)
    .map((s) => n - 1 - s)
    .reverse();
}

// ---- coordinate read/write on a cube ------------------------------------
// Each get reads a cube's arrays; each set writes a cube with that
// coordinate (untracked cubies filled in order, orientations zero).

export const N = { twist: 2187, flip: 2048, slice: 11880, corners: 20160, edges6: 20160, slicePos: 495 };

export function twistGet(c) {
  let v = 0;
  for (let i = 0; i < 7; i++) v = 3 * v + c.co[i];
  return v;
}
export function twistSet(c, v) {
  let s = 0;
  for (let i = 6; i >= 0; i--) {
    c.co[i] = v % 3;
    s += c.co[i];
    v = (v / 3) | 0;
  }
  c.co[7] = (3 - (s % 3)) % 3;
}

export function flipGet(c) {
  let v = 0;
  for (let i = 0; i < 11; i++) v = 2 * v + c.eo[i];
  return v;
}
export function flipSet(c, v) {
  let s = 0;
  for (let i = 10; i >= 0; i--) {
    c.eo[i] = v % 2;
    s += c.eo[i];
    v = (v / 2) | 0;
  }
  c.eo[11] = (2 - (s % 2)) % 2;
}

const SLICE_EDGES = [8, 9, 10, 11];
export function sliceGet(c) {
  const slots = [];
  const ids = [];
  for (let s = 0; s < 12; s++) {
    if (c.ep[s] >= 8) {
      slots.push(s);
      ids.push(c.ep[s] - 8);
    }
  }
  // ids in INCREASING slot order, so the solved cube (edges in place) has b = 0.
  return combRankFromEnd(slots, 12) * 24 + permRank(ids);
}
export function sliceSet(c, v) {
  const b = v % 24;
  const a = (v / 24) | 0;
  const slots = combUnrankFromEnd(a, 12, 4);
  const order = permUnrank(b, 4); // in increasing-slot order
  const placed = new Set(slots);
  for (let j = 0; j < 4; j++) c.ep[slots[j]] = SLICE_EDGES[order[j]];
  let next = 0;
  for (let s = 0; s < 12; s++) {
    if (!placed.has(s)) c.ep[s] = next++;
  }
  for (let i = 0; i < 12; i++) c.eo[i] = 0;
}

/** Generic tracked-permutation coordinate over `tracked` cubie ids in `nSlots` slots. */
function permCoordGet(arr, tracked, nSlots) {
  const inSet = new Set(tracked);
  const slots = [];
  const ids = [];
  for (let s = 0; s < nSlots; s++) {
    if (inSet.has(arr[s])) {
      slots.push(s);
      ids.push(tracked.indexOf(arr[s]));
    }
  }
  return combRankFromStart(slots) * FACT[tracked.length] + permRank(ids);
}
function permCoordSet(arr, tracked, nSlots, v) {
  const k = tracked.length;
  const b = v % FACT[k];
  const a = (v / FACT[k]) | 0;
  const slots = combUnrankFromStart(a, nSlots, k);
  const order = permUnrank(b, k);
  const placed = new Set(slots);
  for (let j = 0; j < k; j++) arr[slots[j]] = tracked[order[j]];
  let next = 0;
  const rest = [];
  for (let t = 0; t < arr.length; t++) if (!tracked.includes(t)) rest.push(t);
  // Fill every remaining slot (including slots past nSlots) so the probe
  // cube is a complete, consistent state for move-table building.
  for (let s = 0; s < arr.length; s++) if (!placed.has(s)) arr[s] = rest[next++];
}

export function cornersGet(c) {
  return permCoordGet(c.cp, [0, 1, 2, 3, 4, 5], 8);
}
export function cornersSet(c, v) {
  permCoordSet(c.cp, [0, 1, 2, 3, 4, 5], 8, v);
  for (let i = 0; i < 8; i++) c.co[i] = 0;
}
export function edges6Get(c) {
  return permCoordGet(c.ep, [0, 1, 2, 3, 4, 5], 8);
}
export function edges6Set(c, v) {
  permCoordSet(c.ep, [0, 1, 2, 3, 4, 5], 8, v);
  for (let i = 0; i < 12; i++) c.eo[i] = 0;
}

// ---- move tables, built by decode -> apply -> encode --------------------

export const T = {};

function buildOriTable(size, mod, n, get, set, permKey, deltaKey) {
  const table = new Int32Array(size * 18);
  const ori = new Array(n);
  const probe = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
  for (let i = 0; i < size; i++) {
    set(probe, i);
    const src = permKey === 'cp' ? probe.co : probe.eo;
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m];
      const perm = mv[permKey];
      const delta = mv[deltaKey];
      for (let s = 0; s < n; s++) ori[s] = (src[perm[s]] + delta[s]) % mod;
      // encode ori back through a throwaway cube object
      if (permKey === 'cp') {
        for (let s = 0; s < 8; s++) probe.co[s] = ori[s];
        table[i * 18 + m] = twistGet(probe);
      } else {
        for (let s = 0; s < 12; s++) probe.eo[s] = ori[s];
        table[i * 18 + m] = flipGet(probe);
      }
      // restore src for the next move
      set(probe, i);
    }
  }
  return table;
}

function buildPermTable(size, tracked, nSlots, total, get, set, permKey) {
  const table = new Int32Array(size * 18);
  const pos = new Int8Array(total);
  const probe = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
  const arrKey = permKey === 'cp' ? 'cp' : 'ep';
  for (let i = 0; i < size; i++) {
    set(probe, i);
    const src = probe[arrKey];
    for (let s = 0; s < total; s++) pos[s] = src[s];
    for (let m = 0; m < 18; m++) {
      const perm = MOVES[m][permKey];
      for (let s = 0; s < total; s++) probe[arrKey][s] = pos[perm[s]];
      table[i * 18 + m] = get(probe);
    }
  }
  return table;
}

export function initTables() {
  if (T.ready) return T;
  T.twistMove = buildOriTable(N.twist, 3, 8, twistGet, twistSet, 'cp', 'co');
  T.flipMove = buildOriTable(N.flip, 2, 12, flipGet, flipSet, 'ep', 'eo');
  T.sliceMove = buildPermTable(N.slice, SLICE_EDGES, 12, 12, sliceGet, sliceSet, 'ep');
  T.cornersMove = buildPermTable(N.corners, [0, 1, 2, 3, 4, 5], 8, 8, cornersGet, cornersSet, 'cp');
  T.edges6Move = buildPermTable(N.edges6, [0, 1, 2, 3, 4, 5], 8, 12, edges6Get, edges6Set, 'ep');
  // Slice-position-only transitions (position part of slice, independent of the permutation).
  T.slicePosMove = new Int32Array(N.slicePos * 18);
  for (let a = 0; a < N.slicePos; a++) {
    for (let m = 0; m < 18; m++) {
      T.slicePosMove[a * 18 + m] = (T.sliceMove[a * 24 * 18 + m] / 24) | 0;
    }
  }
  const ALL18 = Array.from({ length: 18 }, (_, m) => m);
  T.sliceFlipPrune = buildPrune(N.flip * N.slicePos, ALL18, (i, m) => {
    const slice = i % N.slicePos;
    const flip = (i / N.slicePos) | 0;
    return T.flipMove[flip * 18 + m] * N.slicePos + T.slicePosMove[slice * 18 + m];
  });
  T.sliceTwistPrune = buildPrune(N.twist * N.slicePos, ALL18, (i, m) => {
    const slice = i % N.slicePos;
    const twist = (i / N.slicePos) | 0;
    return T.twistMove[twist * 18 + m] * N.slicePos + T.slicePosMove[slice * 18 + m];
  });
  // Phase-2 pruning: state = (coord * 24 + slicePerm) * 2 + parity.
  const P2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16]; // U U2 U' R2 F2 D D2 D' L2 B2
  T.cornersPrune = buildPrune(N.corners * 24 * 2, P2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % 24;
    const c = ((i / 48) | 0);
    return (T.cornersMove[c * 18 + m] * 24 + T.sliceMove[slice * 18 + m]) * 2 + (parity ^ (m % 3 === 1 ? 0 : 1));
  });
  T.edges6Prune = buildPrune(N.edges6 * 24 * 2, P2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % 24;
    const c = ((i / 48) | 0);
    return (T.edges6Move[c * 18 + m] * 24 + T.sliceMove[slice * 18 + m]) * 2 + (parity ^ (m % 3 === 1 ? 0 : 1));
  });
  T.ready = true;
  return T;
}

/** Queue BFS pruning table: depth from state 0 over `moves`. */
function buildPrune(size, moves, next) {
  const table = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  table[0] = 0;
  queue[0] = 0;
  let head = 0;
  let tail = 1;
  while (head < tail) {
    const cur = queue[head++];
    const d = table[cur] + 1;
    for (const m of moves) {
      const j = next(cur, m);
      if (table[j] === 255) {
        table[j] = d;
        queue[tail++] = j;
      }
    }
  }
  return table;
}
