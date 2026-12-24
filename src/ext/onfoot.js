import * as THREE from 'three';
import { V, clamp, damp } from '../core/util.js';
import { makeCharacter } from '../int/character.js';

/* ── On foot at Meridian Terminus ──────────────────────────────────────────────────────────────
   Station-local coordinates (the Station group's frame): the locomotive rests at the origin,
   +Z is the direction of travel, the train stretches back to z ≈ -321, the platforms run
   z -338…-19 at y = 1 with the track cradle between them. On foot you can walk the platforms,
   cross the boarding gangway at the Parlor Car door (z -33.6, starboard side), descend the grand
   stairs at z -178 to the mothership concourse gallery built along the keel deck, and stroll the
   open deck terraces out to the railings. The geometry for all of this lives in station.js;
   the bounds, floors and colliders below are its walking twin — keep the numbers in step. */
const STAIR_Z = -178.4;
export class OnFoot {
  constructor(ctx, cb) {
    this.ctx = ctx; this.cb = cb;
    this.char = makeCharacter(); this.char.group.visible = false;
    ctx.station.group.add(this.char.group);
    this.p = V(0, 1, -33.6); this.yaw = Math.PI / 2 + 2.2; this.pitch = .14; this.dist = 5.4;
    this.face = Math.PI / 2; this.stepA = 0; this.t = 0;
    this.col = [];
    const B = (x0, x1, z0, z1) => this.col.push({ x0, x1, z0, z1 });
    const sym = (xa, xb, za, zb) => { B(xa, xb, za, zb); B(-xb, -xa, za, zb); };
    // platform inner edges (the drop to the cradle), with the gangway gap on the starboard side
    B(3.3, 3.85, -338, -34.55); B(3.3, 3.85, -32.65, -21); B(-3.85, -3.3, -338, -21);
    // platform outer edges, with the stair openings
    sym(17.5, 17.95, -338, -179.9); sym(17.5, 17.95, -176.9, -21);
    // the train herself
    B(-2.5, 2.5, -321, -34.55); B(-2.5, 2.5, -32.65, 16); B(-2.5, 2.05, -34.55, -32.65);
    // platform furniture: benches with their lamp posts, planters, canopy rib bases
    for (let i = 0; i < 27; i++) { const z = -332.2 + i * 11.6; sym(8.55, 10.05, z - 1.2, z + 1.2); sym(12.5, 13.9, z + 5.8 - .7, z + 5.8 + .7); }
    for (let i = 0; i <= 27; i++) { const z = -338 + i * 11.6; sym(16.9, 18.3, z - .65, z + .65); }
    // grand stairs
    sym(17.4, 26.0, STAIR_Z - 1.5, STAIR_Z - .75); sym(17.4, 26.0, STAIR_Z + .75, STAIR_Z + 1.5);
    // concourse gallery: inner wall (portal gap at the stairs), outer wall, end walls, furniture
    sym(21.25, 21.75, -288, -180.1); sym(21.25, 21.75, -176.7, -68);
    sym(38.55, 39.15, -288, -68);
    for (const s of [-1, 1]) { B(s > 0 ? 21.5 : -38.8, s > 0 ? 38.8 : -21.5, -288.25, -287.75); B(s > 0 ? 21.5 : -38.8, s > 0 ? 38.8 : -21.5, -68.25, -67.75); }
    for (let k = 0; k <= 9; k++) { const z = -288 + k * 23.2; sym(22.85, 23.55, z - .35, z + .35); }
    for (let k = 0; k <= 8; k++) { const zb = -81 - k * 23.2; sym(28.9, 30.1, zb - 1.85, zb + 1.85); const zp = -92.6 - k * 23.2; sym(35.15, 36.45, zp - .65, zp + .65); }
    sym(23.2, 25.8, -183.1, -181.9); sym(23.2, 25.8, -175.1, -173.9);
    // deck railing
    sym(42.3, 42.7, -338, -21);
  }
  floorsAt(x, z) { // every walkable surface height at a point, highest first by caller
    const ax = Math.abs(x), out = [];
    if (ax >= 3.8 && ax <= 17.6 && z >= -338 && z <= -21) out.push(1); // platforms
    if (ax >= 17.3 && ax <= 25.9 && z >= STAIR_Z - 1.5 && z <= STAIR_Z + 1.5) { const u = clamp((ax - 17.5) / 8.2, 0, 1); out.push(1 - 3.2 * u * u * (3 - 2 * u)); } // grand stairs
    if (x >= 2.05 && x <= 3.95 && z >= -34.55 && z <= -32.65) out.push(1.02); // boarding gangway
    if (ax >= 16.6 && ax <= 38.95 && z >= -288 && z <= -68) out.push(-2.2); // concourse slab and promenade
    if (ax >= 17.5 && ax <= 42.5 && z >= -338 && z <= -21) out.push(-2.4); // keel deck terraces
    if (ax <= 42.5 && z >= -338 && z <= -324) out.push(-2.4); // undercroft crossing behind the tail
    return out;
  }
  floorAt(x, z, y) { let best = null; for (const f of this.floorsAt(x, z)) if (f <= y + .56 && (best === null || f > best)) best = f; return best; }
  blocked(x, z) {
    const r = .35;
    for (const c of this.col) if (x > c.x0 - r && x < c.x1 + r && z > c.z0 - r && z < c.z1 + r) return true;
    return false;
  }
  start() {
    this.char.group.visible = true;
    this.p.set(5.3, 1, -33.6); this.yaw = Math.PI / 2 + 2.2; this.pitch = .14; this.face = Math.PI / 2;
    this.char.setYaw(this.face); this.ctx.ui.hint('WASD to walk · Shift to run · mouse to look · E or F at the gold-lit door to step back aboard');
  }
  stop() { this.char.group.visible = false; this.ctx.ui.prompt(null); }
  look(dx, dy) { const s = .0022 * (this.ctx.settings?.sens ?? 1); this.yaw -= dx * s; this.pitch = clamp(this.pitch - dy * s * .7, -.25, 1.05); }
  nearDoor() { return Math.hypot(this.p.x - 2.9, this.p.z + 33.6) < 3.6; }
  interact() { if (this.nearDoor()) this.cb.aboard(); else this.ctx.ui.toast('The Parlor Car door is lit gold, partway along the starboard platform'); }
  /** Exterior life that runs in every mode: the hull door slides for someone on the platform. */
  tick(dt) {
    const near = this.cb.mode() === 'foot' && this.nearDoor();
    const tr = this.ctx.train; if (tr) tr.doorTarget = near ? 1 : 0;
  }
  update(dt, camera) {
    this.t += dt;
    const k = this.ctx.player.k, joy = this.ctx.player.joy, ui = this.ctx.ui;
    const frozen = ui.open || this.ctx.capture;
    const f = frozen ? 0 : ((k.KeyW || k.ArrowUp ? 1 : 0) - (k.KeyS || k.ArrowDown ? 1 : 0) - joy.y);
    const r = frozen ? 0 : ((k.KeyD || k.ArrowRight ? 1 : 0) - (k.KeyA || k.ArrowLeft ? 1 : 0) + joy.x);
    const run = k.ShiftLeft || k.ShiftRight, sp = run ? 6.8 : 3.4;
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    let vx = (sy * f - cy * r), vz = (cy * f + sy * r); const l = Math.hypot(vx, vz);
    if (l > 1) { vx /= l; vz /= l; } vx *= sp; vz *= sp;
    const tryMove = (nx, nz) => this.floorAt(nx, nz, this.p.y) !== null && !this.blocked(nx, nz);
    const ox = this.p.x, oz = this.p.z;
    const nx = this.p.x + vx * dt; if (tryMove(nx, this.p.z)) this.p.x = nx;
    const nz = this.p.z + vz * dt; if (tryMove(this.p.x, nz)) this.p.z = nz;
    const fy = this.floorAt(this.p.x, this.p.z, this.p.y); if (fy !== null) this.p.y = damp(this.p.y, fy, 14, dt);
    const spd = l > .05 ? Math.hypot(this.p.x - ox, this.p.z - oz) / Math.max(dt, 1e-3) : 0;
    if (l > .1 && spd > .1) this.face = Math.atan2(vx, vz);
    this.stepA += spd * dt; if (this.stepA > 2.3) { this.stepA = 0; this.ctx.audio.step?.('stone'); }
    this.char.pose(dt, this.p, this.face, spd, this.t);
    // camera behind the traveller, pulled in if a wall or the hull would swallow it
    const cp = Math.cos(this.pitch), F = V(sy * cp, Math.sin(this.pitch), cy * cp);
    const target = V(this.p.x, this.p.y + 1.45, this.p.z);
    let placed = null;
    for (const fr of [1, .72, .48, .3, .16]) {
      const cand = target.clone().addScaledVector(F, -this.dist * fr); cand.y = Math.max(cand.y, this.p.y + .5);
      const inHull = Math.abs(cand.x) < 2.65 && cand.z > -322 && cand.z < 17 && cand.y < 6.2;
      const inCol = this.col.some(c => cand.x > c.x0 - .2 && cand.x < c.x1 + .2 && cand.z > c.z0 - .2 && cand.z < c.z1 + .2 && cand.y < 6);
      if (!inHull && !inCol) { placed = cand; break; }
    }
    camera.position.copy(placed ?? target.clone().addScaledVector(F, -1));
    camera.up.set(0, 1, 0); camera.lookAt(target.x + F.x * 1.4, target.y + F.y * 1.4, target.z + F.z * 1.4);
    camera.fov = damp(camera.fov, 58, 6, dt); camera.updateProjectionMatrix();
    ui.prompt(this.nearDoor() ? { label: 'Step aboard', sub: 'Parlor Car door' } : null);
  }
}
