'use strict';
// Aircraft definitions (all physical values are tunable) and procedural airframes.
// Body frame: +x right wing, +y up, -z nose. Units: metres, kg, newtons.
// Approximate body-axis moments of inertia (kg·m²). Used to scale angular
// acceleration so heavier airframes feel slower to roll/pitch/yaw.
// Engine layout: twin aircraft track independent left/right engine health and
// produce yaw from differential thrust via engineOffset (metres, body +x).
const AIRCRAFT={
  kestrel:{
    name:'AV-16 KESTREL',role:'Multimissão monomotor',blurb:'Leve, ágil e rola rápido. Perdoa na pista.',
    mass:11800,wingArea:28,thrustDry:76000,thrustAB:127000,
    cl0:0.08,clAlpha:4.0,alphaStall:26*DEG,alphaLimit:22*DEG,cd0:0.022,inducedK:0.12,
    maxG:9.5,minG:-3.5,rollRate:4.6,pitchRate:1.3,yawRate:0.62,rollTau:0.15,pitchTau:0.19,
    // Relative inertia factors (1.0 = baseline fighter). Lower = snappier.
    Iroll:0.78,Ipitch:0.85,Iyaw:0.90,
    gearHeight:2.05,twin:false,engines:1,engineOffset:0,eye:[0,1.18,-3.7],
    // Operação Final personality: snappy spool, generous low-speed alpha,
    // thrust fades faster with altitude, fewer countermeasures.
    spoolMul:0.82,altFade:0.8,lowSpeed:1.12,flares:18,
    paint:[0.43,0.47,0.52],paint2:[0.33,0.37,0.42],
    stats:{Velocidade:82,Agilidade:92,Estabilidade:66}
  },
  vanta:{
    name:'AV-31 VANTA',role:'Superioridade aérea bimotor',blurb:'Mais pesado e potente, com cauda dupla inclinada e voo mais calmo.',
    mass:18500,wingArea:52,thrustDry:140000,thrustAB:222000,
    cl0:0.08,clAlpha:3.8,alphaStall:30*DEG,alphaLimit:26*DEG,cd0:0.024,inducedK:0.11,
    maxG:8.5,minG:-3.5,rollRate:3.6,pitchRate:1.2,yawRate:0.55,rollTau:0.2,pitchTau:0.23,
    Iroll:1.35,Ipitch:1.25,Iyaw:1.40,
    gearHeight:2.15,twin:true,engines:2,engineOffset:0.72,eye:[0,1.3,-4.4],
    // Operação Final personality: heavier spool, thrust retained at
    // altitude (twin turbofans), calmer low-speed behaviour, more flares.
    spoolMul:1.18,altFade:0.58,lowSpeed:0.94,flares:30,
    paint:[0.30,0.33,0.37],paint2:[0.22,0.25,0.29],
    stats:{Velocidade:94,Agilidade:74,Estabilidade:86}
  }
};

// Superellipse cross section
function section(z,w,h,y,cx=0,n=20,sq=0.8){
  return Array.from({length:n},(_,i)=>{const a=i/n*Math.PI*2,c=Math.cos(a),s=Math.sin(a);
    return [cx+Math.sign(c)*Math.pow(Math.abs(c),sq)*w,y+Math.sign(s)*Math.pow(Math.abs(s),sq)*h,z];});
}
// Airfoil surface lofted through stations {p:leading edge,c:chord,t:thickness}; nrm = thickness direction
function foil(mb,stations,nrm,col,mat){
  const prof=[[0,0],[0.07,0.7],[0.3,1],[0.65,0.65],[1,0.06],[0.65,-0.5],[0.3,-0.8],[0.07,-0.55]];
  const rings=stations.map(s=>prof.map(([u,v])=>V.add(V.add(s.p,[0,0,s.c*u]),V.mul(nrm,v*s.t/2))));
  mb.loft(rings,(i,j)=>{const k=0.93+0.1*Noise.hash(i*7+3,j*13);return V.mul(col,j===0||j===7?k*0.8:k);},mat,true);
}

function buildAircraft(R,def){
  const paint=def.paint,paint2=def.paint2,dark=[0.07,0.08,0.09],metal=[0.34,0.32,0.30],white=[0.82,0.83,0.82];
  const gloss=[0.35,0],matte=[0.05,0],shiny=[0.9,0];
  const parts=[];const stubs=[];
  // zone: damage zone, pivot/axis/ctrl: animation, cockpit: visible from inside.
  // seed: deterministic per-part offset for the local damage pattern (stage
  // B), distinct for mirrored parts and small enough for mediump hashing.
  const part=(name,opts,build)=>{const mb=new MeshBuilder(opts.pivot);build(mb);
    parts.push(Object.assign({name,mesh:R.mesh(mb),zone:'body',pivot:[0,0,0],seed:1.7+parts.length*1.31},opts));};
  const panel=base=>(i,j)=>V.mul(base,0.92+0.14*Noise.hash(i*31+1,Math.floor(j/2)*17+2));
  const tw=def.twin;

  part('fuselage',{},mb=>{
    const S=tw?[
      // z, halfWidth, halfHeight, y
      [-9.4,0.02,0.02,0.15],[-8.6,0.24,0.2,0.18],[-7.2,0.52,0.42,0.22],[-5.6,0.72,0.62,0.28],[-4.2,0.86,0.72,0.28],[-2.6,1.15,0.74,0.22],
      [-1.0,1.8,0.66,0.08],[1.5,2.0,0.6,0.04],[4.0,1.85,0.54,0.02],[6.0,1.5,0.46,0.03],[7.0,1.3,0.4,0.03]
    ]:[
      [-7.8,0.02,0.02,0.1],[-7.0,0.22,0.22,0.13],[-5.8,0.46,0.45,0.18],[-4.6,0.62,0.66,0.22],[-3.2,0.72,0.78,0.2],[-1.6,0.95,0.82,0.14],
      [0.2,1.22,0.78,0.08],[2.0,1.15,0.74,0.08],[4.0,0.95,0.7,0.1],[5.6,0.75,0.66,0.1],[6.2,0.66,0.62,0.1]];
    const rings=S.map(s=>section(s[0],s[1],s[2],s[3]));
    // radome darker, belly lighter
    mb.loft(rings,(i,j)=>i<2?paint2:V.mul(j>10&&j<19?V.mul(paint,1.18):paint,0.93+0.12*Noise.hash(i*31,j>>1)),gloss,true);
    // dorsal spine
    mb.loft([section(-2.3,0.2,0.1,tw?0.9:0.93),section(-0.8,0.42,0.3,tw?0.72:0.9),section(2.5,0.3,0.24,tw?0.62:0.82),section(5,0.1,0.08,tw?0.5:0.76)],panel(paint2),gloss,true);
    if(tw){
      for(const x of [-1.2,1.2]){
        mb.loft([section(-3.3,0.46,0.5,-0.2,x,14,0.45),section(-1.5,0.58,0.58,-0.22,x,14,0.45),section(2.5,0.66,0.55,-0.14,x,14,0.6),section(6.8,0.62,0.5,0,x*0.62,14,0.9),section(7.5,0.55,0.46,0,x*0.6,14,1)],panel(paint),gloss,false);
        mb.loft([section(-3.31,0.4,0.43,-0.2,x,14,0.45),section(-2.6,0.3,0.32,-0.2,x,14,0.45)],()=>dark,matte,true);
      }
    }else{
      mb.loft([section(-3.5,0.66,0.42,-0.78,0,18,0.7),section(-1.8,0.72,0.5,-0.7,0,18,0.7),section(0.8,0.75,0.45,-0.48,0,18,0.8),section(3,0.6,0.3,-0.25,0,18,0.8)],panel(paint),gloss,false);
      mb.loft([section(-3.52,0.6,0.36,-0.78,0,18,0.7),section(-2.6,0.45,0.27,-0.74,0,18,0.7)],()=>dark,matte,true);
      // ventral fins
      for(const s of [-1,1])mb.quad([s*0.55,-0.5,2.6],[s*0.55,-0.45,4.4],[s*0.95,-1.15,4.3],[s*0.9,-1.15,3.5],paint2,matte,[s,0,0]);
    }
    // seam lines, pitot probe, national-style fictional roundel
    for(const z of [-5.6,-1.6,2.0,4.0]){
      const s=S.reduce((a,b)=>Math.abs(b[0]-z)<Math.abs(a[0]-z)?b:a);
      mb.loft([section(s[0]-0.025,s[1]*1.004,s[2]*1.004,s[3]),section(s[0]+0.025,s[1]*1.004,s[2]*1.004,s[3])],()=>V.mul(paint2,0.7),matte,false);
    }
    mb.cylinder([0,tw?0.15:0.1,tw?-10.3:-8.7],[0,tw?0.15:0.1,S[0][0]+0.1],0.015,0.04,6,metal,shiny);
    // cockpit tub and ejection seat, seen through the canopy
    const e=def.eye;
    mb.box([0,e[1]-0.3,e[2]+0.45],[0.55,0.8,0.14],dark,matte);
    mb.box([0,e[1]-0.42,e[2]-0.55],[0.75,0.2,0.3],dark,matte);
  });

  // The pilot never chars with the fuselage (stage B).
  part('pilot',{char:false},mb=>{const e=def.eye;
    mb.loft([section(e[2]-0.02,0.06,0.06,e[1],0,10,1),section(e[2]+0.1,0.19,0.19,e[1],0,10,1),section(e[2]+0.3,0.13,0.15,e[1],0,10,1)],()=>white,gloss,true);
    mb.box([0,e[1]-0.08,e[2]+0.0],[0.22,0.13,0.1],dark,shiny);
    mb.box([0,e[1]-0.33,e[2]+0.15],[0.48,0.3,0.28],[0.16,0.2,0.14],matte);
  });

  // Twin nozzles read their own engine zone so one damaged engine does not
  // char both exhausts (stage B); the single-engine nozzle keeps 'engine'.
  const nozzle=(x,r)=>part('nozzle'+x,{zone:tw?(x<0?'engineL':'engineR'):'engine'},mb=>{
    const z=tw?7.45:6.15,y=tw?0.0:0.1;
    for(let i=0;i<14;i++){const a=i/14*6.2831853,b=(i+0.92)/14*6.2831853;
      const P=(ang,rad,zz)=>[x+Math.cos(ang)*rad,y+Math.sin(ang)*rad,zz];
      mb.quad(P(a,r,z),P(b,r,z),P(b,r*0.78,z+1.0),P(a,r*0.78,z+1.0),i%2?metal:V.mul(metal,0.75),shiny,[Math.cos(a),Math.sin(a),0]);
      mb.quad(P(a,r*0.9,z),P(b,r*0.9,z),P(b,r*0.72,z+0.98),P(a,r*0.72,z+0.98),[0.05,0.04,0.04],matte,[-Math.cos(a),-Math.sin(a),0]);
      mb.tri([x,y,z+0.15],P(a,r*0.88,z+0.15),P(b,r*0.88,z+0.15),[0.09,0.05,0.04],matte,[0,0,1]);
    }
  });
  if(tw){nozzle(-0.72,0.55);nozzle(0.72,0.55);}else nozzle(0,0.64);

  for(const s of [-1,1]){
    const zone=s<0?'lwing':'rwing';
    const W=tw?{rootX:1.7,midX:4.6,tipX:6.8,rootLE:-1.9,midLE:0.9,tipLE:3.0,rootC:6.6,midC:3.4,tipC:1.5,y:0.08}
              :{rootX:1.0,midX:3.4,tipX:4.9,rootLE:-1.5,midLE:0.65,tipLE:2.0,rootC:5.0,midC:2.65,tipC:1.25,y:0.02};
    const flapZ=s=>s.rootLE; // hinge reference
    const inner=x=>lerp(W.rootLE,W.midLE,(x-W.rootX)/(W.midX-W.rootX));
    part('wing'+s,{zone,cockpit:true},mb=>{
      // main planform; trailing portion is left open for the flaperon
      foil(mb,[{p:[s*W.rootX,W.y,W.rootLE],c:W.rootC-1.05,t:0.34},{p:[s*W.midX,W.y,W.midLE],c:W.midC-0.8,t:0.17}],[0,1,0],paint,gloss);
      // leading edge extension
      mb.tri([s*0.62,W.y+0.1,tw?-5.6:-4.6],[s*W.rootX,W.y+0.1,W.rootLE+0.2],[s*(W.rootX+0.55),W.y+0.08,inner(W.rootX+0.55)+0.1],paint2,gloss,[0,1,0]);
      mb.tri([s*0.62,W.y+0.1,tw?-5.6:-4.6],[s*0.62,W.y+0.1,W.rootLE+1.5],[s*(W.rootX+0.55),W.y+0.08,inner(W.rootX+0.55)+0.1],paint2,gloss,[0,1,0]);
    });
    // Wingtip is a sub-zone of its wing (identification/visual only in
    // Cycle 3-2 stage 1); the parent wing zone keeps the flight-model effect.
    part('tip'+s,{zone:s<0?'tipL':'tipR',cockpit:true,detach:true,center:[s*(W.midX+W.tipX)/2,W.y,(W.midLE+W.tipLE)/2+1]},mb=>{
      foil(mb,[{p:[s*W.midX,W.y,W.midLE],c:W.midC,t:0.17},{p:[s*W.tipX,W.y,W.tipLE],c:W.tipC,t:0.08}],[0,1,0],V.mul(paint,0.96),gloss);
      // wingtip rail, training store and nav light
      const x=s*(W.tipX+0.12);
      mb.box([x,W.y,W.tipLE+0.6],[0.12,0.1,2.2],paint2,matte);
      mb.cylinder([x+s*0.14,W.y,W.tipLE-0.9],[x+s*0.14,W.y,W.tipLE+1.9],0.085,0.085,8,white,gloss);
      mb.cylinder([x+s*0.14,W.y,W.tipLE-1.35],[x+s*0.14,W.y,W.tipLE-0.9],0.005,0.085,8,dark,shiny,false);
      for(const a of [-1,1])mb.tri([x+s*0.14,W.y,W.tipLE+1.3],[x+s*0.14,W.y,W.tipLE+1.9],[x+s*0.14+a*0.2,W.y+0.2,W.tipLE+1.95],paint2,matte,[0,1,0]);
      mb.box([x+s*0.02,W.y+0.09,W.tipLE+0.3],[0.09,0.09,0.18],s<0?[1,0.08,0.05]:[0.05,1,0.25],[0,1]);
    });
    // Torn stub left behind when the tip separates (dark, jagged root).
    {const mb=new MeshBuilder();
     foil(mb,[{p:[s*W.midX,W.y,W.midLE],c:W.midC,t:0.17},{p:[s*(W.midX+0.38),W.y-0.03,W.midLE+0.34],c:W.midC*0.82,t:0.1}],[0,1,0],[0.16,0.15,0.14],matte);
     stubs.push({piece:s<0?'tipL':'tipR',mesh:R.mesh(mb),zone:s<0?'tipL':'tipR',seed:3.1+s});}
    const hz=W.rootLE+W.rootC-1.05, hz2=W.midLE+W.midC-0.8;
    const axis=V.norm([W.midX-W.rootX,0,s*(hz2-hz)]); // points toward +x along the hinge
    part('flap'+s,{zone,cockpit:true,pivot:[s*(W.rootX+W.midX)/2,W.y,(hz+hz2)/2],axis,ctrl:s<0?'flapL':'flapR',center:[s*(W.rootX+W.midX)/2,W.y,(hz+hz2)/2+0.45]},mb=>{
      foil(mb,[{p:[s*(W.rootX+0.1),W.y,hz+0.04],c:1.0,t:0.15},{p:[s*(W.midX-0.05),W.y,hz2+0.04],c:0.76,t:0.09}],[0,1,0],paint2,gloss);
    });
    {const mb=new MeshBuilder();
     foil(mb,[{p:[s*(W.rootX+0.1),W.y,hz+0.04],c:1.0,t:0.15},{p:[s*(W.rootX+0.55),W.y-0.02,hz+0.3],c:0.8,t:0.09}],[0,1,0],[0.16,0.15,0.14],matte);
     stubs.push({piece:s<0?'flapL':'flapR',mesh:R.mesh(mb),zone,seed:4.2+s});}
    // underwing pylon
    part('pylon'+s,{zone,cockpit:false},mb=>{const x=s*(W.rootX+1.5),z=inner(W.rootX+1.5)+0.9;
      mb.box([x,W.y-0.28,z+0.5],[0.1,0.36,1.5],paint2,matte);
      mb.cylinder([x,W.y-0.6,z-0.6],[x,W.y-0.6,z+2.1],0.23,0.23,10,V.mul(paint,1.1),gloss,false);
      mb.cylinder([x,W.y-0.6,z-1.4],[x,W.y-0.6,z-0.6],0.01,0.23,10,V.mul(paint,1.1),gloss,false);
      mb.cylinder([x,W.y-0.6,z+2.1],[x,W.y-0.6,z+2.7],0.23,0.04,10,V.mul(paint,1.1),gloss,false);
    });
    // horizontal stabilator
    const hx=tw?1.75:0.8, hzz=tw?5.4:4.2;
    part('stab'+s,{zone:'tail',cockpit:true,pivot:[s*hx,0,hzz+1.1],axis:[1,0,0],ctrl:s<0?'stabL':'stabR',center:[s*(hx+1.1),0,hzz+1.4]},mb=>{
      foil(mb,[{p:[s*hx,0,hzz],c:tw?2.6:2.2,t:0.15},{p:[s*(hx+(tw?2.4:2.0)),tw?0:-0.15,hzz+(tw?2.0:1.7)],c:0.85,t:0.05}],[0,1,0],paint,gloss);
    });
    {const mb=new MeshBuilder();
     foil(mb,[{p:[s*hx,0,hzz],c:tw?2.6:2.2,t:0.15},{p:[s*(hx+0.4),-0.02,hzz+0.35],c:1.9,t:0.09}],[0,1,0],[0.16,0.15,0.14],matte);
     stubs.push({piece:s<0?'stabL':'stabR',mesh:R.mesh(mb),zone:'tail',seed:5.3+s});}
  }
  // vertical stabilisers with hinged rudders
  for(const s of (tw?[-1,1]:[0])){
    const x=tw?s*1.45:0,cant=tw?s*0.42:0;
    const up=V.norm([cant,1,0]),side=V.norm([1,-cant,0]);
    const y0=tw?0.4:0.68,H=tw?2.7:3.0,z0=tw?2.9:1.9;
    const at=(h,z)=>V.add([x,y0,z],V.mul(up,h));
    part('fin'+s,{zone:'tail',cockpit:true},mb=>{
      foil(mb,[{p:at(0,z0),c:tw?2.7:3.0,t:0.2},{p:at(H,z0+H*0.82),c:0.75,t:0.07}],side,paint,gloss);
      mb.box(at(H*0.72,z0+H*0.72+0.9),[0.24,0.1,0.55],[0.9,0.7,0.12],[0,0.5]);
    });
    const trail=h=>lerp(z0+3.0,z0+H*0.82+0.75,h/H); // fin trailing edge at height h
    const h0=at(0.2,trail(0.2)-0.04),h1=at(H-0.15,trail(H-0.15)-0.03);
    part('rudder'+s,{zone:'tail',cockpit:true,pivot:V.lerp(h0,h1,0.5),axis:V.norm(V.sub(h1,h0)),ctrl:'rudder',center:V.add(V.lerp(h0,h1,0.5),[0,0,0.35])},mb=>{
      foil(mb,[{p:h0,c:0.8,t:0.11},{p:h1,c:0.45,t:0.05}],side,V.mul(paint,0.9),gloss);
    });
    {const mb=new MeshBuilder();
     foil(mb,[{p:h0,c:0.35,t:0.11},{p:V.lerp(h0,h1,0.35),c:0.3,t:0.08}],side,[0.16,0.15,0.14],matte);
     stubs.push({piece:'rudder',mesh:R.mesh(mb),zone:'tail',seed:6.4+s});}
  }
  // landing gear: each leg rotates forward about its pivot to retract
  const G=def.gearHeight;
  const leg=(name,x,z,top,wheelR)=>part(name,{zone:'gear',pivot:[x,top,z],gear:true},mb=>{
    const axle=-G+wheelR;
    mb.cylinder([x,top,z],[x,axle+0.05,z],0.075,0.055,8,white,shiny);
    mb.cylinder([x,top-0.1,z-0.6],[x,(top+axle)/2,z],0.035,0.035,6,metal,shiny);
    mb.cylinder([x-0.14,axle,z],[x+0.14,axle,z],wheelR,wheelR,16,[0.035,0.035,0.04],matte);
    mb.cylinder([x-0.15,axle,z],[x+0.15,axle,z],wheelR*0.45,wheelR*0.45,10,metal,shiny);
    mb.box([x+(x<0?-0.22:x>0?0.22:0.3),top-0.55,z],[0.05,0.85,0.8],paint,gloss);
    mb.box([x,top-0.55,z-0.12],[0.12,0.12,0.06],[1,0.98,0.85],[0,1]);
  });
  leg('gearN',0,tw?-5.0:-3.0,tw?-0.2:-0.8,0.3);
  leg('gearL',tw?-1.55:-1.15,1.3,-0.35,0.42);
  leg('gearR',tw?1.55:1.15,1.3,-0.35,0.42);

  // canopy (transparent, drawn last)
  const cm=new MeshBuilder(),e=def.eye;
  const glass=[[-1.55,0.03,0.02,-0.45],[-1.1,0.36,0.34,-0.36],[-0.4,0.52,0.58,-0.34],[0.4,0.5,0.55,-0.34],[1.2,0.3,0.34,-0.34],[1.8,0.04,0.04,-0.3]];
  cm.loft(glass.map(g=>section(e[2]+g[0],g[1],g[2],e[1]+g[3],0,18,1)),()=>[0.32,0.42,0.45],[1.4,0],false);
  const frame=new MeshBuilder();
  for(const i of [1,3]){const g=glass[i];
    frame.loft([section(e[2]+g[0]-0.035,g[1]*1.015,g[2]*1.015,e[1]+g[3],0,18,1),section(e[2]+g[0]+0.035,g[1]*1.015,g[2]*1.015,e[1]+g[3],0,18,1)],()=>paint2,gloss,false);}
  parts.push({name:'frame',mesh:R.mesh(frame),zone:'body',pivot:[0,0,0],seed:1.7+parts.length*1.31});
  return {parts,stubs,canopy:R.mesh(cm),def,
    nozzles:tw?[[-0.72,0,8.45],[0.72,0,8.45]]:[[0,0.1,7.15]],
    tips:tw?[[-6.9,0.08,4],[6.9,0.08,4]]:[[-5,0.02,3],[5,0.02,3]]};
}
