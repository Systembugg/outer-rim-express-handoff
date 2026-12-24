import * as THREE from 'three';
import { V, clamp, damp, lerp } from './util.js';

// Exterior train metrics (metres). Forward = +Z. Arc length s runs backwards from the locomotive centre.
export const K = 2;                    // the interior is K× larger than the hull that contains it
export const FLOOR = 1.25;             // hull floor height
export const LOCO_HALF = 15, COACH_L = 22, PITCH = 23.4, COACHES = 13;
export const coachS = i => i === 0 ? 0 : LOCO_HALF + 1.4 + COACH_L / 2 + (i - 1) * PITCH;
export const TRAIN_END = coachS(COACHES) + COACH_L / 2;

const DS = 2, N = 300, TEX = 256, S0 = -24, S1 = 500;
export const PATH = { S0, S1, TEX };

/** Locomotive dynamics + path history. Every coach follows the exact line the engine flew. */
export class TrainSim {
  constructor() {
    this.pos = V(); this.yaw = 0; this.pitch = 0; this.roll = 0; this.yawRate = 0; this.pitchRate = 0;
    this.quat = new THREE.Quaternion(); this.speed = 30; this.throttle = .5; this.brake = false; this.auto = true; this.boost = 0; this.boostHold = false; this.boostOn = false; this.over = 0; this.warp = 0; this.calm = 0; this.script = null;
    this.steer = { x: 0, y: 0 }; this.time = 0; this.travel = 0; this.flow = 0; this.accel = 0;
    this.hist = []; const q = new THREE.Quaternion();
    for (let i = 0; i < N; i++) this.hist.push({ p: V(0, 0, -i * DS), q: q.clone() });
    this.data = new Float32Array(TEX * 2 * 4);
    this.tex = new THREE.DataTexture(this.data, TEX, 2, THREE.RGBAFormat, THREE.FloatType); this.tex.needsUpdate = true;
    this._e = new THREE.Euler(0, 0, 0, 'YXZ'); this._f = { p: V(), q: new THREE.Quaternion() }; this._a = { p: V(), q: new THREE.Quaternion() }; this._b = { p: V(), q: new THREE.Quaternion() };
  }
  get maxSpeed() { return 95; }
  update(dt) {
    this.time += dt; const t = this.time; const bt = this.script ? 0 : this.boostHold || this.boostOn ? 1 : 0; this.boost = damp(this.boost, bt, bt ? 1.5 : .9, dt); if (this.script) return this.follow(dt);
    this.calm = damp(this.calm, 0, .5, dt);
    if (this.auto) { // autopilot: hold cruise and weave a slow scenic line around the charted heading
      if (!this.brake) this.throttle = damp(this.throttle, this.cruise ?? .55, .6, dt); // braking on autopilot must not be silently cancelled
      const aim = this.aim; if (aim) this.baseYaw = this.yaw - (Math.sin(t * .055) * .42 + Math.sin(t * .021 + 1) * .3); // course set: steer straight at it, and weave from there afterwards
      const ty = aim ? aim.yaw : Math.sin(t * .055) * .42 + Math.sin(t * .021 + 1) * .3 + (this.baseYaw ?? 0), tp = aim ? clamp(aim.pitch, -.9, .9) : Math.sin(t * .043 + .6) * .16;
      let e = ((ty - this.yaw + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
      const g = aim ? 3 : 1; this.yawRate = damp(this.yawRate, clamp(e * .35 * g, -.11 * g * 1.5, .11 * g * 1.5), .8 * g, dt); this.pitchRate = damp(this.pitchRate, clamp((tp - this.pitch) * .4 * g, -.07 * g * 1.5, .07 * g * 1.5), .8 * g, dt);
    } else {
      this.yawRate = damp(this.yawRate, this.steer.x * .2, 1.4, dt); this.pitchRate = damp(this.pitchRate, this.steer.y * .14, 1.4, dt);
    }
    this.yaw += this.yawRate * dt; this.pitch = clamp(this.pitch + this.pitchRate * dt, -.9, .9);
    this.roll = damp(this.roll, -this.yawRate * 2.6, 1.2, dt);
    const target = this.brake ? 0 : Math.max(this.throttle, this.boost * .75) * this.maxSpeed * (1 + this.boost * 1.9 + this.over * .5) + this.warp * 420, prev = this.speed;
    this.speed = damp(this.speed, target, this.brake ? .9 : .45 + this.warp + this.boost * .5, dt); if (this.speed < .02) this.speed = 0;
    if (this.brake) { this.throttle = clamp(this.speed / this.maxSpeed); this.cruise = this.throttle; } // releasing the brake resumes at the speed you braked to, never the old cruise
    this.accel = (this.speed - prev) / Math.max(dt, 1e-3);
    this._e.set(-this.pitch, this.yaw, this.roll); this.quat.setFromEuler(this._e);
    this.commit(dt);
  }
  commit(dt) {
    const step = this.speed * dt; this.travel += step; this.flow += (9 * (1 - this.calm * .7) + this.speed * .55) * dt;
    this.pos.addScaledVector(V(0, 0, 1).applyQuaternion(this.quat), step);
    this.record();
  }
  record() {
    let guard = 0; while (this.pos.distanceTo(this.hist[0].p) >= DS && guard++ < 60) {
      const h = this.hist.pop(), k = DS / this.pos.distanceTo(this.hist[0].p); h.p.lerpVectors(this.hist[0].p, this.pos, k); h.q.copy(this.hist[0].q).slerp(this.quat, k); this.hist.unshift(h);
    }
    const f = this._f; for (let i = 0; i < TEX; i++) { this.frame(lerp(S0, S1, i / (TEX - 1)), f); f.p.toArray(this.data, i * 4); f.q.toArray(this.data, (TEX + i) * 4); }
    this.tex.needsUpdate = true;
  }
  /** Fly a sampled line {pts,len,vmax,stop}: used for landing at a station and leaving it. */
  follow(dt) {
    const c = this.script, rem = c.len - c.s; let v = c.vmax; if (c.stop) v = Math.min(v, Math.sqrt(2 * c.decel * Math.max(rem, 0)), rem * .42 + .12); this.speed = damp(this.speed, v, c.stop && v < this.speed ? 3 : .5, dt); if (c.stop && rem < .03) this.speed = 0;
    c.s = Math.min(c.len, c.s + this.speed * dt); const n = c.pts.length - 1, u = c.s / c.len * n, i = Math.min(n - 1, Math.floor(u)), k = u - i; const p = this._sp ??= V(), prev = this._pp ??= V(); prev.copy(this.pos); p.lerpVectors(c.pts[i], c.pts[i + 1], k);
    const a = c.pts[Math.max(0, i - 1)], b = c.pts[Math.min(n, i + 2)], d = V().subVectors(b, a).normalize(), yaw = Math.atan2(d.x, d.z), pit = Math.asin(clamp(d.y, -1, 1)); let e = ((yaw - this.yaw + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI; const y0 = this.yaw; this.yaw += e * (1 - Math.exp(-5 * dt)); this.pitch = damp(this.pitch, pit, 5, dt); this.yawRate = damp(this.yawRate, (this.yaw - y0) / Math.max(dt, 1e-3), 3, dt); this.roll = damp(this.roll, -this.yawRate * 1.6, 1.2, dt); this.pitchRate = 0;
    this.calm = damp(this.calm, c.stop ? clamp(1 - rem / 260) : 0, 1.2, dt); this.throttle = clamp(this.speed / 95); this.accel = 0; this._e.set(-this.pitch, this.yaw, this.roll); this.quat.setFromEuler(this._e);
    this.pos.copy(p); this.travel += this.speed * dt; this.flow += (9 * (1 - this.calm * .7) + this.speed * .55) * dt; this.record(); if (c.s >= c.len - .03 && !c.fired) { c.fired = true; c.done?.(); }
  }
  /** Position (relative to the locomotive) and orientation at arc length s behind it. */
  frame(s, out) {
    const d0 = this.pos.distanceTo(this.hist[0].p);
    if (s <= 0) { out.p.set(0, 0, -s).applyQuaternion(this.quat); out.q.copy(this.quat); }
    else if (s < d0) { out.p.copy(this.hist[0].p).sub(this.pos).multiplyScalar(s / Math.max(d0, 1e-4)); out.q.copy(this.quat).slerp(this.hist[0].q, s / Math.max(d0, 1e-4)); }
    else { const u = (s - d0) / DS, i = Math.min(N - 2, Math.floor(u)), k = u - i, a = this.hist[i], b = this.hist[i + 1]; out.p.lerpVectors(a.p, b.p, k).sub(this.pos); out.q.copy(a.q).slerp(b.q, clamp(k)); }
    // gentle living undulation, like a ribbon on water
    const A = .16 * clamp((s + 10) / 60) * (1 - this.calm); out.p.y += Math.sin(this.time * .7 - s * .045) * A; out.p.x += Math.sin(this.time * .45 - s * .03 + 1.7) * A * .7;
    return out;
  }
  /** Rigid coach transform spanning [s-h, s+h]. */
  coach(s, h, obj) {
    const a = this.frame(s - h, this._a), b = this.frame(s + h, this._b), z = V().subVectors(a.p, b.p).normalize(), y = V(0, 1, 0).applyQuaternion(a.q).add(V(0, 1, 0).applyQuaternion(b.q)).normalize(), x = V().crossVectors(y, z).normalize(); y.crossVectors(z, x);
    obj.matrix.makeBasis(x, y, z).setPosition(V().addVectors(a.p, b.p).multiplyScalar(.5)); obj.matrixAutoUpdate = false; obj.matrixWorldNeedsUpdate = true;
  }
}
export const PATH_GLSL = /* glsl */`
uniform highp sampler2D uPath;
vec3 qrot(vec4 q,vec3 v){return v+2.*cross(q.xyz,cross(q.xyz,v)+q.w*v);}
void pathFrame(float s,out vec3 p,out vec4 q){float u=clamp((s-(${S0.toFixed(1)}))/${(S1 - S0).toFixed(1)},0.,.99999)*${(TEX - 1).toFixed(1)};int i=int(u);float f=u-float(i);
 p=mix(texelFetch(uPath,ivec2(i,0),0).xyz,texelFetch(uPath,ivec2(i+1,0),0).xyz,f);vec4 a=texelFetch(uPath,ivec2(i,1),0),b=texelFetch(uPath,ivec2(i+1,1),0);q=normalize(mix(a,dot(a,b)<0.?-b:b,f));}
vec3 onPath(float s,vec3 o){vec3 p;vec4 q;pathFrame(s,p,q);return p+qrot(q,o);}
`;
