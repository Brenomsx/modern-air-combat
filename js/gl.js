'use strict';
// Minimal WebGL1 renderer: lit geometry, sky, ocean, billboards, textured panels.
const VS_LIT=`
attribute vec3 aPos;attribute vec3 aNrm;attribute vec3 aCol;attribute vec2 aMat;
uniform mat4 uVP;uniform mat4 uModel;uniform float uWarp;
// The crumple seed is deliberately a vertex-only uniform (uWarpSeed), NOT
// shared with FS_LIT's uCharSeed. A uniform declared in both stages must
// have identical type AND precision to link, and some Android drivers
// (Adreno on the Galaxy S20 FE) reject the program even when the vertex
// declaration is explicitly mediump to match the fragment default,
// because mediump in the vertex stage is implemented at highp there.
// Keeping separate names per stage removes the whole failure class on
// every driver; both are fed the same per-part seed from JS.
uniform float uWarpSeed;
varying vec3 vN;varying vec3 vC;varying vec2 vM;varying vec3 vRel;varying vec3 vLocal;
void main(){
  // Progressive crumple: vertices dent along their normal by a part-local
  // pattern. uWarp is 0 for intact parts and all terrain, so the common
  // case is bit-identical; marks (vLocal) stay welded to the surface.
  vec3 lp=aPos+aNrm*uWarp*sin(aPos.z*2.1+uWarpSeed*3.0)*sin(aPos.x*1.7+aPos.y*2.3+uWarpSeed);
  vec4 w=uModel*vec4(lp,1.0);
  vN=(uModel*vec4(aNrm,0.0)).xyz;vC=aCol;vM=aMat;vRel=w.xyz;
  // aPos is already part-local (MeshBuilder subtracts the pivot), so damage
  // marks computed from vLocal stay welded to the surface in flight.
  vLocal=aPos;
  gl_Position=uVP*w;
}`;
const COMMON=`
precision mediump float;
uniform vec3 uSun;uniform vec3 uSunCol;uniform vec3 uSkyCol;uniform vec3 uFogCol;uniform vec3 uGroundCol;
uniform float uFogDen;
#ifdef GL_FRAGMENT_PRECISION_HIGH
uniform highp vec3 uCam;
#else
uniform mediump vec3 uCam;
#endif
vec3 applyFog(vec3 c,vec3 rel){
  float d=length(rel);
  float h=max(0.0,(uCam.y+uCam.y+rel.y)*0.5);
  float f=1.0-exp(-d*uFogDen*exp(-h/3200.0));
  vec3 dir=rel/max(d,0.001);
  float s=pow(max(dot(dir,uSun),0.0),8.0);
  return mix(c,uFogCol+uSunCol*s*0.25,clamp(f,0.0,1.0));
}`;
const FS_LIT=COMMON+`
varying vec3 vN;varying vec3 vC;varying vec2 vM;varying vec3 vRel;varying vec3 vLocal;
uniform float uChar;uniform float uCharSeed;uniform float uAlpha;uniform vec3 uTint;uniform float uDetail;uniform float uFog;uniform float uFlat;
uniform float uPanel;uniform float uCamo;uniform vec3 uCamoCol;uniform vec3 uFlashPos;uniform vec3 uFlashCol;
float hash(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
float vnoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
void main(){
  if(uFlat>0.5){gl_FragColor=vec4(0.02,0.03,0.05,uAlpha);return;}
  vec3 n=normalize(vN);
  vec3 base=vC*uTint;
  if(uDetail>0.5){
    vec2 wp=mod(vRel.xz+uCam.xz+vec2(1937.0),4096.0);
    float d=length(vRel);
    float k=clamp(1.0-d/2500.0,0.0,1.0);
    float strata=sin((uCam.y+vRel.y)*0.045+vnoise(wp*0.031)*3.0)*0.5+0.5;
    base*=1.0+(vnoise(wp*0.25)-0.5)*0.28*k+(strata-0.5)*0.13;
  }
  // Skyline materiais: camuflagem real (ruído de limiar 2 tons em espaço
  // local) e panel lines procedurais com fade por distância. Tint não
  // tinge emissivo/metal (vM), preservando luzes e assinatura inimiga.
  if(uCamo>0.001){
    float cn=vnoise(vec2(vLocal.x*0.55+vLocal.z*0.35,vLocal.y*0.8-vLocal.z*0.5));
    float cm=smoothstep(0.46,0.54,cn)*uCamo*(1.0-vM.y)*(1.0-vM.x*0.7);
    base=mix(base,uCamoCol,cm);
  }
  if(uPanel>0.5){
    float pd=length(vRel);
    float pf=clamp(1.0-pd/260.0,0.0,1.0);
    if(pf>0.01){
      vec2 pp=vec2(vLocal.x+vLocal.y,vLocal.z)*2.4;
      vec2 gg=abs(fract(pp)-0.5);
      float line=smoothstep(0.46,0.5,max(gg.x,gg.y));
      base*=1.0-line*0.16*pf;
    }
  }
  float ndl=max(dot(n,uSun),0.0);
  vec3 amb=mix(uGroundCol,uSkyCol,n.y*0.5+0.5);
  vec3 c=base*(amb+uSunCol*ndl);
  vec3 v=-normalize(vRel);
  vec3 h=normalize(uSun+v);
  c+=uSunCol*pow(max(dot(n,h),0.0),40.0)*vM.x;
  c+=uSkyCol*pow(1.0-max(dot(n,v),0.0),4.0)*vM.x*0.6;
  c=mix(c,vC,vM.y);
  // Flash pontual único de explosão (~0,25 s, gate por uniform zerado).
  if(dot(uFlashCol,uFlashCol)>0.001){
    vec3 fd=uFlashPos-vRel;float fdist=length(fd);
    c+=base*uFlashCol*max(dot(n,fd/max(fdist,0.001)),0.0)*clamp(1.0-fdist/900.0,0.0,1.0);
  }
  // Cycle 3-2 stage B: localised damage in part-local space (never camera
  // space, so marks cannot slide). uChar is 0 while health > 0.8 and caps
  // at 0.85; a moving threshold over local noise makes coverage grow with
  // damage instead of a uniform veil. Longitudinal stretch (low z
  // frequency) suggests soot streaking along the airflow. The uniform
  // branch means undamaged aircraft and all terrain pay no noise at all.
  if(uChar>0.001){
    vec2 lp=vec2(vLocal.x*1.4+vLocal.y*0.9,vLocal.z*0.55)+vec2(uCharSeed,uCharSeed*0.63);
    float n=vnoise(lp);
    float t=0.98-uChar*1.28;
    float soot=smoothstep(t,t+0.18,n);
    c=mix(c,vec3(0.03,0.025,0.02),soot*clamp(0.35+uChar,0.0,0.85));
    // Exposed-metal scratches only from critical (health < 0.45, i.e.
    // uChar > 0.385), full strength at the failed threshold.
    float scratchAmt=clamp((uChar-0.385)/0.33,0.0,1.0);
    if(scratchAmt>0.001){
      vec2 sp=vec2((vLocal.x+vLocal.y*1.3)*9.0,vLocal.z*1.8)+vec2(uCharSeed*1.7,uCharSeed);
      float scratch=smoothstep(0.78,0.92,vnoise(sp))*scratchAmt*(0.3+0.7*soot);
      c=mix(c,vec3(0.55,0.56,0.58),scratch*0.35);
    }
  }
  if(uFog>0.5)c=applyFog(c,vRel);
  gl_FragColor=vec4(c,uAlpha);
}`;
const VS_SKY=`attribute vec2 aPos;uniform vec3 uR;uniform vec3 uU;uniform vec3 uF;uniform vec2 uTan;
varying vec3 vDir;void main(){vDir=uF+uR*aPos.x*uTan.x+uU*aPos.y*uTan.y;gl_Position=vec4(aPos,0.9999,1.0);}`;
const FS_SKY=COMMON+`
varying vec3 vDir;uniform vec3 uZenith;uniform float uTime;
uniform float uCloudCover;uniform vec3 uCloudTint;uniform float uStarAmt;uniform float uFlash;
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float vnoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
void main(){
  vec3 d=normalize(vDir);
  float up=max(d.y,0.0);
  float high=clamp(uCam.y/12000.0,0.0,1.0);
  vec3 zen=uZenith*(1.0-0.45*high);
  // Skyline: céu em 3 paradas (horizonte / banda média / zênite) com halo
  // de umidade no horizonte — profundidade sem nenhum draw novo.
  vec3 mid=mix(uFogCol,zen,0.55);
  vec3 c=mix(uFogCol,mid,smoothstep(0.0,0.18,up));
  c=mix(c,zen,pow(smoothstep(0.1,0.85,up),0.8-0.25*high));
  c+=uFogCol*pow(1.0-up,6.0)*0.18;
  float s=max(dot(d,uSun),0.0);
  float cover=clamp(uCloudCover,0.0,1.0);
  // Disco solar de borda suave; cobertura fecha o céu e esconde o disco.
  c+=uSunCol*(smoothstep(0.9993,0.99975,s)*2.6*(1.0-cover)
    +pow(s,60.0)*0.25*(1.0-cover*0.8)+pow(s,6.0)*0.12);
  // Lua oposta ao sol + estrelas com fade (só preset noturno/crepúsculo).
  if(uStarAmt>0.01){
    float moon=smoothstep(0.99955,0.99985,max(dot(d,-uSun),0.0));
    c+=vec3(0.85,0.9,1.0)*moon*0.9*uStarAmt;
    vec2 sp=d.xz/(abs(d.y)+0.35)*60.0;
    float star=step(0.997,hash(floor(sp)))*uStarAmt*smoothstep(0.05,0.4,up)*(1.0-cover);
    c+=vec3(star);
  }
  if(d.y>0.015){
    // Cirrus em duas camadas com parallax; cor derivada do ambiente
    // (uCloudTint) — mata o branco fixo à noite e no golden hour.
    vec2 p1=d.xz/(d.y+0.08)*2.2+uCam.xz*0.00006+vec2(uTime*0.002,0.0);
    float n1=vnoise(p1*vec2(1.0,3.0))*0.6+vnoise(p1*vec2(2.7,7.0))*0.4;
    float a1=smoothstep(0.62-cover*0.35,0.92,n1)*(0.25+cover*0.55);
    vec2 p2=d.xz/(d.y+0.22)*1.1+uCam.xz*0.00003+vec2(uTime*0.001,0.37);
    float n2=vnoise(p2*vec2(0.7,2.0));
    float a2=smoothstep(0.55-cover*0.3,0.95,n2)*(0.15+cover*0.5);
    float horizonFade=smoothstep(0.015,0.2,d.y);
    c=mix(c,uCloudTint*1.02,clamp(a1,0.0,1.0)*horizonFade);
    c=mix(c,uCloudTint*0.92,clamp(a2,0.0,1.0)*horizonFade);
  }
  c+=vec3(0.75,0.82,1.0)*uFlash*(0.35+0.65*cover);
  gl_FragColor=vec4(c,1.0);
}`;
const VS_SEA=`attribute vec3 aPos;uniform mat4 uVP;uniform mat4 uModel;varying vec3 vRel;
void main(){vec4 w=uModel*vec4(aPos,1.0);vRel=w.xyz;gl_Position=uVP*w;}`;
const FS_SEA=COMMON+`
varying vec3 vRel;uniform float uTime;uniform vec3 uZenith;uniform float uDetail;
void main(){
  float d=length(vRel);
  vec2 p=mod(vRel.xz+uCam.xz,6283.185);
  float k=clamp(1.0-d/9000.0,0.0,1.0)*uDetail;
  vec2 g=vec2(0.0);
  g+=vec2(0.9,0.4)*cos(dot(p,vec2(0.09,0.04))+uTime*1.1);
  g+=vec2(-0.3,0.95)*cos(dot(p,vec2(-0.063,0.19))+uTime*1.7)*0.7;
  g+=vec2(0.7,-0.7)*cos(dot(p,vec2(0.41,-0.37))+uTime*2.6)*0.45;
  vec3 n=normalize(vec3(-g.x*0.07*k,1.0,-g.y*0.07*k));
  vec3 v=-vRel/d;
  float fr=0.03+0.97*pow(1.0-max(dot(n,v),0.0),5.0);
  vec3 r=reflect(-v,n);
  vec3 sky=mix(uFogCol,uZenith,pow(max(r.y,0.0),0.5));
  vec3 c=mix(vec3(0.015,0.085,0.13)*(uSunCol*0.6+uSkyCol),sky,fr);
  c+=uSunCol*pow(max(dot(r,uSun),0.0),220.0)*1.6;
  gl_FragColor=vec4(applyFog(c,vRel),1.0);
}`;
const VS_BILL=`attribute vec3 aPos;attribute vec2 aUV;attribute vec4 aCol;uniform mat4 uVP;
varying vec2 vUV;varying vec4 vCol;varying vec3 vRel;
void main(){vUV=aUV;vCol=aCol;vRel=aPos;gl_Position=uVP*vec4(aPos,1.0);}`;
const FS_BILL=COMMON+`
varying vec2 vUV;varying vec4 vCol;varying vec3 vRel;uniform sampler2D uTex;uniform float uFog;uniform float uBillShade;
void main(){
  float a=texture2D(uTex,vUV).a*vCol.a;
  if(a<0.004)discard;
  // Pseudo-volumetria barata: base escura, topo claro (gradiente vertical
  // do bill) — só para nuvens (uBillShade), partículas ficam intactas.
  vec3 c=vCol.rgb*(1.0-uBillShade*0.45+uBillShade*vUV.y*0.75);
  if(uFog>0.5)c=applyFog(c,vRel*0.7);
  gl_FragColor=vec4(c,a);
}`;
const VS_TEX=`attribute vec3 aPos;attribute vec2 aUV;uniform mat4 uVP;uniform mat4 uModel;varying vec2 vUV;
void main(){vUV=aUV;gl_Position=uVP*uModel*vec4(aPos,1.0);}`;
const FS_TEX=`precision mediump float;varying vec2 vUV;uniform sampler2D uTex;
void main(){gl_FragColor=texture2D(uTex,vUV);}`;

// Collects triangles: position, normal, colour, (gloss, emissive)
class MeshBuilder{
  constructor(offset){this.d=[];this.off=offset||[0,0,0];}
  vert(p,n,c,m){const o=this.off;this.d.push(p[0]-o[0],p[1]-o[1],p[2]-o[2],n[0],n[1],n[2],c[0],c[1],c[2],m[0],m[1]);}
  tri(a,b,c,col,mat=[0,0],hint){
    let n=V.norm(V.cross(V.sub(b,a),V.sub(c,a)));
    if(hint&&V.dot(n,hint)<0)n=V.mul(n,-1);
    this.vert(a,n,col,mat);this.vert(b,n,col,mat);this.vert(c,n,col,mat);
  }
  quad(a,b,c,d,col,mat,hint){this.tri(a,b,c,col,mat,hint);this.tri(a,c,d,col,mat,hint);}
  // box with optional rotation quaternion about its centre
  box(c,s,col,mat,q){
    const P=(x,y,z)=>{let v=[x*s[0]/2,y*s[1]/2,z*s[2]/2];if(q)v=Q.rot(q,v);return V.add(c,v);};
    const faces=[[[1,0,0],[1,-1,-1],[1,1,-1],[1,1,1],[1,-1,1]],[[-1,0,0],[-1,-1,-1],[-1,1,-1],[-1,1,1],[-1,-1,1]],
      [[0,1,0],[-1,1,-1],[1,1,-1],[1,1,1],[-1,1,1]],[[0,-1,0],[-1,-1,-1],[1,-1,-1],[1,-1,1],[-1,-1,1]],
      [[0,0,1],[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]],[[0,0,-1],[-1,-1,-1],[1,-1,-1],[1,1,-1],[-1,1,-1]]];
    for(const f of faces){const n=q?Q.rot(q,f[0]):f[0];
      this.quad(P(...f[1]),P(...f[2]),P(...f[3]),P(...f[4]),col,mat,n);}
  }
  // Smooth-shaded skin over a list of rings (arrays of equal point count)
  loft(rings,colFn,mat,closeEnds){
    const n=rings[0].length, cen=rings.map(r=>V.mul(r.reduce((a,p)=>V.add(a,p),[0,0,0]),1/r.length));
    const nrm=rings.map((r,i)=>r.map((p,j)=>{
      const along=V.sub(rings[Math.min(i+1,rings.length-1)][j],rings[Math.max(i-1,0)][j]);
      const round=V.sub(r[(j+1)%n],r[(j+n-1)%n]);
      let m=V.norm(V.cross(round,along));
      const out=V.sub(p,cen[i]);
      if(V.len(m)<0.5)m=V.norm(out);
      if(V.dot(m,out)<0)m=V.mul(m,-1);
      return m;}));
    for(let i=0;i<rings.length-1;i++)for(let j=0;j<n;j++){
      const k=(j+1)%n,c=colFn(i,j);
      const A=[rings[i][j],nrm[i][j]],B=[rings[i+1][j],nrm[i+1][j]],C=[rings[i+1][k],nrm[i+1][k]],D=[rings[i][k],nrm[i][k]];
      for(const v of [A,B,C,A,C,D])this.vert(v[0],v[1],c,mat);
    }
    if(closeEnds)for(const [i,dir] of [[0,-1],[rings.length-1,1]]){
      const axis=V.norm(V.sub(cen[i],cen[i-dir]));
      for(let j=0;j<n;j++)this.tri(cen[i],rings[i][j],rings[i][(j+1)%n],colFn(Math.min(i,rings.length-2),j),mat,axis);
    }
  }
  cylinder(p0,p1,r0,r1,seg,col,mat,caps=true){
    const axis=V.norm(V.sub(p1,p0));
    const a=V.norm(V.cross(axis,Math.abs(axis[1])<0.9?[0,1,0]:[1,0,0])),b=V.cross(axis,a);
    const ring=(p,r)=>Array.from({length:seg},(_,i)=>{const t=i/seg*Math.PI*2;
      return V.add(p,V.add(V.mul(a,Math.cos(t)*r),V.mul(b,Math.sin(t)*r)));});
    this.loft([ring(p0,r0),ring(p1,r1)],()=>col,mat,caps);
  }
}

class Renderer{
  constructor(canvas,antialias){
    const gl=canvas.getContext('webgl',{antialias,alpha:false,stencil:true,powerPreference:'high-performance'});
    if(!gl)throw new Error('WebGL indisponível neste navegador.');
    this.gl=gl;this.canvas=canvas;this.maxAttribs=gl.getParameter(gl.MAX_VERTEX_ATTRIBS)||4;
    this.lit=this.program('lit',VS_LIT,FS_LIT);this.sky=this.program('sky',VS_SKY,FS_SKY);this.sea=this.program('sea',VS_SEA,FS_SEA);
    this.bill=this.program('bill',VS_BILL,FS_BILL);this.tex=this.program('tex',VS_TEX,FS_TEX);
    this.skyBuf=this.buffer(new Float32Array([-1,-1,1,-1,1,1,-1,-1,1,1,-1,1]));
    const s=90000,ring=[];
    for(let i=0;i<32;i++){const a=i/32*6.2831853,b=(i+1)/32*6.2831853;
      ring.push(0,0,0,Math.cos(a)*s,0,Math.sin(a)*s,Math.cos(b)*s,0,Math.sin(b)*s);}
    this.seaBuf=this.buffer(new Float32Array(ring));this.seaCount=ring.length/3;
    this.billData=new Float32Array(9*6*2600);this.billBuf=gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER,this.billBuf);
    gl.bufferData(gl.ARRAY_BUFFER,this.billData.byteLength,gl.DYNAMIC_DRAW);
    // Skyline contadores de medição (overlay ?perf=1 e benchmark A/B).
    this.stats={draws:0,tris:0,bills:0,frameDraws:0,frameTris:0,frameBills:0,
      _d:0,_t:0,_b:0};
    this.puff=this.makePuff();
  }
  program(name,vs,fs){
    const gl=this.gl,p=gl.createProgram();
    for(const [type,src] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){
      const s=gl.createShader(type);gl.shaderSource(s,src);gl.compileShader(s);
      if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error('Shader['+name+'/'+(type===gl.VERTEX_SHADER?'vértice':'fragmento')+']: '+gl.getShaderInfoLog(s));
      gl.attachShader(p,s);
    }
    gl.linkProgram(p);
    if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw new Error('Ligação do shader ['+name+']: '+gl.getProgramInfoLog(p));
    const u={},a={};
    for(let i=0;i<gl.getProgramParameter(p,gl.ACTIVE_UNIFORMS);i++){const n=gl.getActiveUniform(p,i).name;u[n]=gl.getUniformLocation(p,n);}
    for(let i=0;i<gl.getProgramParameter(p,gl.ACTIVE_ATTRIBUTES);i++){const n=gl.getActiveAttrib(p,i).name;a[n]=gl.getAttribLocation(p,n);}
    return {p,u,a};
  }
  buffer(data){const gl=this.gl,b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW);return b;}
  mesh(mb){return {buf:this.buffer(new Float32Array(mb.d)),count:mb.d.length/11};}
  use(prog){
    const gl=this.gl;gl.useProgram(prog.p);
    for(let i=0;i<this.maxAttribs;i++)gl.disableVertexAttribArray(i);
    for(const k in prog.a)gl.enableVertexAttribArray(prog.a[k]);
  }
  attr(prog,name,size,stride,off){if(name in prog.a)this.gl.vertexAttribPointer(prog.a[name],size,this.gl.FLOAT,false,stride*4,off*4);}
  env(prog,e,cam){
    const gl=this.gl,u=prog.u;
    const set=(n,v)=>{if(u[n])gl.uniform3fv(u[n],v);};
    set('uSun',e.sun);set('uSunCol',e.sunCol);set('uSkyCol',e.sky);set('uFogCol',e.fog);set('uGroundCol',e.ground);
    set('uZenith',e.zenith);set('uCam',cam);
    set('uCloudTint',e.cloudTint||[1,0.99,0.97]);
    if(u.uFogDen)gl.uniform1f(u.uFogDen,e.fogDen);
    if(u.uCloudCover)gl.uniform1f(u.uCloudCover,e.cloudCover==null?0.4:e.cloudCover);
    if(u.uStarAmt)gl.uniform1f(u.uStarAmt,e.starAmt||0);
    if(u.uFlash)gl.uniform1f(u.uFlash,e.flash||0);
  }
  _count(tris,bills){
    const s=this.stats;s.draws++;s.tris+=tris;s.bills+=bills||0;
    s._d++;s._t+=tris;s._b+=bills||0;
  }
  // Fecha os contadores do frame anterior (chamado no drawSky, 1x/frame).
  _closeFrame(){
    const s=this.stats;
    s.frameDraws=s._d;s.frameTris=s._t;s.frameBills=s._b;
    s._d=0;s._t=0;s._b=0;
  }
  beginLit(e,cam,vp){
    const gl=this.gl,p=this.lit;this.use(p);this.env(p,e,cam);
    gl.uniformMatrix4fv(p.u.uVP,false,vp);
    gl.uniform1f(p.u.uChar,0);gl.uniform1f(p.u.uCharSeed,0);if(p.u.uWarpSeed)gl.uniform1f(p.u.uWarpSeed,0);if(p.u.uWarp)gl.uniform1f(p.u.uWarp,0);gl.uniform1f(p.u.uAlpha,1);if(p.u.uTint)gl.uniform3f(p.u.uTint,1,1,1);gl.uniform1f(p.u.uDetail,0);gl.uniform1f(p.u.uFog,1);gl.uniform1f(p.u.uFlat,0);
    if(p.u.uPanel)gl.uniform1f(p.u.uPanel,0);
    if(p.u.uCamo)gl.uniform1f(p.u.uCamo,0);
    if(p.u.uFlashCol)gl.uniform3f(p.u.uFlashCol,0,0,0);
  }
  draw(mesh,model){
    const gl=this.gl,p=this.lit;
    gl.bindBuffer(gl.ARRAY_BUFFER,mesh.buf);
    this.attr(p,'aPos',3,11,0);this.attr(p,'aNrm',3,11,3);this.attr(p,'aCol',3,11,6);this.attr(p,'aMat',2,11,9);
    gl.uniformMatrix4fv(p.u.uModel,false,model);
    // CULL_FACE seletivo, nunca global: box/loft têm winding misto
    // (validado headless: metade dos tris oposta à normal), então só
    // meshes com winding comprovado (superfície do terreno, CW de cima)
    // ligam culling, e o estado é restaurado em seguida.
    if(mesh.cull){
      gl.enable(gl.CULL_FACE);gl.frontFace(mesh.cull==='cw'?gl.CW:gl.CCW);
      gl.drawArrays(gl.TRIANGLES,0,mesh.count);
      gl.disable(gl.CULL_FACE);gl.frontFace(gl.CCW);
    }else gl.drawArrays(gl.TRIANGLES,0,mesh.count);
    this._count(mesh.count/3,0);
  }
  drawSky(e,cam,basis,tan,time){
    const gl=this.gl,p=this.sky;this.use(p);this.env(p,e,cam);
    gl.uniform3fv(p.u.uR,basis.r);gl.uniform3fv(p.u.uU,basis.u);gl.uniform3fv(p.u.uF,basis.f);
    gl.uniform2fv(p.u.uTan,tan);if(p.u.uTime)gl.uniform1f(p.u.uTime,time);
    gl.bindBuffer(gl.ARRAY_BUFFER,this.skyBuf);this.attr(p,'aPos',2,2,0);
    gl.depthMask(false);gl.drawArrays(gl.TRIANGLES,0,6);gl.depthMask(true);
    this._count(2,0);this._closeFrame();
  }
  drawSea(e,cam,vp,time,detail){
    const gl=this.gl,p=this.sea;this.use(p);this.env(p,e,cam);
    gl.uniformMatrix4fv(p.u.uVP,false,vp);
    gl.uniformMatrix4fv(p.u.uModel,false,M4.compose(Q.id(),[0,-cam[1],0]));
    gl.uniform1f(p.u.uTime,time);gl.uniform1f(p.u.uDetail,detail);
    gl.bindBuffer(gl.ARRAY_BUFFER,this.seaBuf);this.attr(p,'aPos',3,3,0);
    gl.drawArrays(gl.TRIANGLES,0,this.seaCount);this._count(this.seaCount/3,0);
  }
  makePuff(){
    // Atlas 2x2 (Skyline): 0 soft, 1 fumaça irregular, 2 faísca, 3 anel de
    // onda de choque — mesmo draw, UV por bill via b.kind, com mipmap.
    const c=document.createElement('canvas');c.width=c.height=128;const g=c.getContext('2d');
    const r=rng(5);
    const puff=(ox,oy,n,spread,alpha)=>{
      for(let i=0;i<n;i++){const a=r()*6.28,d=r()*spread,x=ox+32+Math.cos(a)*d,y=oy+32+Math.sin(a)*d,s=6+r()*10;
        const gr=g.createRadialGradient(x,y,0,x,y,s);
        gr.addColorStop(0,'rgba(255,255,255,'+alpha+')');gr.addColorStop(1,'rgba(255,255,255,0)');
        g.fillStyle=gr;g.fillRect(ox,oy,64,64);}};
    puff(0,0,26,16,.38);            // soft (nuvem/vapor/fumaça clara)
    puff(64,0,34,22,.3);            // fumaça irregular
    {const gr=g.createRadialGradient(32,96,0,32,96,14); // faísca
     gr.addColorStop(0,'rgba(255,255,255,1)');gr.addColorStop(0.35,'rgba(255,255,255,.55)');
     gr.addColorStop(1,'rgba(255,255,255,0)');g.fillStyle=gr;g.fillRect(0,64,64,64);}
    {const gr=g.createRadialGradient(96,96,10,96,96,30); // anel
     gr.addColorStop(0,'rgba(255,255,255,0)');gr.addColorStop(0.72,'rgba(255,255,255,.5)');
     gr.addColorStop(0.85,'rgba(255,255,255,.12)');gr.addColorStop(1,'rgba(255,255,255,0)');
     g.fillStyle=gr;g.fillRect(64,64,64,64);}
    const t=this.texture(c);
    const gl=this.gl;
    gl.bindTexture(gl.TEXTURE_2D,t);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
    return t;
  }
  texture(src,existing){
    const gl=this.gl,t=existing||gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,t);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,src);
    if(!existing){for(const [k,v] of [[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D,k,v);}
    return t;
  }
  // list: {p:[x,y,z] camera-relative, s:size, c:[r,g,b,a]}
  drawBills(list,e,cam,vp,basis,additive,fog){
    if(!list.length)return;
    const gl=this.gl,p=this.bill,d=this.billData;let o=0;
    const corners=Renderer._corners;
    for(const b of list){
      if(o+54>d.length)break;
      const kind=b.kind||0,uo=(kind%2)*0.5,vo=kind<2?0:0.5;
      for(const k of corners){
        for(let i=0;i<3;i++)d[o++]=b.p[i]+(basis.r[i]*k[0]+basis.u[i]*k[1]*(b.flat||1))*b.s;
        d[o++]=uo+k[2]*0.5;d[o++]=vo+k[3]*0.5;
        d[o++]=b.c[0];d[o++]=b.c[1];d[o++]=b.c[2];d[o++]=b.c[3];
      }
    }
    this.use(p);this.env(p,e,cam);
    gl.uniformMatrix4fv(p.u.uVP,false,vp);gl.uniform1f(p.u.uFog,fog?1:0);
    gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,this.puff);
    gl.bindBuffer(gl.ARRAY_BUFFER,this.billBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER,0,d.subarray(0,o));
    if(p.u.uBillShade)gl.uniform1f(p.u.uBillShade,this.billShade||0);
    this.attr(p,'aPos',3,9,0);this.attr(p,'aUV',2,9,3);this.attr(p,'aCol',4,9,5);
    gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,additive?gl.ONE:gl.ONE_MINUS_SRC_ALPHA);gl.depthMask(false);
    gl.drawArrays(gl.TRIANGLES,0,o/9);
    gl.depthMask(true);gl.disable(gl.BLEND);
    this._count(o/27,o/54);
  }
}
Renderer._corners=[[-1,-1,0,0],[1,-1,1,0],[1,1,1,1],[-1,-1,0,0],[1,1,1,1],[-1,1,0,1]];
