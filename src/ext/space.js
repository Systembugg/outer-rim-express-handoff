import * as THREE from 'three';
import { NOISE, V, clamp, damp, rng, smooth } from '../core/util.js';
import { WORLDS } from '../config.js';

const col = c => new THREE.Color(c);
/** Everything at infinity: baked nebula cube, live stars, sun, planet, moon. Plus asteroids, dust and the warp tunnel. */
export class Space {
  constructor(renderer, assets, q) {
    this.renderer = renderer; this.assets = assets; this.sky = new THREE.Group(); this.near = new THREE.Group(); this.sunDir = V(.62, .42, .48).normalize();
    this.dim = { value: 1 }; this.time = { value: 0 };
    // nebula: rendered once per destination into a cube map
    this.cube = new THREE.WebGLCubeRenderTarget(q.sky, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    this.bakeMat = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, uniforms: { a: { value: col('#000') }, b: { value: col('#000') }, c: { value: col('#000') }, seed: { value: 0 } },
      vertexShader: 'varying vec3 d;void main(){d=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: `varying vec3 d;uniform vec3 a,b,c;uniform float seed;${NOISE}
      void main(){vec3 p=normalize(d);vec3 q=p*2.1+seed;float w=fbm(q*1.3+3.,5);float n=fbm(q+vec3(w*1.6),6),m=fbm(q*2.3-vec3(w*1.1)+9.,6);
       float band=exp(-pow(abs(dot(p,normalize(vec3(.35,.8,-.5)))*2.4),2.));float dust=smoothstep(.45,.75,fbm(q*3.1+w*2.,6));
       vec3 col=a*.35+b*pow(smoothstep(.42,.85,n),1.8)*(.35+1.5*band)*.9+c*pow(smoothstep(.45,.9,m),1.6)*(.5+band)*1.1;
       col*=1.-.75*dust*band;
       // unresolved star field
       vec3 g=p*170.;vec3 id=floor(g);float s=h31(id+seed*7.);vec3 f=fract(g)-.5;float st=smoothstep(.22,.0,length(f))*step(.965-.05*band,s)*(.15+.9*pow(h31(id+3.),6.));
       col+=st*mix(vec3(.75,.85,1.),vec3(1.,.86,.7),h31(id+8.));gl_FragColor=vec4(col*.95,1.);}` });
    this.bakeScene = new THREE.Scene(); this.bakeScene.add(new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10), this.bakeMat)); this.bakeCam = new THREE.CubeCamera(.1, 50, this.cube);
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(3600, 48, 32), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, uniforms: { t: { value: this.cube.texture }, dim: this.dim },
      vertexShader: 'varying vec3 d;void main(){d=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: 'varying vec3 d;uniform samplerCube t;uniform float dim;void main(){gl_FragColor=vec4(textureCube(t,d).rgb*dim,1.);}' }));
    this.dome.renderOrder = -10; this.sky.add(this.dome);
    // resolved stars
    const N = q.stars, r = rng(7), p = [], c = [], s = [], C = new THREE.Color();
    for (let i = 0; i < N; i++) { const u = r() * 2 - 1, a = r() * 6.283, k = Math.sqrt(1 - u * u); p.push(k * Math.cos(a) * 3400, u * 3400, k * Math.sin(a) * 3400); const t = r(); C.setHSL(t < .3 ? .08 : t < .8 ? .6 : .57, t < .3 ? .7 : .5, .8); c.push(C.r, C.g, C.b); s.push(.8 + 3.2 * Math.pow(r(), 14), r()); }
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); sg.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); sg.setAttribute('sz', new THREE.Float32BufferAttribute(s, 2));
    this.px = { value: 1 };
    this.stars = new THREE.Points(sg, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { dim: this.dim, time: this.time, px: this.px },
      vertexShader: 'attribute vec2 sz;attribute vec3 color;varying vec3 c;uniform float px,time;void main(){c=color*(.7+.3*sin(time*(1.+sz.y*3.)+sz.y*50.))*min(2.6,.35+sz.x*.5);gl_PointSize=(1.1+sz.x)*px;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: 'varying vec3 c;uniform float dim;void main(){float r=length(gl_PointCoord*2.-1.);gl_FragColor=vec4(c*dim*exp(-r*r*3.5)*smoothstep(1.,.6,r),1.);}' }));
    this.stars.renderOrder = -9; this.sky.add(this.stars);
    // sun
    const sun = this.sun = new THREE.Mesh(new THREE.PlaneGeometry(1500, 1500), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { c: { value: col('#fff') }, dim: this.dim }, vertexShader: 'varying vec2 u;void main(){u=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: 'varying vec2 u;uniform vec3 c;uniform float dim;void main(){float r=length(u);float d=smoothstep(.034,.028,r)*7.+exp(-r*22.)*1.8+exp(-r*6.5)*.17;float a=exp(-abs(u.y)*160.)*exp(-abs(u.x)*7.)*.35;gl_FragColor=vec4(c*(d+a)*dim*smoothstep(1.,.5,r),1.);}' }));
    sun.position.copy(this.sunDir).multiplyScalar(3300); sun.lookAt(0, 0, 0); sun.renderOrder = -8; this.sky.add(sun);
    this.buildPlanet(); this.buildAsteroids(q); this.buildDust(q); this.buildWarp(); this.set(0);
  }
  buildPlanet() {
    const T = this.assets.tex; const U = this.pu = { type: { value: 0 }, day: { value: T.earth_day }, night: { value: T.earth_night }, brc: { value: T.earth_brc }, sun: { value: this.sunDir }, atm: { value: col('#5af') }, sunc: { value: col('#fff') }, time: this.time, dim: this.dim, spin: { value: 0 }, C: { value: V() }, R: { value: 1 } };
    const R = 1900, C = this.planetPos = V(1250, -1900, 260); U.C.value.copy(C); U.R.value = R;
    this.planet = new THREE.Mesh(new THREE.SphereGeometry(R, 160, 100), new THREE.ShaderMaterial({ uniforms: U, vertexShader: 'varying vec3 n,p;void main(){n=normal;p=(modelMatrix*vec4(position,1.)).xyz;vec4 q=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*q;}',
      fragmentShader: /* glsl */`precision highp float;varying vec3 n,p;uniform int type;uniform sampler2D day,night,brc;uniform vec3 sun,atm,sunc,C;uniform float time,dim,spin,R;${NOISE}
      vec3 rotY(vec3 v,float a){float c=cos(a),s=sin(a);return vec3(c*v.x+s*v.z,v.y,-s*v.x+c*v.z);}
      vec3 tilt(vec3 v){float c=.921,s=.389;return vec3(v.x,c*v.y-s*v.z,s*v.y+c*v.z);}
      vec2 sph(vec3 v){return vec2(atan(v.z,-v.x)/6.2831853+.5,asin(clamp(v.y,-1.,1.))/3.14159265+.5);}
      void main(){vec3 N=normalize(n);vec3 q=rotY(tilt(N),spin);float ndl=dot(N,sun);float lit=smoothstep(-.12,.55,ndl);
       vec3 vd=normalize(-(C+N*R));float mu=max(dot(N,vd),0.);vec3 alb,em=vec3(0.);float spec=0.,cl=0.;
       if(type==0){vec2 uv=sph(q);vec2 dx=dFdx(uv),dy=dFdy(uv);if(abs(dx.x)>.5)dx.x=0.;if(abs(dy.x)>.5)dy.x=0.;
         alb=textureGrad(day,uv,dx,dy).rgb;vec3 b=textureGrad(brc,uv,dx,dy).rgb;float det=fbm(q*26.+time*.002,5);vec2 uc=uv+vec2(time*.00012,0.)+(det-.5)*.0035;cl=smoothstep(.12,.85,textureGrad(brc,uc,dx,dy).b*(.72+.62*det)+.0);
         spec=(1.-smoothstep(.0,.35,b.g))*(1.-cl);alb=pow(alb,vec3(1.05))*1.15;alb=mix(alb,vec3(1.02),cl*.96);float pt=.25+3.2*pow(h31(floor(q*620.)),5.);vec3 nt=textureGrad(night,uv,dx,dy).rgb;em=nt*nt*vec3(1.,.74,.45)*2.4*pt*(1.-smoothstep(-.12,.08,ndl))*(1.-cl*.75);}
       else if(type==1){float w=fbm(q*vec3(3.,7.,3.)+vec3(time*.004,0,0),5);float y=q.y*8.+w*1.9;float b=fbm(vec3(q.x*1.4+w,y*1.1,q.z*1.4),6);float f=fbm(vec3(q.x*9.,q.y*34.+w*7.,q.z*9.)+vec3(time*.01,0,0),5);
         alb=mix(vec3(.42,.22,.10),vec3(1.,.80,.52),smoothstep(.25,.72,b));alb=mix(alb,vec3(.95,.62,.34),smoothstep(.5,.8,f)*.6);alb*=.72+.6*f;}
       else if(type==2){float h=fbm(q*3.2+fbm(q*6.,4),6),r=1.-abs(fbm(q*11.,5)*2.-1.);alb=mix(vec3(.30,.47,.60),vec3(.93,.97,1.),smoothstep(.36,.62,h+r*.12));alb=mix(alb,vec3(.18,.27,.36),smoothstep(.93,1.,r)*.7);cl=smoothstep(.5,.8,fbm(q*5.+vec3(time*.003,0,time*.002)+fbm(q*13.,4)*.7,6));alb=mix(alb,vec3(1.),cl*.85);spec=.25*(1.-cl);
         vec3 cg=q*260.,ci=floor(cg);float city=pow(h31(ci),26.)*smoothstep(.45,.1,length(fract(cg)-.5))*smoothstep(.62,.45,h);em=vec3(1.,.6,.25)*city*7.*(1.-lit);}
       else if(type==3){float w=fbm(q*3.+vec3(0,time*.004,0),5);float b=fbm(q*4.+w*2.6,6);alb=mix(vec3(.17,.08,.38),vec3(.93,.52,.86),smoothstep(.33,.72,b));alb=mix(alb,vec3(.55,.80,1.),smoothstep(.62,.82,fbm(q*7.-w*2.,5))*.8);
         vec3 cg=q*300.,ci=floor(cg);float g=step(.72,h31(ci))*smoothstep(.42,.08,length(fract(cg)-.5))*smoothstep(.45,.62,fbm(q*8.+4.,5));em=mix(vec3(1.,.72,.35),vec3(1.,.4,.8),b)*g*4.*(1.-lit*.9);}
       else{float w=fbm(q*vec3(2.,4.,2.)+3.,5);float a=fbm(vec3(q.x*2.+w*2.4,q.y*9.+w*2.4,q.z*2.)+vec3(time*.003,0,0),6);float v=fbm(q*14.+a*3.,5);alb=mix(vec3(.05,.20,.24),vec3(.55,.86,.82),smoothstep(.28,.72,a));alb=mix(alb,vec3(.95,1.,.96),smoothstep(.58,.8,v)*.45);alb*=.65+.7*v;float l=pow(vn(q*18.+time*.9),22.);em=vec3(.6,.9,1.)*l*3.*(1.-lit);}
       vec3 c=alb*sunc*lit*1.55;vec3 H=normalize(sun+vd);c+=sunc*spec*(pow(max(dot(N,H),0.),70.)*1.7+pow(max(dot(N,H),0.),9.)*.10)*lit;
       float rim=pow(1.-mu,3.2);float tw=smoothstep(-.28,.3,ndl);c=mix(c,atm*1.5*tw,clamp(rim*.95+.045,0.,1.)*tw);c+=vec3(1.,.42,.16)*exp(-pow(abs((ndl-.03)/.09),2.))*.055*(1.-cl*.3);
       gl_FragColor=vec4((c+em)*dim,1.);}` }));
    this.planet.position.copy(C); this.planet.renderOrder = -7; this.sky.add(this.planet);
    const shell = new THREE.Mesh(new THREE.SphereGeometry(R * 1.1, 96, 64), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.FrontSide, uniforms: U, vertexShader: 'varying vec3 l;void main(){l=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: 'varying vec3 l;uniform vec3 C,sun,atm;uniform float R,dim;void main(){vec3 d=normalize(C+l);float t=dot(C,d);vec3 q=d*t-C;float b=length(q);if(b<R)discard;float h=(b-R)/R;float a=exp(-h*95.)*1.5+exp(-h*30.)*.28;float s=smoothstep(-.3,.45,dot(q/b,sun));gl_FragColor=vec4(mix(atm,vec3(1.),exp(-h*240.)*.6)*a*s*dim*smoothstep(.1,.06,h),1.);}' }));
    this.shell = shell; shell.position.copy(C); shell.renderOrder = -6; this.sky.add(shell);
    // moon
    const M = V(-2300, 520, 1500); this.moon = new THREE.Mesh(new THREE.SphereGeometry(330, 64, 48), new THREE.ShaderMaterial({ uniforms: { sun: { value: this.sunDir }, c: { value: col('#888') }, dim: this.dim, time: this.time }, vertexShader: 'varying vec3 n;void main(){n=normal;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: `varying vec3 n;uniform vec3 sun,c;uniform float dim;${NOISE}float hh(vec3 q){float h=fbm(q*2.,5);for(int k=0;k<3;k++){float s=3.+float(k)*5.;vec3 i=floor(q*s),f=fract(q*s)-.5;float r=length(f-(vec3(h31(i),h31(i+4.),h31(i+9.))-.5)*.5);float R=.12+.2*h31(i+2.);h+=(smoothstep(R*.6,R,r)-1.)*.22/float(k+1)*step(.35,h31(i+6.))+exp(-pow(abs((r-R)/.05),2.))*.07;}return h;}
       void main(){vec3 N=normalize(n);float h=hh(N);vec3 t=normalize(cross(N,vec3(.1,1.,.2))),b=cross(N,t);float e=.006;vec3 g=t*(hh(N+t*e)-h)+b*(hh(N+b*e)-h);vec3 M=normalize(N-g/e*.10);float l=max(dot(M,sun),0.)*smoothstep(-.05,.25,dot(N,sun));gl_FragColor=vec4(c*(.55+.7*h)*(l*1.7+.012)*dim,1.);}` }));
    this.moon.position.copy(M); this.moon.renderOrder = -7; this.sky.add(this.moon);
    const rg = new THREE.RingGeometry(470, 760, 160, 1); this.ring = new THREE.Mesh(rg, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { c: { value: col('#aaa') }, dim: this.dim }, vertexShader: 'varying vec3 p;void main(){p=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: `varying vec3 p;uniform vec3 c;uniform float dim;${NOISE}void main(){float r=(length(p)-470.)/290.;float d=.25+.75*vn(vec3(r*42.,1.,2.));d*=smoothstep(0.,.06,r)*smoothstep(1.,.85,r)*(1.-smoothstep(.02,.0,abs(r-.62)));gl_FragColor=vec4(c*dim*1.1,d*.62);}` }));
    this.ring.position.copy(M); this.ring.rotation.set(1.25, .3, 0); this.ring.renderOrder = -6; this.sky.add(this.ring);
  }
  buildAsteroids(q) {
    this.rocks = []; const r = rng(21); this.rockMat = new THREE.MeshStandardMaterial({ color: 0x8b93a3, roughness: .95 });
    ['moon_rock_01', 'moon_rock_03', 'moon_rock_05'].forEach((n, k) => {
      const m = this.assets.first(n); if (!m) return; const g = m.geometry.clone(); g.computeBoundingSphere(); const bs = g.boundingSphere; g.translate(-bs.center.x, -bs.center.y, -bs.center.z); g.scale(1 / bs.radius, 1 / bs.radius, 1 / bs.radius);
      const mat = m.material.clone(); mat.color.set(0x9aa3b8); mat.roughness = 1; mat.envMapIntensity = .4; this.rockMats = [...(this.rockMats || []), mat];
      const cnt = q.rocks, im = new THREE.InstancedMesh(g, mat, cnt); im.frustumCulled = false; im.userData.d = [];
      for (let i = 0; i < cnt; i++) im.userData.d.push({ p: V(r(), r(), r()), s: (1.2 + 26 * Math.pow(r(), 5)) * (r() < .5 ? .5 : 1), q: new THREE.Quaternion().random(), a: V(r() - .5, r() - .5, r() - .5).normalize(), w: (r() - .5) * .25 });
      this.rocks.push(im); this.near.add(im);
    });
  }
  buildDust(q) {
    const n = q.dust, g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]); const a = new Float32Array(n * 4).map(() => Math.random()); g.setAttribute('seed', new THREE.InstancedBufferAttribute(a, 4)); g.instanceCount = n;
    this.du = { off: { value: V() }, cam: { value: V() }, vel: { value: V() }, uScale: { value: 1 }, uInside: { value: 0 }, dim: this.dim };
    this.dust = new THREE.Mesh(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: this.du, vertexShader: /* glsl */`attribute vec4 seed;uniform vec3 off,cam,vel;uniform float uScale,uInside;varying vec2 u;varying float a;
      void main(){const float B=130.;vec3 p=mod(seed.xyz*B-off-cam,B)-B*.5+cam;vec3 q=p-vel*(.018+.03*seed.w);vec4 w=modelMatrix*vec4(p,1.);vec4 A=viewMatrix*w,C=modelViewMatrix*vec4(q+vec3(0,.02,0),1.);vec3 d=normalize(C.xyz-A.xyz),s=normalize(cross(d,normalize(A.xyz)));
       float px=.0009*-A.z;vec4 r=mix(A,C,position.x*.5+.5);r.xyz+=s*position.y*max(.012*uScale,px);u=position.xy;float D=length(p-cam);a=(.12+.5*pow(seed.w,5.))*smoothstep(62.,30.,D)*smoothstep(3.,9.,D)*min(1.,.012*uScale/px*2.+.25);
       if(uInside>.5&&abs(w.x)<uInside&&w.y>-.6&&w.y<10.)r=vec4(2.,2.,2.,0.);gl_Position=projectionMatrix*r;}`,
      fragmentShader: 'varying vec2 u;varying float a;uniform float dim;void main(){gl_FragColor=vec4(vec3(.72,.84,1.)*a*(1.-u.x*u.x)*exp(-u.y*u.y*3.),1.);}' })); this.dust.frustumCulled = false; this.dust.renderOrder = 6; this.near.add(this.dust);
  }
  /** The jump: a direction-space tunnel (no geometry to give it away). Streaks and gas lie on nested cylinders around the line of flight. */
  buildWarp() {
    this.wu = { open: { value: 0 }, exit: { value: 0 }, charge: { value: 0 }, run: { value: 0 }, time: this.time };
    this.tunnel = new THREE.Mesh(new THREE.SphereGeometry(3000, 48, 32), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, depthTest: true, side: THREE.BackSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, uniforms: this.wu, vertexShader: 'varying vec3 p;void main(){p=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: `precision highp float;varying vec3 p;uniform float open,exit,charge,run,time;${NOISE}
      float hs(vec2 q){return fract(sin(dot(q,vec2(127.1,311.7)))*43758.5453);}
      // one shell of light streaks: N lanes round the axis, each with stars drawn out along the line of flight
      float streak(float a,float z,float pw,float N,float dens,float len,float sp,float sd,out float hue){
        float u=a*.159154943*N;float id=mod(floor(u),N);float x=fract(u)-.5;float h=hs(vec2(id,sd));hue=hs(vec2(id,sd+4.));float per=9.+16.*hs(vec2(id,sd+2.));
        float q=(z+run*sp*(.75+.5*h))/per+h*17.;float k=floor(q),f=fract(q);float on=step(1.-dens,hs(vec2(id+k*7.3,sd+9.)));float L=len*(.35+.65*hs(vec2(k,id+sd)));
        float body=smoothstep(0.,.03,f)*smoothstep(L,L*.15,f);float w=.09+.16*pow(hs(vec2(id+k,sd+5.)),3.);float aa=pw*N*.159;float W=max(w,aa*.7);float jx=(hs(vec2(k,id+3.))-.5)*.5;
        return on*body*exp(-pow(abs((x-jx)/W),2.)*2.2)*min(1.,w/W)*(.35+1.9*pow(hs(vec2(id+k*3.1,sd+1.)),4.));}
      void main(){vec3 d=normalize(p);float rho=length(d.xy)+1e-4;float th=atan(rho,d.z);float a=atan(d.y,d.x)+3.14159265;float z=d.z/rho;
       vec3 dx=dFdx(d),dy=dFdy(d);float pw=(length(dx)+length(dy))*.5/rho;
       float fwd=smoothstep(-1.2,2.5,z);float far=exp(-max(z,0.)*.055);
       vec3 col=vec3(0.);float h;float amt=mix(charge*charge*.5,1.,open);float len=mix(.05+.5*charge*charge,.8,open);
       float s1=streak(a,z*2.2,pw,90.,.30,len,26.,1.,h);col+=s1*mix(vec3(.55,.75,1.),vec3(1.,.96,.9),h)*1.5;
       float s2=streak(a+.02,z*4.5,pw,170.,.34,len,34.,2.,h);col+=s2*mix(vec3(.35,.6,1.),vec3(.85,.9,1.),h)*1.0;
       float s3=streak(a+.05,z*9.,pw,300.,.36,len,40.,3.,h);col+=s3*mix(vec3(.45,.4,1.),vec3(.6,.85,1.),h)*.7;
       col*=amt*(.25+.75*fwd)*(.25+.75*far);
       if(open>.001){vec2 c=vec2(cos(a),sin(a));float zz=clamp(z,-6.,14.);float tw=zz*.10+run*.10;mat2 R=mat2(cos(tw),-sin(tw),sin(tw),cos(tw));vec2 cr=R*c;
        float w1=fbm(vec3(cr*1.5,zz*.42+run*1.7),5);float g1=fbm(vec3(cr*2.6+w1*1.4,zz*.75+run*3.1),5);float g2=fbm(vec3(cr*6.5,zz*1.5+run*5.5+w1*2.),4);
        float fil=pow(1.-abs(g1*2.-1.),7.);float gas=smoothstep(.36,.86,g1)*(.35+.9*g2);
        vec3 deep=vec3(.010,.018,.060),blue=vec3(.05,.20,.62),cy=vec3(.30,.72,1.),vi=vec3(.30,.14,.70);
        vec3 wall=deep+mix(vi,blue,smoothstep(.3,.62,w1))*gas*.75+cy*fil*(.10+.42*g2)+vec3(.9,.95,1.)*pow(g2*fil,2.5)*1.3;
        float depthFog=smoothstep(3.5,11.,z);wall=mix(wall,vec3(.16,.38,.85),depthFog*.55);wall*=mix(.32,1.,fwd)*(1.+.12*sin(run*4.+z*.6));
        // the far light: soft, off-white, with a faint breathing halo – never a disc
        float core=exp(-th*th*260.)*2.6+exp(-th*15.)*1.25+exp(-th*4.2)*.24;float rays=.75+.5*vn(vec3(c*5.,run*1.2));vec3 lum=mix(vec3(.45,.72,1.),vec3(1.,.985,.96),exp(-th*18.))*core*rays;
        col=col+(wall+lum)*open;}
       float R0=open*3.7-.02,edge=smoothstep(R0,R0-.5,th)*step(.001,open);float hole=exit*3.7;float cut=smoothstep(hole-.02,hole+.30+.25*exit,th);
       float rimI=exp(-pow(abs((th-R0)/.13),2.))*(1.-smoothstep(.75,1.,open))*step(.001,open),rimO=exp(-pow(abs((th-hole-.12)/.12),2.))*smoothstep(0.,.05,exit)*(1.-smoothstep(.6,1.,exit));
       float al=edge*cut;float lead=(1.-edge)*cut;vec3 pre=col*(al+lead*step(open,.999)*(1.-step(.001,exit)));
       pre+=vec3(.45,.7,1.)*(rimI*1.6+rimO*1.5);gl_FragColor=vec4(pre,al);}` }));
    this.tunnel.renderOrder = -5; this.tunnel.frustumCulled = false; this.tunnel.visible = false;
  }
  set(i) { // configure a destination and bake its sky
    this.index = i; const w = WORLDS[i], b = this.bakeMat.uniforms; b.a.value.set(w.neb[0]); b.b.value.set(w.neb[1]); b.c.value.set(w.neb[2]); b.seed.value = 3.1 + i * 7.7;
    this.pu.type.value = w.type; this.pu.atm.value.set(w.atm); this.pu.sunc.value.set(w.sun); this.sun.material.uniforms.c.value.set(w.sun); this.moon.material.uniforms.c.value.set(w.moon); this.ring.visible = w.type === 1 || w.type === 3 || w.type === 4; this.ring.material.uniforms.c.value.set(w.moon);
    const tone = this.renderer.toneMapping; this.renderer.toneMapping = THREE.NoToneMapping; this.bakeCam.update(this.renderer, this.bakeScene); this.renderer.toneMapping = tone; this.world = w; this.planetTint = [col('#9fc6ff'), col('#ffb570'), col('#cfe8ff'), col('#c58aff'), col('#7fded0')][w.type];
    this.envDirty = true;
  }
  /** Reflection environment for the lacquered hull: nebula + planet-shine + sun + long softboxes. */
  buildEnv(pmrem) {
    const s = new THREE.Scene(), add = (g, c, i, p, look) => { const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: col(c).multiplyScalar(i), side: THREE.DoubleSide })); m.position.copy(p); if (look !== false) m.lookAt(0, 0, 0); s.add(m); return m; };
    const dm = new THREE.Mesh(new THREE.SphereGeometry(90, 32, 24), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, uniforms: { t: { value: this.cube.texture } }, vertexShader: this.dome.material.vertexShader, fragmentShader: 'varying vec3 d;uniform samplerCube t;void main(){gl_FragColor=vec4(textureCube(t,d).rgb*2.2+vec3(.006,.008,.014),1.);}' })); s.add(dm);
    const pc = this.planetTint, pp = this.planetPos.clone().normalize(), pl = new THREE.Mesh(new THREE.SphereGeometry(55, 48, 32), new THREE.ShaderMaterial({ uniforms: { c: { value: pc }, s: { value: this.sunDir } }, vertexShader: 'varying vec3 n;void main(){n=normal;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: `varying vec3 n;uniform vec3 c,s;${NOISE}void main(){float l=smoothstep(-.2,.6,dot(n,s));gl_FragColor=vec4(c*l*(.5+1.5*fbm(n*7.,4))*1.5,1.);}` })); pl.position.copy(pp.multiplyScalar(63)); s.add(pl);
    add(new THREE.CircleGeometry(5, 32), this.world.sun, 26, this.sunDir.clone().multiplyScalar(80)); add(new THREE.PlaneGeometry(4, 70), '#cfdcff', 2.4, V(-60, 34, 5)); add(new THREE.PlaneGeometry(3, 60), '#ffd9a8', 2.2, V(62, 22, -8)); add(new THREE.PlaneGeometry(70, 5), '#bcd0ff', 1.1, V(0, 70, 0)); add(new THREE.PlaneGeometry(26, 6), '#ffc87a', 1.6, V(0, 10, 75));
    const t = pmrem.fromScene(s, 0, .1, 200).texture; s.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); }); this.envDirty = false; return t;
  }
  update(dt, sim, camPos, inside, scale) {
    this.time.value += dt; this.pu.spin.value += dt * .0035; const W = this.wu; W.open.value = sim.wOpen || 0; W.exit.value = sim.wExit || 0; W.charge.value = sim.charge || 0; W.run.value += dt * (.12 + 1.1 * (sim.charge || 0) ** 2 + 1.5 * sim.warp); if (!sim.warp && !sim.charge) W.run.value = 0; this.tunnel.visible = (sim.charge || 0) > .01 || W.open.value > .001 && W.exit.value < .999; this.dust.visible = sim.warp < .5; /* inside the tunnel the worlds outside must not cut through its walls */ this.planet.material.depthWrite = this.moon.material.depthWrite = !this.tunnel.visible;
    const u = this.du, w = 130, m = v => ((v % w) + w) % w; u.off.value.set(m(sim.pos.x), m(sim.pos.y), m(sim.pos.z)); u.vel.value.set(0, 0, sim.speed).applyQuaternion(sim.quat); u.uScale.value = scale; u.uInside.value = inside;
    // asteroid belt, wrapped around the train and pushed clear of its line
    const Q = this._q ??= new THREE.Quaternion(), S = this._s ??= V(), P = this._p ??= V(), mm = this._m ??= new THREE.Matrix4(), iq = this._iq ??= new THREE.Quaternion(), X = 1100, Y = 420, Z = 1100, wr = (v, r) => ((v % r) + r) % r - r / 2, st = this.stationPose; this._w ??= V(); iq.copy(sim.quat).invert();
    for (const im of this.rocks) { const D = im.userData.d; for (let i = 0; i < D.length; i++) { const d = D[i]; P.set(wr(d.p.x * X - sim.pos.x, X), wr(d.p.y * Y - sim.pos.y, Y), wr(d.p.z * Z - sim.pos.z, Z));
      const e = Math.max(Math.abs(P.x) / (X / 2), Math.abs(P.z) / (Z / 2), Math.abs(P.y) / (Y / 2)), fade = smooth((1 - e) * 7); P.applyQuaternion(iq); const l = Math.hypot(P.x, P.y), keep = 34 + d.s * 1.3 + (P.z < 0 ? -P.z * .12 : 0); if (l < keep * 2) { const k = (keep + l * .5) / Math.max(l, .01); P.x *= k; P.y *= k; } P.applyQuaternion(sim.quat);
      Q.setFromAxisAngle(d.a, d.w * this.time.value).multiply(d.q); let kp = 1; if (st) { this._w.copy(P).sub(st.rel); const lz = clamp(this._w.dot(st.axis), -900, 460); const dd = Math.sqrt(Math.max(0, this._w.lengthSq() - this._w.dot(st.axis) ** 2 + (this._w.dot(st.axis) - lz) ** 2)); kp = smooth((dd - 170) / 90); } S.setScalar(d.s * fade * kp * (1 - smooth(sim.warp)) + 1e-4); mm.compose(P, Q, S); im.setMatrixAt(i, mm); } im.instanceMatrix.needsUpdate = true; }
  }
}
