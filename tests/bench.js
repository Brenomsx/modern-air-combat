'use strict';
/* Project Skyline A/B benchmark (headless, no GPU): fixed scenes from the
 * proposal section 9.3, same scenes before/after. Measures CPU time of the
 * real frame path (simulate+render+HUD with stubs) and renderer counters
 * when available. NOT an FPS promise for the S20 FE.
 * Run: node tests/bench.js [frames] */
const fs=require('fs');const path=require('path');const vm=require('vm');
const ROOT=path.join(__dirname,'..');
const indexHtml=fs.readFileSync(path.join(ROOT,'index.html'),'utf8');
const scriptSrcs=[...indexHtml.matchAll(/<script[^>]+src="([^"]+)"/g)].map(m=>m[1]);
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

function scene(name,setup,framesN){
  const w=makeWorld(JSON.stringify({aircraft:'kestrel',touch:true,quality:'medium'}),JSON.stringify({unlocked:6,best:{},totalScore:0}));
  const game=vm.runInContext('new Game()',w.sandbox);
  setup(game,w.sandbox);
  let t=game.last; const N=framesN||600;
  for(let i=0;i<60;i++){t+=16.7;game.frame(t);}
  const s0=game.R.stats?{...game.R.stats}:null;
  const t0=process.hrtime.bigint();
  for(let i=0;i<N;i++){t+=16.7;game.frame(t);}
  const ms=Number(process.hrtime.bigint()-t0)/1e6;
  const st=game.R.stats||{};
  console.log(JSON.stringify({scene:name,frames:N,ms:+ms.toFixed(1),msPerFrame:+(ms/N).toFixed(3),
    drawsPerFrame:s0?+(((st.draws-s0.draws)/N).toFixed(1)):null,
    trisPerFrame:s0?Math.round((st.tris-s0.tris)/N):null,
    billsPerFrame:s0?Math.round((st.bills-s0.bills)/N):null,
    hudPx:game.hud.c?game.hud.c.width*game.hud.c.height:null,
    glPx:game.canvas.width*game.canvas.height,particles:game.particles.length,
    enemies:game.combat.enemies.length,dead:!!game.dead}));
}
const F=parseInt(process.argv[2]||'600',10);
scene('menu-closeup',g=>{},F);
scene('pista-base',g=>{g.startFlight('runway');g.input.setThrottle(0.6);},F);
scene('costa-3000m',g=>{g.startFlight('air');g.flight.pos=[-5200,3000,2600];g.input.setThrottle(0.85);},F);
scene('nuvens',g=>{g.startFlight('air');g.flight.pos=[0,2600,-6000];g.input.setThrottle(0.85);},F);
scene('combate-6',g=>{g.startMission('waves');g.input.setThrottle(0.95);},F);
