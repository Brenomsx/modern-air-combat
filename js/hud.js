'use strict';
/**
 * Operação Interface — HUD reconstruído.
 *
 * Identidade de aviônicos militares modernos: painéis translúcidos escuros
 * de cantos cortados, tipografia monoespaçada tabular, primário
 * ciano-esverdeado, acento âmbar, alerta âmbar e perigo vermelho.
 * Hierarquia por zonas, sem sobreposição com o DOM (missão no topo-esquerda,
 * botões no topo) nem com os controles touch (manche/acelerador embaixo à
 * esquerda, cluster de combate embaixo à direita):
 *
 *   topo-centro      fita de rumo + avisos hierárquicos
 *   centro           atitude (escada no cockpit / símbolo compacto fora),
 *                    boresight âmbar e marcador de trajetória
 *   esquerda/direita fitas verticais de velocidade e altitude com caixa
 *                    digital, Mach/TAS, velocidade vertical e AGL
 *   topo-direita     radar circular + bloco do alvo logo abaixo
 *   embaixo          console em dois painéis deslocado do manche e do
 *                    cluster touch: aeronave (motores, integridade,
 *                    silhueta de dano, POT/G/assistência/trem) e armas
 *                    (canhão+calor, mísseis+reposição, sinalizadores)
 *
 * Sem combate (voo livre sem hostis) radar, armas e alvo somem: só voo.
 * Somente desenho — nenhuma mecânica é alterada aqui. As regras exibidas
 * (trava de 1,15 s, reposição de míssil de 45 s) continuam as do combate.
 */
const HUD_C={
  prim:'#5eead4',          // ciano-esverdeado primário
  bright:'#c8fff4',
  dim:'rgba(94,234,212,.58)',
  faint:'rgba(94,234,212,.30)',
  soft:'rgba(203,225,235,.78)',
  amber:'#ffb02e',         // acento / cautela
  red:'#ff5040',           // perigo
  panel:'rgba(4,15,20,.60)',
  panelDeep:'rgba(3,10,14,.78)',
  border:'rgba(94,234,212,.38)',
  inner:'rgba(255,255,255,.07)',
  track:'rgba(255,255,255,.13)'
};
const HUD_FONT='ui-monospace,Menlo,"Cascadia Mono","Roboto Mono",monospace';

class Hud{
  constructor(canvas){
    this.c=canvas;
    this.g=canvas.getContext('2d');
    this.w=0;this.h=0;
    this.reduceFlash=false;
    // Contexto por quadro reutilizado (sem alocações pesadas por frame).
    this._x={g:this.g,w:0,h:0,u:1,portrait:false,cx:0,cy:0,t:0,
             focal:1,inv:null,hdg:0,bank:0,pitch:0};
    this._p=[0,0,0];       // saída reutilizável de projeção
    this._warns=[];        // pilha de avisos reutilizável
  }
  resize(w,h){
    const d=Math.min(2,window.devicePixelRatio||1);
    this.w=w;this.h=h;
    this.c.width=w*d;this.c.height=h*d;
    this.g.setTransform(d,0,0,d,0,0);
  }
  clear(){this.g.clearRect(0,0,this.w,this.h);}

  /* ── primitivas ─────────────────────────────────────────────────── */
  _font(size,weight){
    const x=this._x;
    // Texto principal nunca abaixo de 11 px; rótulos miúdos, 9 px.
    const px=Math.max(size>=11?11:9,Math.round(size*x.u));
    x.g.font=`${weight||600} ${px}px ${HUD_FONT}`;
    return px;
  }
  _text(t,px,py,size,align,col,weight){
    const g=this._x.g;
    this._font(size,weight);
    g.textAlign=align||'center';g.textBaseline='middle';
    g.fillStyle=col||HUD_C.prim;
    g.fillText(t,px,py);
  }
  _line(a,b,c,d,lw,col){
    const x=this._x,g=x.g;
    g.beginPath();g.moveTo(a,b);g.lineTo(c,d);
    g.lineWidth=Math.max(1,(lw||1.3)*x.u);
    if(col)g.strokeStyle=col;
    g.stroke();
  }
  // Retângulo de cantos cortados (assinatura visual dos painéis).
  _chamfer(px,py,pw,ph,cut){
    const g=this._x.g,c=Math.min(cut,pw/3,ph/3);
    g.beginPath();
    g.moveTo(px+c,py);g.lineTo(px+pw-c,py);g.lineTo(px+pw,py+c);
    g.lineTo(px+pw,py+ph-c);g.lineTo(px+pw-c,py+ph);g.lineTo(px+c,py+ph);
    g.lineTo(px,py+ph-c);g.lineTo(px,py+c);g.closePath();
  }
  _panel(px,py,pw,ph,accent){
    const x=this._x,g=x.g,u=x.u;
    g.shadowBlur=0;
    this._chamfer(px,py,pw,ph,9*u);
    g.fillStyle=HUD_C.panel;g.fill();
    g.strokeStyle=HUD_C.border;g.lineWidth=Math.max(1,1.1*u);g.stroke();
    // Filete interno + marca de acento âmbar no canto superior esquerdo.
    this._chamfer(px+3*u,py+3*u,pw-6*u,ph-6*u,7*u);
    g.strokeStyle=HUD_C.inner;g.lineWidth=1;g.stroke();
    g.strokeStyle=accent||HUD_C.amber;g.lineWidth=Math.max(1.4,2*u);
    g.beginPath();
    g.moveTo(px+9*u,py+1);g.lineTo(px+9*u+18*u,py+1);g.stroke();
  }
  _bar(px,py,pw,ph,frac,col){
    const g=this._x.g;
    g.fillStyle=HUD_C.track;g.fillRect(px,py,pw,ph);
    const fw=pw*clamp(frac,0,1);
    if(fw>0.5){g.fillStyle=col;g.fillRect(px,py,fw,ph);}
    g.strokeStyle='rgba(255,255,255,.16)';g.lineWidth=1;
    g.strokeRect(px+.5,py+.5,pw-1,ph-1);
  }
  _diamond(px,py,r,col,fill){
    const g=this._x.g;
    g.beginPath();
    g.moveTo(px,py-r);g.lineTo(px+r,py);g.lineTo(px,py+r);g.lineTo(px-r,py);
    g.closePath();
    if(fill){g.fillStyle=col;g.fill();}
    else{g.strokeStyle=col;g.lineWidth=Math.max(1,1.4*this._x.u);g.stroke();}
  }
  _pips(px,py,n,filled,r,col,gap){
    for(let i=0;i<n;i++)
      this._diamond(px+i*gap,py,r,i<filled?col:HUD_C.faint,i<filled);
  }
  _fmt(n){ // milhares com ponto (pt-BR), sem depender de locale
    const s=String(Math.abs(Math.round(n)));
    let out='';
    for(let i=0;i<s.length;i++){
      if(i&&((s.length-i)%3)===0)out+='.';
      out+=s[i];
    }
    return (n<0?'-':'')+out;
  }
  // Projeta ponto do mundo; devolve this._p [x,y,dist] ou null atrás.
  _project(pos,view){
    const x=this._x;
    const rx=pos[0]-view.pos[0],ry=pos[1]-view.pos[1],rz=pos[2]-view.pos[2];
    const c=Q.rot(x.inv,[rx,ry,rz]);
    if(c[2]>-4)return null;
    const p=this._p;
    p[0]=x.cx+c[0]/-c[2]*x.focal;
    p[1]=x.cy-c[1]/-c[2]*x.focal;
    p[2]=Math.hypot(rx,ry,rz);
    return p;
  }

  /* ── quadro ─────────────────────────────────────────────────────── */
  draw(f,view,warnings,world,combat){
    const g=this.g,w=this.w,h=this.h;
    this.clear();
    if(!w||!h)return;
    const x=this._x;
    x.g=g;x.w=w;x.h=h;
    x.portrait=h>w;
    // Escala responsiva: 1 na referência 780×360 / 360×780, contida no PC.
    x.u=clamp(Math.min(w,h)/360,0.92,1.55);
    x.cx=w/2;
    x.cy=x.portrait?h*0.615:h*0.50;
    x.t=performance.now();
    x.focal=(h/2)/Math.tan(view.fov/2);
    x.inv=Q.conj(view.q);
    const e=Q.toEuler(f.q);
    x.hdg=((e.psi/DEG)+360)%360;
    x.bank=e.phi;x.pitch=e.theta;
    const u=x.u,cx=x.cx,cy=x.cy;

    const kt=f.ias*1.944;
    const ft=f.pos[1]*3.281;
    const ground=Math.max(0,world.height(f.pos[0],f.pos[2]));
    const aglFt=Math.max(0,(f.pos[1]-ground-f.def.gearHeight)*3.281);
    const enemies=combat?combat.aliveEnemies():[];
    const combatVisible=!!(combat&&(combat.mission||enemies.length||combat.threat>0));

    g.lineJoin='round';g.lineCap='round';
    g.shadowColor='rgba(0,0,0,.7)';

    // 1 · Atitude e simbologia central (atrás dos painéis).
    if(view.cockpit)this._cockpitLadder(f,view);
    else this._externalAttitude(f,view);

    // 2 · Marcadores do mundo (inimigos, waypoint, míssil vindo).
    if(combatVisible)this._markers(f,view,combat,enemies);

    // 3 · Rumo (topo-centro, livre dos botões DOM dos cantos).
    const headW=x.portrait?Math.min(190,w-186):clamp(w*0.36,240,400);
    const headH=42*u,headY=8;
    this._heading(cx-headW/2,headY,headW,headH);

    // 4 · Fitas de velocidade (esquerda) e altitude (direita).
    // Touch em tela baixa: cluster de combate ocupa ~66px da borda
    // direita; as fitas fecham um pouco e radar/alvo deslocam p/ esquerda.
    x.touchLow=!x.portrait&&h<=460&&typeof document!=='undefined'&&
      document.body&&document.body.classList&&
      document.body.classList.contains('touch-controls');
    const sideOff=x.portrait?clamp(w*0.20,68,92)
      :x.touchLow?clamp(w*0.145,104,124)
      :h<=460?clamp(w*0.16,112,150):clamp(w*0.205,128,330);
    const tapeW=(x.portrait?72:78)*u;
    const tapeH=x.portrait?clamp(h*0.24,150,210):clamp(h*0.37,118,272);
    x.altRight=cx+sideOff+tapeW/2;
    this._speedTape(cx-sideOff,cy,tapeW,tapeH,kt,f,warnings);
    this._altTape(cx+sideOff,cy,tapeW,tapeH,ft,aglFt,f);

    // 5 · Radar + alvo (topo-direita, abaixo dos botões DOM ~52 px).
    if(combatVisible)this._radar(f,combat,enemies);

    // 6 · Console inferior: aeronave sempre; armas só em combate.
    this._console(f,combat,combatVisible,warnings);

    // 7 · Rampa de pouso (só quando relevante) e avisos por cima de tudo.
    this._landing(f,view);
    this._warnings(f,warnings,combat,headY+headH+8*u);

    g.shadowBlur=0;g.setLineDash([]);
    g.globalAlpha=1;
  }

  /* ── rumo ───────────────────────────────────────────────────────── */
  _heading(px,py,pw,ph){
    const x=this._x,g=x.g,u=x.u,cx=px+pw/2,hdg=x.hdg;
    this._panel(px,py,pw,ph);
    const tapeY=py+ph*0.52,span=70; // ±35°
    g.save();
    g.beginPath();g.rect(px+6*u,py+4*u,pw-12*u,ph-8*u);g.clip();
    for(let d=Math.floor((hdg-span/2)/5)*5;d<=hdg+span/2;d+=5){
      const tx=cx+(d-hdg)*(pw-24*u)/span;
      const n=((d%360)+360)%360,maj=n%10===0;
      const cardinal=n%90===0;
      this._line(tx,tapeY+4*u,tx,tapeY-(maj?6:3)*u,maj?1.5:1,
        cardinal?HUD_C.amber:HUD_C.dim);
      if(maj){
        const label={0:'N',90:'L',180:'S',270:'O'}[n]||
          String(Math.round(n/10)).padStart(2,'0');
        this._text(label,tx,tapeY-13*u,11,'center',
          cardinal?HUD_C.amber:HUD_C.soft,cardinal?800:600);
      }
    }
    g.restore();
    // Ponteiro central + caixa digital sobre a borda inferior do painel.
    g.fillStyle=HUD_C.amber;
    g.beginPath();
    g.moveTo(cx,tapeY+7*u);g.lineTo(cx-5*u,tapeY+14*u);
    g.lineTo(cx+5*u,tapeY+14*u);g.closePath();g.fill();
    const bw=56*u,bh=21*u;
    this._chamfer(cx-bw/2,py+ph-bh/2,bw,bh,5*u);
    g.fillStyle=HUD_C.panelDeep;g.fill();
    g.strokeStyle=HUD_C.amber;g.lineWidth=Math.max(1,1.2*u);g.stroke();
    this._text(String(Math.round(hdg)%360).padStart(3,'0')+'°',
      cx,py+ph+1,14,'center',HUD_C.bright,800);
  }

  /* ── fitas laterais ─────────────────────────────────────────────── */
  _speedTape(sx,cy,tw,th,kt,f,warnings){
    const x=this._x,g=x.g,u=x.u;
    const px=sx-tw/2,py=cy-th/2;
    this._panel(px,py,tw,th);
    this._text('VELOCIDADE',sx,py+12*u,9,'center',HUD_C.dim,700);
    // Fita: ±110 kt em volta do valor atual, marcas a cada 20 kt.
    const half=th/2-26*u,range=110;
    g.save();
    g.beginPath();g.rect(px+3*u,py+20*u,tw-6*u,th-40*u);g.clip();
    const v0=Math.floor((kt-range)/20)*20;
    for(let v=v0;v<=kt+range;v+=20){
      if(v<0)continue;
      const ty=cy-(v-kt)/range*half,maj=v%40===0;
      if(Math.abs(ty-cy)<23*u)continue; // faixa da caixa digital
      this._line(px+tw-(maj?20:13)*u,ty,px+tw-6*u,ty,maj?1.5:1,
        maj?HUD_C.prim:HUD_C.dim);
      if(maj&&ty>py+30*u&&ty<py+th-24*u)
        this._text(String(v),px+tw-24*u,ty,10,'right',HUD_C.soft,600);
    }
    g.restore();
    // Caixa digital central (vermelha em estol).
    const stall=warnings&&warnings.stall;
    const bw=tw+8*u,bh=36*u;
    this._chamfer(sx-bw/2,cy-bh/2,bw,bh,7*u);
    g.fillStyle=HUD_C.panelDeep;g.fill();
    g.strokeStyle=stall?HUD_C.red:HUD_C.prim;
    g.lineWidth=Math.max(1.2,1.5*u);g.stroke();
    this._text(String(Math.round(kt)),sx-9*u,cy+1,22,'center',
      stall?HUD_C.red:HUD_C.bright,800);
    this._text('KT',sx+bw/2-13*u,cy+4*u,10,'center',HUD_C.amber,800);
    // Ponteiro da fita apontando para a caixa.
    g.fillStyle=HUD_C.amber;
    g.beginPath();
    g.moveTo(px+tw+2*u,cy);g.lineTo(px+tw+9*u,cy-5*u);
    g.lineTo(px+tw+9*u,cy+5*u);g.closePath();g.fill();
    // Mach em alta velocidade; TAS nos demais casos.
    if(f.mach>0.45)
      this._text('M '+f.mach.toFixed(2).replace('.',','),sx,py+th-13*u,12,
        'center',HUD_C.soft,700);
    else
      this._text('TAS '+Math.round(f.tas*1.944),sx,py+th-13*u,11,
        'center',HUD_C.soft,600);
  }

  _altTape(sx,cy,tw,th,ft,aglFt,f){
    const x=this._x,g=x.g,u=x.u;
    const px=sx-tw/2,py=cy-th/2;
    this._panel(px,py,tw,th);
    this._text('ALTITUDE',sx,py+12*u,9,'center',HUD_C.dim,700);
    // Fita: ±1.100 ft, marcas a cada 200 ft, rótulo a cada 400 ft.
    const half=th/2-26*u,range=1100;
    g.save();
    g.beginPath();g.rect(px+3*u,py+20*u,tw-6*u,th-40*u);g.clip();
    const v0=Math.floor((ft-range)/200)*200;
    for(let v=v0;v<=ft+range;v+=200){
      const ty=cy-(v-ft)/range*half,maj=((v%400)+400)%400===0;
      if(Math.abs(ty-cy)<23*u)continue; // faixa da caixa digital
      this._line(px+6*u,ty,px+(maj?20:13)*u,ty,maj?1.5:1,
        maj?HUD_C.prim:HUD_C.dim);
      if(maj&&ty>py+36*u&&ty<py+th-36*u)
        this._text(this._fmt(v),px+24*u,ty,10,'left',HUD_C.soft,600);
    }
    g.restore();
    const bw=tw+8*u,bh=36*u;
    this._chamfer(sx-bw/2,cy-bh/2,bw,bh,7*u);
    g.fillStyle=HUD_C.panelDeep;g.fill();
    g.strokeStyle=HUD_C.prim;g.lineWidth=Math.max(1.2,1.5*u);g.stroke();
    this._text(this._fmt(ft),sx-9*u,cy+1,20,'center',HUD_C.bright,800);
    this._text('FT',sx+bw/2-13*u,cy+4*u,10,'center',HUD_C.amber,800);
    g.fillStyle=HUD_C.amber;
    g.beginPath();
    g.moveTo(px-2*u,cy);g.lineTo(px-9*u,cy-5*u);
    g.lineTo(px-9*u,cy+5*u);g.closePath();g.fill();
    // Velocidade vertical (ft/min, de f.vel[1]) com seta de tendência.
    const vs=f.vel[1]*196.85;
    const vsCol=(vs<-2500&&aglFt<2000)?HUD_C.amber:
      Math.abs(vs)<300?HUD_C.dim:HUD_C.soft;
    const arrow=Math.abs(vs)<120?'·':vs>0?'▲':'▼';
    this._text(arrow+' '+this._fmt(Math.abs(vs)),sx,py+th-25*u,12,
      'center',vsCol,700);
    this._text('FT/MIN',sx,py+th-12*u,8,'center',HUD_C.dim,600);
    // Altura sobre o solo quando baixo (crítico perto do chão).
    if(aglFt<2500){
      const col=aglFt<400?HUD_C.red:aglFt<1000?HUD_C.amber:HUD_C.soft;
      this._text('SOLO '+this._fmt(aglFt)+' FT',sx,py+24*u,11,'center',col,800);
    }
  }

  /* ── atitude ────────────────────────────────────────────────────── */
  _bankScale(cx,cy,r){
    const x=this._x,g=x.g,u=x.u;
    // Arco de inclinação com marcas 0/10/20/30/45/60 e ponteiro da asa.
    g.strokeStyle=HUD_C.dim;g.lineWidth=Math.max(1,1.2*u);
    g.beginPath();g.arc(cx,cy,r,-Math.PI/2-1.05,-Math.PI/2+1.05);g.stroke();
    for(const a of[-60,-45,-30,-20,-10,0,10,20,30,45,60]){
      const rad=a*DEG,len=(a%30===0?9:5)*u;
      const sx=cx+Math.sin(rad)*r,sy=cy-Math.cos(rad)*r;
      this._line(sx,sy,cx+Math.sin(rad)*(r-len),cy-Math.cos(rad)*(r-len),
        a===0?1.8:1.1,a===0?HUD_C.amber:HUD_C.dim);
    }
    const b=clamp(x.bank,-1.2,1.2);
    const tx=cx+Math.sin(b)*(r-13*u),ty=cy-Math.cos(b)*(r-13*u);
    g.fillStyle=HUD_C.prim;
    g.save();g.translate(tx,ty);g.rotate(b);
    g.beginPath();
    g.moveTo(0,-6*u);g.lineTo(-5*u,4*u);g.lineTo(5*u,4*u);
    g.closePath();g.fill();g.restore();
  }
  _boresight(bx,by){
    const x=this._x,g=x.g,u=x.u;
    // Símbolo "waterline" âmbar: distingue o nariz do vetor de trajetória.
    g.shadowBlur=3;
    g.strokeStyle=HUD_C.amber;g.lineWidth=Math.max(1.4,2*u);
    g.beginPath();
    g.moveTo(bx-20*u,by-4*u);g.lineTo(bx-9*u,by-4*u);g.lineTo(bx-5*u,by+3*u);
    g.moveTo(bx+20*u,by-4*u);g.lineTo(bx+9*u,by-4*u);g.lineTo(bx+5*u,by+3*u);
    g.stroke();
    g.fillStyle=HUD_C.amber;
    g.beginPath();g.arc(bx,by-4*u,2*u,0,Math.PI*2);g.fill();
    g.shadowBlur=0;
  }
  _flightPath(f,view){
    const x=this._x,g=x.g,u=x.u;
    if(f.tas<=12)return;
    const p=this._project(
      [view.pos[0]+V.norm(f.vel)[0]*1000,
       view.pos[1]+V.norm(f.vel)[1]*1000,
       view.pos[2]+V.norm(f.vel)[2]*1000],view);
    if(!p)return;
    // Mantém o marcador na zona central mesmo em manobra extrema.
    const mx=clamp(p[0],x.cx-x.w*0.30,x.cx+x.w*0.30);
    const my=clamp(p[1],x.cy-x.h*0.32,x.cy+x.h*0.32);
    const clamped=mx!==p[0]||my!==p[1];
    g.shadowBlur=3;
    g.strokeStyle=HUD_C.prim;g.lineWidth=Math.max(1.3,1.8*u);
    if(clamped)g.setLineDash([4*u,3*u]);
    g.beginPath();g.arc(mx,my,7*u,0,Math.PI*2);g.stroke();
    g.setLineDash([]);
    this._line(mx-19*u,my,mx-7*u,my,1.6,HUD_C.prim);
    this._line(mx+7*u,my,mx+19*u,my,1.6,HUD_C.prim);
    this._line(mx,my-7*u,mx,my-14*u,1.6,HUD_C.prim);
    g.shadowBlur=0;
  }
  _cockpitLadder(f,view){
    const x=this._x,g=x.g,u=x.u,cx=x.cx,cy=x.cy;
    const inv=x.inv,focal=x.focal;
    const projectDir=dir=>{
      const c=Q.rot(inv,dir);
      return c[2]<-0.12?[cx+c[0]/-c[2]*focal,cy-c[1]/-c[2]*focal]:null;
    };
    const dirAt=(az,el)=>[Math.sin(az)*Math.cos(el),Math.sin(el),
                          -Math.cos(az)*Math.cos(el)];
    const psi=x.hdg*DEG;
    const clipW=Math.min(x.w*0.46,x.h*0.74);
    g.save();
    g.beginPath();
    g.rect(cx-clipW/2,cy-x.h*0.30,clipW,x.h*0.54);
    g.clip();
    g.shadowBlur=3;
    for(let p=-60;p<=60;p+=5){
      if(p===0)continue;
      const maj=p%10===0;
      const half=(maj?6.2:3.6)*DEG,gap=1.7*DEG;
      for(const s of[-1,1]){
        const a=projectDir(dirAt(psi+s*gap,p*DEG));
        const b=projectDir(dirAt(psi+s*half,p*DEG));
        if(!a||!b)continue;
        if(p<0)g.setLineDash([6*u,4*u]);
        this._line(a[0],a[1],b[0],b[1],maj?1.5:1.1,
          maj?HUD_C.prim:HUD_C.dim);
        g.setLineDash([]);
        // Pernas nas pontas apontando para o horizonte (leitura clássica).
        const leg=(p>0?6:-6)*u;
        this._line(b[0],b[1],b[0],b[1]+leg,1.3,maj?HUD_C.prim:HUD_C.dim);
        if(maj&&b[1]>cy-x.h*0.30&&b[1]<cy+x.h*0.24&&
           Math.abs(b[0]-cx)<clipW/2)
          this._text(String(Math.abs(p)),b[0]+s*11*u,b[1],11,
            s>0?'left':'right',HUD_C.soft,700);
      }
    }
    // Horizonte: linha longa e brilhante com vão central.
    const ha=projectDir(dirAt(psi-17*DEG,0));
    const hb=projectDir(dirAt(psi+17*DEG,0));
    const hg1=projectDir(dirAt(psi-2.2*DEG,0));
    const hg2=projectDir(dirAt(psi+2.2*DEG,0));
    if(ha&&hg1)this._line(ha[0],ha[1],hg1[0],hg1[1],2,HUD_C.bright);
    if(hb&&hg2)this._line(hg2[0],hg2[1],hb[0],hb[1],2,HUD_C.bright);
    g.restore();
    g.shadowBlur=0;
    this._bankScale(cx,cy,Math.min(x.h*0.27,150*u));
    const bore=projectDir(Q.rot(f.q,[0,0,-1]));
    if(bore)this._boresight(clamp(bore[0],24,x.w-24),clamp(bore[1],24,x.h-24));
    this._flightPath(f,view);
  }
  _externalAttitude(f,view){
    const x=this._x,g=x.g,u=x.u,cx=x.cx,cy=x.cy;
    const r=Math.min(56*u,x.h*0.16);
    this._bankScale(cx,cy,r+16*u);
    g.save();
    g.translate(cx,cy);g.rotate(-x.bank);
    g.shadowBlur=3;
    const pDeg=x.pitch/DEG,scale=1.15*u;
    for(let p=-20;p<=20;p+=10){
      if(p===0)continue;
      const ty=-(p-pDeg)*scale;
      if(Math.abs(ty)>r*0.85)continue;
      if(p<0)g.setLineDash([5*u,4*u]);
      this._line(-13*u,ty,-5*u,ty,1.2,HUD_C.dim);
      this._line(5*u,ty,13*u,ty,1.2,HUD_C.dim);
      g.setLineDash([]);
    }
    const hy=clamp(pDeg*scale,-r,r);
    this._line(-r*1.15,hy,-16*u,hy,1.9,HUD_C.bright);
    this._line(16*u,hy,r*1.15,hy,1.9,HUD_C.bright);
    g.restore();
    g.shadowBlur=0;
    this._boresight(cx,cy+4*u);
    this._flightPath(f,view);
  }

  /* ── marcadores do mundo ────────────────────────────────────────── */
  _edgeArrow(ang,col,label){
    const x=this._x,g=x.g,u=x.u;
    // Seta na borda apontando a direção do contato fora de tela.
    const ex=clamp(x.cx+Math.sin(ang)*x.w*0.40,30,x.w-30);
    const ey=clamp(x.cy-Math.cos(ang)*x.h*0.36,72,x.h-108*u);
    g.save();g.translate(ex,ey);g.rotate(ang);
    g.fillStyle=col;
    g.beginPath();
    g.moveTo(0,-11*u);g.lineTo(-7*u,7*u);g.lineTo(0,2*u);g.lineTo(7*u,7*u);
    g.closePath();g.fill();g.restore();
    this._diamond(ex,ey+18*u,4*u,col,false);
    if(label)this._text(label,ex,ey+32*u,10,'center',col,700);
  }
  _markers(f,view,combat,enemies){
    const x=this._x,g=x.g,u=x.u;
    g.shadowBlur=3;
    for(const en of enemies){
      const dist=V.len(V.sub(en.flight.pos,f.pos));
      const selected=combat.selected===en;
      const locked=selected&&combat.lockState==='locked';
      const col=locked?HUD_C.red:selected?HUD_C.amber:HUD_C.red;
      const p=this._project(en.flight.pos,view);
      const onScreen=p&&p[0]>26&&p[0]<x.w-26&&p[1]>60&&p[1]<x.h-100*u;
      if(!onScreen){
        const rel=Q.rot(x.inv,V.sub(en.flight.pos,view.pos));
        const ang=Math.atan2(rel[0],-rel[2]);
        this._edgeArrow(ang,col,
          selected?(dist/1000).toFixed(1).replace('.',',')+' km':null);
        continue;
      }
      const mx=p[0],my=p[1];
      const size=clamp(9500/Math.max(dist,60),13,46)*u;
      const s2=size/2,arm=size*0.34;
      // Colchetes angulares modernos (cantos com pernas curtas).
      g.strokeStyle=col;g.lineWidth=Math.max(1.3,(selected?2:1.6)*u);
      for(const sx of[-1,1])for(const sy of[-1,1]){
        g.beginPath();
        g.moveTo(mx+sx*s2-sx*arm,my+sy*s2);
        g.lineTo(mx+sx*s2,my+sy*s2);
        g.lineTo(mx+sx*s2,my+sy*s2-sy*arm);
        g.stroke();
      }
      if(!selected){
        if(dist<2000)
          this._text((dist/1000).toFixed(1).replace('.',','),
            mx,my+s2+10*u,9,'center',HUD_C.soft,600);
        continue;
      }
      // Alvo selecionado: distância sempre, trava como arco + texto.
      this._text((dist/1000).toFixed(1).replace('.',',')+' km',
        mx,my+s2+12*u,11,'center',col,800);
      if(combat.lockState==='acquiring'){
        g.strokeStyle=HUD_C.amber;g.lineWidth=Math.max(1.6,2.4*u);
        g.beginPath();
        g.arc(mx,my,s2+8*u,-Math.PI/2,
          -Math.PI/2+clamp(combat.lockProgress,0,1)*Math.PI*2);
        g.stroke();
        g.strokeStyle='rgba(255,176,46,.25)';g.lineWidth=Math.max(1,1.2*u);
        g.beginPath();g.arc(mx,my,s2+8*u,0,Math.PI*2);g.stroke();
        this._text('TRAVANDO '+Math.round(clamp(combat.lockProgress,0,1)*100)+'%',
          mx,my-s2-15*u,11,'center',HUD_C.amber,800);
      }else if(locked){
        const pulse=this.reduceFlash?1:0.75+0.25*Math.sin(x.t/160);
        g.globalAlpha=pulse;
        this._diamond(mx,my-s2-14*u,8*u,HUD_C.red,false);
        this._diamond(mx,my-s2-14*u,3*u,HUD_C.red,true);
        g.globalAlpha=1;
        this._text('TRAVADO',mx,my-s2-30*u,11,'center',HUD_C.red,800);
      }
      // Retículo de avanço do canhão ligado ao alvo por linha pontilhada.
      if(dist<2600){
        const lead=leadPoint(f.pos,f.vel,en.flight.pos,en.flight.vel,980);
        const lp=this._project(lead,view);
        if(lp&&lp[0]>16&&lp[0]<x.w-16&&lp[1]>16&&lp[1]<x.h-16){
          g.strokeStyle='rgba(94,234,212,.35)';
          g.setLineDash([3*u,5*u]);
          this._line(mx,my,lp[0],lp[1],1);
          g.setLineDash([]);
          g.strokeStyle=HUD_C.prim;g.lineWidth=Math.max(1.2,1.7*u);
          g.beginPath();g.arc(lp[0],lp[1],8*u,0,Math.PI*2);g.stroke();
          this._line(lp[0]-14*u,lp[1],lp[0]-8*u,lp[1],1.5,HUD_C.prim);
          this._line(lp[0]+8*u,lp[1],lp[0]+14*u,lp[1],1.5,HUD_C.prim);
          this._line(lp[0],lp[1]-14*u,lp[0],lp[1]-8*u,1.5,HUD_C.prim);
          this._line(lp[0],lp[1]+8*u,lp[0],lp[1]+14*u,1.5,HUD_C.prim);
        }
      }
    }
    // Waypoint da patrulha (losango ciano + distância; seta se fora).
    if(combat.mission&&combat.mission.type==='patrol'
       &&combat.waypointIdx<combat.waypoints.length){
      const wp=combat.waypoints[combat.waypointIdx];
      const d=V.len(V.sub(wp,f.pos));
      const p=this._project(wp,view);
      const label='PONTO '+(combat.waypointIdx+1)+' · '+
        (d/1000).toFixed(1).replace('.',',')+' km';
      if(p&&p[0]>30&&p[0]<x.w-30&&p[1]>64&&p[1]<x.h-104*u){
        this._diamond(p[0],p[1],13*u,HUD_C.prim,false);
        this._diamond(p[0],p[1],4*u,HUD_C.prim,true);
        this._text(label,p[0],p[1]+26*u,10,'center',HUD_C.prim,700);
      }else{
        const rel=Q.rot(x.inv,V.sub(wp,view.pos));
        this._edgeArrow(Math.atan2(rel[0],-rel[2]),HUD_C.prim,label);
      }
    }
    // Míssil vindo projetado no mundo (além do RWR e do radar).
    if(combat.threat>=2){
      const m=combat.missiles.find(m2=>m2.active&&m2.target==='player');
      if(m){
        const p=this._project(m.pos,view);
        if(p&&p[0]>20&&p[0]<x.w-20&&p[1]>56&&p[1]<x.h-100*u){
          const pulse=this.reduceFlash?1:0.7+0.3*Math.sin(x.t/120);
          g.globalAlpha=pulse;
          this._diamond(p[0],p[1],10*u,HUD_C.red,false);
          this._diamond(p[0],p[1],3.5*u,HUD_C.red,true);
          g.globalAlpha=1;
        }
      }
    }
    g.shadowBlur=0;
  }

  /* ── radar + bloco do alvo ──────────────────────────────────────── */
  _radar(f,combat,enemies){
    const x=this._x,g=x.g,u=x.u;
    const range=12000;
    const r=x.portrait?50:clamp(Math.min(x.w,x.h)*0.155,54,76);
    const pw=2*r+18*u,ph=18*u+2*r+10*u;
    const inset=x.touchLow?72:12; // livre do cluster touch à direita
    let px=x.w-inset-pw;const py=x.portrait?58:56; // abaixo dos botões DOM
    if(x.touchLow&&x.altRight)px=Math.max(px,x.altRight+6);
    const rx=px+pw/2,ry=py+18*u+r;
    this._panel(px,py,pw,ph);
    this._text('RADAR',px+12*u,py+10*u,10,'left',HUD_C.amber,800);
    this._text('12 KM',px+pw-12*u,py+10*u,10,'right',HUD_C.dim,700);
    // Escopo: fundo profundo, anéis de alcance rotulados e cruz central.
    g.beginPath();g.arc(rx,ry,r,0,Math.PI*2);
    g.fillStyle='rgba(2,12,14,.72)';g.fill();
    g.strokeStyle=HUD_C.border;g.lineWidth=Math.max(1,1.3*u);g.stroke();
    for(const frac of[1/3,2/3]){
      g.beginPath();g.arc(rx,ry,r*frac,0,Math.PI*2);
      g.strokeStyle='rgba(94,234,212,.20)';g.lineWidth=1;g.stroke();
    }
    this._text('4',rx-r/3+7*u,ry-7*u,8,'left',HUD_C.dim,600);
    this._text('8',rx-2*r/3+7*u,ry-7*u,8,'left',HUD_C.dim,600);
    g.setLineDash([3*u,4*u]);
    this._line(rx-r,ry,rx+r,ry,0.9,'rgba(94,234,212,.22)');
    this._line(rx,ry-r,rx,ry+r,0.9,'rgba(94,234,212,.22)');
    g.setLineDash([]);
    // Marcas de rumo na borda (topo = proa, heading-up).
    for(let a=0;a<360;a+=30){
      const rad=a*DEG,len=(a%90===0?7:4)*u;
      this._line(rx+Math.sin(rad)*r,ry-Math.cos(rad)*r,
        rx+Math.sin(rad)*(r-len),ry-Math.cos(rad)*(r-len),1.1,
        a===0?HUD_C.amber:HUD_C.dim);
    }
    // Varredura discreta (some com "reduzir piscadas").
    if(!this.reduceFlash){
      const sweep=(x.t/2600)%(Math.PI*2);
      g.save();
      g.beginPath();g.arc(rx,ry,r-1,0,Math.PI*2);g.clip();
      g.beginPath();g.moveTo(rx,ry);
      g.arc(rx,ry,r,sweep-0.55,sweep);g.closePath();
      g.fillStyle='rgba(94,234,212,.09)';g.fill();
      this._line(rx,ry,rx+Math.cos(sweep)*r,ry+Math.sin(sweep)*r,1.2,
        'rgba(94,234,212,.40)');
      g.restore();
    }
    // Waypoint da patrulha no escopo.
    if(combat.mission&&combat.mission.type==='patrol'
       &&combat.waypointIdx<combat.waypoints.length){
      const wp=combat.waypoints[combat.waypointIdx];
      const psi=x.hdg*DEG,cos=Math.cos(-psi),sin=Math.sin(-psi);
      const dx=wp[0]-f.pos[0],dz=wp[2]-f.pos[2];
      let vx=(dx*cos-dz*sin)/range,vy=(dx*sin+dz*cos)/range;
      const vl=Math.hypot(vx,vy);
      if(vl>0.94){vx*=0.94/vl;vy*=0.94/vl;}
      this._diamond(rx+vx*r,ry+vy*r,5.5*u,HUD_C.prim,false);
    }
    // Contatos: losangos orientados pelo rumo relativo do inimigo.
    for(const c of combat.radarContacts(f,range)){
      const px2=rx+c.x*(r-6*u),py2=ry+c.y*(r-6*u);
      const col=c.locked?HUD_C.red:c.selected?HUD_C.amber:HUD_C.red;
      const relPsi=Q.toEuler(c.enemy.flight.q).psi-x.hdg*DEG;
      g.save();g.translate(px2,py2);g.rotate(relPsi);
      g.fillStyle=col;
      g.beginPath();
      g.moveTo(0,-7*u);g.lineTo(4.5*u,4*u);g.lineTo(0,1.5*u);
      g.lineTo(-4.5*u,4*u);g.closePath();g.fill();
      g.restore();
      if(c.selected){
        g.strokeStyle=col;g.lineWidth=Math.max(1.2,1.6*u);
        g.beginPath();g.arc(px2,py2,10*u,0,Math.PI*2);g.stroke();
      }
      if(c.altDiff>180)this._text('+',px2+10*u,py2,11,'center',HUD_C.soft,800);
      else if(c.altDiff<-180)
        this._text('−',px2+10*u,py2,11,'center',HUD_C.soft,800);
    }
    // Ameaça (míssil vindo) destacada e pulsante no escopo.
    if(combat.threat>=2){
      const m=combat.missiles.find(m2=>m2.active&&m2.target==='player');
      if(m){
        const psi=x.hdg*DEG,cos=Math.cos(-psi),sin=Math.sin(-psi);
        const dx=m.pos[0]-f.pos[0],dz=m.pos[2]-f.pos[2];
        let vx=(dx*cos-dz*sin)/range,vy=(dx*sin+dz*cos)/range;
        const vl=Math.hypot(vx,vy);
        if(vl>0.92){vx*=0.92/vl;vy*=0.92/vl;}
        const mx=rx+vx*r,my=ry+vy*r;
        const pulse=this.reduceFlash?0.5:0.5+0.5*Math.sin(x.t/150);
        g.strokeStyle=HUD_C.red;g.lineWidth=Math.max(1.4,2*u);
        g.beginPath();g.arc(mx,my,(7+5*pulse)*u,0,Math.PI*2);g.stroke();
        this._diamond(mx,my,5*u,HUD_C.red,true);
      }
    }
    // Aeronave própria no centro, proa para cima.
    g.fillStyle=HUD_C.amber;
    g.beginPath();
    g.moveTo(rx,ry-7*u);g.lineTo(rx-4.5*u,ry+5*u);g.lineTo(rx,ry+2*u);
    g.lineTo(rx+4.5*u,ry+5*u);g.closePath();g.fill();

    /* Bloco do alvo logo abaixo do radar. */
    const ti=combat.targetInfo?combat.targetInfo(f):null;
    if(!ti&&!enemies.length)return;
    const tw=x.touchLow?160*u:Math.max(pw,176*u),th=64*u;
    let tx=x.w-inset-tw;const ty=py+ph+8*u;
    if(x.touchLow&&x.altRight)tx=Math.max(tx,x.altRight+6);
    this._panel(tx,ty,tw,th,ti?HUD_C.amber:HUD_C.faint);
    this._text('ALVO',tx+12*u,ty+11*u,10,'left',HUD_C.amber,800);
    if(!ti){
      this._text('SEM ALVO',tx+tw-12*u,ty+11*u,10,'right',HUD_C.dim,700);
      this._text('nenhum selecionado',tx+12*u,ty+32*u,11,'left',HUD_C.soft,600);
      return;
    }
    const lockTxt=combat.lockState==='locked'?'TRAVADO':
      combat.lockState==='acquiring'?'TRAVANDO':'SEM TRAVA';
    const lockCol=combat.lockState==='locked'?HUD_C.red:
      combat.lockState==='acquiring'?HUD_C.amber:HUD_C.dim;
    this._text(lockTxt,tx+tw-12*u,ty+11*u,10,'right',lockCol,800);
    const roleLabel=(typeof ENEMY_ROLES!=='undefined'&&ENEMY_ROLES[ti.role])
      ?ENEMY_ROLES[ti.role].label:ti.role;
    this._text((ti.enemy.type==='vanta'?'AV-31':'AV-16')+' · '+roleLabel,
      tx+12*u,ty+27*u,12,'left',HUD_C.bright,800);
    const closureKt=Math.round(Math.abs(ti.closure)*1.944);
    this._text((ti.dist/1000).toFixed(1).replace('.',',')+' km · '+
      (ti.closure>=0?'fechando ':'afastando ')+closureKt+' kt',
      tx+12*u,ty+42*u,11,'left',HUD_C.soft,600);
    const intCol=ti.integrity>0.6?HUD_C.prim:
      ti.integrity>0.4?HUD_C.amber:HUD_C.red;
    this._bar(tx+12*u,ty+51*u,tw-58*u,6*u,ti.integrity,intCol);
    this._text(Math.round(clamp(ti.integrity,0,1)*100)+'%',
      tx+tw-12*u,ty+54*u,11,'right',intCol,800);
  }

  /* ── console inferior (aeronave + armas) ────────────────────────── */
  _console(f,combat,combatVisible,warnings){
    const x=this._x,u=x.u;
    if(x.portrait){
      // Retrato: aeronave no topo-esquerda (abaixo da missão DOM) e armas
      // em linhas à direita, acima das fitas e longe do manche/cluster.
      this._aircraftPanel(12,116,160,88*u,f,warnings);
      if(combatVisible)
        this._weaponsPanel(x.w-188,264,176,124*u,combat,true);
      return;
    }
    const pwA=200*u,pwW=228*u,gap=12*u,ph=88*u;
    const total=pwA+gap+pwW;
    // Em tela baixa (celular deitado) o console encosta no cluster touch
    // da direita (~90 px) e fica livre do manche/acelerador da esquerda;
    // em tela alta, centraliza.
    let px0=x.h<=460?x.w-104-total:x.cx-total/2;
    px0=clamp(px0,8,Math.max(8,x.w-total-8));
    const py=x.h-ph-12;
    this._aircraftPanel(px0,py,pwA,ph,f,warnings);
    if(combatVisible)
      this._weaponsPanel(px0+pwA+gap,py,pwW,ph,combat,false);
  }

  _integrity(f){
    const h=f.health;
    const eng=(f.isTwin&&f.isTwin())?(h.engineL+h.engineR)/2:h.engine;
    return clamp(0.30*h.body+0.20*eng+0.15*h.lwing+0.15*h.rwing+
      0.05*h.tipL+0.05*h.tipR+0.10*h.tail,0,1);
  }
  _aircraftPanel(px,py,pw,ph,f,warnings){
    const x=this._x,g=x.g,u=x.u;
    const integ=this._integrity(f);
    const intCol=integ>0.65?HUD_C.prim:integ>0.4?HUD_C.amber:HUD_C.red;
    this._panel(px,py,pw,ph);
    this._text('AERONAVE',px+12*u,py+11*u,10,'left',HUD_C.amber,800);
    this._text('INT '+Math.round(integ*100)+'%',px+pw-12*u,py+11*u,12,
      'right',intCol,800);
    // Silhueta de dano por componente.
    const silW=Math.min(58*u,pw*0.30),silH=ph-34*u;
    this._silhouette(px+9*u,py+20*u,silW,silH,f);
    const colX=px+silW+18*u,colW=px+pw-12*u-colX;
    // Barra de integridade geral.
    this._bar(colX,py+20*u,colW,6*u,integ,intCol);
    // Motores: N1 % por motor (E/D no bimotor) + selo PC.
    const twin=!!(f.isTwin&&f.isTwin());
    const pc=f.boosting||f.spool>0.86;
    const n1L=Math.round(clamp(twin&&f.spoolL!=null?f.spoolL:f.spool,0,1)*100);
    const n1R=Math.round(clamp(twin&&f.spoolR!=null?f.spoolR:f.spool,0,1)*100);
    const engCol=k=>f.health[k]>0.55?HUD_C.prim:
      f.health[k]>0.25?HUD_C.amber:HUD_C.red;
    this._text(twin?(pw<180?'N1 '+n1L+'/'+n1R+'%'
      :'N1 E'+n1L+'% D'+n1R+'%'):('N1 '+n1L+'%'),
      colX,py+36*u,11,'left',HUD_C.soft,700);
    if(pc){
      const bx=px+pw-34*u;
      this._chamfer(bx,py+29*u,22*u,14*u,3*u);
      g.fillStyle='rgba(255,176,46,.22)';g.fill();
      g.strokeStyle=HUD_C.amber;g.lineWidth=1;g.stroke();
      this._text('PC',bx+11*u,py+36*u,10,'center',HUD_C.amber,800);
    }
    if(twin){
      const bw2=(colW-6*u)/2;
      this._bar(colX,py+44*u,bw2,5*u,n1L/100,pc?HUD_C.amber:engCol('engineL'));
      this._bar(colX+bw2+6*u,py+44*u,bw2,5*u,n1R/100,
        pc?HUD_C.amber:engCol('engineR'));
    }else{
      this._bar(colX,py+44*u,colW,5*u,n1L/100,pc?HUD_C.amber:engCol('engine'));
    }
    // Potência comandada (POT) com marca da faixa de pós-combustor.
    const thr=Math.round(clamp(f.throttle,0,1)*100);
    this._text('POT '+thr+'%',colX,py+59*u,11,'left',HUD_C.soft,700);
    const barX=colX+52*u,barW=px+pw-12*u-barX;
    if(barW>24*u){
      this._bar(barX,py+56*u,barW,6*u,f.throttle,pc?HUD_C.amber:HUD_C.prim);
      this._line(barX+barW*0.86,py+54*u,barX+barW*0.86,py+64*u,1.4,HUD_C.amber);
    }
    // Linha de estado: G, assistência e trem de pouso.
    const al=(f.opts&&f.opts.assistLevel)||'low';
    const assist={off:'DESL.',low:'BAIXA',high:'ALTA'}[al]||'BAIXA';
    const gCol=Math.abs(f.G)>8.5?HUD_C.red:Math.abs(f.G)>6?HUD_C.amber:HUD_C.soft;
    this._text('G '+f.G.toFixed(1).replace('.',','),px+12*u,py+ph-11*u,11,
      'left',gCol,800);
    this._text('ASSIST. '+assist,px+pw/2,py+ph-11*u,10,'center',HUD_C.dim,700);
    const gearWarn=warnings&&warnings.gear;
    this._text(f.gearDown?'TREM ▼':'TREM ▲',px+pw-12*u,py+ph-11*u,11,
      'right',gearWarn?HUD_C.amber:f.gearDown?HUD_C.prim:HUD_C.dim,800);
  }
  _silhouette(x0,y0,sw,sh,f){
    const x=this._x,g=x.g,u=x.u;
    const col=k=>f.health[k]>0.8?'rgba(47,160,120,.90)':
      f.health[k]>0.45?'rgba(216,161,29,.92)':'rgba(226,69,59,.95)';
    const poly=(pts,c,strokeOnly)=>{
      g.beginPath();
      pts.forEach((p,i)=>i?g.lineTo(x0+p[0]*sw,y0+p[1]*sh)
                          :g.moveTo(x0+p[0]*sw,y0+p[1]*sh));
      g.closePath();
      if(strokeOnly){
        g.strokeStyle=c;g.lineWidth=1;g.setLineDash([3*u,3*u]);g.stroke();
        g.setLineDash([]);
      }else{g.fillStyle=c;g.fill();}
    };
    poly([[.50,.02],[.57,.28],[.57,.80],[.43,.80],[.43,.28]],col('body'));
    poly([[.43,.40],[.20,.57],[.20,.67],[.43,.63]],col('lwing'));
    poly([[.57,.40],[.80,.57],[.80,.67],[.57,.63]],col('rwing'));
    // Pontas destacadas: contorno tracejado vazio onde a peça se foi.
    const tipL=[[.20,.57],[.03,.69],[.03,.76],[.20,.67]];
    const tipR=[[.80,.57],[.97,.69],[.97,.76],[.80,.67]];
    if(f.detached&&f.detached.tipL)poly(tipL,'rgba(255,80,64,.55)',true);
    else poly(tipL,col('tipL'));
    if(f.detached&&f.detached.tipR)poly(tipR,'rgba(255,80,64,.55)',true);
    else poly(tipR,col('tipR'));
    poly([[.43,.72],[.27,.90],[.73,.90],[.57,.72]],col('tail'));
    const twin=!!(f.isTwin&&f.isTwin());
    g.fillStyle=col(twin?'engineL':'engine');
    g.fillRect(x0+.435*sw,y0+.80*sh,.06*sw,.14*sh);
    g.fillStyle=col(twin?'engineR':'engine');
    g.fillRect(x0+.505*sw,y0+.80*sh,.06*sw,.14*sh);
    if(f.fireLevel&&f.fireLevel()>0.05){
      const flick=this.reduceFlash?1:0.75+0.25*Math.sin(x.t/90);
      g.globalAlpha=flick;
      g.fillStyle=HUD_C.red;
      g.beginPath();
      g.moveTo(x0+.50*sw,y0+.10*sh);g.lineTo(x0+.40*sw,y0+.30*sh);
      g.lineTo(x0+.60*sw,y0+.30*sh);g.closePath();g.fill();
      g.globalAlpha=1;
      this._text('FOGO',x0+.50*sw,y0+.42*sh,10,'center','#ffd9d4',800);
    }
  }

  _weaponsPanel(px,py,pw,ph,combat,rows){
    const x=this._x,g=x.g,u=x.u;
    this._panel(px,py,pw,ph);
    this._text('ARMAS',px+12*u,py+11*u,10,'left',HUD_C.amber,800);
    if(combat.mission) // pontuação só em missão
      this._text('PONTOS '+combat.score,px+pw-12*u,py+11*u,12,'right',
        HUD_C.bright,800);
    const heatCol=combat.overheated?HUD_C.red:
      combat.cannonHeat>0.7?HUD_C.amber:HUD_C.prim;
    const lockCol=combat.lockState==='locked'?HUD_C.red:
      combat.lockState==='acquiring'?HUD_C.amber:HUD_C.dim;
    const lockTxt=combat.lockState==='locked'?'TRAVADO':
      combat.lockState==='acquiring'?'TRAVANDO':'SEM TRAVA';
    const reloadLeft=Math.max(0,Math.ceil(45-combat.missileReload));

    if(rows){
      // Retrato: três linhas empilhadas (rótulo+valor, gráfico abaixo).
      const rowH=(ph-24*u)/3;
      const row=(i,label,value,valCol)=>{
        const ry=py+24*u+i*rowH;
        if(i)this._line(px+10*u,ry-3*u,px+pw-10*u,ry-3*u,0.8,HUD_C.inner);
        this._text(label,px+12*u,ry+8*u,10,'left',HUD_C.dim,700);
        this._text(value,px+pw-12*u,ry+8*u,14,'right',valCol,800);
        return ry;
      };
      let ry=row(0,'CANHÃO',String(Math.floor(combat.cannonAmmo)),heatCol);
      this._bar(px+12*u,ry+18*u,pw-24*u,6*u,combat.cannonHeat,heatCol);
      this._text(combat.overheated?'SUPERAQUECIDO':'CALOR',
        px+pw-12*u,ry+29*u,9,'right',heatCol,700);
      ry=row(1,'MÍSSEIS',String(combat.missileAmmo),
        combat.missileAmmo>0?HUD_C.bright:HUD_C.red);
      this._pips(px+16*u,ry+21*u,4,combat.missileAmmo,5*u,
        combat.lockState==='locked'?HUD_C.red:HUD_C.prim,16*u);
      if(combat.missileAmmo<4){
        this._bar(px+84*u,ry+18*u,pw-96*u,6*u,
          clamp(combat.missileReload/45,0,1),HUD_C.amber);
        this._text(reloadLeft+'s',px+pw-12*u,ry+29*u,9,'right',HUD_C.amber,700);
      }else this._text(lockTxt,px+pw-12*u,ry+21*u,9,'right',lockCol,800);
      ry=row(2,'SINALIZ.',String(combat.flares),
        combat.flares>0?HUD_C.bright:HUD_C.red);
      this._pips(px+14*u,ry+21*u,Math.min(8,Math.max(combat.flares,0)),
        Math.min(8,combat.flares),4*u,HUD_C.prim,13*u);
      if(combat.flares<=0)
        this._text('SEM SINALIZ.',px+pw-12*u,ry+21*u,9,'right',HUD_C.red,800);
      return;
    }

    // Paisagem/PC: três colunas com divisórias.
    const colW=(pw-16*u)/3,top=py+22*u;
    for(let i=1;i<3;i++)
      this._line(px+8*u+i*colW,top,px+8*u+i*colW,py+ph-10*u,0.8,HUD_C.inner);
    const colX=i=>px+8*u+i*colW+colW/2;
    // Canhão: munição + barra de calor.
    this._text('CANHÃO',colX(0),top+6*u,10,'center',HUD_C.dim,700);
    this._text(String(Math.floor(combat.cannonAmmo)),colX(0),top+24*u,20,
      'center',heatCol,800);
    this._bar(colX(0)-colW/2+9*u,top+38*u,colW-18*u,6*u,
      combat.cannonHeat,heatCol);
    this._text(combat.overheated?'SUPERAQUECIDO':'CALOR',colX(0),top+52*u,9,
      'center',heatCol,700);
    // Mísseis: pips + reposição de 45 s visível (regra só exibida).
    this._text('MÍSSEIS',colX(1),top+6*u,10,'center',HUD_C.dim,700);
    this._pips(colX(1)-24*u,top+24*u,4,combat.missileAmmo,6*u,
      combat.lockState==='locked'?HUD_C.red:HUD_C.prim,16*u);
    if(combat.missileAmmo<4){
      this._bar(colX(1)-colW/2+9*u,top+38*u,colW-18*u,6*u,
        clamp(combat.missileReload/45,0,1),HUD_C.amber);
      this._text('REPOSIÇÃO '+reloadLeft+'s',colX(1),top+52*u,9,'center',
        HUD_C.amber,700);
    }else{
      this._text(lockTxt,colX(1),top+44*u,10,'center',lockCol,800);
    }
    // Sinalizadores: contagem + pips.
    this._text('SINALIZ.',colX(2),top+6*u,10,'center',HUD_C.dim,700);
    this._text(String(combat.flares),colX(2),top+24*u,20,'center',
      combat.flares>0?HUD_C.bright:HUD_C.red,800);
    if(combat.flares>0)
      this._pips(colX(2)-Math.min(8,combat.flares)*6.5*u+6.5*u,top+44*u,
        Math.min(8,combat.flares),Math.min(8,combat.flares),4*u,
        HUD_C.prim,13*u);
    else this._text('SEM SINALIZ.',colX(2),top+44*u,9,'center',HUD_C.red,800);
  }

  /* ── rampa de pouso ─────────────────────────────────────────────── */
  _landing(f,view){
    const x=this._x,g=x.g,u=x.u;
    if(!view.cockpit||!f.gearDown||f.onGround)return;
    const along=f.pos[2]-(WORLD.runway.len/2-380);
    if(along<=-200||along>=12000||Math.abs(f.pos[0])>=2500)return;
    const slope=Math.atan2(f.pos[1]-WORLD.fieldY-f.def.gearHeight,
      Math.max(1,along))/DEG;
    const msg=slope>3.5?'ALTO ▲':slope<2.5?'BAIXO ▼':'NA RAMPA ●';
    const col=msg.startsWith('NA')?HUD_C.prim:HUD_C.amber;
    const label='RAMPA '+slope.toFixed(1).replace('.',',')+'° · '+msg;
    this._font(12,800);
    const tw=g.measureText(label).width+28*u,th=26*u;
    const px=clamp(x.cx-tw/2,8,x.w-tw-8);
    const py=x.portrait?x.h-184:x.cy+x.h*0.16;
    this._chamfer(px,py,tw,th,6*u);
    g.fillStyle=HUD_C.panelDeep;g.fill();
    g.strokeStyle=col;g.lineWidth=Math.max(1,1.3*u);g.stroke();
    this._text(label,px+tw/2,py+th/2+1,12,'center',col,800);
  }

  /* ── avisos hierárquicos ────────────────────────────────────────── */
  _warnings(f,warnings,combat,startY){
    const x=this._x,g=x.g,u=x.u;
    const list=this._warns;list.length=0;
    const danger=(msg,sub,ang)=>list.push({msg,sub,ang,level:2});
    const caution=(msg,sub)=>list.push({msg,sub,ang:null,level:1});
    // Perigo primeiro: míssil vindo (com direção RWR), puxe, estol, fogo.
    if(combat&&combat.threat>=2){
      let ang=null,clock='';
      const m=combat.missiles.find(m2=>m2.active&&m2.target==='player');
      if(m){
        const rel=Q.rot(Q.conj(f.q),V.sub(m.pos,f.pos));
        ang=Math.atan2(rel[0],-rel[2]);
        const deg=((ang/DEG)+360)%360;
        clock=' · '+(((Math.round(deg/30)%12)||12))+' HORAS';
      }
      danger('MÍSSIL VINDO',(clock?clock.slice(3)+' · ':'')+'SINALIZADOR (J)',ang);
    }
    if(warnings.pull)danger('PUXE!');
    if(warnings.stall)danger('ESTOL');
    if(f.fireLevel&&f.fireLevel()>0.05)danger('FOGO');
    // Cautelas menores.
    if(combat&&combat.threat>=1&&combat.threat<2)caution('AMEAÇA');
    if(warnings.gear)caution('TREM','BAIXE O TREM');
    if(Math.min(f.health.lwing,f.health.rwing)<0.45)
      caution(f.health.lwing<f.health.rwing?'ASA ESQ':'ASA DIR');
    if(f.health.tail<0.45)caution('CAUDA');
    const twin=!!(f.isTwin&&f.isTwin());
    const eng=twin?Math.min(f.health.engineL,f.health.engineR):f.health.engine;
    if(eng<0.55){
      let msg='MOTOR';
      if(eng<=0.05)msg='MOTOR PARADO';
      else if(twin&&(f.health.engineL<0.55)!==(f.health.engineR<0.55))
        msg=f.health.engineL<0.55?'MOTOR ESQ':'MOTOR DIR';
      caution(msg);
    }
    if(Math.abs(f.G)>7.5)caution('EXCESSO DE G');
    if(!list.length)return;

    const shown=list.slice(0,3); // nunca empilha mais de três
    // Retrato: coluna esquerda livre abaixo do painel da aeronave;
    // paisagem/PC: centro, logo abaixo da fita de rumo.
    let py=x.portrait?212:startY;
    for(const wn of shown){
      const isDanger=wn.level===2;
      const col=isDanger?HUD_C.red:HUD_C.amber;
      const size=isDanger?(x.portrait?15:17):13;
      const sub=x.portrait&&wn.sub?wn.sub.replace(' (J)',''):wn.sub;
      const twoLines=!!sub;
      const ph=(twoLines?(isDanger?44:38):(isDanger?32:25))*u;
      this._font(size,800);
      const msgW=g.measureText(wn.msg).width;
      this._font(11,700);
      const subW=sub?g.measureText(sub).width:0;
      const tw=clamp(Math.max(msgW,subW)+46*u,124*u,
        x.portrait?160:x.w-32);
      const px=x.portrait?12:clamp(x.cx-tw/2,8,x.w-tw-8);
      // Pulso suave no perigo; estático com "reduzir piscadas".
      g.globalAlpha=isDanger&&!this.reduceFlash
        ?0.78+0.22*Math.sin(x.t/150):1;
      this._chamfer(px,py,tw,ph,7*u);
      g.fillStyle=isDanger?'rgba(46,8,6,.78)':'rgba(42,28,4,.72)';g.fill();
      g.strokeStyle=col;g.lineWidth=Math.max(1.2,1.6*u);g.stroke();
      // Ícone: RWR com agulha no míssil; triângulo de alerta nos demais.
      const ix=px+17*u,iy=py+ph/2;
      if(wn.ang!=null){
        g.strokeStyle=col;g.lineWidth=Math.max(1,1.3*u);
        g.beginPath();g.arc(ix,iy,9*u,0,Math.PI*2);g.stroke();
        this._line(ix,iy,ix+Math.sin(wn.ang)*8*u,iy-Math.cos(wn.ang)*8*u,
          2,col);
        g.fillStyle=col;
        g.beginPath();g.arc(ix,iy,1.8*u,0,Math.PI*2);g.fill();
      }else{
        g.strokeStyle=col;g.lineWidth=Math.max(1.2,1.6*u);
        g.beginPath();
        g.moveTo(ix,iy-8*u);g.lineTo(ix+8*u,iy+6*u);g.lineTo(ix-8*u,iy+6*u);
        g.closePath();g.stroke();
        this._text('!',ix,iy+2*u,11,'center',col,800);
      }
      const tx=px+32*u+(tw-32*u)/2;
      if(twoLines){
        this._text(wn.msg,tx,py+ph/2-9*u,size,'center',
          isDanger?'#ffe3de':'#ffe9c4',800);
        this._text(sub,tx,py+ph/2+10*u,11,'center',
          isDanger?'#ffb3ab':'#ffd9a0',700);
      }else{
        this._text(wn.msg,tx,py+ph/2+1,size,'center',
          isDanger?'#ffe3de':'#ffe9c4',800);
      }
      g.globalAlpha=1;
      py+=ph+6*u;
    }
    if(list.length>3)
      this._text('+'+(list.length-3)+' AVISOS',x.portrait?92:x.cx,py+6*u,10,'center',
        HUD_C.dim,700);
  }
}
