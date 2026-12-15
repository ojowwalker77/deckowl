import * as THREE from 'three';
import { hex, sceneFor, seedFor, TIER } from '../theme';
import type { PR } from '../core/types';
import { FACE_H, FACE_W, GEM, makeCanvas, paintFace, WIN } from './face';
import { NOISE, SCENE, STONE } from './glsl';

import castUrl from './cast.webp';

// Shared by the live cards and the binder. Rows are ordered top to bottom.
const cast = new THREE.TextureLoader().load(castUrl);
const portraits = [
  'speed', 'security', 'fix', 'cleanup',
  'resources', 'tests', 'agents', 'access',
  'control', 'clarity', 'docs', 'polish',
  'gestures', 'joy', 'motion',
];

export const CARD_W = 1;
export const CARD_H = 1.4;

const VERT = /* glsl */ `
uniform vec3 uLight;
varying vec2 vUv;
varying vec4 vSurface;
varying vec3 vView;
varying vec3 vLight;
void main(){
  vUv=position.xy/vec2(1.,1.4)+.5;
  vSurface=vec4(normal,position.z/.013);
  vec4 wp=modelMatrix*vec4(position,1.);
  mat3 m=mat3(modelMatrix);
  vView=(cameraPosition-wp.xyz)*m;   // into the card's own frame
  vLight=uLight*m;
  gl_Position=projectionMatrix*viewMatrix*wp;
}`;

const FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uFace,uMask,uBack,uCast;
uniform vec2 uCell;
uniform float uTier,uSeed,uKind,uTime,uFoil,uBurn,uHint,uFlash,uFade,uTintAmt,uSweep;
uniform vec3 uSkyA,uSkyB,uGlow,uInk,uMetal,uAccent,uHintColor,uTint,uEdgeColor;
uniform float uEdge;
uniform vec4 uWin;
uniform vec3 uGem;
varying vec2 vUv;
varying vec4 vSurface;
varying vec3 vView;
varying vec3 vLight;
const float ASP=1.4;
${NOISE}
${SCENE}
${STONE}
float rrect(vec2 p,vec2 b,float r){vec2 d=abs(p)-b+r;return length(max(d,0.))+min(max(d.x,d.y),0.)-r;}
float edgeDist(vec2 p){return rrect(p,vec2(.5,.7),.052);}
float glints(vec2 p,float density,float t,float ang){
  vec2 g=p*density;vec2 i=floor(g);vec2 f=fract(g)-.5;float h=h21(i);
  vec2 q=f-(h22(i)-.5)*.6;float d=length(q);
  float tw=pow(.5+.5*sin(t*2.4+h*60.+ang*38.),6.);
  float star=smoothstep(.13,0.,d)+(smoothstep(.025,0.,abs(q.x))+smoothstep(.025,0.,abs(q.y)))*smoothstep(.42,0.,d)*.6;
  return star*tw*step(.88,h);
}

void main(){
  bool front=vSurface.z>.5;
  bool wall=abs(vSurface.z)<.5;
  vec2 uv=vUv;
  vec3 V=normalize(vView);
  vec3 L=normalize(vLight);
  if(!front&&!wall){uv.x=1.-uv.x;V=vec3(-V.x,V.y,-V.z);L=vec3(-L.x,L.y,-L.z);}
  vec2 pc=(uv-.5)*vec2(1.,ASP);
  float dE=edgeDist(pc);
  float aa=fwidth(dE)*1.2+1e-5;
  float alpha=wall?1.:smoothstep(aa,-aa,dE);
  if(alpha<.003)discard;

  // the slab's edge is rounded over, so it catches light as the card turns
  vec2 e=vec2(.004,0.);
  vec2 grad=vec2(edgeDist(pc+e.xy)-edgeDist(pc-e.xy),edgeDist(pc+e.yx)-edgeDist(pc-e.yx))/(2.*e.x);
  float bev=smoothstep(-.028,0.,dE);
  vec3 N=normalize(vec3(grad*bev*1.5,1.));
  vec3 H=normalize(L+V);
  float nl=max(dot(N,L),0.);
  float nh=max(dot(N,H),0.);
  float ang=dot(V.xy,vec2(.8,.6));

  vec3 col;
  if(wall){
    // Two polished rails enclose a darker mineral seam.
    float z=abs(vSurface.w);
    float shine=max(dot(vSurface.xyz,H),0.);
    float rail=smoothstep(.35,.64,z);
    vec3 alloy=mix(vec3(.82,.61,.35),uMetal,.48);
    col=alloy*(.22+.48*rail+.32*max(dot(vSurface.xyz,L),0.));
    col+=pow(shine,12.)*(.2+.65*rail)+uHintColor*uHint*.18;
  }else if(front){
    vec4 face=texture2D(uFace,uv);
    vec3 mk=texture2D(uMask,uv).rgb;
    float gloss;vec3 em;
    vec3 base=stone(uv,uTier,uSeed,uTime,gloss,em);
    float inWin=mk.g;
    vec2 pv=V.xy/max(V.z,.4);
    if(inWin>.01){
      vec2 wuv=(uv-uWin.xy)/(uWin.zw-uWin.xy);
      vec2 frame=wuv;
      wuv-=pv*vec2(.14,.19);
      vec3 sc=scene(wuv,pv,uSeed,uKind,uTier,uTime,uSkyA,uSkyB,uGlow,uInk);
      // The portrait sits just behind the glass, in front of the distant landscape.
      vec2 art=(frame-vec2(.5,.5))*vec2(.97,.79)+vec2(.5,.55)-clamp(pv,-.6,.6)*.04;
      vec4 hero=texture2D(uCast,(uCell+clamp(art,.013,.987))*.25);
      float rim=smoothstep(.0,.075,min(frame.x,1.-frame.x));
      sc=mix(sc*.83,hero.rgb,smoothstep(.16,.94,hero.a)*rim);
      sc*=.66+.34*smoothstep(0.,.22,frame.y);
      base=mix(base,sc,inWin);gloss*=1.-inWin;em*=1.-inWin;
    }
    float spec=pow(nh,mix(14.,110.,gloss))*gloss;
    col=base*mix(.62+.5*nl,1.,inWin)+spec*vec3(1.,.96,.9)*.7+em;
    // glass over the window: one soft streak that slides with the tilt
    float glass=smoothstep(.16,0.,abs(fract((pc.x+pc.y*.55)*.6+ang*1.6)-.5))*inWin;
    col+=glass*.07;

    // foil: nothing on the lower tiers, sun-foil on the best
    float f=uFoil;
    vec2 hp=uv*vec2(1.,ASP);
    float holoMask=1.-inWin*.75;
    if(uTier>4.5){
      vec2 c=hp-vec2(.5,1.33);float a=atan(c.y,c.x);float r=length(c);
      float rays=pow(.5+.5*sin(a*46.+ang*26.+sin(a*7.)*2.),4.);
      vec3 sp=mix(vec3(1.,.8,.4),spectrum(a*.6+r*.9-ang*2.2),.35);
      col+=sp*(.05+.3*rays)*f*holoMask*smoothstep(1.6,.2,r);
      col+=glints(hp,24.,uTime,ang)*f*vec3(1.,.93,.75)*1.3;
    }else if(uTier>3.5){
      float st=(hp.x+hp.y)*3.2+ang*3.;
      vec3 sp=spectrum(st*.5+fbm2(hp*4.)*.5);
      float bands=smoothstep(.3,.8,.5+.5*sin(st*6.283));
      col+=sp*(.04+.15*bands)*f*holoMask;
      col+=glints(hp,26.,uTime,ang)*f*vec3(1.,.85,1.);
    }else if(uTier>2.5){
      float sw=smoothstep(.2,0.,abs(fract((hp.x*.7+hp.y)*.55+ang*1.5+uTime*.015)-.5));
      col+=vec3(.5,.82,1.)*sw*.2*f*holoMask;
      col+=glints(hp,20.,uTime,ang)*f*vec3(.8,.95,1.)*.6;
    }

    // inlaid metal: brushed, with a bright band that travels as he tilts
    float bandM=.5+.5*sin((uv.x*1.1+uv.y*1.4)*7.+V.x*8.+V.y*6.);
    vec3 metal=uMetal*(.3+.55*bandM)+pow(bandM,7.)*.55+pow(nh,40.)*.5;
    if(uTier>3.5)metal=mix(metal,spectrum((uv.x+uv.y)*1.3+ang*2.5)*1.1,.38*f);
    col=mix(col,metal,mk.r*(1.-face.a*.0));

    // the gem: a cut hexagon in a metal collar, facets catching the light as he tilts
    if(mk.b>.01){
      vec2 gp=(uv-uGem.xy)*vec2(1.,ASP)/uGem.z;
      vec2 aq=abs(gp);
      float hx=max(aq.x*.5+aq.y*.866,aq.x);
      float sector=floor((atan(gp.y,gp.x)+3.14159)/1.0472);
      float sa=(sector+.5)*1.0472-3.14159;
      vec3 fn=hx<.46?vec3(0.,0.,1.):normalize(vec3(cos(sa)*.75,sin(sa)*.75,1.));
      vec3 R=reflect(-V,fn);
      float lit=max(dot(fn,L),0.);
      float sparkle=pow(max(dot(R,normalize(L+vec3(.2,.3,0.))),0.),28.);
      float inner=h11(sector+floor(hx*3.)+uSeed*7.);
      vec3 gc=uAccent*(.22+.55*lit+.35*inner*(.5+.5*sin(uTime*1.3+sector)));
      gc+=mix(uAccent,vec3(1.),.6)*sparkle*1.6;
      if(uTier>4.5)gc+=spectrum(sector*.17+ang*1.5)*.25*lit;
      float facetLine=smoothstep(.035,0.,abs(hx-.46))+smoothstep(.03,0.,abs(fract((atan(gp.y,gp.x)+3.14159)/1.0472)-.5)-.47)*step(.46,hx);
      gc=mix(gc,mix(uAccent,vec3(1.),.7),facetLine*.35*step(hx,.86));
      // collar between the stone and the edge of the setting
      vec3 collar=uMetal*(.45+.5*smoothstep(-.6,.6,gp.y+V.y))+pow(nh,30.)*.4;
      float stoneMask=smoothstep(.87,.84,hx);
      col=mix(col,mix(collar,gc,stoneMask),mk.b);
    }

    // type and panels sit on top; panels take the light flatly, like bone
    col=mix(col,face.rgb*(.86+.2*nl)+spec*.05,face.a);

    // a band of light crosses the card as it lands
    float sw2=smoothstep(.28,0.,abs((hp.x+hp.y*.6)-uSweep*2.6+.4));
    float sweepOn=step(.001,uSweep)*step(uSweep,.999);
    float hairline=pow(sw2,28.);
    col+=(.18*sw2+.34*hairline)*mix(vec3(1.),uAccent,.4)*sweepOn*(1.-face.a*.86);
    col+=glints(hp,19.,uTime,ang)*inWin*sw2*sweepOn;
  }else{
    float gloss;vec3 em;
    vec3 base=stone(uv,0.,0.,uTime,gloss,em);
    float inl=texture2D(uBack,uv).r;
    float spec=pow(nh,40.)*gloss;
    col=base*(.6+.5*nl)+spec*.5;
    float bandM=.5+.5*sin((uv.x*1.1+uv.y*1.4)*7.+V.x*8.+V.y*6.);
    vec3 metal=vec3(.98,.74,.41)*(.38+.56*bandM)+pow(bandM,7.)*.5+pow(nh,40.)*.5;
    col=mix(col,metal,inl);
    // a better card glows through its back
    float pulse=.6+.4*sin(uTime*3.2);
    float charge=fract(uTime*.56);
    float ripple=exp(-abs(length(pc)-.82*(1.-charge))*32.)*sin(charge*3.14159);
    col+=uHintColor*uHint*(inl*(.32+.48*pulse)+exp(dE*22.)*.45*pulse+ripple*(.14+inl));
  }

  // darker lip at the very edge
  if(!wall){
    col*=mix(1.,.55,smoothstep(-.008,0.,dE));
    float line=1.-smoothstep(.001,.002+aa,abs(dE+.016));
    col=mix(col,vec3(1.,.81,.51)*(.55+.45*nl),line*.78);
  }
  col+=uEdgeColor*uEdge*(exp(dE*34.)*1.3+.12);
  col+=uFlash*vec3(1.,.95,.84);
  col=mix(col,uTint,uTintAmt);

  // closing a card burns it away
  if(uBurn>0.){
    float bn=fbm(vUv*vec2(5.,7.)+uSeed*9.)*.78+(1.-vUv.y)*.22;
    float edge=bn-uBurn*1.12;
    if(edge<0.)discard;
    col=mix(col,vec3(.04,.03,.03),smoothstep(.2,.06,edge)*.85);
    col+=vec3(1.,.42,.08)*smoothstep(.07,0.,edge)*2.2;
  }
  gl_FragColor=vec4(col,alpha*uFade);
}`;

let backTex: THREE.Texture | null = null;
let blank: THREE.Texture | null = null;
// A single convex shell lets back-face culling handle visibility even though
// the transparent stack uses draw order instead of a depth buffer.
const outline = new THREE.Shape();
const radius = .052;
const x = CARD_W / 2 - radius, y = CARD_H / 2 - radius;
const quarter = Math.PI / 2;
outline.absarc(x, y, radius, 0, quarter, false);
outline.absarc(-x, y, radius, quarter, 2 * quarter, false);
outline.absarc(-x, -y, radius, 2 * quarter, 3 * quarter, false);
outline.absarc(x, -y, radius, 3 * quarter, 4 * quarter, false);
outline.closePath();
const geometry = new THREE.ExtrudeGeometry(outline, {
  depth: .026, bevelEnabled: false, curveSegments: 6,
}).translate(0, 0, -.013);

const SHADOW_FRAG = /* glsl */ `
precision mediump float;
varying vec2 vUv;uniform float uFade;
void main(){vec2 p=(vUv-.5)*2.;vec2 d=max(abs(p)-vec2(.595,.64),0.);
  float a=exp(-dot(d,d)*54.)*smoothstep(1.,.8,max(abs(p.x),abs(p.y)))*.39*uFade;gl_FragColor=vec4(0.,0.,0.,a);}`;

function canvasTexture(c: HTMLCanvasElement, renderer: THREE.WebGLRenderer): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace; // the shaders work in display colour throughout
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return t;
}

export interface Pose {
  x: number; y: number; z: number;
  rx: number; ry: number; rz: number;
  s: number;
}
export const pose = (p: Partial<Pose> = {}): Pose => ({ x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, s: 1, ...p });

/** One physical card: a slab with a face, a back and a shadow. */
export class CardView {
  readonly group = new THREE.Group();
  readonly mesh: THREE.Mesh;
  readonly mat: THREE.ShaderMaterial;
  private shadow: THREE.Mesh;
  private faceCanvas: HTMLCanvasElement | null = null;
  private maskCanvas: HTMLCanvasElement | null = null;
  private faceTex: THREE.CanvasTexture | null = null;
  private maskTex: THREE.CanvasTexture | null = null;
  pr: PR | null = null;
  p: Pose = pose();
  /** added on top of the pose every frame: drag tilt and idle sway */
  tiltX = 0;
  tiltY = 0;

  constructor(private renderer: THREE.WebGLRenderer, light: THREE.Vector3) {
    if (!backTex) {
      // painted lazily by setBack(); until then a black pixel
      blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
      blank.needsUpdate = true;
      backTex = blank;
    }
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      side: THREE.FrontSide,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uCast: { value: cast }, uCell: { value: new THREE.Vector2() },
        uFace: { value: blank }, uMask: { value: blank }, uBack: { value: backTex },
        uTier: { value: 1 }, uSeed: { value: 0 }, uKind: { value: 0 }, uTime: { value: 0 },
        uFoil: { value: 0 }, uBurn: { value: 0 }, uHint: { value: 0 }, uFlash: { value: 0 }, uFade: { value: 1 },
        uTintAmt: { value: 0 }, uSweep: { value: 0 }, uEdge: { value: 0 }, uEdgeColor: { value: new THREE.Vector3() },
        uSkyA: { value: new THREE.Vector3() }, uSkyB: { value: new THREE.Vector3() },
        uGlow: { value: new THREE.Vector3() }, uInk: { value: new THREE.Vector3() },
        uMetal: { value: new THREE.Vector3() }, uAccent: { value: new THREE.Vector3() },
        uHintColor: { value: new THREE.Vector3(1, 0.93, 0.8) }, uTint: { value: new THREE.Vector3() },
        uWin: { value: new THREE.Vector4(WIN.x0 / FACE_W, 1 - WIN.y1 / FACE_H, WIN.x1 / FACE_W, 1 - WIN.y0 / FACE_H) },
        uGem: { value: new THREE.Vector3(GEM.x / FACE_W, 1 - GEM.y / FACE_H, GEM.r / FACE_W) },
        uLight: { value: light },
      },
    });
    this.mesh = new THREE.Mesh(geometry, this.mat);
    this.shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(CARD_W * 1.5, CARD_H * 1.42),
      new THREE.ShaderMaterial({
        vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
        fragmentShader: SHADOW_FRAG,
        transparent: true, depthTest: false, depthWrite: false,
        uniforms: { uFade: { value: 1 } },
      }),
    );
    this.group.add(this.shadow, this.mesh);
    this.group.visible = false;
  }

  static setBack(canvas: HTMLCanvasElement, renderer: THREE.WebGLRenderer) {
    backTex = canvasTexture(canvas, renderer);
  }

  get u() {
    return this.mat.uniforms;
  }

  /** Dress this slab as a PR's card. */
  setCard(pr: PR, projectName: string) {
    this.pr = pr;
    this.faceCanvas ??= makeCanvas(FACE_W, FACE_H);
    this.maskCanvas ??= makeCanvas(FACE_W / 2, FACE_H / 2);
    paintFace(this.faceCanvas, this.maskCanvas, pr, projectName);
    this.faceTex ??= canvasTexture(this.faceCanvas, this.renderer);
    this.maskTex ??= canvasTexture(this.maskCanvas, this.renderer);
    this.faceTex.needsUpdate = true;
    this.maskTex.needsUpdate = true;
    const t = TIER[pr.rank];
    const seed = seedFor(pr);
    // each card leans its tier's palette a little its own way
    const shift = (seed - 0.5) * 0.11;
    const lean = (h: string) => {
      const c = new THREE.Color(h);
      const hsl = { h: 0, s: 0, l: 0 };
      c.getHSL(hsl, THREE.SRGBColorSpace);
      c.setHSL((hsl.h + shift + 1) % 1, hsl.s, hsl.l, THREE.SRGBColorSpace);
      const o = c.getHexString(THREE.SRGBColorSpace);
      return hex('#' + o);
    };
    const u = this.u;
    u.uFace.value = this.faceTex;
    u.uMask.value = this.maskTex;
    u.uBack.value = backTex;
    u.uTier.value = pr.rank;
    u.uSeed.value = seed;
    u.uKind.value = sceneFor(pr);
    const slot = portraits.indexOf(pr.kind.trim().toLowerCase());
    const cell = slot < 0 ? 15 : slot;
    u.uCell.value.set(cell % 4, 3 - Math.floor(cell / 4));
    u.uSkyA.value.set(...lean(t.sky[0]));
    u.uSkyB.value.set(...lean(t.sky[1]));
    u.uGlow.value.set(...lean(t.sky[2]));
    u.uInk.value.set(...lean(t.sky[3]));
    u.uMetal.value.set(...hex(t.metal));
    u.uAccent.value.set(...hex(t.accent));
    this.resetFx();
  }

  /** A face-down slab with no card behind it (the rest of the stack). */
  setBlank() {
    this.pr = null;
    this.u.uBack.value = backTex;
    this.resetFx();
  }

  resetFx() {
    const u = this.u;
    u.uFoil.value = 0; u.uBurn.value = 0; u.uHint.value = 0; u.uFlash.value = 0;
    u.uFade.value = 1; u.uTintAmt.value = 0; u.uSweep.value = 0; u.uEdge.value = 0;
    this.tiltX = this.tiltY = 0;
  }

  get faceUp(): boolean {
    const r = ((this.p.ry % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    return r < Math.PI / 2 || r > (Math.PI * 3) / 2;
  }

  update(time: number) {
    const { p, mesh, group, shadow } = this;
    this.u.uTime.value = time;
    group.position.set(p.x, p.y, p.z);
    group.scale.setScalar(p.s);
    // Bank through the turn and settle as the existing light sweep passes.
    const bank = Math.sin(p.ry) * .095;
    const sweep = this.u.uSweep.value;
    const settle = Math.sin(sweep * Math.PI * 3) * (1 - sweep) * .065;
    mesh.rotation.set(p.rx + this.tiltX + bank + settle, p.ry + this.tiltY, p.rz + bank * .4, 'ZYX');
    const turn = Math.abs(Math.cos(p.ry + this.tiltY));
    shadow.position.set(0.03 + p.z * 0.1 - this.tiltY * .06, -0.07 - p.z * 0.25 + this.tiltX * .06, -0.05);
    shadow.scale.set(0.25 + 0.75 * turn, 1, 1);
    shadow.rotation.z = p.rz;
    (shadow.material as THREE.ShaderMaterial).uniforms.uFade.value = this.u.uFade.value * (1 - this.u.uBurn.value) * Math.max(0, 1 - p.z * 0.35);
  }

  setOrder(order: number) {
    this.shadow.renderOrder = order;
    this.mesh.renderOrder = order + 1;
  }
}
