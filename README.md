# Outer Rim × Astral Express — Full Handoff Repo

This is the complete runnable **Outer Rim × Astral Express** project (`Three.js` / `WebGL2`, ~104 MB total, largest file `6.36 MB`), including the working train, 13 walk-through coaches, **Meridian Terminus** station, escort fleet (`O`), Star Wars Galaxy Map (`N`), and the current open-space prototype that needs a proper engine rebuild.

## Run Locally
```bash
node serve.mjs 5174
# then open http://localhost:5174/
```
(Or double-click `START-WINDOWS.bat` on Windows.)

---

## Controls
- `Tab` — Toggle autopilot / manual helm
- `WASD` / Arrow keys — Steer (manual) or walk (inside train)
- `R` / `V` — Throttle up / down · `Space` — Brake
- `Shift` / `B` — Boost
- `N` — Galaxy Map (`2,001` Star Wars worlds + `This System` tab)
- `J` — Hyperspace jump (next world)
- `G` — Dock / depart Meridian Terminus
- `F` — Board / leave train (or step onto Terminus platform when docked)
- `O` — Toggle escort fleet (Falcon, Freighter, Shuttle — hidden by default)
- `H` — Whistle · `L` — Headlamp

---

## 1. Current Problems in the Open-World Universe
1. **Runaway auto-speed bug (`1,386.7 ly/s`) in `src/ext/galaxy3d.js`:**
   - The current formula:
     ```js
     targetSpeedKms = Math.min(refKm * 0.14, 1500 * LY_KM) * ...
     ```
     immediately accelerates the train to **`1,386.7 ly/s`** as soon as you set a course to a distant star, flinging the ship **`29,023 ly` past Coruscant** into empty space within seconds.
2. **Autopilot doesn't follow plotted courses:**
   - Even when a course is set in the Galaxy Map, autopilot just weaves along its scenic curve instead of steering cleanly toward the target's real 3D vector.
3. **Single-system streaming only:**
   - `galaxy3d.js` only keeps one active star system (`generateSystem(world)`) loaded at a time, switching only when within `120 ly` of a plotted target world. Neighboring star systems aren't streamed dynamically as you approach them in free flight.
4. **No seamless orbital-to-surface transition yet:**
   - Right now planets are orbiting spheres you can approach in space — you cannot fly straight through their atmosphere and land on procedural terrain without a loading screen.

---

## 2. Goal: No Man's Sky-Style Seamless Enter & Exit
What needs to be built so entering/leaving planets feels real:
- **No loading screen, no "Press Land" button:** As you fly down toward a planet:
  1. High orbit → outer atmosphere haze thickens and sky tint transitions from black space to daylight/sunset.
  2. Low orbit → progressive **procedural terrain LOD** (quadtree/sphere-patch heightmap) streams in underneath you.
  3. Atmospheric drag slows the ship naturally; gravity pulls you smoothly toward the surface.
  4. Touchdown → option to step out on foot (`Boba Fett` / astronaut) and walk around your landed train/ship.
  5. Takeoff → climb back through clouds and atmosphere into open space seamlessly, leaving the planet shrinking behind you.

---

## 3. Scale Math Requirements (`Float64` km Everywhere)
- Store **all positions, velocities, and radii in double-precision kilometers (`km`)**:
  - Train length: `~0.32 km` (`320 m`) · Escort Falcon/Freighter: `~0.034 km` (`34 m`)
  - Planet radii: real km per world (Coruscant `6,120 km`, Tatooine `5,232 km`, Hoth `3,600 km`, Mustafar `2,100 km`, Yavin/Endor gas giants `~50,000 km`, moons `600–2,500 km`)
  - Star radii: real km (`450,000–1,200,000 km`)
  - `1 AU = 149,597,870.7 km` · `1 ly = 9,460,730,472,580.8 km` · `c = 299,792.458 km/s`
- **Floating-origin rendering:**
  - Always subtract `(objectPosKm - shipPosKm)` in `Float64` **before** passing coordinates to Three.js (`Float32`).
  - Inside the GPU-safe range render at true `1:1` meters.
  - Beyond the GPU-safe range project along the exact unit vector onto a safe shell with:
    `scale = radiusMeters * (shellDist / realDistMeters)`
    so apparent angular size (`r / d`) stays mathematically exact with zero clipping or z-fighting.
- **3-tier LOD streaming:**
  - **Tier 0 (Galaxy):** All `2,001+` systems from `assets/outer-rim/data/star-wars.json` as cheap star points.
  - **Tier 1 (Local System):** Central star(s) (twin suns for Tatooine) + orbiting planets & moons at real AU/lunar distances.
  - **Tier 2 (Close Approach):** High-detail planet globe, atmosphere shader, rings, and eventually procedural surface patches.

---

## 4. Physics Requirements
- **Strict `d = v × t`:**
  - `shipPosKm += forward * speedKms * dt`
  - `ETA = remainingKm / speedKms`
- **Separate explicit flight modes (no silent runaway speed):**
  - **Sublight:** Real `m/s` → `km/s` matching `sim.speed` (used near planets, moons, and Terminus).
  - **Supercruise / Frame-shift:** Explicit toggle (or hold Boost in deep space) with predictable acceleration **and** automatic deceleration when approaching a planet/target.
  - **Hyperspace Jump (`J`):** Uses the existing Astral Express warp tunnel animation.
- **Orbital & atmospheric physics near planets:**
  - Inverse-square gravity toward nearby planet/moon centers (`g ∝ -1 / r²`).
  - Vacuum orbital coasting above atmosphere altitude.
  - Progressive atmospheric drag when descending into atmosphere.
  - Smooth manual heading + optional course-following autopilot.

---

## 5. What Is Still Missing from Outer Rim (Not Bundled Here)
The full `outer-rim` mirror (~277 MB) had extra files that were **not** copied into `outer-rim-express` to avoid bloat:
1. **Procedural surface terrain & on-foot planetary exploration** (Outer Rim's terrain shaders, foliage, and Boba Fett surface controller — not yet integrated into `outer-rim-express`).
2. **Additional 3D models** (if wanted later):
   - `/models/small-bodies/`: `bennu.glb`, `ceres.glb`, `eros.glb`, `itokawa.glb`, `phobos.glb`, `vesta.glb`
   - `/models/spacecraft/`: `cassini.glb`, `galileo.glb`, `juno.glb`, `jwst.glb`, `parker.glb`, `pioneer10.glb`, `rosetta.glb`, `voyager1.glb`
3. **Full planet texture sets & relief maps:**
   - `/textures/ground/**`, `/textures/relief/**`, `/textures/lunar/**`, `/textures/orbit/**`, `/textures/hd/**`, `/textures/sites/**`
   - Remaining `/textures/exo/**` variants (this repo already includes `/textures/exo/sd/` and core planet JPGs).
4. **Astronomical / galaxy data catalogs** (only `star-wars.json` + `planet-relief.json` / `solar-system.json` if present are included here; Outer Rim's `gaia-stars.bin`, `gaia-motion.bin`, `zoa-galaxies/`, `layers/`, `filaments/` are omitted).

---

## 6. Key Files & What NOT to Touch
### Edit these for the new space engine
- `src/ext/universe.js` — `Float64` km math, world placement, star system generator
- `src/ext/galaxy3d.js` — Floating-origin 3-tier LOD renderer, travel physics, telemetry HUD
- `src/ext/galaxymap.js` — 2D Galaxy Map (`N`), `This System` tab, `Set Course` / `Jump`, waypoint beacon
- `src/ext/space.js` — Skybox, nebula cube, resolved stars, asteroid belt, dust, warp tunnel
- `src/main.js` — Main loop hookup (lines 37–38 and line 174)

### Keep untouched (Astral Express core)
- `src/ext/train.js` (locomotive + 13 articulated curving coaches)
- `src/ext/stream.js` (gold→white→violet star-rail trail)
- `src/ext/station.js` (Meridian Terminus)
- `src/ext/onfoot.js` (Terminus platform walking)
- `src/int/**` (all 13 coach interiors & player controller)
- `src/core/sim.js` contract (`sim.pos`, `sim.quat`, `sim.speed`, `sim.maxSpeed`, `sim.boost`, `sim.brake`, `sim.auto`)
