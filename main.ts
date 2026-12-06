// Entry point: solve one set of 10 cubes in a single run.
//   node /bot/main.ts
// Reads /input/<id>/cube.txt (or $MAKEFUN_INPUT_DIR), writes
// /output/<id>/solution.txt (or $MAKEFUN_OUTPUT_DIR), creating the
// directories. Node built-ins only; no network, no clock, no randomness:
// the whole set shares one fixed NODE budget, split across the cubes with
// unspent budget carried forward by counting nodes, so two runs on the same
// set produce byte-identical output.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cube, moveName } from './cube.mjs';
import { initTables } from './coords.mjs';
import { solveCube } from './solver.mjs';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

/** Fixed total node budget for the whole set of 10 cubes. Measured locally
 *  at ~27M nodes/s, this is about 17 s of search plus ~2 s of table
 *  building, well inside the 60 s wall with margin for a slower grader CPU
 *  and a harder final set. On the practice set this budget already reaches
 *  the same solutions a 600M budget finds. */
const TOTAL_NODES = 400_000_000;

initTables();
const ids = readdirSync(I).sort();
const perCube = Math.floor(TOTAL_NODES / ids.length);
let carry = 0;
for (const id of ids) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  if (!/^[URFDLB]{54}$/.test(facelets)) {
    throw new Error(`${id}/cube.txt is not a 54-character facelet string over URFDLB: ${JSON.stringify(facelets.slice(0, 60))}`);
  }
  const cube = Cube.fromFacelets(facelets);
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const allowance = perCube + carry;
  const { moves, nodes } = solveCube(cube, allowance);
  carry = allowance - nodes;
  if (carry < 0) carry = 0;
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (moves ?? []).map(moveName).join(' ') + '\n');
}
