'use strict';
// Game shell: settings, menus, fixed-step loop, cameras and scene drawing.
const QUALITY={
  low:{dpr:0.8,maxPx:0.9e6,near:5500,view:18000,clouds:45,puffs:4,trees:false,shadow:false,sea:0.0,fog:5.2e-5},
  medium:{dpr:1.25,maxPx:1.6e6,near:8000,view:30000,clouds:100,puffs:6,trees:true,shadow:true,sea:1,fog:3.8e-5},
  high:{dpr:2,maxPx:3.2e6,near:12000,view:48000,clouds:150,puffs:9,trees:true,shadow:true,sea:1,fog:3.1e-5}
};
const ENV={
  day:{sun:V.norm([0.45,0.7,0.35]),sunCol:[0.92,0.86,0.76],sky:[0.42,0.52,0.66],ground:[0.22,0.2,0.17],fog:[0.66,0.76,0.87],zenith:[0.13,0.33,0.68]},
  golden:{sun:V.norm([-0.8,0.2,-0.35]),sunCol:[1.15,0.68,0.36],sky:[0.36,0.36,0.52],ground:[0.2,0.14,0.11],fog:[0.86,0.6,0.46],zenith:[0.17,0.24,0.5]},
  overcast:{sun:V.norm([0.2,0.8,0.2]),sunCol:[0.34,0.35,0.38],sky:[0.62,0.66,0.72],ground:[0.26,0.26,0.27],fog:[0.62,0.66,0.7],zenith:[0.38,0.44,0.52]},
  // Operação Final: night ops — moonlight, dark sea, emissive airfield /
  // lighthouse / defence-site lamps carry the scene.
  night:{sun:V.norm([-0.35,0.55,-0.4]),sunCol:[0.16,0.2,0.3],sky:[0.05,0.08,0.14],ground:[0.02,0.03,0.04],fog:[0.03,0.05,0.09],zenith:[0.01,0.02,0.06]}
};
const $=id=>document.getElementById(id);
const SAVE_KEY='mac-settings-v2';
// Cycle 3-2 stage A — particle budget by category (audit: measurement and
// particle budget foundation, no visual change when undamaged). Caps sum to
// the existing hard ceiling of 500; 'damage' has a protected reserve so a
// decorative contrail can never expel damage smoke. When the adaptive
// quality system lowers the total cap (existing presets/thresholds are
// untouched), cuts fall in strict priority order — contrail first, then
// vapour, and the damage reserve only shrinks once both decorative
// categories are already at zero (waterfall, never proportional). The
// global limit is always respected: caps always sum to the total. Extreme
// case: a total below the 260 reserve gives damage the whole budget and
// zero to vapour/contrail (e.g. total 180 -> damage 180, vapour 0,
// contrail 0); total 0 gives zero to every category.
const PARTICLE_BUDGET={damage:260,vapour:40,contrail:200};
const PARTICLE_TOTAL=500;
function particleCaps(totalCap,out){
  const total=Math.max(0,Math.min(PARTICLE_TOTAL,totalCap==null?PARTICLE_TOTAL:totalCap));
  let deficit=PARTICLE_TOTAL-total;
  const contrail=Math.max(0,PARTICLE_BUDGET.contrail-deficit);
  deficit-=PARTICLE_BUDGET.contrail-contrail;
  const vapour=Math.max(0,PARTICLE_BUDGET.vapour-deficit);
  deficit-=PARTICLE_BUDGET.vapour-vapour;
  const damage=Math.max(0,PARTICLE_BUDGET.damage-deficit);
  const caps=out||{damage:0,vapour:0,contrail:0};
  caps.damage=damage;caps.vapour=vapour;caps.contrail=contrail;
  return caps;
}
// Cycle 3-2 stage B: health -> visual char amount, unchanged mapping from
// before (0 while ok above 0.8, ~0.39 at the damaged/critical boundary,
// ~0.72 at failed, cap 0.85). Extracted pure so tests can pin the levels;
// the shader turns this amount into localised coverage.
function charAmount(health){return clamp((0.8-health)*1.1,0,0.85);}
// Integrated damage: visual pose of control surfaces. A damaged surface
// deflects less, sags under its own weight and flutters at speed; a failed
// rudder jams off-centre. All terms are exactly zero at full health, so
// the intact aircraft animates as before. Pure for tests.
function surfaceAngles(f,time){
  const c=f.ctrl,h=f.health;
  const flut=side=>clamp((0.45-wingEff(h[side<0?'lwing':'rwing'],h[side<0?'tipL':'tipR']))/0.45,0,1)
    *smooth(110,190,f.ias)*Math.sin(time*47+side*1.7)*0.05;
  const tailFlut=clamp((0.45-h.tail)/0.45,0,1)*smooth(110,190,f.ias);
  return {
    flapL:(c.roll*0.38-f.gear*0.3)*(0.35+0.65*h.lwing)+(1-h.lwing)*0.2+flut(-1),
    flapR:(-c.roll*0.38-f.gear*0.3)*(0.35+0.65*h.rwing)+(1-h.rwing)*0.2+flut(1),
    stabL:(-c.pitch*0.3-c.roll*0.1)*(0.3+0.7*h.tail)+(1-h.tail)*0.16+tailFlut*Math.sin(time*43)*0.04,
    stabR:(-c.pitch*0.3+c.roll*0.1)*(0.3+0.7*h.tail)+(1-h.tail)*0.16+tailFlut*Math.sin(time*43+2.1)*0.04,
    rudder:c.yaw*0.4*(0.3+0.7*h.tail)+(h.tail<0.45?0.14*(0.45-h.tail)/0.45:0)
      +tailFlut*Math.sin(time*41+0.9)*0.035
  };
}
// Rigid droop/bend of a whole part (wing, tip, fin, gear leg) as a rotation
// about the longitudinal axis. Zero when intact.
function partDroop(part,f,time){
  const h=f.health,name=part.name;
  const sev=health=>clamp((0.8-health)/0.8,0,1);
  if(name==='wing-1'||name==='tip-1'||name==='flap-1'||name==='pylon-1')
    return sev(wingEff(h.lwing,h.tipL))*0.055
      +clamp((0.45-wingEff(h.lwing,h.tipL))/0.45,0,1)*smooth(110,190,f.ias)*Math.sin(time*47-1.7)*0.018;
  if(name==='wing1'||name==='tip1'||name==='flap1'||name==='pylon1')
    return -sev(wingEff(h.rwing,h.tipR))*0.055
      -clamp((0.45-wingEff(h.rwing,h.tipR))/0.45,0,1)*smooth(110,190,f.ias)*Math.sin(time*47+1.7)*0.018;
  if(name.indexOf('fin')===0||name.indexOf('rudder')===0)return sev(h.tail)*0.045;
  if(name.indexOf('stab')===0)return (name==='stab-1'?1:-1)*sev(h.tail)*0.05;
  if(name==='gearL')return sev(h.gear)*0.09;
  if(name==='gearR')return -sev(h.gear)*0.09;
  return 0;
}
// Shader crumple amount for a part health (0 intact, ~4.5 cm at failed).
function warpAmount(health){return clamp((0.8-health)/0.8,0,1)*0.045;}
// Which detachable piece a model part belongs to (null = fixed structure).
function pieceOfPart(name){
  if(name==='tip-1')return 'tipL';if(name==='tip1')return 'tipR';
  if(name==='flap-1')return 'flapL';if(name==='flap1')return 'flapR';
  if(name==='stab-1')return 'stabL';if(name==='stab1')return 'stabR';
  if(name.indexOf('rudder')===0)return 'rudder';
  return null;
}
// Worst-frame measurement with a double buffer: worstCur accumulates the
// current 1 s window while worstMs keeps the last COMPLETE window, so the
// overlay can never read a just-reset zero. The candidate value is the max
// of both, so a spike shows immediately and stays visible for a full
// window. The window advances by REAL elapsed time (the raw rAF interval),
// never by the simulation dt clamped to 0.1 s: during a severe FPS drop a
// 150-300 ms frame counts in full and moves the window by its real
// duration, so the 1 s window stays one real second.
// Minimum display time: worstShown is the value the overlay displays and
// worstShownAge is how long (real seconds) it has been on screen. A peak
// is shown the moment it is registered, and no window closing may lower
// the displayed value before it has been visible for at least 1 s — e.g.
// a 1500 ms frame closes its window with worstTimer at 0.5, so a following
// 500 ms frame closes the next window only 0.5 s later; without this hold
// the 1500 spike would be replaced after just 500 ms on screen. A new
// frame at or above the displayed value re-registers the peak and restarts
// its display time; once the hold has expired, the displayed value falls
// to the current candidate (and that value then gets its own 1 s).
function updateWorstFrame(perf,rawMs){
  if(!(rawMs>0))return perf.worstShown||Math.max(perf.worstMs,perf.worstCur);
  perf.worstShownAge=(perf.worstShownAge||0)+rawMs/1000;
  if(rawMs>perf.worstCur)perf.worstCur=rawMs;
  perf.worstTimer+=rawMs/1000;
  if(perf.worstTimer>=1){
    perf.worstTimer%=1;
    perf.worstMs=perf.worstCur;perf.worstCur=0;
  }
  const candidate=Math.max(perf.worstMs,perf.worstCur),shown=perf.worstShown||0;
  if(rawMs>=shown||candidate>shown){
    perf.worstShown=Math.max(rawMs,candidate);perf.worstShownAge=0;
  }else if(perf.worstShownAge>=1&&candidate<shown){
    perf.worstShown=candidate;perf.worstShownAge=0;
  }
  return perf.worstShown;
}
function countParticles(particles){
  const counts={damage:0,vapour:0,contrail:0,total:particles.length};
  for(const p of particles)if(p.cat in counts)counts[p.cat]++;
  return counts;
}
// Truncation discards the OLDEST particles first (the previous code kept the
// oldest and dropped the newly spawned ones). Each category is trimmed to
// its own cap from the waterfall budget, so decorative categories are shed
// before damage smoke when the total cap is exceeded.
// Hot path (called every frame): ONE counting pass into locals, then ONE
// in-place compaction pass — no countParticles() recounts, no splice()
// shifting, and no temporary objects/arrays allocated per call (the caps
// scratch object below is reused; enforce is never re-entered). The
// monitor must not distort the measurement it reports on Android.
const _capsScratch={damage:0,vapour:0,contrail:0};
function enforceParticleBudget(particles,totalCap){
  const caps=particleCaps(totalCap,_capsScratch);
  let overDamage=-caps.damage,overVapour=-caps.vapour,overContrail=-caps.contrail;
  for(let i=0;i<particles.length;i++){
    const cat=particles[i].cat;
    if(cat==='damage')overDamage++;
    else if(cat==='vapour')overVapour++;
    else if(cat==='contrail')overContrail++;
  }
  if(overDamage<=0&&overVapour<=0&&overContrail<=0)return particles;
  // Drop oldest first, but low-priority particles before high-priority
  // ones within the damage reserve (fire/sparks survive their own smoke).
  let w=0;
  for(let pass=0;pass<3;pass++){
    w=0;
    for(let r=0;r<particles.length;r++){
      const p=particles[r],cat=p.cat,prio=p.prio||0;
      if(cat==='damage'&&overDamage>0&&prio<=pass){overDamage--;continue;}
      if(cat==='vapour'&&overVapour>0){overVapour--;continue;}
      if(cat==='contrail'&&overContrail>0){overContrail--;continue;}
      particles[w++]=p;
    }
    particles.length=w;
    if(overDamage<=0)break;
  }
  particles.length=w;
  return particles;
}

// Particle object pool (Operação Final): bursts at 60 fps used to churn
// hundreds of short-lived objects per second through the GC on Android.
// Dead particles return to the pool and are reused by burst/emission.
const _particlePool=[];
function obtainParticle(cat,prio,p,vel,life,size,grow,col){
  const o=_particlePool.pop()||{};
  o.cat=cat;o.prio=prio;o.p=p;o.vel=vel;o.life=life;o.max=life;
  o.size=size;o.grow=grow;o.col=col;
  return o;
}
function releaseParticle(o){if(_particlePool.length<700)_particlePool.push(o);}

class Game{
  constructor(){
    const mobile=matchMedia('(pointer:coarse)').matches;
    this.settings={aircraft:'kestrel',quality:mobile?'medium':'high',time:'day',turbulence:'light',
      assistLevel:mobile?'high':'low',assist:true,sensitivity:1,faults:false,invert:false,
      master:0.8,engine:0.8,warn:0.7,touch:mobile,start:'runway',mode:'free',mission:'intercept',difficulty:'normal',
      deadzone:0.045,vibration:'light',shake:1,reduceFlash:false,paint:'padrao'};
    try{
      const saved=JSON.parse(localStorage.getItem(SAVE_KEY)||localStorage.getItem('mac-settings-v1')||'{}');
      if(saved&&typeof saved==='object')Object.assign(this.settings,saved);
      // Migrate legacy boolean assist → level
      if(saved&&saved.assistLevel==null&&typeof saved.assist==='boolean')
        this.settings.assistLevel=saved.assist?(mobile?'high':'low'):'off';
    }catch(_){}
    this.sanitizeSettings(mobile);
    this.canvas=$('gl');
    this.R=new Renderer(this.canvas,this.settings.quality!=='low');
    this.world=new World(this.R);
    this.cockpit=new Cockpit(this.R);
    this.hud=new Hud($('hud'));
    this.sound=new Sound();
    this.assist=new FlightAssist();
    this.input=new Input({
      stick:$('stick'),knob:$('knob'),throttle:$('throttle'),
      rudder:$('rudder'),rudderKnob:$('rudderKnob'),
      brake:$('btnBrake'),boost:$('btnBoost'),
      fire:$('btnFire'),secondary:$('btnSecondary'),targetBtn:$('btnTarget'),flareBtn:$('btnFlare'),
      gearBtn:$('btnTouchGear'),airbrakeBtn:$('btnTouchBrake'),
      camBtn:$('btnTouchCam'),recenterBtn:$('btnRecenter'),
      lookZone:$('lookZone'),view:this.canvas
    });
    this.input.on=a=>this.action(a);
    this.models={};
    this.flight=new Flight(this.def(),this.world,this.settings);
    this.state='menu';this.camMode=1;this.blend=1;this.menuAngle=0.6; // default chase on mobile-friendly
    this.cam={off:[0,3,20],q:Q.id(),fov:60*DEG,pos:[0,0,0]};this.from=null;this.chaseQ=this.flight.q.slice();
    this.particles=[];this.debris=[];this.acc=0;this.last=performance.now();this.time=0;this.instTimer=0;this.fps=60;this.scale=1;this.slow=0;
    this.objectives=[];this.toastTimer=0;this.cineSpot=null;this.crashTimer=0;
    // Cycle 3-3: integrated combat (weapons/AI/missions) + progression.
    this.combat=new CombatSystem(this.world);
    this.missileQueued=false;this.resultTimer=0;
    // Operação Final profile v2 (same storage key; legacy saves migrate,
    // corrupt saves sanitise — see js/progress.js).
    let rawProgress=null;
    try{rawProgress=JSON.parse(localStorage.getItem('mac-progress-v1')||'null');}catch(_){}
    this.progress=sanitizeProfile(rawProgress,MISSIONS.map(m=>m.id));
    this._sortieRecorded=true;this.tutorial=false;
    // Stage A measurement: lightweight counters always on; the overlay is
    // only built with ?perf=1 so the normal experience is untouched.
    this.perf={frameMs:16.7,worstMs:0,worstCur:0,worstTimer:0,worstShown:0,worstShownAge:0,overlay:null,overlayTimer:0,
      show:typeof location!=='undefined'&&/[?&]perf=1(?:&|$)/.test(location.search)};
    if(this.perf.show){
      const el=document.createElement('div');
      el.id='perfOverlay';
      el.style.cssText='position:fixed;top:8px;left:8px;z-index:99;pointer-events:none;'+
        'font:12px/1.5 monospace;color:#b6ffb6;background:rgba(0,0,0,.55);'+
        'padding:6px 8px;border-radius:6px;white-space:pre';
      document.body.appendChild(el);this.perf.overlay=el;
    }
    this.camVel=[0,0,0]; // smooth chase acceleration feel
    this.applySettings();this.bindUI();this.resize();this.show('menu');
    addEventListener('resize',()=>this.resize());
    document.addEventListener('visibilitychange',()=>{if(document.hidden&&this.state==='flying')this.pause();});
    this.canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();this.fatal('O contexto gráfico foi perdido. Recarregue a página para continuar.');});
    requestAnimationFrame(t=>this.frame(t));
  }
  def(){return AIRCRAFT[this.settings.aircraft]||AIRCRAFT.kestrel;}
  // A corrupt/legacy save must never break startup or unlock everything:
  // every persisted value is validated back into its legal range.
  sanitizeSettings(mobile){
    const s=this.settings;
    const pick=(v,list,fallback)=>list.includes(v)?v:fallback;
    const num=(v,lo,hi,fallback)=>Number.isFinite(+v)&&v!==null&&v!==''?clamp(+v,lo,hi):fallback;
    s.aircraft=pick(s.aircraft,Object.keys(AIRCRAFT),'kestrel');
    s.quality=pick(s.quality,Object.keys(QUALITY),mobile?'medium':'high');
    s.time=pick(s.time,Object.keys(ENV),'day');
    s.turbulence=pick(s.turbulence,['off','light','heavy'],'light');
    s.assistLevel=pick(s.assistLevel,['off','low','high'],mobile?'high':'low');
    s.sensitivity=num(s.sensitivity,0.5,1.5,1);
    s.master=num(s.master,0,1,0.8);s.engine=num(s.engine,0,1,0.8);s.warn=num(s.warn,0,1,0.7);
    s.faults=s.faults===true;s.invert=s.invert===true;s.reduceFlash=s.reduceFlash===true;
    s.touch=typeof s.touch==='boolean'?s.touch:!!mobile;
    s.start=pick(s.start,['runway','air'],'runway');
    s.mode=pick(s.mode,['free','mission'],'free');
    s.mission=MISSIONS.some(m=>m.id===s.mission)?s.mission:MISSIONS[0].id;
    s.difficulty=pick(s.difficulty,Object.keys(COMBAT_DIFF),'normal');
    s.deadzone=num(s.deadzone,0,0.2,0.045);
    s.vibration=pick(s.vibration,['off','light','strong'],'light');
    s.shake=num(s.shake,0,1.5,1);
    s.paint=PAINTS.some(pt=>pt.id===s.paint)?s.paint:'padrao';
  }
  model(){return this.modelFor(this.settings.aircraft);}
  modelFor(k){return this.models[k]||(this.models[k]=buildAircraft(this.R,AIRCRAFT[k]||AIRCRAFT.kestrel));}
  save(){try{localStorage.setItem(SAVE_KEY,JSON.stringify(this.settings));}catch(_){}}
  fatal(msg){this.dead=true;$('error').textContent=msg;$('error').hidden=false;}
  applySettings(){
    const s=this.settings;
    this.q=QUALITY[s.quality]||QUALITY.medium;
    this.env=Object.assign({},ENV[s.time]||ENV.day,{fogDen:this.q.fog*(s.time==='overcast'?1.5:1)});
    this.sound.master=s.master;this.sound.engineVol=s.engine;this.sound.warnVol=s.warn;
    this.input.invert=s.invert;
    this.input.sensitivity=clamp(+s.sensitivity||1,0.5,1.5);
    this.input.deadzone=clamp(+s.deadzone==null?0.045:+s.deadzone,0,0.2);
    if(this.hud)this.hud.reduceFlash=!!s.reduceFlash;
    // Legacy flag kept in sync for physics G/stall limiter
    s.assist=s.assistLevel!=='off';
    this.assist.setLevel(s.assistLevel||'low');
    this.flight&&(this.flight.opts=s);
    this.save();
  }
  resize(){
    const w=innerWidth,h=innerHeight;
    let d=Math.min(window.devicePixelRatio||1,this.q.dpr)*this.scale;
    d=Math.min(d,Math.sqrt(this.q.maxPx/(w*h)));
    this.canvas.width=Math.max(2,Math.round(w*d));this.canvas.height=Math.max(2,Math.round(h*d));
    this.hud.resize(w,h);
    document.body.classList.toggle('portrait',h>w);
  }
  // ---------- UI (Operação Interface: apresentação apenas; regras intactas) ----------
  show(name){
    for(const id of ['menu','settings','controls','pause','crash','result','briefing','pilot'])$(id).hidden=id!==name;
    const flying=this.state==='flying';
    $('flightui').hidden=!flying;
    const useTouch=flying&&this.settings.touch;
    $('touch').hidden=!useTouch;
    // Hide redundant top CAM/GEAR/SPD BRK when the thumb cluster is active
    document.body.classList.toggle('touch-controls',!!useTouch);
    // "Reduzir piscadas" também acalma as animações dos menus.
    document.body.classList.toggle('reduce-flash',!!this.settings.reduceFlash);
    if(name==='pause'||name==='crash'){
      const ctx=this.combat.mission
        ?'Missão <b>'+this.combat.mission.name+'</b> · '+this.combat.score+' pts'
        :(this.tutorial?'Treino guiado':'Voo livre');
      const el=$(name==='pause'?'pauseContext':'crashContext');
      if(el)el.innerHTML=ctx+' · Aeronave <b>'+this.def().name+'</b>';
    }
    if(name){
      const el=$(name);
      el.classList.remove('enter');void el.offsetWidth;el.classList.add('enter');
    }
  }
  bindUI(){
    const click=(id,fn)=>$(id).addEventListener('click',e=>{fn();e.currentTarget.blur();});
    click('btnPlay',()=>this.startFlight('runway'));
    click('btnAir',()=>this.startFlight('air'));
    click('btnSettings',()=>this.openPanel('settings'));
    click('btnControls',()=>this.openPanel('controls'));
    click('btnPauseSettings',()=>this.openPanel('settings'));
    click('btnPauseControls',()=>this.openPanel('controls'));
    for(const b of document.querySelectorAll('.back'))b.addEventListener('click',e=>{this.show(this.state==='paused'?'pause':'menu');e.currentTarget.blur();});
    click('btnResume',()=>this.resume());
    click('btnRestart',()=>this.combat.mission?this.startMission(this.combat.mission.id):this.startFlight(this.settings.start));
    click('btnCrashRestart',()=>this.startFlight(this.settings.start));
    click('btnMain',()=>this.toMenu());
    click('btnCrashMain',()=>this.toMenu());
    click('btnFault',()=>{this.resume();this.flight.randomFault();});
    click('btnSettings2',()=>this.openPanel('settings'));
    click('btnControls2',()=>this.openPanel('controls'));
    click('btnModeFree',()=>this.setMode('free'));
    click('btnModeMission',()=>this.setMode('mission'));
    click('btnMission',()=>this.openBriefing(this.settings.mission));
    click('btnBriefGo',()=>this.startMission(this.settings.mission));
    click('btnPilot',()=>this.openPilot());
    click('btnPilot2',()=>this.openPilot());
    click('btnTutorial',()=>this.startTutorial());
    click('btnRetryMission',()=>this.startMission(this.settings.mission));
    click('btnNextMission',()=>{
      const i=MISSIONS.findIndex(m=>m.id===this.settings.mission);
      const next=MISSIONS[Math.min(i+1,MISSIONS.length-1)];
      this.settings.mission=next.id;this.save();this.startMission(next.id);});
    click('btnResultFree',()=>{this.setMode('free');this.startFlight('air');});
    click('btnResultMain',()=>this.toMenu());
    $('selDifficulty').addEventListener('change',e=>{
      this.settings.difficulty=e.target.value;this.save();this.renderMissionList();});
    // Controle segmentado de dificuldade (o select oculto continua a fonte).
    for(const [id,val] of [['btnDiffEasy','easy'],['btnDiffNormal','normal'],['btnDiffHard','hard']])
      click(id,()=>{this.settings.difficulty=val;this.save();this.renderMissionList();});
    this.setMode(this.settings.mode||'free');
    // Top-bar + desktop actions. Use pointerdown so mobile taps are reliable.
    // Touch-cluster buttons (CAM/GEAR/BRK) are handled ONLY by Input → this.input.on
    // to avoid double-toggle (click + pointerdown both firing).
    const press=(id,fn)=>{
      const el=$(id);if(!el)return;
      el.addEventListener('pointerdown',e=>{e.preventDefault();fn();});
    };
    press('btnPause',()=>this.action('pause'));
    press('btnCam',()=>this.action('camera'));
    press('btnGear',()=>this.action('gear'));
    press('btnAirbrake',()=>this.action('airbrake'));
    press('btnFull',()=>this.fullscreen());
    // DO NOT re-bind btnTouchCam / btnTouchGear / btnTouchBrake here.
    for(const card of document.querySelectorAll('[data-plane]'))card.addEventListener('click',e=>{this.pickAircraft(card.dataset.plane);e.currentTarget.blur();});
    this.pickAircraft(this.settings.aircraft);
    this.renderPaints();
    const paintSel=$('selPaint');
    if(paintSel)paintSel.addEventListener('change',e=>{
      if(this.progress.paints.includes(e.target.value)){
        this.settings.paint=e.target.value;this.save();
        this.toast('Pintura: '+paintById(e.target.value).name,2);
      }else{this.toast('Pintura bloqueada — '+paintById(e.target.value).unlock,3);
        e.target.value=this.settings.paint;}
      this.renderPaints();
      e.target.blur();
    });
    // Selo de valor ao lado de cada slider (só apresentação).
    const fmtVal=(k,v)=>k==='sensitivity'||k==='shake'?'×'+(+v).toFixed(k==='shake'?1:2)
      :Math.round(+v*100)+'%';
    const badge=(k,v)=>{const b=$('val-'+k);if(b)b.textContent=fmtVal(k,v);};
    for(const el of document.querySelectorAll('[data-set]')){
      const k=el.dataset.set;
      if(el.type==='checkbox')el.checked=!!this.settings[k];else el.value=this.settings[k];
      if(el.type==='range')badge(k,this.settings[k]);
      el.addEventListener('input',()=>{
        this.settings[k]=el.type==='checkbox'?el.checked:el.type==='range'?+el.value:el.value;
        if(el.type==='range')badge(k,this.settings[k]);
        if(k==='reduceFlash')
          document.body.classList.toggle('reduce-flash',!!this.settings.reduceFlash);
        this.applySettings();if(k==='quality'){this.scale=1;this.slow=0;this.particleCap=500;if(this.combat)this.combat.perfCap=5;this.resize();}
      });
    }
  }
  setMode(mode){
    this.settings.mode=mode==='mission'?'mission':'free';this.save();
    $('btnModeFree').setAttribute('aria-pressed',this.settings.mode==='free');
    $('btnModeMission').setAttribute('aria-pressed',this.settings.mode==='mission');
    $('freeBox').hidden=this.settings.mode!=='free';
    $('missionBox').hidden=this.settings.mode!=='mission';
    if(this.settings.mode==='mission')this.renderMissionList();
  }
  renderMissionList(){
    const list=$('missionList');list.innerHTML='';
    const tempo=m=>m.time?'⏱ '+Math.round(m.time/60)+' min':'⏱ sem limite';
    MISSIONS.forEach((m,i)=>{
      const b=document.createElement('button');
      b.className='missionCard';
      const locked=i>=this.progress.unlocked;
      const best=this.progress.best[m.id];
      const grade=this.progress.grades[m.id];
      const nome=m.name.replace(/^\d+\s*·\s*/,'');
      const objetivo=m.type==='patrol'
        ?'Patrulhar '+m.waypoints+' pontos · neutralizar '+m.kills+' hostis'
        :'Neutralizar '+m.kills+' hostis em '+m.waves+' onda'+(m.waves>1?'s':'');
      b.innerHTML=
        '<span class="mNum">'+String(i+1).padStart(2,'0')+'</span>'+
        '<span class="mMain"><span class="mName">'+nome+'</span>'+
        '<span class="mObj">'+(locked?'🔒 Complete a operação anterior para liberar':objetivo)+'</span>'+
        '<span class="mMeta"><span>'+m.waves+' onda'+(m.waves>1?'s':'')+'</span>'+
        '<span>'+tempo(m)+'</span>'+
        (best?'<span class="rec">Recorde '+best+' pts</span>':'')+
        (grade?'<span class="nota">Nota '+grade+'</span>':'')+
        '</span></span>';
      b.disabled=locked;
      b.setAttribute('aria-pressed',this.settings.mission===m.id);
      b.setAttribute('aria-label',m.name+(locked?' (bloqueada)':''));
      b.addEventListener('click',e=>{this.settings.mission=m.id;this.save();this.renderMissionList();e.currentTarget.blur();});
      list.appendChild(b);
    });
    $('selDifficulty').value=this.settings.difficulty||'normal';
    for(const [id,val] of [['btnDiffEasy','easy'],['btnDiffNormal','normal'],['btnDiffHard','hard']]){
      const seg=$(id);if(seg)seg.setAttribute('aria-pressed',this.settings.difficulty===val);
    }
    // Resumo da operação selecionada antes do briefing.
    const m=MISSIONS.find(x=>x.id===this.settings.mission)||MISSIONS[0];
    const ameacas=[...new Set((m.roles||[]).flat())]
      .map(r=>ENEMY_ROLES[r]?ENEMY_ROLES[r].label:r).join(' · ');
    $('missionInfo').innerHTML=
      '<span class="msTitle">'+m.name+'</span> · '+(COMBAT_DIFF[this.settings.difficulty]||COMBAT_DIFF.normal).label+'<br>'+
      (m.briefing||m.desc)+
      '<ul>'+(m.secondary||[]).map(x=>'<li>Secundário: '+x.label+'</li>').join('')+'</ul>'+
      '<b>Ameaças:</b> '+ameacas+' · '+tempo(m)+
      (this.progress.best[m.id]?' · <b>Recorde:</b> '+this.progress.best[m.id]+' pts'+
        (this.progress.grades[m.id]?' · Nota '+this.progress.grades[m.id]:''):'');
    this.renderPilotLine();
  }
  saveProgress(){try{localStorage.setItem('mac-progress-v1',JSON.stringify(this.progress));}catch(_){}}
  renderPilotLine(){
    const el=$('pilotLine');if(!el)return;
    const r=rankOf(this.progress.totalScore);
    const idx=Math.max(0,RANKS.findIndex(x=>x.name===r.name));
    const chev=[0,1,2].map(i=>'<i class="'+(idx>i?'on':'')+'"></i>').join('');
    el.innerHTML=
      '<span class="chev" aria-hidden="true">'+chev+'</span>'+
      '<span class="pcMain"><span class="pcLabel">Patente</span>'+
      '<span class="pcRank" style="display:block">'+r.name+'</span>'+
      '<span class="rankBar" style="display:block"><b style="width:'+Math.round(r.frac*100)+'%"></b></span>'+
      '<span class="pcSub">'+(r.next?'Faltam '+r.toNext+' pts para '+r.next:'Patente máxima da esquadrilha')+
      ' · Abates: '+this.progress.stats.kills+'</span></span>'+
      '<span class="pcPts"><b>'+this.progress.totalScore+'</b><span>PONTOS</span></span>';
  }
  renderPaints(){
    const sel=$('selPaint');if(!sel)return;
    sel.innerHTML='';
    for(const pt of PAINTS){
      const o=document.createElement('option');
      o.value=pt.id;
      o.textContent=pt.name+(this.progress.paints.includes(pt.id)?'':' 🔒');
      sel.appendChild(o);
    }
    sel.value=this.progress.paints.includes(this.settings.paint)?this.settings.paint:'padrao';
    this.settings.paint=sel.value;
    // Chips visuais com amostra de cor (o select oculto segue como fonte).
    const box=$('paintChips');if(!box)return;
    box.innerHTML='';
    const base=[118,128,140];
    for(const pt of PAINTS){
      const unlocked=this.progress.paints.includes(pt.id);
      const rgb=base.map((v,i)=>Math.max(0,Math.min(255,Math.round(v*pt.tint[i])))).join(',');
      const chip=document.createElement('button');
      chip.className='paintChip'+(unlocked?'':' locked');
      chip.setAttribute('aria-pressed',this.settings.paint===pt.id);
      chip.setAttribute('aria-label','Pintura '+pt.name+(unlocked?'':' (bloqueada: '+pt.unlock+')'));
      chip.innerHTML='<span class="sw" style="background:rgb('+rgb+')"></span>'+pt.name+
        (unlocked?'':' <span class="lock">🔒</span>');
      chip.addEventListener('click',e=>{
        if(unlocked){
          this.settings.paint=pt.id;this.save();this.renderPaints();
          this.toast('Pintura: '+pt.name,2);
        }else this.toast('Pintura bloqueada — '+pt.unlock,3);
        e.currentTarget.blur();
      });
      box.appendChild(chip);
    }
  }
  openBriefing(id){
    const m=MISSIONS.find(x=>x.id===id)||MISSIONS[0];
    const idx=MISSIONS.indexOf(m);
    if(idx>=this.progress.unlocked){this.toast('Missão bloqueada — complete a anterior',2.5);return;}
    this.settings.mission=m.id;this.save();
    const diff=COMBAT_DIFF[this.settings.difficulty];
    const d=this.def();
    const sec=(m.secondary||[]).map(x=>'<li>'+x.label+'</li>').join('');
    const roles=[...new Set((m.roles||[]).flat())].map(r=>{
      const role=ENEMY_ROLES[r];
      return '<li><b>'+(role?role.label:r)+'</b>'+(role?' — '+role.desc:'')+'</li>';
    }).join('');
    const tempoTxt=m.time?'Tempo limite de '+Math.floor(m.time/60)+' min':'Sem tempo limite';
    const parTxt=m.par?'Tempo de referência p/ nota: '+
      Math.floor(m.par/60)+' min'+(m.par%60?' '+(m.par%60)+' s':''):'';
    $('briefingTitle').textContent=m.name;
    $('briefingBody').innerHTML=
      '<div class="metaChips">'+
      '<span class="metaChip amber">DIFICULDADE <b>'+diff.label+'</b></span>'+
      '<span class="metaChip">AERONAVE <b>'+d.name+'</b></span>'+
      '<span class="metaChip">ONDAS <b>'+m.waves+'</b></span>'+
      '<span class="metaChip">HOSTIS <b>'+m.kills+'</b></span>'+
      '<span class="metaChip">'+(m.time?'TEMPO <b>'+Math.floor(m.time/60)+' MIN</b>':'TEMPO <b>LIVRE</b>')+'</span>'+
      (this.progress.best[m.id]
        ?'<span class="metaChip">RECORDE <b>'+this.progress.best[m.id]+' PTS</b>'+
          (this.progress.grades[m.id]?' · NOTA <b>'+this.progress.grades[m.id]+'</b>':'')+'</span>'
        :'<span class="metaChip">SEM RECORDE AINDA</span>')+
      '</div>'+
      '<p class="briefLead">'+m.briefing+'</p>'+
      '<div class="secGrid">'+
      '<div class="secBlock amber"><h3>Objetivo principal</h3>'+
      '<b>neutralizar '+m.kills+' hostis</b>'+
      (m.type==='patrol'?' e passar pelos '+m.waypoints+' pontos de patrulha':'')+
      ' em '+m.waves+' onda'+(m.waves>1?'s':'')+'.</div>'+
      '<div class="secBlock"><h3>Objetivos secundários</h3>'+
      '<ul>'+sec+'</ul><span>Melhoram a nota final, sem reprovar a missão.</span></div>'+
      '<div class="secBlock danger"><h3>Hostis esperados</h3><ul>'+roles+'</ul></div>'+
      '<div class="secBlock"><h3>Condições</h3>'+
      tempoTxt+'.<br>'+(parTxt?parTxt+'.<br>':'')+
      '<b>Derrota:</b> '+(m.time?'tempo esgotado ou ':'')+'aeronave perdida.</div>'+
      '<div class="secBlock span2"><h3>Recursos a bordo · '+d.name+'</h3>'+
      '<div class="resGrid" style="margin-top:2px">'+
      '<div class="resTile"><b>CANHÃO</b><span>com calor · F</span></div>'+
      '<div class="resTile"><b>4 MÍSSEIS</b><span>reposição a cada 45 s</span></div>'+
      '<div class="resTile"><b>'+(d.flares||24)+' sinalizadores</b><span>tecla J · despistar míssil</span></div>'+
      '<div class="resTile"><b>TRAVA 1,15 s</b><span>no cone do alvo</span></div>'+
      '</div></div>'+
      '</div>';
    this.sound.start();if(this.sound.ui)this.sound.ui();
    this.show('briefing');
  }
  openPilot(){
    const p=this.progress,st=p.stats,r=rankOf(p.totalScore);
    const acc=st.shots?Math.round(100*st.cannonHits/st.shots):0;
    const mins=Math.round(st.flightSeconds/60);
    const tempoVoo=mins>=60?Math.floor(mins/60)+'h '+(mins%60)+'min':mins+' min';
    const idx=Math.max(0,RANKS.findIndex(x=>x.name===r.name));
    const chev=[0,1,2].map(i=>'<i class="'+(idx>i?'on':'')+'"></i>').join('');
    const gotCount=ACHIEVEMENTS.filter(a=>p.achievements[a.id]).length;
    const ach=ACHIEVEMENTS.map(a=>{
      const got=!!p.achievements[a.id];
      return '<div class="ach'+(got?'':' locked')+'"><span class="medal">'+(got?'🏅':'🔒')+'</span>'+
        '<span><b>'+a.name+'</b>'+a.desc+'</span></div>';
    }).join('');
    const hist=p.history.slice(-8).reverse().map(h=>{
      const m=MISSIONS.find(x=>x.id===h.mission);
      return '<li><span class="hRes '+(h.win?'win':'lose')+'">'+(h.win?'VITÓRIA':'DERROTA')+'</span>'+
        '<span class="hName">'+(m?m.name:h.mission)+'</span>'+
        '<span class="hMeta">'+h.score+' pts'+(h.grade?' · Nota '+h.grade:'')+
        ' · '+h.kills+' abates</span></li>';
    }).join('');
    const base=[118,128,140];
    const paints=PAINTS.map(pt=>{
      const unlocked=p.paints.includes(pt.id);
      const rgb=base.map((v,i)=>Math.max(0,Math.min(255,Math.round(v*pt.tint[i])))).join(',');
      return '<span class="paintChip'+(unlocked?'':' locked')+'" style="cursor:default">'+
        '<span class="sw" style="background:rgb('+rgb+')"></span>'+pt.name+
        (unlocked?'':' <span class="lock">🔒</span>')+'</span>';
    }).join('');
    const tile=(v,label,hero)=>'<div class="metric'+(hero?' hero':'')+'"><b>'+v+'</b><span>'+label+'</span></div>';
    $('pilotBody').innerHTML=
      '<div class="pilotCard" style="margin-top:13px">'+
      '<span class="chev" aria-hidden="true">'+chev+'</span>'+
      '<span class="pcMain"><span class="pcLabel">Patente atual</span>'+
      '<span class="pcRank" style="display:block">'+r.name+'</span>'+
      '<span class="rankBar" style="display:block"><b style="width:'+Math.round(r.frac*100)+'%"></b></span>'+
      '<span class="pcSub">'+(r.next?'Faltam '+r.toNext+' pts para '+r.next+
        ' ('+Math.round(r.frac*100)+'% do caminho)':'Patente máxima da esquadrilha')+'</span></span>'+
      '<span class="pcPts"><b>'+p.totalScore+'</b><span>PONTOS</span></span></div>'+
      '<div class="metricGrid">'+
      tile(st.missionsWon+'/'+st.missionsFlown,'Missões vencidas',true)+
      tile(st.kills,'Abates')+
      tile(acc+'%','Precisão do canhão')+
      tile(tempoVoo,'Tempo de voo')+
      tile(st.flights,'Voos')+
      tile(st.neutralized,'Neutralizados')+
      tile(st.missilesFired,'Mísseis lançados')+
      tile(st.flaresEffective,'Sinalizadores eficazes')+
      tile(st.smoothLandings,'Pousos suaves')+
      tile(st.bestStreak,'Melhor sequência')+
      tile(p.unlocked+'/'+MISSIONS.length,'Operações liberadas')+
      tile(gotCount+'/'+ACHIEVEMENTS.length,'Conquistas')+
      '</div>'+
      '<p class="ctxLine">Precisão do canhão: '+acc+'% ('+st.cannonHits+'/'+st.shots+')'+
      ' · Pousos: '+st.landings+'</p>'+
      '<p class="secLabel">Conquistas <span class="hint">'+gotCount+' de '+ACHIEVEMENTS.length+'</span></p>'+
      '<div class="achGrid">'+ach+'</div>'+
      '<p class="secLabel">Pinturas da esquadrilha</p>'+
      '<div class="paintChips">'+paints+'</div>'+
      '<p class="secLabel">Últimas missões</p>'+
      (hist?'<ul class="histList">'+hist+'</ul>'
        :'<p class="ctxLine">Nenhuma missão registrada ainda. A campanha espera por você, piloto.</p>');
    this.sound.start();if(this.sound.ui)this.sound.ui();
    this.show('pilot');
  }
  pickAircraft(k){
    if(!AIRCRAFT[k])k='kestrel';
    this.settings.aircraft=k;this.save();
    // Cards comparativos: nome, papel, descrição, barras e recursos de cada
    // aeronave, sempre a partir dos dados reais de AIRCRAFT.
    for(const c of document.querySelectorAll('[data-plane]')){
      const def=AIRCRAFT[c.dataset.plane];if(!def)continue;
      c.setAttribute('aria-pressed',c.dataset.plane===k);
      c.setAttribute('aria-label',def.name+' — '+def.role);
      c.innerHTML=
        '<span class="planeName">'+def.name+'</span>'+
        '<span class="planeRole">'+def.role+'</span>'+
        '<span class="planeDesc">'+def.blurb+'</span>'+
        Object.entries(def.stats).map(([n,v])=>
          '<span class="stat"><span>'+n+'</span><i><b style="width:'+v+'%"></b></i><em>'+v+'</em></span>').join('')+
        '<span class="planeMeta">'+(def.engines>1?'2 motores':'1 motor')+
        ' · '+(def.flares||24)+' sinalizadores · 4 mísseis</span>';
    }
    const d=AIRCRAFT[k];
    $('planeInfo').innerHTML='<b>'+d.name+'</b> pronta no pátio — '+d.blurb;
    $('planeStats').innerHTML=
      '<div class="resTile"><b>'+(d.engines>1?'BIMOTOR':'MONOMOTOR')+'</b><span>propulsão</span></div>'+
      '<div class="resTile"><b>CANHÃO</b><span>com calor · F</span></div>'+
      '<div class="resTile"><b>4 MÍSSEIS</b><span>trava de 1,15 s</span></div>'+
      '<div class="resTile"><b>'+(d.flares||24)+' SINALIZ.</b><span>contramedidas · J</span></div>';
    this.flight=new Flight(d,this.world,this.settings);this.input.setThrottle(0);
  }
  openPanel(n){this.show(n);}
  fullscreen(){
    try{
      if(document.fullscreenElement){document.exitFullscreen().catch(()=>{});return;}
      const p=document.documentElement.requestFullscreen&&document.documentElement.requestFullscreen();
      if(!p){this.toast('Tela cheia indisponível aqui');return;}
      p.then(()=>{try{screen.orientation.lock('landscape').catch(()=>{});}catch(_){}}).catch(()=>this.toast('Tela cheia indisponível aqui'));
    }catch(_){this.toast('Tela cheia indisponível aqui');}
  }
  startMission(id){
    const idx=MISSIONS.findIndex(m=>m.id===id);
    if(idx<0){this.toast('Missão desconhecida',2.5);return;}
    if(idx>=this.progress.unlocked){this.toast('Missão bloqueada — complete a anterior',2.5);return;}
    this.settings.mission=id;this.settings.mode='mission';this.save();
    this.startFlight('air',id);
  }
  startTutorial(){
    this.tutorial=true;
    this.startFlight('air');
    this.toast('TREINO GUIADO: siga os objetivos no canto da tela.',5);
  }
  startFlight(where,missionId){
    if(!missionId&&where!=='air')this.tutorial=false;
    this._sortieRecorded=false;this._flightSeconds=0;
    this.combat.flareMax=this.def().flares||24;
    this.settings.start=where;this.save();
    this.flight=new Flight(this.def(),this.world,this.settings);this.flight.reset(where);
    if(missionId){
      // Combat starts airborne, already at fighting speed/altitude.
      this.flight.pos=[0,1500,2600];this.flight.vel=[0,0,-195];
      this.flight.q=Q.euler(0,0,0);this.flight.throttle=0.8;
      this.flight.prev={pos:this.flight.pos.slice(),q:this.flight.q.slice()};
      this.combat.startMission(missionId,this.settings.difficulty,this.flight);
    }else this.combat.startFree();
    this.missileQueued=false;this.flareQueued=false;this.resultTimer=0;
    // Shell-side per-run state: assist smoothing, particle emitters, camera
    // lag and warning beeps must not leak from the previous flight.
    this.assist.reset();this.emitAcc={};this.smokeAcc=0;this.contrailTick=false;
    this.camVel=null;this._prevIas=undefined;
    if(this.sound){this.sound._prevRpm=null;this.sound.resetWarnings();}
    this.scale=1;this.slow=0;this.particleCap=500;if(this.combat)this.combat.perfCap=5;this.resize();
    this.input.release();this.input.setThrottle(missionId?0.8:where==='air'?0.7:0);
    this.input.look.yaw=this.input.look.pitch=0;this.input.look.zoom=1;
    this.particles=[];this.debris=[];this.state='flying';this.crashTimer=0;this.blend=1;this.from=null;this.acc=0;this.cineSpot=null;
    this.chaseQ=this.flight.q.slice();
    this.objectives=this.tutorial?[
      {t:'Acelere a 100% e use o TURBO',done:false,test:f=>f.throttle>0.95},
      {t:'Curve inclinado a 45°',done:false,test:f=>Math.abs(Q.toEuler(f.q).phi)>42*DEG},
      {t:'Suba acima de 5.000 ft',done:false,test:f=>f.pos[1]*3.281>5000},
      {t:'Desça e baixe o trem de pouso (G)',done:false,test:f=>f.gearDown&&f.ias<170},
      {t:'Pouse na pista e pare (freio B / RODA)',done:false,
       test:f=>f.onGround&&f.tas<1&&f.lastLanding&&f.lastLanding.paved&&this.world.onRunway(f.pos[0],f.pos[2])}
    ]:[
      {t:'Decole',done:where==='air',test:f=>!f.onGround&&f.pos[1]>WORLD.fieldY+20},
      {t:'Recolha o trem de pouso',done:where==='air',test:f=>!f.onGround&&!f.gearDown},
      {t:'Suba acima de 5.000 ft',done:false,test:f=>f.pos[1]*3.281>5000},
      {t:'Faça uma curva inclinada de 60°',done:false,test:f=>!f.onGround&&Math.abs(Q.toEuler(f.q).phi)>58*DEG},
      {t:'Pouse e pare na pista',done:false,test:(f,o)=>o.slice(0,1)[0].done&&f.onGround&&f.tas<1&&f.lastLanding&&f.lastLanding.paved&&this.world.onRunway(f.pos[0],f.pos[2])}];
    this.renderMission();
    this.sound.start();this.show(null);
    this.toast(missionId?this.combat.mission.name+' — '+this.combat.objectiveText():
      where==='air'?'Início no ar: 3 NM ao sul da pista, rumo norte':'Decolagem liberada. Acelerador a 100%, puxe a 150 kt.',6);
    if(document.activeElement)document.activeElement.blur();
  }
  renderMission(){
    if(this.combat.mission){
      $('mission').textContent=this.combat.mission.name+'\n'+this.combat.objectiveText()+
        ' · '+this.combat.score+' pts';
      return;
    }
    const next=this.objectives.find(o=>!o.done);
    $('mission').textContent=next?`${this.objectives.filter(o=>o.done).length+1}/${this.objectives.length}  ${next.t}`:'Objetivos concluídos. Voo livre.';
  }
  recordFreeSortie(tutorialDone){
    if(this._sortieRecorded)return;
    this._sortieRecorded=true;
    const res=recordSortie(this.progress,{
      mission:null,win:false,score:0,kills:0,neutralized:0,shots:0,
      cannonHits:0,missiles:0,time:this._flightSeconds||0,
      aircraft:this.settings.aircraft,difficulty:this.settings.difficulty,
      tutorial:!!tutorialDone,died:this.flight.crashed},MISSIONS.map(m=>m.id));
    this.saveProgress();this.renderPilotLine();
    for(const a of res.newAchievements)this.toast('Conquista: '+a.name,4);
  }
  pause(){if(this.state!=='flying')return;this.state='paused';this.missileQueued=false;this.input.release();this.show('pause');}
  resume(){this.state='flying';this.last=performance.now();this.acc=0;this.sound.start();this.show(null);if(document.activeElement)document.activeElement.blur();}
  toMenu(){
    if(!this.combat.mission&&this.state!=='menu')this.recordFreeSortie(false);
    this.tutorial=false;
    this.state='menu';this.input.release();this.combat.startFree();
    this.missileQueued=false;this.resultTimer=0;this.crashTimer=0;this.toastTimer=0;
    $('toast').classList.remove('show');
    this.assist.reset();this.emitAcc={};this.smokeAcc=0;this.contrailTick=false;
    this.camVel=null;this._prevIas=undefined;this.cineSpot=null;this.acc=0;
    this.pickAircraft(this.settings.aircraft);this.particles=[];this.debris=[];
    this.setMode(this.settings.mode||'free');this.show('menu');
  }
  action(a){
    const f=this.flight;
    if(a==='pause'){if(this.state==='flying')this.pause();else if(this.state==='paused')this.resume();return;}
    if(this.state!=='flying')return;
    if(a==='camera'){
      this.from={off:this.cam.off.slice(),q:this.cam.q.slice(),fov:this.cam.fov};this.blend=0;
      this.camMode=(this.camMode+1)%3;this.input.look.yaw=this.input.look.pitch=0;this.cineSpot=null;
      this.toast(['Câmera: cockpit','Câmera: perseguição','Câmera: cinema'][this.camMode],1.5);
    }else if(a==='gear')f.toggleGear();
    else if(a==='airbrake')f.airbrake=!f.airbrake;
    else if(a==='recenter'){this.input.look.yaw=this.input.look.pitch=0;this.input.look.zoom=1;}
    else if(a==='help'){this.pause();this.show('controls');}
    else if(a==='secondary')this.missileQueued=true;
    else if(a==='flare')this.flareQueued=true;
    else if(a==='target'){
      const e=this.combat.cycleTarget(f);
      if(e)this.toast('Alvo: '+(e.type==='vanta'?'AV-31':'AV-16')+' · '+
        Math.round(V.len(V.sub(e.flight.pos,f.pos))/100)/10+' km',1.6);
    }
  }
  /** Particle burst helper honouring the stage A budget categories. */
  burst(pos,count,col,speed,life,size,cat,prio,up){
    for(let i=0;i<count;i++){
      const a=Math.random()*Math.PI*2,b=Math.random()*Math.PI-Math.PI/2;
      const v=[Math.cos(a)*Math.cos(b),Math.sin(b)+(up||0),Math.sin(a)*Math.cos(b)];
      this.particles.push(obtainParticle(cat||'damage',prio==null?2:prio,pos.slice(),
        V.mul(v,speed*(0.35+Math.random()*0.85)),
        life*(0.5+Math.random()*0.8),size,size*1.6,col));
    }
    enforceParticleBudget(this.particles,this.particleCap);
  }
  explosionFx(pos,big){
    this.burst(pos,big?54:24,[1,0.5,0.1,0.95],big?46:30,big?1.1:0.7,big?2.4:1.4,'damage',2,0.25);
    this.burst(pos,big?26:12,[0.12,0.12,0.13,0.62],big?20:13,3.2,2.2,'damage',1,0.7);
    this.burst(pos,big?22:10,[1,0.85,0.35,0.95],big?70:48,0.45,0.3,'damage',2,0);
    const d=V.len(V.sub(pos,this.flight.pos));
    if(this.sound.explosion)this.sound.explosion(clamp(1.15-d/2600,0.08,1));
    if(d<420)this.flash();
  }
  handleCombatEvents(){
    for(const ev of this.combat.events.splice(0)){
      const d=ev.data||{};
      if(ev.type==='shot'){
        if(this.sound.cannon){
          const dist=d.owner==='player'?0:V.len(V.sub(d.owner.flight.pos,this.flight.pos));
          this.sound.cannon(d.owner!=='player',clamp(1.2-dist/2400,0.05,1));
        }
      }else if(ev.type==='missileLaunch'){
        if(this.sound.missile)this.sound.missile();
        this.toast(d.owner==='player'?'Míssil lançado!':'Míssil inimigo lançado!',2);
      }else if(ev.type==='missileDenied'){
        this.toast(d.reason==='ammo'?'Sem mísseis':d.reason==='lock'?
          'Trave o alvo antes de lançar':d.reason==='pool'?'Lançador ocupado':'Aguarde o lançador',1.6);
        this.sound.beep(220,0.08,0.4,'square');
      }else if(ev.type==='poolFull'){
        this.toast('Canhão saturado — aguarde um instante',1.6);
      }else if(ev.type==='lock'){
        if(this.sound.lockTone)this.sound.lockTone(true);
        this.toast('ALVO TRAVADO — MÍSSIL/T para lançar',1.8);
      }else if(ev.type==='lockLost'){if(this.sound.lockTone)this.sound.lockTone(false);}
      else if(ev.type==='impact'){
        this.burst(d.pos,9,[1,0.72,0.25,0.95],34,0.45,0.34,'damage',2);
        if(d.enemy&&this.sound.hitMarker)this.sound.hitMarker();
      }else if(ev.type==='enemyHit'){
        if(d.amount>0.12)this.toast('Impacto: '+DAMAGE_LABEL[d.zone],1.4);
      }else if(ev.type==='playerHit'){
        this.flash();this.sound.thump(0.95);this.flight.shake=Math.min(1.4,this.flight.shake+0.4);
        this.vibrate(35);
        this.toast('Atingido: '+DAMAGE_LABEL[d.zone],2);
      }else if(ev.type==='explosion'){
        this.explosionFx(d.pos,!!d.final);
      }else if(ev.type==='missileTrail'){
        const m=d.missile;
        this.particles.push(obtainParticle('damage',0,m.pos.slice(),
          V.mul(m.vel,0.1),1.15,0.68,2.1,[0.92,0.94,0.96,0.5]));
        enforceParticleBudget(this.particles,this.particleCap);
      }else if(ev.type==='kill'){
        this.explosionFx(d.enemy.flight.pos,true);
        if(V.len(V.sub(d.enemy.flight.pos,this.flight.pos))<900)
          this.flight.shake=Math.min(1.2,this.flight.shake+0.22);
        this.toast(d.score>0?`ABATE CONFIRMADO +${d.score}`:'Hostil neutralizado',3);
        if(this.sound.objective)this.sound.objective();
        this.renderMission();
      }else if(ev.type==='wave'){
        this.toast('Onda '+d.wave+': '+d.count+' hostis a caminho',3);
      }else if(ev.type==='waypoint'){
        this.toast('Ponto de patrulha '+d.idx+'/'+d.total+' +300',2.5);
        if(this.sound.objective)this.sound.objective();this.renderMission();
      }else if(ev.type==='resupply'){this.toast('Míssil reposto',1.6);}
      else if(ev.type==='enemyRetreated'){this.toast('Hostil danificado recuou',2.5);}
      else if(ev.type==='enemyEvent'){
        const e=d.event;
        if(e.type==='detach'){
          this.spawnDebris(e.data.piece,d.enemy.flight,this.modelFor(d.enemy.type),d.enemy.type);
          if(this.sound.tear)this.sound.tear();
        }
      }else if(ev.type==='radio'){
        this.toast(d.text,4);
        if(this.sound.radio)this.sound.radio();
      }else if(ev.type==='flare'){
        if(this.sound.flare)this.sound.flare();
        this.burst(d.pos,10,[1,0.8,0.35,0.95],16,0.9,0.5,'damage',2,-0.4);
        this.toast(d.decoyed?'Sinalizador lançado — míssil enganado!':
          'Sinalizador lançado ('+d.left+' restantes)',1.8);
      }else if(ev.type==='flareEffective'){
        this.toast('Míssil despistado pelos sinalizadores',2.5);
        if(this.sound.objective)this.sound.objective();
      }else if(ev.type==='flareDenied'){
        this.toast('Sem sinalizadores',1.8);this.sound.beep(220,0.08,0.4,'square');
      }else if(ev.type==='missionEnd'){
        this.resultTimer=2.2; // recording happens once, in showResult
      }
    }
  }
  showResult(){
    const c=this.combat,sum=c.summary(),win=sum.win;
    this.state='result';this.input.release();
    const idx=MISSIONS.findIndex(m=>m.id===c.mission.id);
    let res={newAchievements:[],unlockedPaint:null,grade:''};
    if(!this._sortieRecorded){
      this._sortieRecorded=true;
      res=recordSortie(this.progress,{
        mission:c.mission.id,missionIndex:idx,win,score:sum.score,
        kills:sum.kills,neutralized:sum.neutralized,shots:sum.shots,
        cannonHits:sum.cannonHits,accuracy:sum.accuracy,missiles:sum.missiles,
        time:sum.time,integrity:sum.integrity,parTime:sum.parTime,
        secondaryDone:sum.secondaryDone,secondaryTotal:sum.secondaryTotal,
        aircraft:this.settings.aircraft,difficulty:c.difficulty,
        died:this.flight.crashed},MISSIONS.map(m=>m.id));
      this.progress.stats.flaresUsed+=sum.flaresUsed;
      this.progress.stats.flaresEffective+=sum.flaresEffective;
      this.saveProgress();this.renderPaints();this.renderPilotLine();
    }
    // Segunda chamada (idempotente) reaproveita nota/conquistas já registradas
    // desta mesma missão (chave evita vazar recompensa de outra operação).
    const resKey=c.mission.id+'|'+sum.score+'|'+Math.round(sum.time*10);
    if(res.grade||res.newAchievements.length||res.unlockedPaint)
      this._lastResult={key:resKey,res};
    else if(this._lastResult&&this._lastResult.key===resKey)res=this._lastResult.res;
    $('resultTitle').textContent=win?'MISSÃO CUMPRIDA':'MISSÃO FALHOU';
    $('resultTitle').style.color=win?'var(--ok)':'var(--danger)';
    const acc=Math.round(sum.accuracy*100);
    const tempo=Math.floor(sum.time/60)+':'+String(Math.floor(sum.time%60)).padStart(2,'0');
    const r=rankOf(this.progress.totalScore);
    const secItems=(sum.secondary||[]).map(x=>
      '<li class="'+(x.state==='done'?'done':'pending')+'">'+x.label+'</li>').join('');
    const achLines=res.newAchievements.map(a=>
      '<li class="done">🏅 Conquista nova: <b>'+a.name+'</b> — '+a.desc+'</li>').join('');
    const tile=(v,label,hero)=>'<div class="metric'+(hero?' hero':'')+'"><b>'+v+'</b><span>'+label+'</span></div>';
    $('resultBody').innerHTML=
      '<div class="gradeRow">'+
      '<div class="gradeTile'+(win?'':' fail')+'"><span class="gLetter">'+(win?(res.grade||'—'):'✕')+'</span>'+
      '<span class="gLabel">'+(win?'NOTA FINAL':'SEM NOTA')+'</span></div>'+
      '<div class="gradeSide">'+
      '<span><b>'+c.mission.name+'</b> · '+COMBAT_DIFF[c.difficulty].label+
      (win?' · <b>Nota '+res.grade+'</b>':'')+'</span>'+
      (sum.reason?'<span>'+sum.reason+'</span>':'')+
      '<span>Patente <b>'+r.name+'</b> · '+this.progress.totalScore+' pts'+
      (r.next?' · faltam '+r.toNext+' para '+r.next:' · patente máxima')+'</span>'+
      '<span class="rankBar"><b style="width:'+Math.round(r.frac*100)+'%"></b></span>'+
      '</div></div>'+
      '<div class="metricGrid">'+
      tile(sum.score,'Pontuação',true)+
      tile((sum.kills+(sum.neutralized||0))+'/'+c.mission.kills,'Neutralizados')+
      tile(sum.kills,'Abates')+
      tile(acc+'%','Precisão do canhão')+
      tile(tempo,'Tempo de missão')+
      tile(Math.round(sum.integrity*100)+'%','Integridade mínima')+
      tile(sum.bestStreak,'Melhor sequência')+
      tile(sum.missiles,'Mísseis lançados')+
      '</div>'+
      '<p class="ctxLine">Precisão do canhão: '+acc+'% ('+sum.cannonHits+'/'+sum.shots+')'+
      ' · Sinalizadores eficazes: '+(sum.flaresEffective||0)+'</p>'+
      (secItems?'<div class="secBlock" style="margin-top:11px"><h3>Objetivos secundários · '+
        sum.secondaryDone+'/'+sum.secondaryTotal+'</h3><ul>'+secItems+'</ul></div>':'')+
      (achLines||res.unlockedPaint
        ?'<div class="secBlock amber" style="margin-top:10px"><h3>Recompensas</h3><ul>'+achLines+
          (res.unlockedPaint?'<li class="done">🎨 Nova pintura desbloqueada: <b>'+
            res.unlockedPaint.name+'</b></li>':'')+'</ul></div>':'');
    $('btnNextMission').hidden=!win||idx>=MISSIONS.length-1;
    this.show('result');
  }
  vibrate(ms){
    const v=this.settings.vibration;
    if(v==='off'||!navigator.vibrate)return;
    try{navigator.vibrate(v==='strong'?ms*2:ms);}catch(_){}
  }
  toast(msg,secs=3){
    const t=$('toast');t.textContent=msg;
    t.classList.remove('show');void t.offsetWidth;t.classList.add('show');
    this.toastTimer=secs;
  }
  // ---------- simulation ----------
  warnings(f){
    const g=this.world.height(f.pos[0],f.pos[2]),agl=f.pos[1]-Math.max(0,g);
    const ahead=Math.max(this.world.height(f.pos[0]+f.vel[0]*5,f.pos[2]+f.vel[2]*5),0);
    const landing=f.gearDown&&f.vs>-12;
    const pull=!f.onGround&&!landing&&f.airTime>3&&((f.vs<-12&&agl/-f.vs<6)||f.pos[1]+f.vs*5<ahead+20);
    return {stall:f.stalled&&!f.onGround,pull,gear:!f.onGround&&!f.gearDown&&agl<180&&f.ias<105&&f.vs<-1};
  }
  handleEvents(){
    const f=this.flight;
    for(const ev of f.events.splice(0)){
      if(ev.type==='damage'){
        if(ev.data.amount>0.03){this.sound.thump(ev.data.amount*2);this.toast(`${ev.data.why}: ${DAMAGE_LABEL[ev.data.part]} danificado`);this.flash();}
      }else if(ev.type==='damageState'){
        // Classification only: announce a zone reaching critical/failed once.
        if(!f.crashed&&(ev.data.to==='critical'||ev.data.to==='failed')){
          this.toast(`${DAMAGE_LABEL[ev.data.part]} ${DAMAGE_STATE_LABEL[ev.data.to]}`);
          if(this.sound.damageCaution)this.sound.damageCaution(ev.data.to==='failed');
        }
      }else if(ev.type==='detach'){
        this.spawnDebris(ev.data.piece);
        if(this.sound.tear)this.sound.tear();
        this.toast(`${DAMAGE_LABEL[ev.data.zone]} se soltou`);this.flash();
      }else if(ev.type==='fire'){
        if(ev.data.on){this.toast(`FOGO: ${DAMAGE_LABEL[ev.data.zone]}`);this.flash();
          if(this.sound.fireAlarm)this.sound.fireAlarm();}
        else this.toast(`Fogo apagado: ${DAMAGE_LABEL[ev.data.zone]}`);
      }else if(ev.type==='crash'){this.sound.thump(1.4);this.flash();this.crashTimer=1.8;this.camMode=1;this.blend=1;}
      else if(ev.type==='touchdown'){this.sound.thump(0.25+ev.data.sink*0.1);
        if(this.sound.chirp)this.sound.chirp();
        this.progress.stats.landings++;
        if(ev.data.rating==='Suave')this.progress.stats.smoothLandings++;
        if(integrityOf(f)<0.45)this._landedCritical=true;
        this.saveProgress();this.toast(`Toque: ${ev.data.rating} (${Math.round(ev.data.sink*196.85)} ft/min)`,5);}
      else if(ev.type==='gear'){if(this.sound.gearClunk)this.sound.gearClunk();else this.sound.thump(0.3);this.toast(ev.data?'Trem baixado':'Trem recolhido',1.5);}
      else if(ev.type==='msg'){this.toast(ev.data);if(ev.data.indexOf('reparada')>=0)this.debris=[];}
    }
  }
  flash(){const e=$('flash');e.classList.remove('go');void e.offsetWidth;e.classList.add('go');}
  /** Spawn tumbling debris for a separated piece (twin rudders = two). */
  spawnDebris(piece,flight,model,modelKey){
    const f=flight||this.flight;model=model||this.model();
    for(const part of model.parts){
      if(pieceOfPart(part.name)!==piece)continue;
      const center=part.center||part.pivot;
      const side=center[0]<0?-1:1;
      this.debris.push({part,modelKey:modelKey||this.settings.aircraft,center:center.slice(),
        pos:V.add(f.pos,Q.rot(f.q,center)),
        vel:V.add(f.vel,Q.rot(f.q,[side*3.5,1.5,3])),
        q:f.q.slice(),axis:V.norm([side*0.6,0.35,side*0.72]),
        rate:2.2+piece.length*0.23,life:16,zone:part.zone});
    }
    if(this.debris.length>14)this.debris.splice(0,this.debris.length-14);
    // Spark burst at the separation point.
    const at=V.add(f.pos,Q.rot(f.q,[piece.endsWith('L')?-4:piece.endsWith('R')?4:0,0.3,3]));
    for(let i=0;i<10;i++)this.particles.push(obtainParticle('damage',2,at.slice(),
      V.add(f.vel,[(Math.random()-0.5)*14,(Math.random()-0.5)*10,Math.random()*10]),
      0.5,0.22,-0.1,[1,0.62,0.15,0.95]));
    enforceParticleBudget(this.particles,this.particleCap);
  }
  /** Simple debris physics: fluttering fall, drag, one ground bounce. */
  updateDebris(dt){
    if(!this.debris.length)return;
    for(const d of this.debris){
      d.life-=dt;
      const ground=Math.max(0,this.world.height(d.pos[0],d.pos[2]));
      const airborne=d.pos[1]>ground+0.35;
      if(airborne){
        d.vel[1]-=9.81*0.55*dt;                       // light structure flutters down
        const drag=Math.exp(-dt*0.4);
        d.vel[0]*=drag;d.vel[2]*=drag;
        d.vel[0]+=Math.sin(this.time*3.1+d.rate*7)*dt*2.2;
        d.q=Q.norm(Q.mul(Q.axis(d.axis,d.rate*dt),d.q));
      }else{
        d.pos[1]=ground+0.35;
        if(Math.abs(d.vel[1])>2.5)d.vel[1]*=-0.25;else d.vel[1]=0;
        const fr=Math.exp(-dt*2.4);d.vel[0]*=fr;d.vel[2]*=fr;d.rate*=fr;
        d.life-=dt*0.7;
      }
      d.pos=V.add(d.pos,V.mul(d.vel,dt));
    }
    this.debris=this.debris.filter(d=>d.life>0&&V.len(V.sub(d.pos,this.flight.pos))<3500);
  }
  simulate(dt){
    const raw=this.input.read(dt);
    // Temporary boost: push throttle and mark afterburner-like spool target
    if(raw.boost)raw.throttle=Math.max(raw.throttle,1);
    const input=this.assist.process(raw,this.flight,dt);
    const f=this.flight;
    f.boosting=!!raw.boost;
    this.acc+=dt;
    let n=0;
    while(this.acc>=PHYS.dt&&n++<30){f.step(PHYS.dt,input);this.acc-=PHYS.dt;}
    this.handleEvents();
    this.combat.update(dt,f,{fire:!!raw.fire,missilePressed:this.missileQueued,flarePressed:this.flareQueued});
    this.missileQueued=false;this.flareQueued=false;
    this._flightSeconds=(this._flightSeconds||0)+dt;
    this.handleCombatEvents();
    if(this.combat.mission){
      // DOM write only when the text actually changes (Android budget).
      const mt=this.combat.mission.name+'\n'+this.combat.objectiveText()+' · '+this.combat.score+' pts';
      if(mt!==this._missionText){this._missionText=mt;$('mission').textContent=mt;}
    }
    if(this.resultTimer>0){
      this.resultTimer-=dt;
      if(this.resultTimer<=0){this.showResult();return;}
    }
    let changed=false;
    if(!this.combat.mission){ // free-flight objectives, strictly in order
      const o=this.objectives.find(x=>!x.done);
      if(o&&!f.crashed&&o.test(f,this.objectives)){
        o.done=true;changed=true;this.toast('Objetivo concluído: '+o.t);
        if(this.tutorial&&this.objectives.every(x=>x.done)){
          this.toast('TREINO CONCLUÍDO — piloto treinado!',5);
          if(this.sound.objective)this.sound.objective();
          this.recordFreeSortie(true);
        }
      }
    }
    if(changed)this.renderMission();
    if(this.crashTimer>0){this.crashTimer-=dt;
      if(this.crashTimer<=0&&!this.combat.mission){this.recordFreeSortie(false);$('crashReason').textContent=f.crashReason;this.state='crashed';this.show('crash');}}
  }
  spawnParticles(dt,pos,q,flight,model,prefix){
    const f=flight||this.flight;model=model||this.model();prefix=prefix||'';
    const at=l=>V.add(pos,Q.rot(q,l));
    // Emission consults the per-category budget (stage A). Within the
    // damage reserve, fire/sparks (prio 2) recycle oldest smoke first, so
    // flames are never expelled by their own smoke trail.
    const caps=particleCaps(this.particleCap);
    const counts=countParticles(this.particles);
    const add=(cat,p,vel,life,size,grow,col,prio)=>{
      if(counts[cat]>=caps[cat]){
        let old=this.particles.findIndex(x=>x.cat===cat&&(x.prio||0)<(prio||0));
        if(old<0)old=this.particles.findIndex(x=>x.cat===cat);
        if(old<0)return;
        this.particles.splice(old,1);counts[cat]--;counts.total--;
      }
      this.particles.push(obtainParticle(cat,prio||0,p,vel,life,size,grow,col));
      counts[cat]++;counts.total++;
    };
    // Graduated smoke: rate/alpha/size/darkness by severity level.
    // level 1 light wisp, 2 intense trail, 3 critical black column.
    const SMOKE=[null,
      {rate:7,alpha:0.16,size:0.8,grow:2.2,life:2.6,col:0.42},
      {rate:15,alpha:0.32,size:1.1,grow:3.0,life:3.2,col:0.22},
      {rate:24,alpha:0.5,size:1.45,grow:3.6,life:3.8,col:0.1}];
    this.emitAcc=this.emitAcc||{};
    if(!prefix&&Object.keys(this.emitAcc).length>240)this.emitAcc={};
    const emit=(key,rate,fn)=>{
      this.emitAcc[key]=(this.emitAcc[key]||0)+rate*dt;
      while(this.emitAcc[key]>=1){this.emitAcc[key]-=1;fn();}
    };
    const j=()=>(Math.random()-0.5)*2;
    const smokeFrom=(key,local,health)=>{
      const lvl=smokeLevel(health);if(!lvl)return;
      const sm=SMOKE[lvl];
      emit(key,sm.rate,()=>{
        const vel=V.add(V.mul(f.vel,0.55),Q.rot(q,[j()*0.8,0.6+j()*0.5,2.5]));
        add('damage',at(local),vel,sm.life,sm.size,sm.grow,
          [sm.col,sm.col,sm.col*1.05,sm.alpha],1);
      });
    };
    const fireFrom=(key,local,intensity)=>{
      if(intensity<=0.03)return;
      emit(key,26*intensity,()=>{
        const hot=Math.random();
        const vel=V.add(V.mul(f.vel,0.9),Q.rot(q,[j()*0.9,1.2+j(),5+Math.random()*4]));
        add('damage',at(V.add(local,[j()*0.25,j()*0.25,j()*0.25])),vel,
          0.32+Math.random()*0.3,0.65+intensity*0.8,-0.4,
          hot>0.72?[1,0.82,0.3,0.95]:hot>0.35?[1,0.45,0.08,0.9]:[0.92,0.2,0.03,0.85],2);
      });
      // Black smoke column above the flames.
      emit(key+'s',10*intensity,()=>{
        const vel=V.add(V.mul(f.vel,0.6),Q.rot(q,[j()*0.7,1.6,3]));
        add('damage',at(local),vel,3.4,1.2,3.8,[0.07,0.07,0.08,0.55*intensity],1);
      });
    };
    if(f.crashed){
      emit(prefix+'crashSmoke',22,()=>add('damage',at([j()*1.5,0.5,j()*1.5]),[j(),7,j()],3.5,2,3.5,[0.1,0.1,0.11,0.7],1));
      emit(prefix+'crashFire',16,()=>add('damage',at([j(),0,j()]),[j(),3+Math.abs(j()),j()],0.6,1.6,2,[1,0.45,0.08,0.85],2));
    }else{
      // Engines: smoke + fire from the affected nozzle only (twin-aware).
      if(f.isTwin()){
        smokeFrom(prefix+'engL',model.nozzles[0],f.health.engineL);
        smokeFrom(prefix+'engR',model.nozzles[1],f.health.engineR);
        fireFrom(prefix+'fireL',model.nozzles[0],f.fire.engineL);
        fireFrom(prefix+'fireR',model.nozzles[1],f.fire.engineR);
      }else{
        smokeFrom(prefix+'eng',model.nozzles[0],f.health.engine);
        fireFrom(prefix+'fireEng',model.nozzles[0],f.fire.engine);
      }
      // Wings: smoke from mid-wing; if the tip separated, from the stub.
      for(const [i,side] of [[0,'L'],[1,'R']]){
        const wk=side==='L'?'lwing':'rwing',tk=side==='L'?'tipL':'tipR';
        const local=f.detached[tk]?V.mul(model.tips[i],0.62):V.mul(model.tips[i],0.72);
        smokeFrom(prefix+'wing'+side,local,Math.min(f.health[wk],f.health[tk]+0.25));
        fireFrom(prefix+'fireWing'+side,V.mul(model.tips[i],0.55),f.fire[wk]);
      }
      smokeFrom(prefix+'tail',[0,1.5,5],f.health.tail);
      smokeFrom(prefix+'body',[0,0.4,0.5],f.health.body);
      fireFrom(prefix+'fireBody',[0,0.2,1.2],f.fire.body);
      if(f.gear>0.4)smokeFrom(prefix+'gear',[0,-1.4,1.3],f.health.gear);
    }
    // Wingtip vapour under high load, and high-altitude contrails (stage A
    // budget unchanged). A separated tip makes no vapour.
    if(!prefix){this.smokeAcc=(this.smokeAcc||0)+dt;
    while(this.smokeAcc>0.025){
      this.smokeAcc-=0.025;
      this.contrailTick=!this.contrailTick;
      if(!prefix&&!f.crashed&&!f.onGround&&f.ias>90){
        if(Math.abs(f.G)>4)for(const [i,t] of model.tips.entries()){
          if(f.detached[i===0?'tipL':'tipR'])continue;
          add('vapour',at(t),[0,0,0],0.55,0.25,0.9,[0.95,0.97,1,clamp((Math.abs(f.G)-4)/4,0,1)*0.6],0);
        }
        // Speed streaks: sparse vapour-budget motes rushing past at high
        // IAS / afterburner — peripheral speed cue, hard-capped by budget.
        if(f.ias>235&&(this.contrailTick||f.boosting)){
          const side=Q.rot(q,[1,0,0]),upv=Q.rot(q,[0,1,0]),sgn=Math.random()<0.5?-1:1;
          const off=V.add(V.mul(side,sgn*(5+Math.random()*8)),V.mul(upv,(Math.random()-0.5)*7));
          add('vapour',at(off),V.mul(f.vel,0.82),0.4,0.16,0.05,[0.95,0.97,1,0.32],0);
        }
        if(f.pos[1]>7000&&this.contrailTick)for(const t of model.nozzles)
          add('contrail',at(V.add(t,[0,0,4])),[0,0,0],5,1.5,3,[0.93,0.95,1,0.35],0);
      }
    }}
  }
  /** Age/move every particle exactly once per frame (emission is per
   *  aircraft, ageing is global — enemies must not multiply it). */
  updateParticles(dt){
    let w=0;
    for(let r=0;r<this.particles.length;r++){
      const p=this.particles[r];
      p.life-=dt;p.size=Math.max(0.05,p.size+p.grow*dt);
      p.p[0]+=p.vel[0]*dt;p.p[1]+=p.vel[1]*dt;p.p[2]+=p.vel[2]*dt;
      if(p.life>0)this.particles[w++]=p;else releaseParticle(p);
    }
    this.particles.length=w;
    enforceParticleBudget(this.particles,this.particleCap);
  }

  // ---------- camera ----------
  updateCamera(dt,pos,q){
    const f=this.flight,look=this.input.look,d=this.def();
    let off,rot,fov=62*DEG,cockpit=false;
    if(this.state==='menu'){
      this.menuAngle+=dt*0.09+0;const a=this.menuAngle+look.yaw,r=(d.twin?25:21)*look.zoom;
      off=[Math.sin(a)*r,3.2+look.pitch*-6,Math.cos(a)*r];
      // shift the look point so the aircraft sits beside the menu panel
      const aspect=innerWidth/innerHeight,right=[Math.cos(a),0,-Math.sin(a)];
      const shift=aspect>1.2?V.mul(right,-r*(innerHeight<520?0.36:0.26)):[0,0,0];
      rot=Q.look(V.sub(V.add(shift,[0,aspect>1.2?-0.4:-5,0]),off),[0,1,0]);fov=48*DEG;
    }else if(this.camMode===0){
      cockpit=true;
      off=Q.rot(q,d.eye);
      if(!look.dragging){look.yaw*=Math.exp(-dt*0.5);look.pitch*=Math.exp(-dt*0.5);}
      rot=Q.mul(q,Q.mul(Q.axis([0,1,0],clamp(look.yaw,-2.6,2.6)),Q.axis([1,0,0],look.pitch)));
      fov=clamp((67+clamp(f.ias/70,0,9))*look.zoom,42,88)*DEG;
    }else if(this.camMode===1){
      // Chase: lagged follow, banks with aircraft, mild acceleration push
      const chaseSpeed=f.onGround?3.4:clamp(5.2+f.ias/300,5.2,8.6); // tighter follow, less swim
      this.chaseQ=Q.slerp(this.chaseQ,q,1-Math.exp(-dt*chaseSpeed));
      const orbit=Q.mul(Q.axis([0,1,0],look.yaw),Q.axis([1,0,0],look.pitch));
      const base=Q.mul(this.chaseQ,orbit);
      const speedFactor=1+clamp(f.ias/1400,0,0.35);
      const gPull=clamp((f.G-1)*0.35,-0.6,1.2);
      const dist=(d.twin?22:18.5)*look.zoom*speedFactor;
      // lag camera offset slightly opposite to velocity for speed sensation
      const desired=[0,dist*(0.18+gPull*0.04),dist];
      this.camVel=this.camVel||desired.slice();
      for(let i=0;i<3;i++)this.camVel[i]+=(desired[i]-this.camVel[i])*(1-Math.exp(-dt*7));
      off=Q.rot(base,this.camVel);
      const target=Q.rot(base,[0,1.6+gPull*0.3,-5.5]);
      rot=Q.look(V.sub(target,off),Q.rot(base,[0,1,0]));
      // Speed FOV: wider with IAS plus an afterburner/acceleration kick.
      const accelKick=clamp((f.ias-(this._prevIas||f.ias))*0.12,0,4);
      fov=clamp((60+clamp(f.ias/52,0,16)+(f.boosting||f.spool>0.88?3.5:0)+accelKick)*look.zoom,44,84)*DEG;
    }else{
      // cinematic: fixed fly-by positions while airborne, slow orbit on the ground
      if(f.tas<45){
        this.menuAngle+=dt*0.12;const a=this.menuAngle+look.yaw,r=24*look.zoom;
        off=[Math.sin(a)*r,3-look.pitch*8,Math.cos(a)*r];
      }else{
        if(!this.cineSpot||V.len(V.sub(this.cineSpot,pos))>Math.max(230,f.tas*2.2)){
          const vh=V.norm(f.vel),side=V.norm(V.cross(vh,[0,1,0])),s=Math.random()<0.5?-1:1;
          this.cineSpot=V.add(pos,V.add(V.mul(vh,f.tas*1.6),V.add(V.mul(side,s*(20+Math.random()*30)),[0,Math.random()*18-6,0])));
          this.cineSpot[1]=Math.max(this.cineSpot[1],this.world.height(this.cineSpot[0],this.cineSpot[2])+4,4);
        }
        off=V.sub(this.cineSpot,pos);
      }
      rot=Q.look(V.mul(off,-1),[0,1,0]);
      fov=clamp(2*Math.atan(16*look.zoom/Math.max(10,V.len(off))),10*DEG,55*DEG);
    }
    // smooth transition between views
    if(this.blend<1&&this.from){
      this.blend=Math.min(1,this.blend+dt*2.2);const t=smooth(0,1,this.blend);
      off=V.lerp(this.from.off,off,t);rot=Q.slerp(this.from.q,rot,t);fov=lerp(this.from.fov,fov,t);
      cockpit=cockpit&&this.blend>0.92;
    }
    let cpos=V.add(pos,off);
    if(!cockpit){const g=Math.max(0,this.world.height(cpos[0],cpos[2]))+1.5;if(cpos[1]<g)cpos[1]=g;}
    // Controlled shake: impacts, buffet, high-G, AB — reduced in cockpit for readability
    this._prevIas=f.ias;
    const buffet=this.state==='flying'
      ?f.shake+(f.stalled&&!f.onGround?0.28:0)+Math.max(0,f.G-4)*0.035
        +(f.spool>0.86?0.025:0)+(f.boosting?0.04:0)+Math.abs(f.turb[1])*0.01
      :0;
    const shakeScale=(cockpit?0.55:1)*(this.settings.shake==null?1:this.settings.shake);
    if(buffet>0.01){const s=buffet*0.01*shakeScale,t=this.time*47;
      rot=Q.mul(rot,Q.mul(Q.axis([1,0,0],Math.sin(t*1.3)*s),Q.axis([0,1,0],Math.sin(t)*s*0.85)));}
    this.cam={off,q:rot,fov,pos:cpos,cockpit};
    return this.cam;
  }
  // ---------- drawing ----------
  drawAircraft(model,pos,q,cam,flat,flight,tint){
    const R=this.R,f=flight||this.flight;
    if(R.lit.u.uTint){const t=tint||[1,1,1];R.gl.uniform3f(R.lit.u.uTint,t[0],t[1],t[2]);}
    const rel=V.sub(pos,cam);
    const angles=surfaceAngles(f,this.time);
    for(const p of model.parts){
      if(flat===2&&!p.cockpit)continue; // cockpit view: only surfaces the pilot can see
      if(p.gear&&f.gear<0.03)continue;
      // Separated pieces are gone (debris + torn stub replace them).
      const piece=pieceOfPart(p.name);
      if(piece&&f.detached[piece])continue;
      const droop=partDroop(p,f,this.time);
      let rot=q,piv=p.pivot;
      if(droop)rot=Q.mul(q,Q.axis([0,0,1],droop));
      if(p.ctrl)rot=Q.mul(rot,Q.axis(p.axis,angles[p.ctrl]));
      if(p.gear)rot=Q.mul(rot,Q.axis([1,0,0],(1-f.gear)*1.55));
      if(flat!==1){const h=p.zone in f.health?f.health[p.zone]:f.worst()*0.5+0.5;
        R.gl.uniform1f(R.lit.u.uChar,p.char===false?0:charAmount(h));
        R.gl.uniform1f(R.lit.u.uCharSeed,p.seed||0);if(R.lit.u.uWarpSeed)R.gl.uniform1f(R.lit.u.uWarpSeed,p.seed||0);
        if(R.lit.u.uWarp)R.gl.uniform1f(R.lit.u.uWarp,p.char===false?0:warpAmount(h));}
      R.draw(p.mesh,M4.compose(rot,V.add(rel,Q.rot(q,piv))));
    }
    // Torn stubs where pieces separated.
    if(model.stubs)for(const st of model.stubs){
      if(!f.detached[st.piece])continue;
      if(flat===2&&st.piece==='rudder')continue;
      if(flat!==1){R.gl.uniform1f(R.lit.u.uChar,0.8);R.gl.uniform1f(R.lit.u.uCharSeed,st.seed||0);if(R.lit.u.uWarpSeed)R.gl.uniform1f(R.lit.u.uWarpSeed,st.seed||0);
        if(R.lit.u.uWarp)R.gl.uniform1f(R.lit.u.uWarp,0.04);}
      R.draw(st.mesh,M4.compose(q,rel));
    }
    // Never leak char/warp/tint state into terrain/city/shadow draws.
    R.gl.uniform1f(R.lit.u.uChar,0);R.gl.uniform1f(R.lit.u.uCharSeed,0);if(R.lit.u.uWarpSeed)R.gl.uniform1f(R.lit.u.uWarpSeed,0);
    if(R.lit.u.uWarp)R.gl.uniform1f(R.lit.u.uWarp,0);
    if(R.lit.u.uTint)R.gl.uniform3f(R.lit.u.uTint,1,1,1);
  }
  drawEnemies(eye){
    const R=this.R,gl=R.gl;
    for(const e of this.combat.enemies){
      const f=e.flight,model=this.modelFor(e.type);
      if(V.len(V.sub(f.pos,eye))>26000)continue;
      // Hostile tint: same airframes, clearly readable as enemy.
      this.drawAircraft(model,f.pos,f.q,eye,0,f,[1.25,0.62,0.5]);
      gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);gl.depthMask(false);
      gl.uniform1f(R.lit.u.uAlpha,0.42);
      R.draw(model.canopy,M4.compose(f.q,V.sub(f.pos,eye)));
      gl.depthMask(true);gl.disable(gl.BLEND);gl.uniform1f(R.lit.u.uAlpha,1);
    }
  }
  drawDebris(eye){
    if(!this.debris.length)return;
    const R=this.R;
    for(const d of this.debris){
      const origin=V.sub(V.sub(d.pos,Q.rot(d.q,d.center)),eye);
      R.gl.uniform1f(R.lit.u.uChar,0.75);R.gl.uniform1f(R.lit.u.uCharSeed,d.part.seed||0);if(R.lit.u.uWarpSeed)R.gl.uniform1f(R.lit.u.uWarpSeed,d.part.seed||0);
      if(R.lit.u.uWarp)R.gl.uniform1f(R.lit.u.uWarp,0.04);
      R.draw(d.part.mesh,M4.compose(d.q,origin));
    }
    R.gl.uniform1f(R.lit.u.uChar,0);R.gl.uniform1f(R.lit.u.uCharSeed,0);if(R.lit.u.uWarpSeed)R.gl.uniform1f(R.lit.u.uWarpSeed,0);
    if(R.lit.u.uWarp)R.gl.uniform1f(R.lit.u.uWarp,0);
  }

  render(dt,pos,q){
    const R=this.R,gl=R.gl,W=this.world,env=this.env,Qy=this.q,f=this.flight;
    const cam=this.updateCamera(dt,pos,q),eye=cam.pos;
    const w=this.canvas.width,h=this.canvas.height,aspect=w/h;
    const basis={r:Q.rot(cam.q,[1,0,0]),u:Q.rot(cam.q,[0,1,0]),f:Q.rot(cam.q,[0,0,-1])};
    const view=M4.compose(Q.conj(cam.q),[0,0,0]);
    const near=cam.cockpit?4:eye[1]>800?8:1.2;
    const vp=M4.mul(M4.perspective(cam.fov,aspect,near,100000),view);
    gl.viewport(0,0,w,h);gl.enable(gl.DEPTH_TEST);gl.clearColor(env.fog[0],env.fog[1],env.fog[2],1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    const tan=[Math.tan(cam.fov/2)*aspect,Math.tan(cam.fov/2)];
    R.drawSky(env,eye,basis,tan,this.time);
    R.drawSea(env,eye,vp,this.time,Qy.sea);
    // terrain with distance detail and view-cone culling
    R.beginLit(env,eye,vp);
    const world=M4.compose(Q.id(),V.mul(eye,-1));
    const cone=Math.atan(Math.hypot(tan[0],tan[1]));
    gl.uniform1f(R.lit.u.uDetail,1);
    for(const c of W.chunks){
      const rel=V.sub(c.center,eye),d=V.len(rel);
      if(d-c.radius>Qy.view)continue;
      if(d>c.radius){const ang=Math.acos(clamp(V.dot(rel,basis.f)/d,-1,1));if(ang>cone+Math.asin(c.radius/d))continue;}
      const nearby=d-c.radius*0.6<Qy.near;
      R.draw(nearby?c.near:c.far,world);
      if(nearby&&Qy.trees&&c.trees&&d<Qy.near*0.8)R.draw(c.trees,world);
    }
    // airfield surfaces are depth-offset to avoid flicker
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(-2,-8);R.draw(W.pave,world);
    gl.polygonOffset(-4,-16);R.draw(W.marks,world);
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.uniform1f(R.lit.u.uDetail,0);
    if(V.len(V.sub(eye,[0,0,0]))<Qy.view){R.draw(W.base,world);
      const along=Math.max(1,f.pos[2]-(WORLD.runway.len/2-380));
      W.updatePapi(Math.atan2(f.pos[1]-WORLD.fieldY-f.def.gearHeight,along)/DEG);R.draw(W.papi,world);}
    if(Math.hypot(eye[0]+5200,eye[2]-2600)<30000)R.draw(W.town,world);
    if(W.sites)R.draw(W.sites,world); // Operação Final landmarks
    const model=this.model();
    // planar shadow on level ground
    const ground=W.height(pos[0],pos[2]),agl=pos[1]-ground;
    if(Qy.shadow&&agl<350&&ground>0&&Math.abs(W.height(pos[0]+20,pos[2])-ground)<2){
      const s=env.sun,y=ground+0.12-eye[1];
      // matrix that projects along the sun direction onto y = const (camera-relative)
      const proj=new Float32Array([1,0,0,0, -s[0]/s[1],0,-s[2]/s[1],0, 0,0,1,0, s[0]/s[1]*y,y,s[2]/s[1]*y,1]);
      R.beginLit(env,eye,M4.mul(vp,proj));
      gl.uniform1f(R.lit.u.uFlat,1);gl.uniform1f(R.lit.u.uAlpha,0.38*(1-agl/350));
      gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);gl.depthMask(false);
      gl.enable(gl.POLYGON_OFFSET_FILL);gl.polygonOffset(-6,-24);
      // stencil test: every ground pixel is darkened only once
      gl.enable(gl.STENCIL_TEST);gl.clear(gl.STENCIL_BUFFER_BIT);
      gl.stencilFunc(gl.EQUAL,0,255);gl.stencilOp(gl.KEEP,gl.KEEP,gl.INCR);
      this.drawAircraft(model,pos,q,eye,1);
      gl.disable(gl.STENCIL_TEST);gl.depthMask(true);
      gl.disable(gl.POLYGON_OFFSET_FILL);gl.disable(gl.BLEND);
      R.beginLit(env,eye,vp);
    }
    // Enemies draw in every camera (cockpit pass overdraws the interior).
    this.drawEnemies(eye);
    if(!cam.cockpit){
      this.drawAircraft(model,pos,q,eye,0,null,paintById(this.settings.paint).tint);
      this.drawDebris(eye);
      // canopy glass
      gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);gl.depthMask(false);
      gl.uniform1f(R.lit.u.uAlpha,0.42);
      R.draw(model.canopy,M4.compose(q,V.sub(pos,eye)));
      gl.depthMask(true);gl.disable(gl.BLEND);gl.uniform1f(R.lit.u.uAlpha,1);
    }
    // clouds, sorted far to near
    const puffs=this._puffs||(this._puffs=[]);puffs.length=0;
    const tint=V.add(V.mul(env.sky,0.75),V.mul(env.sunCol,0.55));
    for(let i=0;i<Qy.clouds;i++){
      const c=W.clouds[i],rel=V.sub([c.p[0]+((this.time*14)%4000),c.p[1],c.p[2]],eye),d=V.len(rel);
      if(d>Qy.view||(d>c.size*3&&V.dot(rel,basis.f)<-c.size*2))continue;
      for(let k=0;k<Qy.puffs;k++){const p=c.puffs[k],pr=V.add(rel,p.o),pd=V.len(pr);
        const a=0.8*smooth(30,p.s*1.2,pd);
        puffs.push({p:pr,s:p.s,flat:0.62,d:pd,c:[tint[0]*(0.82+p.l*0.3),tint[1]*(0.82+p.l*0.3),tint[2]*(0.84+p.l*0.3),a]});}
    }
    puffs.sort((a,b)=>b.d-a.d);
    R.drawBills(puffs,env,eye,vp,basis,false,true);
    // smoke, vapour, fire and afterburner glow
    const smoke=this._smoke||(this._smoke=[]),glow=this._glow||(this._glow=[]);
    smoke.length=0;glow.length=0;
    // Tracers and missiles (additive glow bills, pooled in combat).
    for(const pr of this.combat.projectiles){
      if(!pr.active)continue;
      const rel=V.sub(pr.pos,eye),d=V.len(rel);
      if(d>9000)continue;
      glow.push({p:rel,s:clamp(d*0.005,0.45,3.2),
        c:pr.owner==='player'?[1,0.82,0.35,0.95]:[1,0.35,0.2,0.95]});
    }
    for(const m of this.combat.missiles){
      if(!m.active)continue;
      const rel=V.sub(m.pos,eye),d=V.len(rel);
      if(d>14000)continue;
      glow.push({p:rel,s:clamp(d*0.006,0.7,4),c:[1,0.62,0.2,0.98]});
      glow.push({p:V.sub(V.add(m.pos,V.mul(V.norm(m.vel),-3)),eye),
        s:clamp(d*0.004,0.5,2.6),c:[1,0.85,0.45,0.8]});
    }
    if(this.combat.muzzle>0&&!cam.cockpit){
      const mp=V.add(pos,Q.rot(q,[0,-0.25,-5.2]));
      glow.push({p:V.sub(mp,eye),s:2.1*this.combat.muzzle,c:[1,0.8,0.4,0.9*this.combat.muzzle]});
    }
    for(const p of this.particles){
      const k=p.life/p.max,fire=p.col[0]>0.9&&p.col[2]<0.3;
      (fire?glow:smoke).push({p:V.sub(p.p,eye),s:p.size,c:[p.col[0],p.col[1],p.col[2],p.col[3]*k]});
    }
    const ab=clamp((f.spool-0.85)/0.15,0,1)*(f.health.engine>0.45?1:0);
    if(!cam.cockpit&&this.state!=='menu'&&!f.crashed){
      for(const [ni,n] of model.nozzles.entries()){
        const engHealth=f.isTwin()?(ni===0?f.health.engineL:f.health.engineR):f.health.engine;
        const abN=engHealth>0.45?ab:0;
        for(let i=0;i<13&&abN>0;i++){const l=i*0.46*(0.9+Math.random()*0.25);
          glow.push({p:V.sub(V.add(pos,Q.rot(q,V.add(n,[0,0,l-0.2]))),eye),s:0.55-i*0.035,
            c:[1,i<3?0.75:0.4,i<3?0.55:0.12+(i%3===0?0.5:0),abN*(0.75-i*0.065)]});}
        glow.push({p:V.sub(V.add(pos,Q.rot(q,V.add(n,[0,0,-0.6]))),eye),s:0.6,c:[1,0.45,0.15,0.15+f.spool*0.35]});
      }
    }
    R.drawBills(smoke,env,eye,vp,basis,false,true);
    R.drawBills(glow,env,eye,vp,basis,true,false);
    if(cam.cockpit){
      // second pass with its own depth range for the close-up interior
      const cvp=M4.mul(M4.perspective(cam.fov,aspect,0.05,60),view);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      // exterior surfaces around the pilot, then the cockpit itself
      R.beginLit(env,eye,M4.mul(M4.perspective(cam.fov,aspect,0.3,200),view));
      gl.uniform1f(R.lit.u.uFog,0);
      this.drawAircraft(model,pos,q,eye,2);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      R.beginLit(env,[0,eye[1],0],cvp);gl.uniform1f(R.lit.u.uFog,0);
      this.cockpit.draw(f,cvp,q,env);
    }
  }
  frame(t){
    if(this.dead)return;
    requestAnimationFrame(n=>this.frame(n));
    try{
      const rawMs=t-this.last;
      const dt=clamp(rawMs/1000,0,0.1);this.last=t;
      // Stage A measurement: frame-time EMA + worst frame (double-buffered
      // 1 s windows, see updateWorstFrame — never reset before display).
      if(rawMs>0&&rawMs<1000)this.perf.frameMs+=(rawMs-this.perf.frameMs)*0.05;
      updateWorstFrame(this.perf,rawMs);
      this.time+=dt;
      if(this.state==='flying')this.simulate(dt);
      const f=this.flight;
      // interpolate between physics steps
      const a=this.state==='flying'?clamp(this.acc/PHYS.dt,0,1):1;
      const pos=V.lerp(f.prev.pos,f.pos,a),q=Q.slerp(f.prev.q,f.q,a);
      if(this.state==='flying'||this.state==='crashed'||this.state==='result'){
        this.spawnParticles(dt,pos,q);
        for(const e of this.combat.enemies){
          if(V.len(V.sub(e.flight.pos,f.pos))>7500)continue;
          this.spawnParticles(dt,e.flight.pos,e.flight.q,e.flight,
            this.modelFor(e.type),'e'+e.id+'_');
        }
        this.updateParticles(dt);this.updateDebris(dt);
      }
      this.render(this.state==='paused'?0:dt,pos,q);
      const warn=this.warnings(f);
      if(this.state==='flying'){
        this.hud.draw(f,this.cam,warn,this.world,this.combat);
        this.instTimer-=dt;
        if(this.cam.cockpit&&this.instTimer<=0){this.cockpit.refresh(f,this.world,warn);this.instTimer=1/15;}
        if(this.combat.lockState==='acquiring'&&this.sound.lockProgress)
        this.sound.lockProgress(this.combat.lockProgress);
      this.sound.warn(warn.pull?'pull':warn.stall?'stall':this.combat.threat>=2?'threat':f.fireLevel()>0.05?'fire':warn.gear?'gear':f.worst()<0.5?'damage':null,this.time);
        $('btnGear').classList.toggle('on',f.gearDown);$('btnAirbrake').classList.toggle('on',f.airbrake);
        $('btnGear').setAttribute('aria-pressed',f.gearDown);
        $('btnAirbrake').setAttribute('aria-pressed',!!f.airbrake);
        const tg=$('btnTouchGear'),tb=$('btnTouchBrake');
        if(tg){tg.classList.toggle('on',f.gearDown);tg.setAttribute('aria-pressed',f.gearDown);}
        if(tb){tb.classList.toggle('on',!!f.airbrake);tb.setAttribute('aria-pressed',!!f.airbrake);}
        const thrPct=Math.round(this.input.throttle*100);
        const boostOn=!!f.boosting;
        $('thrFill').style.height=thrPct+'%';
        $('thrText').textContent=boostOn?'TURBO':thrPct+(this.input.throttle>0.85?' PC':'');
        const bb=$('btnBoost');if(bb)bb.classList.toggle('on',boostOn);
        this.adapt(dt);
      }else this.hud.clear();
      this.sound.update(f,this.cam.cockpit,this.state==='flying');
      if(this.toastTimer>0){this.toastTimer-=dt;if(this.toastTimer<=0)$('toast').classList.remove('show');}
      if(this.perf.overlay){
        this.perf.overlayTimer-=dt;
        if(this.perf.overlayTimer<=0){
          this.perf.overlayTimer=0.25;
          const c=countParticles(this.particles),caps=particleCaps(this.particleCap);
          this.perf.overlay.textContent=
            `FPS ${this.fps.toFixed(0)}  quadro ${this.perf.frameMs.toFixed(1)}ms  pior ${this.perf.worstShown.toFixed(1)}ms\n`+
            `escala ${this.scale.toFixed(2)}  qualidade ${this.settings.quality}\n`+
            `inimigos ${this.combat.enemies.length} proj ${this.combat.projectiles.filter(x=>x.active).length} mísseis ${this.combat.missiles.filter(x=>x.active).length}\n`+
            `partículas ${c.total}/${caps.damage+caps.vapour+caps.contrail}`+
            `  dano ${c.damage}/${caps.damage}  vapor ${c.vapour}/${caps.vapour}  rastro ${c.contrail}/${caps.contrail}`;
        }
      }
    }catch(err){console.error(err);this.fatal('Erro no simulador: '+err.message);}
  }
  // Adaptive performance: drop resolution, then trees/particles under sustained low FPS.
  // Restores gradually when the frame rate recovers (mobile-friendly).
  adapt(dt){
    if(dt<=0)return;
    this.fps+=(1/dt-this.fps)*0.04;
    this.slow=this.fps<27?this.slow+dt:Math.max(0,this.slow-dt*0.5);
    if(this.slow>4&&this.scale>0.55){
      this.scale=Math.max(0.55,this.scale-0.12);
      this.slow=0;this.resize();
      // Secondary: disable trees and cut particle budget on struggling devices
      if(this.scale<=0.7){
        this.q={...this.q,trees:false,puffs:Math.min(this.q.puffs||4,3)};
        this.particleCap=180;
      }
    }else if(this.fps>48&&this.slow<=0&&(this.scale<1||this.particleCap<500)){
      // Cautious recovery (resize at most ~2x/s: reallocating the canvas
      // every frame during recovery costs more than it saves).
      this._adaptT=(this._adaptT||0)+dt;
      if(this._adaptT<0.5&&this.scale<1)return;
      this._adaptT=0;
      this.scale=Math.min(1,this.scale+0.05);
      this.resize();
      if(this.scale>0.85){
        const base=QUALITY[this.settings.quality]||QUALITY.medium;
        this.q={...this.q,trees:base.trees,puffs:base.puffs};
        this.particleCap=500;
      }
    }
    // Adaptive combat density: fewer simultaneous hostiles when the
    // frame budget is struggling, full pressure when it recovers.
    this.combat.perfCap=this.scale<=0.7?3:(this.fps<35?4:5);
    if(this.particleCap&&this.particles.length>this.particleCap){
      // Shed oldest non-damage particles first (stage A budget); the
      // adaptive presets and thresholds above are unchanged.
      enforceParticleBudget(this.particles,this.particleCap);
    }
  }
}

addEventListener('DOMContentLoaded',()=>{
  // let the loading text paint before building the world
  requestAnimationFrame(()=>setTimeout(()=>{
    try{
      window.game=new Game();$('loading').hidden=true;
      const hot=window.claude&&window.claude.hot;
      if(hot){
        const g=window.game,keep=['pos','vel','q','throttle','spool','gearDown','gear','onGround','health','airTime'];
        hot.snapshot&&hot.snapshot(()=>(g.state==='flying'||g.state==='paused')?{flight:Object.fromEntries(keep.map(k=>[k,g.flight[k]]))}:{});
        const restore=data=>{if(data&&data.flight){g.startFlight('runway');Object.assign(g.flight,data.flight);g.flight.prev={pos:g.flight.pos.slice(),q:g.flight.q.slice()};g.input.setThrottle(g.flight.throttle);g.pause();}};
        if(hot.ready)hot.ready(restore);else restore(hot.data);
      }
    }catch(err){console.error(err);const e=$('error');e.textContent='Não foi possível iniciar o simulador: '+err.message;e.hidden=false;$('loading').hidden=true;}
  },30));
});
