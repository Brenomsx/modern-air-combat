'use strict';
/**
 * Cycle 3 — Professional minimal HUD.
 * Military aviation aesthetic: clear hierarchy, restrained colour,
 * contextual warnings, no permanent clutter. Aircraft stays the focus.
 */
class Hud{
  constructor(canvas){
    this.c=canvas;
    this.g=canvas.getContext('2d');
    this.w=0;this.h=0;
    this._warnFlash=0;
  }
  resize(w,h){
    const d=Math.min(2,window.devicePixelRatio||1);
    this.w=w;this.h=h;
    this.c.width=w*d;this.c.height=h*d;
    this.g.setTransform(d,0,0,d,0,0);
  }
  clear(){this.g.clearRect(0,0,this.w,this.h);}

  draw(f,view,warnings,world,combat){
    const g=this.g,w=this.w,h=this.h;
    this.clear();
    const e=Q.toEuler(f.q);
    const hdg=((e.psi/DEG)+360)%360;
    const bank=e.phi,pitch=e.theta;
    // UI scale: tight on phones, readable on desktop
    const u=clamp(Math.min(w,h*1.65)/920,0.52,1.2);
    const mono='ui-monospace,Menlo,"Cascadia Mono",monospace';

    // Palette — restrained military
    const C={
      prim:'#9dffc0',
      dim:'rgba(157,255,192,.55)',
      soft:'rgba(180,210,230,.7)',
      warn:'#ff6b5a',
      caut:'#ffc14a',
      info:'#b8d4e8',
      bg:'rgba(4,10,14,.55)',
      line:'rgba(157,255,192,.85)'
    };

    const kt=f.ias*1.944;
    const ft=f.pos[1]*3.281;
    const aglFt=Math.max(0,(f.pos[1]-Math.max(0,world.height(f.pos[0],f.pos[2]))-f.def.gearHeight)*3.281);
    const cx=w/2,cy=h/2;

    // Helpers
    const text=(t,x,y,s,align='center',col=C.prim,weight=600)=>{
      g.font=`${weight} ${Math.round(s*u)}px ${mono}`;
      g.textAlign=align;g.textBaseline='middle';
      g.fillStyle=col;g.fillText(t,x,y);
    };
    const line=(a,b,c,d,lw=1.4)=>{
      g.beginPath();g.moveTo(a,b);g.lineTo(c,d);g.lineWidth=lw*u;g.stroke();
    };

    g.shadowColor='rgba(0,0,0,.65)';
    g.shadowBlur=2.5;
    g.strokeStyle=C.line;
    g.fillStyle=C.prim;

    // ─── Attitude / boresight (both views) ───
    if(view.cockpit){
      this._drawCockpitLadder(g,f,view,e,u,C,cx,cy,h,w,text,line);
    }else{
      // Chase / external: compact artificial horizon cue + flight path
      this._drawExternalAttitude(g,f,bank,pitch,u,C,cx,cy,text,line);
    }

    // ─── Heading tape (top, compact) ───
    this._drawHeading(g,hdg,u,C,cx,view.cockpit?h*0.075:h*0.055,w,text,line);

    // ─── Airspeed / Altitude primary readouts ───
    // Left = IAS, Right = ALT — large digits, minimal tape
    const sideY=cy;
    const sideOff=Math.min(h*0.38,w*0.26);
    this._drawSpeedBox(g,kt,cx-sideOff,sideY,u,C,text,line,f);
    this._drawAltBox(g,ft,aglFt,cx+sideOff,sideY,u,C,text,line,f);

    // ─── Secondary strip (discreet) ───
    const thr=Math.round(f.throttle*100);
    const ab=f.boosting?' PC':(f.spool>0.86?' PC':'');
    const al=(f.opts&&f.opts.assistLevel)||'low';
    const secY=h-Math.max(16,14*u)- (document.body.classList.contains('portrait')?8:0);
    g.shadowBlur=0;
    // Throttle + G only when meaningful
    const gStr=Math.abs(f.G-1)>0.15?`  ${f.G.toFixed(1)}G`:'';
    text(`POT ${thr}%${ab}${gStr}`,cx,secY-14*u,11,'center',C.soft,500);
    text(`ASSIST. ${{off:'DESL.',low:'BAIXA',high:'ALTA'}[al]||'BAIXA'}`,cx,secY,10,'center',C.dim,500);

    // ─── Combat overlay (Cycle 3-3): targets, radar, weapons ───
    if(combat&&(combat.mission||combat.aliveEnemies().length||combat.threat>0))
      this._drawCombat(g,f,view,combat,u,C,cx,cy,w,h,text,line);

    // ─── Critical warnings (contextual, top-centre) ───
    this._drawWarnings(g,f,warnings,u,C,cx,view.cockpit?h*0.20:h*0.175,text);

    // ─── Landing slope cue (only when relevant) ───
    if(view.cockpit){
      const along=f.pos[2]-(WORLD.runway.len/2-380);
      if(f.gearDown&&!f.onGround&&along>-200&&along<12000&&Math.abs(f.pos[0])<2500){
        const slope=Math.atan2(f.pos[1]-WORLD.fieldY-f.def.gearHeight,Math.max(1,along))/DEG;
        const msg=slope>3.5?'ALTO':slope<2.5?'BAIXO':'NA RAMPA';
        const col=msg==='NA RAMPA'?C.prim:C.caut;
        text(msg,cx,h*0.62,13,'center',col,600);
      }
    }

    g.shadowBlur=0;
  }

  _drawCombat(g,f,view,combat,u,C,cx,cy,w,h,text,line){
    const focal=(h/2)/Math.tan(view.fov/2);
    const inv=Q.conj(view.q);
    const project=pos=>{
      const rel=V.sub(pos,view.pos),c=Q.rot(inv,rel);
      if(c[2]>-4)return null;
      return [cx+c[0]/-c[2]*focal,cy-c[1]/-c[2]*focal,V.len(rel)];
    };
    // Enemy markers: box + distance; selected/locked highlighted.
    for(const e of combat.aliveEnemies()){
      const p=project(e.flight.pos);
      const dist=V.len(V.sub(e.flight.pos,f.pos));
      const selected=combat.selected===e;
      const locked=selected&&combat.lockState==='locked';
      if(!p||p[0]<24||p[0]>w-24||p[1]<24||p[1]>h-24){
        // Off-screen direction arrow clamped to the screen edge.
        const rel=Q.rot(inv,V.sub(e.flight.pos,view.pos));
        const ang=Math.atan2(rel[0],-rel[2]);
        const ex=clamp(cx+Math.sin(ang)*Math.min(w,h)*0.42,26,w-26);
        const ey=clamp(cy-Math.cos(ang)*Math.min(w,h)*0.34,26,h-26);
        g.strokeStyle=selected?C.caut:C.warn;
        line(ex-6*u,ey,ex+6*u,ey,1.6);line(ex,ey-6*u,ex,ey+6*u,1.6);
        continue;
      }
      const size=clamp(9000/Math.max(dist,60),9,42)*u;
      g.strokeStyle=locked?'#ff5040':selected?C.caut:C.warn;
      const x=p[0],y=p[1],s2=size/2;
      // corner brackets
      for(const [sx,sy] of [[-1,-1],[1,-1],[-1,1],[1,1]]){
        line(x+sx*s2,y+sy*s2,x+sx*s2-sx*size*0.32,y+sy*s2,1.7);
        line(x+sx*s2,y+sy*s2,x+sx*s2,y+sy*s2-sy*size*0.32,1.7);
      }
      if(selected){
        text(`${(dist/1000).toFixed(1)} km`,x,y+s2+11*u,10,'center',locked?'#ff5040':C.caut,600);
        // Lock progress arc / locked diamond.
        if(combat.lockState==='acquiring'){
          g.strokeStyle=C.caut;g.lineWidth=2*u;g.beginPath();
          g.arc(x,y,s2+7*u,-Math.PI/2,-Math.PI/2+combat.lockProgress*Math.PI*2);g.stroke();
          text('TRAVANDO',x,y-s2-12*u,10,'center',C.caut,700);
        }else if(locked){
          g.strokeStyle='#ff5040';
          line(x,y-s2-14*u,x+8*u,y-s2-6*u,1.8);line(x+8*u,y-s2-6*u,x,y-s2+2*u,1.8);
          line(x,y-s2+2*u,x-8*u,y-s2-6*u,1.8);line(x-8*u,y-s2-6*u,x,y-s2-14*u,1.8);
          text('TRAVADO',x,y-s2-22*u,10,'center','#ff5040',700);
        }
        // Cannon lead reticle.
        if(dist<2600){
          const lead=leadPoint(f.pos,f.vel,e.flight.pos,e.flight.vel,980);
          const lp=project(lead);
          if(lp){g.strokeStyle=C.prim;g.beginPath();g.arc(lp[0],lp[1],7*u,0,Math.PI*2);g.stroke();
            line(lp[0]-11*u,lp[1],lp[0]-4*u,lp[1],1.4);line(lp[0]+4*u,lp[1],lp[0]+11*u,lp[1],1.4);}
        }
      }
    }
    // Patrol waypoint marker.
    if(combat.mission&&combat.mission.type==='patrol'
       &&combat.waypointIdx<combat.waypoints.length){
      const wp=combat.waypoints[combat.waypointIdx],p=project(wp);
      const d=V.len(V.sub(wp,f.pos));
      if(p){g.strokeStyle=C.info;g.beginPath();g.arc(p[0],p[1],16*u,0,Math.PI*2);g.stroke();
        text(`PONTO ${combat.waypointIdx+1} · ${(d/1000).toFixed(1)} km`,p[0],p[1]+26*u,10,'center',C.info,600);}
    }
    // Radar scope (heading-up), top-right: mission box owns top-left,
    // touch cluster owns bottom-right, so nothing overlaps.
    const range=12000,rr=Math.min(62*u,h*0.11),rx=w-rr-16*u,ry=rr+64*u;
    g.fillStyle='rgba(4,14,10,.55)';g.strokeStyle=C.dim;g.lineWidth=1.2*u;
    g.beginPath();g.arc(rx,ry,rr,0,Math.PI*2);g.fill();g.stroke();
    g.beginPath();g.arc(rx,ry,rr*0.55,0,Math.PI*2);g.stroke();
    line(rx-rr,ry,rx+rr,ry,0.8);line(rx,ry-rr,rx,ry+rr,0.8);
    text('RADAR',rx,ry-rr-9*u,9,'center',C.dim,600);
    // own ship triangle
    g.fillStyle=C.prim;g.beginPath();
    g.moveTo(rx,ry-6*u);g.lineTo(rx-4*u,ry+5*u);g.lineTo(rx+4*u,ry+5*u);g.closePath();g.fill();
    for(const c of combat.radarContacts(f,range)){
      const x=rx+c.x*rr,y=ry+c.y*rr;
      g.fillStyle=c.locked?'#ff5040':c.selected?C.caut:C.warn;
      g.beginPath();g.arc(x,y,(c.selected?4:3)*u,0,Math.PI*2);g.fill();
      if(c.altDiff>180)text('+',x+7*u,y,10,'center',C.soft);
      else if(c.altDiff<-180)text('−',x+7*u,y,10,'center',C.soft);
    }
    if(combat.mission&&combat.mission.type==='patrol'
       &&combat.waypointIdx<combat.waypoints.length){
      const wp=combat.waypoints[combat.waypointIdx];
      const e2=Q.toEuler(f.q),cos=Math.cos(-e2.psi),sin=Math.sin(-e2.psi);
      const dx=wp[0]-f.pos[0],dz=wp[2]-f.pos[2];
      const x=rx+clamp((dx*cos-dz*sin)/range,-1,1)*rr;
      const y=ry+clamp((dx*sin+dz*cos)/range,-1,1)*rr;
      g.strokeStyle=C.info;g.beginPath();g.arc(x,y,5*u,0,Math.PI*2);g.stroke();
    }
    // Weapons + score strip (bottom-centre, above assist readout).
    const wy=h-Math.max(52,48*u);
    const heatCol=combat.overheated?C.warn:combat.cannonHeat>0.7?C.caut:C.prim;
    text(`CANHÃO ${Math.floor(combat.cannonAmmo)}`,cx-92*u,wy,11,'center',heatCol,600);
    g.fillStyle='rgba(255,255,255,.14)';g.fillRect(cx-128*u,wy+8*u,72*u,4*u);
    g.fillStyle=heatCol;g.fillRect(cx-128*u,wy+8*u,72*u*combat.cannonHeat,4*u);
    const mslCol=combat.lockState==='locked'?'#ff5040':C.prim;
    text(`MÍSSEIS ${combat.missileAmmo}`,cx+92*u,wy,11,'center',mslCol,600);
    // Missile resupply progress (45 s rule made visible, not changed).
    if(combat.missileAmmo<4){
      g.fillStyle='rgba(255,255,255,.14)';g.fillRect(cx+56*u,wy+8*u,72*u,4*u);
      g.fillStyle=C.info;g.fillRect(cx+56*u,wy+8*u,72*u*clamp(combat.missileReload/45,0,1),4*u);
    }
    text(`SINALIZ. ${combat.flares}`,cx+170*u,wy,11,'center',
      combat.flares>0?C.prim:C.warn,600);
    // Selected-target data block: type, role, closure, integrity.
    const ti=combat.targetInfo?combat.targetInfo(f):null;
    if(ti){
      const roleLabel=(typeof ENEMY_ROLES!=='undefined'&&ENEMY_ROLES[ti.role])
        ?ENEMY_ROLES[ti.role].label:ti.role;
      const tx=w-16*u,ty=ry+rr+34*u;
      text(`${ti.enemy.type==='vanta'?'AV-31':'AV-16'} · ${roleLabel}`,tx,ty,11,'right',C.caut,700);
      text(`${(ti.dist/1000).toFixed(1)} km · fechando ${Math.round(ti.closure*1.944)} kt`,tx,ty+15*u,10,'right',C.soft,600);
      g.fillStyle='rgba(255,255,255,.14)';g.fillRect(tx-92*u,ty+24*u,92*u,5*u);
      g.fillStyle=ti.integrity>0.6?C.prim:ti.integrity>0.4?C.caut:C.warn;
      g.fillRect(tx-92*u,ty+24*u,92*u*clamp(ti.integrity,0,1),5*u);
    }
    // Own-ship damage silhouette (compact, bottom-left above the stick
    // on desktop; on touch it sits clear of the cluster at bottom-right).
    this._drawDamage(g,f,u,C,w,h,text);
    if(combat.mission)
      text(`PONTOS ${combat.score}`,cx,wy,11,'center',C.info,700);
    if(combat.threat>=2){
      text('⚠ MÍSSIL VINDO — SINALIZADOR (J)',cx,h*0.30,16,'center','#ff5040',800);
      const m=combat.missiles.find(x=>x.active&&x.target==='player');
      if(m){
        const rel=Q.rot(Q.conj(f.q),V.sub(m.pos,f.pos));
        const ang=Math.atan2(rel[0],-rel[2]);
        const ex=cx+Math.sin(ang)*54*u,ey=h*0.30+34*u-Math.cos(ang)*22*u;
        g.strokeStyle='#ff5040';g.lineWidth=2*u;g.beginPath();
        g.arc(cx,h*0.30+34*u,26*u,0,Math.PI*2);g.stroke();
        line(cx,h*0.30+34*u,ex,ey,2);
      }
    }
    else if(combat.threat>=1)text('AMEAÇA',cx,h*0.30,13,'center',C.caut,700);
  }

  _drawDamage(g,f,u,C,w,h,text){
    const x0=w-118*u,y0=h-118*u,s=92*u;
    const col=k=>f.health[k]>0.8?'rgba(47,125,85,.85)':f.health[k]>0.45?'rgba(216,161,29,.9)':'rgba(226,69,59,.95)';
    const poly=(pts,c)=>{g.fillStyle=c;g.beginPath();
      pts.forEach((p,i)=>i?g.lineTo(x0+p[0]*s,y0+p[1]*s):g.moveTo(x0+p[0]*s,y0+p[1]*s));
      g.closePath();g.fill();};
    poly([[.5,.05],[.56,.3],[.56,.78],[.44,.78],[.44,.3]],col('body'));
    poly([[.44,.42],[.2,.58],[.2,.68],[.44,.64]],col('lwing'));
    poly([[.56,.42],[.8,.58],[.8,.68],[.56,.64]],col('rwing'));
    if(!(f.detached&&f.detached.tipL))poly([[.2,.58],[.04,.7],[.04,.76],[.2,.68]],col('tipL'));
    if(!(f.detached&&f.detached.tipR))poly([[.8,.58],[.96,.7],[.96,.76],[.8,.68]],col('tipR'));
    poly([[.44,.74],[.28,.9],[.72,.9],[.56,.74]],col('tail'));
    const twin=f.isTwin&&f.isTwin();
    g.fillStyle=col(twin?'engineL':'engine');g.fillRect(x0+.44*s,y0+.78*s,.055*s,.12*s);
    g.fillStyle=col(twin?'engineR':'engine');g.fillRect(x0+.505*s,y0+.78*s,.055*s,.12*s);
    if(f.fireLevel&&f.fireLevel()>0.05)text('FOGO',x0+.5*s,y0+.2*s,11,'center','#ff5040',800);
  }

  _drawCockpitLadder(g,f,view,e,u,C,cx,cy,h,w,text,line){
    const inv=Q.conj(view.q);
    const focal=(h/2)/Math.tan(view.fov/2);
    const project=dir=>{
      const c=Q.rot(inv,dir);
      return c[2]<-0.12?[cx+c[0]/-c[2]*focal,cy-c[1]/-c[2]*focal]:null;
    };
    const dirAt=(az,el)=>[Math.sin(az)*Math.cos(el),Math.sin(el),-Math.cos(az)*Math.cos(el)];

    g.save();
    g.beginPath();
    g.rect(cx-h*0.34,h*0.12,h*0.68,h*0.52);
    g.clip();

    g.strokeStyle=C.line;
    for(let p=-70;p<=70;p+=5){
      if(p===0)continue;
      const half=p%10===0?5.5*DEG:3.2*DEG;
      const gap=1.5*DEG;
      for(const s of[-1,1]){
        const a=project(dirAt(e.psi+s*gap,p*DEG));
        const b=project(dirAt(e.psi+s*half,p*DEG));
        if(!a||!b)continue;
        g.setLineDash(p<0?[5,4]:[]);
        line(a[0],a[1],b[0],b[1],1.25);
        g.setLineDash([]);
        if(p%10===0)text(String(p),b[0]+s*12*u,b[1],11,s>0?'left':'right',C.dim);
      }
    }
    // Horizon
    const ha=project(dirAt(e.psi-18*DEG,0)),hb=project(dirAt(e.psi+18*DEG,0));
    if(ha&&hb){g.strokeStyle=C.prim;line(ha[0],ha[1],hb[0],hb[1],1.8);}
    g.restore();

    // Boresight
    const bore=project(Q.rot(f.q,[0,0,-1]));
    if(bore){
      g.strokeStyle=C.prim;
      line(bore[0]-11*u,bore[1],bore[0]-3.5*u,bore[1],1.6);
      line(bore[0]+3.5*u,bore[1],bore[0]+11*u,bore[1],1.6);
      line(bore[0],bore[1]-9*u,bore[0],bore[1]-3.5*u,1.6);
    }
    // Flight path marker
    if(f.tas>12){
      const v=project(V.norm(f.vel));
      if(v){
        g.strokeStyle=C.prim;
        g.beginPath();g.arc(v[0],v[1],6.5*u,0,Math.PI*2);g.stroke();
        line(v[0]-18*u,v[1],v[0]-6.5*u,v[1],1.4);
        line(v[0]+6.5*u,v[1],v[0]+18*u,v[1],1.4);
        line(v[0],v[1]-6.5*u,v[0],v[1]-13*u,1.4);
      }
    }
  }

  _drawExternalAttitude(g,f,bank,pitch,u,C,cx,cy,text,line){
    // Compact bank + pitch cue so chase view isn't naked
    const r=Math.min(42*u,this.h*0.07);
    g.save();
    g.translate(cx,cy);
    g.rotate(-bank);
    g.strokeStyle=C.dim;
    g.lineWidth=1.2*u;
    // pitch ladder ticks
    const pDeg=pitch/DEG;
    for(let p=-20;p<=20;p+=10){
      if(p===0)continue;
      const y=-(p-pDeg)*1.15*u;
      if(Math.abs(y)>r*0.9)continue;
      g.beginPath();g.moveTo(-10*u,y);g.lineTo(10*u,y);g.stroke();
    }
    // horizon bar
    g.strokeStyle=C.prim;
    g.lineWidth=1.7*u;
    g.beginPath();g.moveTo(-r*1.1,pDeg*1.15*u);g.lineTo(r*1.1,pDeg*1.15*u);g.stroke();
    g.restore();

    // Fixed aircraft symbol
    g.strokeStyle=C.prim;
    g.lineWidth=1.8*u;
    line(cx-16*u,cy,cx-5*u,cy);
    line(cx+5*u,cy,cx+16*u,cy);
    line(cx,cy,cx,cy+8*u);
    g.beginPath();g.arc(cx,cy,3.2*u,0,Math.PI*2);g.stroke();
  }

  _drawHeading(g,hdg,u,C,cx,hy,w,text,line){
    const hw=Math.min(280*u,w*0.28);
    g.save();
    g.beginPath();g.rect(cx-hw/2,hy-22*u,hw,46*u);g.clip();
    g.strokeStyle=C.line;
    for(let d=Math.floor((hdg-35)/5)*5;d<=hdg+35;d+=5){
      const x=cx+(d-hdg)*(hw/70);
      const n=(d+360)%360;
      const maj=n%10===0;
      line(x,hy,x,hy+(maj?7:4)*u,maj?1.5:1.1);
      if(maj){
        const label={0:'N',90:'L',180:'S',270:'O'}[n]||String(Math.round(n/10)).padStart(2,'0');
        text(label,x,hy-11*u,11,'center',C.dim);
      }
    }
    g.restore();
    // caret + numeric
    g.strokeStyle=C.prim;
    line(cx,hy+9*u,cx-4.5*u,hy+16*u,1.5);
    line(cx,hy+9*u,cx+4.5*u,hy+16*u,1.5);
    text(String(Math.round(hdg)%360).padStart(3,'0'),cx,hy+26*u,13,'center',C.prim,700);
  }

  _drawSpeedBox(g,kt,x,y,u,C,text,line,f){
    const bw=58*u,bh=28*u;
    g.fillStyle=C.bg;
    g.strokeStyle=C.line;
    g.lineWidth=1.2*u;
    g.fillRect(x-bw,y-bh/2,bw,bh);
    g.strokeRect(x-bw,y-bh/2,bw,bh);
    text(String(Math.round(kt)),x-bw/2,y+1,17,'center',C.prim,700);
    text('KT',x-bw/2,y-bh/2-9*u,9,'center',C.dim,500);
    // subtle secondary: Mach when high
    if(f.mach>0.45)text('M '+f.mach.toFixed(2),x-bw/2,y+bh/2+11*u,10,'center',C.soft);
  }

  _drawAltBox(g,ft,aglFt,x,y,u,C,text,line,f){
    const bw=64*u,bh=28*u;
    g.fillStyle=C.bg;
    g.strokeStyle=C.line;
    g.lineWidth=1.2*u;
    g.fillRect(x,y-bh/2,bw,bh);
    g.strokeRect(x,y-bh/2,bw,bh);
    text(String(Math.round(ft)),x+bw/2,y+1,17,'center',C.prim,700);
    text('FT',x+bw/2,y-bh/2-9*u,9,'center',C.dim,500);
    // AGL when low
    if(aglFt<2500)text('SOLO '+Math.round(aglFt),x+bw/2,y+bh/2+11*u,10,'center',C.soft);
  }

  _drawWarnings(g,f,warnings,u,C,cx,wy,text){
    const blink=this.reduceFlash?1:(performance.now()/240|0)%2;
    let y=wy;
    const alert=(msg,col)=>{
      if(!blink)return;
      text(msg,cx,y,18,'center',col,700);
      y+=22*u;
    };
    if(warnings.pull)alert('PUXE!',C.warn);
    if(warnings.stall)alert('ESTOL',C.warn);
    if(f.fireLevel&&f.fireLevel()>0.05)alert('FOGO',C.warn);
    if(warnings.gear)alert('TREM!',C.caut);
    if(Math.min(f.health.lwing,f.health.rwing)<0.45)
      alert(f.health.lwing<f.health.rwing?'ASA ESQ':'ASA DIR',C.caut);
    if(f.health.tail<0.45)alert('CAUDA',C.caut);

    const twin=typeof f.isTwin==='function'&&f.isTwin();
    const eng=twin?Math.min(f.health.engineL,f.health.engineR):f.health.engine;
    if(eng<0.55){
      let msg='MOTOR';
      if(eng<=0.05)msg='MOTOR PARADO';
      else if(twin&&(f.health.engineL<0.55)!==(f.health.engineR<0.55))
        msg=f.health.engineL<0.55?'MOTOR ESQ':'MOTOR DIR';
      alert(msg,C.caut);
    }
    // Over-G caution (subtle)
    if(Math.abs(f.G)>7.5)alert('EXCESSO DE G',C.caut);
  }
}
