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
// body is the fuselage/cockpit zone.
// Integrated damage update: a wingtip now contributes a bounded share
// (18%) of its parent wing's effectiveness — wingEff = wing*(0.82+0.18*tip)
// — so losing a tip is perceptible but never double-counts wing damage:
// a destroyed wing is 0 with or without its tip, an intact wing with a
// lost tip keeps 82%. Fire is a recoverable state, never an automatic
// sentence: it can be starved/blown out (see updateFire) and the aircraft
// always keeps enough authority to attempt a landing.
const DAMAGE_PARTS=['engine','lwing','rwing','tipL','tipR','tail','gear','body'];
const DAMAGE_LABEL={
  engine:'MOTOR',engineL:'MOTOR ESQ',engineR:'MOTOR DIR',
  lwing:'ASA ESQ',rwing:'ASA DIR',tipL:'PONTA ESQ',tipR:'PONTA DIR',
  tail:'CAUDA',gear:'TREM',body:'FUSELAGEM'
};
// Discrete damage states derived from continuous health (0..1). Thresholds
// match the colours the MFD silhouette already used (0.8 / 0.45), with 0.15
// as the failure floor. States are classification only in stage 1.
const DAMAGE_STATE_LABEL={ok:'OK',damaged:'DANIFICADO',critical:'CRÍTICO',failed:'FALHOU'};
function damageStateOf(health){
  return health>0.8?'ok':health>0.45?'damaged':health>0.15?'critical':'failed';
}
// Effective wing health including the tip's bounded share of the parent
// wing budget (see header). Pure, so assist/visuals/tests share one rule.
function wingEff(wing,tip){return clamp(wing*(0.82+0.18*clamp(tip,0,1)),0,1);}
// Smoke severity level from health: 0 none, 1 light, 2 intense, 3 critical.
function smokeLevel(health){return health>0.7?0:health>0.45?1:health>0.15?2:3;}
// Detachable pieces and the structural condition that tears each one off.
// Tips go when the tip or its parent wing fails; control surfaces only
// near total structural failure of their parent zone, so a merely critical
// aircraft keeps its surfaces (drooped/fluttering) and stays landable.
const DETACH_RULES=[
  {piece:'tipL',zone:'tipL',parent:'lwing',at:0.15},
  {piece:'tipR',zone:'tipR',parent:'rwing',at:0.15},
  {piece:'flapL',zone:'lwing',parent:'lwing',at:0.08},
  {piece:'flapR',zone:'rwing',parent:'rwing',at:0.08},
  {piece:'stabL',zone:'tail',parent:'tail',at:0.08},
  {piece:'stabR',zone:'tail',parent:'tail',at:0.08},
  {piece:'rudder',zone:'tail',parent:'tail',at:0.08}
];
// Zones that can burn. Gear/tips smoke but do not sustain flame.
const FIRE_ZONES=['engine','engineL','engineR','lwing','rwing','body'];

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
    // Integrated damage state (all zero/false when intact, so the undamaged
    // aircraft flies exactly as before): fire intensity 0..1 per zone,
    // detached pieces, flutter severity, per-engine surge factor.
    this.fire={engine:0,engineL:0,engineR:0,lwing:0,rwing:0,body:0};
    this.detached={tipL:false,tipR:false,flapL:false,flapR:false,stabL:false,stabR:false,rudder:false};
    this.flutter=0;this.surgeL=1;this.surgeR=1;this.collisionCooldown=0;
    this.lastLanding=null;this.events=[];this._dmgEventAcc={};this._dmgEventAt={};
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
    if(!Number.isFinite(amount)||amount<=0)return;
    amount=Math.min(amount,1);
    // An unspecified 'engine' hit on a twin is split across both engines
    // instead of landing on a random side: located hits name engineL/R.
    if(part==='engine'&&this.isTwin()){
      this.damage('engineL',amount/2,why);this.damage('engineR',amount/2,why);return;
    }
    const target=part;
    if(!(target in this.health))return;
    const before=this.health[target];
    this.health[target]=Math.max(0,before-amount*(this.opts.damageScale??1));
    if(target==='engineL'||target==='engineR'||target==='engine')this.syncEngineHealth();
    if(this.health[target]<before){
      this.shake=Math.min(1.5,this.shake+amount*1.6);
      // Continuous damage arrives per substep (120/s): aggregate tiny
      // amounts into one event per zone every ~0.25 s of flight time.
      // Damage rates themselves are untouched.
      if(amount>0.03)this.emit('damage',{part:target,why,amount});
      else{
        this._dmgEventAcc[target]=(this._dmgEventAcc[target]||0)+amount;
        if(this.time-(this._dmgEventAt[target]??-99)>=0.25){
          this._dmgEventAt[target]=this.time;
          this.emit('damage',{part:target,why,amount:this._dmgEventAcc[target]});
          this._dmgEventAcc[target]=0;
        }
      }
      this.refreshDamageStates();
      this.checkDetach();
    }
  }
  /** Tear off pieces whose structural condition is met; one event each. */
  checkDetach(){
    if(this.crashed||this.onGround)return;
    for(const r of DETACH_RULES){
      if(this.detached[r.piece])continue;
      if(this.health[r.zone]<=r.at||this.health[r.parent]<=r.at){
        this.detached[r.piece]=true;
        this.shake=Math.min(1.5,this.shake+0.45);
        this.emit('detach',{piece:r.piece,zone:r.zone});
      }
    }
  }
  /** Worst current fire intensity (0 when nothing burns). */
  fireLevel(){
    let m=0;for(const k of FIRE_ZONES)if(this.fire[k]>m)m=this.fire[k];
    return m;
  }
  /**
   * Fire model — recoverable by design, never an automatic sentence.
   * Ignition/growth: a critical-or-worse zone (health <= 0.45) can burn;
   * engine fire is fed by throttle, wing/body fire by fuel at low airflow.
   * Suppression: cutting the throttle starves an engine fire; fast airflow
   * (IAS > 150, e.g. a dive) blows flames out, faster still with the
   * throttle cut. While burning, damage progresses slowly (a full fire
   * takes roughly a minute to destroy its zone) so the pilot always has a
   * real window to suppress it and land. Repaired zones cannot burn.
   */
  updateFire(dt){
    const h=this.health;
    for(const k of FIRE_ZONES){
      if(this.isTwin()?(k==='engine'):(k==='engineL'||k==='engineR')){this.fire[k]=0;continue;}
      const health=h[k],cur=this.fire[k];
      let next=cur;
      if(this.crashed){next=Math.min(1,cur+dt*0.2);}
      else if(health>0.45){next=Math.max(0,cur-dt*0.8);}
      else{
        const severity=(0.45-health)/0.45;              // 0 at critical, 1 at zero
        const isEngine=k.indexOf('engine')===0;
        const fed=isEngine?this.throttle>0.3:this.ias<170;
        const blown=this.ias>150&&(isEngine?this.throttle<0.5:true);
        const starved=isEngine&&this.throttle<0.2;
        if(starved||blown)next=cur-dt*(starved&&blown?0.45:0.3);
        else if(fed)next=cur+dt*(0.1+0.3*severity)*(cur>0?1:0.55);
        else next=cur-dt*0.08;
        if(this.onGround&&this.tas<2)next=cur-dt*0.5;
      }
      next=clamp(next,0,1);
      if(cur<0.25&&next>=0.25)this.emit('fire',{zone:k,on:true});
      if(cur>=0.05&&next<0.05&&!this.crashed)this.emit('fire',{zone:k,on:false});
      this.fire[k]=next;
      // Slow progressive damage while burning (direct write: damage()
      // would emit an event and shake every substep).
      if(next>0.25&&!this.crashed){
        const before=h[k];
        h[k]=Math.max(0,before-dt*0.012*next);
        if(k.indexOf('engine')===0)this.syncEngineHealth();
        if(h[k]<before&&(this.time*2|0)!==((this.time-dt)*2|0)){
          this.refreshDamageStates();this.checkDetach();
        }
      }
    }
  }
  /** Ground-crew repair: restore every zone, resync engines, emit the
   *  resulting damageState transitions once. Used by contact() when a
   *  stopped aircraft is repaired on the apron/runway. */
  repairAll(){
    for(const k of Object.keys(this.health))this.health[k]=1;
    for(const k of FIRE_ZONES)this.fire[k]=0;
    for(const k of Object.keys(this.detached))this.detached[k]=false;
    this.flutter=0;
    this.syncEngineHealth();
    this.refreshDamageStates();
    this.emit('msg','Equipe de solo: aeronave reparada');
  }
  randomFault(){
    // Physical zones only (independent engines for twin airframes)
    const pool=this.damageZones();
    const part=pool[(Math.random()*pool.length)|0];
    this.damage(part,0.3+Math.random()*0.35,'Falha simulada');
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
    if(this.onGround){this.emit('msg','Trem travado no solo');return;}
    if(this.health.gear<0.4){this.emit('msg','TREM PRESO');return;}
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
      this.emit('msg','Computador de voo reiniciado (falha numérica)');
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
    // Combat feel: surfaces bite fast (full deflection ~0.13 s, reversal
    // ~0.25 s) — the old 4.5/5/4 slew was a major source of laggy feel.
    this.ctrl.pitch=slew(this.ctrl.pitch,input.pitch,7.5);
    this.ctrl.roll=slew(this.ctrl.roll,input.roll,9);
    this.ctrl.yaw=slew(this.ctrl.yaw,input.yaw,6.5);
    this.throttle=clamp(input.throttle,0,1);
    this.brake=input.brake;
    this.gear=slew(this.gear,this.gearDown?1:0,0.45);

    // ---- engines (single or independent L/R) ----
    const rho=PHYS.rho0*Math.exp(-Math.max(0,this.pos[1])/PHYS.scaleHeight);
    const sigma=rho/PHYS.rho0;
    const dens=Math.pow(sigma,d.altFade==null?0.7:d.altFade); // per-airframe altitude thrust retention
    // Spool one engine and return available thrust (N) along body -z
    const spoolEngine=(spoolKey,healthKey)=>{
      const health=h[healthKey];
      // Compressor surge/cough: each engine has its own phase (left/right
      // desynchronised) and depth grows as health falls.
      const phase=healthKey==='engineR'?2.4:healthKey==='engineL'?0:1.1;
      const cough=health<0.6?clamp((0.6-health)/0.6,0,1):0;
      const surge=1-cough*0.55*Math.max(0,Math.sin(this.time*7.3+phase)*Math.sin(this.time*2.1+phase*0.7));
      if(healthKey!=='engineR')this.surgeL=surge;
      if(healthKey!=='engineL')this.surgeR=surge;
      const target=Math.max(0.05,this.throttle)*(health<=0.05?0:1);
      const cur=this[spoolKey];
      // A damaged engine spools slower both ways.
      const tau=(target>cur?0.72:0.5)*(d.spoolMul||1)*(1+1.3*(1-health)); // per-airframe spool, damage still slows it
      this[spoolKey]=cur+(target-cur)*(1-Math.exp(-dt/tau));
      const sp=this[spoolKey];
      const dry=Math.min(sp,0.85)/0.85*d.thrustDry;
      // Afterburner needs a reasonably healthy engine.
      const ab=health>0.45?Math.max(0,sp-0.85)/0.15*(d.thrustAB-d.thrustDry):0;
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
    if(input.boost&&this.health.engine>0.45){
      thrust*=1.3;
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
    const effL=wingEff(h.lwing,h.tipL),effR=wingEff(h.rwing,h.tipR);
    const wing=(effL+effR)/2,wingAsym=effR-effL;
    const flaps=this.gear*0.28;
    const linear=d.cl0+flaps+d.clAlpha*a;
    const plate=1.05*Math.sin(2*a);
    const s=smooth(d.alphaStall,d.alphaStall+9*DEG,aa);
    // Both wings destroyed still leaves a falling-but-flyable airframe;
    // one healthy wing keeps most of the lift (arcade, landable).
    const CL=lerp(linear,plate,s)*(0.35+0.65*wing);
    this.stalled=!this.onGround&&(aa>d.alphaStall-1*DEG||this.ias<52)&&this.airTime>1;
    const transonic=0.025*smooth(0.85,1.05,this.mach)-0.008*smooth(1.15,1.5,this.mach);
    const CD=d.cd0+d.inducedK*CL*CL*(1-s)+s*1.4*Math.sin(a)*Math.sin(a)+this.gear*0.028
      +(this.airbrake?0.06:0)+transonic+(1-wing)*0.05+Math.abs(wingAsym)*0.02
      +(1-h.body)*0.025+(this.gear>0.5?(1-h.gear)*0.02:0)+Math.abs(this.beta)*0.12;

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
    const eff=clamp(qbar/5000,0,1); // authority arrives earlier at combat speeds
    const up=Q.rot(this.q,[0,1,0]);
    const maxG=d.maxG*(0.5+0.5*wing);
    const stick=this.ctrl.pitch*(0.25+0.75*h.tail);
    // g-command: neutral stick holds the current flight path (assisted modes)
    const nCmd=up[1]+stick*(stick>0?maxG-1:1-d.minG);
    // Arcade turn-rate gain: a purely physical G/V rate felt slow at
    // combat speed; alpha limiting below still protects the airframe.
    const V1=Math.max(speed*0.66,58);
    let qCmd=PHYS.g*(nCmd-up[1])/V1+PHYS.g*(nCmd-this.G)/V1*1.35;
    if(!this.opts.assist){
      // OFF: pure rate command — predictable, no G-hold, no auto-stab.
      // Soft alpha bleed only reduces authority near deep stall so the
      // aircraft does not snap from controllable to departed without cue.
      const stallBleed=smooth(d.alphaStall*0.92,d.alphaStall+6*DEG,Math.abs(a));
      qCmd=stick*d.pitchRate*(1-0.35*stallBleed);
    }
    qCmd=clamp(qCmd,-d.pitchRate*0.85,d.pitchRate);
    if(this.opts.assist)qCmd=clamp(qCmd,(-14*DEG-a)*4.5,(d.alphaLimit-a)*4.5);
    qCmd*=eff*(speed<130?(d.lowSpeed||1):1); // low-speed alpha authority differs per airframe
    let pCmd=this.ctrl.roll*d.rollRate*eff*(0.4+0.6*wing)*(1-0.6*s);
    pCmd+=wingAsym*-0.9*eff; // a damaged wing drops (tip share included)
    let rCmd=this.ctrl.yaw*d.yawRate*eff*(0.22+0.78*h.tail);
    rCmd+=this.beta*(0.35+1.85*h.tail)*eff;  // weathervane stability
    rCmd+=yawFromThrust;                     // asymmetric thrust yaw
    rCmd+=-wingAsym*0.22*eff;                // drag yaws the nose toward the damaged wing
    // Flutter: a critical wing at speed buzzes and shakes the airframe;
    // severity is exposed for visuals/audio so all three agree.
    const flutterSev=clamp((0.45-Math.min(effL,effR))/0.45,0,1)*smooth(110,190,this.ias);
    this.flutter=this.onGround?0:flutterSev;
    if(this.flutter>0){
      pCmd+=Math.sin(this.time*47)*0.35*this.flutter*eff;
      qCmd+=Math.sin(this.time*39+1.3)*0.1*this.flutter*eff;
      this.shake=Math.max(this.shake,this.flutter*0.35);
    }
    // A critical tail wanders: small deterministic pitch/yaw instability.
    const tailSev=clamp((0.45-h.tail)/0.45,0,1);
    if(tailSev>0&&!this.onGround){
      qCmd+=Math.sin(this.time*2.9)*0.12*tailSev*eff;
      rCmd+=Math.sin(this.time*2.3+0.8)*0.1*tailSev*eff;
    }
    // Fuselage damage buffets at speed.
    if(h.body<0.45&&!this.onGround)this.shake=Math.max(this.shake,(0.45-h.body)*smooth(90,220,this.ias)*0.8);
    if(s>0&&!this.onGround){ // departure: wing drop and nose-down break
      // The weaker wing stalls first: deterministic drop toward it.
      pCmd+=s*(Math.sin(this.time*2.3)*0.9+this.ctrl.yaw*1.2)+s*wingAsym*-1.4;
      rCmd+=s*Math.sin(this.time*1.7)*0.35;
    }
    // Inertia lengthens time constants and slightly reduces peak rates
    const approach=(cur,cmd,tau)=>cur+(cmd-cur)*(1-Math.exp(-dt/tau));
    const sluggish=1/(0.45+0.55*eff);
    this.p=approach(this.p,pCmd/Math.sqrt(Iroll),d.rollTau*sluggish*Iroll);
    this.qr=approach(this.qr,qCmd/Math.sqrt(Ipitch),d.pitchTau*sluggish*Ipitch);
    this.r=approach(this.r,rCmd/Math.sqrt(Iyaw),0.24*sluggish*Iyaw);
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
    this.collisionCooldown=Math.max(0,this.collisionCooldown-dt);
    if(!this.onGround)this.checkDetach(); // e.g. taking off already failed
    this.updateFire(dt);

    // structural limits
    if(!this.onGround){
      if(this.G>maxG+1.2||this.G<d.minG-1.5){this.damage('lwing',0.12*dt,'Excesso de G');this.damage('rwing',0.12*dt,'Excesso de G');
        // Pulling hard on a critical wing tears its tip off.
        if(h.lwing<0.45)this.damage('tipL',0.25*dt,'Excesso de G');
        if(h.rwing<0.45)this.damage('tipR',0.25*dt,'Excesso de G');}
      if(this.gear>0.3&&this.ias>190)this.damage('gear',0.18*dt,'Trem em excesso de velocidade');
      if(this.ias>430)this.damage('tail',0.05*dt,'Excesso de velocidade');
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
    // Located sample points: the zone debited is the part that actually
    // touched, including the correct engine side on a twin.
    const tw=this.def.twin;
    const samples=[
      {p:[0,0,tw?-9:-7.6],zone:'body'},
      {p:[tw?-3.4:-2.4,0,1.2],zone:'lwing'},{p:[tw?3.4:2.4,0,1.2],zone:'rwing'},
      {p:[tw?-6.9:-5,0,3.4],zone:'tipL'},{p:[tw?6.9:5,0,3.4],zone:'tipR'},
      {p:[0,1.2,5.2],zone:'tail'},
      {p:[tw?-0.72:0,0,7.6],zone:tw?'engineL':'engine'},
      ...(tw?[{p:[0.72,0,7.6],zone:'engineR'}]:[]),
      {p:[0,-1.2,1.3],zone:'gear'}
    ];
    for(const c of this.world.colliders){
      for(const sm of samples){
        const p=V.add(this.pos,Q.rot(this.q,sm.p));
        let hit=false,normal=null,depth=0;
        if(c.type==='box'){
          hit=p[0]>c.min[0]&&p[0]<c.max[0]&&p[1]>c.min[1]&&p[1]<c.max[1]&&p[2]>c.min[2]&&p[2]<c.max[2];
          if(hit){
            // Push out through the nearest face.
            const faces=[[p[0]-c.min[0],[-1,0,0]],[c.max[0]-p[0],[1,0,0]],
              [p[1]-c.min[1],[0,-1,0]],[c.max[1]-p[1],[0,1,0]],
              [p[2]-c.min[2],[0,0,-1]],[c.max[2]-p[2],[0,0,1]]];
            faces.sort((a,b)=>a[0]-b[0]);depth=faces[0][0]+0.05;normal=faces[0][1];
          }
        }else if(c.type==='cyl'){
          const dx=p[0]-c.x,dz=p[2]-c.z,d2=dx*dx+dz*dz;
          hit=d2<c.r*c.r&&p[1]>c.y0&&p[1]<c.y1;
          if(hit){const d=Math.sqrt(d2)||0.001;normal=[dx/d,0,dz/d];depth=c.r-d+0.05;}
        }
        if(hit){
          if(V.len(this.vel)>25){this.crash('Impacto com '+c.name);return;}
          // Slow strike: debit the touched zone once, push the airframe
          // out of the volume and cool down so resting contact cannot
          // drain health every substep.
          if(normal)this.pos=V.add(this.pos,V.mul(normal,depth));
          this.vel=V.mul(this.vel,0.2);this.shake=1;
          if(this.collisionCooldown<=0){
            this.collisionCooldown=0.8;
            this.damage(sm.zone,0.2,'Choque com estrutura');
          }
          return;
        }
      }
    }
  }

  contact(dt,input){
    const d=this.def,x=this.pos[0],z=this.pos[2];
    const ground=this.world.height(x,z);
    if(ground<0&&this.pos[1]<1.2){this.crash('Impacto com o mar');this.pos[1]=1.2;return;}
    const gearOK=this.gear>0.95&&this.health.gear>0.1;
    const clearance=gearOK?d.gearHeight:1.1;
    // wingtips and nose
    for(const tip of [[d.twin?6.9:5,0,2],[d.twin?-6.9:-5,0,2],[0,0,d.twin?-9:-7.6],[0,0,6.5]]){
      const w=V.add(this.pos,Q.rot(this.q,tip));
      if(w[1]<this.world.height(w[0],w[2])-0.1){
        if(V.len(this.vel)>60){this.crash('Aeronave bateu no solo');return;}
        // Located: a tip scrape debits the tip (parent wing takes only a
        // share), nose debits fuselage, tail debits tail (tail strike).
        if(tip[0]!==0){this.damage(tip[0]>0?'tipR':'tipL',0.5*dt,'Choque de asa');
          this.damage(tip[0]>0?'rwing':'lwing',0.15*dt,'Choque de asa');}
        else if(tip[2]<0)this.damage('body',0.4*dt,'Choque de nariz');
        else this.damage('tail',0.4*dt,'Choque de cauda');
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
      if(normal[1]<0.94&&hs>30){this.crash('Voou contra o terreno');return;}
      if(sink>PHYS.crashSink){this.crash('Impacto a '+Math.round(sink)+' m/s de descida');return;}
      if(Math.abs(e.phi)>40*DEG||e.theta<-14*DEG){this.crash('Bateu no solo em atitude insegura');return;}
      if(!gearOK){
        if(hs>120||sink>6){this.crash('Impacto sem trem de pouso');return;}
        if(this.isTwin()){this.damage('engineL',0.55,'Pouso de barriga');this.damage('engineR',0.55,'Pouso de barriga');}
        else this.damage('engine',0.55,'Pouso de barriga');
        this.damage('lwing',0.3,'Pouso de barriga');this.damage('rwing',0.3,'Pouso de barriga');
      }
      if(sink>PHYS.hardSink){this.damage('gear',(sink-PHYS.hardSink)*0.14,'Pouso duro');this.damage(e.phi>0?'rwing':'lwing',(sink-PHYS.hardSink)*0.06,'Pouso duro');}
      if(Math.abs(e.phi)>13*DEG)this.damage(e.phi>0?'rwing':'lwing',0.3,'Choque de asa');
      if(!paved&&hs>50)this.damage('gear',0.45,'Toque fora da pista');
      this.shake=Math.min(1.2,this.shake+sink*0.1);
      if(this.airTime>4){
        const rating=!paved?'Fora da pista':sink<1.5?'Suave':sink<3?'Bom':sink<PHYS.hardSink?'Firme':'Duro';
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
    // Damaged gear drags and pulls the nose on the roll-out.
    if(this.health.gear<0.6&&Math.abs(gs)>3){
      psi+=(0.6-this.health.gear)*0.1*Math.sign(gs)*dt;
      this.shake=Math.max(this.shake,(0.6-this.health.gear)*0.5);
    }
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
    if(!paved&&gs>25){this.shake=Math.max(this.shake,0.35);this.damage('gear',0.015*dt*gs/25,'Solo irregular');}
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
