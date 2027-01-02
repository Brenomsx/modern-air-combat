'use strict';
/*
 * Beta-final regression suite (no dependencies).
 *
 * Loads the real scripts in the order index.html declares them, inside a
 * Node vm with DOM / WebGL / Canvas2D / WebAudio stubs, then exercises the
 * real startup path: Game construction, first frame, first audio update,
 * free flight and every mission, for both aircraft. It also pins the frozen
 * weapon rules, the Stage A particle budget, the no-shared-uniform shader
 * rule and per-run state reset.
 *
 * Run: node tests/run.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const scriptSrcs = [...indexHtml.matchAll(/<script[^>]+src="([^"]+)"/g)].map(m => m[1]);

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { passed++; }
  else { failed++; failures.push(name + (detail ? ' — ' + detail : '')); }
}
function eq(name, a, b) { check(name, a === b, `got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`); }
function near(name, a, b, eps) { check(name, Math.abs(a - b) <= eps, `got ${a}, want ~${b}`); }

// ---------------------------------------------------------------- stubs
function makeClassList() {
  const set = new Set();
  return {
    add: (...c) => c.forEach(x => set.add(x)),
    remove: (...c) => c.forEach(x => set.delete(x)),
    toggle: (c, force) => { if (force === undefined) force = !set.has(c); force ? set.add(c) : set.delete(c); return force; },
    contains: c => set.has(c),
  };
}
function makeCtx2d() {
  const grad = { addColorStop() {} };
  return new Proxy({}, {
    get(t, k) {
      if (k in t) return t[k];
      if (k === 'createRadialGradient' || k === 'createLinearGradient') return () => grad;
      if (k === 'measureText') return () => ({ width: 10 });
      return () => {};
    },
    set(t, k, v) { t[k] = v; return true; },
  });
}
function makeGL() {
  const consts = {};
  let nextConst = 1;
  const programs = new Map();
  const gl = new Proxy({}, {
    get(t, k) {
      if (k in t) return t[k];
      if (typeof k === 'string' && /^[A-Z][A-Z0-9_]+$/.test(k)) {
        if (!(k in consts)) consts[k] = nextConst++;
        return consts[k];
      }
      return () => {};
    },
    set(t, k, v) { t[k] = v; return true; },
  });
  Object.assign(gl, {
    createProgram: () => { const p = { shaders: [] }; programs.set(p, p); return p; },
    createShader: type => ({ type, src: '' }),
    shaderSource: (s, src) => { s.src = src; },
    attachShader: (p, s) => p.shaders.push(s),
    getShaderParameter: () => true,
    getShaderInfoLog: () => '',
    getProgramInfoLog: () => '',
    getProgramParameter: (p, param) => {
      const names = uniformOrAttribNames(p, param === gl.ACTIVE_UNIFORMS ? 'uniform' : 'attribute');
      p._names = p._names || {};
      p._names[param] = names;
      return names.length;
    },
    getActiveUniform: (p, i) => ({ name: (p._names[gl.ACTIVE_UNIFORMS] || [])[i] }),
    getActiveAttrib: (p, i) => ({ name: (p._names[gl.ACTIVE_ATTRIBUTES] || [])[i] }),
    getUniformLocation: () => ({}),
    getAttribLocation: (() => { let n = 0; return () => n++ % 4; })(),
    createBuffer: () => ({}),
    createTexture: () => ({}),
  });
  function uniformOrAttribNames(p, kind) {
    const names = new Set();
    for (const s of p.shaders) {
      const re = new RegExp(kind + '\\s+(?:(?:lowp|mediump|highp)\\s+)?\\w+\\s+(\\w+)', 'g');
      let m; while ((m = re.exec(s.src))) names.add(m[1]);
    }
    return [...names];
  }
  return gl;
}
let elSeq = 0;
function makeElement(tag, id) {
  const el = {
    tagName: (tag || 'div').toUpperCase(), id: id || '', children: [],
    style: {}, dataset: {}, hidden: false, disabled: false,
    textContent: '', innerHTML: '', value: '', checked: false, type: '',
    width: 300, height: 150, classList: makeClassList(), _listeners: {},
    setAttribute(k, v) { this['_attr_' + k] = String(v); },
    getAttribute(k) { return this['_attr_' + k]; },
    addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); },
    removeEventListener() {},
    appendChild(c) { this.children.push(c); return c; },
    blur() {}, focus() {}, click() { this.dispatch('click'); },
    dispatch(type, ev) {
      const e = Object.assign({ preventDefault() {}, currentTarget: this, target: this }, ev || {});
      for (const fn of this._listeners[type] || []) fn(e);
    },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 }),
    setPointerCapture() {},
    closest: () => null,
    getContext(kind) {
      if (kind === 'webgl' || kind === 'experimental-webgl') return this._gl || (this._gl = makeGL());
      return this._2d || (this._2d = makeCtx2d());
    },
  };
  elSeq++;
  return el;
}

function makeWorld(savedSettings, savedProgress) {
  const byId = {};
  for (const m of indexHtml.matchAll(/ id="([^"]+)"/g)) {
    if (!byId[m[1]]) byId[m[1]] = makeElement('div', m[1]);
  }
  // Tag/type/dataset fidelity for the controls bindUI reads.
  for (const m of indexHtml.matchAll(/<(\w+)([^>]*?)>/g)) {
    const attrs = m[2];
    const id = (attrs.match(/ id="([^"]+)"/) || [])[1];
    if (!id || !byId[id]) continue;
    const el = byId[id];
    el.tagName = m[1].toUpperCase();
    el.type = (attrs.match(/ type="([^"]+)"/) || [])[1] || (m[1] === 'select' ? 'select-one' : '');
    if (/\bhidden\b/.test(attrs)) el.hidden = true;
  }
  const dataPlane = [...indexHtml.matchAll(/data-plane="([^"]+)"/g)].map(m => {
    const el = makeElement('button'); el.dataset.plane = m[1]; return el;
  });
  const dataSet = [...indexHtml.matchAll(/<(select|input)([^>]*?)data-set="([^"]+)"/g)].map(m => {
    const el = makeElement(m[1]);
    el.dataset.set = m[3];
    el.type = (m[2].match(/ type="([^"]+)"/) || [])[1] || (m[1] === 'select' ? 'select-one' : 'text');
    return el;
  });
  const backBtns = [...indexHtml.matchAll(/class="back[^"]*"/g)].map(() => makeElement('button'));
  const store = {};
  if (savedSettings !== undefined) store['mac-settings-v2'] = savedSettings;
  if (savedProgress !== undefined) store['mac-progress-v1'] = savedProgress;
  const listeners = {};
  let rafCb = null;
  const audioParam = () => ({ value: 1,
    setValueAtTime(v) { this.value = v; },
    setTargetAtTime(v) { this.value = v; },
    exponentialRampToValueAtTime(v) {
      if (!(v > 0) || !(this.value > 0)) throw new Error('exponential ramp from/to <= 0');
      this.value = v;
    } });
  class FakeAudioContext {
    constructor() { this.currentTime = 0; this.sampleRate = 44100; this.destination = {}; }
    resume() { return Promise.resolve(); }
    createGain() { return { gain: audioParam(), connect() {} }; }
    createBuffer(ch, len) { return { getChannelData: () => new Float32Array(len) }; }
    createBufferSource() { return { buffer: null, loop: false, connect() {}, start() {}, stop() {} }; }
    createBiquadFilter() { return { type: '', frequency: audioParam(), Q: audioParam(), connect() {} }; }
    createOscillator() { return { type: '', frequency: audioParam(), connect() {}, start() {}, stop() {} }; }
  }
  const sandbox = {
    console, Math, JSON, Object, Array, Float32Array, Uint8Array, Map, Set, Promise,
    setTimeout, clearTimeout,
    innerWidth: 960, innerHeight: 440, devicePixelRatio: 2,
    navigator: {},
    location: { search: '' },
    screen: { orientation: { lock: () => Promise.resolve() } },
    performance: { now: () => 1000 },
    matchMedia: () => ({ matches: true }),
    localStorage: {
      getItem: k => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
    },
    requestAnimationFrame: cb => { rafCb = cb; return 1; },
    addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); },
    AudioContext: FakeAudioContext,
    document: {
      body: makeElement('body'),
      documentElement: makeElement('html'),
      activeElement: null,
      hidden: false,
      fullscreenElement: null,
      getElementById: id => byId[id] || (byId[id] = makeElement('div', id)),
      createElement: tag => makeElement(tag),
      querySelectorAll: sel => sel === '[data-plane]' ? dataPlane
        : sel === '[data-set]' ? dataSet
        : sel === '.back' ? backBtns : [],
      addEventListener: (type, fn) => { (listeners['doc:' + type] = listeners['doc:' + type] || []).push(fn); },
    },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const src of scriptSrcs) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, src), 'utf8'), sandbox, { filename: src });
  }
  return { sandbox, byId, store, listeners, getRaf: () => rafCb };
}

function newGame(savedSettings, savedProgress) {
  const w = makeWorld(savedSettings, savedProgress);
  const game = vm.runInContext('new Game()', w.sandbox);
  return { ...w, game };
}
function frames(game, n, dtMs) {
  let t = game.last;
  for (let i = 0; i < n; i++) { t += dtMs || 16.7; game.frame(t); }
}
const finite3 = v => Array.isArray(v) && v.every(Number.isFinite);

// One shared Game for most checks: World construction is the expensive part
// and reusing the shell also exercises run-to-run reset harder. A second,
// corrupt-save Game is built near the end.
const shared = newGame(JSON.stringify({ aircraft: 'kestrel', touch: true }),
  JSON.stringify({ unlocked: 6, best: {}, totalScore: 0 }));

// ------------------------------------------------------------ startup path
{
  const { game, sandbox } = shared;
  eq('game starts in menu', game.state, 'menu');
  check('menu visible', sandbox.document.getElementById('menu').hidden === false);
  frames(game, 5);
  check('first frames render without fatal', !game.dead);
  // First audio update for both aircraft (spoolRate TDZ regression class).
  for (const plane of ['kestrel', 'vanta']) {
    game.pickAircraft(plane);
    game.sound.start();
    game.sound.update(game.flight, false, true);
    game.sound.update(game.flight, true, true);
    check(`audio update ok (${plane})`, !!game.sound.ctx);
  }
  check('no NaN in menu flight', finite3(game.flight.pos));
}

// ------------------------------------------------- free flight, both planes
for (const plane of ['kestrel', 'vanta']) {
  for (const where of ['runway', 'air']) {
    const { game } = shared;
    game.pickAircraft(plane);
    game.startFlight(where);
    eq(`free flight state (${plane}/${where})`, game.state, 'flying');
    game.input.setThrottle(1);
    frames(game, 180); // ~3 s
    check(`flight stays finite (${plane}/${where})`, finite3(game.flight.pos) && finite3(game.flight.vel),
      JSON.stringify(game.flight.pos));
    check(`no fatal (${plane}/${where})`, !game.dead);
    game.pause(); eq(`pause (${plane}/${where})`, game.state, 'paused');
    frames(game, 3);
    game.resume(); eq(`resume (${plane}/${where})`, game.state, 'flying');
    game.toMenu(); eq(`back to menu (${plane}/${where})`, game.state, 'menu');
    eq(`combat cleared at menu (${plane}/${where})`, game.combat.enemies.length, 0);
    eq(`score cleared at menu (${plane}/${where})`, game.combat.score, 0);
  }
}

// ------------------------------------------------------- every mission runs
{
  const { game, sandbox } = shared;
  game.pickAircraft('vanta');
  const missions = vm.runInContext('MISSIONS.map(m=>m.id)', sandbox);
  eq('six campaign missions', missions.length, 6);
  for (const id of missions) {
    game.startMission(id);
    eq(`mission active (${id})`, game.combat.state, 'active');
    check(`mission spawns hostiles (${id})`, game.combat.enemies.length > 0);
    game.input.setThrottle(0.9);
    frames(game, 180); // ~3 s of combat
    check(`mission finite (${id})`, finite3(game.flight.pos) && !game.dead);
    // Dirty every per-run counter, then retry: nothing may leak.
    const c = game.combat;
    c.score = 9999; c.kills = 3; c.neutralized = 2; c.shots = 50; c.hits = 20;
    c.cannonHits = 20; c.missilesFired = 2; c.threat = 2; c.wave = 3;
    c.cannonAmmo = 3; c.cannonHeat = 0.9; c.missileAmmo = 0;
    game.startMission(id);
    eq(`retry score reset (${id})`, c.score, 0);
    eq(`retry kills reset (${id})`, c.kills + c.neutralized, 0);
    eq(`retry shots reset (${id})`, c.shots + c.hits + c.cannonHits + c.missilesFired, 0);
    eq(`retry threat reset (${id})`, c.threat, 0);
    eq(`retry cannon reset (${id})`, c.cannonAmmo, 650);
    eq(`retry missiles reset (${id})`, c.missileAmmo, 4);
    check(`retry lock cleared (${id})`, c.lockTarget === null && c.selected === null || c.lockProgress === 0);
    check(`retry projectiles cleared (${id})`, c.projectiles.every(p => !p.active) && c.missiles.every(m => !m.active));
    check(`retry events cleared (${id})`, c.events.every(e => ['missionStart','wave','enemySpawn'].includes(e.type)), c.events.map(e=>e.type).join(','));
    frames(game, 60);
    game.toMenu();
    eq(`menu after mission (${id})`, game.state, 'menu');
    eq(`mission cleared at menu (${id})`, game.combat.mission, null);
  }
  // Locked / invalid mission ids must not start anything.
  game.progress.unlocked = 1;
  game.startMission('waves');
  eq('locked mission does not start', game.state, 'menu');
  game.startMission('nao-existe');
  eq('invalid mission does not start', game.state, 'menu');
  check('invalid mission not saved as current', game.settings.mission !== 'nao-existe');
  game.progress.unlocked = 6;
}

// -------------------------------------------------------- frozen weapon rules
{
  const { game, sandbox } = shared;
  game.pickAircraft('kestrel');
  game.startMission('intercept');
  const c = game.combat, f = game.flight;
  // Lock-on: 1.15 s in the seeker cone.
  const e = c.enemies[0];
  e.flight.pos = [f.pos[0], f.pos[1], f.pos[2] - 3000];
  e.flight.vel = [0, 0, -190];
  c.selected = e; c.lockProgress = 0;
  c.updateLock(1.14, f);
  check('lock not complete before 1.15s', c.lockState !== 'locked', c.lockState + ' ' + c.lockProgress);
  c.updateLock(0.02, f);
  eq('lock complete at 1.15s', c.lockState, 'locked');
  // Missile resupply: 45 s.
  c.missileAmmo = 3; c.missileReload = 0;
  c.playerWeapons(44.9, f, {});
  eq('no missile before 45s', c.missileAmmo, 3);
  c.playerWeapons(0.2, f, {});
  eq('missile resupplied at 45s', c.missileAmmo, 4);
  // Cannon cadence: 11 shots/s.
  c.cannonAmmo = 650; c.cannonHeat = 0; c.overheated = false; c.cannonTimer = 0; c.shots = 0;
  for (let i = 0; i < 60; i++) c.playerWeapons(1 / 60, f, { fire: true });
  check('cannon cadence ~11/s', c.shots >= 10 && c.shots <= 12, 'shots=' + c.shots);
  // Regression: holding fire while overheated / empty must not bank a huge
  // cannonTimer that delays the next burst once the gun can fire again.
  c.overheated = true; c.cannonHeat = 1; c.cannonTimer = 0;
  for (let i = 0; i < 60; i++) c.playerWeapons(1 / 60, f, { fire: true }); // 1 s held, still overheated
  c.overheated = false; c.cannonHeat = 0; c.cannonAmmo = 650;
  const before = c.shots;
  c.playerWeapons(1 / 60, f, { fire: true });
  check('cannon fires immediately after overheat hold', c.shots > before,
    `timer=${c.cannonTimer}`);
  c.cannonAmmo = 0; c.cannonTimer = 0; c.state = 'complete'; // no resupply during the hold
  for (let i = 0; i < 60; i++) c.playerWeapons(1 / 60, f, { fire: true });
  c.state = 'active'; c.cannonAmmo = 650;
  const before2 = c.shots;
  c.playerWeapons(1 / 60, f, { fire: true });
  check('cannon fires immediately after empty hold', c.shots > before2,
    `timer=${c.cannonTimer}`);
  void sandbox;
}

// ------------------------------------------------------ particle budget (A)
{
  const { sandbox } = shared;
  const caps = vm.runInContext('[particleCaps(500),particleCaps(180),particleCaps(0),particleCaps(320)]', sandbox);
  eq('caps 500 damage', caps[0].damage, 260);
  eq('caps 500 vapour', caps[0].vapour, 40);
  eq('caps 500 contrail', caps[0].contrail, 200);
  eq('caps 180 all damage', caps[1].damage + caps[1].vapour + caps[1].contrail, 180);
  eq('caps 180 vapour zero', caps[1].vapour, 0);
  eq('caps 0 zero', caps[2].damage + caps[2].vapour + caps[2].contrail, 0);
  eq('caps sum to total', caps[3].damage + caps[3].vapour + caps[3].contrail, 320);
  const counts = vm.runInContext(`(() => {
    const ps = [];
    for (let i = 0; i < 400; i++) ps.push({cat:'damage', prio: i % 3});
    for (let i = 0; i < 200; i++) ps.push({cat:'vapour', prio:0});
    for (let i = 0; i < 400; i++) ps.push({cat:'contrail', prio:0});
    enforceParticleBudget(ps, 500);
    return countParticles(ps);
  })()`, sandbox);
  check('budget total respected', counts.total <= 500, JSON.stringify(counts));
  check('budget damage reserve respected', counts.damage <= 260, JSON.stringify(counts));
  check('budget vapour respected', counts.vapour <= 40, JSON.stringify(counts));
  check('budget contrail respected', counts.contrail <= 200, JSON.stringify(counts));
}

// ------------------------------------------------- shader uniform separation
{
  const { sandbox } = shared;
  const pairs = vm.runInContext(`[['lit',VS_LIT,FS_LIT],['sky',VS_SKY,FS_SKY],
    ['sea',VS_SEA,FS_SEA],['bill',VS_BILL,FS_BILL],['tex',VS_TEX,FS_TEX]]`, sandbox);
  const names = src => new Set([...src.matchAll(/uniform\s+(?:(?:lowp|mediump|highp)\s+)?\w+\s+(\w+)/g)].map(m => m[1]));
  for (const [name, vs, fs] of pairs) {
    const shared = [...names(vs)].filter(n => names(fs).has(n));
    eq(`no shared uniform (${name})`, shared.join(','), '');
  }
}

// ---------------------------------------------- damage events: physical only
for (const plane of ['kestrel', 'vanta']) {
  const { game } = shared;
  game.pickAircraft(plane);
  game.startFlight('air');
  const f = game.flight;
  f.events.length = 0;
  f.damage('engine', 0.5, 'teste');
  const stateParts = f.events.filter(e => e.type === 'damageState').map(e => e.data.part);
  if (plane === 'vanta') {
    check('twin aggregate engine emits no state event', !stateParts.includes('engine'), stateParts.join(','));
  } else {
    check('single mirrored engines emit no state event',
      !stateParts.includes('engineL') && !stateParts.includes('engineR'), stateParts.join(','));
  }
  f.repairAll();
  check(`repair restores health (${plane})`, Object.values(f.health).every(v => v === 1));
  check(`repair clears fire/detached (${plane})`,
    Object.values(f.fire).every(v => v === 0) && Object.values(f.detached).every(v => v === false));
}

// ------------------------------------------- saved settings/progress hardening
{
  const { game } = newGame(
    JSON.stringify({ aircraft: 'x', quality: 'ultra', time: 'noite', turbulence: 'furacao',
      assistLevel: 'turbo', sensitivity: 'abc', master: 'alto', engine: null, warn: 99,
      touch: 'sim', mode: 'arcade', mission: 'nao-existe', difficulty: 'impossivel', start: 'lua' }),
    JSON.stringify({ unlocked: 'muito', best: { intercept: 'mil' }, totalScore: '999' }));
  check('invalid aircraft sanitised', ['kestrel', 'vanta'].includes(game.settings.aircraft));
  check('invalid quality sanitised', ['low', 'medium', 'high'].includes(game.settings.quality));
  check('invalid assist sanitised', ['off', 'low', 'high'].includes(game.settings.assistLevel));
  check('volumes finite in range',
    [game.settings.master, game.settings.engine, game.settings.warn].every(v => Number.isFinite(v) && v >= 0 && v <= 1),
    JSON.stringify([game.settings.master, game.settings.engine, game.settings.warn]));
  check('sensitivity finite', Number.isFinite(game.input.sensitivity));
  check('invalid mission sanitised', game.settings.mission !== 'nao-existe');
  check('invalid difficulty sanitised', ['easy', 'normal', 'hard'].includes(game.settings.difficulty));
  check('progress unlocked sanitised', Number.isFinite(game.progress.unlocked) && game.progress.unlocked >= 1 && game.progress.unlocked <= 6,
    String(game.progress.unlocked));
  check('progress total sanitised', Number.isFinite(game.progress.totalScore));
  frames(game, 5);
  check('game runs with corrupt saves', !game.dead);
}

// ------------------------------------------------------------- assist reset
{
  const { game } = shared;
  game.pickAircraft('kestrel');
  game.startFlight('air');
  for (let i = 0; i < 30; i++) game.assist.process(
    { pitch: 1, roll: 1, yaw: 0, throttle: 0.8, brake: false, boost: false }, game.flight, 1 / 60);
  game.toMenu();
  game.startFlight('air');
  const out = game.assist.process(
    { pitch: 0, roll: 0, yaw: 0, throttle: 0.8, brake: false, boost: false }, game.flight, 1 / 60);
  check('assist has no stick memory across runs', Math.abs(out.pitch) < 0.2 && Math.abs(out.roll) < 0.2,
    JSON.stringify(out));
}


// ------------------------------------------------- mission end-to-end flows
{
  const { game } = shared;
  game.pickAircraft('kestrel');
  // Win by destroying the required hostiles through the real damage path.
  game.startMission('intercept');
  const c = game.combat;
  for (const e of [...c.enemies]) c.damageEnemy(e, 'body', 1, 'player');
  eq('mission completes on required kills', c.state, 'complete');
  check('win score includes completion bonus', c.score >= 1500, 'score=' + c.score);
  frames(game, 180); // result timer elapses -> result screen
  eq('result screen after win', game.state, 'result');
  check('next mission offered after win',
    game.progress.unlocked >= 2);
  // Patrol: waypoint + kills both required.
  game.startMission('patrol');
  eq('patrol starts with waypoints', c.waypoints.length, 3);
  for (const e of [...c.enemies]) c.damageEnemy(e, 'body', 1, 'player');
  check('patrol not complete without waypoints', c.state === 'active');
  game.flight.pos = c.waypoints[0].slice();
  frames(game, 5);
  eq('waypoint registered', c.waypointIdx, 1);
  game.flight.pos = c.waypoints[1].slice(); frames(game, 5);
  game.flight.pos = c.waypoints[2].slice(); frames(game, 5);
  eq('patrol completes with waypoints + kills', c.state, 'complete');
  // Timeout fails a timed mission.
  game.startMission('defense');
  c.missionTime = c.mission.time + 1;
  frames(game, 5);
  eq('timeout fails mission', c.state, 'failed');
  // Player crash fails the mission with a pt-BR reason.
  game.startMission('intercept');
  game.flight.crash('Impacto com o mar');
  frames(game, 5);
  eq('crash fails mission', c.state, 'failed');
  check('fail reason pt-BR', /Aeronave perdida/.test(c.endReason), c.endReason);
  frames(game, 240);
  eq('result screen after fail', game.state, 'result');
  game.toMenu();
  // Free-flight objectives progress and reset.
  game.startFlight('air');
  check('air start objectives pre-done', game.objectives[0].done && game.objectives[1].done);
  game.flight.pos[1] = 2000;
  frames(game, 5);
  check('climb objective completes', game.objectives[2].done);
  game.startFlight('runway');
  check('objectives reset on new flight', !game.objectives[0].done && !game.objectives[2].done);
  game.toMenu();
}


// ------------------------------------------------------------ combat soak
for (const diff of ['easy', 'normal', 'hard']) {
  const { game } = shared;
  game.settings.difficulty = diff;
  game.pickAircraft(diff === 'hard' ? 'vanta' : 'kestrel');
  game.startMission('waves');
  game.input.setThrottle(0.95);
  let maxEnemies = 0, maxProj = 0, maxMsl = 0;
  for (let i = 0; i < 1800; i++) { // 30 s simulated
    game.simulate(1 / 60);
    maxEnemies = Math.max(maxEnemies, game.combat.enemies.length);
    maxProj = Math.max(maxProj, game.combat.projectiles.filter(x => x.active).length);
    maxMsl = Math.max(maxMsl, game.combat.missiles.filter(x => x.active).length);
    if (game.state !== 'flying') break;
  }
  check(`soak finite (${diff})`, finite3(game.flight.pos) && !game.dead, JSON.stringify(game.flight.pos));
  check(`soak enemy cap (${diff})`, maxEnemies <= 6, 'max=' + maxEnemies);
  check(`soak projectile pool (${diff})`, maxProj <= 192, 'max=' + maxProj);
  check(`soak missile pool (${diff})`, maxMsl <= 24, 'max=' + maxMsl);
  check(`soak enemies finite (${diff})`,
    game.combat.enemies.every(e => finite3(e.flight.pos)));
  game.toMenu();
}
shared.game.settings.difficulty = 'normal';


// ------------------------------------------------- beta audit regressions
{
  const { game, sandbox } = shared;
  game.pickAircraft('kestrel');
  // Audio: master/warn at zero must not throw on exponential ramps, and the
  // output gain must start at 0 (not full volume) before the first update.
  const snd = new game.sound.constructor();
  snd.master = 0; snd.warnVol = 0; snd.start();
  eq('audio output gain starts at 0', snd.out.gain.value, 0);
  let audioThrew = false;
  try { snd.missile(); snd.cannon(false, 1); snd.tear(); snd.explosion(1); snd.beep(440, 0.1, 1); }
  catch (e) { audioThrew = true; }
  check('zero-volume audio does not throw', !audioThrew);
  // Warning priority: low-priority caution cannot suppress a critical one.
  let beeps = 0; snd.beep = () => { beeps++; };
  snd.resetWarnings();
  snd.warn('damage', 100);
  const afterLow = beeps;
  snd.warn('pull', 100.5);
  check('critical warning preempts low-priority gate', beeps > afterLow, 'beeps=' + beeps);
  const afterPull = beeps;
  snd.warn('gear', 100.6);
  eq('low warning waits behind critical', beeps, afterPull);

  // Wave sizing counts dead-but-falling aircraft in the pool ceiling.
  game.startMission('waves');
  const c = game.combat, f = game.flight;
  while (c.enemies.filter(e => e.state !== 'gone').length < 6)
    c.spawnEnemy('kestrel', [0, 2000, -6000], 0, 200);
  c.enemies.forEach((e, i) => { e.dead = i > 0; e.state = i > 0 ? 'dead' : 'intercept'; });
  c.wave = 2; c.events.length = 0;
  eq('wave not consumed when pool full of dead', c.spawnWave(f), 0);
  eq('wave counter unchanged when pool full', c.wave, 2);
  check('no phantom wave event', !c.events.some(e => e.type === 'wave'));

  // Switching target clears a completed lock on the old target at once.
  game.startMission('intercept');
  if (c.enemies.length < 2) c.spawnEnemy('vanta', [500, 1800, -5000], 0, 200);
  const [a, b] = c.enemies;
  c.selected = a; c.lockTarget = a; c.lockState = 'locked'; c.lockProgress = 1;
  c.cycleTarget(f);
  eq('cycle selects next target', c.selected, b);
  check('cycle clears old lock', c.lockState !== 'locked' && c.lockTarget === b,
    c.lockState + '/' + (c.lockTarget === a ? 'old' : 'new'));
  const ammoBefore = c.missileAmmo;
  c.playerWeapons(1 / 60, f, { missilePressed: true });
  eq('no missile at old target after cycle', c.missileAmmo, ammoBefore);

  // Auto-select must not NaN when a hostile sits on the player position.
  c.enemies.forEach(e => { e.dead = true; });
  a.dead = false; a.state = 'intercept'; a.flight.pos = f.pos.slice();
  c.selected = null; c.lockProgress = 0;
  c.updateLock(1 / 60, f);
  check('overlap auto-select does not NaN', c.selected === null || Number.isFinite(c.lockRange));

  // Weapons stop when the mission has ended; summary stays fixed.
  game.startMission('intercept');
  c.state = 'complete';
  const shotsBefore = c.shots, cannonBefore = c.cannonAmmo;
  for (let i = 0; i < 30; i++) c.playerWeapons(1 / 60, f, { fire: true, missilePressed: true });
  eq('no cannon fire after mission end', c.shots, shotsBefore);
  eq('no cannon ammo spent after mission end', c.cannonAmmo, cannonBefore);

  // Patrol waypoint gives no credit in the tick the mission times out.
  game.startMission('patrol');
  f.pos = c.waypoints[0].slice();
  c.missionTime = c.mission.time + 1;
  const scoreBefore = c.score;
  c.update(1 / 60, f, {});
  eq('patrol timeout fails', c.state, 'failed');
  eq('no waypoint credit after timeout', c.waypointIdx, 0);
  eq('no waypoint score after timeout', c.score, scoreBefore);

  // Projectile pool exhaustion is reported, not silently eaten.
  game.startMission('intercept');
  c.projectiles.forEach(p => { p.active = true; });
  c.cannonTimer = 0; c.cannonAmmo = 650; c.overheated = false; c.events.length = 0;
  c.playerWeapons(1 / 60, f, { fire: true });
  check('pool-full cannon feedback emitted', c.events.some(e => e.type === 'poolFull'));
  eq('pool-full shot spends no ammo', c.cannonAmmo, 650);
  c.clearProjectiles();

  // Adaptive particle cap recovers even if scale is already back to 1,
  // and a fresh flight always starts from the full Stage A budget.
  // Skyline: o nível adaptativo persiste entre sorties (memória do
  // aparelho); no nível 0 o orçamento Stage A é integral.
  game.adaptState={level:0,ema:null,p95:16.7,bad:0,good:0,cool:0};
  game.applyAdaptLevel(false);
  eq('particle cap integral no nível 0', game.particleCap, 500);
  game.startFlight('air');
  eq('particle cap mantido por nível na sortie', game.particleCap, 500);
  eq('combat perf cap nível 0', c.perfCap, 5);

  // Queued missile must not fire after pause/resume.
  game.missileQueued = true;
  game.pause();
  eq('pause clears queued missile', game.missileQueued, false);
  game.resume();

  // Continuous tiny damage aggregates events; damage itself is unchanged.
  f.events.length = 0;
  const healthBefore = f.health.lwing;
  for (let i = 0; i < 120; i++) f.damage('lwing', 0.001, 'teste');
  const dmgEvents = f.events.filter(e => e.type === 'damage').length;
  check('tiny damage events aggregated', dmgEvents <= 2, 'events=' + dmgEvents);
  check('tiny damage still applied in full', Math.abs((healthBefore - f.health.lwing) - 0.12) < 1e-9,
    'delta=' + (healthBefore - f.health.lwing));

  // Input release forgets captured pointer ids (lost pointerup cannot wedge).
  const stickEl = sandbox.document.getElementById('stick');
  stickEl.dispatch('pointerdown', { pointerId: 41, clientX: 160, clientY: 100 });
  game.input.release();
  stickEl.dispatch('pointerdown', { pointerId: 42, clientX: 160, clientY: 100 });
  check('stick works after release with new pointer', game.input.stick[0] > 0.2,
    JSON.stringify(game.input.stick));
  game.input.release();

  // Result-screen free flight returns the menu mode to free.
  game.setMode('mission');
  sandbox.document.getElementById('btnResultFree').dispatch('click');
  eq('result free flight sets free mode', game.settings.mode, 'free');
  eq('result free flight is flying', game.state, 'flying');
  game.toMenu();
}

// ------------------------------------------------- Operação Final: campanha
{
  const { game, sandbox } = shared;
  const missions = vm.runInContext('MISSIONS', sandbox);
  eq('campaign has 6 missions', missions.length, 6);
  for (const m of missions) {
    check(`briefing present (${m.id})`, typeof m.briefing === 'string' && m.briefing.length > 30);
    check(`secondary objectives (${m.id})`, Array.isArray(m.secondary) && m.secondary.length >= 2);
    check(`role mix per wave (${m.id})`, Array.isArray(m.roles) && m.roles.length >= 1);
    check(`par time (${m.id})`, m.par > 0);
  }
  check('final mission has ace', missions[5].ace === true);
  // Briefing screen renders from the definition.
  game.openBriefing('ultima');
  const bb = sandbox.document.getElementById('briefingBody').innerHTML;
  check('briefing shows objective', /neutralizar 7/.test(bb), bb.slice(0, 120));
  check('briefing shows secondary', /Objetivos secundários/.test(bb));
  check('briefing shows flare count', /sinalizadores/.test(bb));
  game.toMenu();
}

// ------------------------------------------------- Operação Final: papéis de IA
{
  const { game, sandbox } = shared;
  game.pickAircraft('vanta');
  game.progress.unlocked = 6;
  game.startMission('ultima');
  const c = game.combat;
  check('wave 1 roles assigned', c.enemies.every(e => typeof e.role === 'string' && e.role.length > 2));
  // Force the ace wave composition deterministically.
  c.wave = 2; c.enemies.length = 0; c.kills = 0; c.neutralized = 0;
  c.spawnWave(game.flight);
  check('ace spawns in final wave', c.enemies.some(e => e.role === 'as'),
    c.enemies.map(e => e.role).join(','));
  const ace = c.enemies.find(e => e.role === 'as');
  check('ace flies the twin', ace.type === 'vanta');
  // Ace retreats later than a wingman (role threshold).
  const roles = vm.runInContext('ENEMY_ROLES', sandbox);
  check('ace retreat threshold lower', roles.as.retreatAt < roles.ala.retreatAt);
  check('heavy banks less', roles.pesado.bank < roles.cacador.bank);
  // Long combat soak with roles: finite, no fatal, enemies manoeuvre.
  game.input.setThrottle(0.92);
  frames(game, 900); // 15 s
  check('role combat soak finite', finite3(game.flight.pos) && !game.dead);
  check('enemies still finite', c.enemies.every(e => finite3(e.flight.pos)));
  game.toMenu();
}

// ------------------------------------------------- Operação Final: sinalizadores
{
  const { game } = shared;
  game.pickAircraft('kestrel');
  game.startMission('intercept');
  const c = game.combat, f = game.flight;
  eq('kestrel flare stock', c.flares, 18);
  // Inbound enemy missile inside flare range gets decoyed.
  const e = c.enemies[0];
  c.launchMissile(e, e.flight, 'player');
  const m = c.missiles.find(x => x.active && x.target === 'player');
  m.pos = [f.pos[0] + 800, f.pos[1], f.pos[2] - 800];
  const before = c.flares;
  check('flare deploys', c.deployFlare(f) === true);
  eq('flare stock decremented', c.flares, before - 1);
  check('missile decoyed', m.decoyed === true);
  check('flare cooldown blocks spam', c.deployFlare(f) === false);
  // Decoyed missile expires and counts as effective, never hits.
  const hpBefore = f.health.body;
  for (let i = 0; i < 200 && m.active; i++) c.stepMissiles(1 / 60, f);
  check('decoyed missile expired', !m.active);
  eq('flare effective counted', c.flaresEffective, 1);
  eq('player untouched by decoyed missile', f.health.body, hpBefore);
  // Empty stock denies cleanly.
  c.flares = 0; c.flareCd = 0;
  check('empty flare stock denied', c.deployFlare(f) === false);
  game.pickAircraft('vanta');
  game.startMission('intercept');
  eq('vanta flare stock', game.combat.flares, 30);
  game.toMenu();
}

// ------------------------------------------------- Operação Final: perfil
{
  const { sandbox } = shared;
  const R = vm.runInContext(`(() => {
    const ids = MISSIONS.map(m => m.id);
    // Legacy v1 save migrates, keeping unlocks/best/total.
    const legacy = sanitizeProfile({unlocked:4,best:{intercept:5000,lixo:9},totalScore:7000}, ids);
    // Hostile save cannot unlock everything or inject NaN.
    const hostile = sanitizeProfile({unlocked:'x',best:{intercept:'abc'},totalScore:NaN,
      stats:{kills:'999999999999'},achievements:{'primeiro-abate':1,'hack':1},
      paints:['aurora','hack'],history:[{mission:'hack',score:'x'}]}, ids);
    const gradeS = gradeOf({win:true,integrity:0.98,accuracy:0.85,time:120,parTime:240,secondaryDone:2,secondaryTotal:2});
    const gradeC = gradeOf({win:false,integrity:1,accuracy:1,time:10,parTime:240});
    const p = emptyProfile();
    const r1 = recordSortie(p,{mission:'defense',missionIndex:1,win:true,score:6000,
      kills:4,shots:100,cannonHits:40,accuracy:0.4,missiles:1,time:300,
      integrity:0.95,parTime:330,secondaryDone:2,secondaryTotal:2,
      aircraft:'vanta',difficulty:'normal'}, ids);
    const r2 = recordSortie(p,{mission:'ultima',missionIndex:5,win:true,score:12000,
      kills:7,shots:200,cannonHits:90,accuracy:0.45,missiles:2,time:500,
      integrity:0.9,parTime:600,secondaryDone:2,secondaryTotal:2,
      aircraft:'vanta',difficulty:'hard'}, ids);
    return {legacy, hostile, gradeS, gradeC, p,
      ach1: r1.newAchievements.map(a=>a.id), paint1: r1.unlockedPaint && r1.unlockedPaint.id,
      paint2: r2.unlockedPaint && r2.unlockedPaint.id, rank: rankOf(90000).name};
  })()`, sandbox);
  eq('legacy unlocks preserved', R.legacy.unlocked, 4);
  eq('legacy best preserved', R.legacy.best.intercept, 5000);
  check('legacy unknown mission dropped', !('lixo' in R.legacy.best));
  eq('hostile unlocked sanitised', R.hostile.unlocked, 1);
  check('hostile total finite', Number.isFinite(R.hostile.totalScore));
  check('hostile achievement whitelist', R.hostile.achievements['primeiro-abate'] === true && !R.hostile.achievements.hack);
  check('hostile paint whitelist', R.hostile.paints.includes('aurora') && !R.hostile.paints.includes('hack'));
  eq('clean accurate win grades S', R.gradeS, 'S');
  eq('loss grades C', R.gradeC, 'C');
  check('first sortie unlocks desert paint', R.paint1 === 'deserto', String(R.paint1));
  check('campaign win unlocks aurora paint', R.paint2 === 'aurora', String(R.paint2));
  check('achievements earned', R.ach1.includes('primeiro-abate') && R.ach1.includes('missao-limpa'),
    R.ach1.join(','));
  eq('history recorded', R.p.history.length, 2);
  eq('top rank', R.rank, 'Ás da Aurora');
}

// ------------------------------------------------- Operação Final: resultado/nota
{
  const { game, sandbox } = shared;
  game.pickAircraft('vanta');
  game.progress.unlocked = 6;
  const totalBefore = game.progress.totalScore;
  game.startMission('intercept');
  const c = game.combat;
  c.kills = 2; c.shots = 50; c.cannonHits = 25; c.score = 4500;
  c.state = 'complete'; c.endReason = 'Todos os objetivos cumpridos.';
  game.showResult();
  eq('result state', game.state, 'result');
  const body = sandbox.document.getElementById('resultBody').innerHTML;
  check('result shows grade', /Nota [SABC]/.test(body), body.slice(0, 160));
  check('result shows secondary', /Objetivos secundários/.test(body));
  check('result cannon accuracy consistent', /Precisão do canhão: 50% \(25\/50\)/.test(body), body);
  check('score recorded once', game.progress.totalScore === totalBefore + 4500,
    game.progress.totalScore + ' vs ' + totalBefore);
  game.showResult(); // idempotent: no double recording
  check('result idempotent', game.progress.totalScore === totalBefore + 4500);
  game.toMenu();
}

// ------------------------------------------------- Operação Final: treino/noite/mundo
{
  const { game, sandbox } = shared;
  game.startTutorial();
  eq('tutorial flying', game.state, 'flying');
  eq('tutorial objectives', game.objectives.length, 5);
  check('tutorial first objective is throttle', /TURBO/.test(game.objectives[0].t));
  game.toMenu();
  eq('tutorial cleared at menu', game.tutorial, false);
  // Night environment exists and applies.
  game.settings.time = 'night'; game.applySettings();
  check('night env dark', game.env.fog[0] < 0.1, JSON.stringify(game.env.fog));
  game.settings.time = 'day'; game.applySettings();
  // Landmarks built with colliders.
  check('sites mesh built', !!game.world.sites);
  check('forward strip present', !!game.world.forwardStrip);
  check('lighthouse present', !!game.world.lighthouse);
  check('defence sites present', game.world.defenceSites.length === 2);
  check('site colliders registered',
    game.world.colliders.some(c => c.name === 'farol'));
  // Pilot panel renders.
  game.openPilot();
  const pb = sandbox.document.getElementById('pilotBody').innerHTML;
  check('pilot panel shows rank', /Patente/.test(pb));
  check('pilot panel shows achievements', /Conquistas/.test(pb));
  game.toMenu();
}

// ------------------------------------------------- Operação Final: auditoria UI
{
  const { game, sandbox } = shared;
  // Brake: touch hold survives keyboard B release (combined source).
  game.input.brakeHeld = true;
  game.input.keys = {};
  check('touch brake held', game.input.read(0.016).brake === true);
  game.input.brakeHeld = false; game.input.keys = { KeyB: true };
  check('keyboard brake held', game.input.read(0.016).brake === true);
  game.input.keys = {};
  check('brake released', game.input.read(0.016).brake === false);
  // Mouse drag look on the canvas (desktop).
  const canvas = sandbox.document.getElementById('gl');
  const yawBefore = game.input.look.yaw;
  canvas.dispatch('pointerdown', { pointerId: 7, pointerType: 'mouse', clientX: 400, clientY: 200 });
  canvas.dispatch('pointermove', { pointerId: 7, pointerType: 'mouse', clientX: 340, clientY: 200 });
  check('mouse drag look moves yaw', game.input.look.yaw !== yawBefore,
    yawBefore + ' -> ' + game.input.look.yaw);
  canvas.dispatch('pointerup', { pointerId: 7, pointerType: 'mouse' });
  eq('mouse look released', game.input.look.dragging, false);
  game.input.look.yaw = 0;
}

// ------------------------------------------------- Operação Final: soak longo
{
  const { game } = shared;
  for (const diff of ['easy', 'normal', 'hard']) {
    game.settings.difficulty = diff;
    game.pickAircraft(diff === 'hard' ? 'kestrel' : 'vanta');
    game.progress.unlocked = 6;
    game.startMission('waves');
    game.input.setThrottle(0.95);
    frames(game, 1800); // 30 s de combate por dificuldade
    check(`soak 30s finite (${diff})`, finite3(game.flight.pos) && !game.dead);
    check(`soak enemies finite (${diff})`,
      game.combat.enemies.every(e => finite3(e.flight.pos)));
    check(`soak particles bounded (${diff})`, game.particles.length <= 500,
      'n=' + game.particles.length);
    game.toMenu();
  }
  game.settings.difficulty = 'normal';
}

// ------------------------------------------------- Operação Final: auditorias
{
  const { game } = shared;
  game.pickAircraft('vanta');
  game.progress.unlocked = 6;
  game.startMission('waves');
  const c = game.combat, f = game.flight;
  // Radar circular clamp preserves bearing beyond range.
  const e = c.enemies[0];
  e.flight.pos = [f.pos[0] + 30000, f.pos[1], f.pos[2] - 30000];
  const contact = c.radarContacts(f, 12000).find(x => x.enemy === e);
  check('radar contact on scope edge', Math.abs(Math.hypot(contact.x, contact.y) - 1) < 1e-6,
    JSON.stringify(contact));
  check('radar bearing preserved', Math.sign(contact.x) === 1 && contact.y < 0);
  // Twin with one dead engine does not auto-retreat.
  const twin = c.spawnEnemy('vanta', [f.pos[0], f.pos[1], f.pos[2] - 3000], 0, 230, 'cacador');
  twin.flight.health.engineL = 0.05; twin.flight.health.engineR = 1;
  twin.integrity = 0.9;
  c.aiDecide(twin, f, 0.1);
  check('twin one engine keeps fighting', twin.state !== 'retreat', twin.state);
  game.toMenu();
}

// ------------------------------------------------------------------- pt-BR
{
  const banned = [
    'Building terrain', 'Single-engine', 'Twin-engine', 'SETTINGS', 'Graphics quality',
    'CONTROLS', 'PAUSED', 'RESUME', 'Restart flight', 'Main menu', 'AIRCRAFT LOST',
    'FLY AGAIN', 'Turn your phone', 'Take off', 'Raise the landing gear',
    'Mission complete', 'Cockpit view', 'Chase view', 'Cinematic view',
    'Full screen is not available', 'Gear down', 'Gear up', 'Objective complete',
    'Could not start the simulator', 'Simulator error', 'PULL UP', 'ENGINE OUT',
    'Random system faults', 'Invert pitch', 'Touch controls', 'Master volume',
    'Light, agile', 'Heavier and more powerful', 'Gear locked', 'GEAR JAMMED',
    'Ground crew', 'Simulated fault', 'Impact with', 'Flew into terrain',
  ];
  const all = indexHtml + scriptSrcs.map(s => fs.readFileSync(path.join(ROOT, s), 'utf8')).join('\n');
  for (const phrase of banned) check(`pt-BR: no "${phrase}"`, !all.includes(phrase));
  check('html lang pt-BR', /<html lang="pt-BR">/.test(indexHtml));
}


// ------------------------------------------------- redesign AAA (visual)
{
  const ids=[...indexHtml.matchAll(/ id="([^"]+)"/g)].map(m=>m[1]);
  check('redesign: ids únicos', new Set(ids).size===ids.length);
  for(const v of ['free','missions','aircraft'])
    check('redesign: navegação '+v, indexHtml.includes(`data-view="${v}"`));
  for(const id of ['viewFree','viewMissions','viewAircraft','btnBriefDetails'])
    check('redesign: #'+id, ids.includes(id));
  for(const id of ['btnModeFree','btnModeMission','freeBox','missionBox'])
    check('redesign: sem dashboard #'+id, !ids.includes(id));
  for(const label of ['VOO LIVRE','MISSÕES','AERONAVES','REGISTRO','CONFIGURAÇÕES'])
    check('redesign: menu '+label, indexHtml.includes(label));
  const hudSrc=fs.readFileSync(path.join(ROOT,'js/hud.js'),'utf8');
  check('redesign: HUD sem rótulo RADAR', !hudSrc.includes("'RADAR'"));
  check('redesign: HUD sem ASSIST permanente', !hudSrc.includes('ASSIST'));
  check('redesign: HUD sem silhueta permanente', !hudSrc.includes('_drawDamage'));
  const {game,sandbox}=shared;
  game.toMenu();
  game.setView('missions');
  eq('redesign: view missões sincroniza modo', game.settings.mode,'mission');
  check('redesign: viewMissions visível', sandbox.document.getElementById('viewMissions').hidden===false);
  check('redesign: viewFree oculta', sandbox.document.getElementById('viewFree').hidden===true);
  game.setView('aircraft');
  eq('redesign: aeronaves mantém modo', game.settings.mode,'mission');
  game.setView('free');
  eq('redesign: view livre sincroniza modo', game.settings.mode,'free');
  const missions=vm.runInContext('MISSIONS',sandbox);
  game.openBriefing(missions[missions.length-1].id);
  const bb=sandbox.document.getElementById('briefingBody').innerHTML;
  check('redesign: briefing detalhes ocultos', /id="briefDetails"[^>]*hidden/.test(bb));
  check('redesign: briefing título é a missão',
    sandbox.document.getElementById('briefingTitle').textContent===missions[missions.length-1].name);
  game.toMenu();
}

// ------------------------------------------------- project skyline (núcleo)
{
  const {game,sandbox}=shared;
  const adaptStep=vm.runInContext('adaptStep',sandbox);
  const envFor=vm.runInContext('envFor',sandbox);
  const ENV=vm.runInContext('ENV',sandbox);
  // Adaptativo: pressão sustentada desce um nível, sem oscilar.
  const st={level:0,ema:null,p95:16.7,bad:0,good:0,cool:0};
  let changes=0;
  for(let i=0;i<600;i++)if(adaptStep(st,33,1/30,60))changes++;
  check('skyline adaptativo desce sob pressão', st.level>=1,'nível '+st.level);
  check('skyline adaptativo não oscila', changes<=4,'mudanças '+changes);
  const st2={level:2,ema:null,p95:16.7,bad:0,good:0,cool:0};
  for(let i=0;i<1800;i++)adaptStep(st2,8,1/60,60);
  check('skyline adaptativo recupera com folga longa', st2.level<2,'nível '+st2.level);
  const st3={level:0,ema:null,p95:16.7,bad:0,good:0,cool:0};
  for(let i=0;i<600;i++)adaptStep(st3,16.7,1/60,60);
  eq('skyline adaptativo estável a 60fps', st3.level,0);
  // Recuperação no vsync real de 60 Hz: intervalos de 16,7 ms cumprem o
  // alvo e precisam subir (o limiar antigo budget*0.82 nunca disparava).
  const st60={level:3,ema:null,p95:16.7,bad:0,good:0,cool:0};
  for(let i=0;i<3600;i++)adaptStep(st60,16.7,1/60,60); // 60 s perfeitos
  check('adaptativo recupera a 16,7ms alvo 60', st60.level<3,'nível '+st60.level);
  check('adaptativo sobe mais de um degrau com folga 60Hz', st60.level<=1,'nível '+st60.level);
  // Jitter realista: 1 quadro perdido (33,3 ms) por segundo não pode
  // apagar a evidência de folga e travar a recuperação para sempre.
  const stJit={level:3,ema:null,p95:16.7,bad:0,good:0,cool:0};
  for(let i=1;i<=60*180;i++){
    const ms=i%60===0?33.3:16.7;
    adaptStep(stJit,ms,ms/1000,60);
  }
  check('adaptativo recupera com 1 quadro perdido/s', stJit.level<3,'nível '+stJit.level);
  // Limítrofe: 18 ms constantes (~55 fps) não cumprem o alvo e não sobem.
  const stEdge={level:2,ema:null,p95:16.7,bad:0,good:0,cool:0};
  for(let i=0;i<3600;i++)adaptStep(stEdge,18,18/1000,60);
  eq('adaptativo não sobe a 18ms constantes', stEdge.level,2);
  // Anti-oscilação: blocos de 15 s bons / 5 s ruins podem mover o nível,
  // mas nunca em ciclo curto (mudanças sempre espaçadas).
  const stOsc={level:2,ema:null,p95:16.7,bad:0,good:0,cool:0};
  let oscT=0,oscLast=null,oscMinGap=Infinity,oscChanges=0;
  while(oscT<240){
    const ms=(oscT%20)<15?16.7:33;
    if(adaptStep(stOsc,ms,ms/1000,60)){
      if(oscLast!=null)oscMinGap=Math.min(oscMinGap,oscT-oscLast);
      oscLast=oscT;oscChanges++;
    }
    oscT+=ms/1000;
  }
  check('adaptativo sem oscilação em ciclo curto',
    oscChanges>0&&oscMinGap>=6,
    'mudanças '+oscChanges+' menor intervalo '+oscMinGap.toFixed(1)+'s');
  // Alvo 30 continua recuperando a partir de nível intermediário.
  const st30={level:2,ema:null,p95:16.7,bad:0,good:0,cool:0};
  for(let i=0;i<1200;i++)adaptStep(st30,16.7,1/60,30);
  check('adaptativo alvo 30 não regride', st30.level<2,'nível '+st30.level);
  // Ambiente/clima
  for(const k of ['dawn','day','golden','dusk','overcast','storm','night']){
    const e=envFor(k,{fog:3.8e-5});
    check('skyline env '+k, !!ENV[k]&&e.fogDen>0&&e.cloudCover>=0&&e.cloudCover<=1);
  }
  check('skyline tempestade tem chuva', envFor('storm',{fog:1}).rain===1);
  check('skyline noite tem estrelas', envFor('night',{fog:1}).starAmt===1);
  // HUD no orçamento: DPR limitado, sem shadowBlur
  game.hud.resize(780,360,1.25);
  check('skyline HUD DPR limitado', game.hud.c.width<=780*1.5&&game.hud.c.width>=780,
    game.hud.c.width+'x'+game.hud.c.height);
  const hudSrc=fs.readFileSync(path.join(ROOT,'js/hud.js'),'utf8');
  check('skyline HUD sem shadowBlur positivo', !/shadowBlur\s*=\s*[1-9]/.test(hudSrc));
  // Explosão realocada dentro do orçamento
  game.particles=[];game.particleCap=500;
  game.explosionFx([0,1500,0],true);
  check('skyline explosão grande <= 60 partículas', game.particles.length<=60,
    String(game.particles.length));
  check('skyline explosão tem kinds', new Set(game.particles.map(p=>p.kind||0)).size>=3);
  game.particles=[];
  // Toast com fila: segundo espera, perigo fura
  game.toastTimer=0;game._toastQ=[];
  game.toast('primeiro',3);game.toast('segundo',3);
  eq('skyline toast fila segura o segundo', game._toastQ.length,1);
  game.toast('perigo',2,2);
  eq('skyline toast perigo fura a fila',
    sandbox.document.getElementById('toast').textContent,'perigo');
  game.toastTimer=0;game._toastQ=[];
  // Regras congeladas intactas
  const src=fs.readFileSync(path.join(ROOT,'js/combat.js'),'utf8');
  check('skyline trava 1.15s presente', /1\.15/.test(src));
  game.toMenu();
}

// ------------------------------------------- project skyline (sistemas)
{
  const {game,sandbox}=shared;
  const spatializeAudio=vm.runInContext('spatializeAudio',sandbox);
  const missionTemplate=vm.runInContext('missionTemplate',sandbox);
  const parseProfile=vm.runInContext('parseProfile',sandbox);
  const listener={pos:[0,1000,0],vel:[0,0,-200],q:vm.runInContext('Q.id()',sandbox)};
  const right=spatializeAudio(listener,{pos:[500,1000,-500]});
  const left=spatializeAudio(listener,{pos:[-500,1000,-500]});
  check('skyline áudio pan direita/esquerda', right.pan>0&&left.pan<0,
    right.pan+'/'+left.pan);
  const nearS=spatializeAudio(listener,{pos:[0,1000,-100]});
  const farS=spatializeAudio(listener,{pos:[0,1000,-5000]});
  check('skyline áudio ganho cai com distância', nearS.gain>farS.gain);
  check('skyline template rtb válido', missionTemplate('rtb').rtb===true);
  check('skyline template recon válido', missionTemplate('recon').type==='recon');
  check('skyline template linha válido', missionTemplate('line').type==='line');
  const corrupt=parseProfile('{quebrado',vm.runInContext('MISSIONS.map(m=>m.id)',sandbox));
  check('skyline save corrompido diagnosticado',
    corrupt.diagnostic&&corrupt.diagnostic.status==='corrompido');
  // Uniforms novos só no fragmento (regra Adreno)
  const glSrc=fs.readFileSync(path.join(ROOT,'js/gl.js'),'utf8');
  for(const u of ['uCloudCover','uCloudTint','uStarAmt','uFlash','uPanel','uCamo','uFlashCol'])
    check('skyline uniform '+u+' declarado', glSrc.includes('uniform')&&glSrc.includes(u));
  check('skyline sem CULL_FACE global no beginLit', !/beginLit[\s\S]{0,400}enable\(gl\.CULL_FACE\)/.test(glSrc));
  check('skyline renderer tem contadores', !!game.R.stats);
  game.toMenu();
}


// ------------------------------------------- landscape-first + fullscreen
{
  const {game,sandbox}=shared;
  const viewportSize=vm.runInContext('viewportSize',sandbox);
  const isPortraitViewport=vm.runInContext('isPortraitViewport',sandbox);
  const requestLandscapeFullscreen=vm.runInContext('requestLandscapeFullscreen',sandbox);
  const safeAreaInsets=vm.runInContext('safeAreaInsets',sandbox);
  // visualViewport manda na área útil (barra de URL/fullscreen Android);
  // sem ele, innerWidth/innerHeight; valores inválidos não quebram.
  eq('landscape viewport usa visualViewport',
    JSON.stringify(viewportSize({innerWidth:800,innerHeight:360,
      visualViewport:{width:780.4,height:360.2}})),'{"w":780,"h":360}');
  eq('landscape viewport fallback inner',
    JSON.stringify(viewportSize({innerWidth:960,innerHeight:440})),'{"w":960,"h":440}');
  eq('landscape viewport inválido seguro',
    JSON.stringify(viewportSize({innerWidth:0,innerHeight:0,
      visualViewport:{width:NaN,height:-1}})),'{"w":1,"h":1}');
  check('landscape retrato detectado', isPortraitViewport({w:360,h:800}));
  check('landscape deitado detectado', !isPortraitViewport({w:800,h:360}));
  // Fullscreen + trava: ordem, webkit, já em fullscreen, rejeições mudas.
  const calls=[];
  const fakeDoc={fullscreenElement:null,documentElement:{
    requestFullscreen(){calls.push('fs');return Promise.resolve();}}};
  const fakeWin={screen:{orientation:{lock(o){calls.push('lock:'+o);return Promise.resolve();}}}};
  requestLandscapeFullscreen(fakeDoc,fakeWin);
  eq('landscape pede fullscreen antes da trava', calls.join(','),'fs');
  const calls2=[];
  requestLandscapeFullscreen(
    {fullscreenElement:{},documentElement:{requestFullscreen(){calls2.push('fs');}}},
    {screen:{orientation:{lock(o){calls2.push('lock:'+o);}}}});
  eq('landscape já fullscreen só trava', calls2.join(','),'lock:landscape');
  const calls3=[];
  requestLandscapeFullscreen(
    {fullscreenElement:null,documentElement:{
      webkitRequestFullscreen(){calls3.push('webkit');}}},
    {screen:{orientation:{lock(){calls3.push('lock');}}}});
  eq('landscape fallback webkit', calls3.join(','),'webkit,lock');
  let rejected=null;
  requestLandscapeFullscreen(
    {fullscreenElement:null,documentElement:{
      requestFullscreen(){return Promise.reject(new Error('negado'));}}},
    {screen:{orientation:{lock(){throw new Error('sem trava');}}}})
    .then(ok=>{rejected=ok;},()=>{rejected='rejeitou';});
  check('landscape rejeição vira promessa resolvida', rejected===null);
  requestLandscapeFullscreen(null,null);
  requestLandscapeFullscreen({documentElement:{}},{});
  check('landscape sem APIs não quebra', true);
  // Safe-area: probe CSS -> insets limitados; sem probe, zeros.
  const insets=safeAreaInsets(
    {getElementById:()=>({})},
    {getComputedStyle:()=>({paddingTop:'0px',paddingRight:'47px',
      paddingBottom:'21px',paddingLeft:'47px'})});
  eq('landscape safe-area lida do probe', JSON.stringify(insets),
    '{"top":0,"right":47,"bottom":21,"left":47}');
  eq('landscape safe-area sem probe é zero',
    JSON.stringify(safeAreaInsets(null,null)),
    '{"top":0,"right":0,"bottom":0,"left":0}');
  game.hud.resize(780,360,1.25,{top:0,right:47,bottom:21,left:47});
  eq('landscape HUD guarda insets', game.hud.insets.left,47);
  game.hud.resize(780,360,1.25,{left:999});
  eq('landscape HUD limita inset absurdo', game.hud.insets.left,96);
  // CSS/HTML: preenchimento total, dvh/dvw, aviso minimalista, sem palco.
  check('landscape CSS 100dvh', indexHtml.includes('100dvh'));
  check('landscape CSS 100dvw', indexHtml.includes('100dvw'));
  check('landscape viewport-fit cover', indexHtml.includes('viewport-fit=cover'));
  check('landscape safe-area env', indexHtml.includes('env(safe-area-inset-left'));
  check('landscape aviso girar presente', indexHtml.includes('Gire o celular para jogar deitado'));
  check('landscape botão tela cheia do aviso', indexHtml.includes('id="btnRotateFull"'));
  check('landscape sem layout vertical', !indexHtml.includes('js/layout.js'));
  const mainSrc=fs.readFileSync(path.join(ROOT,'js/main.js'),'utf8');
  check('landscape trava landscape', mainSrc.includes("lock('landscape')"));
  check('landscape nunca trava portrait', !mainSrc.includes("lock('portrait')"));
  check('landscape ouve visualViewport', mainSrc.includes('visualViewport.addEventListener'));
  check('landscape ouve fullscreenchange', mainSrc.includes('fullscreenchange'));
  // Resize real do shell: retrato mostra aviso (coarse), deitado esconde e
  // o backing store mantém a proporção da área útil, sem distorção.
  const rotate=sandbox.document.getElementById('rotate');
  sandbox.innerWidth=360;sandbox.innerHeight=800;
  sandbox.visualViewport={width:360,height:740,addEventListener(){}};
  game.resize();
  eq('landscape resize usa altura útil', game.viewport.h,740);
  check('landscape aviso visível em pé', rotate.hidden===false);
  check('landscape body portrait', sandbox.document.body.classList.contains('portrait'));
  sandbox.innerWidth=800;sandbox.innerHeight=360;
  sandbox.visualViewport={width:800,height:360,addEventListener(){}};
  game.resize();
  check('landscape aviso some deitado', rotate.hidden===true);
  check('landscape body landscape', sandbox.document.body.classList.contains('landscape'));
  near('landscape canvas sem distorção',
    game.canvas.width/game.canvas.height,800/360,0.01);
  eq('landscape canvas CSS preenche largura', game.canvas.style.width,'800px');
  eq('landscape HUD CSS preenche altura', game.hud.c.style.height,'360px');
  // Primeiro gesto: pede uma vez só, mesmo com toque+clique no aviso.
  let fsCalls=0,lockCalls=0;
  sandbox.document.documentElement.requestFullscreen=()=>{
    fsCalls++;return Promise.resolve();};
  sandbox.screen.orientation.lock=()=>{lockCalls++;return Promise.resolve();};
  game._fsAttempted=false;game._fsPromise=null;
  const gesture=(shared.listeners.pointerdown||[])[0];
  check('landscape gesto inicial registrado', typeof gesture==='function');
  if(gesture){gesture();gesture();}
  eq('landscape primeiro gesto pede fullscreen uma vez', fsCalls,1);
  sandbox.innerWidth=960;sandbox.innerHeight=440;delete sandbox.visualViewport;
  game.resize();game.toMenu();
}

// --------------------------------------- polish regressions (debrief, toasts)
{
  const { game, sandbox } = newGame();
  const label = vm.runInContext('timelineLabel', sandbox);
  game.startMission(vm.runInContext('MISSIONS[0].id', sandbox));
  const c = game.combat;
  for (const e of [...c.aliveEnemies()]) { e.lastHitAt = c.time; c.killEnemy(e, 'player'); }
  const lines = c.summary().timeline.map(label).filter(x => x !== null);
  check('debrief has readable lines', lines.length > 0);
  check('debrief never prints undefined', lines.every(x => !/undefined|null|NaN/.test(x)), lines.join(' | '));
  eq('debrief skips lock noise', label({ type: 'lock' }), null);
  eq('debrief names a player kill', label({ type: 'kill', callsign: 'Lobo 1', score: 1000 }), 'Lobo 1 abatido');

  game.toast('velho 1', 5); game.toast('velho 2', 5);
  game.startFlight('air');
  const toast = sandbox.document.getElementById('toast');
  check('new sortie starts with its own message', toast.textContent.startsWith('Início no ar'), toast.textContent);
  eq('no stale toasts queued', game._toastQ.length, 0);
  game.toMenu();
  check('first-flight achievement is shown on menu exit', /Conquista/.test(toast.textContent), toast.textContent);
}

// --------------------------------------- background app must go silent
{
  const { sandbox } = newGame();
  const Sound = vm.runInContext('Sound', sandbox);
  const snd = new Sound();
  snd.setHidden(true); // no context yet: must not throw
  const calls = [];
  snd.ctx = { suspend: () => { calls.push('suspend'); return Promise.resolve(); },
    resume: () => { calls.push('resume'); return Promise.resolve(); } };
  snd.setHidden(true); snd.setHidden(false);
  eq('hidden suspends audio, visible resumes it', calls.join(), 'suspend,resume');
}

// --------------------------------- ajustes visuais pós-consolidação (4 pontos)
{
  const hudSrc=fs.readFileSync(path.join(ROOT,'js/hud.js'),'utf8');
  // 1) Rumo: cardinal mais próximo fica fora do número central.
  //    Número 17u mono ~15.3u de meia-largura; cardinal a 14°*1.9u=26.6u
  //    do centro, meia-largura ~9u -> borda interna 17.6u > 15.3u.
  check('ajuste rumo cardinal afastado', hudSrc.includes('ad<14')&&hudSrc.includes('delta*1.9*u'));
  check('ajuste rumo sem sobreposição', 14*1.9-9>17*0.6*3/2);
  // 2) Horizonte/pitch em cena escura: alfa maior que o dim antigo (.55).
  const alphaOf=name=>{const m=hudSrc.match(new RegExp(name+":'rgba\\([^)]*,\\.([0-9]+)\\)'"));
    return m?+('0.'+m[1]):0;};
  check('ajuste pitch ladder contraste', alphaOf('ladder')>0.55);
  check('ajuste horizonte contraste', alphaOf('horizon')>0.85);
  check('ajuste horizonte sem painel', !/fillRect[^\n]*horizon/i.test(hudSrc));
  // 3) Touch esquerdo: respiros manche×leme, manche×acelerador, acelerador×TURBO.
  const cssNum=re=>{const m=indexHtml.match(re);return m?+m[1]:NaN;};
  const rudderGap=cssNum(/#rudder\{[^}]*bottom:calc\((\d+)px/) - 16; // sobre o manche (bottom 16)
  const thrGap=cssNum(/#throttle\{left:calc\((\d+)px/) - 16;        // ao lado do manche (left 16)
  const boostGap=cssNum(/#btnBoost\{[^}]*bottom:calc\((\d+)px/) - 16; // acima do acelerador
  check('ajuste respiro manche-leme >=20px', rudderGap>=20, String(rudderGap));
  check('ajuste respiro manche-acelerador >=24px', thrGap>=24, String(thrGap));
  check('ajuste respiro acelerador-TURBO >=32px', boostGap>=32, String(boostGap));
  // 4) Cluster direito: contraste padronizado e rótulo CHAMA em pt-BR.
  check('ajuste botão CHAMA', indexHtml.includes('>CHAMA</button>'));
  check('ajuste sem SINALIZ. na interface', !indexHtml.includes('SINALIZ.')&&!hudSrc.includes('SINALIZ.'));
  check('ajuste HUD CHAMAS', hudSrc.includes("'CHAMAS '"));
  const secBg=(indexHtml.match(/background:rgba\(5,12,18,\.38\);border:1px solid rgba\(190,220,238,\.5\)/g)||[]).length;
  check('ajuste contraste secundários padronizado', secBg>=2, String(secBg));
}


console.log(`\n${passed} passed, ${failed} failed`);
if (failures.length) {
  console.log('\nFailures:');
  for (const f of failures) console.log('  ✗ ' + f);
  process.exit(1);
}
