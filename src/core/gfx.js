import * as THREE from 'three';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { damp } from './util.js';

/* One bad pixel (0/0 on an edge-on triangle) would spread through bloom and the reflection probes. Guard at the source. */
{
  const C = THREE.ShaderChunk, sub = (k, x, y) => { if (!C[k].includes(x)) console.warn('shader guard missing', k); C[k] = C[k].replace(x, y); };
  sub('bumpmap_pars_fragment', 'return normalize( abs( fDet ) * surf_norm - vGrad );', 'vec3 bn = abs( fDet ) * surf_norm - vGrad; float bl = dot( bn, bn ); return bl > 1e-30 ? bn * inversesqrt( bl ) : surf_norm;');
  C.opaque_fragment += '\nif ( ! ( dot( gl_FragColor.rgb, vec3( 1. ) ) < 6e4 ) ) gl_FragColor.rgb = vec3( 0. );\n';
}

export const QUALITY = {
  low: { name: 'Low', px: .75, msaa: 0, ao: 0, sparks: 26000, sheetU: 420, stars: 5000, rocks: 45, dust: 500, sky: 512, shadow: 1024, bloom: .4 },
  medium: { name: 'Medium', px: 1, msaa: 2, ao: 0, sparks: 64000, sheetU: 760, stars: 7000, rocks: 80, dust: 900, sky: 1024, shadow: 1024, bloom: .5 },
  high: { name: 'High', px: 1.5, msaa: 4, ao: 12, sparks: 120000, sheetU: 1100, stars: 9000, rocks: 110, dust: 1300, sky: 1024, shadow: 2048, bloom: .5 },
  ultra: { name: 'Ultra', px: 2, msaa: 4, ao: 20, sparks: 200000, sheetU: 1500, stars: 12000, rocks: 150, dust: 1800, sky: 2048, shadow: 4096, bloom: .5 },
};
const VS = 'varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}';
/** HDR pipeline: MSAA scene → depth-based AO → bloom → filmic grade. Resolution adapts to hold frame-rate. */
export class Gfx {
  constructor(canvas, qname) {
    this.q = QUALITY[qname]; this.qname = qname;
    const r = this.r = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false }); r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap; r.toneMapping = THREE.NoToneMapping; r.outputColorSpace = THREE.LinearSRGBColorSpace; r.info.autoReset = false;
    this.scene = new THREE.Scene(); this.camera = new THREE.PerspectiveCamera(46, 1, .07, 9000); this.scale = 1; this.ft = 16;
    const opt = { type: THREE.HalfFloatType, format: THREE.RGBAFormat };
    // Avoid MSAA HalfFloat + DepthTexture resolve flicker on hybrid/ANGLE GPUs; use SMAA pass instead.
    this.rt = new THREE.WebGLRenderTarget(4, 4, { ...opt, samples: 0 }); this.rt.depthTexture = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType);
    this.comp = new THREE.WebGLRenderTarget(4, 4, { ...opt, depthBuffer: false }); this.aa = new THREE.WebGLRenderTarget(4, 4, { ...opt, depthBuffer: false }); this.ao = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false });
    this.bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), .5, .55, .9);
    this.smaa = new SMAAPass(); this.smaa.renderToScreen = false;
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); this.quad.frustumCulled = false; this.qs = new THREE.Scene(); this.qs.add(this.quad); this.qc = new THREE.Camera();
    const depth = { tD: { value: this.rt.depthTexture }, iP: { value: new THREE.Matrix4() }, P: { value: new THREE.Matrix4() }, res: { value: new THREE.Vector2() } };
    const VP = 'uniform sampler2D tD;uniform mat4 iP,P;uniform vec2 res;vec3 vp(vec2 u){vec4 p=iP*vec4(vec3(u,texture2D(tD,u).r)*2.-1.,1.);return p.xyz/p.w;}';
    this.mAO = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { ...depth, rad: { value: .6 } }, defines: { N: Math.max(4, this.q.ao) }, vertexShader: VS, fragmentShader: `varying vec2 v;uniform float rad;${VP}
      void main(){vec3 p=vp(v);if(p.z<-90.){gl_FragColor=vec4(1.);return;}vec2 e=1./res;vec3 r=vp(v+vec2(e.x,0.))-p,l=p-vp(v-vec2(e.x,0.)),t=vp(v+vec2(0.,e.y))-p,b=p-vp(v-vec2(0.,e.y));vec3 n=normalize(cross(abs(r.z)<abs(l.z)?r:l,abs(t.z)<abs(b.z)?t:b));
       vec2 f=mod(gl_FragCoord.xy,4.);float a0=(f.x*4.+f.y)*.3926991+.2,j=fract(sin(dot(f,vec2(12.98,78.2)))*437.5);float o=0.;float R=rad*P[1][1]*.5/-p.z;R=min(R,.22);
       for(int i=0;i<N;i++){float k=(float(i)+.3+j*.7)/float(N);float a=a0+float(i)*2.399963;vec2 d=vec2(cos(a)*res.y/res.x,sin(a))*k*R;vec3 s=vp(v+d)-p;float D=length(s);o+=max(dot(n,s)/(D+.001)-.09,0.)*smoothstep(rad*1.7,rad*.25,D);}
       gl_FragColor=vec4(vec3(clamp(1.-o*2.1/float(N),0.,1.)),1.);}` });
    this.mComp = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { t: { value: this.rt.texture }, a: { value: this.ao.texture }, k: { value: 0 }, ar: { value: new THREE.Vector2() } }, vertexShader: VS, fragmentShader: `varying vec2 v;uniform sampler2D t,a;uniform float k;uniform vec2 ar;void main(){vec3 c=texture2D(t,v).rgb;if(!(c.r+c.g+c.b<2e5))c=vec3(0.);c=min(c,vec3(24.));if(k>0.){vec2 o1=ar*1.15,o2=vec2(ar.x,-ar.y)*1.15;float o=(texture2D(a,v+o1).r+texture2D(a,v-o1).r+texture2D(a,v+o2).r+texture2D(a,v-o2).r+texture2D(a,v).r*2.)/6.;float l=dot(c,vec3(.3,.6,.1));c*=mix(vec3(1.),mix(vec3(o),vec3(1.),smoothstep(.7,2.2,l)),k);}gl_FragColor=vec4(c,1.);}` });
    this.f = { t: { value: this.comp.texture }, time: { value: 0 }, exp: { value: 1 }, fade: { value: 1 }, flash: { value: 0 }, ca: { value: 0 }, wash: { value: new THREE.Color(0, 0, 0) }, vig: { value: 1 } };
    this.mFin = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: this.f, vertexShader: VS, fragmentShader: /* glsl */`varying vec2 v;uniform sampler2D t;uniform float time,exp,fade,flash,ca,vig;uniform vec3 wash;
      vec3 aces(vec3 x){const mat3 a=mat3(.59719,.076,.0284,.35458,.90834,.13383,.04823,.01566,.83777),b=mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602);x=a*x;x=(x*(x+.0245786)-.000090537)/(x*(.983729*x+.4329510)+.238081);return clamp(b*x,0.,1.);}
      void main(){vec2 d=v-.5;float r2=dot(d,d);float s=(.0011+ca)*r2*4.;vec3 c=vec3(texture2D(t,v-d*s).r,texture2D(t,v).g,texture2D(t,v+d*s).b);c=c*exp*1.55+wash;c=aces(c);
       float l=dot(c,vec3(.2126,.7152,.0722));c=mix(vec3(l),c,1.07);c=mix(c,c*c*(3.-2.*c),.16);c+=vec3(-.004,.0,.010)*(1.-l);c*=1.-vig*smoothstep(.16,.62,r2)*.62;
       c=pow(max(c,0.),vec3(1./2.2));float g=fract(sin(dot(gl_FragCoord.xy+fract(time)*61.,vec2(12.9898,78.233)))*43758.5453);c+=(g-.5)*.022;
       c=mix(c,vec3(1.,.96,.9),flash);gl_FragColor=vec4(c*fade,1.);}` });
    addEventListener('resize', () => this.resize()); this.resize();
  }
  resize() {
    const w = innerWidth, h = innerHeight, p = Math.min(devicePixelRatio * (this.q.px < 1 ? this.q.px : 1), this.q.px) * this.scale; this.r.setPixelRatio(p); this.r.setSize(w, h, false); const W = Math.max(2, Math.floor(w * p)), H = Math.max(2, Math.floor(h * p));
    this.rt.setSize(W, H); this.comp.setSize(W, H); this.aa.setSize(W, H); this.ao.setSize(Math.max(2, W >> 1), Math.max(2, H >> 1)); this.bloom.setSize(Math.max(2, Math.floor(W * this.q.bloom)), Math.max(2, Math.floor(H * this.q.bloom))); this.smaa.setSize(W, H); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); this.W = W; this.H = H; this.pr = p; this.onresize?.();
  }
  pass(mat, target) { this.quad.material = mat; this.r.setRenderTarget(target); this.r.render(this.qs, this.qc); }
  render(dt, { ao = 0, bloom = .5, thr = .9 } = {}) {
    const r = this.r; r.info.reset(); this.camera.updateMatrixWorld(); r.setRenderTarget(this.rt); r.clear(); r.render(this.scene, this.camera);
    const useAO = this.q.ao && ao > 0; if (useAO) { const u = this.mAO.uniforms; u.P.value.copy(this.camera.projectionMatrix); u.iP.value.copy(this.camera.projectionMatrixInverse); u.res.value.set(this.W, this.H); this.mComp.uniforms.ar.value.set(2 / this.W, 2 / this.H); this.pass(this.mAO, this.ao); }
    this.mComp.uniforms.k.value = useAO ? ao : 0; this.pass(this.mComp, this.comp);
    this.bloom.strength = bloom; this.bloom.threshold = thr; this.bloom.render(r, null, this.comp, dt, false);
    if (this.q.msaa > 0) { this.smaa.render(r, this.aa, this.comp, dt, false); this.f.t.value = this.aa.texture; } else { this.f.t.value = this.comp.texture; }
    this.f.time.value += dt; this.pass(this.mFin, null);
  }
  /** Dynamic resolution (gentle hysteresis to avoid mid-play resize flicker). */
  adapt(dt) { if (this.lock || document.hidden || dt > .2) return; this.ft = damp(this.ft, dt * 1000, 1.2, dt); this.cool = (this.cool ?? 6) - dt; if (this.cool > 0) return; let s = this.scale; if (this.ft > 45 && s > .9) s = Math.max(.9, s * .94); else if (this.ft < 18 && s < 1) s = Math.min(1, s * 1.05); if (Math.abs(s - this.scale) > .04) { this.scale = s; this.resize(); this.cool = 6; } }
}
