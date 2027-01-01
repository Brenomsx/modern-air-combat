'use strict';
/**
 * Cycle 3-3 — Complete Air Combat.
 *
 * One integrated combat system: weapons, target acquisition, enemy AI,
 * missions and scoring. Enemies fly the SAME Flight model and take damage
 * through the SAME zonal damage system as the player, so a hit wing droops,
 * smokes, flutters and can separate exactly like the player's; a damaged
 * engine slows the enemy and changes its behaviour; a destroyed enemy is
 * removed from targeting/radar and credited to the mission.
 *
 * Arcade rules (GAME_VISION: realism in experience, arcade in gameplay):
 * cannon is forgiving with a lead reticle and generous hit volume, missiles
 * need a real lock and can be evaded, fire/damage remain recoverable, and
 * difficulty changes enemy skill — never player physics.
 *
 * Performance: fixed pools for projectiles/missiles, capped enemy count,
 * staggered AI decisions, no per-frame allocation in the hot loops beyond
 * the small vectors the existing flight model already creates.
 */

const COMBAT_DIFF={
  // Combat-feel overhaul: quicker reactions, longer bursts, shorter
  // pauses and earlier firing solutions — pressure without unfair damage.
  easy:{label:'FÁCIL',reaction:0.4,aimDeg:8,spread:0.018,burst:1.0,pause:0.9,
    fireRange:1750,damage:0.55,evade:0.45,aggression:0.7,missiles:false,scoreMul:1,aliveCap:3},
  normal:{label:'NORMAL',reaction:0.25,aimDeg:7.5,spread:0.011,burst:1.4,pause:0.55,
    fireRange:2400,damage:0.8,evade:0.7,aggression:0.95,missiles:false,scoreMul:1.5,aliveCap:4},
  hard:{label:'DIFÍCIL',reaction:0.15,aimDeg:6,spread:0.008,burst:1.7,pause:0.4,
    fireRange:2600,damage:1.05,evade:0.9,aggression:1.15,missiles:true,scoreMul:2.2,aliveCap:6}
};

const MISSIONS=[
  {id:'intercept',name:'1 · INTERCEPTAÇÃO',type:'destroy',kills:2,waves:1,perWave:2,
   time:0,desc:'Dois caças hostis se aproximam da ilha. Decole em voo, trave o alvo, derrube os dois e volte inteiro.'},
  {id:'defense',name:'2 · DEFESA DA BASE',type:'destroy',kills:4,waves:2,perWave:3,
   time:360,desc:'Duas ondas atacam a base aérea. Derrube 4 hostis antes que o tempo acabe.'},
  {id:'patrol',name:'3 · PATRULHA ARMADA',type:'patrol',kills:2,waves:1,perWave:2,
   time:420,waypoints:3,desc:'Passe pelos 3 pontos de patrulha sobre a ilha e derrube os 2 interceptadores que vão aparecer.'},
  {id:'waves',name:'4 · CÉU HOSTIL',type:'destroy',kills:6,waves:3,perWave:3,
   time:0,desc:'Três ondas seguidas, cada vez mais agressivas. Sobreviva e limpe o céu.'}
];

// Weighted integrity: losing the fuselage/engines matters more than a tip.
function integrityOf(f){
  const h=f.health;
  const eng=f.isTwin()?(h.engineL+h.engineR)/2:h.engine;
  const weighted=0.24*h.body+0.22*eng+0.18*(h.lwing+h.rwing)/2
    +0.10*(h.tipL+h.tipR)/2+0.16*h.tail+0.10*h.gear;
  const weakest=Math.min(h.body,eng,(h.lwing+h.rwing)/2,h.tail);
  return clamp(0.55*weighted+0.45*weakest,0,1);
}
// Which damage zone a body-frame hit point belongs to (located damage).
function zoneAtLocal(p,twin){
  const x=p[0],y=p[1],z=p[2],ax=Math.abs(x);
  if(z>4.6&&ax<2.2)return twin?(x<0?'engineL':'engineR'):'engine';
  if(z>3.4&&ax<2.6)return 'tail';
  if(ax>3.6)return x<0?'tipL':'tipR';
  if(ax>1.25)return x<0?'lwing':'rwing';
  if(y<-0.85&&z>-1&&z<3)return 'gear';
  return 'body';
}
// Segment vs axis-aligned ellipsoid in the target body frame.
// Returns {t, local} for the entry point, or null.
function segmentHitEllipsoid(a,b,pos,q,radii){
  const inv=Q.conj(q);
  const la=Q.rot(inv,V.sub(a,pos)),lb=Q.rot(inv,V.sub(b,pos));
  const d=[lb[0]-la[0],lb[1]-la[1],lb[2]-la[2]];
  let A=0,B=0,C=-1;
  for(let i=0;i<3;i++){const r=radii[i];A+=d[i]*d[i]/(r*r);B+=2*la[i]*d[i]/(r*r);C+=la[i]*la[i]/(r*r);}
  if(A<1e-9)return null;
  const disc=B*B-4*A*C;
  if(disc<0)return null;
  const sq=Math.sqrt(disc);
  let t=(-B-sq)/(2*A);
  if(t<0)t=(-B+sq)/(2*A);
  if(t<0||t>1)return null;
  return {t,local:[la[0]+d[0]*t,la[1]+d[1]*t,la[2]+d[2]*t]};
}
function radiiOf(def){return def.twin?[7.1,1.9,9.6]:[5.3,1.7,8.1];}
// Lead point for a target moving at constant velocity (cannon reticle/AI aim).
function leadPoint(shooterPos,shooterVel,targetPos,targetVel,projSpeed){
  const rel=V.sub(targetPos,shooterPos),rv=V.sub(targetVel,shooterVel);
  const a=V.dot(rv,rv)-projSpeed*projSpeed,b=2*V.dot(rel,rv),c=V.dot(rel,rel);
  let t=V.len(rel)/projSpeed;
  if(Math.abs(a)>1e-6){const disc=b*b-4*a*c;
    if(disc>=0){const t1=(-b-Math.sqrt(disc))/(2*a),t2=(-b+Math.sqrt(disc))/(2*a);
      t=t1>0?t1:(t2>0?t2:t);}}
  t=clamp(t,0,12);
  return V.add(targetPos,V.mul(V.sub(targetVel,shooterVel),t));
}

const MAX_ENEMIES=6,MAX_PROJECTILES=192,MAX_MISSILES=24;

class CombatSystem{
  constructor(world){
    this.world=world;
    this.events=[];
    this.enemies=[];           // active enemy records (capped)
    this.projectiles=[];       // fixed pool
    for(let i=0;i<MAX_PROJECTILES;i++)this.projectiles.push(
      {active:false,owner:null,pos:[0,0,0],vel:[0,0,0],life:0,dmg:0});
    this.missiles=[];
    for(let i=0;i<MAX_MISSILES;i++)this.missiles.push(
      {active:false,owner:null,target:null,pos:[0,0,0],vel:[0,0,0],life:0,lost:0,trail:0});
    this.resetWeapons();
    this.mission=null;this.difficulty='normal';
    this.lockTarget=null;this.lockProgress=0;this.lockState='none'; // none|acquiring|locked
    this.lockRange=0;this.lockAngle=0;this.collisionCd=0;
    this.selected=null;this.threat=0;this.time=0;this.acc=0;
    this.score=0;this.kills=0;this.neutralized=0;this.shots=0;this.hits=0;this.cannonHits=0;this.missilesFired=0;
    this.wave=0;this.spawnTimer=0;this.missionTime=0;this.state='idle'; // idle|active|complete|failed
    this.waypoints=[];this.waypointIdx=0;this.endReason='';
    this._id=1;this.perfCap=5; // adaptive ceiling set by the shell from frame budget
  }
  resetWeapons(){
    this.cannonAmmo=650;this.cannonHeat=0;this.overheated=false;this.cannonTimer=0;
    this.missileAmmo=4;this.missileTimer=0;this.missileReload=0;this.muzzle=0;
  }
  emit(type,data){this.events.push({type,data});}
  diff(){return COMBAT_DIFF[this.difficulty]||COMBAT_DIFF.normal;}

  // ---------- mission lifecycle ----------
  // Single reset for every piece of per-run state, shared by startMission()
  // and startFree() so a new mission, a retry, the next mission, free flight
  // and the return to menu can never inherit counters, timers, targets,
  // threats, projectiles or pending events from the previous run. Anything
  // added to the mission lifecycle must be reset here, not at call sites.
  // Deliberately NOT reset: this.time (monotonic clock; enemy lastHitAt is
  // compared against it), this._id (unique enemy ids) and this.difficulty
  // (player setting, re-applied by startMission).
  resetRunState(){
    this.enemies.length=0;
    this.clearProjectiles();
    this.resetWeapons();
    this.clearLock();
    this.events.length=0;
    this.score=0;this.kills=0;this.neutralized=0;
    this.shots=0;this.hits=0;this.cannonHits=0;this.missilesFired=0;
    this.wave=0;this.spawnTimer=1.0;this.missionTime=0;this.endReason='';
    this.waypoints=[];this.waypointIdx=0;
    this.threat=0;this.acc=0;this.collisionCd=0;this.reinforceTimer=0;this.poolWarnAt=-99;
  }
  startFree(){
    this.mission=null;this.state='idle';
    this.resetRunState();
  }
  startMission(id,difficulty,player){
    const def=MISSIONS.find(m=>m.id===id)||MISSIONS[0];
    this.mission=def;this.difficulty=COMBAT_DIFF[difficulty]?difficulty:'normal';
    this.state='active';
    this.resetRunState();
    if(def.type==='patrol'){
      // Patrol points around the island, clear of the highest terrain.
      this.waypoints=[[4200,1400,-4200],[-5200,1700,-2600],[-1800,1300,5200]]
        .slice(0,def.waypoints||3);
    }
    this.spawnWave(player);
    this.emit('missionStart',{mission:def});
    return def;
  }
  clearProjectiles(){
    // Drop owner/target references too: a stale missile target must never
    // keep a previous run's enemy (or its threat) alive.
    for(const p of this.projectiles){p.active=false;p.owner=null;p.life=0;p.dmg=0;}
    for(const m of this.missiles){m.active=false;m.owner=null;m.target=null;
      m.life=0;m.lost=0;m.trail=0;}
  }
  clearLock(){this.lockTarget=null;this.selected=null;this.lockProgress=0;
    this.lockState='none';this.lockRange=0;this.lockAngle=0;}
  objectiveText(){
    if(!this.mission)return 'Voo livre';
    const m=this.mission;
    if(this.state==='complete')return 'Missão cumprida';
    if(this.state==='failed')return 'Missão falhou';
    let s=`Neutralizados ${this.kills+this.neutralized}/${m.kills}`;
    if(m.waves>1)s+=` · Onda ${Math.min(this.wave,m.waves)}/${m.waves}`;
    if(m.type==='patrol')s+=` · Marcos ${Math.min(this.waypointIdx,this.waypoints.length)}/${this.waypoints.length}`;
    if(m.time>0){const left=Math.max(0,m.time-this.missionTime);
      s+=` · ${Math.floor(left/60)}:${String(Math.floor(left%60)).padStart(2,'0')}`;}
    return s;
  }
  spawnWave(player){
    if(!this.mission)return;
    this.wave++;
    const diff=this.diff();
    let count=this.mission.perWave+(this.difficulty==='hard'&&this.wave>1?1:0);
    // Scalable pressure: never exceed difficulty cap, the shell's adaptive
    // performance cap, or the hard pool ceiling.
    const cap=Math.min(MAX_ENEMIES,diff.aliveCap||4,this.perfCap||5);
    // The pool ceiling counts dead-but-falling aircraft too (spawnEnemy
    // refuses them); sizing the wave only by living enemies consumed the
    // wave and announced hostiles that never spawned.
    const poolFree=MAX_ENEMIES-this.enemies.filter(e=>e.state!=='gone').length;
    count=Math.min(count,Math.max(0,cap-this.aliveEnemies().length),Math.max(0,poolFree));
    if(count<=0){this.wave--;return 0;} // cap full: do not consume the wave
    const fwd=Q.rot(player.q,[0,0,-1]);
    const side=Q.rot(player.q,[1,0,0]);
    let spawned=0;
    for(let i=0;i<count;i++){
      const type=(this.wave+i)%2?'vanta':'kestrel';
      const dist=3300+i*520; // merge in seconds, not half a minute
      const off=(i-(count-1)/2)*760;
      const pos=V.add(player.pos,V.add(V.mul(fwd,dist),V.mul(side,off)));
      pos[1]=clamp(player.pos[1]+(i%2?260:-140),650,4200);
      pos[1]=Math.max(pos[1],this.world.height(pos[0],pos[2])+520);
      const heading=Math.atan2(player.pos[0]-pos[0],-(player.pos[2]-pos[2]));
      if(this.spawnEnemy(type,pos,heading,228))spawned++;
    }
    if(!spawned){this.wave--;return 0;}
    this.emit('wave',{wave:this.wave,count:spawned});
    return spawned;
  }
  spawnEnemy(type,pos,heading,speed){
    if(this.enemies.filter(e=>e.state!=='gone').length>=MAX_ENEMIES)return null;
    const def=AIRCRAFT[type]||AIRCRAFT.kestrel;
    const flight=new Flight(def,this.world,
      {turbulence:'off',assist:true,assistLevel:'low',damageScale:1,faults:false});
    flight.reset('air');
    flight.pos=pos.slice();
    flight.q=Q.euler(heading,0,0);
    flight.vel=Q.rot(flight.q,[0,0,-(speed||185)]);
    flight.throttle=0.78;flight.spool=flight.spoolL=flight.spoolR=0.78;
    flight.gearDown=false;flight.gear=0;flight.onGround=false;flight.airTime=10;
    flight.prev={pos:flight.pos.slice(),q:flight.q.slice()};
    const e={id:this._id++,type,def,flight,state:'intercept',stateTime:0,
      decideTimer:Math.random()*0.1,burst:0,pause:1+Math.random(),missileCd:9+Math.random()*6,
      evadeDir:1,evadeTimer:0,evadeCd:0,threatTimer:0,integrity:1,dead:false,scored:false,removeTimer:0,
      assist:new FlightAssist(),seed:Math.random()*100,lastHitBy:null,lastHitAt:-99,hitFlash:0,radii:radiiOf(def)};
    e.assist.setLevel('low');
    this.enemies.push(e);
    this.emit('enemySpawn',{enemy:e});
    return e;
  }
  aliveEnemies(){return this.enemies.filter(e=>!e.dead&&e.state!=='gone');}

  // ---------- targeting ----------
  cycleTarget(player){
    const alive=this.aliveEnemies();
    if(!alive.length){this.clearLock();return null;}
    const previous=this.selected;
    let idx=alive.indexOf(this.selected);
    idx=(idx+1)%alive.length;
    this.selected=alive[idx];
    if(this.selected!==previous){
      // A completed lock belongs to the old target: clear it immediately so
      // a missile pressed in the same frame cannot launch at the old one.
      this.lockProgress=Math.min(this.lockProgress,0.35);
      this.lockTarget=this.selected;
      this.lockState=this.lockProgress>0.04?'acquiring':'none';
    }
    this.emit('targetSelect',{enemy:this.selected});
    return this.selected;
  }
  updateLock(dt,player){
    const alive=this.aliveEnemies();
    if(this.selected&&(this.selected.dead||this.selected.state==='gone'
       ||V.len(V.sub(this.selected.flight.pos,player.pos))>14000)){
      this.selected=null;this.lockProgress=0;this.lockState='none';}
    if(!this.selected&&alive.length){
      // Auto-select the contact closest to the boresight within range.
      const fwd=Q.rot(player.q,[0,0,-1]);let best=null,bestScore=1e9;
      for(const e of alive){
        const rel=V.sub(e.flight.pos,player.pos),d=V.len(rel);
        if(d<1||d>11000)continue; // d=0 would make the score NaN
        const ang=Math.acos(clamp(V.dot(V.mul(rel,1/d),fwd),-1,1));
        const score=ang*3+d/11000;
        if(score<bestScore){bestScore=score;best=e;}
      }
      this.selected=best;
    }
    const prev=this.lockState;
    if(!this.selected){this.lockTarget=null;this.lockProgress=0;this.lockState='none';}
    else{
      const rel=V.sub(this.selected.flight.pos,player.pos),d=V.len(rel);
      const fwd=Q.rot(player.q,[0,0,-1]);
      const ang=Math.acos(clamp(V.dot(V.mul(rel,1/Math.max(d,1)),fwd),-1,1));
      const inCone=d>250&&d<8500&&ang<0.62;          // ~35° seeker cone
      if(inCone)this.lockProgress=clamp(this.lockProgress+dt/1.15,0,1);
      else this.lockProgress=clamp(this.lockProgress-dt*0.55,0,1);
      this.lockTarget=this.selected;
      this.lockState=this.lockProgress>=1?'locked':(this.lockProgress>0.04?'acquiring':'none');
      this.lockRange=d;this.lockAngle=ang;
    }
    if(this.lockState!==prev){
      if(this.lockState==='locked')this.emit('lock',{enemy:this.lockTarget});
      else if(prev==='locked')this.emit('lockLost',{});
    }
  }

  // ---------- weapons ----------
  fireCannon(owner,flight,aimDir,spread,dmg){
    const p=this.projectiles.find(x=>!x.active);
    if(!p)return false;
    const muzzle=V.add(flight.pos,Q.rot(flight.q,[0,-0.25,-4.5]));
    const dir=V.norm(V.add(aimDir,[(Math.random()-0.5)*2*spread,
      (Math.random()-0.5)*2*spread,(Math.random()-0.5)*2*spread]));
    p.active=true;p.owner=owner;p.pos=muzzle;
    p.vel=V.add(flight.vel,V.mul(dir,980));
    p.life=2.9;p.dmg=dmg;
    return true;
  }
  launchMissile(owner,flight,target){
    const m=this.missiles.find(x=>!x.active);
    if(!m||!target)return false;
    const side=this.missilesFired%2?1:-1;
    m.active=true;m.owner=owner;m.target=target;m.lost=0;m.life=20;m.trail=0;
    m.pos=V.add(flight.pos,Q.rot(flight.q,[side*2.4,-0.7,0.5]));
    m.vel=V.add(flight.vel,Q.rot(flight.q,[side*6,-4,-55]));
    this.emit('missileLaunch',{owner,missile:m});
    return true;
  }
  playerWeapons(dt,player,controls){
    this.cannonTimer-=dt;this.missileTimer-=dt;this.muzzle=Math.max(0,this.muzzle-dt*14);
    // Heat: sustained fire overheats, forcing short bursts (arcade pacing).
    this.cannonHeat=clamp(this.cannonHeat-dt*(this.overheated?0.3:0.38),0,1);
    if(this.overheated&&this.cannonHeat<0.35)this.overheated=false;
    // After the mission ends the summary is already fixed: weapons must not
    // keep firing (or changing accuracy) during the result window.
    if(this.mission&&this.state!=='active')return;
    if(controls.fire&&!player.crashed){
      while(this.cannonTimer<=0){
        this.cannonTimer+=1/11;                       // ~660 rounds/min (original cadence/ammo/heat rule)
        if(this.cannonAmmo<=0||this.overheated)break;
        const fwd=Q.rot(player.q,[0,0,-1]);
        if(this.fireCannon('player',player,fwd,0.0045,1)){
          this.cannonAmmo--;this.shots++;
          this.cannonHeat=clamp(this.cannonHeat+0.055,0,1);
          if(this.cannonHeat>=1)this.overheated=true;
          this.muzzle=1;
          this.emit('shot',{owner:'player'});
        }else if(this.time-this.poolWarnAt>2){
          // Projectile pool exhausted: say so instead of eating the shot.
          this.poolWarnAt=this.time;this.emit('poolFull',{what:'cannon'});
        }
      }
    }else if(this.cannonTimer<0)this.cannonTimer=0;
    if(controls.missilePressed&&!player.crashed&&!player.onGround){
      if(this.lockState==='locked'&&this.lockTarget&&!this.lockTarget.dead
         &&this.missileAmmo>0&&this.missileTimer<=0){
        if(this.launchMissile('player',player,this.lockTarget)){
          this.missileAmmo--;this.missilesFired++;this.missileTimer=0.9;
        }else this.emit('missileDenied',{reason:'pool'});
      }else{
        this.emit('missileDenied',{reason:this.missileAmmo<=0?'ammo':
          this.lockState!=='locked'?'lock':'cooldown'});
      }
    }
    // Slow arcade resupply so a long mission never soft-locks.
    if(!this.mission||this.state==='active'){
      if(this.missileAmmo<4)this.missileReload+=dt;
      if(this.missileReload>45){this.missileReload=0;
        if(this.missileAmmo<4){this.missileAmmo++;this.emit('resupply',{what:'missile'});}}
      if(this.cannonAmmo<120)this.cannonAmmo=Math.min(650,this.cannonAmmo+dt*9);
    }
  }

  // ---------- enemy AI ----------
  aiDecide(e,player,dt){
    const f=e.flight,diff=this.diff();
    e.integrity=integrityOf(f);
    const rel=V.sub(player.pos,f.pos),dist=V.len(rel);
    const playerFwd=Q.rot(player.q,[0,0,-1]);
    const toEnemy=V.mul(V.sub(f.pos,player.pos),1/Math.max(dist,1));
    const playerAiming=V.dot(playerFwd,toEnemy)>0.985&&dist<2600;
    const missileInbound=this.missiles.some(m=>m.active&&m.owner==='player'&&m.target===e);
    if(e.dead){e.state='dead';return;}
    if(e.integrity<0.52||f.health.engine<=0.12||f.health.body<0.3){e.state='retreat';}
    else if(this.shouldEvade(e,missileInbound||playerAiming||e.hitFlash>0,diff,dt)){
      if(e.state!=='evade'){e.evadeDir=Math.random()<0.5?-1:1;
        e.evadeTimer=1.25+Math.random()*1.1;e.evadeCd=3.2;}
      e.state='evade';
    }else if(e.state==='evade'&&e.evadeTimer>0){/* keep evading */}
    else if(dist>diff.fireRange*1.7)e.state='intercept';
    else e.state='attack';
    e.hitFlash=Math.max(0,e.hitFlash-dt);
  }
  // Reaction time + cooldown: an enemy does not instantly break the moment
  // the player points at it, and cannot chain evasions forever.
  shouldEvade(e,threatened,diff,dt){
    e.evadeCd=Math.max(0,(e.evadeCd||0)-dt);
    if(threatened)e.threatTimer=(e.threatTimer||0)+dt;
    else e.threatTimer=Math.max(0,(e.threatTimer||0)-dt*1.5);
    if(e.state==='evade')return e.evadeTimer>0;
    return e.threatTimer>diff.reaction&&e.evadeCd<=0
      &&Math.random()<diff.evade+0.3;
  }
  aiControl(e,player,dt){
    const f=e.flight,diff=this.diff();
    const input={pitch:0,roll:0,yaw:0,throttle:0.78,brake:false,boost:false};
    if(e.dead){
      // Dead aircraft: no thrust, slow spin, nose drops — a convincing fall.
      input.throttle=0;input.roll=0.55*e.evadeDir;input.pitch=-0.25;
      return input;
    }
    const rel=V.sub(player.pos,f.pos),dist=V.len(rel);
    let aim;
    const speedCap=diff.aggression;
    if(e.state==='retreat'){
      aim=V.add(f.pos,V.mul(V.norm(V.sub(f.pos,player.pos)),4000));
      aim[1]=Math.max(aim[1],900);
      input.throttle=1;
    }else if(e.state==='evade'){
      e.evadeTimer-=dt;
      const side=Q.rot(f.q,[e.evadeDir,0,0]);
      aim=V.add(f.pos,V.add(V.mul(side,2600),[0,(e.seed%2?650:-420),0]));
      input.throttle=1;input.boost=true;
    }else{
      // Pursuit with lead; offset the aim point so enemies weave and do not
      // fly a perfect rail into the player (break-off when too close).
      const weave=Math.sin(this.time*1.05+e.seed)*130*(1.15-diff.aggression*0.45)*clamp((dist-700)/1800,0.25,1);
      const side=Q.rot(player.q,[1,0,0]);
      aim=dist<2600?leadPoint(f.pos,f.vel,player.pos,player.vel,300):player.pos.slice();
      aim=V.add(aim,V.mul(side,weave));
      if(dist<520){ // overshoot break: climb away and come back around
        aim=V.add(f.pos,V.add(Q.rot(f.q,[e.evadeDir*1800,700,0]),[0,0,0]));
      }
      const desiredSpeed=dist>2600?338:dist>900?275:222;
      input.throttle=clamp(0.62+(desiredSpeed-f.tas)/110,0.2,1);
      if(f.tas>desiredSpeed+38)input.airbrake=true;
      if(dist>900)input.boost=true;
    }
    // Terrain floor: never dive into the island.
    const ground=Math.max(0,this.world.height(f.pos[0],f.pos[2]));
    aim[1]=clamp(aim[1],420,5200);
    if(e.state==='attack'||e.state==='intercept')
      aim[1]=clamp(aim[1],player.pos[1]-480,player.pos[1]+480);
    if(f.pos[1]<ground+620)aim[1]=Math.max(aim[1],ground+720);
    // Convert aim point to stick commands in body frame.
    const local=Q.rot(Q.conj(f.q),V.sub(aim,f.pos));
    const yawErr=Math.atan2(local[0],-local[2]);
    const pitchErr=Math.atan2(local[1],Math.hypot(local[0],local[2]));
    const eul=Q.toEuler(f.q);
    const maxBank=(1.05+0.45*speedCap)*(e.integrity<0.6?0.72:1);
    const desiredBank=clamp(yawErr*1.65,-maxBank,maxBank);
    input.roll=clamp((desiredBank-eul.phi)*3.4,-1,1);
    // Pull through the bank to actually turn; climb/dive toward the aim.
    const bankPull=Math.abs(Math.sin(eul.phi))*0.38*clamp((f.ias-115)/70,0,1);
    const pitchCap=0.4+0.34*speedCap;   // difficulty = how hard they pull (was a passive 0.23-0.43)
    input.pitch=clamp(pitchErr*1.6+bankPull*0.8
      +clamp((aim[1]-f.pos[1])/850-f.vel[1]/175,-0.3,0.3),-0.45,pitchCap);
    // Hard terrain floor: pull up regardless of the pursuit geometry.
    const agl=f.pos[1]-ground;
    if(agl<520){input.pitch=Math.max(input.pitch,0.34);input.throttle=1;
      input.roll=clamp(-eul.phi*1.6,-1,1);}
    if(agl<300&&f.vel[1]<-18)input.pitch=Math.max(input.pitch,0.55);
    if(f.ias<140)input.pitch=Math.min(input.pitch,0.16);
    if(f.ias<110&&agl>520)input.pitch=Math.min(input.pitch,0.02);  // avoid AI stall suicide
    if(f.ias>330)input.throttle=Math.min(input.throttle,0.55);
    input.yaw=clamp(yawErr*0.45,-0.6,0.6);
    // Damaged enemies genuinely fly worse: less authority, lower speed.
    if(e.integrity<0.65){input.pitch*=0.75;input.roll*=0.8;
      input.throttle=Math.min(input.throttle,0.82);}
    return input;
  }
  aiWeapons(e,player,dt){
    if(this.mission&&this.state!=='active')return;
    const f=e.flight,diff=this.diff();
    e.pause-=dt;e.missileCd-=dt;
    if(e.dead||e.state==='retreat'||e.state==='evade')return;
    const rel=V.sub(player.pos,f.pos),dist=V.len(rel);
    const fwd=Q.rot(f.q,[0,0,-1]);
    const aim=leadPoint(f.pos,f.vel,player.pos,player.vel,980);
    const aimDir=V.norm(V.sub(aim,f.pos));
    const ang=Math.acos(clamp(V.dot(fwd,aimDir),-1,1));
    const canFire=dist>260&&dist<diff.fireRange&&ang<diff.aimDeg*DEG
      &&e.integrity>0.45&&!player.crashed;
    if(canFire&&e.pause<=0){
      e.burst+=dt;
      e.fireTimer=(e.fireTimer||0)-dt;
      while(e.fireTimer<=0){
        e.fireTimer+=1/11;
        if(this.fireCannon(e,f,aimDir,diff.spread,diff.damage))
          this.emit('shot',{owner:e});
      }
      if(e.burst>diff.burst){e.burst=0;e.pause=diff.pause*(0.8+Math.random()*0.5);}
    }else{e.burst=0;e.fireTimer=0;}
    // Hard difficulty: occasional guided missile from behind the player.
    if(diff.missiles&&e.missileCd<=0&&dist>900&&dist<5200&&ang<0.3&&e.integrity>0.6){
      const behind=V.dot(Q.rot(player.q,[0,0,-1]),V.mul(rel,1/dist))>0.25;
      if(behind&&this.launchMissile(e,f,'player'))e.missileCd=16+Math.random()*8;
    }
  }

  // ---------- damage / destruction ----------
  damageEnemy(e,zone,amount,owner){
    if(e.dead)return;
    e.flight.damage(zone,amount,'Impacto');
    e.lastHitBy=owner;e.lastHitAt=this.time;e.hitFlash=0.35;
    e.integrity=integrityOf(e.flight);
    this.emit('enemyHit',{enemy:e,zone,amount});
    const f=e.flight;
    const h=f.health;
    const destroyed=f.crashed||e.integrity<0.34||h.body<=0.1
      ||h.lwing<=0.02||h.rwing<=0.02||h.tail<=0.02
      ||(f.isTwin()?(h.engineL<=0.04&&h.engineR<=0.04):h.engine<=0.04);
    if(destroyed)this.killEnemy(e,owner);
  }
  killEnemy(e,owner){
    if(e.dead)return;
    e.dead=true;e.state='dead';e.removeTimer=14;
    const f=e.flight;
    // Fatal fire on the way down; the airframe keeps falling with physics.
    f.fire.body=Math.max(f.fire.body,0.85);
    if(f.isTwin())f.fire.engineL=Math.max(f.fire.engineL,0.7);
    else f.fire.engine=Math.max(f.fire.engine,0.7);
    if(this.selected===e){this.selected=null;this.lockProgress=0;this.lockState='none';}
    if(this.lockTarget===e)this.lockTarget=null;
    let gained=0;
    const credited=owner==='player'&&this.time-(e.lastHitAt==null?-99:e.lastHitAt)<25;
    if(this.mission&&this.state==='active'){
      if(credited){this.kills++;gained=Math.round(1000*this.diff().scoreMul);}
      else this.neutralized++;   // driven off / crashed: objective progresses
      this.score+=gained;
    }
    this.emit('kill',{enemy:e,owner,score:gained});
    this.checkMissionEnd();
  }
  checkMissionEnd(){
    if(!this.mission||this.state!=='active')return;
    const m=this.mission;
    const patrolDone=m.type!=='patrol'||this.waypointIdx>=this.waypoints.length;
    if(this.kills+this.neutralized>=m.kills&&patrolDone){
      this.state='complete';
      const timeBonus=m.time>0?Math.round(Math.max(0,m.time-this.missionTime)*4):0;
      const accBonus=this.shots>0?Math.round(500*Math.min(1,this.cannonHits/Math.max(1,this.shots))):0;
      this.score+=1500+timeBonus+accBonus;
      this.endReason='Todos os objetivos cumpridos.';
      this.emit('missionEnd',{win:true,score:this.score});
    }
  }
  failMission(reason){
    if(!this.mission||this.state!=='active')return;
    this.state='failed';this.endReason=reason;
    this.emit('missionEnd',{win:false,score:this.score,reason});
  }

  // ---------- projectiles / missiles ----------
  stepProjectiles(dt,player){
    for(const p of this.projectiles){
      if(!p.active)continue;
      p.life-=dt;
      const a=p.pos.slice();
      p.vel[1]-=9.81*0.35*dt;                       // slight drop, arcade
      p.pos=V.add(p.pos,V.mul(p.vel,dt));
      if(p.life<=0){p.active=false;continue;}
      // Ground/sea impact.
      const ground=Math.max(0,this.world.height(p.pos[0],p.pos[2]));
      if(p.pos[1]<ground+0.5){p.active=false;
        this.emit('impact',{pos:p.pos.slice(),ground:true});continue;}
      if(p.owner==='player'){
        for(const e of this.enemies){
          if(e.dead||e.state==='gone')continue;
          const hit=segmentHitEllipsoid(a,p.pos,e.flight.pos,e.flight.q,e.radii);
          if(hit){
            p.active=false;this.hits++;this.cannonHits++;
            const zone=zoneAtLocal(hit.local,e.def.twin);
            const base=zone==='body'?0.07:zone.indexOf('engine')===0?0.09:
              zone==='tail'?0.075:0.06;
            this.emit('impact',{pos:p.pos.slice(),enemy:e,zone});
            this.damageEnemy(e,zone,base,'player');
            break;
          }
        }
      }else if(!player.crashed){
        const hit=segmentHitEllipsoid(a,p.pos,player.pos,player.q,radiiOf(player.def));
        if(hit){
          p.active=false;
          const zone=zoneAtLocal(hit.local,player.def.twin);
          player.damage(zone,0.045*p.dmg,'Fogo inimigo');
          this.emit('playerHit',{zone,pos:p.pos.slice()});
        }
      }
    }
  }
  stepMissiles(dt,player){
    for(const m of this.missiles){
      if(!m.active)continue;
      m.life-=dt;m.trail-=dt;
      const targetFlight=m.target==='player'?player:
        (m.target&&m.target.flight);
      const targetDead=m.target==='player'?player.crashed:
        (!m.target||m.target.dead||m.target.state==='gone');
      if(m.life<=0||targetDead){
        m.active=false;
        this.emit('missileEnd',{missile:m,hit:false});
        continue;
      }
      const rel=V.sub(targetFlight.pos,m.pos),dist=V.len(rel);
      const speed=V.len(m.vel);
      // Seeker field of view: hard evasion can break the track.
      const seekerAng=Math.acos(clamp(V.dot(V.mul(m.vel,1/Math.max(speed,1)),
        V.mul(rel,1/Math.max(dist,1))),-1,1));
      if(seekerAng>1.05)m.lost+=dt;else m.lost=Math.max(0,m.lost-dt*2);
      if(m.lost>0.45)m.life=Math.min(m.life,2.5);
      const aim=leadPoint(m.pos,m.vel,targetFlight.pos,targetFlight.vel,Math.max(speed,320));
      const desired=V.mul(V.norm(V.sub(aim,m.pos)),Math.min(680,speed+340*dt));
      const turn=m.lost>0.45?0:2.6;                 // rad/s-ish steering gain
      const dv=V.sub(desired,m.vel);
      const maxDv=turn*Math.max(speed,200)*dt;
      const dvLen=V.len(dv);
      m.vel=V.add(m.vel,dvLen>maxDv?V.mul(dv,maxDv/dvLen):dv);
      m.pos=V.add(m.pos,V.mul(m.vel,dt));
      if(m.trail<=0){m.trail=0.022;this.emit('missileTrail',{missile:m});}
      const ground=Math.max(0,this.world.height(m.pos[0],m.pos[2]));
      if(m.pos[1]<ground+1){
        m.active=false;this.emit('explosion',{pos:m.pos.slice(),small:true});
        continue;
      }
      // Proximity fuse.
      if(dist<20){
        m.active=false;
        this.emit('explosion',{pos:m.pos.slice(),enemy:m.target==='player'?null:m.target});
        if(m.owner==='player'&&m.target!=='player'){
          this.hits++;
          const e=m.target,local=Q.rot(Q.conj(e.flight.q),V.sub(m.pos,e.flight.pos));
          const zone=zoneAtLocal(local,e.def.twin);
          this.damageEnemy(e,zone,0.62,'player');
          this.damageEnemy(e,'body',0.3,'player');
          if(!e.dead)this.damageEnemy(e,zone==='lwing'?'tipL':zone==='rwing'?'tipR':'tail',0.2,'player');
        }else if(m.target==='player'){
          const local=Q.rot(Q.conj(player.q),V.sub(m.pos,player.pos));
          const zone=zoneAtLocal(local,player.def.twin);
          player.damage(zone,0.20*this.diff().damage,'Míssil inimigo');
          player.damage('body',0.08*this.diff().damage,'Míssil inimigo');
          this.emit('playerHit',{zone,pos:m.pos.slice(),missile:true});
        }
      }
    }
  }

  // ---------- main update ----------
  update(dt,player,controls){
    this.time+=dt;
    if(this.mission&&this.state==='active'){
      this.missionTime+=dt;
      if(this.mission.time>0&&this.missionTime>this.mission.time)
        this.failMission('Tempo esgotado.');
      if(player.crashed)this.failMission('Aeronave perdida: '+player.crashReason);
      if(this.state!=='active'){/* ended this tick: no waypoint/wave credit */}
      else if(this.mission.type==='patrol'&&this.waypointIdx<this.waypoints.length){
        const wp=this.waypoints[this.waypointIdx];
        if(V.len(V.sub(player.pos,wp))<540){
          this.waypointIdx++;this.score+=300;
          this.emit('waypoint',{idx:this.waypointIdx,total:this.waypoints.length});
          this.checkMissionEnd();
        }
      }
      // Wave pacing: next wave quickly when the sky clears, and overlap
      // the following wave while one hostile remains so the fight never
      // goes quiet waiting for a lone straggler (caps still respected).
      const aliveN=this.aliveEnemies().length;
      const remaining=this.mission.kills-(this.kills+this.neutralized);
      if(this.state==='active'&&remaining>0
         &&(aliveN===0||(aliveN<=1&&this.wave<this.mission.waves))){
        this.spawnTimer-=dt;
        if(this.spawnTimer<=0){this.spawnTimer=0.8;this.spawnWave(player);}
      }else this.spawnTimer=aliveN===0?0.8:1.6;
    }
    this.playerWeapons(dt,player,controls||{});
    this.updateLock(dt,player);
    // Fixed substeps for enemy physics/projectiles (same 1/120 as player).
    this.acc+=dt;
    let n=0;
    while(this.acc>=PHYS.dt&&n++<14){
      this.acc-=PHYS.dt;
      for(const e of this.enemies){
        if(e.state==='gone')continue;
        // Anti-softlock leash: a fleeing player cannot outrun the mission
        // forever — a far interceptor repositions ahead as a fresh merge.
        if(!e.dead&&e.state==='intercept'
           &&V.len(V.sub(e.flight.pos,player.pos))>9500){
          const fwd=Q.rot(player.q,[0,0,-1]),side=Q.rot(player.q,[1,0,0]);
          const pos=V.add(player.pos,V.add(V.mul(fwd,4600),
            V.mul(side,(e.id%2?1:-1)*900)));
          pos[1]=Math.max(clamp(player.pos[1]+200,800,4200),
            this.world.height(pos[0],pos[2])+520);
          e.flight.pos=pos;
          e.flight.q=Q.euler(Math.atan2(player.pos[0]-pos[0],
            -(player.pos[2]-pos[2])),0,0);
          e.flight.vel=Q.rot(e.flight.q,[0,0,-210]);
          e.flight.prev={pos:pos.slice(),q:e.flight.q.slice()};
          this.emit('enemyReposition',{enemy:e});
        }
        e.stateTime+=PHYS.dt;
        e.decideTimer-=PHYS.dt;
        if(e.decideTimer<=0){e.decideTimer=0.08;this.aiDecide(e,player,0.08);}
        const raw=this.aiControl(e,player,PHYS.dt);
        const input=e.assist.process(raw,e.flight,PHYS.dt);
        e.flight.airbrake=!!raw.airbrake;
        e.flight.step(PHYS.dt,input);
        // Drain enemy flight events (detach etc.) for the game shell.
        for(const ev of e.flight.events.splice(0))
          this.emit('enemyEvent',{enemy:e,event:ev});
        if(!e.dead&&e.flight.crashed)this.killEnemy(e,e.lastHitBy);
        if(e.dead){
          e.removeTimer-=PHYS.dt;
          const ground=Math.max(0,this.world.height(e.flight.pos[0],e.flight.pos[2]));
          if(e.flight.pos[1]<=ground+3||e.removeTimer<=0){
            if(e.state!=='gone'){
              e.state='gone';
              if(e.flight.pos[1]<=ground+60)
                this.emit('explosion',{pos:e.flight.pos.slice(),enemy:e,final:true});
            }
          }
        }
        // Retreat despawn far away counts as driven off (no kill credit,
        // but the wave can proceed; mission kills still required).
        if(e.state==='retreat'&&V.len(V.sub(e.flight.pos,player.pos))>15000){
          e.state='gone';e.dead=true;
          if(this.mission&&this.state==='active')this.neutralized++;
          this.emit('enemyRetreated',{enemy:e});
          this.checkMissionEnd();
        }
      }
      this.stepProjectiles(PHYS.dt,player);
      this.stepMissiles(PHYS.dt,player);
    }
    if(this.acc>0.25)this.acc=0;
    // Aircraft-vs-aircraft collision: heavy zonal damage both ways.
    this.collisionCd=Math.max(0,(this.collisionCd||0)-dt);
    if(!player.crashed&&this.collisionCd<=0)for(const e of this.aliveEnemies()){
      if(V.len(V.sub(e.flight.pos,player.pos))<15){
        this.collisionCd=1.2;
        player.damage('body',0.22,'Colisão aérea');
        player.damage('lwing',0.12,'Colisão aérea');
        this.damageEnemy(e,'body',0.3,'player');
        this.emit('playerHit',{zone:'body',pos:player.pos.slice(),collision:true});
        break;
      }
    }
    for(const e of this.enemies)this.aiWeapons(e,player,dt);
    // Threat level for HUD/RWR: enemy firing solution or inbound missile.
    let threat=0;
    for(const e of this.aliveEnemies()){
      const rel=V.sub(player.pos,e.flight.pos),dist=V.len(rel);
      const fwd=Q.rot(e.flight.q,[0,0,-1]);
      const ang=Math.acos(clamp(V.dot(fwd,V.mul(rel,1/Math.max(dist,1))),-1,1));
      if(dist<2400&&ang<0.14)threat=Math.max(threat,1);
      else if(dist<4200&&ang<0.4)threat=Math.max(threat,0.5);
    }
    if(this.missiles.some(m=>m.active&&m.target==='player'&&m.lost<=0.45))threat=2;
    if(threat>this.threat&&threat>=1)this.emit('threat',{level:threat});
    this.threat=threat;
    // Compact gone enemies occasionally (not every frame).
    if(this.enemies.some(e=>e.state==='gone'))
      this.enemies=this.enemies.filter(e=>e.state!=='gone');
  }
  // Radar contacts relative to player heading (heading-up scope).
  radarContacts(player,range){
    const e=Q.toEuler(player.q);
    const cos=Math.cos(-e.psi),sin=Math.sin(-e.psi);
    return this.aliveEnemies().map(en=>{
      const dx=en.flight.pos[0]-player.pos[0],dz=en.flight.pos[2]-player.pos[2];
      const dist=Math.hypot(dx,dz);
      // Rotate world offset into heading-up frame (forward = -y on scope).
      const rx=dx*cos-dz*sin,rz=dx*sin+dz*cos;
      return {enemy:en,x:clamp(rx/range,-1,1),y:clamp(rz/range,-1,1),
        dist,altDiff:en.flight.pos[1]-player.pos[1],
        locked:this.lockTarget===en&&this.lockState==='locked',
        selected:this.selected===en};
    });
  }
  summary(){
    return {score:this.score,kills:this.kills,neutralized:this.neutralized,shots:this.shots,hits:this.hits,
      accuracy:this.shots?Math.min(1,this.cannonHits/this.shots):0,missiles:this.missilesFired,
      time:this.missionTime,win:this.state==='complete',reason:this.endReason};
  }
}
