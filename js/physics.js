'use strict';
// Flight model. Entertainment-grade: coefficient-based forces, lagged rotational response.
// Improvements (cycle 1):
//  - Numerical guards (NaN/Inf recovery, rate/α clamps)
//  - Rotational inertia scaling via aircraft Iroll/Ipitch/Iyaw factors
//  - Independent left/right engine health for twin-engine airframes
//  - Structure collision hooks (queried from World.colliders)
const PHYS={g:9.81,rho0:1.225,scaleHeight:8500,dt:1/120,
  turbulence:{off:0,light:1,heavy:3},
  crashSink:11,hardSink:4.5,brakeDecel:5.5,rollFriction:0.025,offroadFriction:0.12,
  // Absolute body-rate caps (rad/s) for numerical safety
  maxRollRate:8,maxPitchRate:4,maxYawRate:2.5,
  maxAlpha:55*Math.PI/180,maxBeta:40*Math.PI/180};

// Core damage zones. Twin aircraft additionally track engineL / engineR.
//
// Cycle 3-2 stage 1 (foundation only — no new physical consequences):
// tipL/tipR are sub-zones of lwing/rwing used for identification and visuals.
// lwing/rwing remain the main wing structure and the only wing zones read by
// the flight model; tip health is never added on top of wing health, so tip
// damage cannot double-count wing damage. If a later stage gives tips an
// effect, it must come out of the parent wing's existing damage budget
// (a share of the wing effect), not as an additional penalty.
// body is the fuselage/cockpit zone, likewise identification/visual only here.
const DAMAGE_PARTS=['engine','lwing','rwing','tipL','tipR','tail','gear','body'];
const DAMAGE_LABEL={
  engine:'ENGINE',engineL:'L ENGINE',engineR:'R ENGINE',
  lwing:'L WING',rwing:'R WING',tipL:'L WINGTIP',tipR:'R WINGTIP',
  tail:'TAIL',gear:'GEAR',body:'FUSELAGE'
};
// Discrete damage states derived from continuous health (0..1). Thresholds
// match the colours the MFD silhouette already used (0.8 / 0.45), with 0.15
// as the failure floor. States are classification only in stage 1.
const DAMAGE_STATE_LABEL={ok:'OK',damaged:'DAMAGED',critical:'CRITICAL',failed:'FAILED'};
function damageStateOf(health){
  return health>0.8?'ok':health>0.45?'damaged':health>0.15?'critical':'failed';
}

class Flight{
  constructor(def,world,opts){
    this.def=def;this.world=world;this.opts=opts;this.events=[];this.reset('runway');
  }
  /** True when this airframe has independent left/right engines. */
  isTwin(){return !!(this.def.twin||this.def.engines>1);}
  reset(where){
    const air=where==='air';
    this.pos=air?[0,900,5200]:[0,WORLD.fieldY+this.def.gearHeight,1380];
    this.vel=air?[0,0,-180]:[0,0,0];
    this.q=Q.euler(0,air?3*DEG:0,0);
    this.p=0;this.qr=0;this.r=0;       // roll, pitch, yaw rates (rad/s)
    this.throttle=air?0.7:0;
    // Per-engine spool (twin) or single spool mirrored into both slots
    const s0=air?0.7:0.05;
    this.spool=s0;this.spoolL=s0;this.spoolR=s0;
    this.gearDown=!air;this.gear=air?0:1;
    this.onGround=!air;this.brake=false;this.airbrake=false;
    this.alpha=0;this.beta=0;this.G=1;this.ias=air?170:0;this.tas=this.ias;this.mach=0;this.vs=0;
    this.stalled=false;this.crashed=false;this.crashReason='';this.time=0;this.airTime=air?5:0;
    // engine = aggregate (min of L/R for twin, single value otherwise)
    // engineL / engineR always present so UI and particles can read either form.
    // Only physical zones carry a discrete state / emit transitions (see
    // damageZones): single = 'engine', twin = 'engineL' + 'engineR'. The
    // aggregate 'engine' on a twin (and the mirrored L/R slots on a single)
    // stays readable for calculations/UI but never emits state events.
    this.health={engine:1,engineL:1,engineR:1,lwing:1,rwing:1,tipL:1,tipR:1,tail:1,gear:1,body:1};
    // Discrete state per physical zone, kept in sync by refreshDamageStates().
    this.damageStates={};
    for(const k of this.damageZones())this.damageStates[k]=damageStateOf(this.health[k]);
    this.shake=0;this.turb=[0,0,0];this.ctrl={pitch:0,roll:0,yaw:0};
    this.lastLanding=null;this.events=[];
    this.prev={pos:this.pos.slice(),q:this.q.slice()};
    this.repairTime=0;
  }
  emit(type,data){this.events.push({type,data});}
  /** Keep aggregate engine health in sync with L/R (or the single value). */
  syncEngineHealth(){
    if(this.isTwin()){
      this.health.engine=Math.min(this.health.engineL,this.health.engineR);
    }else{
      this.health.engineL=this.health.engine;
      this.health.engineR=this.health.engine;
    }
  }
  /** Physical damage zones for this airframe (aggregate/mirrored engine
   *  slots excluded, so state events are never duplicated). */
  damageZones(){
    return this.isTwin()
      ?['engineL','engineR','lwing','rwing','tipL','tipR','tail','gear','body']
      :DAMAGE_PARTS;
  }
  /** Re-derive discrete states; emit one 'damageState' event per transition
   *  of a physical zone. The twin aggregate 'engine' (min of L/R) and the
   *  single-engine mirrored 'engineL'/'engineR' slots are not zones and
   *  never emit. */
  refreshDamageStates(){
    for(const k of this.damageZones()){
      const next=damageStateOf(this.health[k]);
      if(next!==this.damageStates[k]){
        const from=this.damageStates[k];
        this.damageStates[k]=next;
        this.emit('damageState',{part:k,from,to:next,health:this.health[k]});
      }
    }
  }
  damage(part,amount,why){
    if(this.crashed)return;
    // Map generic 'engine' hits: twin gets a random side, single uses aggregate
    let target=part;
    if(part==='engine'&&this.isTwin()){
      target=Math.random()<0.5?'engineL':'engineR';
    }
    if(!(target in this.health))return;
    const before=this.health[target];
    this.health[target]=Math.max(0,before-amount*(this.opts.damageScale??1));
    if(target==='engineL'||target==='engineR'||target==='engine')this.syncEngineHealth();
    if(this.health[target]<before){
      this.shake=Math.min(1.5,this.shake+amount*1.6);
      this.emit('damage',{part:target,why,amount});
      this.refreshDamageStates();
    }
  }
  /** Ground-crew repair: restore every zone, resync engines, emit the
   *  resulting damageState transitions once. Used by contact() when a
   *  stopped aircraft is repaired on the apron/runway. */
  repairAll(){
    for(const k of Object.keys(this.health))this.health[k]=1;
    this.syncEngineHealth();
    this.refreshDamageStates();
    this.emit('msg','Ground crew: aircraft repaired');
  }
  randomFault(){
    // Physical zones only (independent engines for twin airframes)
    const pool=this.damageZones();
    const part=pool[(Math.random()*pool.length)|0];
    this.damage(part,0.3+Math.random()*0.35,'Simulated fault');
    return part;
  }
  worst(){
    return Math.min(...this.damageZones().map(k=>this.health[k]));
  }
  crash(reason){
    if(this.crashed)return;
    this.crashed=true;this.crashReason=reason;this.vel=[0,0,0];this.p=this.qr=this.r=0;this.shake=1.6;
    for(const k of Object.keys(this.health))this.health[k]=Math.min(this.health[k],0.15);
    this.syncEngineHealth();
    this.refreshDamageStates();
    this.emit('crash',{why:reason});
  }
  toggleGear(){
    if(this.onGround){this.emit('msg','Gear locked while on the ground');return;}
    if(this.health.gear<0.4){this.emit('msg','GEAR JAMMED');return;}
    this.gearDown=!this.gearDown;this.emit('gear',this.gearDown);
  }
  /** Recover from non-finite state (rare numerical blow-up). */
  sanitize(){
    const finite=(v)=>Number.isFinite(v);
    if(!this.pos.every(finite)||!this.vel.every(finite)||!this.q.every(finite)){
      this.pos=[0,Math.max(200,WORLD.fieldY+50),0];
      this.vel=[0,0,-80];
      this.q=Q.euler(0,0,0);
      this.p=this.qr=this.r=0;
      this.emit('msg','Flight computer reset (numerical fault)');
    }
    this.p=clamp(this.p,-PHYS.maxRollRate,PHYS.maxRollRate);
    this.qr=clamp(this.qr,-PHYS.maxPitchRate,PHYS.maxPitchRate);
    this.r=clamp(this.r,-PHYS.maxYawRate,PHYS.maxYawRate);
    this.q=Q.norm(this.q);
  }

  step(dt,input){
    this.prev.pos=this.pos.slice();this.prev.q=this.q.slice();
    if(this.crashed)return;
    this.sanitize();
    const d=this.def,h=this.health;
    this.time+=dt;
    // inputs move control surfaces at a finite rate
    const slew=(cur,target,rate)=>cur+clamp(target-cur,-rate*dt,rate*dt);
    this.ctrl.pitch=slew(this.ctrl.pitch,input.pitch,4.5);
    this.ctrl.roll=slew(this.ctrl.roll,input.roll,5);
    this.ctrl.yaw=slew(this.ctrl.yaw,input.yaw,4);
    this.throttle=clamp(input.throttle,0,1);
    this.brake=input.brake;
    this.gear=slew(this.gear,this.gearDown?1:0,0.45);

    // ---- engines (single or independent L/R) ----
    const rho=PHYS.rho0*Math.exp(-Math.max(0,this.pos[1])/PHYS.scaleHeight);
    const sigma=rho/PHYS.rho0;
    const dens=Math.pow(sigma,0.7);
    // Spool one engine and return available thrust (N) along body -z
    const spoolEngine=(spoolKey,healthKey)=>{
      const health=h[healthKey];
      const surge=health<0.6&&Math.sin(this.time*7.3+healthKey.length)*Math.sin(this.time*2.1)>0.35?0.45:1;
      const target=Math.max(0.05,this.throttle)*(health<=0.05?0:1);
      const cur=this[spoolKey];
      this[spoolKey]=cur+(target-cur)*(1-Math.exp(-dt/(target>cur?1.1:0.8)));
      const sp=this[spoolKey];
      const dry=Math.min(sp,0.85)/0.85*d.thrustDry;
      const ab=Math.max(0,sp-0.85)/0.15*(d.thrustAB-d.thrustDry);
      return (dry+ab)*dens*(0.25+0.75*health)*surge*(health<=0.05?0:1);
    };
    let thrust=0,yawFromThrust=0;
    if(this.isTwin()){
      // Each engine produces half the published total thrust
      const tL=spoolEngine('spoolL','engineL')*0.5;
      const tR=spoolEngine('spoolR','engineR')*0.5;
      thrust=tL+tR;
      // Differential thrust → body yaw moment (approx as yaw rate bias)
      // Positive r is right-wing-down yaw convention used below; left engine failure
      // (tR > tL) produces positive yaw (nose right).
      const offset=d.engineOffset||0.72;
      yawFromThrust=(tR-tL)*offset/(d.mass*Math.max(12,d.Iyaw||1.2));
      this.spool=(this.spoolL+this.spoolR)*0.5;
      this.syncEngineHealth();
    }else{
      thrust=spoolEngine('spool','engine');
      this.spoolL=this.spoolR=this.spool;
      this.syncEngineHealth();
    }
    // Arcade boost: temporary thrust bump while held (Cycle 2)
    if(input.boost&&this.health.engine>0.05){
      thrust*=1.18;
      this.spool=Math.min(1,this.spool+dt*0.8);
    }

    // turbulence: smoothed random gusts, stronger near terrain and mountains
    const level=PHYS.turbulence[this.opts.turbulence]??1;
    const ground=this.world.height(this.pos[0],this.pos[2]);
    const agl=this.pos[1]-Math.max(0,ground);
    const rough=level*(0.6+2.2*(1-smooth(100,1800,agl))*smooth(100,900,ground)+0.8*(1-smooth(50,500,agl)));
    const k=Math.sqrt(dt)*3.2;
    for(let i=0;i<3;i++)this.turb[i]+=-this.turb[i]*dt*1.6+(Math.random()-0.5)*k*rough*1.6;

    const air=V.sub(this.vel,this.turb);
    const body=Q.rot(Q.conj(this.q),air);
    const speed=V.len(air);
    this.tas=V.len(this.vel);this.ias=speed*Math.sqrt(sigma);
    this.mach=speed/(340-Math.min(45,this.pos[1]*0.004));
    const moving=speed>3;
    this.alpha=moving?Math.atan2(-body[1],-body[2]):0;
    this.beta=moving?Math.asin(clamp(body[0]/speed,-1,1)):0;
    // Numerical clamps on aerodynamic angles
    this.alpha=clamp(this.alpha,-PHYS.maxAlpha,PHYS.maxAlpha);
    this.beta=clamp(this.beta,-PHYS.maxBeta,PHYS.maxBeta);
    const qbar=0.5*rho*speed*speed;

    // lift curve: linear, then blend into flat-plate behaviour past the stall angle
    const a=this.alpha,aa=Math.abs(a);
    const wing=(h.lwing+h.rwing)/2;
    const flaps=this.gear*0.28;
    const linear=d.cl0+flaps+d.clAlpha*a;
    const plate=1.05*Math.sin(2*a);
    const s=smooth(d.alphaStall,d.alphaStall+9*DEG,aa);
    const CL=lerp(linear,plate,s)*(0.55+0.45*wing);
    this.stalled=!this.onGround&&(aa>d.alphaStall-1*DEG||this.ias<52)&&this.airTime>1;
    const transonic=0.025*smooth(0.85,1.05,this.mach)-0.008*smooth(1.15,1.5,this.mach);
    const CD=d.cd0+d.inducedK*CL*CL*(1-s)+s*1.4*Math.sin(a)*Math.sin(a)+this.gear*0.028
      +(this.airbrake?0.06:0)+transonic+(1-wing)*0.035+Math.abs(this.beta)*0.12;

    // forces in body frame
    const vhat=moving?V.mul(body,1/speed):[0,0,-1];
    const liftDir=V.norm(V.cross([1,0,0],vhat));
    let F=V.mul(liftDir,qbar*d.wingArea*CL);
    F=V.add(F,V.mul(vhat,-qbar*d.wingArea*CD));
    F[0]-=qbar*d.wingArea*1.1*clamp(this.beta,-0.6,0.6);
    this.G=this.onGround?1:F[1]/(d.mass*PHYS.g);
    F[2]-=thrust;
    const acc=V.add(V.mul(Q.rot(this.q,F),1/d.mass),[0,-PHYS.g,0]);

    // ---- rotation (inertia-scaled lag toward commanded rates) ----
    const Iroll=d.Iroll||1,Ipitch=d.Ipitch||1,Iyaw=d.Iyaw||1;
    const eff=clamp(qbar/7000,0,1);
    const up=Q.rot(this.q,[0,1,0]);
    const maxG=d.maxG*(0.5+0.5*wing);
    const stick=this.ctrl.pitch*(0.35+0.65*h.tail);
    // g-command: neutral stick holds the current flight path (assisted modes)
    const nCmd=up[1]+stick*(stick>0?maxG-1:1-d.minG);
    const V1=Math.max(speed,70);
    let qCmd=PHYS.g*(nCmd-up[1])/V1+PHYS.g*(nCmd-this.G)/V1*0.9;
    if(!this.opts.assist){
      // OFF: pure rate command — predictable, no G-hold, no auto-stab.
      // Soft alpha bleed only reduces authority near deep stall so the
      // aircraft does not snap from controllable to departed without cue.
      const stallBleed=smooth(d.alphaStall*0.92,d.alphaStall+6*DEG,Math.abs(a));
      qCmd=stick*d.pitchRate*(1-0.35*stallBleed);
    }
    qCmd=clamp(qCmd,-d.pitchRate*0.65,d.pitchRate);
    if(this.opts.assist)qCmd=clamp(qCmd,(-12*DEG-a)*3,(d.alphaLimit-a)*3);
    qCmd*=eff;
    let pCmd=this.ctrl.roll*d.rollRate*eff*(0.45+0.55*wing)*(1-0.6*s);
    pCmd+=(h.rwing-h.lwing)*-0.9*eff; // a damaged wing drops
    let rCmd=this.ctrl.yaw*d.yawRate*eff*(0.3+0.7*h.tail);
    rCmd+=this.beta*(0.6+1.6*h.tail)*eff;   // weathervane stability
    rCmd+=yawFromThrust;                     // asymmetric thrust yaw
    if(s>0&&!this.onGround){ // departure: wing drop and nose-down break
      pCmd+=s*(Math.sin(this.time*2.3)*0.9+this.ctrl.yaw*1.2);
      rCmd+=s*Math.sin(this.time*1.7)*0.35;
    }
    // Inertia lengthens time constants and slightly reduces peak rates
    const approach=(cur,cmd,tau)=>cur+(cmd-cur)*(1-Math.exp(-dt/tau));
    const sluggish=1/(0.25+0.75*eff);
    this.p=approach(this.p,pCmd/Math.sqrt(Iroll),d.rollTau*sluggish*Iroll);
    this.qr=approach(this.qr,qCmd/Math.sqrt(Ipitch),d.pitchTau*sluggish*Ipitch);
    this.r=approach(this.r,rCmd/Math.sqrt(Iyaw),0.35*sluggish*Iyaw);
    // Hard rate limits (numerical + structural)
    this.p=clamp(this.p,-PHYS.maxRollRate,PHYS.maxRollRate);
    this.qr=clamp(this.qr,-PHYS.maxPitchRate,PHYS.maxPitchRate);
    this.r=clamp(this.r,-PHYS.maxYawRate,PHYS.maxYawRate);
    if(!this.onGround){
      // at low dynamic pressure the nose falls toward the flight path
      if(eff<1&&speed>8)this.qr-=clamp(a,-1.2,1.2)*(1-eff)*1.4*dt;
      this.p+=this.turb[0]*0.012*dt*10;this.qr+=this.turb[1]*0.004*dt*10;
    }

    // ---- integrate (semi-implicit: vel then pos) ----
    // Guard against non-finite acceleration
    const safeAcc=acc.map(v=>Number.isFinite(v)?v:0);
    this.vel=V.add(this.vel,V.mul(safeAcc,dt));
    // Soft speed clamp to prevent rare runaway
    const spd=V.len(this.vel);
    if(spd>900)this.vel=V.mul(this.vel,900/spd);
    const w=[this.qr,-this.r,-this.p];
    const dq=Q.mul(this.q,[w[0]*dt/2,w[1]*dt/2,w[2]*dt/2,0]);
    this.q=Q.norm([this.q[0]+dq[0],this.q[1]+dq[1],this.q[2]+dq[2],this.q[3]+dq[3]]);
    this.pos=V.add(this.pos,V.mul(this.vel,dt));
    this.vs=this.vel[1];
    this.contact(dt,input);
    this.collideStructures();

    // structural limits
    if(!this.onGround){
      if(this.G>maxG+1.2||this.G<d.minG-1.5){this.damage('lwing',0.12*dt,'Over-G');this.damage('rwing',0.12*dt,'Over-G');}
      if(this.gear>0.3&&this.ias>190)this.damage('gear',0.18*dt,'Gear overspeed');
      if(this.ias>430)this.damage('tail',0.05*dt,'Overspeed');
      this.airTime+=dt;
      if(this.opts.faults&&this.airTime>25&&Math.random()<dt/90){this.randomFault();this.airTime=5;}
    }
    this.shake=Math.max(0,this.shake-dt*0.9);
  }

  /**
   * Axis-aligned / cylindrical collision against major airfield structures.
   * World.colliders is a list of {type:'box'|'cyl', ...} built in world.js.
   */
  collideStructures(){
    if(this.crashed||!this.world.colliders||!this.world.colliders.length)return;
    const nose=V.add(this.pos,Q.rot(this.q,[0,0,this.def.twin?-8.5:-7]));
    const samples=[this.pos,nose];
    for(const c of this.world.colliders){
      for(const p of samples){
        let hit=false;
        if(c.type==='box'){
          hit=p[0]>c.min[0]&&p[0]<c.max[0]&&p[1]>c.min[1]&&p[1]<c.max[1]&&p[2]>c.min[2]&&p[2]<c.max[2];
        }else if(c.type==='cyl'){
          const dx=p[0]-c.x,dz=p[2]-c.z;
          hit=dx*dx+dz*dz<c.r*c.r&&p[1]>c.y0&&p[1]<c.y1;
        }
        if(hit){
          if(V.len(this.vel)>25)this.crash('Impact with '+c.name);
          else{this.vel=[0,0,0];this.shake=1;this.damage('engine',0.2,'Structure strike');}
          return;
        }
      }
    }
  }

  contact(dt,input){
    const d=this.def,x=this.pos[0],z=this.pos[2];
    const ground=this.world.height(x,z);
    if(ground<0&&this.pos[1]<1.2){this.crash('Impact with the sea');this.pos[1]=1.2;return;}
    const gearOK=this.gear>0.95&&this.health.gear>0.1;
    const clearance=gearOK?d.gearHeight:1.1;
    // wingtips and nose
    for(const tip of [[d.twin?6.9:5,0,2],[d.twin?-6.9:-5,0,2],[0,0,d.twin?-9:-7.6]]){
      const w=V.add(this.pos,Q.rot(this.q,tip));
      if(w[1]<this.world.height(w[0],w[2])-0.1){
        if(V.len(this.vel)>60){this.crash('Airframe struck the ground');return;}
        if(tip[0]!==0)this.damage(tip[0]>0?'rwing':'lwing',0.5*dt,'Wing strike');
      }
    }
    if(this.pos[1]-clearance>ground){
      if(this.onGround&&this.pos[1]-clearance>ground+0.15){this.onGround=false;this.airTime=0;}
      return;
    }
    const e=Q.toEuler(this.q);
    const gx=this.world.height(x+5,z)-this.world.height(x-5,z),gz=this.world.height(x,z+5)-this.world.height(x,z-5);
    const normal=V.norm([-gx,10,-gz]);
    const into=-V.dot(this.vel,normal);
    if(!this.onGround){ // touchdown
      const sink=Math.max(0,into),paved=this.world.onPaved(x,z),hs=Math.hypot(this.vel[0],this.vel[2]);
      if(normal[1]<0.94&&hs>30){this.crash('Flew into terrain');return;}
      if(sink>PHYS.crashSink){this.crash('Impact at '+Math.round(sink)+' m/s sink rate');return;}
      if(Math.abs(e.phi)>40*DEG||e.theta<-14*DEG){this.crash('Hit the ground in an unsafe attitude');return;}
      if(!gearOK){
        if(hs>120||sink>6){this.crash('Gear-up impact');return;}
        if(this.isTwin()){this.damage('engineL',0.55,'Belly landing');this.damage('engineR',0.55,'Belly landing');}
        else this.damage('engine',0.55,'Belly landing');
        this.damage('lwing',0.3,'Belly landing');this.damage('rwing',0.3,'Belly landing');
      }
      if(sink>PHYS.hardSink){this.damage('gear',(sink-PHYS.hardSink)*0.14,'Hard landing');this.damage(e.phi>0?'rwing':'lwing',(sink-PHYS.hardSink)*0.06,'Hard landing');}
      if(Math.abs(e.phi)>13*DEG)this.damage(e.phi>0?'rwing':'lwing',0.3,'Wing strike');
      if(!paved&&hs>50)this.damage('gear',0.45,'Rough-field touchdown');
      this.shake=Math.min(1.2,this.shake+sink*0.1);
      if(this.airTime>4){
        const rating=!paved?'Off runway':sink<1.5?'Smooth':sink<3?'Good':sink<PHYS.hardSink?'Firm':'Hard';
        this.lastLanding={sink,rating,paved,gear:gearOK};this.emit('touchdown',this.lastLanding);
      }
      this.onGround=true;
    }
    // ground handling: heading from nosewheel, pitch limited, wings level
    let {psi,theta,phi}=Q.toEuler(this.q);
    let fwd=[Math.sin(psi),0,-Math.cos(psi)];
    let gs=this.vel[0]*fwd[0]+this.vel[2]*fwd[2];
    const steer=clamp(input.yaw+input.roll*0.7,-1,1);
    psi+=steer*0.55*clamp(gs/12,-1,1)/(1+Math.abs(gs)/28)*dt;
    const rotate=clamp((this.ias-55)/25,0,1);
    const pitchTarget=this.ctrl.pitch>0?this.ctrl.pitch*13*DEG*rotate:0;
    theta+=clamp(pitchTarget-theta,-6*DEG*dt-Math.max(0,theta-pitchTarget)*dt,7*DEG*dt*Math.max(0.2,rotate));
    theta=clamp(theta,0,14*DEG);
    phi*=Math.exp(-dt*6);
    this.q=Q.euler(psi,theta,phi);
    this.p=0;this.r=0;this.qr=0;
    fwd=[Math.sin(psi),0,-Math.cos(psi)];
    const paved=this.world.onPaved(x,z);
    let mu=paved?PHYS.rollFriction:PHYS.offroadFriction;
    if(!gearOK)mu=0.45;
    const friction=(mu*PHYS.g+(this.brake?PHYS.brakeDecel:0))*dt;
    gs=Math.abs(gs)<=friction?0:gs-Math.sign(gs)*friction;
    const vy=Math.max(this.vel[1],(ground-this.world.height(x-fwd[0]*3,z-fwd[2]*3))*gs/3);
    this.vel=[fwd[0]*gs,Math.max(0,vy),fwd[2]*gs];
    this.pos[1]=Math.max(this.pos[1],ground+clearance);
    if(!paved&&gs>25){this.shake=Math.max(this.shake,0.35);this.damage('gear',0.015*dt*gs/25,'Rough ground');}
    else if(gs>10)this.shake=Math.max(this.shake,gs*0.0008);
    // ground crew repairs a stopped aircraft on the apron or runway
    if(paved&&Math.abs(gs)<0.5&&this.worst()<1&&this.throttle<0.1){
      this.repairTime=(this.repairTime||0)+dt;
      if(this.repairTime>4){
        this.repairAll();
        this.repairTime=0;
      }
    }else this.repairTime=0;
  }
}
