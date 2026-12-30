'use strict';
/* TEMPORARY diagnostic panel — Cycle 3-2 stage 1 visual test only.
 * Loaded exclusively when the URL contains ?diag=1 (see index.html).
 * Without that parameter this file is never fetched and the game is
 * byte-for-byte the normal build. Remove before merging stage 1, or keep
 * behind the parameter — Breno decides.
 *
 * Rules honoured here:
 *  - Damage is applied through the real Flight.damage() path.
 *  - Repair goes through the real Flight.repairAll() ground-crew mechanism.
 *  - The event log shows the real 'damageState' events emitted by the
 *    flight model, exactly once each; nothing is synthesised.
 *  - The panel never paints the MFD silhouette; colours come from the
 *    real cockpit rendering.
 */
const DiagCore={
  // Representative health inside each discrete state (thresholds in
  // physics.js: ok >0.8, damaged >0.45, critical >0.15, else failed).
  targetHealth:{damaged:0.6,critical:0.3,failed:0.05},
  /** Drive one physical zone to a discrete state via the real systems.
   *  'ok' uses the real repair. Going to a healthier damaged state first
   *  repairs (real events) and then damages back down, so the result is
   *  deterministic regardless of the zone's current health. */
  applyState(flight,zone,state){
    if(state==='ok'){flight.repairAll();return;}
    const target=this.targetHealth[state];
    if(target==null||!(zone in flight.health))return;
    if(flight.damageStates[zone]===state)return; // already there: no-op, no events
    if(flight.health[zone]<=target)flight.repairAll();
    const scale=flight.opts.damageScale??1;
    flight.damage(zone,(flight.health[zone]-target)/scale,'Diag panel');
  },
  /** Observe the real damageState events of a flight instance without
   *  consuming them: wraps emit() once, forwards everything unchanged. */
  attachLogger(flight,onEvent){
    if(flight.__diagLogged)return;
    flight.__diagLogged=true;
    const orig=flight.emit.bind(flight);
    flight.emit=(type,data)=>{
      if(type==='damageState')onEvent(data);
      return orig(type,data);
    };
  }
};

if(typeof document!=='undefined'&&typeof window!=='undefined'){
  const start=()=>{
    const game=window.game;
    if(!game){setTimeout(start,200);return;}
    buildPanel(game);
  };
  const buildPanel=(game)=>{
    const style=document.createElement('style');
    style.textContent=`
      #diag{position:fixed;z-index:30;left:50%;transform:translateX(-50%);
        top:calc(52px + env(safe-area-inset-top,0px));width:min(430px,94vw);
        background:rgba(7,11,16,.88);border:1px solid rgba(255,176,46,.55);
        border-radius:6px;padding:8px 10px;font:12px/1.4 ui-monospace,monospace;color:#e6eef5}
      #diag .row{display:flex;gap:6px;align-items:center;margin-top:6px;flex-wrap:wrap}
      #diag button{min-height:40px;padding:0 10px;flex:1;font:700 11px system-ui,sans-serif;letter-spacing:.05em}
      #diag select{min-height:40px;background:#111b26;border:1px solid rgba(140,180,210,.35);padding:0 6px;flex:1.4}
      #diag .title{color:#ffb02e;font-weight:700;letter-spacing:.1em}
      #diag .state{font-weight:700}
      #diag .log{margin-top:6px;max-height:84px;overflow:hidden;color:#8ea3b4;white-space:pre-line}
      #diag .log b{color:#e6eef5;font-weight:400}`;
    document.head.appendChild(style);
    const panel=document.createElement('div');
    panel.id='diag';
    panel.innerHTML=`
      <div class="row" style="margin-top:0">
        <span class="title">DIAG · DAMAGE</span>
        <select id="diagZone" aria-label="Damage zone"></select>
        <span class="state" id="diagState">—</span>
      </div>
      <div class="row">
        <button data-diag-state="ok">OK</button>
        <button data-diag-state="damaged">DAMAGED</button>
        <button data-diag-state="critical">CRITICAL</button>
        <button data-diag-state="failed">FAILED</button>
        <button id="diagRepair">REPAIR</button>
      </div>
      <div class="log" id="diagLog">real damageState events:</div>`;
    document.body.appendChild(panel);
    const zoneSel=panel.querySelector('#diagZone');
    const stateEl=panel.querySelector('#diagState');
    const logEl=panel.querySelector('#diagLog');
    const lines=[];
    const log=(text)=>{
      lines.push(text);
      while(lines.length>6)lines.shift();
      logEl.innerHTML='real damageState events:\n'+lines.map(l=>`<b>${l}</b>`).join('\n');
    };
    let flight=null;
    const syncFlight=()=>{
      if(game.flight===flight)return;
      flight=game.flight;
      DiagCore.attachLogger(flight,d=>{
        log(`${DAMAGE_LABEL[d.part]||d.part}: ${DAMAGE_STATE_LABEL[d.from]} → ${DAMAGE_STATE_LABEL[d.to]} (${d.health.toFixed(2)})`);
      });
      const zones=flight.damageZones();
      const keep=zones.includes(zoneSel.value)?zoneSel.value:'tipL';
      zoneSel.innerHTML=zones.map(z=>`<option value="${z}">${DAMAGE_LABEL[z]} (${z})</option>`).join('');
      zoneSel.value=keep;
    };
    const refresh=()=>{
      syncFlight();
      const z=zoneSel.value;
      stateEl.textContent=`${DAMAGE_LABEL[z]} · ${DAMAGE_STATE_LABEL[flight.damageStates[z]]} · ${flight.health[z].toFixed(2)}`;
    };
    for(const b of panel.querySelectorAll('[data-diag-state]'))
      b.addEventListener('click',()=>{syncFlight();DiagCore.applyState(flight,zoneSel.value,b.dataset.diagState);refresh();});
    panel.querySelector('#diagRepair').addEventListener('click',()=>{syncFlight();flight.repairAll();refresh();});
    zoneSel.addEventListener('change',refresh);
    refresh();
    setInterval(refresh,250);
  };
  start();
}
if(typeof globalThis!=='undefined')globalThis.__diagCore=DiagCore;
