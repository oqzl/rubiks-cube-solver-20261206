import { Cube } from './cube.mjs';
export function inverseCube(c){
  const t=new Cube();
  const cpInv=new Array(8), epInv=new Array(12);
  for(let i=0;i<8;i++) cpInv[c.cp[i]]=i;
  for(let i=0;i<12;i++) epInv[c.ep[i]]=i;
  t.cp=cpInv; t.ep=epInv;
  for(let to=0;to<8;to++) t.co[to]=(3 - c.co[cpInv[to]])%3;
  for(let to=0;to<12;to++) t.eo[to]=c.eo[epInv[to]];
  return t;
}
export function invertMoves(moves){
  const invPow=[2,1,0];
  return moves.slice().reverse().map(m=> ((m/3)|0)*3 + invPow[m%3]);
}
