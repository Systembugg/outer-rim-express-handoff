import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

// Several scans ship as a row of variants; slices cut one item out along X.
const shrink = (t, cap) => { const i = t.image; if (!i || !cap || Math.max(i.width, i.height) <= cap) return t; const k = cap / Math.max(i.width, i.height), c = document.createElement('canvas'); c.width = Math.max(1, i.width * k); c.height = Math.max(1, i.height * k); c.getContext('2d').drawImage(i, 0, 0, c.width, c.height); i.close?.(); t.image = c; t.source.needsUpdate = true; t.needsUpdate = true; return t; };
const SLICE = { candelabra: ['brass_candleholders', .18, 9], candle3: ['brass_candleholders', -.28, .18], pachiraTall: ['pachira_aquatica_01', 3.1, 9], pachiraMid: ['pachira_aquatica_01', .9, 3.1], bottleA: ['wine_bottles_01', -1, .1], bottleB: ['wine_bottles_01', .1, .3], bottleC: ['wine_bottles_01', .3, .5], suitcaseA: ['vintage_suitcase', -2, 0], suitcaseB: ['vintage_suitcase', 0, 2], fernA: ['fern_02', -.6, .45], calatheaA: ['calathea_orbifolia_01', -1.4, -.3], anthuriumA: ['anthurium_botany_01', .3, 2] };
export class Assets {
  constructor(aniso, cap = 0, capModel = 0) { this.cap = cap; this.capModel = capModel; this.tex = {}; this.models = {}; this.pending = {}; this.aniso = aniso; this.tl = new THREE.TextureLoader(); const g = this.gl = new GLTFLoader(); g.setMeshoptDecoder(MeshoptDecoder); const d = new DRACOLoader(); d.setDecoderPath('vendor/three/jsm/libs/draco/gltf/'); g.setDRACOLoader(d); this.done = 0; this.total = 0; }
  track(p) { this.total++; this.onprogress?.(); return p.finally(() => { this.done++; this.onprogress?.(); }); }
  async texture(key, url, srgb = true, repeat = true) { return this.track(this.tl.loadAsync(url).then(t => { if (srgb) t.colorSpace = THREE.SRGBColorSpace; if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = this.aniso; this.tex[key] = shrink(t, this.cap && key.startsWith('earth') ? this.cap * 4 : this.cap); return t; })); }
  model(n) { if (SLICE[n]) n = SLICE[n][0]; return this.pending[n] ??= this.track(this.gl.loadAsync(`assets/models/${n}.glb`).then(g => { g.scene.updateMatrixWorld(true); this.models[n] = g; const seen = new Set(); g.scene.traverse(o => { if (o.isMesh) { for (const k in o.material) { const t = o.material[k]; if (t?.isTexture && !seen.has(t.source)) { seen.add(t.source); shrink(t, this.capModel); } } for (const k of ['map', 'normalMap', 'roughnessMap']) if (o.material[k]) o.material[k].anisotropy = Math.min(8, this.aniso); } }); return g; }).catch(e => console.error('asset', n, e))); }
  load(names) { return Promise.all(names.map(n => this.model(n))); }
  first(n) { let r; this.models[n]?.scene.traverse(o => { if (o.isMesh && !r) r = o; }); return r; }
  /** Flat list of {geometry, material, matrix} parts, floor-aligned; slices are recentred. */
  parts(n) {
    this._p ??= {}; if (this._p[n]) return this._p[n]; const sl = SLICE[n], src = this.models[sl ? sl[0] : n]; if (!src) return []; const out = [];
    src.scene.traverse(o => { if (!o.isMesh) return; let g = o.geometry, m = o.matrixWorld.clone(); if (sl) g = cut(o, sl[1], sl[2]); if (g) g.morphAttributes = {}; if (g) out.push({ geometry: g, material: o.material, matrix: sl ? new THREE.Matrix4() : m }); });
    if (sl) { const b = new THREE.Box3(); out.forEach(p => { p.geometry.computeBoundingBox(); b.union(p.geometry.boundingBox); }); const c = b.getCenter(new THREE.Vector3()); out.forEach(p => p.geometry.translate(-c.x, -Math.max(0, b.min.y), -c.z)); }
    const bb = new THREE.Box3(), t = new THREE.Box3(); out.forEach(p => { p.geometry.computeBoundingBox(); bb.union(t.copy(p.geometry.boundingBox).applyMatrix4(p.matrix)); }); out.box = bb; return this._p[n] = out;
  }
}
function cut(o, x0, x1) {
  const g = o.geometry, p = g.attributes.position, ix = g.index, v = new THREE.Vector3(), keep = []; const X = new Float32Array(p.count); for (let i = 0; i < p.count; i++) X[i] = v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld).x;
  for (let i = 0; i < ix.count; i += 3) { const a = ix.getX(i), b = ix.getX(i + 1), c = ix.getX(i + 2), m = (X[a] + X[b] + X[c]) / 3; if (m >= x0 && m < x1) keep.push(a, b, c); } if (!keep.length) return null;
  const n = new THREE.BufferGeometry(); for (const k in g.attributes) { const a = g.attributes[k], s = a.itemSize, A = new Float32Array(keep.length * s); for (let i = 0; i < keep.length; i++) for (let j = 0; j < s; j++) A[i * s + j] = a.getComponent(keep[i], j); n.setAttribute(k, new THREE.BufferAttribute(A, s)); }
  return n.applyMatrix4(o.matrixWorld);
}
