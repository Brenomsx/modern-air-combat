'use strict';
/**
 * Cycle 3 — Mobile + desktop input.
 * Refined stick curve, deadzone and multi-touch reliability.
 * Layout unchanged from Cycle 2 (recognisable controls).
 */
class Input{
  constructor(dom){
    this.keys={};
    this.stick=[0,0];
    this.rudder=0;
    this.throttle=0;
    this.brakeHeld=false;
    this.boostHeld=false;
    this.fireHeld=false;
    this.kb={pitch:0,roll:0,yaw:0};
    this.look={yaw:0,pitch:0,zoom:1,dragging:false};
    this.invert=false;
    this.sensitivity=1;
    this.deadzone=0.045;  // combat feel: smaller deadzone, earlier bite
    this.on=()=>{};
    this.dom=dom;
    this._active={};
    this._bindResets=[];

    const codes={
      KeyC:'camera',KeyG:'gear',Space:'pause',Escape:'pause',
      KeyV:'airbrake',KeyR:'recenter',KeyH:'help',
      KeyT:'secondary',KeyB:'brake',Tab:'target',KeyY:'target',KeyJ:'flare'
    };
    addEventListener('keydown',e=>{
      // Form fields keep their keys; a focused button only keeps Space/Enter
      // (native activation) so flight keys still work after a menu click.
      if(e.target.closest&&e.target.closest('input,select,textarea'))return;
      if(e.target.closest&&e.target.closest('button')&&(e.code==='Space'||e.code==='Enter'))return;
      this.keys[e.code]=true;
      if(codes[e.code]&&!e.repeat){e.preventDefault();this.on(codes[e.code]);}
      else if(/^(Arrow|Key[WASDQEZXBFYT]|Shift|Control|Tab)/.test(e.code))e.preventDefault();
    });
    addEventListener('keyup',e=>{
      this.keys[e.code]=false;
      if(e.code==='Space')e.preventDefault();
    });
    addEventListener('blur',()=>this.release());

    const bind=(el,handlers)=>{
      if(!el)return;
      let id=null;
      el.addEventListener('pointerdown',e=>{
        if(id!==null)return;
        id=e.pointerId;
        this._active[id]=el;
        try{el.setPointerCapture(id);}catch(_){}
        e.preventDefault();
        handlers.down&&handlers.down(e);
        handlers.move&&handlers.move(e);
      });
      el.addEventListener('pointermove',e=>{if(e.pointerId===id)handlers.move&&handlers.move(e);});
      const stop=e=>{
        if(e.pointerId!==id)return;
        id=null;delete this._active[e.pointerId];
        handlers.up&&handlers.up(e);
      };
      el.addEventListener('pointerup',stop);
      el.addEventListener('pointercancel',stop);
      el.addEventListener('lostpointercapture',stop);
      // release() must forget the captured pointer id too, or a lost
      // pointerup (UI hidden mid-touch) wedges the control forever.
      this._bindResets.push(()=>{if(id!==null){id=null;handlers.up&&handlers.up({});}});
    };

    // LEFT stick — pitch / roll
    const pad=dom.stick,knob=dom.knob;
    if(pad&&knob){
      bind(pad,{
        move:e=>{
          const r=pad.getBoundingClientRect(),R=Math.min(r.width,r.height)*0.42;
          let x=(e.clientX-r.left-r.width/2)/R;
          let y=(e.clientY-r.top-r.height/2)/R;
          const l=Math.hypot(x,y);if(l>1){x/=l;y/=l;}
          const dz=this.deadzone;
          const mag=Math.hypot(x,y);
          if(mag<dz){x=0;y=0;}
          else{
            // Remap past deadzone for full range without a jump
            const s=(mag-dz)/(1-dz)/mag;
            x*=s;y*=s;
          }
          this.stick=[x,y];
          knob.style.transform=`translate(${x*R}px,${y*R}px)`;
        },
        up:()=>{this.stick=[0,0];knob.style.transform='';}
      });
    }

    // Throttle vertical slider
    if(dom.throttle){
      bind(dom.throttle,{
        move:e=>{
          const r=dom.throttle.getBoundingClientRect();
          this.setThrottle(1-(e.clientY-r.top-12)/(r.height-24));
        }
      });
    }

    // Optional rudder
    if(dom.rudder&&dom.rudderKnob){
      bind(dom.rudder,{
        move:e=>{
          const r=dom.rudder.getBoundingClientRect();
          this.rudder=clamp((e.clientX-r.left-r.width/2)/(r.width/2-18),-1,1);
          dom.rudderKnob.style.left=(50+this.rudder*38)+'%';
        },
        up:()=>{this.rudder=0;dom.rudderKnob.style.left='50%';}
      });
    }

    const holdBtn=(el,on,off)=>{
      if(!el)return;
      bind(el,{
        down:()=>{on();el.classList.add('on','pressed');},
        up:()=>{off();el.classList.remove('on','pressed');}
      });
    };
    holdBtn(dom.brake,()=>{this.brakeHeld=true;},()=>{this.brakeHeld=false;});
    holdBtn(dom.boost,()=>{this.boostHeld=true;},()=>{this.boostHeld=false;});

    const tap=(el,action)=>{
      if(!el)return;
      el.addEventListener('pointerdown',e=>{
        e.preventDefault();
        el.classList.add('pressed');
        this.on(action);
        setTimeout(()=>el.classList.remove('pressed'),130);
      });
      const clear=()=>el.classList.remove('pressed');
      el.addEventListener('pointercancel',clear);
      el.addEventListener('pointerup',clear);
      this._bindResets.push(clear);
    };
    holdBtn(dom.fire,()=>{this.fireHeld=true;},()=>{this.fireHeld=false;});
    tap(dom.secondary,'secondary');
    tap(dom.flareBtn,'flare');
    tap(dom.targetBtn,'target');
    tap(dom.gearBtn,'gear');
    tap(dom.airbrakeBtn,'airbrake');
    tap(dom.camBtn,'camera');
    tap(dom.recenterBtn,'recenter');

    // Camera look region
    const lookZone=dom.lookZone||dom.view;
    const pts=new Map();
    this._lookPts=pts;
    let pinch=0;
    this._resetPinch=()=>{pinch=0;};
    if(lookZone){
      lookZone.addEventListener('pointerdown',e=>{
        if(e.target.closest&&e.target.closest('button'))return;
        pts.set(e.pointerId,[e.clientX,e.clientY]);
        try{lookZone.setPointerCapture(e.pointerId);}catch(_){}
      });
      lookZone.addEventListener('pointermove',e=>{
        const p=pts.get(e.pointerId);if(!p)return;
        if(pts.size===1){
          this.look.dragging=true;
          this.look.yaw-=(e.clientX-p[0])*0.0052*this.sensitivity;
          this.look.pitch=clamp(this.look.pitch-(e.clientY-p[1])*0.0036*this.sensitivity,-1.15,1.15);
        }
        p[0]=e.clientX;p[1]=e.clientY;
        if(pts.size===2){
          const vals=[...pts.values()];
          const d=Math.hypot(vals[0][0]-vals[1][0],vals[0][1]-vals[1][1]);
          if(pinch)this.look.zoom=clamp(this.look.zoom*pinch/d,0.55,2.8);
          pinch=d;
        }
      });
      const lift=e=>{
        pts.delete(e.pointerId);
        if(pts.size<2)pinch=0;
        if(!pts.size)this.look.dragging=false;
      };
      lookZone.addEventListener('pointerup',lift);
      lookZone.addEventListener('pointercancel',lift);
    }

    const v=dom.view;
    if(v&&v!==lookZone){
      // Desktop mouse-drag look (audit: lookZone is hidden with touch
      // off, so drag-look never worked on PC). Same pts map as touch.
      v.addEventListener('pointerdown',e=>{
        if(e.pointerType==='touch')return;
        pts.set(e.pointerId,[e.clientX,e.clientY]);
      });
      v.addEventListener('pointermove',e=>{
        const p0=pts.get(e.pointerId);if(!p0)return;
        this.look.dragging=true;
        this.look.yaw-=(e.clientX-p0[0])*0.0052*this.sensitivity;
        this.look.pitch=clamp(this.look.pitch-(e.clientY-p0[1])*0.0036*this.sensitivity,-1.15,1.15);
        p0[0]=e.clientX;p0[1]=e.clientY;
      });
      const liftMouse=e=>{pts.delete(e.pointerId);if(!pts.size)this.look.dragging=false;};
      v.addEventListener('pointerup',liftMouse);
      v.addEventListener('pointercancel',liftMouse);
      v.addEventListener('wheel',e=>{
        e.preventDefault();
        this.look.zoom=clamp(this.look.zoom*(1+Math.sign(e.deltaY)*0.1),0.55,2.8);
      },{passive:false});
      v.addEventListener('dblclick',()=>this.on('recenter'));
    }
  }

  setThrottle(v){this.throttle=clamp(v,0,1);}
  release(){
    this.keys={};
    this.stick=[0,0];
    this.rudder=0;
    this.brakeHeld=false;
    this.boostHeld=false;
    this.fireHeld=false;
    this.kb={pitch:0,roll:0,yaw:0};
    if(this.dom.knob)this.dom.knob.style.transform='';
    if(this.dom.rudderKnob)this.dom.rudderKnob.style.left='50%';
    if(this.dom.brake)this.dom.brake.classList.remove('on','pressed');
    if(this.dom.boost)this.dom.boost.classList.remove('on','pressed');
    if(this.dom.fire)this.dom.fire.classList.remove('on','pressed');
    this.look.dragging=false;
    if(this._bindResets)for(const r of this._bindResets)r();
    if(this._lookPts)this._lookPts.clear();
    if(this._resetPinch)this._resetPinch();
    this._active={};
  }

  /**
   * Response curve — soft centre, progressive authority toward edge.
   * Cycle 3: less aggressive than Cycle 2 power curve so OFF feels predictable.
   */
  _curve(v){
    const a=Math.abs(v);
    // Combat-feel curve: much stronger mid-stick (0.5 -> ~0.44, was 0.33)
    // while the centre stays fine enough for aim corrections.
    const shaped=a*0.55+Math.pow(a,1.6)*0.45;
    return Math.sign(v)*shaped*this.sensitivity;
  }

  read(dt){
    const k=this.keys,down=(...c)=>c.some(n=>k[n]);
    // Gamepad (optional): left stick flies, right stick looks, RT fire,
    // LT boost, A missile, B target, X flare, Y camera, LB/RB rudder.
    let pad=null;
    try{
      const pads=navigator.getGamepads?navigator.getGamepads():[];
      for(const gp of pads)if(gp&&gp.connected){pad=gp;break;}
    }catch(_){pad=null;}
    this._padFire=false;this._padBoost=false;
    if(pad){
      const dz=v=>Math.abs(v)<0.14?0:v;
      const ax=dz(pad.axes[0]||0),ay=dz(pad.axes[1]||0);
      if(ax||ay)this.stick=[ax,ay];
      const lx=dz(pad.axes[2]||0),ly=dz(pad.axes[3]||0);
      if(lx||ly){this.look.yaw-=lx*dt*2.2;this.look.pitch=clamp(this.look.pitch-ly*dt*1.6,-1.15,1.15);}
      const btn=i=>!!(pad.buttons[i]&&pad.buttons[i].pressed);
      this._padFire=btn(7);this._padBoost=btn(6);
      if(btn(4))this.rudder=-1;else if(btn(5))this.rudder=1;
      const edge=(i,action)=>{const now=btn(i),was=this['_pad'+i];
        this['_pad'+i]=now;if(now&&!was)this.on(action);};
      edge(0,'secondary');edge(1,'target');edge(2,'flare');edge(3,'camera');
      edge(9,'pause');
      if(btn(6)||btn(7))this.setThrottle(clamp(this.throttle+dt*(btn(7)?0.5:0.9),0,1));
    }
    const axis=(cur,target)=>cur+clamp(target-cur,-dt*(target?6.5:10),dt*(target?6.5:10));
    this.kb.pitch=axis(this.kb.pitch,(down('KeyS','ArrowDown')?1:0)-(down('KeyW','ArrowUp')?1:0));
    this.kb.roll=axis(this.kb.roll,(down('KeyD','ArrowRight')?1:0)-(down('KeyA','ArrowLeft')?1:0));
    this.kb.yaw=axis(this.kb.yaw,(down('KeyE')?1:0)-(down('KeyQ')?1:0));
    if(down('ShiftLeft','ShiftRight','KeyX'))this.setThrottle(this.throttle+dt*0.85);
    if(down('ControlLeft','ControlRight','KeyZ'))this.setThrottle(this.throttle-dt*0.85);
    const brake=this.brakeHeld||down('KeyB'); // touch RODA ou tecla B

    const inv=this.invert?-1:1;
    const pitch=clamp(this._curve(this.stick[1])+this.kb.pitch,-1,1)*inv;
    const roll=clamp(this._curve(this.stick[0])+this.kb.roll,-1,1);
    const yaw=clamp(this.rudder+this.kb.yaw,-1,1);
    const boost=this.boostHeld||this._padBoost||(down('ShiftLeft','ShiftRight')&&this.throttle>0.98);
    const fire=this.fireHeld||this._padFire||down('KeyF');

    return{pitch,roll,yaw,throttle:this.throttle,brake,boost,fire};
  }
}
