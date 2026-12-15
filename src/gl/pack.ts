import * as THREE from 'three';
import { hex, projectLook } from '../theme';
import { pose, type Pose } from './card';
import { makeCanvas, PACK_H, PACK_W, paintPack } from './face';
import { NOISE } from './glsl';

export const PW = 1.16;
export const PH = 1.78;
/** where the tear runs, in v */
export const TEAR_V = 0.9;

const VERT = /* glsl */ `
uniform vec3 uLight;
uniform float uTear,uDir,uPart,uFly,uTime,uPress;
varying vec2 vUv;
varying vec3 vView,vLight,vN;
const float PW=${PW.toFixed(3)};const float PH=${PH.toFixed(3)};
float bulge(vec2 uv){
  float cy=smoothstep(.07,.24,uv.y)*smoothstep(.93,.76,uv.y);
  float cx=pow(max(sin(3.14159*uv.x),0.),.55);
  float seam=exp(-abs(min(uv.y,1.-uv.y)-.092)*31.);
  float pinch=sin(uv.x*63.+uv.y*15.)+.47*sin(uv.x*117.-uv.y*11.);
  return cx*(cy*(.085-uPress*.03)+seam*pinch*.009);
}
void main(){
  vUv=uv;
  vec3 p=position;
  p.z+=bulge(uv);
  float e=.012;
  vec3 n=normalize(vec3(-(bulge(uv+vec2(e,0.))-bulge(uv-vec2(e,0.)))/(2.*e*PW),-(bulge(uv+vec2(0.,e))-bulge(uv-vec2(0.,e)))/(2.*e*PH),1.));
  if(uPart>.5){
    // the torn tab hinges up at the tear front, curling a little toward its end
    float xn=uDir>0.?uv.x:1.-uv.x;
    float front=uTear*1.12;
    float d=max(front-xn,0.)*PW;
    if(d>0.){
      float base=(${TEAR_V.toFixed(3)}-.5)*PH;
      float px=uDir>0.?-PW*.5+front*PW:PW*.5-front*PW;
      float th=-uDir*(min(uTear*.7,.3)+d*.22);
      vec2 rel=vec2(p.x-px,p.y-base);
      float c=cos(th),s=sin(th);
      p.xy=vec2(px,base)+vec2(rel.x*c-rel.y*s,rel.x*s+rel.y*c);
      // A tight bend near the pull relaxes into a wave in the free strip.
      float curl=d*6.2-uFly*4.;
      float lift=smoothstep(0.,.18,d);
      p.z+=d*.21+.062*lift*sin(curl);
      p.y+=.035*lift*(1.-cos(curl));
      n=normalize(n+vec3(uDir*(.21+.38*lift*cos(curl)),.2*lift,0.));
    }
    // and then it is gone
    float fl=uFly;
    vec3 c=vec3(uDir*PW*.2,PH*.42,0.);
    vec3 q=p-c;
    float a=fl*2.6*uDir;float cs=cos(a),sn=sin(a);
    q=vec3(q.x*cs-q.y*sn,q.x*sn+q.y*cs,q.z);
    p=c+q+vec3(uDir*1.1,1.5,.9)*fl*fl;
  }
  if(uPart<.5 && uTear>0.){
    float along=uDir>0.?uv.x:1.-uv.x;
    float pull=exp(-abs(along-uTear*1.12)*14.-abs(uv.y-.9)*24.)*smoothstep(0.,.08,uTear);
    p.y+=pull*.028;
    p.z+=pull*.044;
    n=normalize(n+vec3(-uDir*.27,-.5,0.)*pull);
  }
  vec4 wp=modelMatrix*vec4(p,1.);
  mat3 m=mat3(modelMatrix);
  vView=(cameraPosition-wp.xyz)*m;
  vLight=uLight*m;
  vN=n;
  gl_Position=projectionMatrix*viewMatrix*wp;
}`;

const FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uLabel;
uniform vec3 uC0,uC1,uC2;
uniform float uSigil,uTear,uDir,uPart,uTime,uFade,uGlow,uFly,uDimmed;
varying vec2 vUv;
varying vec3 vView,vLight,vN;
${NOISE}
const float TEAR=${TEAR_V.toFixed(3)};
void main(){
  vec2 uv=vUv;
  // pinked top and bottom, like every pack he has ever opened
  float zig=abs(fract(uv.x*23.)-.5)*.016;
  float edge=min(min(uv.y-zig,1.-zig-uv.y),min(uv.x,1.-uv.x)*.65);
  float aa=fwidth(edge)+1e-5;
  float alpha=smoothstep(0.,aa*1.5,edge);
  float jag=(vn(vec2(uv.x*34.,3.))-.5)*.02+(vn(vec2(uv.x*110.,7.))-.5)*.008;
  float ty=TEAR+jag;
  float xn=uDir>0.?uv.x:1.-uv.x;
  bool torn=xn<uTear*1.12;
  if(uPart<.5){if(uv.y>ty&&torn)discard;}
  else{if(uv.y<=ty||!torn)discard;}
  if(alpha<.003)discard;

  vec3 V=normalize(vView);vec3 L=normalize(vLight);vec3 N=normalize(vN);
  bool front=gl_FrontFacing;
  if(!front){N=-N;}
  // foil is never flat: fine crinkles, and ridges where it is sealed
  vec2 wr=vec2(vn(uv*vec2(9.,13.)+3.),vn(uv*vec2(9.,13.)+11.))-.5;
  float border=min(uv.x,1.-uv.x);
  float fold=exp(-border*15.)+.48*exp(-abs(min(uv.y,1.-uv.y)-.074)*30.);
  float pleat=vn(uv*vec2(73.,8.)+wr*.65)-.5;
  N=normalize(N+vec3(wr*.13+fold*vec2(pleat*1.9,wr.y),0.));
  float crimp=smoothstep(.925,.94,uv.y)+smoothstep(.075,.06,uv.y);
  N=normalize(N+vec3(sin(uv.x*260.)*.3*crimp,0.,0.));
  vec3 H=normalize(L+V);
  float nl=max(dot(N,L),0.);float nh=max(dot(N,H),0.);
  float ang=dot(V.xy,vec2(.8,.6))+N.x*.5+N.y*.3;

  vec3 col;
  if(front){
    vec2 c=(uv-vec2(.5,.565))*vec2(1.,1.535);float r=length(c);
    // the project's pattern, pressed faintly into the foil
    float pat;
    if(uSigil<.5){pat=smoothstep(.035,0.,abs(fract(r*6.)-.5)-.46);}
    else if(uSigil<1.5){float w=uv.y*9.+sin(uv.x*7.+uv.y*3.)*.7;pat=smoothstep(.06,0.,abs(fract(w)-.5)-.44);}
    else{pat=0.;}
    vec3 base=mix(uC0,uC1,smoothstep(1.1,.0,r)*.75);
    base*=.75+.35*smoothstep(.9,.1,r);
    // holographic sheen: colour comes from the viewing angle, not a printed rainbow
    vec3 holo=spectrum(ang*1.1+uv.y*.35+r*.4);
    float sheen=smoothstep(.32,0.,abs(fract((uv.x*.8+uv.y)*.42+ang*.7)-.5));
    float stripe=uv.x*.83+uv.y*.46+ang*.54+wr.y*.025;
    float reflection=pow(.5+.5*cos(stripe*14.),9.);
    float gloss=reflection*.17+pow(nh,55.)*.38;
    col=base*(.53+.33*nl)+pat*uC2*.065;
    col+=holo*sheen*.067+vec3(.7,.94,1.)*gloss;
    vec3 lab=texture2D(uLabel,uv).rgb;
    col*=1.-.81*lab.b;
    float band=.5+.5*sin(stripe*16.);
    vec3 metal=mix(mix(uC2,vec3(.96,.62,.29),.63),vec3(1.,.94,.71),band);
    metal+=gloss*.75+pow(band,9.)*.23;
    col=mix(col,metal,lab.r);
    col=mix(col,vec3(1.,.97,.86),lab.g);
    float rib=.5+.5*cos(uv.x*364.);
    col=mix(col,base*(.55+rib*.6)+rib*metal*.34+gloss,crimp);
    col+=metal*(.55*exp(-border*130.)+.4*exp(-abs(min(uv.y,1.-uv.y)-.068)*450.));
    col+=(h21(floor(uv*vec2(680.,1050.)))-.5)*.052;
  }else{
    // inside of the wrapper: bare silver
    col=vec3(.62,.64,.68)*(.35+.6*nl)+pow(nh,20.)*.6;
  }
  // torn edge shows white, and the cards inside light it
  float te=smoothstep(.014,0.,abs(uv.y-ty))*step(.001,uTear)*(torn?1.:0.);
  col=mix(col,vec3(.95,.93,.9),te*.7);
  if(uPart<.5)col+=vec3(1.,.9,.7)*exp(-max(ty-uv.y,0.)*26.)*uGlow*.7;
  col*=1.-uDimmed*.55;
  gl_FragColor=vec4(col,alpha*uFade);
}`;

const geometry = new THREE.PlaneGeometry(PW, PH, 84, 64);

/** A sealed foil pack: a body and the strip he tears off it. */
export class PackView {
  readonly group = new THREE.Group();
  private body: THREE.Mesh;
  private strip: THREE.Mesh;
  private mats: THREE.ShaderMaterial[] = [];
  private canvas = makeCanvas(PACK_W, PACK_H);
  private tex: THREE.CanvasTexture;
  p: Pose = pose();
  tiltX = 0;
  tiltY = 0;
  tear = 0;
  dir = 1;
  fly = 0;
  glow = 0;
  fade = 1;
  press = 0;
  dimmed = 0;

  constructor(renderer: THREE.WebGLRenderer, light: THREE.Vector3, readonly project: string) {
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.NoColorSpace;
    this.tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const look = projectLook(project);
    const make = (part: number) => {
      const m = new THREE.ShaderMaterial({
        vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide, transparent: true, depthTest: false, depthWrite: false,
        uniforms: {
          uLabel: { value: this.tex }, uLight: { value: light },
          uC0: { value: new THREE.Vector3(...hex(look.foil[0])) }, uC1: { value: new THREE.Vector3(...hex(look.foil[1])) }, uC2: { value: new THREE.Vector3(...hex(look.foil[2])) },
          uSigil: { value: look.sigil }, uTear: { value: 0 }, uDir: { value: 1 }, uPart: { value: part }, uTime: { value: 0 },
          uFade: { value: 1 }, uGlow: { value: 0 }, uFly: { value: 0 }, uPress: { value: 0 }, uDimmed: { value: 0 },
        },
      });
      this.mats.push(m);
      return new THREE.Mesh(geometry, m);
    };
    this.body = make(0);
    this.strip = make(1);
    this.body.frustumCulled = this.strip.frustumCulled = false;
    this.group.add(this.body, this.strip);
    this.group.visible = false;
  }

  label(name: string, count: number, sample: boolean) {
    paintPack(this.canvas, name, projectLook(this.project).sigil, count, sample);
    this.tex.needsUpdate = true;
  }

  reset() {
    this.tear = this.fly = this.glow = this.press = this.dimmed = 0;
    this.fade = 1;
    this.tiltX = this.tiltY = 0;
  }

  setOrder(order: number) {
    this.body.renderOrder = order;
    this.strip.renderOrder = order + 1;
  }

  update(time: number) {
    const { p, group } = this;
    group.position.set(p.x, p.y, p.z);
    group.scale.setScalar(p.s);
    group.rotation.set(p.rx + this.tiltX, p.ry + this.tiltY, p.rz, 'ZYX');
    for (const m of this.mats) {
      const u = m.uniforms;
      u.uTime.value = time; u.uTear.value = this.tear; u.uDir.value = this.dir; u.uFly.value = this.fly;
      u.uGlow.value = this.glow; u.uFade.value = this.fade; u.uPress.value = this.press; u.uDimmed.value = this.dimmed;
    }
    this.strip.visible = this.tear > 0 && this.fly < 1;
  }
}
