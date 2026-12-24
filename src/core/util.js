import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const damp = (a, b, k, dt) => lerp(a, b, 1 - Math.exp(-k * dt));
export const smooth = t => { t = clamp(t); return t * t * (3 - 2 * t); };
export function rng(seed = 1) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** Skin a list of equal-length closed rings (arrays of Vector3). */
export function loft(rings, { caps = true, crease = 0.7, closed = true } = {}) {
  const n = rings[0].length, pos = [], idx = [];
  rings.forEach(r => r.forEach(p => pos.push(p.x, p.y, p.z)));
  const m = closed ? n : n - 1;
  for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < m; j++) {
    const a = i * n + j, b = i * n + (j + 1) % n, c = a + n, d = b + n;
    idx.push(a, b, c, b, d, c);
  }
  if (caps && closed) for (const [ri, flip] of [[0, true], [rings.length - 1, false]]) {
    const c = rings[ri].reduce((s, p) => s.add(p), V()).divideScalar(n), k = pos.length / 3; pos.push(c.x, c.y, c.z);
    for (let j = 0; j < n; j++) { const a = ri * n + j, b = ri * n + (j + 1) % n; flip ? idx.push(k, b, a) : idx.push(k, a, b); }
  }
  let g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  // make sure faces point outward
  g.computeBoundingBox(); if (signedVolume(g) < 0) flip(g);
  return finishGeo(g, crease);
}
function signedVolume(g) { const p = g.attributes.position, ix = g.index.array; let v = 0; const a = V(), b = V(), c = V(); for (let i = 0; i < ix.length; i += 3) { a.fromBufferAttribute(p, ix[i]); b.fromBufferAttribute(p, ix[i + 1]); c.fromBufferAttribute(p, ix[i + 2]); v += a.dot(b.cross(c)); } return v; }
export function flip(g) { const ix = g.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i]; ix[i] = ix[i + 1]; ix[i + 1] = t; } return g; }
export function finishGeo(g, crease = 0.7) { g = toCreasedNormals(g, crease); g.deleteAttribute('uv'); return g; }

/** Superellipse ring in the XY plane at z. e=2 ellipse, e>2 boxier. */
export function ring(cx, cy, z, rx, ry, e = 2, n = 40, rot = 0) {
  const out = [], q = 2 / e;
  for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2 + rot, c = Math.cos(a), s = Math.sin(a); out.push(V(cx + rx * Math.sign(c) * Math.abs(c) ** q, cy + ry * Math.sign(s) * Math.abs(s) ** q, z)); }
  return out;
}
/** Sweep an elliptical / flat section along a smooth curve. w(t), h(t) are half sizes. */
export function sweep(points, w, h, { up = V(0, 1, 0), seg = 40, n = 16, e = 2, crease = 0.7, tension = 0.5, raw = false } = {}) {
  const curve = raw ? null : new THREE.CatmullRomCurve3(points, false, 'catmullrom', tension);
  const rings = [], fn = f => typeof f === 'function' ? f : Array.isArray(f) ? t => { const k = t * (f.length - 1), i = Math.min(f.length - 2, Math.floor(k)); return lerp(f[i], f[i + 1], smooth(k - i)); } : () => f;
  const W = fn(w), H = fn(h);
  for (let i = 0; i <= seg; i++) {
    const t = i / seg, p = curve.getPoint(t), d = curve.getTangent(t), r = V().crossVectors(up, d).normalize(), u = V().crossVectors(d, r).normalize();
    rings.push(ring(0, 0, 0, W(t), H(t), e, n).map(q => p.clone().addScaledVector(r, q.x).addScaledVector(u, q.y)));
  }
  return loft(rings, { crease });
}
export const tube = (pts, r, seg = 48, n = 10, tension = 0.5) => sweep(pts, r, r, { seg, n, tension, crease: 1.2 });
/** Lathe around the Z axis; profile = [[z, radius], …] */
export function latheZ(profile, n = 64, crease = 0.6) {
  const g = new THREE.LatheGeometry(profile.map(([z, r]) => new THREE.Vector2(Math.max(r, 1e-4), z)), n);
  g.rotateX(Math.PI / 2); g.deleteAttribute('uv'); g.deleteAttribute('normal');
  const nn = g.index ? g : g; if (signedVolume(nn) < 0) flip(nn);
  return finishGeo(nn, crease);
}
export function boxGeo(w, h, d, x = 0, y = 0, z = 0, r = 0) { const g = new THREE.BoxGeometry(w, h, d); if (r) g.rotateY(r); g.translate(x, y, z); g.deleteAttribute('uv'); return g.toNonIndexed(); }
export function plain(g, keepUv = false) { if (!keepUv) g.deleteAttribute('uv'); return g.index ? g.toNonIndexed() : g; }

/** Collects geometry per material key, then merges – one draw call each. */
export class Bucket {
  constructor() { this.m = {}; }
  add(key, g, mat4) { if (mat4) { g = g.clone().applyMatrix4(mat4); if (mat4.determinant() < 0) flipNI(g); } (this.m[key] ??= []).push(g.index ? g.toNonIndexed() : g); return this; }
  both(key, g) { this.add(key, g); return this.add(key, g, new THREE.Matrix4().makeScale(-1, 1, 1)); }
  group(mats) { const G = new THREE.Group(); for (const k in this.m) { const me = new THREE.Mesh(mergeGeometries(this.m[k]), mats[k]); me.name = k; me.castShadow = me.receiveShadow = true; G.add(me); } return G; }
}
function flipNI(g) { for (const n in g.attributes) { const a = g.attributes[n], s = a.itemSize, A = a.array; for (let i = 0; i < a.count; i += 3) for (let k = 0; k < s; k++) { const p = i * s + k, q = (i + 1) * s + k, t = A[p]; A[p] = A[q]; A[q] = t; } } }
export { mergeGeometries };

export const NOISE = /* glsl */`
float h11(float p){p=fract(p*.1031);p*=p+33.33;return fract(p*(p+p));}
float h31(vec3 p){p=fract(p*.1031);p+=dot(p,p.zyx+31.32);return fract((p.x+p.y)*p.z);}
float h21(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float vn(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*f*(f*(f*6.-15.)+10.);
 return mix(mix(mix(h31(i),h31(i+vec3(1,0,0)),f.x),mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),
            mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y),f.z);}
const mat3 M3=mat3(0.,.8,.6,-.8,.36,-.48,-.6,-.48,.64);
float fbm(vec3 p,int o){float a=.5,s=0.;for(int i=0;i<o;i++){s+=a*vn(p);p=M3*p*2.03+17.1;a*=.5;}return s;}
`;

export function canvasTex(w, h, draw, { srgb = true } = {}) { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); draw(g, w, h); const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.redraw = f => { f(g, w, h); t.needsUpdate = true; }; return t; }
