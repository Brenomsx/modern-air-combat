'use strict';
// Vector, quaternion, matrix and noise helpers. World: +x east, +y up, -z north.
const V = {
  add:(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]],
  sub:(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]],
  mul:(a,s)=>[a[0]*s,a[1]*s,a[2]*s],
  dot:(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],
  cross:(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],
  len:a=>Math.hypot(a[0],a[1],a[2]),
  norm:a=>{const l=Math.hypot(a[0],a[1],a[2])||1;return [a[0]/l,a[1]/l,a[2]/l];},
  lerp:(a,b,t)=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t]
};
const clamp=(v,a,b)=>v<a?a:v>b?b:v;
const lerp=(a,b,t)=>a+(b-a)*t;
const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t);};
const DEG=Math.PI/180;

const Q = {
  id:()=>[0,0,0,1],
  axis(ax,ang){const s=Math.sin(ang/2);return [ax[0]*s,ax[1]*s,ax[2]*s,Math.cos(ang/2)];},
  mul(a,b){return [
    a[3]*b[0]+a[0]*b[3]+a[1]*b[2]-a[2]*b[1],
    a[3]*b[1]-a[0]*b[2]+a[1]*b[3]+a[2]*b[0],
    a[3]*b[2]+a[0]*b[1]-a[1]*b[0]+a[2]*b[3],
    a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2]];},
  conj:q=>[-q[0],-q[1],-q[2],q[3]],
  norm(q){const l=Math.hypot(q[0],q[1],q[2],q[3])||1;return [q[0]/l,q[1]/l,q[2]/l,q[3]/l];},
  rot(q,v){ // rotate vector v by quaternion q
    const [x,y,z,w]=q;
    const tx=2*(y*v[2]-z*v[1]), ty=2*(z*v[0]-x*v[2]), tz=2*(x*v[1]-y*v[0]);
    return [v[0]+w*tx+y*tz-z*ty, v[1]+w*ty+z*tx-x*tz, v[2]+w*tz+x*ty-y*tx];},
  slerp(a,b,t){
    let c=a[0]*b[0]+a[1]*b[1]+a[2]*b[2]+a[3]*b[3], s=c<0?-1:1;
    c*=s;
    let k0=1-t,k1=t;
    if(c<0.9995){const th=Math.acos(c),sn=Math.sin(th);k0=Math.sin((1-t)*th)/sn;k1=Math.sin(t*th)/sn;}
    return Q.norm([a[0]*k0+b[0]*k1*s,a[1]*k0+b[1]*k1*s,a[2]*k0+b[2]*k1*s,a[3]*k0+b[3]*k1*s]);},
  // heading psi (0=north, +east), pitch theta (+up), bank phi (+right wing down)
  euler(psi,theta,phi){
    return Q.mul(Q.mul(Q.axis([0,1,0],-psi),Q.axis([1,0,0],theta)),Q.axis([0,0,1],-phi));},
  toEuler(q){
    const f=Q.rot(q,[0,0,-1]), r=Q.rot(q,[1,0,0]), u=Q.rot(q,[0,1,0]);
    return {psi:Math.atan2(f[0],-f[2]), theta:Math.asin(clamp(f[1],-1,1)), phi:Math.atan2(-r[1],u[1])};},
  // camera-style orientation: local -z points along dir
  look(dir,up){
    const z=V.norm(V.mul(dir,-1)); let x=V.cross(up,z);
    if(V.len(x)<1e-5) x=V.cross([1,0,0],z);
    x=V.norm(x); const y=V.cross(z,x);
    const m00=x[0],m01=y[0],m02=z[0],m10=x[1],m11=y[1],m12=z[1],m20=x[2],m21=y[2],m22=z[2];
    const tr=m00+m11+m22; let s;
    if(tr>0){s=Math.sqrt(tr+1)*2;return [(m21-m12)/s,(m02-m20)/s,(m10-m01)/s,s/4];}
    if(m00>m11&&m00>m22){s=Math.sqrt(1+m00-m11-m22)*2;return [s/4,(m01+m10)/s,(m02+m20)/s,(m21-m12)/s];}
    if(m11>m22){s=Math.sqrt(1+m11-m00-m22)*2;return [(m01+m10)/s,s/4,(m12+m21)/s,(m02-m20)/s];}
    s=Math.sqrt(1+m22-m00-m11)*2;return [(m02+m20)/s,(m12+m21)/s,s/4,(m10-m01)/s];}
};

const M4 = {
  compose(q,p){ // rotation then translation, column-major
    const [x,y,z,w]=q,x2=x+x,y2=y+y,z2=z+z;
    const xx=x*x2,xy=x*y2,xz=x*z2,yy=y*y2,yz=y*z2,zz=z*z2,wx=w*x2,wy=w*y2,wz=w*z2;
    return new Float32Array([1-(yy+zz),xy+wz,xz-wy,0, xy-wz,1-(xx+zz),yz+wx,0,
      xz+wy,yz-wx,1-(xx+yy),0, p[0],p[1],p[2],1]);},
  perspective(fovy,aspect,near,far){
    const f=1/Math.tan(fovy/2),nf=1/(near-far);
    return new Float32Array([f/aspect,0,0,0, 0,f,0,0, 0,0,(far+near)*nf,-1, 0,0,2*far*near*nf,0]);},
  mul(a,b){const o=new Float32Array(16);
    for(let c=0;c<4;c++)for(let r=0;r<4;r++)
      o[c*4+r]=a[r]*b[c*4]+a[4+r]*b[c*4+1]+a[8+r]*b[c*4+2]+a[12+r]*b[c*4+3];
    return o;}
};

const Noise = {
  hash(x,y){let h=Math.imul(x|0,374761393)+Math.imul(y|0,668265263);
    h=Math.imul(h^(h>>>13),1274126177);return ((h^(h>>>16))>>>0)/4294967295;},
  value(x,y){const xi=Math.floor(x),yi=Math.floor(y),xf=x-xi,yf=y-yi;
    const u=xf*xf*(3-2*xf),v=yf*yf*(3-2*yf);
    return lerp(lerp(Noise.hash(xi,yi),Noise.hash(xi+1,yi),u),lerp(Noise.hash(xi,yi+1),Noise.hash(xi+1,yi+1),u),v);},
  fbm(x,y,oct){let s=0,a=.5,f=1;for(let i=0;i<oct;i++){s+=a*Noise.value(x*f,y*f);f*=2.03;a*=.5;}return s;}
};
// Small seeded random for repeatable world layout
function rng(seed){return ()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};}
