import * as THREE from 'three';
import { NOISE } from '../core/util.js';
import { PATH_GLSL, TRAIN_END } from '../core/sim.js';

// The star-rail wake: every particle lives in the vertex shader, riding the same path texture the coaches follow.
const HEAD = /* glsl */`
uniform float uTime,uFlow,uSpeed,uEnergy,uScale,uWarp,uInside,uDens,uBoost;
varying vec2 vUv;varying vec3 vCol;varying float vA;
${NOISE}${PATH_GLSL}
vec3 wake(float s){ // gold at the engine → white → violet at the tail
  float k=smoothstep(28.,120.,s+18.*sin(s*.09-uTime*.5));
  vec3 g=vec3(1.,.70,.20),w=vec3(1.,.86,.72),v=vec3(.52,.36,1.),m=vec3(.95,.38,.95);
  vec3 c=mix(g,w,smoothstep(0.,.4,k)*.7);c=mix(c,v,smoothstep(.35,1.,k));return mix(c,m,.38*smoothstep(.3,1.,sin(s*.05+uTime*.4)*.5+.5)*smoothstep(90.,170.,s));}
bool insideHull(vec4 w){return uInside>.5&&abs(w.x)<uInside&&w.y>-.6&&w.y<10.;}
`;
const FRAG = /* glsl */`varying vec2 vUv;varying vec3 vCol;varying float vA;void main(){vec2 p=vUv*2.-1.;float d=exp(-3.2*p.y*p.y)*(1.-p.x*p.x);d*=smoothstep(1.,.0,abs(p.y));gl_FragColor=vec4(vCol*vA*d,1.);}`;
const DOTF = /* glsl */`varying vec2 vUv;varying vec3 vCol;varying float vA;void main(){float r=length(vUv*2.-1.);float d=smoothstep(1.,0.,r);gl_FragColor=vec4(vCol*vA*d*d,1.);}`;

function quads(count, seeds) {
  const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]); g.instanceCount = count;
  if (seeds) { const a = new Float32Array(count * 4); for (let i = 0; i < a.length; i++) a[i] = Math.random(); g.setAttribute('seed', new THREE.InstancedBufferAttribute(a, 4)); }
  return g;
}
const base = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };

export class Stream {
  constructor(sim, q) {
    this.group = new THREE.Group(); const U = this.u = { uPath: { value: sim.tex }, uTime: { value: 0 }, uFlow: { value: 0 }, uSpeed: { value: 0 }, uEnergy: { value: 1 }, uScale: { value: 1 }, uWarp: { value: 0 }, uInside: { value: 0 }, uDens: { value: .4 }, uBoost: { value: 0 } };
    const L = 400;
    // 1 ── spark streaks (reference 1)
    const sparks = new THREE.ShaderMaterial({ ...base, uniforms: U, fragmentShader: FRAG, vertexShader: HEAD + /* glsl */`
      attribute vec4 seed;
      vec3 place(float s,vec4 h){
        float a=smoothstep(-14.,6.,s),b=smoothstep(10.,200.,s);
        float side=(h.y-.5)*2.;side=sign(side)*pow(abs(side),1.35);
        float w=mix(1.2,mix(4.6,8.5,b),a)*(1.+.5*uBoost*a),d=mix(.6,mix(4.2,6.5,b),a)*(1.+.35*uBoost);
        float depth=pow(h.z,1.7);
        vec3 o=vec3(side*w,.72-depth*d*(1.-.45*side*side),0.);
        float outw=smoothstep(2.6,4.5,abs(o.x));o.y+=outw*(1.4*h.w+.9*sin(s*.08-uTime*.9+h.w*6.));
        vec3 np=vec3(o.xy*.32,(s-uFlow*.55)*.075);
        o.x+=(vn(np+7.)-.5)*3.4*a;o.y+=(vn(np*1.1+31.)-.5)*2.6*a;
        o.y=min(o.y,mix(.75,2.6,outw));return o;}
      void main(){
        float L=${L.toFixed(1)};float rate=.65+.7*seed.w;
        float s=mod(seed.x*L+uFlow*rate,L)-14.;
        float len=(.10+.42*pow(seed.z*7.3-floor(seed.z*7.3),3.)+.012*uSpeed*(.4+seed.w))*(1.+uWarp*5.);
        vec3 a=onPath(s,place(s,seed)),b=onPath(s+len,place(s+len,seed));
        vec4 wa=modelMatrix*vec4(a,1.);
        vec4 va=viewMatrix*wa,vb=modelViewMatrix*vec4(b,1.);
        vec3 dir=normalize(vb.xyz-va.xyz+1e-5),sideV=normalize(cross(dir,normalize(va.xyz)));
        float px=.0011*-va.z;float w=max((.012+.02*seed.y*seed.y)*uScale,px);
        vec4 p=mix(va,vb,position.x*.5+.5);p.xyz+=sideV*position.y*w;
        vUv=position.xy*.5+.5;
        float tw=.45+.55*sin(uTime*(3.+9.*seed.y)+seed.w*40.);
        float near=smoothstep(.3,3.,-va.z/uScale);
        vA=(.55+2.6*pow(seed.y*13.1-floor(seed.y*13.1),6.))*tw*uEnergy*smoothstep(L-14.,L*.55,s)*smoothstep(-14.,-6.,s)*near*min(1.,(.012*uScale)/px*1.6+.35);
        vCol=wake(s)*1.5;
        float gate=fract(seed.x*917.3+seed.w*53.7);vA*=smoothstep(uDens,uDens-.06,gate)*(1.+uBoost*.35);if(gate>uDens)p=vec4(2.,2.,2.,0.);
        if(insideHull(wa))p=vec4(2.,2.,2.,0.);
        gl_Position=projectionMatrix*p;}` });
    this.sparks = new THREE.Mesh(quads(q.sparks, true), sparks);
    // 2 ── flowing point-cloud sheets (reference 2)
    const NU = q.sheetU, NV = 34, NS = 3;
    const sheet = new THREE.ShaderMaterial({ ...base, uniforms: U, fragmentShader: DOTF, vertexShader: HEAD + /* glsl */`
      void main(){
        int id=gl_InstanceID;int layer=id/(${NU * NV});id-=layer*${NU * NV};int iu=id/${NV};int iv=id-iu*${NV};
        float fl=float(layer),v=float(iv)/${(NV - 1).toFixed(1)}*2.-1.;float du=${(L / NU).toFixed(5)};
        vec2 jt=vec2(h21(vec2(id,layer)),h21(vec2(layer+9,id)))-.5;v+=jt.x*.05;float s=mod((float(iu)+jt.y*1.6)*du+uFlow*.8,${L.toFixed(1)})-8.;
        float a=smoothstep(4.,70.,s),wv=uFlow*.8;
        float w=mix(.12,2.3,a),cx=sin(s*.043-uTime*.55+fl*2.1)*2.1*a+(fl-1.)*.9*a;
        float x=cx+v*w*(.7+.4*sin(s*.06+fl));
        float y=.35-1.1*a+sin(s*.085-uTime*1.1+fl*1.7+v*1.3)*1.05*a+sin(s*.21-uTime*1.7+v*2.6+fl)*.36*a-.5*v*v*a;
        y=min(y,.72);
        vec3 o=vec3(x,y,0.);vec4 wp=modelMatrix*vec4(onPath(s,o),1.);vec4 p=viewMatrix*wp;
        float px=.0012*-p.z,sz=max(.026*uScale,px);
        p.xy+=position.xy*sz;vUv=position.xy*.5+.5;
        float edge=1.-pow(abs(v),4.),n=vn(vec3(s*.12-wv*.05,v*2.,fl*7.+uTime*.2));
        vCol=mix(wake(s),vec3(1.,.36,.86),smoothstep(.52,.8,n)*smoothstep(35.,90.,s))*1.5;
        vA=edge*(.25+1.1*n)*uEnergy*smoothstep(${(L - 8).toFixed(1)},220.,s)*smoothstep(-8.,2.,s)*min(1.,.026*uScale/px+.25)*smoothstep(.4,3.,-p.z/uScale);
        float gt=h21(vec2(float(id)*1.37,fl*17.));if(gt>uDens*1.25)p=vec4(2.,2.,2.,0.);
        if(insideHull(wp))p=vec4(2.,2.,2.,0.);
        gl_Position=projectionMatrix*p;}` });
    this.sheets = new THREE.Mesh(quads(NU * NV * NS), sheet);
    // 3 ── the rail itself: a hot filament with a soft skirt
    const SEG = 220, g = new THREE.PlaneGeometry(1, 1, 3, SEG);
    const rail = new THREE.ShaderMaterial({ ...base, side: THREE.DoubleSide, uniforms: U, vertexShader: HEAD + /* glsl */`
      varying float vS;uniform float uTilt;void main(){float s=(uv.y)*300.-16.;vS=s;float x=(uv.x-.5)*2.;float a=smoothstep(10.,60.,s);
       vec3 o=vec3(x*mix(1.1,2.6,a)+sin(s*.043-uTime*.55)*1.2*a*.6,.28-.5*a+sin(s*.085-uTime*1.1)*.45*a+abs(x)*-.35,0.);
       vUv=vec2(x,s);vCol=wake(s);vA=smoothstep(-16.,-9.,s)*(1.-smoothstep(120.,284.,s));gl_Position=projectionMatrix*modelViewMatrix*vec4(onPath(s,o),1.);}`,
      fragmentShader: /* glsl */`varying vec2 vUv;varying vec3 vCol;varying float vA;uniform float uFlow,uEnergy,uTime;${NOISE}
      void main(){float x=abs(vUv.x);float s=vUv.y;float n=vn(vec3(s*.35-uFlow*.35,vUv.x*3.,uTime*.4));
       float core=exp(-x*x*220.)*(1.7+1.5*n),sk=exp(-x*x*7.)*(.09+.32*n*n);gl_FragColor=vec4((vec3(1.,.93,.8)*core+vCol*(core*.8+sk))*vA*uEnergy*1.35,1.);}` });
    rail.uniforms.uTilt = { value: 0 };
    this.rail = new THREE.Mesh(g, rail);
    for (const m of [this.rail, this.sheets, this.sparks]) { m.frustumCulled = false; m.renderOrder = 5; this.group.add(m); }
  }
  update(sim, inside, scale) { const u = this.u; u.uTime.value = sim.time; u.uFlow.value = sim.flow; u.uSpeed.value = sim.speed; u.uEnergy.value = (.5 + .5 * Math.min(1, sim.speed / 45)) * (1 - sim.calm * .72) + sim.boost * .45 + sim.warp * .5; u.uBoost.value = sim.boost; u.uDens.value = Math.min(1.05, (.07 + .33 * Math.min(1, sim.speed / 50) + .65 * Math.min(1, Math.max(0, sim.speed - 50) / 190)) * (1 - sim.calm * .6)); u.uScale.value = scale; u.uWarp.value = sim.warp; u.uInside.value = inside; }
}
