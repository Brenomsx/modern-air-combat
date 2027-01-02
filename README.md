# Modern Air Combat — Operação Final

Browser-based 3D free-flight / arcade combat fighter sim (WebGL 1, **zero external dependencies**).

**Target platform:** Mobile landscape (Android Snapdragon 865-class and up), with full desktop keyboard support.

## Design principle

**Advanced flight physics + accessible arcade controls + immersive presentation.**

Aircraft keep mass, inertia, lift/drag, stall, engine damage, and asymmetric thrust. An intelligent **assistance layer** sits between your thumbs and the physics so casual players can fly immediately without erasing aircraft personality.

## Operação Final — Complete Game Overhaul

- **Campaign of 6 missions** with real briefings, secondary objectives,
  radio calls, kill streaks and S/A/B/C grades; the finale fields an ace.
- **Enemy roles** (caçador, interceptador, ala, pesado, ás): distinct
  energy, burst, evasion (notch vs break, scissors), wingman station
  keeping and retreat thresholds on the same flight/damage model.
- **Flares/countermeasures** (`J` / SINALIZ.): finite stock per aircraft
  (Kestrel 18, Vanta 30), decoy inbound missiles, effectiveness tracked.
- **Pilot record:** rank, lifetime stats, history, 15 achievements and
  5 unlockable paints, migrated from the legacy save and sanitised
  against corrupt data.
- **World landmarks:** forward strip, harbour with cranes and ship,
  lighthouse, air-defence sites, mountain relay, dry western region,
  drifting clouds and a night environment.
- **Aircraft personality:** Kestrel spools faster, keeps thrust at
  altitude and bites at low speed; Vanta is heavier, faster and carries
  more flares.
- **HUD/UX:** radar clear of the mission box, target role/closure/
  integrity block, missile resupply bar, flare count, own-ship damage
  silhouette, RWR bearing, guided training, gamepad support, deadzone /
  vibration / camera-shake / reduce-flash settings.
- Frozen rules unchanged: 1.15 s lock-on, 45 s missile resupply,
  particle budget 260/40/200 = 500. The ace carries missiles on any
  difficulty in the finale (documented mission threat).

## Cycle 3-3 — Complete Air Combat

Full air-combat game loop on top of the Cycle 3-2 zonal damage system:

- **Weapons:** hold-to-fire cannon (ammo + heat), guided missiles that need a
  real target lock, lead reticle, located zonal damage on every hit.
- **Enemy AI:** intercept / attack / evade / retreat state machine flying the
  same flight model and damage system as the player; three difficulties.
- **Missions:** 4 offline missions (interception, base defence, armed
  patrol with waypoints, escalating waves), scoring, results and unlock
  progression saved locally. Free flight remains untouched.
- **Combat HUD:** radar scope, target markers with lock state, threat
  warnings, weapon/ammo/heat readouts, objective and score.

Controls: **FOGO** (hold) / `F` cannon · **MÍSSIL** / `T` missile ·
**ALVO** / `Tab` switch target · touch **TURBO** or Shift at full throttle
for afterburner. The whole interface (menu, settings, HUD, cockpit,
missions and messages) is in pt-BR; aviation codes (KT, FT, NM, PC) are
explained in the in-game controls screen.

### Missions

Pick **MISSÕES** in the menu (briefing, difficulty and results in pt-BR).
Missions start airborne; free flight keeps runway/air starts. Progress,
sequential unlocks and per-mission best scores are saved on the device.

| # | Mission | Objective |
|---|---------|-----------|
| 1 | Interceptação | Destroy 2 hostiles |
| 2 | Defesa da Base | 2 waves, destroy 4 hostiles in 6 min |
| 3 | Patrulha Armada | Fly 3 patrol points and destroy 2 interceptors in 7 min |
| 4 | Céu Hostil | 3 escalating waves, destroy 6 hostiles |
| 5 | Ataque ao Amanhecer | 2 waves, destroy 5 hostiles in 7 min |
| 6 | Última Linha | 3 waves, destroy 7 hostiles, ace in the final wave |

Scoring: kills × difficulty multiplier, patrol points, time and cannon
accuracy bonuses. Enemies fly the same flight/damage model as the player:
a damaged enemy smokes, loses performance, retreats when badly hurt and
falls burning when destroyed. Difficulties (Fácil/Normal/Difícil) change
enemy reaction, aim, bursts, evasion and aggression — never player physics.
Enemy missiles appear on Difícil (and on the finale ace); flares (`J`)
decoy them, hard evasion also breaks the seeker track.

### HUD

- Minimalist military aviation aesthetic
- Clear visual hierarchy (airspeed, altitude, heading, attitude primary)
- Contextual critical warnings only
- Discreet assist / throttle status
- Less permanent clutter — aircraft remains the focus
- Readable against day / golden / overcast

### Flight assist refinement

| Level | Behaviour |
|-------|-----------|
| **Off** | Pure manual. No stabilisation, no release centering. Light input smoothing for consistency only. Rate-command pitch with soft stall authority bleed. Challenging and predictable. |
| **Low** | Subtle damping, coordinated turn, light roll stabilisation. Inertia preserved. Satisfying middle ground. |
| **High** | Stronger recovery and stabilisation. Fluid arcade handling while aircraft personalities remain distinct. |

### Stick / input

- Cleaner deadzone remap (no jump past threshold)
- Progressive response curve (fine centre, strong edge)
- Multi-touch reliability retained
- Visual press feedback improved

## Quick start

```bash
# From the project folder
python -m http.server 8080
# open http://localhost:8080
```

Or open `index.html` directly (some browsers limit `file://` + WebGL).

## Mobile controls (landscape)

| Region | Control |
|--------|---------|
| **Left stick** | Pitch (vertical) / Roll (horizontal) |
| **Throttle strip** | Power 0–100% (PC above ~85%) |
| **TURBO** | Afterburner (hold) |
| **Yaw bar** | Rudder (optional precision) |
| **Right half** | Drag to look / orbit camera |
| **FOGO** | Cannon (hold) |
| **MÍSSIL** | Launch guided missile (needs target lock) |
| **ALVO** | Switch selected target |
| **SINALIZ.** | Flares (decoy inbound missiles) |
| **CÂM / TREM / AERO / CENTRO** | Camera, gear, speed brake, recenter look |
| **RODA** | Wheel brakes (hold) |

Portrait mode works but landscape is recommended.

## Desktop keyboard

| Keys | Action |
|------|--------|
| W/S · A/D | Pitch · Roll |
| Q/E | Yaw |
| Shift/Ctrl (X/Z) | Throttle |
| B | Wheel brakes |
| V | Speed brake |
| G | Gear |
| C | Camera cycle |
| F (hold) | Cannon |
| T | Launch missile (needs lock) |
| J | Flares |
| Tab | Switch target |
| R | Recenter look |
| Space / Esc | Pause |

## Aircraft

- **AV-16 Kestrel** — lighter, higher roll rate, lower inertia
- **AV-31 Vanta** — twin engines, independent L/R health, differential-thrust yaw, heavier feel

## Project layout

```
modern_air_combat/
├── index.html
├── README.md
├── tests/
│   └── run.js          ← headless regression suite (node tests/run.js)
└── js/
    ├── math.js
    ├── gl.js
    ├── aircraft.js
    ├── world.js
    ├── physics.js      ← minor OFF-mode pitch consistency
    ├── assist.js       ← Cycle 3 refinement
    ├── audio.js
    ├── cockpit.js
    ├── hud.js          ← Cycle 3 professional redesign + combat HUD/radar
    ├── input.js        ← Cycle 3 stick curve / deadzone
    ├── combat.js       ← Cycle 3-3 weapons, lock, enemy AI, missions
    └── main.js
```

## Known limitations

- **No device GPU testing in CI** — syntax and headless behaviour tests pass;
  frame pacing, visuals and audio on a physical Android (Galaxy S20 FE /
  Snapdragon 865 reference) must be verified by the player (`?perf=1` overlay).
- Enemies use the player airframes with a red tint (no dedicated models yet).
- Enemy missiles only on Difícil (and from the finale ace).
- Missions start airborne; take-off/landing remain in free flight.
- Balance (AI accuracy, weapon damage, mission timers) is an initial pass
  and needs tuning by playing on device.
- Structure collision is volume-based (AABB/cylinders), not mesh-perfect.

## Performance tips

Use **Medium** on mid-range phones. Adaptive scaler will drop resolution and trees if FPS stays low. Avoid leaving **High** + heavy turbulence on warm devices.

## Cycle history

- **Cycle 1** — Fixed-step physics, inertia, dual engines, damage, collisions, adaptive quality, cockpit MFDs, conformal HUD, synthetic audio.
- **Cycle 2** — Arcade mobile layout, FlightAssist (Off/Low/High), chase camera banking, boost, combat buttons (stubs at the time, real since Cycle 3-3).
- **Cycle 3** — Professional HUD redesign, assist refinement, stick consistency, interface polish.
- **Cycle 3-2** — Zonal damage foundation, performance measurement/particle
  budget (Stage A), surface-local damage marks (Stage B) and the integrated
  structural/fire/physics/audio damage update.
- **Cycle 3-3** — Complete Air Combat: weapons, target lock, enemy AI,
  missions, radar/HUD and scoring (this version).

- **Beta Final** — full pt-BR interface, redesigned mobile menu (landscape
  first, sticky call-to-action, settings/controls in two columns), complete
  code review of Cycle 3-2/3-3, saved-settings/progress hardening, per-run
  state-reset audit and a permanent headless regression suite
  (`node tests/run.js`, no dependencies) covering startup, first frame and
  audio update, free flight and all missions on both aircraft, frozen
  weapon rules (1.15 s lock, 45 s missile resupply, cannon cadence/heat),
  the Stage A particle budget and the no-shared-uniform shader rule.
  Gameplay rules were not changed.
