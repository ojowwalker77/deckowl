import * as THREE from 'three';
import { NOISE } from './glsl';

// Everything behind the cards: the cave dark, the light a reveal throws,
// and the daybreak that comes when every decision is sent.
const FRAG = /* glsl */ `
precision highp float;
uniform vec2 uRes,uCenter;
uniform float uTime,uScale,uRays,uRing,uFlash,uDawn,uDim,uPool;
uniform vec3 uMood,uRayColor;
${NOISE}
float ridgeB(float x,float s,float f){return n1(x*f+s)*.6+n1(x*f*2.3+s*1.7)*.28+n1(x*f*5.9+s*.3)*.12;}
void main(){
  vec2 frag=gl_FragCoord.xy;
  vec2 uv=frag/uRes;
  float asp=uRes.x/uRes.y;
  vec2 p=(frag-uCenter)/uScale;          // card-sized units around the card
  float r=length(p);float a=atan(p.y,p.x);

  // warm dark, never navy
  vec3 col=mix(vec3(.045,.03,.038),vec3(.018,.014,.022),uv.y);
  float haze=fbm(vec2(uv.x*asp*1.6,uv.y*1.6)+vec2(uTime*.012,-uTime*.008));
  col+=uMood*haze*haze*.08;
  // rock glints, far away
  vec2 g=frag/uRes.y*46.;vec2 gi=floor(g);float gh=h21(gi);
  float glint=smoothstep(.09,0.,length(fract(g)-.5-(h22(gi)-.5)*.6))*step(.93,gh);
  col+=mix(uMood,vec3(1.),.5)*glint*(.25+.25*sin(uTime*1.4+gh*60.))*(.4+haze);
  // light pooled behind whatever he is holding
  col+=uMood*exp(-r*r*.5)*.2*uPool;

  // reveal light
  if(uRays>.001){
    float n=fbm2(vec2(a*3.,uTime*.25));
    float rays=pow(.5+.5*sin(a*11.+n*5.+uTime*.5),3.)*.75+pow(.5+.5*sin(a*23.-uTime*.35),5.)*.5;
    col+=uRayColor*rays*exp(-r*.55)*uRays*.9;
    col+=uRayColor*exp(-r*r*.9)*uRays*.5;
  }
  if(uRing>.001&&uRing<.999){
    float rr=uRing*3.2;
    col+=uRayColor*smoothstep(.22,0.,abs(r-rr))*(1.-uRing)*(1.-uRing)*1.4;
  }

  // daybreak
  if(uDawn>.001){
    float d=uDawn;
    vec2 q=vec2((uv.x-.5)*asp,uv.y);
    float sunY=mix(.02,.34,smoothstep(0.,1.,d));
    vec3 hi=mix(vec3(.07,.05,.11),vec3(.2,.36,.5),d);
    vec3 lo=mix(vec3(.3,.08,.06),vec3(1.,.62,.3),d);
    vec3 sky=mix(lo,hi,smoothstep(sunY-.1,sunY+.75,q.y));
    float sd=length(q-vec2(0.,sunY));
    sky+=vec3(1.,.78,.45)*exp(-sd*3.2)*.8*d;
    float sa=atan(q.y-sunY,q.x);
    sky+=vec3(1.,.8,.5)*pow(.5+.5*sin(sa*16.+uTime*.2),4.)*exp(-sd*1.8)*.22*d;
    sky=mix(sky,vec3(1.,.96,.82),smoothstep(.006,-.006,sd-.085));
    float cl=fbm2(vec2(q.x*2.+uTime*.01,q.y*10.));
    sky=mix(sky,mix(lo,vec3(1.,.85,.7),.6),smoothstep(.55,.8,cl)*.35*smoothstep(sunY,sunY+.5,q.y));
    float r1=.13+ridgeB(q.x,3.,2.2)*.13;
    sky=mix(sky,mix(vec3(.16,.07,.1),lo,.35),smoothstep(.003,-.003,q.y-r1));
    float r2=.05+ridgeB(q.x+5.,9.,3.3)*.1;
    sky=mix(sky,vec3(.07,.035,.05),smoothstep(.003,-.003,q.y-r2));
    col=mix(col,sky,smoothstep(0.,.55,d));
  }

  col*=1.-uDim*.6;
  col+=uFlash*vec3(1.,.93,.78);
  vec2 vv=uv-.5;col*=1.-dot(vv,vv)*.8;
  col+=(h21(frag+fract(uTime)*91.)-.5)*.012;   // kills banding
  gl_FragColor=vec4(col,1.);
}`;

export class Backdrop {
  readonly mesh: THREE.Mesh;
  readonly u: Record<string, THREE.IUniform>;
  constructor() {
    this.u = {
      uRes: { value: new THREE.Vector2(1, 1) }, uCenter: { value: new THREE.Vector2() },
      uTime: { value: 0 }, uScale: { value: 300 },
      uRays: { value: 0 }, uRing: { value: 0 }, uFlash: { value: 0 }, uDawn: { value: 0 }, uDim: { value: 0 }, uPool: { value: 1 },
      uMood: { value: new THREE.Vector3(0.75, 0.36, 0.22) }, uRayColor: { value: new THREE.Vector3(1, 0.9, 0.7) },
    };
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.mesh = new THREE.Mesh(
      geo,
      new THREE.ShaderMaterial({
        vertexShader: 'void main(){gl_Position=vec4(position.xy,0.,1.);}',
        fragmentShader: FRAG,
        uniforms: this.u,
        depthTest: false,
        depthWrite: false,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -100;
  }
}
