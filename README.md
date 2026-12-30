# Modern Air Combat — Cycle 3

Browser-based 3D free-flight / arcade combat fighter sim (WebGL 1, **zero external dependencies**).

**Target platform:** Mobile landscape (Android Snapdragon 865-class and up), with full desktop keyboard support.

## Design principle

**Advanced flight physics + accessible arcade controls + immersive presentation.**

Aircraft keep mass, inertia, lift/drag, stall, engine damage, and asymmetric thrust. An intelligent **assistance layer** sits between your thumbs and the physics so casual players can fly immediately without erasing aircraft personality.

## Cycle 3 focus

Professional HUD redesign, cleaner interface hierarchy, and refined flight-assist / stick behaviour.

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
| **Throttle strip** | Power 0–100% (AB above ~85%) |
| **BOOST** | Temporary thrust bump + audio |
| **Yaw bar** | Rudder (optional precision) |
| **Right half** | Drag to look / orbit camera |
| **FIRE** | Primary combat (stub — interface ready) |
| **SEC** | Secondary combat (stub) |
| **CAM / GEAR / BRK / CTR** | Camera, gear, speed brake, recenter look |
| **WHEEL** | Wheel brakes (hold) |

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
| F / T | Primary / secondary combat stubs |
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
└── js/
    ├── math.js
    ├── gl.js
    ├── aircraft.js
    ├── world.js
    ├── physics.js      ← minor OFF-mode pitch consistency
    ├── assist.js       ← Cycle 3 refinement
    ├── audio.js
    ├── cockpit.js
    ├── hud.js          ← Cycle 3 professional redesign
    ├── input.js        ← Cycle 3 stick curve / deadzone
    └── main.js
```

## Known limitations

- **No real weapons / AI targets yet** — FIRE/SEC are wired stubs with feedback only.
- **No device GPU testing in CI** — syntax checks pass; frame pacing on physical Android must be verified by the player.
- Structure collision is volume-based (AABB/cylinders), not mesh-perfect.
- Combat module intentionally deferred.

## Performance tips

Use **Medium** on mid-range phones. Adaptive scaler will drop resolution and trees if FPS stays low. Avoid leaving **High** + heavy turbulence on warm devices.

## Cycle history

- **Cycle 1** — Fixed-step physics, inertia, dual engines, damage, collisions, adaptive quality, cockpit MFDs, conformal HUD, synthetic audio.
- **Cycle 2** — Arcade mobile layout, FlightAssist (Off/Low/High), chase camera banking, boost, combat stubs.
- **Cycle 3** — Professional HUD redesign, assist refinement, stick consistency, interface polish.
