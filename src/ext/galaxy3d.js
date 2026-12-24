import * as THREE from 'three';
import { AU_KM, KIND_ATM, LY_KM, formatDistKm, formatSpeedKms, generateSystem } from './universe.js';
import { Planet, Scatter, warpMeters } from './planet.js';

/*
 * Real-scale open universe.
 *  - this.rel      : ship position in km relative to the current system (Float64, metre precision)
 *  - this.frame    : rotation universe -> train world. Near a planet it keeps "planet up" = +Y,
 *                    so the train keeps its own flat-flying controls while flying around a globe.
 *  - speed         : the train's own speed. Near the ground it is true m/s; it scales with altitude
 *                    (x1 per 500 m, up to the speedometer's x20,000) so real distances stay flyable.
 */
const STAR_SHELL = 3300;
const MIN_ALT_KM = .03;
const Y = new THREE.Vector3(0, 1, 0);
const smooth = x => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };

function makeGlowTex() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const g = cv.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.2, 'rgba(255,244,218,0.88)');
  gr.addColorStop(0.5, 'rgba(140,200,255,0.22)');
  gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Galaxy3D {
  constructor(parent, ctx) {
    this.ctx = ctx;
    this.group = new THREE.Group();
    this.group.name = 'Galaxy3D';
    parent.add(this.group);
    this.glowTex = makeGlowTex();

    this.worlds = [];
    this.origin = { x: 0, y: 0, z: 0 };
    this.rel = new THREE.Vector3();
    this.frame = new THREE.Quaternion();
    this.sunDir = new THREE.Vector3(.62, .42, .48).normalize();
    this.speedKms = 0;
    this.altKm = Infinity;
    this.currentSystem = null;
    this.planets = []; // { body, planet }
    this.stars = [];   // { body, obj }
    this.target = null;
    this.nearest = null;
    this.onArrive = null;
    this.pending = null; // world to enter when the warp tunnel peaks
    this.flightMode = 'free'; // 'free' | 'autoland' | 'autoexit'
    this.vertKms = 0; // signed vertical speed relative to nearest planet (+ climb, - descend)
    this._prevAltKm = null;
    this._prevNearId = null;
    this._handoffFired = false;

    this.starPoints = null;
    this.layer = new THREE.Group(); // planets & scatter, rotated by this.frame
    this.group.add(this.layer);
    this.scatter = new Scatter(this.layer);

    this._fwd = new THREE.Vector3();
    this._a = new THREE.Vector3();
    this._b = new THREE.Vector3();
    this._q = new THREE.Quaternion();
    this._buildMarkers();
  }

  get shipPosKm() { return { x: this.origin.x + this.rel.x, y: this.origin.y + this.rel.y, z: this.origin.z + this.rel.z }; }

  currentGridPos() {
    const G = 5000 * LY_KM, p = this.shipPosKm;
    return { x: p.x / G, y: -p.z / G };
  }

  setWorlds(worlds, startWorld) {
    this.worlds = worlds || [];
    this._buildStars();
    if (startWorld) this.enterSystem(startWorld, true);
  }

  _buildStars() {
    if (!this.worlds.length) return;
    const n = this.worlds.length;
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), C = new THREE.Color(), white = new THREE.Color(0xffffff);
    for (let i = 0; i < n; i++) {
      C.setHex(KIND_ATM[this.worlds[i].kind] || 0xbcd8ff).lerp(white, .35);
      col.set([C.r, C.g, C.b], i * 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.starPoints = new THREE.Points(geo, new THREE.PointsMaterial({ size: 16, map: this.glowTex, vertexColors: true, transparent: true, opacity: .9, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.starPoints.frustumCulled = false;
    this.starPoints.renderOrder = -6;
    this.group.add(this.starPoints);
  }

  enterSystem(world, placeInOrbit = false) {
    if (!world) return;
    if (this.currentSystem?.key === world.key && !placeInOrbit) return;
    const abs = this.shipPosKm;

    for (const p of this.planets) { this.layer.remove(p.planet.group); this.group.remove(p.planet.sky); p.planet.dispose(); }
    for (const s of this.stars) this.layer.remove(s.obj);
    this.scatter.clear();
    this.planets = []; this.stars = [];

    // generate around (0,0,0) so positions keep metre precision, then publish absolute ones for the map
    const sys = generateSystem({ ...world, posKm: { x: 0, y: 0, z: 0 } });
    sys.world = world;
    this.currentSystem = sys;
    this.origin = { ...world.posKm };
    this.rel.set(abs.x - this.origin.x, abs.y - this.origin.y, abs.z - this.origin.z);
    for (const b of sys.bodies) {
      b.rel = new THREE.Vector3(b.posKm.x, b.posKm.y, b.posKm.z);
      b.posKm = { x: this.origin.x + b.rel.x, y: this.origin.y + b.rel.y, z: this.origin.z + b.rel.z };
    }
    const star = sys.bodies[0];
    for (const b of sys.bodies) {
      if (b.role === 'star') {
        const obj = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, color: b.color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
        obj.renderOrder = -4;
        this.layer.add(obj);
        this.stars.push({ body: b, obj });
      } else {
        const sun = star.rel.clone().sub(b.rel).normalize();
        const planet = new Planet(b, sun, KIND_ATM[b.kind] || 0x6ea8ff);
        this.layer.add(planet.group);
        this.group.add(planet.sky);
        this.planets.push({ body: b, planet });
      }
    }

    if (placeInOrbit) {
      const p = sys.primary, sun = star.rel.clone().sub(p.rel).normalize();
      // high orbit on the day side, planet ahead and a little below
      const side = new THREE.Vector3().crossVectors(Y, sun).normalize();
      const out = sun.multiplyScalar(.75).addScaledVector(side, .6).addScaledVector(Y, .28).normalize();
      this.rel.copy(p.rel).addScaledVector(out, p.radiusKm * 2.6);
      const ship = this.ctx.sim;
      const fwd = ship ? this._fwd.set(0, 0, 1).applyQuaternion(ship.quat) : this._fwd.set(0, 0, 1);
      const aim = this._a.copy(out).negate().addScaledVector(Y, .32).normalize();
      this.frame.setFromUnitVectors(aim, fwd);
    }
    this._updateMarkerList();
  }

  /** A galaxy world as target means its main planet, not the star at the system centre. */
  setTarget(t) {
    if (t?.world) {
      const main = generateSystem({ ...t.world, posKm: { x: 0, y: 0, z: 0 } }).primary, o = t.world.posKm;
      t.posKm = { x: o.x + main.posKm.x, y: o.y + main.posKm.y, z: o.z + main.posKm.z };
      t.radiusKm = main.radiusKm;
    }
    this.target = t || null;
  }

  /** Vector (km) from the ship to the target, in the universe frame. */
  toTarget(out) {
    const t = this.target;
    return out.set(t.posKm.x - this.origin.x - this.rel.x, t.posKm.y - this.origin.y - this.rel.y, t.posKm.z - this.origin.z - this.rel.z);
  }

  _nearestPlanet() {
    let best = null, bd = Infinity;
    for (const p of this.planets) {
      const d = this.rel.distanceTo(p.body.rel) - p.body.radiusKm;
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }

  /** Move by d = v*t. Returns nothing; updates rel, speedKms, altKm. */
  _fly(dt, sim) {
    const near = this._nearestPlanet();
    const alt0 = near ? this.rel.distanceTo(near.body.rel) - near.body.radiusKm : Infinity;
    const scale = Math.min(20000, Math.max(1, alt0 * 2));
    let v = sim.speed / 1000 * scale;
    const dir = this._fwd.set(0, 0, 1).applyQuaternion(sim.quat).applyQuaternion(this._q.copy(this.frame).invert());

    // Autopilot modes: Auto Land, Auto Exit, or plotted-course cruise
    let engaged = false;
    if (near && (this.flightMode === 'autoland' || this.flightMode === 'autoexit') && !sim.script) {
      const up = this._b.copy(this.rel).sub(near.body.rel).normalize();
      if (this.flightMode === 'autoland') {
        const targetAlt = 0.08; // hover 80 m above procedural terrain
        if (alt0 <= targetAlt + 0.04) {
          this.flightMode = 'free';
          sim.brake = true;
          sim.cruise = 0;
          sim.aim = null;
          this.ctx.ui?.toast?.(`Landed above ${near.body.name} (${Math.round(alt0 * 1000)} m)`);
        } else {
          engaged = true;
          sim.auto = true;
          sim.brake = false;
          sim.cruise = alt0 > 12 ? 0.95 : 0.45;
          const desc = Math.max(0.018, Math.min(220, alt0 * 0.45));
          v = Math.max(v, desc);
          v = Math.min(v, desc);
          dir.copy(up).negate();
          // Natural ~38° glide slope so train stays well inside sim.pitch [-0.9, 0.9]
          const horiz = this._a.copy(dir).addScaledVector(up, -dir.dot(up));
          if (horiz.lengthSq() < 0.01) horiz.set(0, 0, 1).applyQuaternion(sim.quat).applyQuaternion(this._q.copy(this.frame).invert());
          horiz.normalize();
          this.aimWorld = (this.aimWorld || new THREE.Vector3()).copy(horiz).multiplyScalar(0.75).addScaledVector(up, -0.66).normalize().applyQuaternion(this.frame);
        }
      } else {
        const exitAlt = Math.min(near.body.radiusKm * 0.35, 160); // clear upper atmosphere cleanly into orbit
        if (alt0 >= exitAlt) {
          this.flightMode = 'free';
          sim.aim = null;
          sim.cruise = 0.55;
          this.ctx.ui?.toast?.(`Orbit reached above ${near.body.name} (${Math.round(alt0)} km)`);
        } else {
          engaged = true;
          sim.auto = true;
          sim.brake = false;
          sim.cruise = 1;
          v = Math.max(0.18, Math.min(45, 0.35 + alt0 * 0.32));
          // Smooth ~42° climb vector (matches train pitch limit so it never stalls!)
          const fwdBase = this._a.set(0, 0, 1).applyQuaternion(sim.quat).applyQuaternion(this._q.copy(this.frame).invert());
          const horiz = fwdBase.addScaledVector(up, -fwdBase.dot(up));
          if (horiz.lengthSq() < 0.01) horiz.set(1, 0, 0);
          horiz.normalize();
          dir.copy(horiz).multiplyScalar(0.68).addScaledVector(up, 0.73).normalize();
          this.aimWorld = (this.aimWorld || new THREE.Vector3()).copy(dir).applyQuaternion(this.frame);
        }
      }
    } else if (this.target && sim.auto && !sim.script && !sim.brake) {
      const to = this.toTarget(this._a), dist = to.length();
      const stop = (this.target.radiusKm || 5000) * 1.5, rem = dist - stop;
      if (rem > 0) {
        engaged = true;
        if (this._cruiseWas === undefined) this._cruiseWas = sim.cruise ?? .55;
        sim.cruise = 1; // both pilots run the train flat out
        to.divideScalar(dist);
        let want = to;
        if (near) { // never cut through the planet we are next to
          const up = this._b.copy(this.rel).sub(near.body.rel).normalize(), dn = to.dot(up);
          if (dn < .45 && alt0 < near.body.radiusKm * .65) { // climb out first, then head for the target
            const flat = to.clone().addScaledVector(up, -dn);
            if (flat.lengthSq() < .04) flat.copy(dir).addScaledVector(up, -dir.dot(up));
            want = flat.normalize().addScaledVector(up, .55).normalize();
          }
        }
        const align = smooth((dir.dot(want) - .96) / .035);
        this.cruise = Math.min(rem * .35, Math.max(v, (this.cruise || v) * Math.exp(dt * 1.6) + dt * 50));
        if (near && alt0 < near.body.radiusKm * .65) this.cruise = Math.min(this.cruise, Math.max(v, alt0 * .5));
        if (sim.hyper && align > .9 && this.cruise > v) { v = Math.min(this.cruise, rem / Math.max(dt, 1e-3) * .5); dir.lerp(want, align).normalize(); }
        this.aimWorld = (this.aimWorld || new THREE.Vector3()).copy(want).applyQuaternion(this.frame);
        // The train can only pitch ~50 degrees. Out in open space, swing the sky until the course is dead ahead.
        if (!near || alt0 > near.body.radiusKm * .65) {
          const fwd = this._b.set(0, 0, 1).applyQuaternion(sim.quat);
          const swing = new THREE.Quaternion().setFromUnitVectors(this.aimWorld, fwd);
          this.frame.premultiply(new THREE.Quaternion().slerp(swing, 1 - Math.exp(-dt * 1.2))).normalize();
          this.aimWorld.copy(want).applyQuaternion(this.frame);
        }
      }
    }
    if (engaged) sim.aim = { yaw: Math.atan2(this.aimWorld.x, this.aimWorld.z), pitch: Math.asin(Math.max(-1, Math.min(1, this.aimWorld.y))) };
    else { sim.aim = null; this.cruise = 0; if (this._cruiseWas !== undefined) { sim.cruise = this._cruiseWas; this._cruiseWas = undefined; } }
    if (!sim.hyper) this.cruise = 0;

    this.speedKms = v;
    this.rel.addScaledVector(dir, v * dt);

    // Ground: the train hovers, it never goes through terrain
    this.altKm = Infinity;
    const p = this._nearestPlanet();
    if (p) {
      const up = this._b.copy(this.rel).sub(p.body.rel);
      let r = up.length();
      up.divideScalar(r);
      if (r < p.body.radiusKm + 25) {
        const floor = p.planet.surfaceKm(up.x, up.y, up.z) + MIN_ALT_KM;
        if (r < floor) {
          r = floor;
          this.rel.copy(p.body.rel).addScaledVector(up, r);
          if (sim.pitch < 0) sim.pitch *= Math.exp(-dt * 4);
        }
        this.altKm = r - p.planet.surfaceKm(up.x, up.y, up.z);
      } else this.altKm = r - p.body.radiusKm;
    }

    // Arrival
    if (this.target && this.toTarget(this._a).length() < (this.target.radiusKm || 5000) * 1.65) {
      const t = this.target;
      this.target = null; sim.aim = null; sim.hyper = false;
      this.onArrive?.(t);
    }
  }

  /** Rotate the universe so that the local "down" of a nearby planet is the train's down. */
  _level(dt) {
    const p = this._nearestPlanet();
    if (!p) return;
    const R = p.body.radiusKm, up = this._a.copy(this.rel).sub(p.body.rel), alt = up.length() - R;
    const w = 1 - smooth((alt / R - .05) / .6);
    if (w <= 0) return;
    up.normalize().applyQuaternion(this.frame);
    const delta = this._q.setFromUnitVectors(up, Y);
    const k = w * (1 - Math.exp(-dt * (alt < R * .05 ? 12 : 1.2)));
    this.frame.premultiply(new THREE.Quaternion().slerp(delta, k)).normalize();
  }

  update(dt, sim) {
    if (!this.worlds.length || !this.currentSystem) return;
    this.ctx.sim = sim;
    this._fly(dt, sim);

    // stream in whichever system we are actually inside
    this._scan = (this._scan || 0) - dt;
    if (this._scan <= 0) {
      this._scan = .5;
      const a = this.shipPosKm;
      for (const w of this.worlds) {
        if (w.key === this.currentSystem.key) continue;
        if (Math.hypot(w.posKm.x - a.x, w.posKm.y - a.y, w.posKm.z - a.z) < 80 * AU_KM) { this.enterSystem(w, false); break; }
      }
    }

    this._level(dt);
    this.layer.quaternion.copy(this.frame);
    const near = this._nearestPlanet();

    // distant galaxy stars (direction only)
    if (this.starPoints) {
      const attr = this.starPoints.geometry.getAttribute('position'), arr = attr.array, a = this.shipPosKm;
      this.starPoints.quaternion.copy(this.frame);
      for (let i = 0; i < this.worlds.length; i++) {
        const w = this.worlds[i];
        const dx = w.posKm.x - a.x, dy = w.posKm.y - a.y, dz = w.posKm.z - a.z, d = Math.hypot(dx, dy, dz);
        const k = d < 80 * AU_KM ? 0 : STAR_SHELL / d;
        arr[i * 3] = dx * k; arr[i * 3 + 1] = dy * k; arr[i * 3 + 2] = dz * k;
      }
      attr.needsUpdate = true;
    }

    for (const { body, obj } of this.stars) {
      const v = this._a.copy(body.rel).sub(this.rel), d = v.length() * 1000, shown = warpMeters(d);
      obj.position.copy(v).multiplyScalar(1000 * shown / d);
      obj.scale.setScalar(Math.max(34, body.radiusKm * 1000 * shown / d * 7));
    }

    // camera position in universe orientation (km, relative to ship)
    this.group.updateWorldMatrix(true, false);
    const cam = this.ctx.camera;
    const camLocal = this._b.set(0, 0, 0);
    if (cam) { cam.updateWorldMatrix(true, false); camLocal.setFromMatrixPosition(cam.matrixWorld); this.group.worldToLocal(camLocal); }
    const camKm = camLocal.clone().applyQuaternion(this._q.copy(this.frame).invert()).multiplyScalar(.001);

    // Lower patch budget (3/frame instead of 9) stops landing & takeoff frame-time spikes
    let budget = 3;
    for (const item of this.planets) {
      const { body, planet } = item;
      const shipRel = this._a.copy(this.rel).sub(body.rel);
      const camPlanet = planet.uniforms.uCam.value.copy(shipRel).add(camKm);
      planet.uniforms.uTime.value += dt;
      const isNear = item === near;
      planet.update(camPlanet, isNear ? budget : 0.6);
      planet.place(shipRel);
      planet.sky.visible = planet.uniforms.uDens.value > 0 && camPlanet.length() < body.radiusKm * 40;
      planet.sky.position.copy(camLocal);
      planet.sky.quaternion.copy(this.frame);
      planet.sky.renderOrder = isNear ? -4.5 : -5;
    }
    this.scatter.update(near?.planet, this._a.copy(this.rel).sub(near ? near.body.rel : this.rel), this.altKm);

    // light the train from the local star
    if (near) this.sunDir.copy(near.planet.uniforms.uSun.value).applyQuaternion(this.frame);
    const space = this.ctx.space;
    if (space) {
      space.sunDir.copy(this.sunDir);
      space.sun.visible = false;
      space.sky.quaternion.multiply(this.frame);
      for (const r of space.rocks || []) r.visible = this.altKm > 2000;
    }

    this.nearest = near ? { body: near.body, altKm: this.altKm } : null;
    // Signed vertical speed (climb vs descend) relative to nearest planet
    if (near) {
      if (this._prevNearId === near.body.id && this._prevAltKm !== null && dt > 0.001) {
        const rawVs = (this.altKm - this._prevAltKm) / dt;
        this.vertKms += (rawVs - this.vertKms) * (1 - Math.exp(-dt * 6));
      } else this.vertKms = 0;
      this._prevNearId = near.body.id;
      this._prevAltKm = this.altKm;
    } else {
      this.vertKms = 0;
      this._prevNearId = null;
      this._prevAltKm = null;
    }
    // Subtle cloud-veil transition wash when passing through planet cloud deck (3.5 - 8.5 km)
    if (this.ctx.gfx?.f?.wash && near && near.planet.uniforms.uCloud.value > 0.05) {
      const ck = Math.max(0, 1 - Math.abs(this.altKm - 6) / 2.6);
      if (ck > 0.01) {
        const w = ck * ck * near.planet.uniforms.uCloud.value * 0.55;
        this.ctx.gfx.f.wash.value.r = Math.max(this.ctx.gfx.f.wash.value.r, w * 0.85);
        this.ctx.gfx.f.wash.value.g = Math.max(this.ctx.gfx.f.wash.value.g, w * 0.9);
        this.ctx.gfx.f.wash.value.b = Math.max(this.ctx.gfx.f.wash.value.b, w);
      }
    }
    this._updateNativeHud(near);
    this._drawMarkers(cam);
    const spd = document.getElementById('speed');
    if (spd) {
      const [n, unit] = formatSpeedKms(this.speedKms).split(' ');
      spd.textContent = n; if (spd.nextElementSibling) spd.nextElementSibling.textContent = unit;
    }
  }

  /* ── Native top-bar actions (zero extra floating boxes!) ── */
  toggleLand() {
    if (!this._nearestPlanet()) return;
    if (this.flightMode === 'autoland') {
      this.flightMode = 'free';
      this.ctx.sim.aim = null;
      this.ctx.ui?.toast?.('Manual landing');
    } else {
      this.flightMode = 'autoland';
      this.ctx.sim.brake = false;
      this.ctx.sim.auto = true;
      this.ctx.ui?.toast?.('Auto Land engaged — click Land again for manual');
    }
  }

  toggleExit() {
    if (!this._nearestPlanet()) return;
    if (this.flightMode === 'autoexit') {
      this.flightMode = 'free';
      this.ctx.sim.aim = null;
      this.ctx.ui?.toast?.('Manual exit');
    } else {
      this.flightMode = 'autoexit';
      this.ctx.sim.brake = false;
      this.ctx.sim.auto = true;
      this.ctx.ui?.toast?.('Auto Exit engaged — click Exit again for manual');
    }
  }

  _updateNativeHud(near) {
    const bl = document.getElementById('b-land');
    const be = document.getElementById('b-exit');
    if (bl) bl.textContent = this.flightMode === 'autoland' ? 'Land ✓' : 'Land';
    if (be) be.textContent = this.flightMode === 'autoexit' ? 'Exit ✓' : 'Exit';
    const wEl = document.getElementById('world');
    if (!wEl) return;
    const alt = this.altKm;
    const zone = near && Number.isFinite(alt)
      ? alt < 1.2 ? 'Surface' : alt < 12 ? 'Clouds' : alt < 85 ? 'Upper Atm' : alt < near.body.radiusKm * 3.5 ? 'Orbit' : 'Space'
      : 'Deep Space';
    const v = this.vertKms;
    const vs = Math.abs(v) < 0.002 ? '' : v > 0 ? ` · ↑ ${formatSpeedKms(v)}` : ` · ↓ ${formatSpeedKms(-v)}`;
    const base = near ? `${near.body.name} · ${zone} · ${formatDistKm(Math.max(0, alt))}${vs}` : (this.currentSystem?.name || 'Deep Space');
    if (wEl.textContent !== base) wEl.textContent = base;
  }

  /* ── waypoints: one small marker per body in this system ── */
  _buildMarkers() {
    const st = document.createElement('style');
    st.textContent = `
      #waypoints { position:fixed; inset:0; z-index:9; pointer-events:none; overflow:hidden; font:11.5px Jost,system-ui,sans-serif; color:#e6f0ff; }
      #waypoints div { position:absolute; top:0; left:0; display:flex; align-items:center; gap:6px; white-space:nowrap; text-shadow:0 1px 4px #000; }
      #waypoints i { width:7px; height:7px; margin:-3.5px 0 0 -3.5px; border:1.5px solid #9fd4ff; transform:rotate(45deg); }
      body.hide-ui #waypoints { display:none; }`;
    document.head.appendChild(st);
    this.markerBox = document.createElement('div');
    this.markerBox.id = 'waypoints';
    document.body.appendChild(this.markerBox);
    this.markers = [];
  }

  _updateMarkerList() {
    this.markerBox.textContent = '';
    this.markers = this.planets.map(({ body }) => {
      const el = document.createElement('div');
      el.innerHTML = '<i></i><span></span>';
      this.markerBox.appendChild(el);
      return { body, el, label: el.lastChild };
    });
  }

  _drawMarkers(cam) {
    const show = cam && !this.ctx.inside;
    this.markerBox.style.display = show ? '' : 'none';
    if (!show) return;
    for (const { body, el, label } of this.markers) {
      const v = this._a.copy(body.rel).sub(this.rel), d = v.length(), alt = d - body.radiusKm;
      v.applyQuaternion(this.frame).multiplyScalar(1000);
      this.group.localToWorld(v).project(cam);
      const on = v.z < 1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1 && alt > body.radiusKm * .5 && this.target?.body !== body;
      el.style.display = on ? '' : 'none';
      if (!on) continue;
      el.style.transform = `translate(${(v.x * .5 + .5) * innerWidth}px,${(.5 - v.y * .5) * innerHeight}px)`;
      label.textContent = `${body.name} · ${formatDistKm(alt)}`;
    }
  }
}
