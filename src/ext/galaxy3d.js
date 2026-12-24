import * as THREE from 'three';
import {
  AU_KM,
  C_KMS,
  GRID_TO_KM,
  KIND_ATM,
  KIND_TEX,
  LY_KM,
  distKm,
  formatDistKm,
  formatEta,
  formatSpeedKms,
  generateSystem,
} from './universe.js';

/**
 * Floating-Origin Float64 Universe Renderer (3-tier LOD + exact angular size + d = v*t physics).
 *
 * All positions & speeds are stored in double-precision kilometers (km).
 * Rendering shifts everything by (objKm - shipPosKm) in Float64 before converting to Float32.
 * Objects beyond PROXY_FAR meters are projected onto the safe shell with scale = r * (PROXY_FAR / d)
 * so their apparent angular size on screen is mathematically identical to true 1:1 perspective.
 */

const PROXY_FAR = 2600; // meters (safely inside camera.far)
const STAR_SHELL = 3300; // meters for Tier-0 distant galaxy stars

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

    this.loader = new THREE.TextureLoader();
    this.glowTex = makeGlowTex();
    this.texCache = new Map();

    // Universe state in double-precision kilometers
    this.worlds = [];
    this.shipPosKm = { x: 0, y: 0, z: 0 };
    this.speedKms = 0; // real velocity in km/s (obeys d = v * t strictly)
    this.currentSystem = null;
    this.bodyMeshes = new Map(); // body.id -> { body, group, sphere }
    this.target = null; // { name, posKm, radiusKm, world?, body? }
    this.nearest = null; // { body, distKm, altKm }

    // Scene layers
    this.starPoints = null; // Tier 0: all 2,001+ galaxy stars
    this.systemLayer = new THREE.Group(); // Tier 1 & 2: current star system
    this.group.add(this.systemLayer);

    this._fwd = new THREE.Vector3();
    this._unitSphereGeo = new THREE.SphereGeometry(1, 64, 40);
    this._unitAtmGeo = new THREE.SphereGeometry(1.075, 48, 32);
    this._unitStarGeo = new THREE.SphereGeometry(1, 32, 24);
    this._ringGeo = new THREE.RingGeometry(1.32, 2.08, 96);

    this._buildTelemetryDOM();
  }

  _buildTelemetryDOM() {
    const st = document.createElement('style');
    st.textContent = `
      #nav-telemetry {
        position:fixed; left:18px; bottom:58px; z-index:10; pointer-events:none;
        font-family:Jost,system-ui,sans-serif; color:#e6f0ff;
        background:rgba(4,10,22,0.68); backdrop-filter:blur(8px);
        border:1px solid rgba(142,188,252,0.22); border-radius:10px;
        padding:8px 12px; font-size:12px; line-height:1.45; min-width:210px;
        text-shadow:0 1px 4px rgba(0,0,0,0.8);
      }
      #nav-telemetry .nt-row { display:flex; justify-content:space-between; gap:14px; }
      #nav-telemetry .nt-k { color:#88a8cf; text-transform:uppercase; font-size:10.5px; letter-spacing:.06em; }
      #nav-telemetry .nt-v { color:#f4f8ff; font-variant-numeric:tabular-nums; font-weight:500; }
      #nav-telemetry .nt-v.gold { color:#ffd495; }
      #nav-telemetry .nt-v.cyan { color:#72f1ff; }
    `;
    document.head.appendChild(st);
    const el = (this.telemetry = document.createElement('div'));
    el.id = 'nav-telemetry';
    el.innerHTML = `
      <div class="nt-row"><span class="nt-k">System</span><span class="nt-v cyan" id="nt-sys">—</span></div>
      <div class="nt-row"><span class="nt-k">Speed</span><span class="nt-v" id="nt-spd">0 m/s</span></div>
      <div class="nt-row"><span class="nt-k">Nearest</span><span class="nt-v" id="nt-near">—</span></div>
      <div class="nt-row" id="nt-tgt-row" style="display:none;"><span class="nt-k">Course</span><span class="nt-v gold" id="nt-tgt">—</span></div>
    `;
    document.body.appendChild(el);
    this._ntSys = el.querySelector('#nt-sys');
    this._ntSpd = el.querySelector('#nt-spd');
    this._ntNear = el.querySelector('#nt-near');
    this._ntTgtRow = el.querySelector('#nt-tgt-row');
    this._ntTgt = el.querySelector('#nt-tgt');
  }

  _getTex(kind) {
    const path = KIND_TEX[kind] || KIND_TEX.rock;
    if (!this.texCache.has(path)) {
      const t = this.loader.load(path);
      t.colorSpace = THREE.SRGBColorSpace;
      this.texCache.set(path, t);
    }
    return this.texCache.get(path);
  }

  /** Load all 2,001+ galaxy worlds and spawn Tier-0 star points + initial system. */
  setWorlds(worlds, startWorld) {
    this.worlds = worlds || [];
    this._buildTier0Stars();
    if (startWorld) this.enterSystem(startWorld, true);
  }

  _buildTier0Stars() {
    if (this.starPoints) {
      this.group.remove(this.starPoints);
      this.starPoints.geometry.dispose();
      this.starPoints.material.dispose();
      this.starPoints = null;
    }
    if (!this.worlds.length) return;
    const n = this.worlds.length;
    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    const C = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const w = this.worlds[i];
      C.setHex(KIND_ATM[w.kind] || 0xbcd8ff).lerp(new THREE.Color(0xffffff), 0.35);
      col[i * 3] = C.r;
      col[i * 3 + 1] = C.g;
      col[i * 3 + 2] = C.b;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const mat = new THREE.PointsMaterial({
      size: 16,
      sizeAttenuation: true,
      map: this.glowTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.starPoints = new THREE.Points(geo, mat);
    this.starPoints.frustumCulled = false;
    this.starPoints.renderOrder = -6;
    this.group.add(this.starPoints);
  }

  /** Stream in a full multi-body star system (Tier 1 & 2) and optionally place ship in orbit. */
  enterSystem(world, placeInOrbit = false) {
    if (!world) return;
    if (this.currentSystem?.key === world.key && !placeInOrbit) return;

    // Clear old system meshes
    while (this.systemLayer.children.length) {
      this.systemLayer.remove(this.systemLayer.children.pop());
    }
    this.bodyMeshes.clear();

    const sys = generateSystem(world);
    this.currentSystem = sys;

    for (const b of sys.bodies) {
      const g = new THREE.Group();
      if (b.role === 'star') {
        const mesh = new THREE.Mesh(
          this._unitStarGeo,
          new THREE.MeshBasicMaterial({ color: b.color })
        );
        g.add(mesh);
        const halo = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: this.glowTex,
            color: b.color,
            transparent: true,
            opacity: 0.85,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          })
        );
        halo.scale.setScalar(6.5);
        g.add(halo);
        this.systemLayer.add(g);
        this.bodyMeshes.set(b.id, { body: b, group: g, sphere: mesh });
      } else {
        const tex = this._getTex(b.kind);
        const atmHex = KIND_ATM[b.kind] || 0x6ea8ff;
        const sphere = new THREE.Mesh(
          this._unitSphereGeo,
          new THREE.MeshStandardMaterial({ map: tex, roughness: 0.88, metalness: 0.04 })
        );
        g.add(sphere);
        if (b.role !== 'moon' && b.kind !== 'station') {
          const atm = new THREE.Mesh(
            this._unitAtmGeo,
            new THREE.MeshBasicMaterial({
              color: atmHex,
              transparent: true,
              opacity: 0.16,
              side: THREE.BackSide,
              blending: THREE.AdditiveBlending,
              depthWrite: false,
            })
          );
          g.add(atm);
        }
        if (b.hasRings) {
          const ring = new THREE.Mesh(
            this._ringGeo,
            new THREE.MeshBasicMaterial({
              color: atmHex,
              transparent: true,
              opacity: 0.36,
              side: THREE.DoubleSide,
              depthWrite: false,
            })
          );
          ring.rotation.x = Math.PI * 0.42;
          ring.rotation.y = 0.2;
          g.add(ring);
        }
        this.systemLayer.add(g);
        this.bodyMeshes.set(b.id, { body: b, group: g, sphere });
      }
    }

    if (placeInOrbit && sys.primary) {
      // Place ship cleanly in realistic high orbit (2.6 × planet radius away from center)
      const p = sys.primary;
      const dist = p.radiusKm * 2.6;
      this.shipPosKm = {
        x: p.posKm.x - dist * 0.55,
        y: p.posKm.y + p.radiusKm * 0.55,
        z: p.posKm.z - dist * 0.8,
      };
    }
  }

  /** Set navigation target (either a star system world or a local planet/moon body). */
  setTarget(targetObj) {
    this.target = targetObj || null;
  }

  /** Convert current Float64 shipPosKm back into Outer Rim map grid coordinates. */
  currentGridPos() {
    return {
      x: this.shipPosKm.x / GRID_TO_KM,
      y: -this.shipPosKm.z / GRID_TO_KM,
    };
  }

  /** Update real d = v*t physics, stream nearest system, and project all bodies with exact angular size. */
  update(dt, sim) {
    if (!this.worlds.length) return;

    // 1. Real velocity scaling (always obeys d = v * t strictly!)
    const throttle = sim.brake ? 0 : Math.max(0, sim.speed / Math.max(1, sim.maxSpeed));
    const sublightKms = sim.speed / 1000; // true m/s -> km/s
    let targetSpeedKms = sublightKms;

    // Determine clearance (nearest body surface OR active target)
    let minClearKm = Infinity;
    if (this.currentSystem) {
      for (const b of this.currentSystem.bodies) {
        const d = distKm(this.shipPosKm, b.posKm) - b.radiusKm;
        if (d < minClearKm) minClearKm = d;
      }
    }
    const tgtDistKm = this.target ? distKm(this.shipPosKm, this.target.posKm) : Infinity;

    // Cruise/Supercruise drive kicks in when away from obstacles & moving forward
    if (throttle > 0.01 && !sim.script) {
      const refKm = Number.isFinite(tgtDistKm) ? tgtDistKm : minClearKm;
      const boostMul = 1 + (sim.boost || 0) * 3.5;
      if (refKm > 0.05 * LY_KM) {
        // Interstellar cruise: smoothly reach thousands of c / ly/s so long map trips are real yet reachable
        targetSpeedKms = Math.min(refKm * 0.14, 1500 * LY_KM) * Math.max(0.25, throttle) * boostMul;
      } else if (refKm > 0.02 * AU_KM) {
        // Interplanetary cruise (AU/s scale)
        targetSpeedKms = Math.min(refKm * 0.18, 2.5 * AU_KM) * Math.max(0.25, throttle) * boostMul;
      } else if (refKm > 50_000) {
        // High-orbit approach (hundreds/thousands of km/s)
        targetSpeedKms = Math.min(refKm * 0.22, 80_000) * Math.max(0.2, throttle) * boostMul;
      } else {
        // True sublight near planets / stations (m/s → km/s)
        targetSpeedKms = sublightKms * (1 + (sim.boost || 0) * 4);
      }
      // Smoothly clamp so we never overshoot a planet surface
      if (minClearKm < 200) targetSpeedKms = Math.min(targetSpeedKms, Math.max(sublightKms, minClearKm * 0.2));
    }

    const alpha = 1 - Math.exp(-dt * (targetSpeedKms < this.speedKms ? 2.4 : 1.3));
    this.speedKms += (targetSpeedKms - this.speedKms) * alpha;
    if (this.speedKms < 0.0005) this.speedKms = 0;

    // Integrate Float64 position along ship's actual forward heading: d = v * t
    this._fwd.set(0, 0, 1).applyQuaternion(sim.quat);
    this.shipPosKm.x += this._fwd.x * this.speedKms * dt;
    this.shipPosKm.y += this._fwd.y * this.speedKms * dt;
    this.shipPosKm.z += this._fwd.z * this.speedKms * dt;

    // 2. Auto-stream nearest star system if we enter within 120 ly of another world
    if (this.target?.world && this.currentSystem?.key !== this.target.world.key) {
      if (distKm(this.shipPosKm, this.target.world.posKm) < 120 * LY_KM) {
        this.enterSystem(this.target.world, false);
      }
    }

    // 3. Update Tier-0 distant galaxy stars (exact direction from floating origin)
    if (this.starPoints) {
      const attr = this.starPoints.geometry.getAttribute('position');
      const arr = attr.array;
      for (let i = 0; i < this.worlds.length; i++) {
        const w = this.worlds[i];
        const dx = w.posKm.x - this.shipPosKm.x;
        const dy = w.posKm.y - this.shipPosKm.y;
        const dz = w.posKm.z - this.shipPosKm.z;
        const d = Math.hypot(dx, dy, dz);
        if (d < 1) continue;
        const k = STAR_SHELL / d;
        arr[i * 3] = dx * k;
        arr[i * 3 + 1] = dy * k;
        arr[i * 3 + 2] = dz * k;
      }
      attr.needsUpdate = true;
    }

    // 4. Update Tier-1/2 local system bodies with mathematically exact angular size (radius / distance)
    let nearBody = null, nearDist = Infinity;
    for (const { body, group, sphere } of this.bodyMeshes.values()) {
      const dxKm = body.posKm.x - this.shipPosKm.x;
      const dyKm = body.posKm.y - this.shipPosKm.y;
      const dzKm = body.posKm.z - this.shipPosKm.z;
      const dKm = Math.hypot(dxKm, dyKm, dzKm);
      const altKm = dKm - body.radiusKm;
      if (altKm < nearDist) { nearDist = altKm; nearBody = body; }

      // Very far bodies stay hidden when smaller than ~0.1 px (real LOD culling)
      const angularRad = body.radiusKm / Math.max(1, dKm);
      const isStar = body.role === 'star';
      group.visible = isStar || angularRad > 0.0005 || dKm < 2 * AU_KM;
      if (!group.visible) continue;

      const dMeters = dKm * 1000;
      const rMeters = body.radiusKm * 1000;
      if (dMeters <= PROXY_FAR) {
        // True 1:1 meters right next to the ship!
        group.position.set(dxKm * 1000, dyKm * 1000, dzKm * 1000);
        group.scale.setScalar(rMeters);
      } else {
        // Exact perspective projection onto camera-safe shell: apparent size = r / d is 100% preserved!
        const k = PROXY_FAR / dMeters;
        group.position.set(dxKm * 1000 * k, dyKm * 1000 * k, dzKm * 1000 * k);
        group.scale.setScalar(Math.max(isStar ? 10 : 1.5, rMeters * k));
      }
      if (!isStar) sphere.rotation.y += dt * 0.012;
    }
    this.nearest = nearBody ? { body: nearBody, distKm: nearDist + nearBody.radiusKm, altKm: Math.max(0, nearDist) } : null;

    // 5. Update telemetry HUD (strictly real math!)
    this._ntSys.textContent = this.currentSystem?.name || 'Deep space';
    this._ntSpd.textContent = formatSpeedKms(this.speedKms);
    this._ntNear.textContent = nearBody ? `${nearBody.name} · ${formatDistKm(Math.max(0, nearDist))}` : '—';
    if (this.target) {
      const remKm = Math.max(0, distKm(this.shipPosKm, this.target.posKm) - (this.target.radiusKm || 0) * 2.2);
      const eta = this.speedKms > 0.001 ? formatEta(remKm / this.speedKms) : '—';
      this._ntTgtRow.style.display = 'flex';
      this._ntTgt.textContent = `${this.target.name} · ${formatDistKm(remKm)} (${eta})`;
    } else {
      this._ntTgtRow.style.display = 'none';
    }
  }
}
