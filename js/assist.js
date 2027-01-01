'use strict';
/**
 * Cycle 3 — Flight assistance refinement.
 *
 * OFF  — pure manual. No stabilisation, no release snap, no auto-yaw.
 *        Input reaches physics with only light rate consistency filtering
 *        so stick noise does not create discontinuities.
 * LOW  — assisted manual. Subtle damping + coordinated turn, aircraft
 *        inertia preserved. Middle ground.
 * HIGH — arcade accessibility with strong recovery bias.
 *
 * Assistance shapes stick commands only. Aerodynamics are never replaced.
 *
 * Damage awareness (integrated damage update): LOW/HIGH trim against the
 * predictable biases of damage (wing drop, asymmetric drag/thrust yaw) but
 * only partially — HIGH compensates ~70% as an initial test value, LOW
 * ~35%, OFF nothing — so the pilot always feels a residual pull, sees the
 * flutter/droop and hears the failure. Compensation is capped and fades
 * when the pilot is already commanding hard in the same direction, so it
 * never fights intentional manoeuvre. Intact aircraft: bias is exactly
 * zero and behaviour is unchanged.
 */
const ASSIST={
  off:{
    rollStab:0, coord:0, damp:0, stallHelp:0, damageComp:0,
    releaseSnap:0,     // no auto-centre
    inputSmooth:0.016  // very short tau — consistency, not lag
  },
  low:{
    rollStab:0.28, coord:0.42, damp:0.22, stallHelp:0.28, damageComp:0.35,
    releaseSnap:0.40,
    inputSmooth:0.019
  },
  high:{
    rollStab:0.68, coord:0.72, damp:0.42, stallHelp:0.62, damageComp:0.7,
    releaseSnap:0.78,
    inputSmooth:0.023
  }
};

class FlightAssist{
  constructor(){
    this.level='low';
    this._relPitch=0;
    this._relRoll=0;
    this._sp=0; // smoothed pitch
    this._sr=0; // smoothed roll
    this.damageComp={roll:0,yaw:0,level:0}; // last trim applied (tests/UI)
  }
  setLevel(l){
    this.level=(l==='off'||l==='high'||l==='low')?l:'low';
  }
  // Per-run reset: smoothing/release memory from a previous flight must
  // never deflect the stick at the start of the next one.
  reset(){
    this._relPitch=0;this._relRoll=0;this._sp=0;this._sr=0;
    this.damageComp={roll:0,yaw:0,level:0};
  }

  /**
   * @param {object} raw  {pitch,roll,yaw,throttle,brake,boost}
   * @param {Flight} f
   * @param {number} dt
   */
  process(raw,f,dt){
    const cfg=ASSIST[this.level]||ASSIST.low;
    let pitch=raw.pitch;
    let roll=raw.roll;
    let yaw=raw.yaw;

    // Light exponential smoothing — kills micro-jitter without feeling delayed.
    // First sample snaps to stick so takeoff / first touch is not sluggish.
    if(this._sp===0&&this._sr===0&&(Math.abs(pitch)>0.02||Math.abs(roll)>0.02)){
      this._sp=pitch;this._sr=roll;
    }else{
      const tau=Math.max(0.012,cfg.inputSmooth);
      const k=1-Math.exp(-dt/tau);
      this._sp+=(pitch-this._sp)*k;
      this._sr+=(roll-this._sr)*k;
    }
    pitch=this._sp;
    roll=this._sr;

    const intentional=Math.hypot(pitch,roll)>0.07;

    // Release centering — OFF has zero (releaseSnap=0)
    if(cfg.releaseSnap>0){
      if(!intentional){
        const k=1-Math.exp(-dt*(1.6+cfg.releaseSnap*3.2));
        this._relPitch+=(0-this._relPitch)*k;
        this._relRoll+=(0-this._relRoll)*k;
        pitch=this._relPitch;
        roll=this._relRoll;
      }else{
        this._relPitch=pitch;
        this._relRoll=roll;
      }
    }else{
      // OFF: stick returns only when player releases (input already zeros)
      this._relPitch=pitch;
      this._relRoll=roll;
    }

    // Pure pass-through for OFF, ground, crash
    if(this.level==='off'||f.onGround||f.crashed){
      return {
        pitch:clamp(pitch,-1,1),
        roll:clamp(roll,-1,1),
        yaw:clamp(yaw,-1,1),
        throttle:raw.throttle,
        brake:raw.brake,
        boost:!!raw.boost,
        assistLevel:this.level
      };
    }

    const e=Q.toEuler(f.q);

    // Roll stabilisation toward wings-level when stick near neutral
    if(cfg.rollStab>0&&Math.abs(roll)<0.11){
      const bank=e.phi;
      const want=-clamp(bank/(38*DEG),-1,1)*cfg.rollStab*0.5;
      roll=lerp(roll,want,cfg.rollStab*0.35);
    }

    // Coordinated turn: auto-yaw into bank, scaled by airspeed
    if(cfg.coord>0){
      const bank=e.phi;
      const spd=clamp(f.ias/175,0.28,1.35);
      const coordYaw=Math.sin(bank)*cfg.coord*0.52*spd;
      if(Math.abs(yaw)<0.14)yaw=lerp(yaw,coordYaw,0.48);
    }

    // Rate damping — softens oscillation, keeps response
    if(cfg.damp>0){
      const damp=cfg.damp*0.14;
      pitch-=clamp(f.qr*damp,-0.22,0.22);
      roll-=clamp(f.p*damp,-0.22,0.22);
    }

    // Damage trim: counter most (never all) of the wing-drop and yaw bias.
    this.damageComp.roll=0;this.damageComp.yaw=0;this.damageComp.level=cfg.damageComp||0;
    if(cfg.damageComp>0&&f.health&&!f.onGround){
      const effL=wingEff(f.health.lwing,f.health.tipL);
      const effR=wingEff(f.health.rwing,f.health.tipR);
      const asym=effR-effL; // >0: left wing weaker, drops left
      // Stick needed to hold wings level against the physics drop term.
      const rollTrim=clamp(asym*0.9/Math.max(0.6,f.def.rollRate*(0.4+0.6*(effL+effR)/2)),-0.4,0.4);
      let engAsym=0;
      if(f.isTwin&&f.isTwin())engAsym=(f.health.engineL-f.health.engineR)*0.35;
      const yawTrim=clamp(asym*0.5+engAsym,-0.35,0.35);
      // Fade trim out when the pilot commands hard the same way.
      const fadeR=1-clamp(Math.abs(roll)*1.2,0,0.75);
      const fadeY=1-clamp(Math.abs(yaw)*1.2,0,0.75);
      this.damageComp.roll=rollTrim*cfg.damageComp*fadeR;
      this.damageComp.yaw=yawTrim*cfg.damageComp*fadeY;
      roll+=this.damageComp.roll;
      yaw+=this.damageComp.yaw;
    }

    // Stall recovery bias
    if(cfg.stallHelp>0&&f.stalled&&!f.onGround){
      const help=cfg.stallHelp*clamp((Math.abs(f.alpha)-f.def.alphaStall*0.82)/(14*DEG),0,1);
      pitch=pitch*(1-help*0.5)-help*0.32;
    }

    return {
      pitch:clamp(pitch,-1,1),
      roll:clamp(roll,-1,1),
      yaw:clamp(yaw,-1,1),
      throttle:raw.throttle,
      brake:raw.brake,
      boost:!!raw.boost,
      assistLevel:this.level
    };
  }
}
