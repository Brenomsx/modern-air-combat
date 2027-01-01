'use strict';
// All sound is synthesised with Web Audio; nothing is downloaded.
// Pure damage-audio state: what the soundscape should express for a given
// flight condition. Zero across the board for an intact aircraft.
function damageAudioState(f){
  if(!f||!f.health)return {fire:0,flutter:0,cough:0,severity:0,windBuffet:0};
  const h=f.health;
  const severity=clamp((0.7-Math.min(h.lwing,h.rwing,h.tail,h.body))/0.7,0,1);
  return {
    fire:typeof f.fireLevel==='function'?f.fireLevel():0,
    flutter:f.flutter||0,
    cough:1-Math.min(f.surgeL==null?1:f.surgeL,f.surgeR==null?1:f.surgeR),
    severity,
    windBuffet:clamp((0.45-Math.min(h.body,h.tail))/0.45,0,1)*smooth(90,220,f.ias||0)
  };
}
class Sound{
  constructor(){this.ctx=null;this.master=0.8;this.engineVol=0.8;this.warnVol=0.7;this.nextBeep=0;this.nextCriticalBeep=0;}
  start(){
    if(this.ctx){this.ctx.resume().catch(()=>{});return;}
    const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;
    try{
      const c=this.ctx=new AC();
      this.out=c.createGain();this.out.gain.value=0;
      // Master compressor: cannon+explosion+alert stacking stays clean
      // instead of clipping on small phone speakers.
      if(c.createDynamicsCompressor){
        const comp=c.createDynamicsCompressor();
        comp.threshold.value=-18;comp.ratio.value=6;comp.attack.value=0.004;comp.release.value=0.18;
        this.out.connect(comp);comp.connect(c.destination);
      }else this.out.connect(c.destination);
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
      this.fireNoise=noise('bandpass',420,0.4);this.creakOsc=osc('sawtooth',64);
      this.turbine=osc('sawtooth',90);this.whine=osc('sine',900);this.hum=osc('triangle',400);
    }catch(e){this.ctx=null;}
  }
  set(param,v){param.setTargetAtTime(Number.isFinite(v)?v:0,this.ctx.currentTime,0.08);}
  resetWarnings(){this.nextBeep=0;this.nextCriticalBeep=0;}
  update(f,cockpit,active){
    if(!this.ctx)return;
    this.set(this.out.gain,active?this.master:0);
    if(!active||!f)return;
    const rpm=f.health.engine<=0.05?0:f.spool,e=this.engineVol,inside=cockpit?0.55:1;
    const ab=Math.max(0,rpm-0.85)/0.15+(f.boosting?0.35:0);
    // Acceleration whoosh: spool rising fast = throttle punch you can hear.
    // Declared before first use (roar gain below) — TDZ otherwise.
    const spoolRate=clamp((rpm-(this._prevRpm==null?rpm:this._prevRpm))*8,-1,1);
    this._prevRpm=rpm;
    this.set(this.rumble.g.gain,(0.12+rpm*0.34+ab*0.28)*e*inside);this.set(this.rumble.f.frequency,160+rpm*520+(f.boosting?80:0));
    this.set(this.roar.g.gain,(rpm*rpm*0.14+ab*0.4+Math.max(0,spoolRate)*0.12)*e*inside);
    this.set(this.turbine.o.frequency,55+rpm*150+(f.boosting?40:0));this.set(this.turbine.g.gain,(0.025+rpm*0.03)*e);
    this.set(this.whine.o.frequency,700+rpm*2300*(f.health.engine<0.6?0.93+Math.random()*0.14:1));
    this.set(this.whine.g.gain,0.012*e*(cockpit?0.7:1));
    const w=clamp(f.ias/300,0,1.45);
    const dmg=damageAudioState(f);
    this.set(this.wind.g.gain,(w*w*0.38+(f.stalled?0.25:0)+f.gear*w*0.2+(f.airbrake?0.12:0)
      +dmg.flutter*0.22+dmg.windBuffet*0.18)*e*(cockpit?1:0.7));
    this.set(this.wind.f.frequency,300+w*1400+dmg.flutter*500);
    this.set(this.hum.g.gain,cockpit?0.012*e:0);
    // Engine cough follows the physics surge factor; fire crackles with a
    // flickering noise band; structure creaks under load when damaged.
    this.set(this.rumble.g.gain,(0.12+rpm*0.34+ab*0.28)*e*inside*(1-dmg.cough*0.45));
    if(this.fireNoise){
      const flicker=0.75+0.25*Math.sin(f.time*31)+0.15*Math.random();
      this.set(this.fireNoise.g.gain,dmg.fire*0.3*e*flicker);
      this.set(this.fireNoise.f.frequency,340+dmg.fire*520);
    }
    if(this.creakOsc){
      const load=clamp(Math.abs(f.G-1)/5,0,1);
      const creak=dmg.severity>0.25?dmg.severity*(0.25+load)*Math.max(0,Math.sin(f.time*2.7))*0.02:0;
      this.set(this.creakOsc.g.gain,creak*e);
      this.set(this.creakOsc.o.frequency,52+dmg.severity*46+load*22);
    }
  }
  beep(freq,dur,vol,type='square'){
    if(!this.ctx)return;const c=this.ctx,o=c.createOscillator(),g=c.createGain(),t=c.currentTime;
    o.type=type;o.frequency.value=freq;g.gain.setValueAtTime(Math.max(0.001,vol*this.warnVol*0.25),t);g.gain.exponentialRampToValueAtTime(0.001,t+dur);
    o.connect(g);g.connect(this.out);o.start(t);o.stop(t+dur);
  }
  thump(strength){
    if(!this.ctx)return;const c=this.ctx,s=c.createBufferSource(),f=c.createBiquadFilter(),g=c.createGain(),t=c.currentTime;
    s.buffer=this.noiseBuf;f.type='lowpass';f.frequency.value=260+strength*200;
    g.gain.setValueAtTime(Math.min(1.4,strength),t);g.gain.exponentialRampToValueAtTime(0.001,t+0.6+strength*0.5);
    s.connect(f);f.connect(g);g.connect(this.out);s.start(t);s.stop(t+1.4);
  }
  /** Metal tearing: noise burst + descending groan (piece separation). */
  tear(){
    if(!this.ctx)return;const c=this.ctx,t=c.currentTime;
    const s=c.createBufferSource();s.buffer=this.noiseBuf;
    const f=c.createBiquadFilter();f.type='bandpass';f.Q.value=1.2;
    f.frequency.setValueAtTime(2400,t);f.frequency.exponentialRampToValueAtTime(300,t+0.7);
    const g=c.createGain();g.gain.setValueAtTime(Math.max(0.001,0.9*this.master),t);
    g.gain.exponentialRampToValueAtTime(0.001,t+0.85);
    s.connect(f);f.connect(g);g.connect(this.out);s.start(t);s.stop(t+0.9);
    const o=c.createOscillator();o.type='sawtooth';
    o.frequency.setValueAtTime(180,t);o.frequency.exponentialRampToValueAtTime(55,t+0.8);
    const og=c.createGain();og.gain.setValueAtTime(Math.max(0.001,0.16*this.master),t);
    og.gain.exponentialRampToValueAtTime(0.001,t+0.85);
    o.connect(og);og.connect(this.out);o.start(t);o.stop(t+0.9);
  }
  /** Fire warning: urgent double tone, distinct from stall/pull-up. */
  fireAlarm(){
    if(!this.ctx)return;
    this.beep(980,0.14,1,'square');setTimeout(()=>this.beep(980,0.14,1,'square'),170);
    setTimeout(()=>this.beep(760,0.2,1,'square'),340);
  }
  /** A zone reaching critical/failed: descending caution pair. */
  damageCaution(failed){
    if(!this.ctx)return;
    this.beep(failed?520:660,0.16,0.8,'triangle');
    setTimeout(()=>this.beep(failed?340:440,0.22,0.8,'triangle'),180);
  }
  /** Cannon burst: short filtered noise crack, throttled internally. */
  cannon(enemy,vol){
    if(!this.ctx)return;const t=this.ctx.currentTime;
    if(t-(this._cannonAt||0)<0.07)return;this._cannonAt=t;
    const c=this.ctx,s=c.createBufferSource();s.buffer=this.noiseBuf;
    const f=c.createBiquadFilter();f.type='bandpass';f.Q.value=0.8;
    f.frequency.value=enemy?480:620;
    const g=c.createGain();g.gain.setValueAtTime(Math.max(0.001,(enemy?0.18:0.46)*(vol==null?1:vol)*this.master),t);
    g.gain.exponentialRampToValueAtTime(0.001,t+0.12);
    s.connect(f);f.connect(g);g.connect(this.out);s.start(t);s.stop(t+0.13);
  }
  /** Missile launch whoosh. */
  missile(){
    if(!this.ctx)return;const c=this.ctx,t=c.currentTime;
    const s=c.createBufferSource();s.buffer=this.noiseBuf;
    const f=c.createBiquadFilter();f.type='bandpass';f.Q.value=1.4;
    f.frequency.setValueAtTime(320,t);f.frequency.exponentialRampToValueAtTime(1900,t+0.7);
    const g=c.createGain();g.gain.setValueAtTime(0.001,t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.001,0.5*this.master),t+0.12);
    g.gain.exponentialRampToValueAtTime(0.001,t+1.1);
    s.connect(f);f.connect(g);g.connect(this.out);s.start(t);s.stop(t+1.2);
  }
  /** Distant explosion: deep boom scaled by strength 0..1. */
  explosion(strength){
    if(!this.ctx)return;this.thump(0.7+strength*0.9);
    const c=this.ctx,t=c.currentTime,s=c.createBufferSource();s.buffer=this.noiseBuf;
    const f=c.createBiquadFilter();f.type='lowpass';f.frequency.value=420;
    const g=c.createGain();g.gain.setValueAtTime(Math.max(0.001,0.55*strength*this.master),t);
    g.gain.exponentialRampToValueAtTime(0.001,t+1.5);
    s.connect(f);f.connect(g);g.connect(this.out);s.start(t);s.stop(t+1.6);
  }
  lockTone(acquired){this.beep(acquired?1560:1040,acquired?0.16:0.07,0.55,'sine');}
  hitMarker(){if(!this.ctx)return;const t=this.ctx.currentTime;
    if(t-(this._hitAt||0)<0.09)return;this._hitAt=t;
    this.beep(2150,0.05,0.55,'square');}
  objective(){this.beep(880,0.12,0.6,'triangle');
    setTimeout(()=>this.beep(1318,0.18,0.6,'triangle'),130);}
  /** Route a node through a stereo panner when available (bearing cue). */
  _pan(node,pan){
    if(this.ctx.createStereoPanner&&pan){
      const p=this.ctx.createStereoPanner();p.pan.value=clamp(pan,-1,1);
      node.connect(p);p.connect(this.out);return p;
    }
    node.connect(this.out);return node;
  }
  /** Flare pop + fizz. */
  flare(){
    if(!this.ctx)return;const c=this.ctx,t=c.currentTime;
    const s=c.createBufferSource();s.buffer=this.noiseBuf;
    const f=c.createBiquadFilter();f.type='highpass';f.frequency.value=1800;
    const g=c.createGain();g.gain.setValueAtTime(Math.max(0.001,0.32*this.master),t);
    g.gain.exponentialRampToValueAtTime(0.001,t+0.5);
    s.connect(f);f.connect(g);g.connect(this.out);s.start(t);s.stop(t+0.55);
  }
  /** Radio squelch click before a controller call. */
  radio(){
    if(!this.ctx)return;
    this.beep(1420,0.045,0.35,'square');
    setTimeout(()=>this.beep(980,0.04,0.25,'square'),60);
  }
  /** Lock acquiring: pitch rises with progress (called throttled). */
  lockProgress(p){
    if(!this.ctx)return;const t=this.ctx.currentTime;
    if(t-(this._lockAt||0)<0.16)return;this._lockAt=t;
    this.beep(760+760*clamp(p,0,1),0.06,0.32,'sine');
  }
  /** UI click for menu buttons. */
  ui(){this.beep(660,0.05,0.3,'triangle');}
  /** Gear transit clunk / touchdown chirp. */
  gearClunk(){this.thump(0.45);this.beep(190,0.12,0.4,'triangle');}
  chirp(){if(!this.ctx)return;this.beep(1180,0.07,0.3,'sine');}
  // Critical warnings have their own gate: a low-priority caution must
  // never suppress pull-up/stall/fire/threat for seconds.
  warn(kind,now){
    if(!this.ctx||!kind)return;
    const critical=kind==='pull'||kind==='stall'||kind==='fire'||kind==='threat';
    if(critical){if(now<this.nextCriticalBeep)return;}
    else if(now<this.nextBeep||now<this.nextCriticalBeep)return;
    if(kind==='pull'){this.beep(880,0.18,1);setTimeout(()=>this.beep(660,0.18,1),190);this.nextCriticalBeep=now+0.55;}
    else if(kind==='stall'){this.beep(420,0.12,0.9);this.nextCriticalBeep=now+0.22;}
    else if(kind==='fire'){this.beep(980,0.14,1,'square');setTimeout(()=>this.beep(760,0.16,1,'square'),170);this.nextCriticalBeep=now+1.4;}
    else if(kind==='threat'){this.beep(1240,0.09,0.9,'square');setTimeout(()=>this.beep(1240,0.09,0.9,'square'),120);this.nextCriticalBeep=now+0.8;}
    else if(kind==='gear'){this.beep(560,0.3,0.6,'triangle');this.nextBeep=now+1.1;}
    else{this.beep(740,0.14,0.6,'triangle');this.nextBeep=now+2.4;}
  }
}
