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
 */
const ASSIST={
  off:{
    rollStab:0, coord:0, damp:0, stallHelp:0,
    releaseSnap:0,     // no auto-centre
    inputSmooth:0.028  // very short tau — consistency, not lag
  },
  low:{
    rollStab:0.28, coord:0.42, damp:0.22, stallHelp:0.28,
    releaseSnap:0.40,
    inputSmooth:0.032
  },
  high:{
    rollStab:0.68, coord:0.72, damp:0.42, stallHelp:0.62,
    releaseSnap:0.78,
    inputSmooth:0.038
  }
};

class FlightAssist{
  constructor(){
    this.level='low';
    this._relPitch=0;
    this._relRoll=0;
    this._sp=0; // smoothed pitch
    this._sr=0; // smoothed roll
  }
  setLevel(l){
    this.level=(l==='off'||l==='high'||l==='low')?l:'low';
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
      const tau=Math.max(0.018,cfg.inputSmooth);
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
