import * as THREE from 'three';
import { V, clamp, damp } from '../core/util.js';

/** The traveller: a small, soft-built figure in a teal travelling coat, cream scarf and brass-trimmed pack.
    Origin at the feet, facing +Z, about 1.7 units tall — small beside the coaches, as a person should be.
    One articulated group is reused inside the train (built at interior scale) and on the station platforms
    (built at exterior scale, as a child of the station group). */
export function makeCharacter() {
  const g = new THREE.Group();
  const mat = (c, r = .8, m = 0) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m, envMapIntensity: .8 });
  const M = {
    coat: mat(0x17505a, .72), coatDark: mat(0x0e3238, .78), cream: mat(0xe9dcc0, .95), trouser: mat(0x4a3a2c, .9),
    skin: mat(0xe8b98d, .6), hair: mat(0x4a2c18, .85), brass: mat(0xd9a24c, .3, 1), boot: mat(0x241a12, .55),
    scarf: mat(0x9c2a2a, .95), pack: mat(0x6e4a26, .8),
  };
  const add = (parent, geo, material, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, material); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; parent.add(m); return m; };
  // legs, pivoting at the hip
  const mkLeg = sx => {
    const hip = new THREE.Group(); hip.position.set(sx * .095, .92, 0); g.add(hip);
    add(hip, new THREE.CapsuleGeometry(.062, .58, 6, 14), M.trouser, 0, -.38, 0);
    const boot = add(hip, new THREE.BoxGeometry(.11, .09, .26), M.boot, 0, -.875, .045); boot.geometry.translate(0, 0, 0);
    add(hip, new THREE.SphereGeometry(.058, 14, 10), M.boot, 0, -.82, .1);
    return hip;
  };
  const legL = mkLeg(-1), legR = mkLeg(1);
  // torso: long coat, slightly flared, with a brass-buckled belt
  const torso = new THREE.Group(); torso.position.y = .92; g.add(torso);
  add(torso, new THREE.CylinderGeometry(.155, .205, .62, 20), M.coat, 0, .26, 0);
  add(torso, new THREE.SphereGeometry(.165, 20, 14), M.coat, 0, .55, 0).scale.set(1.15, .62, .85);
  add(torso, new THREE.CylinderGeometry(.185, .175, .07, 20), M.coatDark, 0, .14, 0);
  add(torso, new THREE.TorusGeometry(.178, .016, 8, 24), M.brass, 0, .17, 0).rotation.x = Math.PI / 2;
  add(torso, new THREE.BoxGeometry(.07, .05, .02), M.brass, 0, .17, .185);
  for (const sx of [-1, 1]) add(torso, new THREE.SphereGeometry(.022, 10, 8), M.brass, sx * .05, .38 - (sx > 0 ? .09 : 0), .165);
  // pack on the back
  const pack = add(torso, new THREE.BoxGeometry(.26, .36, .13), M.pack, 0, .34, -.2);
  add(torso, new THREE.BoxGeometry(.28, .05, .15), M.coatDark, 0, .5, -.2);
  add(torso, new THREE.CylinderGeometry(.045, .045, .2, 12), M.cream, 0, .58, -.2).rotation.z = Math.PI / 2;
  // arms, pivoting at the shoulder
  const mkArm = sx => {
    const sh = new THREE.Group(); sh.position.set(sx * .21, .52, 0); torso.add(sh);
    add(sh, new THREE.CapsuleGeometry(.052, .42, 6, 14), M.coat, sx * .015, -.26, 0);
    add(sh, new THREE.SphereGeometry(.05, 14, 10), M.skin, sx * .02, -.52, .01);
    sh.rotation.z = sx * .08; return sh;
  };
  const armL = mkArm(-1), armR = mkArm(1);
  // scarf and head
  add(torso, new THREE.TorusGeometry(.105, .042, 10, 24), M.scarf, 0, .62, 0).rotation.x = Math.PI / 2;
  add(torso, new THREE.BoxGeometry(.09, .22, .03), M.scarf, .07, .5, .13).rotation.x = .12;
  const head = new THREE.Group(); head.position.y = .68; torso.add(head);
  add(head, new THREE.SphereGeometry(.145, 28, 20), M.skin, 0, .12, 0);
  const hair = add(head, new THREE.SphereGeometry(.15, 28, 20), M.hair, 0, .155, -.022); hair.scale.set(1, .92, 1);
  add(head, new THREE.SphereGeometry(.07, 16, 12), M.hair, 0, .2, -.13);
  add(head, new THREE.SphereGeometry(.028, 10, 8), M.skin, 0, .1, .145);
  for (const sx of [-1, 1]) { const e = add(head, new THREE.SphereGeometry(.016, 10, 8), mat(0x1a120c, .4), sx * .052, .135, .132); e.scale.set(1, 1.3, .5); }
  const hat = add(head, new THREE.CylinderGeometry(.105, .12, .07, 20), M.coatDark, 0, .27, -.01);
  add(head, new THREE.CylinderGeometry(.185, .185, .015, 24), M.coatDark, 0, .24, -.01);
  add(head, new THREE.TorusGeometry(.122, .012, 8, 24), M.brass, 0, .245, -.01).rotation.x = Math.PI / 2;

  let phase = 0, curYaw = 0, bobY = 0;
  return {
    group: g, parts: { legL, legR, armL, armR, torso, head },
    /** Place at feet position, face yaw, and animate limbs from ground speed. */
    pose(dt, pos, yaw, speed, t = 0) {
      g.position.copy(pos);
      let d = ((yaw - curYaw + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
      curYaw += d * Math.min(1, dt * 9); g.rotation.y = curYaw;
      const k = clamp(Math.abs(speed) / 3.2, 0, 1.6);
      phase += dt * (2.2 + Math.abs(speed) * 1.9) * (k > .02 ? 1 : 0);
      const sw = Math.sin(phase) * .52 * Math.min(1, k), amp = damp(legL.rotation.x, sw, 10, dt);
      legL.rotation.x = amp; legR.rotation.x = damp(legR.rotation.x, -sw, 10, dt);
      armL.rotation.x = damp(armL.rotation.x, -sw * .72, 10, dt); armR.rotation.x = damp(armR.rotation.x, sw * .72, 10, dt);
      bobY = damp(bobY, Math.abs(Math.sin(phase)) * .035 * Math.min(1, k), 12, dt);
      g.position.y = pos.y + bobY;
      torso.scale.y = 1 + Math.sin(t * 1.9) * .008 * (1 - Math.min(1, k));
      head.rotation.y = damp(head.rotation.y, clamp(d * .4, -.4, .4), 6, dt);
    },
    setYaw(y) { curYaw = y; g.rotation.y = y; },
  };
}
export { V };
