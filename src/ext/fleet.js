import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';

/**
 * Outer Rim escort fleet flying in formation beside the 320 m Meridian Express
 * at true relative scale (~34 m Millennium Falcon vs 320 m locomotive + 13 coaches).
 */
const SHIPS = [
  { name: 'Millennium Falcon', url: 'assets/outer-rim/models/millennium-falcon.glb', length: 34, offset: new THREE.Vector3(24, 5.5, -18), phase: 0.0, amp: [2.8, 1.4, 4.5], spd: [0.35, 0.42, 0.28] },
  { name: 'Freighter', url: 'assets/outer-rim/models/freighter.glb', length: 34, offset: new THREE.Vector3(-28, 3.0, -52), phase: 2.1, amp: [3.2, 1.8, 5.0], spd: [0.29, 0.36, 0.22] },
  { name: 'Space Shuttle', url: 'assets/outer-rim/models/space-shuttle.glb', length: 37, offset: new THREE.Vector3(29, -1.5, -86), phase: 4.3, amp: [2.6, 1.6, 4.2], spd: [0.31, 0.40, 0.25] },
];

export class EscortFleet {
  constructor(parent) {
    this.group = new THREE.Group();
    this.group.name = 'OuterRimEscortFleet';
    this.group.visible = false;
    this.enabled = false;
    parent.add(this.group);
    this.ships = [];
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this._loaded = false;
    this.load();
  }

  load() {
    const draco = new DRACOLoader();
    draco.setDecoderPath('vendor/three/jsm/libs/draco/gltf/');
    const loader = new GLTFLoader();
    loader.setDRACOLoader(draco);
    let left = SHIPS.length;
    for (const def of SHIPS) {
      loader.load(
        def.url,
        gltf => {
          const root = gltf.scene;
          const box = new THREE.Box3().setFromObject(root);
          const size = box.getSize(new THREE.Vector3());
          const maxDim = Math.max(size.x, size.y, size.z, 1e-4);
          const s = def.length / maxDim;
          root.scale.setScalar(s);
          const center = box.getCenter(new THREE.Vector3()).multiplyScalar(s);
          root.position.sub(center);
          // Outer Rim GLBs face -Z while Astral Express flies +Z: rotate 180° around Y so ships fly nose-forward
          root.rotation.y = Math.PI;
          root.traverse(o => {
            if (o.isMesh && o.material) {
              o.castShadow = false;
              o.receiveShadow = true;
              if (o.material.name === 'Phaser' || o.material.name === 'BakedCycles') o.visible = false;
            }
          });
          const holder = new THREE.Group();
          holder.name = def.name;
          holder.add(root);
          holder.position.copy(def.offset);
          this.group.add(holder);
          this.ships.push({ holder, def });
          if (--left === 0) draco.dispose();
        },
        undefined,
        () => {
          if (--left === 0) draco.dispose();
        }
      );
    }
  }

  toggle() {
    this.enabled = !this.enabled;
    return this.enabled;
  }

  update(sim, visible) {
    const show = this.enabled && visible;
    this.group.visible = show;
    if (!show) return;
    const t = sim.time;
    const warpSpread = sim.warp * 18;
    for (const { holder, def } of this.ships) {
      const ph = def.phase;
      const dx = Math.sin(t * def.spd[0] + ph) * def.amp[0] + Math.sign(def.offset.x) * warpSpread;
      const dy = Math.sin(t * def.spd[1] + ph * 1.3) * def.amp[1];
      const dz = Math.sin(t * def.spd[2] + ph * 0.7) * def.amp[2] - sim.boost * 8 - sim.warp * 24;
      holder.position.set(def.offset.x + dx, def.offset.y + dy, def.offset.z + dz);
      // Match the train's orientation + gentle banking into the drift
      const bank = Math.cos(t * def.spd[0] + ph) * 0.14;
      const pitch = Math.cos(t * def.spd[1] + ph * 1.3) * 0.05;
      this._e.set(pitch, 0, -bank);
      this._q.setFromEuler(this._e);
      holder.quaternion.copy(sim.quat).multiply(this._q);
    }
  }
}
