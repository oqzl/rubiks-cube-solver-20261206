// rotation utilities on facelet strings, 3D coords
export const FACES='URFDLB';
// face: normal, up, right
const DEF={
 U:{n:[0,1,0],u:[0,0,-1],r:[1,0,0]},
 R:{n:[1,0,0],u:[0,1,0],r:[0,0,-1]},
 F:{n:[0,0,1],u:[0,1,0],r:[1,0,0]},
 D:{n:[0,-1,0],u:[0,0,1],r:[1,0,0]},
 L:{n:[-1,0,0],u:[0,1,0],r:[0,0,1]},
 B:{n:[0,0,-1],u:[0,1,0],r:[-1,0,0]},
};
const pos=[]; // per facelet index: {p:[x,y,z], n:[...], face}
for(const f of FACES){
  const {n,u,r}=DEF[f];
  for(let row=0;row<3;row++) for(let col=0;col<3;col++){
    const p=[ n[0]+(col-1)*r[0]+(1-row)*u[0], n[1]+(col-1)*r[1]+(1-row)*u[1], n[2]+(col-1)*r[2]+(1-row)*u[2] ];
    pos.push({p,n,f,row,col});
  }
}
const key=(p,n)=>p.join(',')+'|'+n.join(',');
const indexOf=new Map(pos.map((x,i)=>[key(x.p,x.n),i]));
// all 24 rotation matrices: images of x,y,z axes = perm with signs, det +1
function det(m){return m[0][0]*(m[1][1]*m[2][2]-m[1][2]*m[2][1])-m[0][1]*(m[1][0]*m[2][2]-m[1][2]*m[2][0])+m[0][2]*(m[1][0]*m[2][1]-m[1][1]*m[2][0]);}
const apply=(m,v)=>[ m[0][0]*v[0]+m[0][1]*v[1]+m[0][2]*v[2], m[1][0]*v[0]+m[1][1]*v[1]+m[1][2]*v[2], m[2][0]*v[0]+m[2][1]*v[1]+m[2][2]*v[2] ];
export const ROTATIONS=[];
{
  const perms=[[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]];
  for(const perm of perms) for(let s=0;s<8;s++){
    const signs=[ (s&1)?-1:1, (s&2)?-1:1, (s&4)?-1:1 ];
    // matrix rows: image basis? Build m such that m * e_j = signs[j] * e_{perm[j]}
    const m=[[0,0,0],[0,0,0],[0,0,0]];
    for(let j=0;j<3;j++) m[perm[j]][j]=signs[j];
    if(det(m)!==1) continue;
    ROTATIONS.push(m);
  }
}
// permutation of facelet indices: rotated string S' where S'[dst]=S[src]
export function rotationPerm(m){
  const perm=new Array(54);
  for(let i=0;i<54;i++){
    const dst=indexOf.get(key(apply(m,pos[i].p), apply(m,pos[i].n)));
    perm[dst]=i;
  }
  return perm;
}
export function rotateString(s,m){ const perm=rotationPerm(m); const fm=faceMap(m); const inv={}; for(const k in fm) inv[fm[k]]=k; return perm.map(src=>inv[s[src]]).join(''); }
// face mapping: rotated-cube face with normal n' corresponds to original face with normal m^{-1} n'
export function faceMap(m){
  // inverse = transpose
  const inv=[[m[0][0],m[1][0],m[2][0]],[m[0][1],m[1][1],m[2][1]],[m[0][2],m[1][2],m[2][2]]];
  const map={}; // rotated face letter -> original face letter
  for(const f of FACES){
    const np=apply(m, DEF[f].n); // original face f goes to normal np in rotated frame
    const rf=[...FACES].find(g=>DEF[g].n.join()===np.join());
    map[rf]=f;
  }
  return map;
}
export function mapMovesBack(moves,m){
  const fm=faceMap(m);
  return moves.map(mv=>{ const face=FACES[(mv/3)|0]; const pow=mv%3; return FACES.indexOf(fm[face])*3+pow; });
}
