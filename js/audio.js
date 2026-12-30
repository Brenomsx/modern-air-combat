'use strict';
// All sound is synthesised with Web Audio; nothing is downloaded.
class Sound{
  constructor(){this.ctx=null;this.master=0.8;this.engineVol=0.8;this.warnVol=0.7;this.nextBeep=0;}
  start(){
    if(this.ctx){this.ctx.resume().catch(()=>{});return;}
    const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;
    try{
      const c=this.ctx=new AC();
      this.out=c.createGain();this.out.connect(c.destination);
      const len=c.sampleRate*2,buf=c.createBuffer(1,len,c.sampleRate),data=buf.getChannelData(0);
      let last=0;for(let i=0;i<len;i++){const w=Math.random()*2-1;last=(last+0.04*w)/1.04;data[i]=w*0.35+last*2.4;}
      this.noiseBuf=buf;
      const noise=(type,freq,q)=>{const s=c.createBufferSource();s.buffer=buf;s.loop=true;
        const f=c.createBiquadFilter();f.type=type;f.frequency.value=freq;f.Q.value=q;
        const g=c.createGain();g.gain.value=0;s.connect(f);f.connect(g);g.connect(this.out);s.start();return {f,g};};
      const osc=(type,freq)=>{const o=c.createOscillator();o.type=type;o.frequency.value=freq;
        const g=c.createGain();g.gain.value=0;const f=c.createBiquadFilter();f.type='lowpass';f.frequency.value=1800;
        o.connect(f);f.connect(g);g.connect(this.out);o.start();return {o,g,f};};
      this.rumble=noise('lowpass',300,0.6);this.roar=noise('bandpass',900,0.5);this.wind=noise('bandpass',600,0.35);
      this.turbine=osc('sawtooth',90);this.whine=osc('sine',900);this.hum=osc('triangle',400);
    }catch(e){this.ctx=null;}
  }
  set(param,v){param.setTargetAtTime(v,this.ctx.currentTime,0.08);}
  update(f,cockpit,active){
    if(!this.ctx)return;
    this.set(this.out.gain,active?this.master:0);
    if(!active||!f)return;
    const rpm=f.health.engine<=0.05?0:f.spool,e=this.engineVol,inside=cockpit?0.55:1;
    const ab=Math.max(0,rpm-0.85)/0.15+(f.boosting?0.35:0);
    this.set(this.rumble.g.gain,(0.12+rpm*0.34+ab*0.28)*e*inside);this.set(this.rumble.f.frequency,160+rpm*520+(f.boosting?80:0));
    this.set(this.roar.g.gain,(rpm*rpm*0.12+ab*0.32)*e*inside);
    this.set(this.turbine.o.frequency,55+rpm*150+(f.boosting?40:0));this.set(this.turbine.g.gain,(0.025+rpm*0.03)*e);
    this.set(this.whine.o.frequency,700+rpm*2300*(f.health.engine<0.6?0.93+Math.random()*0.14:1));
    this.set(this.whine.g.gain,0.012*e*(cockpit?0.7:1));
    const w=clamp(f.ias/320,0,1.35);
    this.set(this.wind.g.gain,(w*w*0.38+(f.stalled?0.25:0)+f.gear*w*0.2+(f.airbrake?0.12:0))*e*(cockpit?1:0.7));
    this.set(this.wind.f.frequency,300+w*1400);
    this.set(this.hum.g.gain,cockpit?0.012*e:0);
  }
  beep(freq,dur,vol,type='square'){
    if(!this.ctx)return;const c=this.ctx,o=c.createOscillator(),g=c.createGain(),t=c.currentTime;
    o.type=type;o.frequency.value=freq;g.gain.setValueAtTime(vol*this.warnVol*0.25,t);g.gain.exponentialRampToValueAtTime(0.001,t+dur);
    o.connect(g);g.connect(this.out);o.start(t);o.stop(t+dur);
  }
  thump(strength){
    if(!this.ctx)return;const c=this.ctx,s=c.createBufferSource(),f=c.createBiquadFilter(),g=c.createGain(),t=c.currentTime;
    s.buffer=this.noiseBuf;f.type='lowpass';f.frequency.value=260+strength*200;
    g.gain.setValueAtTime(Math.min(1.4,strength),t);g.gain.exponentialRampToValueAtTime(0.001,t+0.6+strength*0.5);
    s.connect(f);f.connect(g);g.connect(this.out);s.start(t);s.stop(t+1.4);
  }
  // one warning at a time, highest priority first
  warn(kind,now){
    if(!this.ctx||!kind||now<this.nextBeep)return;
    if(kind==='pull'){this.beep(880,0.18,1);setTimeout(()=>this.beep(660,0.18,1),190);this.nextBeep=now+0.55;}
    else if(kind==='stall'){this.beep(420,0.12,0.9);this.nextBeep=now+0.22;}
    else if(kind==='gear'){this.beep(560,0.3,0.6,'triangle');this.nextBeep=now+1.1;}
    else{this.beep(740,0.14,0.6,'triangle');this.nextBeep=now+2.4;}
  }
}
