'use strict';
/**
 * Operação Redesign AAA — minimal console-style HUD (Ace Combat reference).
 * The aircraft and scenery are the protagonists: no boxes, panels, tapes or
 * consoles. Permanent layer is four thin readings (speed, altitude, heading,
 * centre reticle) plus an integrity thread; everything else is contextual —
 * radar/weapons only in combat, one alert at a time, damage only when
 * critical. Presentation only: no mechanics or frozen rules change here
 * (lock 1.15 s and missile resupply 45 s are merely displayed).
 */
const HUD_C={
  prim:'#eef6ff',                    // near-white primary
  accent:'#8fd8ff',                  // light cyan: selection / information
  dim:'rgba(198,226,248,.55)',
  soft:'rgba(214,236,252,.78)',
  caut:'#ffb84d',                    // amber: caution only
  warn:'#ff5546',                    // red: real danger only
  enemy:'rgba(255,96,82,.72)',
  radarBg:'rgba(6,16,24,.38)',
  radarRim:'rgba(160,214,252,.34)',
  thread:'rgba(255,255,255,.14)'
};
const HUD_MONO='ui-monospace,Menlo,"Cascadia Mono",monospace';
const HUD_SANS='system-ui,"Segoe UI",Roboto,sans-serif';
const HUD_CARDINALS=[[0,'N'],[45,'NE'],[90,'L'],[135,'SE'],
                     [180,'S'],[225,'SO'],[270,'O'],[315,'NO']];

class Hud{
  constructor(canvas){
    this.c=canvas;
    this.g=canvas.getContext('2d');
    this.w=0;this.h=0;this.dpr=1;this.scale=1;this.insets={top:0,bottom:0,left:0,right:0};
    this.reduceFlash=false; // set externally from settings
    this._fontCache={};
  }
  // Skyline: o HUD entra no orçamento de resolução do GL (o shell passa o
  // teto; piso de legibilidade 1,0). Antes era DPR 2 fixo, fora do
  // adaptativo — ~1,12 Mpx/frame em 780x360 redesenhados com shadowBlur.
  resize(w,h,dprCap,insets){
    // Teto próprio de megapixels: 1080x1920 não redesenha 2,3-4,6 Mpx.
    const d=clamp(Math.min(window.devicePixelRatio||1,dprCap||1.5,
      Math.sqrt(HUD_MAX_PIXELS/Math.max(1,w*h))),0.5,1.5);
    this.dpr=d;
    this.w=w;this.h=h;
    if(insets)this.insets=insets;
    this.c.width=Math.round(w*d);this.c.height=Math.round(h*d);
    this.g.setTransform(d,0,0,d,0,0);
  }
  clear(){this.g.clearRect(0,0,this.w,this.h);}

  draw(f,view,warnings,world,combat){
    const g=this.g,w=this.w,h=this.h,C=HUD_C;
    this.clear();
    const e=Q.toEuler(f.q);
    const hdg=((e.psi/DEG)+360)%360;
    // VERTICAL FIRST: zonas do layoutFor (fonte única). Retrato usa
    // escala própria (número principal >=20px em celular); paisagem
    // mantém a fórmula histórica.
    const touch=document.body.classList.contains('touch-controls');
    const ins=this.insets||{};
    const key=w+'x'+h+'|'+ins.top+','+ins.bottom+','+ins.left+','+ins.right+
      '|'+(touch?1:0)+'|'+(this.scale||1);
    if(this._layoutKey!==key){
      this._layoutKey=key;
      this.layout=layoutFor(w,h,ins,touch,this.scale||1);
    }
    const L=this.layout;
    const u=L.u,portrait=L.portrait;
    const now=performance.now();
    const cx=w/2,cy=h/2;
    const kt=f.ias*1.944;
    const ft=f.pos[1]*3.281;
    const aglFt=Math.max(0,(f.pos[1]-Math.max(0,world.height(f.pos[0],f.pos[2]))-f.def.gearHeight)*3.281);

    // Helpers — mono for numbers (tabular), light sans for labels/alerts.
    const text=(t,x,y,s,align='center',col=C.prim,weight=600,mono=true,ls=0)=>{
      const px=Math.max(L.fontFloor,Math.round(s*u));
      const fk=weight+'|'+px+'|'+(mono?1:0);
      g.font=this._fontCache[fk]||(this._fontCache[fk]=
        `${weight} ${px}px ${mono?HUD_MONO:HUD_SANS}`);
      g.textAlign=align;g.textBaseline='middle';
      if(ls)g.letterSpacing=(ls*u)+'px';
      // Sombra por offset (1 cópia escura) em vez de shadowBlur por glifo.
      g.fillStyle='rgba(0,0,0,.55)';g.fillText(t,x+1,y+1);
      g.fillStyle=col;g.fillText(t,x,y);
      if(ls)g.letterSpacing='0px';
    };
    const line=(a,b,c,d,lw=1.3)=>{
      g.beginPath();g.moveTo(a,b);g.lineTo(c,d);
      g.lineWidth=Math.max(1,lw*u);g.stroke();
    };

    g.shadowBlur=0; // Skyline: sem blur por frame; sombra é offset no text()
    g.strokeStyle=C.prim;
    g.fillStyle=C.prim;

    // ─── Centre reticle: boresight + flight-path marker ───
    // Pitch ladder only in the cockpit, thin and short; outside views get
    // just the discreet symbol.
    this._drawReticle(g,f,view,e,u,C,cx,cy,w,h,text,line,L);

    // ─── Heading, top-centre: number + neighbouring cardinals, no tape ───
    const hy=L.heading.cy;
    this._drawHeading(g,hdg,u,C,cx,hy,text,line);

    // ─── Speed (left) / altitude (right): bare numbers, no boxes ───
    this._drawSpeed(g,kt,L.speed.cx,L.speed.cy,u,C,text,f,L);
    this._drawAlt(g,ft,aglFt,L.altitude.cx,L.altitude.cy,u,C,text,f,L);

    // ─── Integrity thread under the reticle + contextual PC / G ───
    this._drawIntegrity(g,f,u,C,cx,cy,text);

    // ─── Combat layer: only with a mission, live enemies or a threat ───
    const enemies=combat?combat.aliveEnemies():null;
    if(combat&&(combat.mission||enemies.length||combat.threat>0))
      this._drawCombat(g,f,view,combat,enemies,u,C,cx,cy,w,h,text,line,now,L);

    // ─── One alert at a time, upper-centre, by priority ───
    this._drawAlert(g,f,warnings,combat,u,C,cx,L.alert.cy,text,line,now);

    // ─── Landing slope cue (only when relevant; logic unchanged) ───
    if(view.cockpit){
      const along=f.pos[2]-(WORLD.runway.len/2-380);
      if(f.gearDown&&!f.onGround&&along>-200&&along<12000&&Math.abs(f.pos[0])<2500){
        const slope=Math.atan2(f.pos[1]-WORLD.fieldY-f.def.gearHeight,Math.max(1,along))/DEG;
        const msg=slope>3.5?'ALTO':slope<2.5?'BAIXO':'NA RAMPA';
        text(msg,cx,cy+62*u,12,'center',msg==='NA RAMPA'?C.accent:C.caut,600,false,2);
      }
    }

    g.shadowBlur=0;
    g.globalAlpha=1;
  }

  _drawReticle(g,f,view,e,u,C,cx,cy,w,h,text,line,L){
    const inv=Q.conj(view.q);
    const focal=(h/2)/Math.tan(view.fov/2);
    const project=dir=>{
      const c=Q.rot(inv,dir);
      return c[2]<-0.12?[cx+c[0]/-c[2]*focal,cy-c[1]/-c[2]*focal]:null;
    };

    if(view.cockpit){
      // Thin, short pitch ladder: ±40° in 10° steps, narrow segments.
      const dirAt=(az,el)=>[Math.sin(az)*Math.cos(el),Math.sin(el),-Math.cos(az)*Math.cos(el)];
      g.save();
      const clipW=L&&L.portrait?Math.min(w*0.62,420*u):Math.min(w*0.44,380*u);
      const bandTop=L&&L.portrait?h*0.18:h*0.14;
      const bandH=L&&L.portrait?h*0.44:h*0.54;
      g.beginPath();g.rect(cx-clipW/2,bandTop,clipW,bandH);g.clip();
      g.strokeStyle=C.dim;
      for(let p=-40;p<=40;p+=10){
        if(p===0)continue;
        for(const s of[-1,1]){
          const a=project(dirAt(e.psi+s*1.4*DEG,p*DEG));
          const b=project(dirAt(e.psi+s*6*DEG,p*DEG));
          if(!a||!b)continue;
          if(a[1]<bandTop-4||a[1]>bandTop+bandH+4)continue;
          if(p<0)g.setLineDash([4,4]);
          line(a[0],a[1],b[0],b[1],1.1);
          g.setLineDash([]);
          if(p%20===0)
            text(String(p),b[0]+s*11*u,b[1],10,s>0?'left':'right',C.dim,500);
        }
      }
      // Horizon, short.
      const ha=project(dirAt(e.psi-9*DEG,0)),hb=project(dirAt(e.psi+9*DEG,0));
      if(ha&&hb){g.strokeStyle=C.soft;line(ha[0],ha[1],hb[0],hb[1],1.4);}
      g.restore();
    }

    // Boresight: small centre symbol (clamped so it never leaves the view).
    const bore=project(Q.rot(f.q,[0,0,-1]));
    const bx=bore?clamp(bore[0],cx-w*0.18,cx+w*0.18):cx;
    const by=bore?clamp(bore[1],cy-h*0.18,cy+h*0.18):cy;
    g.strokeStyle=C.prim;
    line(bx-13*u,by,bx-4*u,by,1.5);
    line(bx+4*u,by,bx+13*u,by,1.5);
    line(bx,by-10*u,bx,by-4*u,1.5);
    g.fillStyle=C.prim;
    g.beginPath();g.arc(bx,by,1.4*u,0,Math.PI*2);g.fill();

    // Flight-path marker, only when it is actually on screen.
    if(f.tas>12){
      const v=project(V.norm(f.vel));
      if(v&&v[0]>16&&v[0]<w-16&&v[1]>16&&v[1]<h-16){
        g.strokeStyle=C.accent;
        g.beginPath();g.arc(v[0],v[1],5.5*u,0,Math.PI*2);
        g.lineWidth=Math.max(1,1.3*u);g.stroke();
        line(v[0]-14*u,v[1],v[0]-5.5*u,v[1],1.2);
        line(v[0]+5.5*u,v[1],v[0]+14*u,v[1],1.2);
        line(v[0],v[1]-5.5*u,v[0],v[1]-11*u,1.2);
      }
    }
  }

  _drawHeading(g,hdg,u,C,cx,hy,text,line){
    // Neighbouring cardinals fade in/out by angular distance — no tape.
    for(const [deg,label] of HUD_CARDINALS){
      const delta=((deg-hdg+540)%360)-180;
      const ad=Math.abs(delta);
      if(ad<8||ad>50)continue;
      const alpha=(0.62*(1-ad/58)).toFixed(2);
      text(label,cx+delta*1.15*u,hy,11,'center',
        `rgba(198,226,248,${alpha})`,600,false,1);
    }
    g.strokeStyle=C.accent;
    line(cx,hy-13*u,cx,hy-8*u,1.4); // caret tick above the number
    text(String(Math.round(hdg)%360).padStart(3,'0'),cx,hy,17,'center',C.prim,600);
  }

  _drawSpeed(g,kt,x,y,u,C,text,f,L){
    const num=String(Math.round(kt)),size=L&&L.portrait?26:24;
    if(L&&L.portrait)text('KT',x,y-20*u,10,'center',C.dim,600,false,2);
    text(num,x,y,size,'center',C.prim,600);
    if(!(L&&L.portrait)){
      g.font=`600 ${Math.max(7,Math.round(24*u))}px ${HUD_MONO}`;
      const half=g.measureText(num).width/2;
      text('KT',x+half+5*u,y-7*u,10,'left',C.dim,600,false,1);
    }
    if(f.mach>0.45)
      text('M '+f.mach.toFixed(2),x,y+19*u,11,'center',C.soft,500);
  }

  _drawAlt(g,ft,aglFt,x,y,u,C,text,f,L){
    const num=String(Math.round(ft)),size=L&&L.portrait?26:24;
    if(L&&L.portrait)text('FT',x,y-20*u,10,'center',C.dim,600,false,2);
    text(num,x,y,size,'center',C.prim,600);
    if(!(L&&L.portrait)){
      g.font=`600 ${Math.max(7,Math.round(24*u))}px ${HUD_MONO}`;
      const half=g.measureText(num).width/2;
      text('FT',x+half+5*u,y-7*u,10,'left',C.dim,600,false,1);
    }
    if(!f.onGround&&aglFt<2000) // height above ground only when low
      text('SOLO '+Math.round(aglFt),x,y+19*u,11,'center',
        aglFt<500?C.caut:C.soft,500);
  }

  _drawIntegrity(g,f,u,C,cx,cy,text){
    // One thin thread under the reticle; colour carries the damage state,
    // no permanent number and no silhouette.
    const hh=f.health;
    const twin=typeof f.isTwin==='function'&&f.isTwin();
    const eng=twin?(hh.engineL+hh.engineR)/2:hh.engine;
    const integrity=clamp(0.30*hh.body+0.15*hh.lwing+0.15*hh.rwing
                          +0.15*hh.tail+0.25*eng,0,1);
    const tw=64*u,tx=cx-tw/2,ty=cy+30*u,th=Math.max(1.5,2*u);
    g.shadowBlur=0;
    g.fillStyle=C.thread;g.fillRect(tx,ty,tw,th);
    g.fillStyle=integrity>0.65?C.accent:integrity>0.4?C.caut:C.warn;
    g.globalAlpha=integrity>0.9?0.45:0.95; // barely there while healthy
    g.fillRect(tx,ty,tw*integrity,th);
    g.globalAlpha=1;
    g.shadowBlur=0;

    // Power/G only when they mean something: afterburner on, or |G-1| large.
    let ctx='';
    if(f.boosting)ctx='PC';
    if(Math.abs(f.G-1)>0.7)ctx+=(ctx?' · ':'')+f.G.toFixed(1)+'G';
    if(ctx)
      text(ctx,cx,ty+15*u,11,'center',
        Math.abs(f.G)>6?C.caut:C.soft,600,true,1);
  }

  _drawCombat(g,f,view,combat,enemies,u,C,cx,cy,w,h,text,line,now,L){
    const focal=(h/2)/Math.tan(view.fov/2);
    const inv=Q.conj(view.q);
    const project=pos=>{
      const rel=V.sub(pos,view.pos),c=Q.rot(inv,rel);
      if(c[2]>-4)return null;
      return [cx+c[0]/-c[2]*focal,cy-c[1]/-c[2]*focal];
    };
    // Edge chevron pointing out of the screen toward an off-screen contact.
    const chevron=(pos,col,size)=>{
      const rel=Q.rot(inv,V.sub(pos,view.pos));
      const ang=Math.atan2(rel[0],-rel[2]); // bottom of screen = behind
      const ex=clamp(cx+Math.sin(ang)*(L&&L.portrait?w*0.44:Math.min(w,h)*0.44),24,w-24);
      const ey=clamp(cy-Math.cos(ang)*(L&&L.portrait?h*0.44:Math.min(w,h)*0.38),
        L&&L.portrait?L.objective.bottom+16:24,
        L&&L.portrait?L.touch.cluster.y-24:h-24);
      let dx=ex-cx,dy=ey-cy;
      const dl=Math.hypot(dx,dy)||1;dx/=dl;dy/=dl;
      g.strokeStyle=col;
      line(ex,ey,ex-dx*size-dy*size*0.62,ey-dy*size+dx*size*0.62,1.6);
      line(ex,ey,ex-dx*size+dy*size*0.62,ey-dy*size-dx*size*0.62,1.6);
    };

    // Enemy markers: thin corner brackets; distance only on the selected.
    const margin=Math.max(20,27*u); // brackets + labels stay on screen
    for(const en of enemies){
      const p=project(en.flight.pos);
      const dist=V.len(V.sub(en.flight.pos,f.pos));
      const selected=combat.selected===en;
      const locked=selected&&combat.lockState==='locked';
      if(!p||p[0]<margin||p[0]>w-margin||p[1]<margin||p[1]>h-margin){
        chevron(en.flight.pos,locked?C.warn:selected?C.caut:C.enemy,
          (selected?11:8)*u);
        continue;
      }
      const size=clamp(9000/Math.max(dist,60),9,42)*u;
      const x=p[0],y=p[1],s2=size/2,arm=size*0.3;
      g.strokeStyle=locked?C.warn:selected?C.caut:C.enemy;
      for(let sx=-1;sx<=1;sx+=2)for(let sy=-1;sy<=1;sy+=2){
        line(x+sx*s2,y+sy*s2,x+sx*s2-sx*arm,y+sy*s2,1.3);
        line(x+sx*s2,y+sy*s2,x+sx*s2,y+sy*s2-sy*arm,1.3);
      }
      if(!selected)continue;
      const tx=clamp(x,34*u,w-34*u); // labels never leave the screen
      text((dist/1000).toFixed(1)+' km',tx,Math.min(h-12,y+s2+12*u),11,
        'center',locked?C.warn:C.caut,600);
      // Lock arc + short state word above the marker.
      if(combat.lockState==='acquiring'){
        g.strokeStyle=C.thread;g.lineWidth=Math.max(1,1.6*u);
        g.beginPath();g.arc(x,y,s2+7*u,0,Math.PI*2);g.stroke();
        g.strokeStyle=C.caut;g.beginPath();
        g.arc(x,y,s2+7*u,-Math.PI/2,-Math.PI/2+combat.lockProgress*Math.PI*2);
        g.stroke();
        text('TRAVANDO',tx,Math.max(12,y-s2-15*u),11,'center',C.caut,700,false,2);
      }else if(locked){
        if(!this.reduceFlash)
          g.globalAlpha=0.72+0.28*Math.sin(now/160);
        g.strokeStyle=C.warn;g.lineWidth=Math.max(1,1.6*u);
        g.beginPath();g.arc(x,y,s2+7*u,0,Math.PI*2);g.stroke();
        g.globalAlpha=1;
        text('TRAVADO',tx,Math.max(12,y-s2-15*u),11,'center',C.warn,700,false,2);
      }
      // Cannon lead reticle.
      if(dist<2600){
        const lp=project(leadPoint(f.pos,f.vel,en.flight.pos,en.flight.vel,980));
        if(lp&&lp[0]>12&&lp[0]<w-12&&lp[1]>12&&lp[1]<h-12){
          g.strokeStyle=C.accent;g.lineWidth=Math.max(1,1.3*u);
          g.beginPath();g.arc(lp[0],lp[1],6*u,0,Math.PI*2);g.stroke();
          line(lp[0]-11*u,lp[1],lp[0]-6*u,lp[1],1.2);
          line(lp[0]+6*u,lp[1],lp[0]+11*u,lp[1],1.2);
          line(lp[0],lp[1]-11*u,lp[0],lp[1]-6*u,1.2);
          line(lp[0],lp[1]+6*u,lp[0],lp[1]+11*u,1.2);
        }
      }
    }

    // Patrol waypoint: discreet diamond + distance, chevron when off-screen.
    const hasWaypoint=combat.mission&&combat.mission.type==='patrol'
      &&combat.waypointIdx<combat.waypoints.length;
    if(hasWaypoint){
      const wp=combat.waypoints[combat.waypointIdx],p=project(wp);
      if(p&&p[0]>=margin&&p[0]<=w-margin&&p[1]>=margin&&p[1]<=h-margin){
        const d=V.len(V.sub(wp,f.pos)),r=7*u;
        g.strokeStyle=C.accent;
        line(p[0],p[1]-r,p[0]+r,p[1],1.3);line(p[0]+r,p[1],p[0],p[1]+r,1.3);
        line(p[0],p[1]+r,p[0]-r,p[1],1.3);line(p[0]-r,p[1],p[0],p[1]-r,1.3);
        text(`PONTO ${combat.waypointIdx+1} · ${(d/1000).toFixed(1)} km`,
          clamp(p[0],62*u,w-62*u),Math.min(h-12,p[1]+r+11*u),10,
          'center',C.soft,600,false,1);
      }else chevron(wp,C.accent,8*u);
    }

    // Compact translucent radar, upper-left, below the mission line
    // (top edge at ~64 px, clear of the touch clusters). No label, no
    // labelled rings: contacts, selected target, threat, waypoint only.
    const range=12000;
    const rr=L?L.radar.r:clamp(50*u,26,62);
    const rx=L?L.radar.cx:16*u+rr,ry=L?L.radar.cy:64+rr;
    g.shadowBlur=0;
    g.fillStyle=C.radarBg;
    g.beginPath();g.arc(rx,ry,rr,0,Math.PI*2);g.fill();
    g.strokeStyle=combat.threat>=2?'rgba(255,85,70,.55)':C.radarRim;
    g.lineWidth=1;g.stroke();
    // Own ship: small triangle at the centre.
    g.fillStyle=C.prim;g.beginPath();
    g.moveTo(rx,ry-5*u);g.lineTo(rx-3.5*u,ry+4*u);g.lineTo(rx+3.5*u,ry+4*u);
    g.closePath();g.fill();
    for(const c of combat.radarContacts(f,range)){
      const x=rx+c.x*rr,y=ry+c.y*rr;
      g.fillStyle=c.locked?C.warn:c.selected?C.caut:C.enemy;
      g.beginPath();g.arc(x,y,Math.max(1.6,(c.selected?3:2.2)*u),0,Math.PI*2);
      g.fill();
      if(c.selected){
        g.strokeStyle=c.locked?C.warn:C.caut;g.lineWidth=1;
        g.beginPath();g.arc(x,y,Math.max(3.5,5.5*u),0,Math.PI*2);g.stroke();
      }
    }
    // Heading-up plot helper for waypoint / inbound missiles.
    const eul=Q.toEuler(f.q),cos=Math.cos(-eul.psi),sin=Math.sin(-eul.psi);
    const plot=(pos)=>{
      const dx=pos[0]-f.pos[0],dz=pos[2]-f.pos[2];
      let nx=(dx*cos-dz*sin)/range,ny=(dx*sin+dz*cos)/range;
      const nl=Math.hypot(nx,ny);
      if(nl>1){nx/=nl;ny/=nl;}
      return [rx+nx*rr,ry+ny*rr];
    };
    if(hasWaypoint){
      const [x,y]=plot(combat.waypoints[combat.waypointIdx]);
      const r=Math.max(3,4.5*u);
      g.strokeStyle=C.accent;g.lineWidth=1;
      g.beginPath();
      g.moveTo(x,y-r);g.lineTo(x+r,y);g.lineTo(x,y+r);g.lineTo(x-r,y);
      g.closePath();g.stroke();
    }
    // Inbound missile(s): pulsing threat dot (steady with reduceFlash).
    for(const m of combat.missiles){
      if(!m.active||m.target!=='player')continue;
      const [x,y]=plot(m.pos);
      const pulse=this.reduceFlash?0:0.5+0.5*Math.sin(now/140);
      g.fillStyle=C.warn;
      g.beginPath();g.arc(x,y,Math.max(2,(2.6+pulse*1.6)*u),0,Math.PI*2);
      g.fill();
      g.strokeStyle='rgba(255,85,70,.6)';g.lineWidth=1;
      g.beginPath();g.arc(x,y,Math.max(4,(5+pulse*3)*u),0,Math.PI*2);g.stroke();
    }
    g.shadowBlur=0;

    this._drawWeapons(g,combat,u,C,w,h,L);
  }

  _drawWeapons(g,combat,u,C,w,h,L){
    if(L&&L.portrait)return this._drawWeaponsPortrait(g,combat,u,C,L);
    // One discreet line, lower-right (paisagem, como antes).
    const touch=document.body.classList.contains('touch-controls');
    const clear=touch?Math.min(248,w*0.32):0;
    const right=w-16*u-clear,wy=h-20*u;
    const heatCol=combat.overheated||combat.cannonAmmo<=0?C.warn
      :combat.cannonHeat>0.7?C.caut:C.prim;
    const dots='●'.repeat(clamp(combat.missileAmmo,0,4))
              +'○'.repeat(clamp(4-combat.missileAmmo,0,4));
    const mslCol=combat.lockState==='locked'?C.warn
      :combat.missileAmmo>0?C.prim:C.enemy;
    const sep=[' · ',C.dim];
    const segs=[
      ['CANHÃO '+Math.floor(combat.cannonAmmo),heatCol],sep,
      ['MÍSSEIS '+dots,mslCol],sep,
      ['SINALIZ. '+combat.flares,combat.flares>0?C.prim:C.warn]
    ];
    if(combat.mission)segs.push(sep,[combat.score+' PTS',C.soft]);

    g.font=`600 ${Math.max(7,Math.round(12*u))}px ${HUD_MONO}`;
    g.textAlign='left';g.textBaseline='middle';
    let total=0;
    for(const [t] of segs)total+=g.measureText(t).width;
    let x=right-total;
    let cannonX=0,cannonW=0,mslX=0,mslW=0;
    for(let i=0;i<segs.length;i++){
      const [t,col]=segs[i],tw=g.measureText(t).width;
      if(i===0){cannonX=x;cannonW=tw;}
      if(i===2){mslX=x;mslW=tw;}
      g.fillStyle=col;g.fillText(t,x,wy);
      x+=tw;
    }
    // Heat / resupply as thin threads under their segment, only when
    // relevant (resupply thread shows the frozen 45 s rule, unchanged).
    g.shadowBlur=0;
    const th=Math.max(1.5,2*u),fy=wy+10*u;
    if(combat.overheated||combat.cannonHeat>0.2){
      g.fillStyle=C.thread;g.fillRect(cannonX,fy,cannonW,th);
      g.fillStyle=heatCol;
      g.fillRect(cannonX,fy,cannonW*clamp(combat.cannonHeat,0,1),th);
    }
    if(combat.missileAmmo<4){
      g.fillStyle=C.thread;g.fillRect(mslX,fy,mslW,th);
      g.fillStyle=C.accent;
      g.fillRect(mslX,fy,mslW*clamp(combat.missileReload/45,0,1),th);
    }
    g.shadowBlur=0;
  }

  _drawWeaponsPortrait(g,combat,u,C,L){
    // Duas linhas discretas à direita, ACIMA do cluster de combate —
    // nunca atrás dos botões (fim do clear fixo de 64px).
    const heatCol=combat.overheated||combat.cannonAmmo<=0?C.warn
      :combat.cannonHeat>0.7?C.caut:C.prim;
    const dots='●'.repeat(clamp(combat.missileAmmo,0,4))
              +'○'.repeat(clamp(4-combat.missileAmmo,0,4));
    const mslCol=combat.lockState==='locked'?C.warn
      :combat.missileAmmo>0?C.prim:C.enemy;
    const px=Math.max(9,Math.round(12*u));
    g.font=`600 ${px}px ${HUD_MONO}`;
    g.textAlign='left';g.textBaseline='middle';
    const right=L.weapons.right;
    const lines=[
      [['CANHÃO '+Math.floor(combat.cannonAmmo),heatCol],[' · ',C.dim],
       ['MÍSSEIS '+dots,mslCol]],
      [['SINALIZ. '+combat.flares,combat.flares>0?C.prim:C.warn]]
        .concat(combat.mission?[[' · ',C.dim],[combat.score+' PTS',C.soft]]:[])
    ];
    let cannonX=0,cannonW=0,mslX=0,mslW=0;
    lines.forEach((segs,li)=>{
      const y=L.weapons.y+10+li*19;
      let total=0;for(const [t] of segs)total+=g.measureText(t).width;
      let x=right-total;
      segs.forEach(([t,col],i)=>{
        const tw=g.measureText(t).width;
        if(li===0&&i===0){cannonX=x;cannonW=tw;}
        if(li===0&&i===2){mslX=x;mslW=tw;}
        g.fillStyle='rgba(0,0,0,.55)';g.fillText(t,x+1,y+1);
        g.fillStyle=col;g.fillText(t,x,y);
        x+=tw;
      });
    });
    g.shadowBlur=0;
    const th=Math.max(1.5,2*u),fy=L.weapons.y+19;
    if(combat.overheated||combat.cannonHeat>0.2){
      g.fillStyle=C.thread;g.fillRect(cannonX,fy,cannonW,th);
      g.fillStyle=heatCol;
      g.fillRect(cannonX,fy,cannonW*clamp(combat.cannonHeat,0,1),th);
    }
    if(combat.missileAmmo<4){
      g.fillStyle=C.thread;g.fillRect(mslX,fy,mslW,th);
      g.fillStyle=C.accent;
      g.fillRect(mslX,fy,mslW*clamp(combat.missileReload/45,0,1),th);
    }
    g.shadowBlur=0;
  }

  _drawAlert(g,f,warnings,combat,u,C,cx,ay,text,line,now){
    // Strict priority, a single line: missile > pull > stall > fire >
    // gear > critical damage > threat.
    let msg=null,col=C.warn,danger=true,rwr=false;
    if(combat&&combat.threat>=2){msg='MÍSSIL VINDO';rwr=true;}
    else if(warnings.pull)msg='PUXE';
    else if(warnings.stall)msg='ESTOL';
    else if(f.fireLevel&&f.fireLevel()>0.05)msg='FOGO';
    else if(warnings.gear){msg='TREM';col=C.caut;danger=false;}
    else{
      // Most critical damaged component, contextual only.
      const hh=f.health;
      const twin=typeof f.isTwin==='function'&&f.isTwin();
      const eng=twin?Math.min(hh.engineL,hh.engineR):hh.engine;
      let worst=1;
      if(Math.min(hh.lwing,hh.rwing)<0.45&&Math.min(hh.lwing,hh.rwing)<worst){
        worst=Math.min(hh.lwing,hh.rwing);
        msg=hh.lwing<hh.rwing?'ASA ESQ':'ASA DIR';
      }
      if(hh.tail<0.45&&hh.tail<worst){worst=hh.tail;msg='CAUDA';}
      if(eng<0.55&&eng<worst){
        worst=eng;
        msg=eng<=0.05?'MOTOR PARADO'
          :twin&&hh.engineL<0.55&&hh.engineR>=0.55?'MOTOR ESQ'
          :twin&&hh.engineR<0.55&&hh.engineL>=0.55?'MOTOR DIR':'MOTOR';
      }
      if(msg){col=C.caut;danger=false;}
      else if(combat&&combat.threat>=1){msg='AMEAÇA';col=C.caut;danger=false;}
    }
    if(!msg)return;

    // Danger blinks (dim phase, never fully gone); reduceFlash = steady.
    if(danger&&!this.reduceFlash&&(now/280|0)%2)g.globalAlpha=0.3;
    text(msg,cx,ay,17,'center',col,700,false,3);
    g.globalAlpha=1;

    if(rwr){
      // Simple RWR: bearing of the nearest inbound missile, beside the text.
      let best=null,bd=Infinity;
      for(const m of combat.missiles){
        if(!m.active||m.target!=='player')continue;
        const d=V.len(V.sub(m.pos,f.pos));
        if(d<bd){bd=d;best=m;}
      }
      if(best){
        g.font=`700 ${Math.max(7,Math.round(17*u))}px ${HUD_SANS}`;
        g.letterSpacing=(3*u)+'px';
        const rx=cx+g.measureText(msg).width/2+24*u;
        g.letterSpacing='0px';
        const rr2=12*u;
        g.strokeStyle='rgba(255,85,70,.55)';g.lineWidth=1;
        g.beginPath();g.arc(rx,ay,rr2,0,Math.PI*2);g.stroke();
        const rel=Q.rot(Q.conj(f.q),V.sub(best.pos,f.pos));
        const ang=Math.atan2(rel[0],-rel[2]);
        g.strokeStyle=C.warn;
        line(rx,ay,rx+Math.sin(ang)*rr2,ay-Math.cos(ang)*rr2,1.8);
        g.fillStyle=C.warn;
        g.beginPath();g.arc(rx,ay,1.6*u,0,Math.PI*2);g.fill();
      }
    }
  }
}
