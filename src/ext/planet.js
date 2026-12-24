import * as THREE from 'three';

/*
 * Real-scale planet: cube-sphere quadtree terrain + atmosphere + clouds + surface scatter.
 * Geometry is stored in metres relative to each patch centre (Float32 safe); patch placement is
 * done in Float64 km relative to the ship. Far vertices are pulled towards the camera along the
 * view ray (angular size unchanged, depth order kept), so one camera covers 7 cm .. 1e12 m.
 */

const N = 32; // quads per patch edge
const NEAR_M = 1200, FAR_M = 2950, MAX_M = 1e13;

export const WARP = /* glsl */`
vec3 warpView(vec3 v){float d=length(v); if(d<=${NEAR_M}.) return v;
 float w=${NEAR_M}.+${FAR_M - NEAR_M}.*log(d/${NEAR_M}.)/log(${(MAX_M / NEAR_M).toExponential(6)}); return v*(w/d);}`;
export const warpMeters = d => d <= NEAR_M ? d : NEAR_M + (FAR_M - NEAR_M) * Math.log(d / NEAR_M) / Math.log(MAX_M / NEAR_M);

/* ── noise ── */
function ih(x, y, z, s) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1440662683) ^ s;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function noise(x, y, z, s) {
  const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
  let u = x - X, v = y - Y, w = z - Z;
  u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); w = w * w * (3 - 2 * w);
  const a = ih(X, Y, Z, s), b = ih(X + 1, Y, Z, s), c = ih(X, Y + 1, Z, s), d = ih(X + 1, Y + 1, Z, s);
  const e = ih(X, Y, Z + 1, s), f = ih(X + 1, Y, Z + 1, s), g = ih(X, Y + 1, Z + 1, s), h = ih(X + 1, Y + 1, Z + 1, s);
  const p = a + (b - a) * u + (c - a + (a - b + d - c) * u) * v;
  const q = e + (f - e) * u + (g - e + (e - f + h - g) * u) * v;
  return (p + (q - p) * w) * 2 - 1;
}
const clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

/* kind: [mountain km, hill km, sea (or null), palette low, mid, high, sea colour, clouds, atmosphere] */
const STYLE = {
  garden: [6, .5, 0, '#3f6b2a', '#7a7a4a', '#f2f4f8', '#123a63', .5, 1],
  forest: [4, .7, -.3, '#1f4a22', '#3d5a2c', '#9aa590', '#0f3038', .6, 1],
  ocean: [3.5, .3, .25, '#5a7a48', '#8a8266', '#e8eef2', '#0a3a6a', .65, 1],
  desert: [3, .35, null, '#c99a5b', '#a9713f', '#e8cf9a', '#000000', .12, .85],
  ice: [4, .3, -.4, '#cfe0ee', '#9db8d0', '#ffffff', '#557fa0', .3, .7],
  lava: [5, .6, -.1, '#1c1512', '#3a2a24', '#6a5a50', '#ff5a10', .15, .8],
  rock: [5, .45, null, '#6e655c', '#8c8175', '#b9b0a4', '#000000', 0, .35],
  city: [1, .12, -.2, '#565a63', '#767b85', '#aeb4bd', '#1b3346', .35, 1],
  storm: [6, .6, 0, '#3b3f5c', '#5a5f80', '#c4c8e8', '#171c3a', .85, 1],
  station: [.6, .15, null, '#777c84', '#8d929a', '#b5bac2', '#000000', 0, 0],
  gas: [0, 0, null, '#c9a06a', '#e8d3ad', '#f4e6c8', '#000000', 0, 1],
};

export function heightKm(planet, x, y, z, minWl = .012) {
  const { radiusKm: R, seed: s, style: st, kind } = planet;
  if (kind === 'gas') return 0;
  const px = x * R, py = y * R, pz = z * R;
  const cont = noise(px / 1900, py / 1900, pz / 1900, s) + .5 * noise(px / 650, py / 650, pz / 650, s + 1) + .25 * noise(px / 220, py / 220, pz / 220, s + 2);
  let h = cont * 1.6;
  const mask = sstep(.05, .7, cont + .35 * noise(px / 480, py / 480, pz / 480, s + 3));
  let wl = 60, amp = 1, prev = 1;
  for (let i = 0; i < 7 && wl > minWl * 2; i++, wl *= .48, amp *= .47) {
    let r = 1 - Math.abs(noise(px / wl, py / wl, pz / wl, s + 10 + i)); r *= r;
    h += r * amp * prev * st[0] * .6 * mask; prev = clamp(r * 1.4);
  }
  wl = 4; amp = st[1] * .5;
  for (let i = 0; i < 9 && wl > minWl * 2; i++, wl *= .46, amp *= .5) h += noise(px / wl, py / wl, pz / wl, s + 30 + i) * amp;
  return h;
}

/* ── shared atmosphere + cloud GLSL (planet frame, kilometres, relative to planet centre) ── */
const AIR = /* glsl */`
uniform vec3 uCam, uSun, uAtm; uniform float uR, uH, uDens, uCloud, uTime;
float ih(vec3 p){p=fract(p*.3183099+vec3(.1,.2,.3));p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float vn(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 return mix(mix(mix(ih(i),ih(i+vec3(1,0,0)),f.x),mix(ih(i+vec3(0,1,0)),ih(i+vec3(1,1,0)),f.x),f.y),
            mix(mix(ih(i+vec3(0,0,1)),ih(i+vec3(1,0,1)),f.x),mix(ih(i+vec3(0,1,1)),ih(i+vec3(1,1,1)),f.x),f.y),f.z);}
vec2 sph(vec3 o,vec3 d,float r){float b=dot(o,d),l=length(o),c=(l-r)*(l+r),h=b*b-c;if(h<0.)return vec2(1e12,-1e12);h=sqrt(h);return vec2(-b-h,-b+h);}
float day(vec3 p){return smoothstep(-.18,.25,dot(normalize(p),uSun));}
/* returns colour + opacity of the air between the camera and distance tmax */
vec4 air(vec3 rd,float tmax,float k){
 if(uDens<=0.) return vec4(0.);
 vec2 s=sph(uCam,rd,uR+uH); float a=max(s.x,0.), b=min(s.y,tmax); if(b<=a) return vec4(0.);
 float Hs=uH*.16, step_=(b-a)/10., tau=0., lit=0.;
 for(int i=0;i<10;i++){vec3 p=uCam+rd*(a+(float(i)+.5)*step_); float dn=exp(-max(length(p)-uR,0.)/Hs); tau+=dn*step_; lit+=dn*step_*day(p);}
 float l=tau>0.?lit/tau:0.; float al=1.-exp(-tau*k*uDens*1.9/Hs);
 float mu=max(dot(rd,uSun),0.), dusk=1.-smoothstep(0.,.45,abs(dot(normalize(uCam),uSun)));
 vec3 c=mix(uAtm*.75,vec3(1.1,.45,.18),dusk*pow(mu,3.))*(.04+l)+vec3(1.,.85,.6)*pow(mu,32.)*.35*l;
 return vec4(c,al);
}
/* thin cloud deck 6 km up */
vec4 clouds(vec3 rd,float tmax){
 if(uCloud<=0.) return vec4(0.);
 float rc=uR+6., h=length(uCam)-uR; vec2 s=sph(uCam,rd,rc);
 float t=h>6.?s.x:s.y; if(t<0.||t>tmax||t>1e11) return vec4(0.);
 vec3 p=uCam+rd*t; vec3 q=normalize(p)*rc+vec3(uTime*.02,0.,0.);
 float n=vn(q/260.)*.5+vn(q/62.)*.27+vn(q/14.)*.15+vn(q/3.1)*.08;
 float c=smoothstep(1.-uCloud*.85,1.-uCloud*.85+.22,n)*smoothstep(.1,1.2,abs(h-6.));
 return vec4(vec3(.95,.96,1.)*(.05+1.05*day(p)),c*.92);
}
float inCloud(){float h=length(uCam)-uR; if(uCloud<=0.||abs(h-6.)>1.2) return 0.;
 vec3 q=normalize(uCam)*(uR+6.)+vec3(uTime*.02,0.,0.); float n=vn(q/260.)*.5+vn(q/62.)*.27+vn(q/14.)*.15+vn(q/3.1)*.08;
 return smoothstep(1.-uCloud*.85,1.-uCloud*.85+.22,n)*(1.-abs(h-6.)/1.2);}
`;

const TERRAIN_VS = /* glsl */`
${WARP}
attribute vec3 color; uniform vec3 uCentre; // patch centre, km from planet centre
varying vec3 vCol, vN, vP, vL;
void main(){
 vec3 pos=position, nor=normal;
 #ifdef USE_INSTANCING
  pos=(instanceMatrix*vec4(pos,1.)).xyz; nor=normalize(mat3(instanceMatrix)*nor);
 #endif
 vCol=color; vN=nor; vL=pos; vP=uCentre+pos*.001;
 vec4 mv=modelViewMatrix*vec4(pos,1.); mv.xyz=warpView(mv.xyz);
 gl_Position=projectionMatrix*mv;
}`;

const TERRAIN_FS = /* glsl */`
${AIR}
uniform float uEmis, uCity; uniform vec3 uLight, uSea, uCentre;
varying vec3 vCol, vN, vP, vL;
void main(){
 vec3 toP=vP-uCam; float dist=length(toP); vec3 rd=toP/max(dist,1e-9);
 vec3 n=normalize(vN), up=normalize(vP);
 float near=1.-smoothstep(.15,1.4,dist);
 float grain=vn(vL*.35)*.6+vn(vL*1.9)*.4;
 float fields=vn(vP*7.)*.55+vn(vP*1.3)*.45, land=1.-step(length(vCol-uSea),.02);
 vec3 base=vCol*(1.+(grain-.5)*.5*near)*(1.+(fields-.5)*.7*land*(1.-smoothstep(3.,40.,dist)));
 if(uCity>0.&&land>0.){ // blocks and streets, about 120 m apart
  vec3 g=abs(fract(vL*.008+uCentre*8.)-.5); vec3 w=1.-step(vec3(.43),g);
  float street=1.-w.x*w.y*w.z, block=ih(floor(vL*.008+uCentre*8.));
  base=mix(base,base*(.55+block*.8),1.-smoothstep(2.,9.,dist)); base=mix(base,vec3(.035,.04,.05),street*(1.-smoothstep(1.,6.,dist)));}
 float sun=max(dot(n,uSun),0.)*day(vP);
 vec3 c=base*(uLight*sun*1.7+vec3(.07,.08,.1)+uAtm*.22*day(vP)*uDens*(.5+.5*dot(n,up)));
 if(uEmis>0.) c+=vec3(1.,.28,.03)*uEmis*smoothstep(.4,.9,base.r)*(1.2+.3*sin(uTime*1.7+vL.x*.05));
 if(uCity>0.){float g=step(.82,vn(vP*3.))*step(.5,vn(vP*.09)); c+=vec3(1.,.72,.35)*g*(1.-day(vP))*1.4;}
 vec4 a=air(rd,dist,.06); c=mix(c,a.rgb,a.a);
 vec4 cl=clouds(rd,dist); c=mix(c,cl.rgb,cl.a);
 c=mix(c,vec3(.8,.82,.86)*(.05+day(uCam)),inCloud()*smoothstep(.02,.8,dist));
 gl_FragColor=vec4(c,1.);
}`;

const SKY_VS = /* glsl */`
varying vec3 vD;
void main(){ vD=position; vec4 mv=modelViewMatrix*vec4(position,1.); mv.xyz=normalize(mv.xyz)*3080.; gl_Position=projectionMatrix*mv; }`;
const SKY_FS = /* glsl */`
${AIR}
varying vec3 vD;
void main(){
 vec3 rd=normalize(vD);
 vec4 a=air(rd,1e12,1.), cl=clouds(rd,1e12);
 vec3 c=mix(a.rgb,cl.rgb,cl.a); float al=1.-(1.-a.a)*(1.-cl.a);
 float w=inCloud(); c=mix(c,vec3(.8,.82,.86)*(.05+day(uCam)),w); al=mix(al,1.,w);
 gl_FragColor=vec4(c,al);
}`;

/* face basis: centre, u, v (u x v points outwards) */
const FACES = [
  [[1, 0, 0], [0, 0, -1], [0, 1, 0]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
  [[0, 1, 0], [1, 0, 0], [0, 0, -1]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
  [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
];
function dirOf(face, a, b) {
  const [c, u, v] = FACES[face];
  const ta = Math.tan(a * Math.PI / 4), tb = Math.tan(b * Math.PI / 4);
  const x = c[0] + u[0] * ta + v[0] * tb, y = c[1] + u[1] * ta + v[1] * tb, z = c[2] + u[2] * ta + v[2] * tb;
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
}

const INDEX = (() => {
  const idx = [], W = N + 1;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const a = j * W + i, b = a + 1, c = a + W, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  // skirts hide cracks between neighbouring LOD levels
  const edge = [];
  for (let i = 0; i < N; i++) edge.push(i);
  for (let j = 0; j < N; j++) edge.push(j * W + N);
  for (let i = N; i > 0; i--) edge.push(N * W + i);
  for (let j = N; j > 0; j--) edge.push(j * W);
  const S = W * W;
  for (let k = 0; k < edge.length; k++) {
    const m = (k + 1) % edge.length;
    idx.push(edge[k], S + k, edge[m], edge[m], S + k, S + m);
  }
  return { idx: new THREE.BufferAttribute(new Uint16Array(idx), 1), edge };
})();

export class Planet {
  constructor(body, sunDir, atmHex) {
    this.body = body;
    this.kind = STYLE[body.kind] ? body.kind : 'rock';
    this.style = STYLE[this.kind];
    this.radiusKm = body.radiusKm;
    this.seed = Math.floor(body.radiusKm * 7919 + body.id.length * 131 + [...body.id].reduce((a, c) => a * 31 + c.charCodeAt(0) | 0, 7));
    const air = body.role === 'moon' && this.kind !== 'forest' ? 0 : this.style[8];
    this.atmKm = Math.max(90, this.radiusKm * .016);
    this.uniforms = {
      uCam: { value: new THREE.Vector3() }, uSun: { value: sunDir }, uAtm: { value: new THREE.Color(atmHex) },
      uR: { value: this.radiusKm }, uH: { value: this.atmKm }, uDens: { value: air }, uCloud: { value: air > .5 ? this.style[7] : 0 },
      uTime: { value: 0 }, uLight: { value: new THREE.Color(0xfff4e4) },
      uSea: { value: new THREE.Color(this.style[6]) },
      uEmis: { value: this.kind === 'lava' ? 1 : 0 }, uCity: { value: this.kind === 'city' ? 1 : 0 },
    };
    this.cols = [this.style[3], this.style[4], this.style[5], this.style[6]].map(c => new THREE.Color(c));
    this.group = new THREE.Group();
    this.roots = FACES.map((_, f) => this._node(f, -1, -1, 2, 0));
    this.queue = [];
    this.maxLevel = Math.max(6, Math.ceil(Math.log2(this.radiusKm * 1.57 / .3)));

    this.sky = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader: SKY_VS, fragmentShader: SKY_FS,
      side: THREE.BackSide, transparent: true, depthWrite: false,
    }));
    this.sky.frustumCulled = false; this.sky.renderOrder = -5; this.sky.visible = false;
  }

  material(centre) {
    const u = Object.assign({}, this.uniforms, { uCentre: { value: centre } });
    return new THREE.ShaderMaterial({ uniforms: u, vertexShader: TERRAIN_VS, fragmentShader: TERRAIN_FS });
  }

  _node(face, a, b, size, level) {
    const d = dirOf(face, a + size / 2, b + size / 2);
    return {
      face, a, b, size, level, mesh: null, kids: null, pending: false,
      dir: d, centre: new THREE.Vector3(d[0], d[1], d[2]).multiplyScalar(this.radiusKm),
      edgeKm: this.radiusKm * size * Math.PI / 4,
    };
  }

  /** Ground radius (km from centre) below a unit direction. Sea counts as ground. */
  surfaceKm(x, y, z) {
    if (this.kind === 'gas') return this.radiusKm + this.atmKm * .25; // no solid ground: hover over the cloud tops
    let h = heightKm(this, x, y, z);
    const sea = this.style[2];
    if (sea !== null) h = Math.max(h, sea);
    return this.radiusKm + h;
  }

  _colour(h, slope, dir, out) {
    const [low, mid, high, sea] = this.cols, st = this.style;
    if (this.kind === 'gas') {
      const t = noise(dir[1] * 9 + noise(dir[0] * 4, dir[1] * 4, dir[2] * 4, this.seed) * .6, 0, 0, this.seed + 5);
      const u = noise(dir[1] * 31, noise(dir[0] * 7, dir[1] * 7, dir[2] * 7, this.seed + 2), 0, this.seed + 9);
      return out.copy(mid).lerp(t > 0 ? high : low, Math.abs(t)).multiplyScalar(1 + u * .18);
    }
    if (st[2] !== null && h <= st[2]) return out.copy(sea);
    const base = st[2] ?? -1.2;
    const jitter = noise(dir[0] * this.radiusKm / 9, dir[1] * this.radiusKm / 9, dir[2] * this.radiusKm / 9, this.seed + 77);
    out.copy(low).lerp(mid, clamp(sstep(.3, 1.8, h - base + jitter * .6) + sstep(.18, .5, slope)));
    const snow = sstep(2.4, 3.4, h + jitter * .5 + Math.abs(dir[1]) * 1.6) * (1 - sstep(.35, .7, slope));
    return out.lerp(high, snow).multiplyScalar(1 + jitter * .12);
  }

  _build(node) {
    const W = N + 1, S = W + 2, R = this.radiusKm;
    const spacing = node.edgeKm / N;
    const pts = new Float64Array(S * S * 3), hs = new Float32Array(S * S), dirs = new Array(S * S);
    const sea = this.style[2], c = node.centre;
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      const d = dirOf(node.face, node.a + node.size * (i - 1) / N, node.b + node.size * (j - 1) / N);
      const h = heightKm(this, d[0], d[1], d[2], Math.max(.012, spacing));
      const hh = sea !== null ? Math.max(h, sea) : h, k = j * S + i;
      hs[k] = h; dirs[k] = d;
      pts[k * 3] = (d[0] * (R + hh) - c.x) * 1000;
      pts[k * 3 + 1] = (d[1] * (R + hh) - c.y) * 1000;
      pts[k * 3 + 2] = (d[2] * (R + hh) - c.z) * 1000;
    }
    const total = W * W + INDEX.edge.length;
    const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), col = new Float32Array(total * 3);
    const du = new THREE.Vector3(), dv = new THREE.Vector3(), n = new THREE.Vector3(), tmp = new THREE.Color();
    for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) {
      const k = (j + 1) * S + i + 1, o = (j * W + i) * 3, d = dirs[k];
      pos[o] = pts[k * 3]; pos[o + 1] = pts[k * 3 + 1]; pos[o + 2] = pts[k * 3 + 2];
      du.set(pts[(k + 1) * 3] - pts[(k - 1) * 3], pts[(k + 1) * 3 + 1] - pts[(k - 1) * 3 + 1], pts[(k + 1) * 3 + 2] - pts[(k - 1) * 3 + 2]);
      dv.set(pts[(k + S) * 3] - pts[(k - S) * 3], pts[(k + S) * 3 + 1] - pts[(k - S) * 3 + 1], pts[(k + S) * 3 + 2] - pts[(k - S) * 3 + 2]);
      n.crossVectors(du, dv).normalize();
      nor[o] = n.x; nor[o + 1] = n.y; nor[o + 2] = n.z;
      const slope = 1 - Math.max(0, n.x * d[0] + n.y * d[1] + n.z * d[2]);
      this._colour(hs[k], slope, d, tmp);
      col[o] = tmp.r; col[o + 1] = tmp.g; col[o + 2] = tmp.b;
    }
    const drop = Math.max(.004, spacing * 1.5) * 1000;
    INDEX.edge.forEach((v, e) => {
      const o = (W * W + e) * 3, d = dirs[(Math.floor(v / W) + 1) * S + (v % W) + 1];
      for (let a = 0; a < 3; a++) {
        pos[o + a] = pos[v * 3 + a] - d[a] * drop;
        nor[o + a] = nor[v * 3 + a]; col[o + a] = col[v * 3 + a];
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setIndex(INDEX.idx);
    const m = new THREE.Mesh(g, this.material(node.centre));
    m.frustumCulled = false; m.visible = false; m.matrixAutoUpdate = true;
    node.mesh = m; node.pending = false;
    this.group.add(m);
  }

  _drop(node) {
    if (node.kids) { node.kids.forEach(k => { this._drop(k); if (k.mesh) { this.group.remove(k.mesh); k.mesh.geometry.dispose(); k.mesh.material.dispose(); } }); node.kids = null; }
  }

  /** cam: camera position in planet frame (km). Chooses the LOD cut and builds a few patches per call. */
  update(cam, budgetMs = 6) {
    const R = this.radiusKm;
    const camR = Math.max(cam.length(), R * .5);
    const horizon = Math.acos(clamp(R * .997 / camR, -1, 1));
    const want = [];
    const visit = node => {
      if (!node.mesh) { want.push({ node, d: 0 }); return; }
      const cos = clamp((node.dir[0] * cam.x + node.dir[1] * cam.y + node.dir[2] * cam.z) / cam.length(), -1, 1);
      const beyond = Math.acos(cos) - node.size * .62 > horizon + .06;
      const dist = Math.max(0, node.centre.distanceTo(cam) - node.edgeKm * .7);
      const split = !beyond && node.level < this.maxLevel && dist < node.edgeKm * 1.6;
      if (split) {
        if (!node.kids) {
          const h = node.size / 2;
          node.kids = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([i, j]) => this._node(node.face, node.a + i * h, node.b + j * h, h, node.level + 1));
        }
        if (node.kids.every(k => k.mesh)) { node.mesh.visible = false; node.kids.forEach(visit); return; }
        node.kids.forEach(k => { if (!k.mesh) want.push({ node: k, d: dist }); });
      } else if (node.kids && dist > node.edgeKm * 2.2) this._drop(node);
      node.mesh.visible = !beyond;
      if (node.kids) node.kids.forEach(k => this._hide(k));
    };
    this.roots.forEach(visit);
    want.sort((a, b) => a.d - b.d);
    const t0 = performance.now();
    for (const { node } of want) {
      if (!node.mesh) this._build(node);
      if (performance.now() - t0 > budgetMs) break;
    }
    this.backlog = want.length;
  }

  _hide(node) { if (node.mesh) node.mesh.visible = false; if (node.kids) node.kids.forEach(k => this._hide(k)); }

  /** shipRel: ship minus planet centre (km, universe frame). Positions every patch relative to the ship. */
  place(shipRel) {
    const walk = node => {
      if (node.mesh?.visible) node.mesh.position.set((node.centre.x - shipRel.x) * 1000, (node.centre.y - shipRel.y) * 1000, (node.centre.z - shipRel.z) * 1000);
      node.kids?.forEach(walk);
    };
    this.roots.forEach(walk);
  }

  dispose() {
    this.roots.forEach(r => { this._drop(r); if (r.mesh) { r.mesh.geometry.dispose(); r.mesh.material.dispose(); } });
    this.sky.geometry.dispose(); this.sky.material.dispose();
  }
}

/* ── surface scatter: trees / rocks / towers around the train when flying low ── */
function solid(geo, colour) {
  const g = geo.index ? geo.toNonIndexed() : geo, n = g.attributes.position.count, c = new THREE.Color(colour), a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  g.computeVertexNormals();
  return g;
}

export class Scatter {
  constructor(group) {
    this.group = group;
    this.anchor = new THREE.Vector3(1e12, 0, 0); // km from planet centre
    this.meshes = [];
    this.planet = null;
  }

  clear() {
    for (const m of this.meshes) { this.group.remove(m); m.geometry.dispose(); m.material.dispose(); m.dispose(); }
    this.meshes = []; this.planet = null; this.anchor.set(1e12, 0, 0);
  }

  _spec(kind) {
    const tree = solid(new THREE.ConeGeometry(3.2, 13, 7).translate(0, 7, 0), '#1d4a24');
    const rock = colour => solid(new THREE.IcosahedronGeometry(2.4, 0).scale(1.3, .75, 1), colour);
    const tower = solid(new THREE.BoxGeometry(14, 60, 14).translate(0, 30, 0), '#1f2836');
    const shard = solid(new THREE.ConeGeometry(1.8, 11, 5).translate(0, 4.5, 0), '#bfe4ff');
    return {
      forest: [[tree, .62], [rock('#4a4a40'), .07]], garden: [[tree, .18], [rock('#77746a'), .08]], ocean: [[tree, .1]],
      desert: [[rock('#a9713f'), .14]], rock: [[rock('#7b7168'), .22]], ice: [[shard, .08], [rock('#cfe0ee'), .08]],
      lava: [[rock('#1c1512'), .24]], storm: [[shard, .1]], city: [[tower, .28]], station: [], gas: [],
    }[kind] || [];
  }

  _cityMat() {
    if (this._cMat) return this._cMat;
    const cv = document.createElement('canvas');
    cv.width = 128; cv.height = 256;
    const g = cv.getContext('2d');
    g.fillStyle = '#18202c';
    g.fillRect(0, 0, 128, 256);
    // Crisp dark steel panels + warm/cool sci-fi glowing skyscraper windows
    for (let y = 6; y < 252; y += 10) {
      for (let x = 4; x < 124; x += 8) {
        const r = Math.random();
        if (r > 0.38) {
          g.fillStyle = r > 0.88 ? '#ffe2a8' : r > 0.65 ? '#9cd4ff' : '#4a6580';
          g.fillRect(x, y, 5, 4);
        }
      }
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = 8;
    this._cMat = new THREE.MeshStandardMaterial({
      map: tex,
      emissiveMap: tex,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.75,
      roughness: 0.45,
      metalness: 0.65,
    });
    return this._cMat;
  }

  /** shipRel: ship minus planet centre (km). */
  update(planet, shipRel, altKm) {
    if (!planet || altKm > 2.2 || planet.kind === 'gas') { if (this.planet) this.clear(); return; }
    // Rebuild only every 550 m (was 250 m) to eliminate landing & takeoff CPU spikes
    if (this.planet !== planet || this.anchor.distanceTo(shipRel) > .55) this._build(planet, shipRel);
    for (const m of this.meshes) m.position.set((this.anchor.x - shipRel.x) * 1000, (this.anchor.y - shipRel.y) * 1000, (this.anchor.z - shipRel.z) * 1000);
  }

  _build(planet, shipRel) {
    this.clear();
    this.planet = planet;
    const up = shipRel.clone().normalize();
    const R = planet.radiusKm;
    this.anchor.copy(up).multiplyScalar(planet.surfaceKm(up.x, up.y, up.z));
    // lat/long style cells so the same object stays in the same place after a rebuild
    const CELL = .044 / R; // slightly wider spacing -> ~3× faster rebuild
    const lat = Math.asin(up.y), lon = Math.atan2(up.z, up.x);
    const i0 = Math.round(lat / CELL), n = 16; // 1,089 cells instead of 3,249!
    const spec = this._spec(planet.kind);
    const lists = spec.map(() => []);
    const d = new THREE.Vector3(), q = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0), m = new THREE.Matrix4(), s = new THREE.Vector3(), p = new THREE.Vector3();
    for (let di = -n; di <= n; di++) {
      const i = i0 + di, la = i * CELL, cl = Math.max(.05, Math.cos(la)), step = CELL / cl, j0 = Math.round(lon / step);
      for (let dj = -n; dj <= n; dj++) {
        const j = j0 + dj;
        let pick = ih(i, j, 3, planet.seed), k = 0;
        while (k < spec.length && pick > spec[k][1]) pick -= spec[k++][1];
        if (k === spec.length) continue;
        const a = la + (ih(i, j, 5, planet.seed) - .5) * CELL, o = (j + ih(i, j, 7, planet.seed) - .5) * step;
        d.set(Math.cos(a) * Math.cos(o), Math.sin(a), Math.cos(a) * Math.sin(o));
        const h = heightKm(planet, d.x, d.y, d.z, .04);
        if (planet.style[2] !== null && h <= planet.style[2] + .01) continue;
        p.copy(d).multiplyScalar(R + h).sub(this.anchor).multiplyScalar(1000);
        // Keep a 90 m clear flight corridor around the train so props never clip through coaches
        if (Math.hypot(p.x, p.z) < 90) continue;
        q.setFromUnitVectors(Y, d);
        s.setScalar(.65 + ih(i, j, 9, planet.seed) * 1.15);
        lists[k].push(m.compose(p, q, s).clone());
      }
    }
    const isCity = planet.kind === 'city';
    spec.forEach(([geo], k) => {
      if (!lists[k].length) { geo.dispose(); return; }
      const mat = isCity ? this._cityMat() : planet.material(this.anchor.clone());
      const im = new THREE.InstancedMesh(geo, mat, lists[k].length);
      lists[k].forEach((mat4, i) => im.setMatrixAt(i, mat4));
      im.frustumCulled = false;
      this.group.add(im);
      this.meshes.push(im);
    });
  }
}
