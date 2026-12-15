import * as THREE from 'three';

// One pool of additive point sprites, simulated in the vertex shader:
// each spark knows where and when it was born and how fast it left.
const MAX = 1400;

const VERT = /* glsl */ `
attribute vec3 aVel;
attribute vec4 aLife;   // birth, lifetime, size, drag
attribute vec3 aColor;
uniform float uTime,uPx;
varying vec3 vColor;
varying float vAge;
varying vec2 vAxis;
void main(){
  float t=uTime-aLife.x;
  if(t<0.||t>aLife.y){
    gl_Position=vec4(2.,2.,2.,1.);
    gl_PointSize=1.;
    return;
  }
  float age=t/aLife.y;
  vAge=age;
  vColor=aColor;
  float k=max(.001,aLife.w);
  vec2 velocity=aVel.xy*exp(-k*t)-vec2(0.,1.1*t)*step(.5,k);
  vAxis=length(velocity)>.001?normalize(velocity):vec2(1.,0.);
  vec3 pos=position+aVel*(1.-exp(-k*t))/k+vec3(0.,-.55*t*t,0.)*step(.5,k);
  vec4 mv=modelViewMatrix*vec4(pos,1.);
  gl_Position=projectionMatrix*mv;
  float alive=step(0.,t)*step(age,1.);
  gl_PointSize=aLife.z*uPx*(1.-age*.6)*alive/max(-mv.z,.1);
}`;
const FRAG = /* glsl */ `
precision mediump float;
varying vec3 vColor;varying float vAge;
varying vec2 vAxis;
void main(){
  if(vAge<0.||vAge>1.)discard;
  vec2 p=gl_PointCoord-.5;float d=length(p);
  vec2 axis=vec2(dot(vAxis,p),dot(vec2(-vAxis.y,vAxis.x),p));
  float trail=length(axis*vec2(1.,mix(4.,1.,smoothstep(0.,.5,vAge))));
  float core=1.-smoothstep(.0,.29,trail);
  float halo=exp(-d*d*17.)*.22;
  float twinkle=pow(.5+.5*cos(vAge*15.+vAxis.x*7.),3.);
  float arms=exp(-min(abs(axis.x),abs(axis.y))*42.)*(1.-smoothstep(.06,.5,d));
  float a=(core+halo+arms*twinkle*.85)*(1.-smoothstep(.22,1.,vAge));
  gl_FragColor=vec4(mix(vColor,vec3(1.),core*.52)*a,a);
}`;

export class Particles {
  readonly points: THREE.Points;
  private pos = new Float32Array(MAX * 3);
  private vel = new Float32Array(MAX * 3);
  private life = new Float32Array(MAX * 4).fill(-100);
  private col = new Float32Array(MAX * 3);
  private next = 0;
  private geo = new THREE.BufferGeometry();
  private mat: THREE.ShaderMaterial;
  time = 0;

  constructor() {
    for (let i = 0; i < MAX; i++) this.life[i * 4 + 1] = 1;
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aVel', new THREE.BufferAttribute(this.vel, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aLife', new THREE.BufferAttribute(this.life, 4).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { uTime: { value: 0 }, uPx: { value: 1 } },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 900;
  }

  setPixelScale(px: number) {
    this.mat.uniforms.uPx.value = px;
  }
  update(time: number) {
    this.time = time;
    this.mat.uniforms.uTime.value = time;
  }

  emit(o: {
    x: number; y: number; z?: number; vx: number; vy: number; vz?: number;
    life: number; size: number; color: [number, number, number]; drag?: number; delay?: number;
  }) {
    const i = this.next;
    this.next = (this.next + 1) % MAX;
    this.pos.set([o.x, o.y, o.z ?? 0.05], i * 3);
    this.vel.set([o.vx, o.vy, o.vz ?? 0], i * 3);
    this.life.set([this.time + (o.delay ?? 0), o.life, o.size, o.drag ?? 2.2], i * 4);
    this.col.set(o.color, i * 3);
    for (const n of ['position', 'aVel', 'aLife', 'aColor']) (this.geo.getAttribute(n) as THREE.BufferAttribute).needsUpdate = true;
  }

  /** Sparks thrown outward from a point. */
  burst(x: number, y: number, n: number, color: [number, number, number], o: { speed?: number; life?: number; size?: number; white?: number; up?: number; spread?: number } = {}) {
    const speed = o.speed ?? 3, life = o.life ?? 1, size = o.size ?? 0.09;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.25 + Math.random() * 0.75);
      const white = Math.random() < (o.white ?? 0.15);
      const sp = o.spread ?? 0.35;
      this.emit({
        x: x + Math.cos(a) * sp * Math.random(), y: y + Math.sin(a) * sp * 1.4 * Math.random(),
        vx: Math.cos(a) * v, vy: Math.sin(a) * v + (o.up ?? 0), vz: (Math.random() - 0.3) * 1.5,
        life: life * (0.5 + Math.random() * 0.7), size: size * (0.5 + Math.random()),
        color: white ? [1, 0.97, 0.9] : color, delay: Math.random() * 0.08,
      });
    }
  }
}
