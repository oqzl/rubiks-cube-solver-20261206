// WASM search core: the same two-phase search as twophase.mjs (verified to
// produce identical moves and identical node counts), compiled from C.
// Tables are built by twophase.mjs's initTables() and copied into the module.
import { readFileSync } from 'node:fs';
import { initTables, T, COORD } from './twophase.mjs';

const cornerParity = (cube) => {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cube.cp[j] > cube.cp[i]) s++;
  return s % 2;
};

let W = null;
export function initWasm() {
  initTables();
  const bytes = readFileSync(new URL('./solver.wasm', import.meta.url));
  const inst = new WebAssembly.Instance(new WebAssembly.Module(bytes), {});
  const e = inst.exports;
  const mem = e.memory;
  const put32 = (ptrFn, arr) => new Int32Array(mem.buffer, ptrFn(), arr.length).set(arr);
  const put8 = (ptrFn, arr) => new Uint8Array(mem.buffer, ptrFn(), arr.length).set(arr);
  put32(e.ptr_tw, T.twist); put32(e.ptr_fl, T.flip); put32(e.ptr_fr, T.FRtoBR);
  put32(e.ptr_ud, T.URFtoDLF); put32(e.ptr_u2df, T.URtoDF); put32(e.ptr_uul, T.URtoUL);
  put32(e.ptr_ubd, T.UBtoDF); put32(e.ptr_merge, T.merge);
  put8(e.ptr_stw, T.sliceTwist); put8(e.ptr_sfl, T.sliceFlip); put8(e.ptr_tfl, T.twistFlip);
  put8(e.ptr_surf, T.sliceURFtoDLFParity); put8(e.ptr_sur, T.sliceURtoDFParity);
  W = e;
  return e;
}

const coordsOf = (cube) => [
  COORD.flip.get(cube), COORD.twist.get(cube), COORD.FRtoBR.get(cube),
  COORD.URFtoDLF.get(cube), COORD.URtoUL.get(cube), COORD.UBtoDF.get(cube), cornerParity(cube),
];
const readOut = (len) => Array.from(new Int32Array(W.memory.buffer, W.out_ptr(), len));

export function solveAtMostW(cube, limit, nodes, d1Min = 0, d1Max = 99) {
  const [flip, twist, frtobr, urftodlf, urtoul, ubtodf, parity] = coordsOf(cube);
  const len = W.solve_at_most(flip, twist, frtobr, urftodlf, urtoul, ubtodf, parity, limit, nodes, d1Min, d1Max);
  return { moves: len >= 0 ? readOut(len) : null, nodes: Number(W.last_nodes()), exhausted: len < 0 && W.was_stopped() === 0 };
}

export function solveW(cube, { maxLength = 22, nodes = 1000000000, first = false } = {}) {
  const [flip, twist, frtobr, urftodlf, urtoul, ubtodf, parity] = coordsOf(cube);
  const len = W.solve(flip, twist, frtobr, urftodlf, urtoul, ubtodf, parity, maxLength, nodes, first ? 1 : 0);
  return { moves: len >= 0 ? readOut(len) : null, nodes: Number(W.last_nodes()) };
}
