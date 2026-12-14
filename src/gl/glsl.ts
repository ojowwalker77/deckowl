// Shared GLSL. Everything on screen is drawn by these functions: no image files.

export const NOISE = /* glsl */ `
float h11(float p){p=fract(p*.1031);p*=p+33.33;p*=p+p;return fract(p);}
float h21(vec2 p){vec3 p3=fract(vec3(p.xyx)*.1031);p3+=dot(p3,p3.yzx+33.33);return fract((p3.x+p3.y)*p3.z);}
vec2 h22(vec2 p){vec3 p3=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));p3+=dot(p3,p3.yzx+33.33);return fract((p3.xx+p3.yz)*p3.zy);}
float n1(float x){float i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(h11(i),h11(i+1.),f);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1.,0.)),f.x),mix(h21(i+vec2(0.,1.)),h21(i+vec2(1.,1.)),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*vn(p);p=p*2.03+vec2(17.1,9.2);a*=.5;}return s;}
float fbm2(vec2 p){return .62*vn(p)+.38*vn(p*2.11+vec2(5.3,1.7));}
vec3 spectrum(float t){return .5+.5*cos(6.28318*(t+vec3(0.,.33,.67)));}
mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}
float fleck(vec2 p,float thr){vec2 i=floor(p);float h=h21(i);return smoothstep(.3,.05,length(fract(p)-.5-(h22(i)-.5)*.5))*step(thr,h);}
`;

// The world behind each card's window. One function, eight places, every
// card its own seed. Flat silhouettes and stepped light, like a woodblock
// print lit from behind; layers slide against each other as the card tilts.
export const SCENE = /* glsl */ `
float sdBox(vec2 p,vec2 b){vec2 d=abs(p)-b;return length(max(d,0.))+min(max(d.x,d.y),0.);}
float sdSeg(vec2 p,vec2 a,vec2 b){vec2 pa=p-a,ba=b-a;return length(pa-ba*clamp(dot(pa,ba)/dot(ba,ba),0.,1.));}
float sdTrap(vec2 p,float w0,float w1,float h){ // base half-width w0 at y=0, top w1 at y=h
  float t=clamp(p.y/h,0.,1.);float w=mix(w0,w1,t);
  return max(abs(p.x)-w,max(-p.y,p.y-h));}
float ridge(float x,float seed,float f){return n1(x*f+seed)*.6+n1(x*f*2.3+seed*1.7)*.28+n1(x*f*5.9+seed*.3)*.12;}
float steps(float g,float n){return mix(g,floor(g*n+.5)/n,.55);}

vec3 scene(vec2 uv,vec2 par,float seed,float kind,float tier,float t,vec3 skyA,vec3 skyB,vec3 glow,vec3 ink){
  float asp=1.36;
  float s1=h11(seed*91.7),s2=h11(seed*37.3+4.),s3=h11(seed*17.9+9.);
  float flip=s1<.5?-1.:1.;
  vec2 p=vec2((uv.x-.5)*asp*flip,uv.y-.5);
  float grain=vn(uv*vec2(140.,190.)+seed*50.);

  // ---- sky, in soft printed bands
  vec2 ps=p+par*.015;
  float gy=ps.y+.5+(vn(ps*vec2(2.,26.)+seed)-.5)*.05;
  vec3 col=mix(skyB,skyA,smoothstep(.18,.98,gy));
  col=mix(col,glow,.55*exp(-max(gy-.22,0.)*6.));

  // ---- stars
  vec2 sg=ps*38.;vec2 si=floor(sg);vec2 sf=fract(sg)-.5;
  float sh=h21(si+seed*7.);
  float star=smoothstep(.09,0.,length(sf-(h22(si)-.5)*.6))*step(.86,sh);
  col+=glow*star*(.5+.5*sin(t*1.7+sh*40.))*smoothstep(.35,.8,gy);

  // ---- the light in the sky: sun, moon, ring or twin
  vec2 c=vec2(mix(-.34,.34,s2),mix(.08,.3,s3))+par*.03;
  float sr=mix(.085,.15,h11(seed*5.1));
  float d=length(p-c);
  float body=smoothstep(.006,-.006,d-sr);
  float kindOfLight=h11(seed*71.3);
  if(kindOfLight<.3){ // crescent
    body*=smoothstep(-.006,.006,length(p-c-vec2(sr*.45,sr*.25))-sr*.92);
  }else if(kindOfLight<.5){ // eclipse ring
    body=smoothstep(.012,0.,abs(d-sr)-.008);
  }
  float halo=steps(exp(-max(d-sr,0.)*(tier>4.5?3.2:5.2)),5.);
  col+=glow*halo*(.3+.08*tier);
  col=mix(col,mix(glow,vec3(1.),.45),body);
  if(tier>4.5){ // legendary: the light throws rays
    float a=atan(p.y-c.y,p.x-c.x);
    float rays=pow(.5+.5*sin(a*14.+t*.35+sin(a*5.)*2.),3.)*exp(-d*2.4);
    col+=glow*rays*.42;
  }

  // ---- high cloud, or aurora for the better tiers
  float cl=fbm2(vec2(ps.x*2.2+t*.02+seed*9.,ps.y*9.));
  float band=smoothstep(.52,.74,cl)*smoothstep(.02,.3,ps.y+.12);
  col=mix(col,mix(skyB,glow,.6),band*.28);
  if(tier>3.5){
    float au=fbm2(vec2(ps.x*3.+seed*3.,t*.12))*.5;
    float curtain=smoothstep(.22,0.,abs(ps.y-.12-au*.5+.1))*(.5+.5*sin(ps.x*40.+au*30.+t*.6));
    col+=mix(glow,spectrum(ps.x*.6+seed+t*.03),.6)*curtain*.3;
  }

  // ---- comet (speed): crosses the sky before anything else is drawn over it
  if(kind<.5){
    vec2 hd=vec2(.3,.16)+par*.04+vec2(sin(t*.5),cos(t*.4))*.01;
    vec2 dir=normalize(vec2(-1.,.42));
    vec2 q=p-hd;float along=dot(q,dir);float across=dot(q,vec2(-dir.y,dir.x));
    float tail=exp(-abs(across)*(34.+along*-10.)/max(.25,1.-along*1.1))*smoothstep(1.,0.,along)*step(0.,along);
    tail*=.75+.25*sin(along*60.-t*9.+across*90.);
    float head=exp(-length(q)*22.);
    col+=glow*(steps(tail,6.)*.85+head*1.6);
    for(int i=0;i<3;i++){float fi=float(i);
      float ly=across-(fi-1.)*.11-.05;float lx=fract(along*.7+t*.5+fi*.37);
      col+=glow*smoothstep(.004,0.,abs(ly))*smoothstep(0.,.3,lx)*smoothstep(.7,.3,lx)*.22*step(.1,along);}
  }

  // ---- far ridges, hazed toward their feet
  float aa=.004;
  vec2 p1=p+par*.045;
  float r1=-.1+ridge(p1.x,seed*13.,2.3)*.26;
  float m1=smoothstep(aa,-aa,p1.y-r1);
  col=mix(col,mix(mix(ink,skyB,.62),mix(skyB,glow,.35),smoothstep(r1,r1-.3,p1.y)),m1);
  vec2 p2=p+par*.075;
  float r2=-.2+ridge(p2.x+3.,seed*29.,3.4)*.2;
  float m2=smoothstep(aa,-aa,p2.y-r2);
  col=mix(col,mix(mix(ink,skyB,.34),mix(skyB,glow,.18),smoothstep(r2,r2-.26,p2.y)),m2);

  // ---- the monument: what this card is about
  vec2 q=p+par*.1;q.y+=.27;                // ground line of the monument
  float sil=1e3;float em=0.;float emSharp=0.;
  if(kind<.5){
    // comet scenes keep a lone watch-stone on the ridge
    sil=sdTrap(q-vec2(-.3,0.),.022,.012,.16);
  }else if(kind<1.5){ // bastion + ward
    sil=sdTrap(q,.085,.07,.33);
    sil=min(sil,sdBox(q-vec2(0.,.35),vec2(.095,.025)));
    float cren=step(.5,fract(q.x*16.+.25));
    sil=min(sil,max(sdBox(q-vec2(0.,.39),vec2(.095,.02)),cren-.5));
    sil=min(sil,sdTrap(q-vec2(-.19,0.),.04,.032,.2));sil=min(sil,sdTrap(q-vec2(.19,0.),.04,.032,.2));
    sil=min(sil,sdBox(q-vec2(0.,.05),vec2(.2,.05)));
    float gate=max(sdBox(q-vec2(0.,.05),vec2(.028,.06)),length(q-vec2(0.,.07))-.062);
    emSharp=smoothstep(.004,-.004,gate);em=exp(-max(gate,0.)*26.)*.5;
    vec2 w=q-vec2(0.,.2);float wr=length(w);float wa=atan(w.y,w.x);
    float ring=smoothstep(.007,0.,abs(wr-.4))*step(.35,fract(wa*3.82+t*.12));
    ring+=smoothstep(.004,0.,abs(wr-.44))*step(.6,fract(wa*7.64-t*.2));
    em+=ring*.8;
  }else if(kind<2.5){ // the lone pine, hung with small lights
    float sway=sin(t*.6)*.004;
    vec2 tq=q-vec2(sway*(q.y*2.),0.);
    sil=sdBox(tq-vec2(0.,.04),vec2(.014,.05));
    for(int i=0;i<4;i++){float fi=float(i);
      float y0=.06+fi*.085;float w0=.15-fi*.028;
      sil=min(sil,sdTrap(tq-vec2(0.,y0),w0,.0,.16-fi*.012));}
    // two smaller pines behind, so it stands in a place
    for(int j=0;j<2;j++){float fj=float(j);float ox=(fj<.5?-.27:.3);float sc=fj<.5?.6:.48;
      vec2 bq=(q-vec2(ox,0.))/sc;
      float b=sdBox(bq-vec2(0.,.04),vec2(.014,.05));
      for(int i=0;i<3;i++){float fi=float(i);b=min(b,sdTrap(bq-vec2(0.,.06+fi*.09),.14-fi*.03,.0,.15));}
      sil=min(sil,b*sc);}
    vec2 lg=tq*vec2(22.,22.);vec2 li=floor(lg);float lh=h21(li+seed*3.);
    float inTree=step(sdTrap(tq-vec2(0.,.06),.15,.0,.42),-.012);
    float light=smoothstep(.22,0.,length(fract(lg)-.5-(h22(li)-.5)*.4))*step(.8,lh)*inTree;
    em=light*(.65+.35*sin(t*2.2+lh*30.));
    emSharp=light*.6;
    em+=exp(-max(sil,0.)*30.)*.12;
  }else if(kind<3.5){ // lighthouse
    sil=sdTrap(q,.06,.036,.36);
    sil=min(sil,sdBox(q-vec2(0.,.37),vec2(.052,.012)));
    sil=min(sil,sdBox(q-vec2(0.,.41),vec2(.03,.03)));
    sil=min(sil,sdTrap(q-vec2(0.,.44),.042,.0,.05));
    sil=min(sil,sdBox(q-vec2(0.,.0),vec2(.16,.03)));
    vec2 l=q-vec2(0.,.41);float lr=length(l);float la=atan(l.y,l.x);
    float sweep=sin(t*.45)*.5;
    float b1=smoothstep(.16,0.,abs(la-(.25+sweep)))+smoothstep(.16,0.,abs(abs(la)-(3.02-sweep*.6)));
    em=b1*exp(-lr*2.1)*.9+exp(-lr*16.)*1.2;
    emSharp=smoothstep(.004,-.004,sdBox(l,vec2(.02,.018)));
  }else if(kind<4.5){ // the open arch
    float outer=max(sdBox(q-vec2(0.,.17),vec2(.19,.17)),-1.);
    outer=min(outer,length((q-vec2(0.,.34))*vec2(1.,1.))-.19);
    float inner=min(sdBox(q-vec2(0.,.15),vec2(.115,.15)),length(q-vec2(0.,.3))-.115);
    sil=max(outer,-inner);
    sil=min(sil,sdBox(q-vec2(0.,-.005),vec2(.27,.018)));
    float inside=smoothstep(.004,-.004,inner);
    emSharp=inside*(.55+.45*smoothstep(.0,.42,q.y))*.9;
    float a2=atan(q.y-.2,q.x);
    em=exp(-max(inner,0.)*9.)*.45*(.7+.3*sin(a2*9.+t*.5));
    vec2 sg2=q*46.;float st2=smoothstep(.12,0.,length(fract(sg2)-.5))*step(.8,h21(floor(sg2)));
    emSharp=max(emSharp-st2*inside*.5,0.)+st2*inside*.2;
  }else if(kind<5.5){ // the mended bridge: one stone arch over a gorge, its keystone set back with light
    float body=sdBox(q-vec2(0.,.15),vec2(.42,.09));
    float arch=length((q-vec2(0.,.02))*vec2(1.,1.45))-.26;
    float side=min(length((q-vec2(-.36,.04))*vec2(1.,1.3))-.06,length((q-vec2(.36,.04))*vec2(1.,1.3))-.06);
    float br=max(body,-min(arch,side));
    br=min(br,sdBox(q-vec2(0.,.25),vec2(.44,.012)));               // the road
    float posts=1e3;
    for(int i=0;i<9;i++){float x=-.4+float(i)*.1;posts=min(posts,sdBox(q-vec2(x,.28),vec2(.008,.025)));}
    br=min(br,posts);
    float cliffL=max(q.x+.42,q.y-.24+ridge(q.y,seed*3.,6.)*.0);
    float cliffR=max(-q.x+.42,q.y-.24);
    sil=min(br,min(cliffL,cliffR));
    // stone courses
    float course=smoothstep(.004,0.,abs(fract(q.y*28.)-.5)-.47)*step(br,0.)*.35;
    // the keystone, glowing where it was set back
    float key=sdTrap(q-vec2(0.,.155),.035,.05,.08);
    emSharp=smoothstep(.004,-.004,key)*.85+course*.25;
    em=exp(-length((q-vec2(0.,.19))*vec2(1.,1.4))*9.)*.5*(.75+.25*sin(t*2.));
    float crack=abs(q.x-(vn(vec2(q.y*30.,seed*9.))-.5)*.03);
    emSharp+=smoothstep(.005,0.,crack)*step(br,0.)*step(.19,q.y)*.6;
  }else if(kind<6.5){ // rune stones
    sil=sdTrap(q,.062,.04,.4);
    sil=min(sil,sdTrap(q-vec2(0.,.4),.04,0.,.05));
    vec2 qa=(q-vec2(-.24,0.))*rot(.14);sil=min(sil,sdTrap(qa,.04,.03,.2));
    vec2 qb=(q-vec2(.25,0.))*rot(-.1);sil=min(sil,sdTrap(qb,.045,.03,.25));
    vec2 rg=vec2(q.x*60.,q.y*30.-t*.25);vec2 ri=floor(rg);
    float rune=step(.45,h21(ri+seed*11.))*step(abs(fract(rg.x)-.5),.34)*step(abs(fract(rg.y)-.5),.3);
    float inStone=step(abs(q.x),.034)*step(.05,q.y)*step(q.y,.37);
    emSharp=rune*inStone*(.55+.45*sin(t*1.3+ri.y));
    em=exp(-max(sdTrap(q,.062,.04,.4),0.)*18.)*.22;
  }else{ // lanterns
    sil=sdBox(q-vec2(0.,-.01),vec2(.6,.012));
    for(int i=0;i<7;i++){float fi=float(i);
      float lx=(h11(fi*7.3+seed*31.)-.5)*1.05;
      float sp=.035+.03*h11(fi*3.1+seed);
      float ly=fract(h11(fi*5.7+seed*13.)+t*sp)*.78-.02;
      float sz=.02+.02*h11(fi*9.9+seed*3.);
      vec2 lq=q-vec2(lx+sin(t*.7+fi)*.012,ly);
      float lan=length(lq*vec2(1.25,1.))-sz;
      float fade=smoothstep(.76,.5,ly);
      emSharp=max(emSharp,smoothstep(.004,-.004,lan)*fade);
      em+=exp(-length(lq)*(1.1/sz))*.5*fade;
    }
  }
  float ms=smoothstep(aa,-aa,sil);
  vec3 stone=mix(ink,skyB,.16);
  // the monument catches the sky light on the side that faces it
  float rim=smoothstep(.02,0.,abs(sil+.012))*smoothstep(-.4,.4,(c.x-q.x)*sign(c.x+.001)+.1);
  col=mix(col,stone+glow*rim*.35,ms);
  col+=glow*steps(em,5.)*(.9+.15*tier);
  col=mix(col,mix(glow,vec3(1.),.35),clamp(emSharp,0.,1.));

  // ---- near ground, darkest, with reeds
  vec2 p3=p+par*.14;
  float r3=-.34+ridge(p3.x+7.,seed*43.,4.1)*.12;
  float reed=pow(abs(sin(p3.x*88.+n1(p3.x*9.)*6.)),22.)*.045*step(.4,n1(p3.x*6.+seed*5.));
  float m3=smoothstep(aa,-aa,p3.y-r3-reed);
  col=mix(col,ink*(.75+.5*smoothstep(-.5,-.3,p3.y)),m3);

  // ---- drifting motes, in front of everything
  vec2 mg=(p+par*.2)*vec2(9.,7.)+vec2(0.,-t*.22);vec2 mi=floor(mg);vec2 mf=fract(mg)-.5;
  float mh=h21(mi+seed*19.);
  float mote=smoothstep(.07,0.,length(mf-(h22(mi+3.)-.5)*.7))*step(.55-.07*tier,mh);
  col+=glow*mote*(.35+.12*tier)*(.6+.4*sin(t*2.3+mh*50.));

  // ---- paper: grain and a soft press toward the edges
  col*=.93+.14*grain;
  vec2 vv=uv-.5;col*=1.-dot(vv,vv)*.55;
  return col;
}
`;

// The slab each card is cut from. Returns colour; gloss and glow come back
// through the out parameters.
export const STONE = /* glsl */ `
vec3 stone(vec2 uv,float tier,float seed,float t,out float gloss,out vec3 emissive){
  vec2 q=uv*vec2(5.,7.)+seed*40.;
  emissive=vec3(0.);
  if(tier<.5){ // card backs: warm black basalt, the same for every card
    float n=fbm(q*2.6);float speck=fleck(q*30.,.9);
    gloss=.35;
    return mix(vec3(.055,.045,.05),vec3(.13,.105,.1),n)+speck*.05;
  }
  if(tier<1.5){ // slate
    float n=fbm(q*2.4);float strata=fbm(vec2(q.x*.7,q.y*7.));
    gloss=.18;
    vec3 c=mix(vec3(.12,.125,.14),vec3(.26,.255,.26),n*.7+strata*.4);
    return c+fleck(q*34.,.92)*.07;
  }
  if(tier<2.5){ // malachite: nested green bands
    float f=fbm(q*.55);float b=sin(f*34.+fbm2(q*1.7)*2.6);
    float b2=smoothstep(-.2,.9,b);
    gloss=.62;
    vec3 c=mix(vec3(.01,.13,.1),vec3(.1,.52,.37),b2);
    return mix(c,vec3(.03,.24,.19),smoothstep(.75,1.,abs(b))*.5);
  }
  if(tier<3.5){ // tidestone: deep water blue, pale drifting veils, silver flecks
    float n=fbm(q*1.1+vec2(0.,t*.01));float veil=smoothstep(.45,.8,fbm(q*.8+n*1.4));
    float fl=fleck(q*26.,.93);
    gloss=.75;
    vec3 c=mix(vec3(.015,.07,.2),vec3(.05,.24,.46),n);
    return mix(c,vec3(.45,.75,.9),veil*.3)+fl*vec3(.5,.6,.65);
  }
  if(tier<4.5){ // amethyst: crystal facets
    vec2 g=q*1.5;vec2 gi=floor(g);vec2 gf=fract(g);float d1=9.;float id=0.;
    for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 o=vec2(float(x),float(y));vec2 r=o+h22(gi+o)-gf;float d=dot(r,r);if(d<d1){d1=d;id=h21(gi+o);}}
    gloss=.85;
    vec3 c=mix(vec3(.1,.02,.24),vec3(.47,.17,.68),id);
    c=mix(c,vec3(.78,.42,.9),smoothstep(.35,0.,sqrt(d1))*.22);
    return c*(.8+.3*fbm2(q*3.));
  }
  // sunstone: dark amber with fine seams of slow fire
  float n=fbm(q*1.2);
  float seam=abs(fbm(q*.7+vec2(t*.02,-t*.015))-.5);
  float fire=smoothstep(.035,0.,seam);
  gloss=.9;
  vec3 c=mix(vec3(.13,.04,.012),vec3(.4,.16,.035),n*n*1.4);
  emissive=mix(vec3(1.,.36,.05),vec3(1.,.85,.45),fire)*fire*(.6+.2*sin(t*1.5+q.y));
  return c;
}
`;
