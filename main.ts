// Rubik's Cube solver for make.fun rubiks-cube-solver-01-run-20261206 (v3).
//
// Kociemba two-phase (kit baseline engine, cube.mjs / twophase.mjs, cubejs 1.3.2-derived,
// MIT -- see LICENSE and NOTICE), driven in three deterministic stages:
//
//   A. Six views (3 axes x normal/inverse), each searched on a node budget for the
//      shortest solution it can find, then the best two views re-searched deeper.
//   B. Strong search: a total-length-ordered search (solveAtMost) that, for a target
//      length T below the stage-A incumbent, enumerates phase 1 by depth and only
//      runs phase 2 when the exact phase-2 distance fits the remaining budget. It
//      runs per view in a window around that view's incumbent phase-1 split, so the
//      budget is spent where a shorter solution can plausibly live.
//   C. Fallback to the baseline's first-solution behaviour so a valid solution is
//      always written.
//
// Deterministic: node budgets only, fixed view order, no clock or randomness.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cube, FACES, moveName } from './cube.mjs';
import { initTables, solve, solveAtMost, COORD } from './twophase.mjs';
import { ROTATIONS, rotateString, mapMovesBack } from './views.mjs';
import { inverseCube, invertMoves } from './inverse.mjs';

const STAGE1_NODES = 3_000_000;
const STAGE2_NODES = 12_000_000;
const STAGE2_VIEWS = 1;
const STRONG_PER_ATTEMPT = 60_000_000;
const STRONG_TOTAL = 120_000_000;
const STRONG_MAX_VIEWS = 2;
const MAX_LENGTH = 22;

const matApply = (m, v) => [
  m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
  m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
  m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
];

const AXIS_ROTATIONS = [[0, 1, 0], [1, 0, 0], [0, 0, 1]].map((target) =>
  ROTATIONS.find((m) => matApply(m, target).join() === '0,1,0'),
);

/** First prefix length of `moves` (on `cube`) that reaches the phase-1 subgroup. */
function splitOf(cube, moves) {
  const c = cube.clone();
  for (let i = 0; i <= moves.length; i++) {
    if (COORD.twist.get(c) === 0 && COORD.flip.get(c) === 0 && ((COORD.FRtoBR.get(c) / 24) | 0) === 0) return i;
    if (i < moves.length) c.apply([moves[i]]);
  }
  return moves.length;
}

function stageA(orig, facelets) {
  const views = [];
  for (const m of AXIS_ROTATIONS) {
    const rotated = Cube.fromFacelets(rotateString(facelets, m));
    views.push({ cube: rotated, back: (mv) => mapMovesBack(mv, m) });
    views.push({ cube: inverseCube(rotated), back: (mv) => mapMovesBack(invertMoves(mv), m) });
  }
  const st = { orig, views, best: null, viewBest: new Map(), viewSplit: new Map() };
  const consider = (view, moves) => {
    if (!moves) return;
    const back = view.back(moves);
    const check = orig.clone();
    check.apply(back);
    if (!check.isSolved()) return;
    if (st.viewBest.get(view) === undefined || back.length < st.viewBest.get(view)) {
      st.viewBest.set(view, back.length);
      st.viewSplit.set(view, splitOf(view.cube, moves));
    }
    if (!st.best || back.length < st.best.length) st.best = back;
  };
  for (const view of views) {
    consider(view, solve(view.cube, { maxLength: MAX_LENGTH, nodes: STAGE1_NODES, first: false }).moves);
  }
  const ranked = views
    .filter((v) => st.viewBest.has(v))
    .sort((a, b) => st.viewBest.get(a) - st.viewBest.get(b))
    .slice(0, STAGE2_VIEWS);
  for (const view of ranked) {
    consider(view, solve(view.cube, { maxLength: MAX_LENGTH, nodes: STAGE2_NODES, first: false }).moves);
  }
  st.consider = consider;
  return st;
}

// Strong stage for one cube at target length T. Returns whether it improved.
function strongAttempt(st, T, budget) {
  let left = budget;
  const ordered = [...st.views].sort((a, b) => (st.viewBest.get(a) ?? 99) - (st.viewBest.get(b) ?? 99));
  let tried = 0;
  for (const view of ordered) {
    if (left <= 0 || tried >= STRONG_MAX_VIEWS) break;
    const d1v = st.viewSplit.get(view) ?? 11;
    const r = solveAtMost(view.cube, T, Math.min(STRONG_PER_ATTEMPT, left), false, Math.max(0, d1v - 4), d1v + 5);
    left -= r.nodes;
    tried++;
    if (r.moves) {
      st.consider(view, r.moves);
      return { improved: true, spent: budget - left };
    }
  }
  return { improved: false, spent: budget - left };
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
initTables();
const ids = readdirSync(I).sort();
const states = ids.map((id) => {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cube = Cube.fromFacelets(facelets);
  return { id, st: cube === null ? null : stageA(cube, facelets) };
});

// Write each cube's output as soon as stage A finishes, so a time limit cut
// during the strong pass still leaves valid solutions for every cube.
function writeOut(id, moves) {
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
for (const { id, st } of states) {
  let moves = st?.best ?? [];
  if (!moves.length && st) {
    const { moves: fb } = solve(st.orig, { maxLength: MAX_LENGTH, first: true });
    if (fb) moves = fb;
  }
  if (st) st.best = moves;
  writeOut(id, moves);
}

// Strong pass: T = best-1 for every cube, longest incumbents first. Any
// improvement is written out immediately.
let strongLeft = STRONG_TOTAL;
for (const { id, st } of [...states].sort((a, b) => (b.st?.best?.length ?? 0) - (a.st?.best?.length ?? 0))) {
  if (!st || !st.best || strongLeft <= 0) continue;
  const before = st.best.length;
  const r = strongAttempt(st, st.best.length - 1, strongLeft);
  strongLeft -= r.spent;
  if (r.improved && st.best.length < before) writeOut(id, st.best);
}
