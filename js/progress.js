'use strict';
/**
 * Operação Final — pilot profile, statistics, achievements and ranks.
 *
 * Pure data logic (no DOM, no storage): the shell owns persistence, this
 * module owns shape validation and every derived value, so corrupt or
 * legacy saves are sanitised in exactly one place and the rules are
 * unit-testable headless. Everything works offline; nothing here talks
 * to a server.
 *
 * Save format v2 (localStorage 'mac-progress-v1', same key as before so
 * existing players keep unlocks/best/totalScore):
 *   { unlocked, best:{missionId:score}, totalScore,      // legacy fields
 *     grades:{missionId:'S'|'A'|'B'|'C'},                 // best grade
 *     stats:{...counters}, history:[...last 30 sorties],
 *     achievements:{id:true}, paints:[unlocked paint ids],
 *     tutorialDone:bool }
 */

// Paint schemes. 'padrao' is always available; the rest are campaign
// rewards (never monetised). Tint multiplies the airframe paint in the
// lit shader via uTint, so no new geometry or textures are needed.
const PAINTS=[
  {id:'padrao', name:'Padrão da esquadrilha', tint:[1,1,1], unlock:'Disponível desde o início'},
  {id:'deserto',name:'Areia do deserto',      tint:[1.35,1.12,0.72], unlock:'Complete a missão 2 · Defesa da Base'},
  {id:'oceano', name:'Azul oceânico',         tint:[0.62,0.85,1.3],  unlock:'Complete a missão 3 · Patrulha Armada'},
  {id:'noturno',name:'Preto noturno',         tint:[0.42,0.46,0.55], unlock:'Complete a missão 4 · Céu Hostil'},
  {id:'aurora', name:'Aurora dourada',        tint:[1.45,1.05,0.55], unlock:'Complete a campanha (missão 6)'}
];
function paintById(id){return PAINTS.find(p=>p.id===id)||PAINTS[0];}

// Pilot ranks by total score. Cosmetic progression only.
const RANKS=[
  {min:0,     name:'Cadete'},
  {min:4000,  name:'Aspirante'},
  {min:10000, name:'Tenente'},
  {min:20000, name:'Capitão'},
  {min:35000, name:'Major'},
  {min:55000, name:'Coronel'},
  {min:85000, name:'Ás da Aurora'}
];
function rankOf(totalScore){
  let r=RANKS[0],next=null;
  for(let i=0;i<RANKS.length;i++){
    if(totalScore>=RANKS[i].min)r=RANKS[i];
    else{next=RANKS[i];break;}
  }
  return {name:r.name,next:next?next.name:null,
    toNext:next?next.min-totalScore:0,
    frac:next?clamp((totalScore-r.min)/(next.min-r.min),0,1):1};
}

// Achievements: evaluated from stats + the finished sortie. Each check
// receives (stats, sortie) and returns true when earned. IDs are stable
// forever (they live in saves).
const ACHIEVEMENTS=[
  {id:'primeiro-voo',   name:'Primeiro voo',        desc:'Decole e voe pela primeira vez',
    check:s=>s.flights>=1},
  {id:'treino',         name:'Piloto treinado',     desc:'Complete o treino guiado',
    check:(s,x)=>!!x.tutorial},
  {id:'primeiro-abate', name:'Primeiro abate',      desc:'Derrube seu primeiro hostil',
    check:s=>s.kills>=1},
  {id:'as-cinco',       name:'Mão quente',          desc:'5 abates no total',
    check:s=>s.kills>=5},
  {id:'as-vinte',       name:'Ás',                  desc:'20 abates no total',
    check:s=>s.kills>=20},
  {id:'missao-limpa',   name:'Voltou inteiro',      desc:'Complete uma missão sem dano grave',
    check:(s,x)=>!!(x.win&&x.integrity>=0.85)},
  {id:'so-canhao',      name:'Só no canhão',        desc:'Complete uma missão sem lançar mísseis',
    check:(s,x)=>!!(x.win&&x.missiles===0&&x.kills>0)},
  {id:'precisao',       name:'Mira de elite',       desc:'Precisão de canhão de 40% ou mais numa missão vencida',
    check:(s,x)=>!!(x.win&&x.shots>=40&&x.accuracy>=0.4)},
  {id:'grau-s',         name:'Desempenho S',        desc:'Termine uma missão com avaliação S',
    check:(s,x)=>x.grade==='S'},
  {id:'campanha',       name:'Operação completa',   desc:'Complete a última missão da campanha',
    check:(s,x)=>!!(x.win&&x.missionIndex>=5)},
  {id:'pouso-suave',    name:'Toque de pluma',      desc:'Pouse com avaliação Suave',
    check:s=>s.smoothLandings>=1},
  {id:'sobrevivente',   name:'Trouxe de volta',     desc:'Pouse com a aeronave crítica (integridade abaixo de 45%)',
    check:(s,x)=>!!x.landedCritical},
  {id:'sinalizador',    name:'Enganou o míssil',    desc:'Desvie um míssil inimigo com sinalizadores',
    check:s=>s.flaresEffective>=1},
  {id:'veterano',       name:'Veterano',            desc:'10 missões completadas',
    check:s=>s.missionsWon>=10},
  {id:'maratonista',    name:'Horas de voo',        desc:'30 minutos de voo acumulados',
    check:s=>s.flightSeconds>=1800}
];

function emptyStats(){
  return {flights:0,flightSeconds:0,missionsFlown:0,missionsWon:0,
    kills:0,neutralized:0,shots:0,cannonHits:0,missilesFired:0,
    deaths:0,landings:0,smoothLandings:0,flaresUsed:0,flaresEffective:0,
    bestStreak:0};
}
function emptyProfile(){
  return {unlocked:1,best:{},totalScore:0,grades:{},stats:emptyStats(),
    history:[],achievements:{},paints:['padrao'],tutorialDone:false};
}

const _num=(v,lo,hi,fb)=>Number.isFinite(+v)&&v!==null&&v!==''?clamp(+v,lo,hi):fb;
const _int=(v,lo,hi,fb)=>Math.floor(_num(v,lo,hi,fb));

/**
 * Validate any parsed save (legacy v1, v2, corrupt, hostile) into a
 * complete v2 profile. Never throws, never unlocks everything from
 * NaN/garbage: unknown fields are dropped, numbers are clamped,
 * mission ids are whitelisted against the campaign.
 */
function sanitizeProfile(raw,missionIds){
  const p=emptyProfile();
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return p;
  const ids=Array.isArray(missionIds)&&missionIds.length?missionIds:[];
  p.unlocked=_int(raw.unlocked,1,Math.max(1,ids.length),1);
  p.totalScore=_int(raw.totalScore,0,1e9,0);
  if(raw.best&&typeof raw.best==='object')
    for(const id of ids){
      const v=_int(raw.best[id],0,1e9,0);
      if(v>0)p.best[id]=v;
    }
  if(raw.grades&&typeof raw.grades==='object')
    for(const id of ids)
      if(['S','A','B','C'].includes(raw.grades[id]))p.grades[id]=raw.grades[id];
  if(raw.stats&&typeof raw.stats==='object')
    for(const k of Object.keys(p.stats))
      p.stats[k]=_num(raw.stats[k],0,1e9,0);
  if(Array.isArray(raw.history))
    p.history=raw.history.slice(-30).filter(h=>h&&typeof h==='object')
      .map(h=>({
        mission:ids.includes(h.mission)?h.mission:'livre',
        win:!!h.win,score:_int(h.score,0,1e9,0),
        kills:_int(h.kills,0,999,0),grade:['S','A','B','C'].includes(h.grade)?h.grade:'',
        aircraft:h.aircraft==='vanta'?'vanta':'kestrel',
        difficulty:['easy','normal','hard'].includes(h.difficulty)?h.difficulty:'normal',
        time:_num(h.time,0,86400,0)
      }));
  if(raw.achievements&&typeof raw.achievements==='object')
    for(const a of ACHIEVEMENTS)if(raw.achievements[a.id])p.achievements[a.id]=true;
  if(Array.isArray(raw.paints))
    for(const id of raw.paints)
      if(PAINTS.some(pt=>pt.id===id)&&!p.paints.includes(id))p.paints.push(id);
  p.tutorialDone=!!raw.tutorialDone;
  return p;
}

/**
 * Mission grade from the finished sortie. S demands a clean, accurate,
 * fast win; losing is always C. Pure and deterministic for tests.
 * sortie: {win,score,kills,shots,accuracy,integrity,time,parTime,secondary}
 */
function gradeOf(sortie){
  if(!sortie||!sortie.win)return 'C';
  let pts=0;
  pts+=clamp(sortie.integrity==null?1:sortie.integrity,0,1)*40;      // brought it home
  pts+=clamp(sortie.accuracy||0,0,1)*30;                              // gunnery
  if(sortie.parTime>0)pts+=clamp(1-(sortie.time||0)/sortie.parTime,0,1)*20;
  else pts+=12;                                                       // untimed: neutral
  pts+=clamp((sortie.secondaryDone||0)/Math.max(1,sortie.secondaryTotal||1),0,1)*10;
  return pts>=82?'S':pts>=62?'A':pts>=42?'B':'C';
}
const GRADE_ORDER={C:0,B:1,A:2,S:3};
function betterGrade(a,b){
  if(!a)return b||'';
  if(!b)return a;
  return GRADE_ORDER[b]>GRADE_ORDER[a]?b:a;
}

/**
 * Fold one finished sortie into the profile: stats, best score/grade,
 * unlocks (next mission + paint rewards), history and achievements.
 * Returns {newAchievements:[defs], unlockedPaint:paint|null, grade}.
 * sortie: {mission,missionIndex,win,score,kills,neutralized,shots,
 *   cannonHits,accuracy,missiles,time,integrity,aircraft,difficulty,
 *   parTime,secondaryDone,secondaryTotal,tutorial,landedCritical}
 */
function recordSortie(profile,sortie,missionIds){
  const s=profile.stats;
  const grade=sortie.mission?gradeOf(sortie):'';
  s.flights++;
  s.flightSeconds+=Math.max(0,sortie.time||0);
  s.kills+=sortie.kills||0;
  s.neutralized+=sortie.neutralized||0;
  s.shots+=sortie.shots||0;
  s.cannonHits+=sortie.cannonHits||0;
  s.missilesFired+=sortie.missiles||0;
  if(sortie.died)s.deaths++;
  let unlockedPaint=null;
  if(sortie.mission){
    s.missionsFlown++;
    if(sortie.win){
      s.missionsWon++;
      profile.totalScore+=Math.max(0,sortie.score||0);
      const id=sortie.mission;
      profile.best[id]=Math.max(profile.best[id]||0,sortie.score||0);
      profile.grades[id]=betterGrade(profile.grades[id],grade);
      const idx=sortie.missionIndex==null?-1:sortie.missionIndex;
      if(idx>=0&&missionIds&&missionIds.length)
        profile.unlocked=Math.max(profile.unlocked,
          Math.min(missionIds.length,idx+2));
      // Paint rewards by campaign milestone (mission index completed).
      const reward={1:'deserto',2:'oceano',3:'noturno',5:'aurora'}[idx];
      if(reward&&!profile.paints.includes(reward)){
        profile.paints.push(reward);
        unlockedPaint=paintById(reward);
      }
    }
    profile.history.push({
      mission:sortie.mission,win:!!sortie.win,score:sortie.score||0,
      kills:sortie.kills||0,grade,aircraft:sortie.aircraft||'kestrel',
      difficulty:sortie.difficulty||'normal',time:sortie.time||0});
    if(profile.history.length>30)profile.history.splice(0,profile.history.length-30);
  }
  if(sortie.tutorial)profile.tutorialDone=true;
  const ctx=Object.assign({},sortie,{grade});
  const newAchievements=[];
  for(const a of ACHIEVEMENTS){
    if(profile.achievements[a.id])continue;
    let earned=false;
    try{earned=!!a.check(s,ctx);}catch(_){earned=false;}
    if(earned){profile.achievements[a.id]=true;newAchievements.push(a);}
  }
  return {newAchievements,unlockedPaint,grade};
}
