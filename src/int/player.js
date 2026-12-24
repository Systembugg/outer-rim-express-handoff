import * as THREE from 'three';
import { V, clamp, damp } from '../core/util.js';

/** First-person walker with AABB collision, multi-level floors, seats and zoom. */
export class Player {
  constructor(ctx) { this.ctx = ctx; this.p = V(0, 0, 0); this.vel = V(); this.yaw = 0; this.pitch = 0; this.eye = 1.68; this.bob = 0; this.seat = null; this.fov = 62; this.zoom = 0; this.enabled = false; this.k = {}; this.joy = { x: 0, y: 0 }; this.stepA = 0; this.tp = false; this.spd = 0; this.faceYaw = 0; }
  sit(s, cb) { this.seat = s; this.from = this.cam?.clone(); this.st = 0; this.targetYaw = s.yaw; this.y0 = this.yaw; let d = ((s.yaw - this.yaw + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI; this.dy = d; this.p0 = this.pitch; cb?.(); this.ctx.ui.hint(s.lie ? 'Walk or press Q to get up' : 'Walk or press Q to stand up'); }
  stand() { const s = this.seat; if (!s) return; this.seat = null; this.p.copy(s.exit); s.onStand?.(); this.ctx.ui.hint(''); }
  update(dt, rooms, colliders, floorAt) {
    const k = this.k, f = (k.KeyW || k.ArrowUp ? 1 : 0) - (k.KeyS || k.ArrowDown ? 1 : 0) - this.joy.y, r = (k.KeyD || k.ArrowRight ? 1 : 0) - (k.KeyA || k.ArrowLeft ? 1 : 0) + this.joy.x; const mv = Math.min(1, Math.hypot(f, r));
    if (this.seat) { this.spd = 0; this.st = Math.min(1, this.st + dt * 1.6); const e = this.st * this.st * (3 - 2 * this.st); if (this.st < 1) this.yaw = this.y0 + this.dy * e; const t = this.seat.p; this.cam ??= t.clone(); this.cam.lerpVectors(this.from ?? t, t, e); if (this.seat.lie && this.st < 1) this.pitch = this.p0 + (.55 - this.p0) * e; if (mv > .5 && this.st >= 1 && !this.seat.lock) this.stand(); return; }
    const run = k.ShiftLeft || k.ShiftRight, sp = (run ? 6.2 : 3.3); const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw); // yaw 0 looks along +Z
    const tx = (sy * f - cy * r), tz = (cy * f + sy * r), l = Math.hypot(tx, tz) || 1; this.vel.x = damp(this.vel.x, tx / l * mv * sp, 11, dt); this.vel.z = damp(this.vel.z, tz / l * mv * sp, 11, dt);
    let nx = this.p.x + this.vel.x * dt, nz = this.p.z + this.vel.z * dt; const R = .3, y = this.p.y;
    for (let it = 0; it < 3; it++) for (const c of colliders) { if (y + 1.7 < c.y0 || y + .42 > c.y1) continue; const qx = clamp(nx, c.x0, c.x1), qz = clamp(nz, c.z0, c.z1); let dx = nx - qx, dz = nz - qz, d = Math.hypot(dx, dz); if (d >= R) continue; if (d > 1e-5) { nx = qx + dx / d * R; nz = qz + dz / d * R; } else { const e = [nx - c.x0, c.x1 - nx, nz - c.z0, c.z1 - nz], m = Math.min(...e); if (m === e[0]) nx = c.x0 - R; else if (m === e[1]) nx = c.x1 + R; else if (m === e[2]) nz = c.z0 - R; else nz = c.z1 + R; } }
    const v = Math.hypot(nx - this.p.x, nz - this.p.z) / Math.max(dt, 1e-3); this.p.x = nx; this.p.z = nz; const fy = floorAt(nx, nz, this.p.y); this.p.y = damp(this.p.y, fy, 14, dt);
    this.bob += v * dt * 1.55; const b = Math.min(1, v / 3), by = Math.abs(Math.sin(this.bob * 1.45)) * .035 * b, bx = Math.sin(this.bob * 1.45) * .018 * b; this.stepA += v * dt; if (this.stepA > (run ? 1.75 : 1.25)) { this.stepA = 0; this.ctx.audio.step(this.ctx.room?.surface); }
    this.spd = v; if (v > .15) this.faceYaw = Math.atan2(this.vel.x, this.vel.z); else this.faceYaw = this.yaw;
    this.cam = V(this.p.x + cy * bx, this.p.y + this.eye + by, this.p.z - sy * bx);
  }
  look(dx, dy) { const s = .0022 * (this.ctx.settings?.sens ?? 1) * (this.fov / 62); this.yaw -= dx * s; this.pitch = clamp(this.pitch - dy * s, -1.45, 1.45); }
  apply(cam, dt, sway) { const F = (this.ctx.fovOverride ?? (this.zoom ? 26 : 64)) + (this.ctx.fovAdd || 0); this.fov = damp(this.fov, F, 9, dt); if (Math.abs(cam.fov - this.fov) > 0.02) { cam.fov = this.fov; cam.updateProjectionMatrix(); } cam.position.copy(this.cam); cam.up.set(0, 1, 0); const cp = Math.cos(this.pitch), fx = Math.sin(this.yaw) * cp, fy = Math.sin(this.pitch), fz = Math.cos(this.yaw) * cp; cam.lookAt(this.cam.x + fx, this.cam.y + fy, this.cam.z + fz); cam.rotateZ(sway);
    if (this.tp && !this.seat) { // third person: stand back and look over the traveller's shoulder, pulling in when furniture or a wall would swallow the camera
      const d = 4.6; let want = null;
      for (const fr of [1, .78, .56, .36, .18]) { const cand = V(this.cam.x - fx * d * fr, Math.max(this.cam.y - fy * d * fr + .85, this.p.y + .9), this.cam.z - fz * d * fr);
        const blocked = this.ctx.tpCols?.some(c => cand.x > c.x0 - .25 && cand.x < c.x1 + .25 && cand.z > c.z0 - .25 && cand.z < c.z1 + .25 && cand.y > c.y0 - .25 && cand.y < c.y1 + .25);
        want = cand; if (!blocked) break; }
      this.tpPos ??= want.clone(); this.tpPos.lerp(want, 1 - Math.exp(-14 * dt)); cam.position.copy(this.tpPos); cam.up.set(0, 1, 0); cam.lookAt(this.cam.x + fx * 2, this.cam.y + fy * 2, this.cam.z + fz * 2); cam.rotateZ(sway * .4); } }
}
