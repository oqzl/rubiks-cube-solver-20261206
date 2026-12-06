// Rubik's Cube solver for make.fun rubiks-cube-solver-01-run-20261206.
//
// Strategy: Herbert Kociemba's two-phase algorithm (the kit's baseline engine, cube.mjs /
// twophase.mjs, derived from cubejs 1.3.2, MIT -- see LICENSE and NOTICE), driven harder than
// the house baseline in three deterministic ways:
//
//   1. The baseline stops at its first solution of at most 22 moves from a single view of the
//      cube. This solver keeps searching each view, on a fixed node budget (never the clock),
//      for shorter solutions.
//   2. Each cube is searched from six views: the three choices of which original axis plays
//      the role of the two-phase U/D axis (the algorithm is not symmetric in that choice),
//      each both as drawn and as the inverse cube (a solution of the inverse, inverted back,
//      solves the original). The shortest verified solution wins.
//   3. The two views that produced the shortest solutions are then re-searched with a
//      four-times larger node budget. (Measured while tuning: widening to 48 views at a
//      small budget gained nothing, and a strict sub-incumbent refinement pass after this
//      deepening gained nothing either; the budget earns more deepening the best views.)
//
// Everything is deterministic: budgets are node counts, view order is fixed, ties keep the
// first solution found, and no clock, randomness or environment state influences the output.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cube, FACES, moveName } from './cube.mjs';
import { initTables, solve } from './twophase.mjs';

// ---------------------------------------------------------------- cube rotations (facelets)
//
// A whole-cube rotation is applied to the facelet string geometrically (each sticker's 3D
// position and outward normal are rotated), and the colours are then relabelled so the centres
// sit on their home faces again: the rotated cube in the standard frame. A move made on the
// rotated cube maps back to the original cube through the inverse face permutation, with its
// power unchanged (rotations preserve orientation).

const DEF = {
  U: { n: [0, 1, 0], u: [0, 0, -1], r: [1, 0, 0] },
  R: { n: [1, 0, 0], u: [0, 1, 0], r: [0, 0, -1] },
  F: { n: [0, 0, 1], u: [0, 1, 0], r: [1, 0, 0] },
  D: { n: [0, -1, 0], u: [0, 0, 1], r: [1, 0, 0] },
  L: { n: [-1, 0, 0], u: [0, 1, 0], r: [0, 0, 1] },
  B: { n: [0, 0, -1], u: [0, 1, 0], r: [-1, 0, 0] },
};

const FACELETS = [];
for (const f of FACES) {
  const { n, u, r } = DEF[f];
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) {
      FACELETS.push({
        p: [
          n[0] + (col - 1) * r[0] + (1 - row) * u[0],
          n[1] + (col - 1) * r[1] + (1 - row) * u[1],
          n[2] + (col - 1) * r[2] + (1 - row) * u[2],
        ],
        n,
      });
    }
  }
}
const FACELET_INDEX = new Map(FACELETS.map((x, i) => [x.p.join(',') + '|' + x.n.join(','), i]));

const matApply = (m, v) => [
  m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
  m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
  m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
];
const matDet = (m) =>
  m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
  m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
  m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);

/** All 24 proper rotations of the cube, in a fixed order. */
const ROTATIONS = [];
for (const perm of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
  for (let s = 0; s < 8; s++) {
    const signs = [s & 1 ? -1 : 1, s & 2 ? -1 : 1, s & 4 ? -1 : 1];
    const m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (let j = 0; j < 3; j++) m[perm[j]][j] = signs[j];
    if (matDet(m) === 1) ROTATIONS.push(m);
  }
}

/** For a rotation: rotated face letter -> the original face letter it came from. */
function faceMap(m) {
  const map = {};
  for (const f of FACES) {
    const np = matApply(m, DEF[f].n);
    const rf = [...FACES].find((g) => DEF[g].n.join() === np.join());
    map[rf] = f;
  }
  return map;
}

/** The facelet string of `s` seen under rotation `m`, centres relabelled home. */
function rotateString(s, m) {
  const fm = faceMap(m);
  const recolour = {};
  for (const k in fm) recolour[fm[k]] = k;
  const out = new Array(54);
  for (let i = 0; i < 54; i++) {
    const dst = FACELET_INDEX.get(
      matApply(m, FACELETS[i].p).join(',') + '|' + matApply(m, FACELETS[i].n).join(','),
    );
    out[dst] = recolour[s[i]];
  }
  return out.join('');
}

/** Maps moves made on the rotated cube back to moves of the original cube. */
function mapMovesBack(moves, m) {
  const fm = faceMap(m);
  return moves.map((mv) => FACES.indexOf(fm[FACES[(mv / 3) | 0]]) * 3 + (mv % 3));
}

// ---------------------------------------------------------------- the inverse cube

/** The group inverse of a cubie cube: composing cube * inverseCube(cube) solves the cube. */
function inverseCube(c) {
  const t = new Cube();
  const cpInv = new Array(8);
  const epInv = new Array(12);
  for (let i = 0; i < 8; i++) cpInv[c.cp[i]] = i;
  for (let i = 0; i < 12; i++) epInv[c.ep[i]] = i;
  t.cp = cpInv;
  t.ep = epInv;
  for (let to = 0; to < 8; to++) t.co[to] = (3 - c.co[cpInv[to]]) % 3;
  for (let to = 0; to < 12; to++) t.eo[to] = c.eo[epInv[to]];
  return t;
}

const INVERT_POWER = [2, 1, 0];
/** The move sequence that undoes `moves`: reverse order, each power inverted. */
const invertMoves = (moves) =>
  moves.slice().reverse().map((m) => ((m / 3) | 0) * 3 + INVERT_POWER[m % 3]);

// ---------------------------------------------------------------- the search

const STAGE1_NODES = 3_000_000; // per view
const STAGE2_NODES = 12_000_000; // per deepened view
const STAGE2_VIEWS = 2; // how many of the best stage-1 views get deepened
const MAX_LENGTH = 22; // the baseline's cap; every scramble here solves well below it

/** One representative rotation per choice of vertical axis: original U, R or F becomes U. */
const AXIS_ROTATIONS = [[0, 1, 0], [1, 0, 0], [0, 0, 1]].map((target) =>
  ROTATIONS.find((m) => matApply(m, target).join() === '0,1,0'),
);

function solveCube(orig, facelets) {
  const views = [];
  for (const m of AXIS_ROTATIONS) {
    const rotated = Cube.fromFacelets(rotateString(facelets, m));
    views.push({ cube: rotated, back: (mv) => mapMovesBack(mv, m) });
    views.push({ cube: inverseCube(rotated), back: (mv) => mapMovesBack(invertMoves(mv), m) });
  }

  let best = null;
  const viewBest = new Map();
  const consider = (view, moves) => {
    if (!moves) return;
    const back = view.back(moves);
    const check = orig.clone();
    check.apply(back);
    if (!check.isSolved()) return; // never trust a view transform blindly
    const prev = viewBest.get(view);
    if (prev === undefined || back.length < prev) viewBest.set(view, back.length);
    if (!best || back.length < best.length) best = back;
  };

  for (const view of views) {
    consider(view, solve(view.cube, { maxLength: MAX_LENGTH, nodes: STAGE1_NODES, first: false }).moves);
  }

  // Deepening: re-search the views that produced the shortest solutions.
  const ranked = views
    .filter((v) => viewBest.has(v))
    .sort((a, b) => viewBest.get(a) - viewBest.get(b))
    .slice(0, STAGE2_VIEWS);
  for (const view of ranked) {
    consider(view, solve(view.cube, { maxLength: MAX_LENGTH, nodes: STAGE2_NODES, first: false }).moves);
  }

  if (!best) {
    // Fallback to the baseline's own behaviour so a valid solution is always written:
    // first solution, single view, at most 22 moves.
    const { moves } = solve(orig, { maxLength: MAX_LENGTH, first: true });
    if (moves) best = moves;
  }
  return best ?? [];
}

// ---------------------------------------------------------------- driver

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
initTables();
for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cube = Cube.fromFacelets(facelets);
  const moves = cube === null ? [] : solveCube(cube, facelets);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
