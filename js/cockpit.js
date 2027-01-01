'use strict';
// 3D cockpit (eye at origin) with live instrument screens drawn on a canvas texture.
class Cockpit{
  constructor(R){
    this.R=R;const gl=R.gl;
    const dark=[0.075,0.082,0.09],panel=[0.11,0.12,0.135],edge=[0.2,0.215,0.23],black=[0.02,0.022,0.025],m=[0.08,0];
    const b=new MeshBuilder();
    // instrument panel and glare shield
    b.box([0,-0.43,-0.80],[0.92,0.40,0.04],panel,m);
    b.box([0,-0.232,-0.79],[0.94,0.03,0.10],black,m);
    b.box([0,-0.214,-0.73],[0.40,0.015,0.05],black,m);
    for(const x of [-0.27,0,0.27]){ // screen bezels with push buttons
      b.box([x,-0.375,-0.778],[0.228,0.228,0.012],black,m);
      for(let i=0;i<4;i++){const o=-0.066+i*0.044;
        b.box([x+o,-0.255,-0.768],[0.022,0.012,0.012],edge,m);b.box([x+o,-0.493,-0.768],[0.022,0.012,0.012],edge,m);
        b.box([x-0.119,-0.375+o,-0.768],[0.012,0.022,0.012],edge,m);b.box([x+0.119,-0.375+o,-0.768],[0.012,0.022,0.012],edge,m);}
    }
    b.box([0,-0.56,-0.79],[0.86,0.07,0.05],dark,m);
    // side consoles with switch rows
    for(const s of [-1,1]){
      b.box([s*0.52,-0.60,-0.30],[0.24,0.10,1.1],dark,m);
      b.box([s*0.79,-0.45,-0.25],[0.04,0.28,1.4],panel,m);
      for(let i=0;i<9;i++)for(let j=0;j<3;j++){
        const lit=Noise.hash(i+s*9,j)>0.8;
        b.box([s*(0.46+j*0.055),-0.54,-0.68+i*0.075],[0.022,0.022,0.028],lit?[0.15,0.75,0.4]:edge,lit?[0,0.8]:m);
      }
      // canopy sill
      b.box([s*0.80,-0.30,-0.3],[0.07,0.05,1.5],edge,[0.2,0]);
      // windscreen bow and HUD combiner posts
      b.cylinder([s*0.84,-0.29,-0.95],[s*0.62,0.37,-0.99],0.022,0.018,8,dark,[0.3,0]);
      b.cylinder([s*0.62,0.37,-0.99],[s*0.30,0.62,-1.0],0.018,0.018,8,dark,[0.3,0]);
      b.cylinder([s*0.155,-0.215,-0.73],[s*0.135,0.02,-0.80],0.007,0.007,6,black,m);
      // rear-view mirrors
      b.box([s*0.42,0.50,-0.88],[0.10,0.045,0.02],[0.3,0.38,0.46],[1.2,0.15]);
    }
    b.cylinder([-0.30,0.62,-1.0],[0.30,0.62,-1.0],0.018,0.018,8,dark,[0.3,0]);
    b.box([0,-0.214,-0.80],[0.30,0.012,0.012],black,m);
    // floor and seat shoulders
    b.box([0,-0.95,-0.4],[1.2,0.05,1.3],black,m);
    b.box([0,-0.35,0.28],[0.5,0.7,0.08],dark,m);
    this.body=R.mesh(b);
    const st=new MeshBuilder();
    st.cylinder([0,0,0],[0,0.2,0],0.018,0.016,8,black,[0.4,0]);
    st.box([0,0.235,0.005],[0.045,0.09,0.05],edge,[0.2,0]);st.box([0,0.285,0.02],[0.018,0.018,0.018],[0.8,0.15,0.1],[0,0.4]);
    this.stick=R.mesh(st);
    const th=new MeshBuilder();
    th.box([0,0.05,0],[0.02,0.1,0.02],black,m);th.box([0,0.11,0],[0.085,0.05,0.06],edge,[0.3,0]);
    this.lever=R.mesh(th);
    // screens: canvas 1024x384 -> three square displays plus a lamp strip
    this.canvas=document.createElement('canvas');this.canvas.width=1024;this.canvas.height=384;
    this.g=this.canvas.getContext('2d');
    this.tex=R.texture(this.canvas);
    const q=[],quad=(cx,cy,w,h,z,u0,v0,u1,v1)=>{
      const P=[[cx-w/2,cy+h/2,u0,v0],[cx+w/2,cy+h/2,u1,v0],[cx+w/2,cy-h/2,u1,v1],[cx-w/2,cy-h/2,u0,v1]];
      for(const i of [0,1,2,0,2,3])q.push(P[i][0],P[i][1],z,P[i][2],P[i][3]);};
    [-0.27,0,0.27].forEach((x,i)=>quad(x,-0.375,0.208,0.208,-0.771,i*342/1024,0,(i*342+340)/1024,340/384));
    quad(0,-0.56,0.62,0.026,-0.762,0,342/384,1,1);
    this.screenBuf=R.buffer(new Float32Array(q));this.screenCount=q.length/5;
  }
  draw(f,vp,q,env){
    const R=this.R,origin=[0,0,0],base=M4.compose(q,origin);
    R.draw(this.body,base);
    const move=(pos,rot)=>M4.compose(Q.mul(q,rot),Q.rot(q,pos));
    R.draw(this.stick,move([0,-0.72,-0.48],Q.mul(Q.axis([1,0,0],f.ctrl.pitch*0.22),Q.axis([0,0,1],-f.ctrl.roll*0.22))));
    R.draw(this.lever,move([-0.43,-0.55,-0.36-f.throttle*0.2],Q.id()));
    const gl=R.gl,p=R.tex;R.use(p);
    gl.uniformMatrix4fv(p.u.uVP,false,vp);gl.uniformMatrix4fv(p.u.uModel,false,base);
    gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,this.tex);
    gl.bindBuffer(gl.ARRAY_BUFFER,this.screenBuf);R.attr(p,'aPos',3,5,0);R.attr(p,'aUV',2,5,3);
    gl.drawArrays(gl.TRIANGLES,0,this.screenCount);
  }
  // redraw instruments (called about 15 times a second)
  refresh(f,world,warnings){
    const g=this.g,e=Q.toEuler(f.q),deg=r=>r/DEG;
    g.fillStyle='#05090c';g.fillRect(0,0,1024,384);
    const text=(t,x,y,size,color='#bfe8d0',align='center')=>{g.fillStyle=color;g.font=`600 ${size}px ui-monospace,Menlo,monospace`;g.textAlign=align;g.textBaseline='middle';g.fillText(t,x,y);};
    // left display: engine and airframe status
    text('MOTOR / ESTRUTURA',170,22,20,'#6fc6ff');
    const arc=(cx,cy,r,v,label,val,color)=>{
      g.lineWidth=11;g.strokeStyle='#1d2b33';g.beginPath();g.arc(cx,cy,r,0.75*Math.PI,2.25*Math.PI);g.stroke();
      g.strokeStyle=color;g.beginPath();g.arc(cx,cy,r,0.75*Math.PI,0.75*Math.PI+clamp(v,0,1)*1.5*Math.PI);g.stroke();
      text(val,cx,cy,26);text(label,cx,cy+r+8,17,'#7f9aa6');};
    const ab=f.spool>0.86;
    arc(92,100,48,f.spool,'RPM %',Math.round(62+f.spool*38),ab?'#ffb02e':'#4be08a');
    const engWorst=(f.isTwin&&f.isTwin())?Math.min(f.health.engineL,f.health.engineR):f.health.engine;
    arc(248,100,48,f.spool*0.8+(1-engWorst)*0.35,'EGT °C',Math.round(380+f.spool*520+(1-engWorst)*260),engWorst<0.6?'#ff5348':'#4be08a');
    // damage silhouette
    const col=k=>f.health[k]>0.8?'#2f7d55':f.health[k]>0.45?'#d8a11d':'#e2453b';
    const poly=(pts,c)=>{g.fillStyle=c;g.beginPath();pts.forEach((p,i)=>i?g.lineTo(p[0],p[1]):g.moveTo(p[0],p[1]));g.closePath();g.fill();};
    poly([[170,182],[183,230],[183,305],[157,305],[157,230]],col('body'));
    // Inner wing = main structure; outer segment = wingtip sub-zone.
    poly([[157,236],[112,268],[112,297],[157,290]],col('lwing'));poly([[183,236],[228,268],[228,297],[183,290]],col('rwing'));
    // A separated tip is absent from the silhouette, not merely red.
    if(f.detached&&f.detached.tipL)poly([[112,268],[96,282],[96,294],[112,297]],'#3a2020');
    else poly([[112,268],[80,290],[80,302],[112,297]],col('tipL'));
    if(f.detached&&f.detached.tipR)poly([[228,268],[244,282],[244,294],[228,297]],'#3a2020');
    else poly([[228,268],[260,290],[260,302],[228,297]],col('tipR'));
    poly([[157,292],[126,322],[214,322],[183,292]],col('tail'));
    if(f.isTwin&&f.isTwin()){g.fillStyle=col('engineL');g.fillRect(156,306,11,22);
      g.fillStyle=col('engineR');g.fillRect(173,306,11,22);}
    else{g.fillStyle=col('engine');g.fillRect(160,306,20,22);}
    if(f.fireLevel&&f.fireLevel()>0.05)text('FOGO',170,196,24,'#ff5348');
    for(const [x,y] of [[170,205],[146,286],[194,286]]){g.fillStyle=f.gear>0.95?col('gear'):'#22333c';g.beginPath();g.arc(x,y,6,0,7);g.fill();}
    text(f.gear>0.95?'TREM ↓':f.gear<0.05?'TREM ↑':'TREM ··',52,186,18,f.gear>0.95?'#4be08a':'#7f9aa6');
    text('POT '+Math.round(f.throttle*100),286,186,18);
    // centre display: attitude indicator
    g.save();g.beginPath();g.rect(342,0,340,340);g.clip();
    g.translate(512,170);g.rotate(-e.phi);
    const ppd=5.2,off=deg(e.theta)*ppd;
    g.fillStyle='#2f79b8';g.fillRect(-400,-900+off,800,900);g.fillStyle='#7a5a34';g.fillRect(-400,off,800,900);
    g.strokeStyle='#fff';g.fillStyle='#fff';g.lineWidth=3;
    g.beginPath();g.moveTo(-300,off);g.lineTo(300,off);g.stroke();
    for(let p=-90;p<=90;p+=10){if(!p)continue;const y=off-p*ppd,w=p%20?34:56;
      if(Math.abs(y)>170)continue;g.beginPath();g.moveTo(-w,y);g.lineTo(w,y);g.stroke();text(Math.abs(p),w+22,y,18,'#fff');}
    g.restore();
    g.strokeStyle='#ffc61a';g.lineWidth=7;g.beginPath();g.moveTo(432,170);g.lineTo(482,170);g.lineTo(512,190);g.lineTo(542,170);g.lineTo(592,170);g.stroke();
    g.fillStyle='rgba(0,0,0,.65)';g.fillRect(346,140,84,60);g.fillRect(594,140,84,60);g.fillRect(462,300,100,36);
    text(Math.round(f.ias*1.944),388,160,26);text('KT',388,186,15,'#7f9aa6');
    text(Math.round(f.pos[1]*3.281/10)*10,636,160,24);text('FT',636,186,15,'#7f9aa6');
    const hdg=(Math.round(deg(e.psi))+360)%360;
    text(String(hdg).padStart(3,'0')+'°',512,318,26);
    // right display: heading-up moving map
    g.save();g.beginPath();g.rect(684,0,340,340);g.clip();
    g.translate(854,190);
    const scale=130/9000;
    g.save();g.rotate(-e.psi);
    const step=1200;
    for(let dx=-13200;dx<=13200;dx+=step)for(let dz=-13200;dz<=13200;dz+=step){
      const h=world.height(f.pos[0]+dx,f.pos[2]+dz);
      g.fillStyle=h<0?'#0a2740':h<150?'#1f4a2a':h<600?'#4a5a2c':h<1200?'#6b5b41':'#a8adb4';
      g.fillRect((dx-step/2)*scale,(dz-step/2)*scale,step*scale+1,step*scale+1);
    }
    const rx=-f.pos[0]*scale,rz=-f.pos[2]*scale;
    g.strokeStyle='#fff';g.lineWidth=5;g.beginPath();g.moveTo(rx,rz-1500*scale);g.lineTo(rx,rz+1500*scale);g.stroke();
    g.strokeStyle='#ffd24a';g.lineWidth=2;g.beginPath();g.arc(rx,rz,12,0,7);g.stroke();
    g.restore();
    g.strokeStyle='#8fe3b4';g.lineWidth=2;for(const r of [65,130]){g.beginPath();g.arc(0,0,r,0,7);g.stroke();}
    poly([[0,-13],[9,11],[0,6],[-9,11]],'#fff');
    g.restore();
    text('NAV',720,20,20,'#6fc6ff');text('N '+String(hdg).padStart(3,'0'),854,20,22);
    text('BASE '+(Math.hypot(f.pos[0],f.pos[2])/1852).toFixed(1)+' NM',962,322,16,'#ffd24a');
    // lamp strip (ENGINE lamp lights if either side is degraded on twin airframes)
    const engOn=(typeof f.isTwin==='function'&&f.isTwin())
      ?(f.health.engineL<0.7||f.health.engineR<0.7)
      :f.health.engine<0.7;
    const fireOn=f.fireLevel&&f.fireLevel()>0.05;
    const lamps=[['ESTOL',warnings.stall,'#ff4238'],['PUXE!',warnings.pull,'#ff4238'],['MOTOR',engOn,'#ffb02e'],['ESTRUT.',Math.min(f.health.lwing,f.health.rwing,f.health.tipL,f.health.tipR,f.health.tail,f.health.body)<0.7,'#ffb02e'],
      ['TREM',warnings.gear,'#ffb02e'],['FOGO',fireOn,'#ff4238'],['FREIO',f.brake,'#4be08a'],['PC',ab,'#4be08a']];
    lamps.forEach(([t,on,c],i)=>{g.fillStyle=on?c:'#131c21';g.fillRect(i*128+4,344,120,38);text(t,i*128+64,364,21,on?'#06100a':'#46606c');});
    this.R.texture(this.canvas,this.tex);
  }
}
