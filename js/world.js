'use strict';
// Procedural island: height field, chunked LOD terrain, airfield, town and clouds.
const WORLD={half:24576,cell:128,n:385,chunk:32,fieldY:24,
  runway:{len:3000,width:60}};

function rawHeight(x,z){
  const r=Math.hypot(x,z*0.9);
  const coast=1-smooth(15000,22500,r+(Noise.fbm(x/5200+9,z/5200+4,4)-0.5)*9000);
  const hills=Math.pow(Noise.fbm(x/3100+31,z/3100+17,4),2)*520;
  const ridge=1-Math.abs(Noise.fbm(x/5600+3,z/5600+51,5)*2-1);
  const mask=smooth(3500,10500,r)*smooth(0.35,0.62,Noise.fbm(x/11000+7,z/11000+2,3)+(-z+x)/90000);
  let h=14+hills+Math.pow(ridge,3)*2100*mask+Noise.fbm(x/600,z/600,3)*26;
  h=lerp(-90,h,coast);
  // flat airfield plus low approach corridors north and south
  const flat=(1-smooth(650,2200,Math.abs(x)))*(1-smooth(2600,4200,Math.abs(z)));
  h=lerp(h,WORLD.fieldY,flat);
  const corr=(1-smooth(500,2500,Math.abs(x)))*(1-smooth(8000,11000,Math.abs(z)));
  h=lerp(h,Math.min(h,WORLD.fieldY+Math.max(0,Math.abs(z)-3200)*0.02),corr);
  return h;
}

class World{
  constructor(R){
    this.R=R;const n=WORLD.n,c=WORLD.cell,half=WORLD.half;
    this.h=new Float32Array(n*n);
    for(let j=0;j<n;j++)for(let i=0;i<n;i++)this.h[j*n+i]=rawHeight(i*c-half,j*c-half);
    this.chunks=[];this.buildTerrain();this.buildAirfield();this.buildSites();this.buildRoads();this.buildClouds();
  }
  // Ground height exactly matching the drawn triangles
  height(x,z){
    const n=WORLD.n,c=WORLD.cell,half=WORLD.half;
    const fx=(x+half)/c,fz=(z+half)/c;
    if(fx<0||fz<0||fx>=n-1||fz>=n-1)return -90;
    const i=Math.floor(fx),j=Math.floor(fz),u=fx-i,v=fz-j,h=this.h;
    const a=h[j*n+i],b=h[j*n+i+1],cc=h[(j+1)*n+i+1],d=h[(j+1)*n+i];
    return u>v? a+(b-a)*u+(cc-b)*v : a+(cc-d)*u+(d-a)*v;
  }
  onRunway(x,z){return Math.abs(x)<WORLD.runway.width/2+8&&Math.abs(z)<WORLD.runway.len/2+60;}
  onPaved(x,z){return this.onRunway(x,z)||(x>30&&x<420&&Math.abs(z)<1300);}
  color(x,z,h,slope){
    const n=Noise.fbm(x/420,z/420,3),n2=Noise.fbm(x/1900+40,z/1900,3);
    if(h<7)return [0.70,0.63,0.45];
    let c=V.lerp([0.20,0.34,0.13],[0.42,0.45,0.20],smooth(0.3,0.65,n));
    if(n2>0.52)c=V.lerp(c,[0.08,0.20,0.09],smooth(0.52,0.6,n2));
    // farm patchwork on the lowlands
    if(h<120&&slope<0.08){const k=Noise.hash(Math.floor(x/384),Math.floor(z/384));
      if(k>0.72)c=k>0.86?[0.55,0.49,0.26]:[0.32,0.44,0.16];}
    // Operação Final: dry western scrubland gives the island distinct
    // regions to navigate by (green east, ochre west, snow peaks).
    const dry=smooth(-2500,-9000,x)*(1-smooth(500,1000,h));
    if(dry>0)c=V.lerp(c,[0.58,0.47,0.28],dry*0.75);
    c=V.lerp(c,[0.38,0.33,0.27],smooth(380,800,h+n*300));
    c=V.lerp(c,[0.34,0.32,0.31],smooth(0.45,0.8,slope));
    c=V.lerp(c,[0.93,0.95,0.98],smooth(1150,1350,h+n*260-slope*250));
    return V.mul(c,0.9+n*0.2);
  }
  buildTerrain(){
    const n=WORLD.n,c=WORLD.cell,half=WORLD.half,K=WORLD.chunk,h=this.h;
    const H=(i,j)=>h[clamp(j,0,n-1)*n+clamp(i,0,n-1)];
    const rand=rng(77);
    const nrm=new Array(n*n),col=new Array(n*n);
    for(let j=0;j<n;j++)for(let i=0;i<n;i++){
      const nv=V.norm([H(i-1,j)-H(i+1,j),2*c,H(i,j-1)-H(i,j+1)]);
      nrm[j*n+i]=nv;col[j*n+i]=this.color(i*c-half,j*c-half,h[j*n+i],1-nv[1]);
    }
    for(let cj=0;cj<(n-1)/K;cj++)for(let ci=0;ci<(n-1)/K;ci++){
      let lo=1e9,hi=-1e9;
      for(let j=cj*K;j<=(cj+1)*K;j++)for(let i=ci*K;i<=(ci+1)*K;i++){const y=h[j*n+i];lo=Math.min(lo,y);hi=Math.max(hi,y);}
      if(hi<-2)continue; // fully under water
      const make=step=>{
        const mb=new MeshBuilder(),sk=new MeshBuilder();
        const P=(i,j)=>[i*c-half,h[j*n+i],j*c-half];
        const vert=(i,j)=>mb.vert(P(i,j),nrm[j*n+i],col[j*n+i],[0,0]);
        // Winding da superfície é CW visto de cima em todos os tris
        // (validado headless) — só ela liga CULL_FACE seletivo; as saias
        // têm winding misto e ficam em mesh separado, sem culling.
        for(let j=cj*K;j<(cj+1)*K;j+=step)for(let i=ci*K;i<(ci+1)*K;i+=step){
          vert(i,j);vert(i+step,j);vert(i+step,j+step);vert(i,j);vert(i+step,j+step);vert(i,j+step);
        }
        const skirt=(i0,j0,i1,j1)=>{const a=P(i0,j0),b=P(i1,j1),d=[0,-30*step,0],cl=col[j0*n+i0];
          sk.quad(a,b,V.add(b,d),V.add(a,d),cl,[0,0],[0,1,0]);};
        for(let k=0;k<K;k+=step){
          skirt(ci*K+k,cj*K,ci*K+k+step,cj*K);skirt(ci*K+k,(cj+1)*K,ci*K+k+step,(cj+1)*K);
          skirt(ci*K,cj*K+k,ci*K,cj*K+k+step);skirt((ci+1)*K,cj*K+k,(ci+1)*K,cj*K+k+step);
        }
        const surf=this.R.mesh(mb);surf.cull='cw';
        return {surf,skirt:this.R.mesh(sk)};
      };
      // trees only in the detailed mesh
      const near=make(1),trees=new MeshBuilder();
      const x0=ci*K*c-half,z0=cj*K*c-half,size=K*c;
      for(let t=0;t<1100;t++){
        const x=x0+rand()*size,z=z0+rand()*size,y=this.height(x,z);
        if(y<9||y>700||Noise.fbm(x/1900+40,z/1900,3)<0.52)continue;
        if(Math.abs(x)<700&&Math.abs(z)<2600)continue;
        const s=7+rand()*9,g=[0.05+rand()*0.05,0.17+rand()*0.08,0.08];
        for(let k=0;k<4;k++){const a=k*1.5708,b=a+1.5708,r=s*0.34;
          trees.tri([x+Math.cos(a)*r,y,z+Math.sin(a)*r],[x+Math.cos(b)*r,y,z+Math.sin(b)*r],[x,y+s,z],g,[0,0],[Math.cos(a+0.78),0.4,Math.sin(a+0.78)]);}
      }
      const far=make(4);
      this.chunks.push({center:[x0+size/2,(lo+hi)/2,z0+size/2],radius:Math.hypot(size*0.71,(hi-lo)/2+40),
        near:near.surf,nearSkirt:near.skirt,far:far.surf,farSkirt:far.skirt,
        trees:trees.d.length?this.R.mesh(trees):null});
    }
  }
  buildAirfield(){
    const y=WORLD.fieldY,L=WORLD.runway.len,W=WORLD.runway.width;
    const pave=new MeshBuilder(),marks=new MeshBuilder(),b=new MeshBuilder();
    // Collision volumes for major structures (boxes / vertical cylinders).
    // Queried by Flight.collideStructures(). Geometry matches visuals below.
    this.colliders=[];
    const boxCol=(name,cx,cy,cz,sx,sy,sz)=>this.colliders.push({
      type:'box',name,min:[cx-sx/2,cy-sy/2,cz-sz/2],max:[cx+sx/2,cy+sy/2,cz+sz/2]});
    const cylCol=(name,cx,cz,r,y0,y1)=>this.colliders.push({type:'cyl',name,x:cx,z:cz,r,y0,y1});
    const slab=(mb,x0,z0,x1,z1,dy,col)=>{ // split into pieces for fog and detail
      const nz=Math.max(1,Math.ceil((z1-z0)/150));
      for(let k=0;k<nz;k++){const a=z0+(z1-z0)*k/nz,d=z0+(z1-z0)*(k+1)/nz;
        mb.quad([x0,y+dy,a],[x1,y+dy,a],[x1,y+dy,d],[x0,y+dy,d],col,[0,0],[0,1,0]);}};
    slab(pave,-W/2,-L/2-60,W/2,L/2+60,0.04,[0.17,0.18,0.20]);
    slab(pave,120,-1300,160,1300,0.04,[0.22,0.23,0.24]);
    slab(pave,180,-420,420,420,0.04,[0.36,0.36,0.35]);
    for(const z of [-1250,0,1250])slab(pave,W/2,z-18,121,z+18,0.04,[0.22,0.23,0.24]);
    slab(pave,159,-60,181,60,0.04,[0.3,0.3,0.3]);
    const white=[0.85,0.85,0.82],yellow=[0.85,0.68,0.1];
    for(let z=-L/2+180;z<L/2-180;z+=60)slab(marks,-0.45,z,0.45,z+30,0.09,white);
    for(const s of [-1,1]){
      slab(marks,s*(W/2-2)-0.45,-L/2,s*(W/2-2)+0.45,L/2,0.09,white);
      for(let i=0;i<6;i++){const x=s*(4+i*3.8);
        slab(marks,x-1.1,-L/2+8,x+1.1,-L/2+48,0.09,white);slab(marks,x-1.1,L/2-48,x+1.1,L/2-8,0.09,white);}
      for(const e of [-1,1])slab(marks,s*11-3,e*(L/2-430)-25,s*11+3,e*(L/2-430)+25,0.09,white);
    }
    // runway numbers as block strokes (7-segment): 36 at the south end, 18 at the north end
    const SEG={'1':'bc','3':'abcdg','6':'afgedc','8':'abcdefg'};
    const digits=(text,cz,flip)=>{[...text].forEach((ch,k)=>{const ox=(k-0.5)*11;
      const S={a:[0,9,6,1.4],b:[3,4.5,1.4,9],c:[3,-4.5,1.4,9],d:[0,-9,6,1.4],e:[-3,-4.5,1.4,9],f:[-3,4.5,1.4,9],g:[0,0,6,1.4]};
      for(const s of SEG[ch]){const [dx,dy,w,h]=S[s],x=(ox+dx)*flip,z=cz-dy*flip;
        slab(marks,x-w/2,z-h/2,x+w/2,z+h/2,0.09,white);}});};
    digits('36',L/2-80,1);digits('18',-L/2+80,-1);
    for(let z=-1280;z<1280;z+=24)slab(marks,139.7,z,140.3,z+14,0.09,yellow);
    // edge lights
    for(let z=-L/2;z<=L/2;z+=75)for(const s of [-1,1])b.box([s*(W/2+3),y+0.5,z],[0.5,0.5,0.5],[1,0.92,0.6],[0,1]);
    for(let i=-5;i<=5;i++){b.box([i*3,y+0.5,L/2+62],[0.6,0.5,0.6],[0.15,1,0.35],[0,1]);b.box([i*3,y+0.5,-L/2-62],[0.6,0.5,0.6],[1,0.15,0.1],[0,1]);}
    for(let z=L/2+120;z<L/2+720;z+=60){b.box([0,y+0.8,z],[4,0.4,0.6],[1,1,0.9],[0,1]);b.cylinder([0,y,z],[0,y+0.7,z],0.1,0.1,5,[0.4,0.4,0.4],[0,0]);}
    // hangars with arched roofs
    for(let k=0;k<4;k++){
      const cz=-300+k*190,x0=345,x1=405,R=34;
      const arc=(x)=>Array.from({length:11},(_,i)=>{const a=i/10*Math.PI;return [x,y+4+Math.sin(a)*13,cz+Math.cos(a)*R];});
      const A=arc(x0),B=arc(x1);
      for(let i=0;i<10;i++){const a=(i+0.5)/10*Math.PI;
        b.quad(A[i],B[i],B[i+1],A[i+1],i%2?[0.5,0.54,0.56]:[0.56,0.6,0.62],[0.3,0],[0,Math.sin(a),Math.cos(a)]);
        b.tri([x1,y+4,cz],B[i],B[i+1],[0.42,0.45,0.47],[0,0],[1,0,0]);
        b.tri([x0+6,y+4,cz],V.add(A[i],[6,0,0]),V.add(A[i+1],[6,0,0]),[0.09,0.10,0.12],[0,0],[-1,0,0]);}
      for(const s of [-1,1])b.box([(x0+x1)/2,y+2,cz+s*R],[60,4,1.5],[0.46,0.48,0.5],[0,0]);
      b.box([(x0+x1)/2+29,y+2,cz],[2,4,R*2],[0.42,0.45,0.47],[0,0]);
      // Collision volume approximating the hangar footprint + roof height
      boxCol('hangar',(x0+x1)/2,y+9,cz,x1-x0+8,18,R*2+8);
    }
    // control tower
    b.cylinder([260,y,520],[260,y+34,520],5,3.6,12,[0.72,0.72,0.68],[0.1,0]);
    b.cylinder([260,y+34,520],[260,y+40,520],6,7.5,8,[0.12,0.3,0.36],[1.2,0]);
    b.cylinder([260,y+40,520],[260,y+41.5,520],8,7,8,[0.75,0.76,0.74],[0.2,0]);
    b.cylinder([260,y+41.5,520],[260,y+49,520],0.2,0.1,5,[0.3,0.3,0.3],[0,0]);
    b.box([260,y+49.4,520],[0.8,0.8,0.8],[1,0.1,0.08],[0,1]);
    cylCol('torre de controle',260,520,9,y,y+50);
    // operations block, fuel tanks, radar dome, parked vehicles, windsock
    b.box([300,y+5,640],[40,10,70],[0.68,0.63,0.54],[0,0]);b.box([300,y+10.6,640],[42,1.2,72],[0.3,0.3,0.32],[0,0]);
    boxCol('bloco de operações',300,y+5.5,640,42,12,72);
    for(let i=0;i<8;i++)b.box([279.8,y+5,612+i*8],[0.3,3,4],[0.1,0.2,0.3],[1,0]);
    for(let i=0;i<3;i++){
      b.cylinder([330,y,-520-i*30],[330,y+9,-520-i*30],11,11,14,[0.82,0.82,0.8],[0.4,0]);
      cylCol('tanque de combustível',330,-520-i*30,12,y,y+10);
    }
    b.cylinder([-180,y,-700],[-180,y+16,-700],2,2,8,[0.55,0.55,0.55],[0,0]);
    b.loft([6.5,7.5,6.5,3.5,0.3].map((r,i)=>Array.from({length:14},(_,k)=>{const a=k/14*6.2831853;return [-180+Math.cos(a)*r,y+[15,19,23,25.5,26.5][i],-700+Math.sin(a)*r];})),()=>[0.88,0.89,0.9],[0.3,0],true);
    cylCol('domo de radar',-180,-700,8,y,y+28);
    for(let i=0;i<5;i++){const z=150+i*14;b.box([195,y+1.4,z],[7,2,3],[0.25,0.3,0.18],[0,0]);b.box([192,y+3,z],[2.4,1.4,2.8],[0.2,0.24,0.15],[0,0]);}
    b.cylinder([-75,y,1250],[-75,y+9,1250],0.2,0.2,6,[0.7,0.7,0.7],[0,0]);
    b.cylinder([-75,y+8.6,1250],[-70,y+8,1252],0.9,0.3,8,[1,0.42,0.05],[0,0.3],false);
    this.pave=this.R.mesh(pave);this.marks=this.R.mesh(marks);this.base=this.R.mesh(b);
    // glide path lights (PAPI), rebuilt when the aircraft's approach angle changes
    this.papiState=-1;this.papi=null;
    // coastal town
    const t=new MeshBuilder(),r=rng(21);
    let placed=0;
    for(let k=0;k<4000&&placed<420;k++){
      const x=-5200+(r()-0.5)*2600,z=2600+(r()-0.5)*2600,gy=this.height(x,z);
      if(gy<6||gy>260)continue;
      const tall=r()>0.93,w=12+r()*18,d=12+r()*18,ht=tall?35+r()*55:7+r()*9;
      const c=[[0.74,0.7,0.62],[0.6,0.62,0.66],[0.7,0.5,0.4],[0.82,0.82,0.8]][(r()*4)|0];
      t.box([x,gy+ht/2-2,z],[w,ht+4,d],c,[tall?0.6:0,0]);
      t.box([x,gy+ht+0.6,z],[w*1.05,1.2,d*1.05],tall?[0.25,0.27,0.3]:[0.45,0.2,0.15],[0,0]);
      // Skyline vida noturna: janelas emissivas fundidas no mesmo mesh
      // (de dia são pontos claros discretos; à noite a cidade acende).
      if(r()>0.45)for(let wy=0;wy<Math.min(4,ht/9);wy++)for(let wx=0;wx<3;wx++)
        if(r()>0.5)t.box([x-w/2+2+wx*(w-4)/2,gy+4+wy*8,z+d/2+0.15],[1.6,2.2,0.3],
          [1,0.82,0.5],[0,0.85]);
      placed++;
    }
    this.town=this.R.mesh(t);
  }

  /**
   * Operação Final landmarks: a forward strip in the north-west, a
   * harbour with cranes south of the town, a lighthouse on the south
   * coast and two air-defence sites. Pure orientation/immersion geometry
   * (one static mesh, a handful of colliders) — no new draw calls beyond
   * the single sites mesh, and the defence sites are visual only.
   */
  buildSites(){
    const b=new MeshBuilder();
    const conc=[0.32,0.33,0.34],dark=[0.16,0.18,0.2],olive=[0.3,0.36,0.2],
      sand=[0.62,0.55,0.4],white=[0.86,0.87,0.85],red=[0.72,0.2,0.16];
    const boxCol=(name,cx,cy,cz,sx,sy,sz)=>this.colliders.push({
      type:'box',name,min:[cx-sx/2,cy-sy/2,cz-sz/2],max:[cx+sx/2,cy+sy/2,cz+sz/2]});
    const slabAt=(x,z,w,l,y,col)=>b.quad([x-w/2,y,z-l/2],[x+w/2,y,z-l/2],
      [x+w/2,y,z+l/2],[x-w/2,y,z+l/2],col,[0,0],[0,1,0]);
    // --- forward strip (north-west plateau): short dirt runway + shelters
    const fx=-8200,fz=-6800,fy=Math.max(60,this.height(fx,fz));
    slabAt(fx,fz,46,1500,fy+0.3,[0.45,0.4,0.32]);
    for(let z=-700;z<=700;z+=100)slabAt(fx,fz+z,1.2,34,fy+0.45,white);
    for(let i=0;i<3;i++){
      const sx=fx+150,sz=fz-420+i*300,sy=this.height(sx,sz);
      b.box([sx,sy+7,sz],[70,14,90],olive,[0.1,0]);
      b.box([sx,sy+15,sz],[76,3,96],dark,[0,0]);
      boxCol('abrigo do posto avançado',sx,sy+8,sz,76,18,96);
    }
    const ty=this.height(fx-140,fz+520);
    b.cylinder([fx-140,ty,fz+520],[fx-140,ty+26,fz+520],3.4,2.6,8,white,[0.1,0]);
    b.cylinder([fx-140,ty+26,fz+520],[fx-140,ty+31,fz+520],4.6,5.4,8,[0.12,0.3,0.36],[1.2,0]);
    boxCol('torre do posto avançado',fx-140,ty+16,fz+520,11,34,11);
    this.forwardStrip={x:fx,z:fz,y:fy};
    // --- harbour south of the coastal town: quay, cranes, containers, ship
    const hx=-5200,hz=5200;
    slabAt(hx,hz,900,240,3.2,conc);
    for(let i=0;i<3;i++){
      const cx=hx-300+i*300;
      for(const s of[-1,1])b.box([cx+s*26,26,hz-40],[5,52,5],[0.75,0.45,0.14],[0.3,0]);
      b.box([cx,53,hz-40],[64,5,7],[0.75,0.45,0.14],[0.3,0]);
      b.box([cx,53,hz+70],[7,5,220],[0.75,0.45,0.14],[0.3,0]);
      b.cylinder([cx,51,hz+150],[cx,20,hz+150],0.35,0.35,5,dark,[0,0]);
      b.box([cx,16,hz+150],[16,7,10],[0.55,0.3,0.18],[0,0]);
      boxCol('guindaste do porto',cx,27,hz-40,60,56,10);
    }
    const boxCols=[[0.6,0.25,0.18],[0.18,0.4,0.55],[0.25,0.5,0.3],[0.7,0.55,0.2]];
    for(let i=0;i<26;i++){
      const cx=hx-420+(i%9)*95,cz=hz-95+Math.floor(i/9)*46;
      b.box([cx,7+(i%2)*7,cz],[38,7,16],boxCols[i%4],[0.15,0]);
    }
    // moored cargo ship
    b.box([hx+80,7,hz+330],[340,15,44],[0.2,0.24,0.3],[0.25,0]);
    b.box([hx-60,20,hz+330],[44,22,38],white,[0.1,0]);
    for(let i=0;i<6;i++)b.box([hx+10+i*46,17,hz+330],[40,8,36],boxCols[i%4],[0.15,0]);
    boxCol('navio cargueiro',hx+80,12,hz+330,345,26,48);
    // --- lighthouse on the south coast (emissive lamp reads at dusk/night)
    const lx=2600,lz=9800,ly=Math.max(4,this.height(lx,lz));
    for(let i=0;i<5;i++)
      b.cylinder([lx,ly+i*11,lz],[lx,ly+(i+1)*11,lz],7-i*0.7,6.3-i*0.7,12,i%2?red:white,[0.15,0]);
    b.cylinder([lx,ly+55,lz],[lx,ly+62,lz],4.6,4.6,10,[1,0.9,0.55],[0,1]);
    b.cylinder([lx,ly+62,lz],[lx,ly+67,lz],5.6,1.2,10,dark,[0,0]);
    boxCol('farol',lx,ly+34,lz,15,70,15);
    this.lighthouse={x:lx,z:lz,y:ly+58};
    // --- air-defence sites (visual): radar + launcher trucks on hills
    this.defenceSites=[];
    for(const [dx,dz] of [[5200,-4600],[-3600,7600]]){
      const dy=this.height(dx,dz);
      slabAt(dx,dz,190,190,dy+0.3,[0.4,0.38,0.3]);
      b.cylinder([dx,dy,dz],[dx,dy+17,dz],1.6,1.6,8,dark,[0.2,0]);
      b.box([dx,dy+20,dz],[30,9,2.2],olive,[0.2,0]);
      for(let i=0;i<3;i++){
        const tx=dx-58+i*58,tz=dz+62,tyy=this.height(tx,tz);
        b.box([tx,tyy+3,tz],[17,5,7],olive,[0.1,0]);
        b.box([tx-2,tyy+8,tz],[15,3.4,5.4],dark,[0.2,0],
          Q.axis([0,0,1],0.62));
      }
      boxCol('sítio de defesa aérea',dx,dy+11,dz,36,24,10);
      this.defenceSites.push({x:dx,z:dz,y:dy});
    }
    // --- mountain observatory / relay mast on the high ridge (east)
    const mx=7600,mz=-1800,my=this.height(mx,mz);
    b.cylinder([mx,my,mz],[mx,my+64,mz],2.6,0.7,8,[0.55,0.57,0.6],[0.3,0]);
    b.box([mx,my+66,mz],[2.2,2.2,2.2],[1,0.15,0.1],[0,1]);
    b.box([mx+26,my+5,mz+18],[34,10,26],sand,[0,0]);
    boxCol('estação da montanha',mx,my+32,mz,7,68,7);
    this.sites=this.R.mesh(b);
  }
  updatePapi(angleDeg){
    const reds=angleDeg>3.5?0:angleDeg>3.2?1:angleDeg>2.8?2:angleDeg>2.5?3:4;
    if(reds===this.papiState)return;
    this.papiState=reds;
    const mb=new MeshBuilder();
    for(let i=0;i<4;i++)mb.box([-WORLD.runway.width/2-10-i*5,WORLD.fieldY+1,WORLD.runway.len/2-380],[2.2,1.4,1],i<reds?[1,0.08,0.05]:[1,1,0.95],[0,1]);
    if(this.papi)this.R.gl.deleteBuffer(this.papi.buf);
    this.papi=this.R.mesh(mb);
  }
  buildRoads(){
    // Skyline: estradas fundidas seguindo o heightfield (base->cidade->
    // porto, base->pista avançada) — referência de escala e velocidade,
    // 1 mesh só. Polygon offset no desenho evita z-fighting.
    const mb=new MeshBuilder(),col=[0.16,0.16,0.17];
    const road=(pts,width)=>{
      for(let i=0;i<pts.length-1;i++){
        const a=pts[i],b=pts[i+1],steps=Math.max(2,Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])/220));
        for(let s=0;s<steps;s++){
          const t0=s/steps,t1=(s+1)/steps;
          const x0=a[0]+(b[0]-a[0])*t0,z0=a[1]+(b[1]-a[1])*t0;
          const x1=a[0]+(b[0]-a[0])*t1,z1=a[1]+(b[1]-a[1])*t1;
          const dx=x1-x0,dz=z1-z0,l=Math.hypot(dx,dz)||1,px=-dz/l*width/2,pz=dx/l*width/2;
          const y0=Math.max(3,this.height(x0,z0))+0.6,y1=Math.max(3,this.height(x1,z1))+0.6;
          mb.quad([x0-px,y0,z0-pz],[x0+px,y0,z0+pz],[x1+px,y1,z1+pz],[x1-px,y1,z1-pz],
            col,[0,0],[0,1,0]);
        }
      }
    };
    road([[420,0],[-1600,900],[-3600,1900],[-5200,2600]],14);
    road([[-5200,3000],[-5200,4300],[-5200,5100]],14);
    road([[0,-1600],[-2400,-3400],[-5400,-5200],[-8200,-6400]],12);
    road([[420,600],[2600,1200],[5200,-2000],[5200,-4400]],12);
    this.roads=this.R.mesh(mb);
  }
  buildClouds(){
    // Skyline: dois estratos (cumulus baixo + camada média fina), deriva
    // por nuvem com fase própria (wrap individual no shell) e puffs
    // maiores — menos bills, mais volume aparente.
    const r=rng(9);this.clouds=[];
    for(let k=0;k<150;k++){
      const high=k>=105;
      const cx=(r()-0.5)*52000,cz=(r()-0.5)*52000;
      const cy=high?3400+r()*1400:1400+r()*1000;
      const size=(high?520:260)+r()*(high?700:460),puffs=[];
      for(let i=0;i<9;i++){const dy=r();
        puffs.push({o:[(r()-0.5)*size*2.6,dy*size*(high?0.16:0.5),(r()-0.5)*size*2.6],
          s:size*(0.55+r()*0.55),l:dy});}
      this.clouds.push({p:[cx,cy,cz],size,puffs,drift:r(),phase:r()});
    }
  }
}
