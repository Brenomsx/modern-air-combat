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

  draw(f,view,warnings,world){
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
    const ab=f.boosting?' AB':(f.spool>0.86?' AB':'');
    const al=(f.opts&&f.opts.assistLevel)||'low';
    const secY=h-Math.max(16,14*u)- (document.body.classList.contains('portrait')?8:0);
    g.shadowBlur=0;
    // Throttle + G only when meaningful
    const gStr=Math.abs(f.G-1)>0.15?`  ${f.G.toFixed(1)}G`:'';
    text(`THR ${thr}%${ab}${gStr}`,cx,secY-14*u,11,'center',C.soft,500);
    text(`ASSIST ${al.toUpperCase()}`,cx,secY,10,'center',C.dim,500);

    // ─── Critical warnings (contextual, top-centre) ───
    this._drawWarnings(g,f,warnings,u,C,cx,view.cockpit?h*0.20:h*0.175,text);

    // ─── Landing slope cue (only when relevant) ───
    if(view.cockpit){
      const along=f.pos[2]-(WORLD.runway.len/2-380);
      if(f.gearDown&&!f.onGround&&along>-200&&along<12000&&Math.abs(f.pos[0])<2500){
        const slope=Math.atan2(f.pos[1]-WORLD.fieldY-f.def.gearHeight,Math.max(1,along))/DEG;
        const msg=slope>3.5?'HIGH':slope<2.5?'LOW':'ON GS';
        const col=msg==='ON GS'?C.prim:C.caut;
        text(msg,cx,h*0.62,13,'center',col,600);
      }
    }

    g.shadowBlur=0;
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
        const label={0:'N',90:'E',180:'S',270:'W'}[n]||String(Math.round(n/10)).padStart(2,'0');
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
    if(aglFt<2500)text('R '+Math.round(aglFt),x+bw/2,y+bh/2+11*u,10,'center',C.soft);
  }

  _drawWarnings(g,f,warnings,u,C,cx,wy,text){
    const blink=(performance.now()/240|0)%2;
    let y=wy;
    const alert=(msg,col)=>{
      if(!blink)return;
      text(msg,cx,y,18,'center',col,700);
      y+=22*u;
    };
    if(warnings.pull)alert('PULL UP',C.warn);
    if(warnings.stall)alert('STALL',C.warn);
    if(f.fireLevel&&f.fireLevel()>0.05)alert('FIRE',C.warn);
    if(warnings.gear)alert('GEAR',C.caut);
    if(Math.min(f.health.lwing,f.health.rwing)<0.45)
      alert(f.health.lwing<f.health.rwing?'L WING':'R WING',C.caut);
    else if(f.health.tail<0.45)alert('TAIL',C.caut);

    const twin=typeof f.isTwin==='function'&&f.isTwin();
    const eng=twin?Math.min(f.health.engineL,f.health.engineR):f.health.engine;
    if(eng<0.55){
      let msg='ENGINE';
      if(eng<=0.05)msg='ENGINE OUT';
      else if(twin&&(f.health.engineL<0.55)!==(f.health.engineR<0.55))
        msg=f.health.engineL<0.55?'L ENG':'R ENG';
      alert(msg,C.caut);
    }
    // Over-G caution (subtle)
    if(Math.abs(f.G)>7.5)alert('OVER-G',C.caut);
  }
}
