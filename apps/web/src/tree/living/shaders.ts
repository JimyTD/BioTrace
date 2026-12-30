const uniforms = `
precision highp float;
precision highp int;
uniform vec2 fit;
uniform vec4 cam; // camera focus and local magnification
uniform vec4 basis; // cos(yaw), sin(yaw), vertical parallax, seconds
uniform vec4 world; // interior, transition, temperature, alpha
uniform int kind;
uniform float sweep;
uniform vec4 wind;
`;
const VS = `#version 300 es
${uniforms}
uniform vec3 signalLight; // owner, elapsed seconds, pinned
layout(location=0) in vec3 pos;
layout(location=1) in vec3 pigment;
layout(location=2) in vec3 attr;
layout(location=3) in vec3 aux;
out vec2 uv;
out vec3 ink;
out vec4 media;
out vec4 opt;
out vec2 grain;
vec3 view(vec3 q){
 float z=q.z*basis.x-q.x*basis.y;
 float x=q.x*basis.x+q.z*basis.y;

 return vec3(x,q.y+z*basis.z,z);
}
void main(){
 float time=basis.w,inner=world.x;
 vec3 p=pos;
 float d=attr.x,angle=attr.y,alpha=world.w;
 float textureId=attr.z;
 if(kind==1){
  float w=sin(time*(.61+.15*wind.w)+p.z*.007+p.y*.015)*sin(time*.34+p.x*.013)*(.93+.46*wind.w);
  p.xy+=aux.y*vec2(w*2.2,w*.8);
  angle+=aux.y*w*.079;
  alpha*=aux.x;
  if(aux.z>0.){
   float phase=aux.z+time*.22;
   p.xy+=vec2(8.*cos(phase),12.*sin(phase));
   alpha*=.67+.30*sin(phase*3.);
  }
 }
 if(kind==3){
  angle=0.;
  // The same anchored spray and phase drive both the gold rim and its
  // soft bloom. The water-like glints never float away from the leaf.
  float sway=sin(time*(.61+.15*wind.w)+p.z*.007+p.y*.015)*sin(time*.34+p.x*.013)*(.93+.46*wind.w);
  p.xy+=aux.y*vec2(sway*2.2,sway*.8);
  float glance=.5+.5*sin(time*aux.x+aux.z+dot(basis.xy,vec2(pos.z,pos.x))*.027);
  float windowLight=.5+.5*cos(time*.53+pos.x*.018+pos.y*.015);
  float spark=smoothstep(.28,.96,glance)*(.58+.42*windowLight);
  alpha*=.43+.57*spark;
  d*=.87+spark*.24;
  if(attr.y==signalLight.x){
   float age=signalLight.y-attr.z;
   float echo=smoothstep(0.,.64,age)*(1.-smoothstep(.64,1.85,age));
   float glow=max(echo,signalLight.z*.65);
   alpha=mix(alpha,world.w,glow);
   spark=mix(spark,1.,glow);
   d*=1.+.35*glow;
  }else if(signalLight.z>.5){
   alpha*=.4;
  }
  textureId=spark;
 }
 if(kind==2){
  float k=fract((time+attr.y)/26.);
  float u=clamp(k*1.53,0.,1.);
  float wing=sin(time*(2.7+aux.z)+attr.y*7.)*.7+.21*sin(time*1.64);
  float loft=sin(u*6.283+pos.z*.012);
  vec3 path=vec3(-307.+u*614.,136.-31.*loft,68.);
  p=path+pos;
  alpha*=smoothstep(0.,.15,u)*(1.-smoothstep(.85,1.,u))*aux.x;
  angle=.22*sin(u*7.+attr.y*5.);
  d*=1.+inner*.55;
  textureId=wing;
 }
 if(abs(sweep)>.000001){
  float f=clamp((644.-p.y)/447.,0.,1.);
  float spread=f*f*(3.-2.*f);
  float a=.238*sweep;
  p.x+=sin(a)*(5.+531.*spread+46.*sin(f*3.14));
  p.y+=(1.-cos(a))*spread*346.;
  p.z-=(1.-cos(a))*spread*208.;
 }
 vec3 v=view(p-cam.xyz)*cam.w;
 float lens=mix(1960.,790.,inner);
 float den=max(.16,1.-v.z/lens);
 vec2 pixel=v.xy/den;
 float close=smoothstep(222.,488.,v.z);
 if(kind!=0){
  vec2 c=vec2(float(gl_VertexID&1),float(gl_VertexID>>1))-.5;
  uv=c+.5;
  pixel+=mat2(cos(angle),sin(angle),-sin(angle),cos(angle))*c*d*cam.w/den;
 }else{uv=vec2(0.);}
 gl_Position=vec4(fit*pixel/vec2(195.,-422.),clamp(-v.z/3100.,-.995,.995),1.);
 float flow=.5+.5*sin(time*.39-.014*v.x-.007*v.z+.005*v.y+.64*sin(.015*v.y+.4*time));
 float cloud=smoothstep(.29,.96,flow);
 float topLight=clamp(.57-.0013*v.y+.00072*v.x,.12,1.);
 float sun=topLight*(.36+.83*cloud)+max(world.z,0.)*.14;
 vec3 c=pigment;
 if(inner<.5&&kind!=2){
  float gray=dot(c,vec3(.24,.63,.13));
  c=mix(c,vec3(.38,.56,.54)*gray*1.40,.39);
 }

 if(kind==0){
  vec3 n=view(attr);
  float ndl=dot(normalize(n),normalize(vec3(.68,-.75,.12)));
  float diffuse=clamp(.45+.59*ndl,0.,1.);
  c*=.52+.56*diffuse;
  c+=vec3(.31,.24,.119)*pow(diffuse,3.)*(.37+cloud);
  c+=vec3(.043,.084,.103)*(1.-diffuse);
 }else{
  c*=.75+.41*sun;
  vec3 beam=mix(vec3(.104,.178,.216),vec3(.297,.162,.038),.5+.5*world.z);
  c+=beam*sun*sun;
  // Warm light grazes the upper surfaces. A branch in shade retains
  // the hue that was visible on its parent, even in a warm clearing.
  float edge=smoothstep(.34,1.08,sun)*smoothstep(.22,.73,pigment.g);
  float gold=smoothstep(.025,.86,world.z)*edge;
  c=mix(c,vec3(1.,.80,.416)+pigment*.12,gold*.85);
  c+=vec3(.145,.056,.008)*max(world.z,0.)*sun;
 }
 // Atmospheric extinction depends on distance, not collection state.
 float mist=inner>.5?1.-exp(-max(0.,-v.z-25.)*.0029):smoothstep(10.,330.,-v.z)*.8;
 if(inner>.5){
  mist=max(mist,smoothstep(603.,977.,p.y)*smoothstep(96.,350.,-v.z));
 }else{
  mist=max(mist,smoothstep(611.,818.,p.y)*.93);
  if(kind==1 && p.y>610.)alpha*=1.-.79*smoothstep(651.,800.,p.y);
 }
 // During a dolly the old crown passes around and above the observer.
 alpha*=1.-smoothstep(426.,705.,v.z);
 if(inner>.5){
  alpha*=1.-smoothstep(1035.,1360.,p.y);
  // At a wider view the distant treetops must dissolve into the same
  // haze before the far ends of the scaffolding enter the sky.
  if(kind==0&&pos.z< -320.)alpha*=smoothstep(-270.,38.,pos.y);
 }

 if(kind==2){mist=.06;c=pigment;}
 float radius=length((p.xy-vec2(0.,415.))/vec2(288.,452.));
 if(world.y<.999){
  float open=smoothstep(.32,.83,cam.w);
  alpha*=mix(1.-smoothstep(.50,1.,radius),1.,open);
  if(kind==0)alpha*=smoothstep(.2,.57,cam.w);
  if(p.z< -230.)alpha*=open;
 }
 ink=c;
 grain=aux.xy;
 media=vec4(textureId,alpha,mist,close);
 opt=vec4(sun,cloud,v.z,aux.z);
}`;
const shades = `
// x is a full turn of the far field. The second layer crosses twice
// this angle and uses less optical blur. z selects the plant silhouettes.
uniform highp sampler2DArray shadeMap;
uniform highp sampler2D gapMap;
vec2 shadeAt(vec2 p){
 float wave=.003*sin(basis.w*.54+p.y*13.+wind.x*6.283);
 float y=1.-p.y+wind.y*.14;
 float xx=(p.x-.5)*.311+.48;
 vec3 back=vec3(xx-wind.x+wave,y,wind.z*2.);
 vec3 mid=vec3(xx-2.*wind.x+2.*wave,y+wind.y*.09,wind.z*2.+1.);
 return vec2(textureLod(shadeMap,back,2.05).r,textureLod(shadeMap,mid,.77).r);
}
vec3 throughLeaves(vec3 c,vec2 p){
 vec2 mask=shadeAt(p);
 float open=smoothstep(.05,.33,p.y)*(1.-smoothstep(.8,1.15,p.y));
 vec3 hue=vec3(.11,.286,.27);
 if(wind.z==1.)hue=vec3(.09,.256,.148);
 if(wind.z==2.)hue=vec3(.115,.244,.305);
 if(wind.z==3.)hue=vec3(.42,.217,.079);
 float haze=(.11*mask.x+.197*mask.y)*(.82+.44*open);
 return mix(c,hue,haze);
}
`;
const FS = `#version 300 es
${uniforms}
${shades}
precision highp sampler2DArray;
uniform sampler2DArray foliage;
uniform sampler2D bark;
uniform vec2 frame;
in vec2 uv;
in vec3 ink;
in vec4 media;
in vec4 opt;
in vec2 grain;
out vec4 o;
void main(){
 vec2 xy=gl_FragCoord.xy/frame;
 float a=media.y;
 vec3 c=ink;
 if(kind==1){
  float layer=media.x;
  vec4 tx=texture(foliage,vec3(uv,layer),media.w*3.7);
  if(tx.a<.008)discard;
  float lum=tx.r/tx.a;
  c=c*(.51+.76*lum)+vec3(.16,.134,.074)*max(lum-.58,0.)*opt.x;
  a*=tx.a;
  if(layer>10.5&&layer<11.5){c=mix(c,vec3(.96,.965,.879),lum*.77);a*=.68;}
 }else if(kind==0){
  vec4 wood=texture(bark,grain);
  vec4 tooth=texture(bark,grain*vec2(2.,4.4));
  float ridges=(wood.r-.5)*.195+(wood.b-.5)*.17-.105*wood.g+.134*(tooth.b-.5)+.11*(tooth.a-.5)-.046*tooth.g;
  c=c*vec3(.86,.849,.826)+vec3(.059,.045,.023);
  c+=vec3(1.,.82,.58)*ridges*opt.w;
  // Only occasional small patches of lichen catch the transmitted light.
  vec3 moss=mix(vec3(.19,.264,.142),vec3(.50,.50,.253),opt.x);
  if(world.z>.5)moss=vec3(.51,.32,.134);
  c=mix(c,moss,smoothstep(.674,.8,wood.a+.055*wood.b)*opt.w*.58*world.x);
  c+=vec3(.054,.034,.009)*opt.x;
 }else if(kind==3){
  vec2 at=(uv-.5)*2.;
  float r=length(at);
  if(r>=1.)discard;
  float core=1.-smoothstep(.055,.132,r);
  float gleam=pow(max(0.,1.-r),4.4);
  float halo=pow(1.-r,2.)*(.24+.38*media.x);
  vec3 amber=mix(vec3(1.,.48,.055),vec3(1.,.845,.34),gleam);
  c=mix(amber,vec3(1.,1.,.878),core);
  float nearFade=world.x>.5?1.:smoothstep(-102.,85.,opt.z);
  a*=min(1.,core*1.52+halo+gleam*.55)*(.42+.58*nearFade);
  o=vec4(c,a);return;
 }else{
  vec2 wing=uv-.5;
  float x=abs(wing.x)*2.;
  float spine=-.084*sin(x*3.14)-media.x*x*.27;
  float w=.044*(1.-x*x)+.068*exp(-x*x*91.);
  float mask=abs(wing.y-spine);
  a*=1.-smoothstep(w*.46,w+.028,mask);
 }
 if(a<.012)discard;
 float light=exp(-3.5*length((xy-vec2(.77,.78))*vec2(.65,1.)));
 vec3 air=mix(vec3(.72,.81,.81),vec3(1.,.965,.812),light);
 if(world.x<.5){
  air=mix(vec3(.19,.346,.402),vec3(.859,.892,.796),smoothstep(.04,.32,xy.y));
  air=mix(air,vec3(.98,.90,.703),smoothstep(.45,.92,xy.y)*.73);
  if(kind!=2 && xy.y>.31)c=mix(c,vec3(.965,.88,.666),.12*light+.085*max(0.,c.g));
 }
 else{
  vec2 origin=vec2(.79-.42*basis.y,.815);
  float glow=exp(-4.*length((xy-origin)*vec2(.58,1.)));
  vec3 sky=mix(vec3(.38,.57,.56),vec3(.76,.86,.835),smoothstep(.02,.83,xy.y));
  sky+=vec3(.46,.28,.105)*glow;
  sky=mix(sky,vec3(.98,.78,.5),max(0.,world.z)*.3);
  sky=mix(sky,vec3(.29,.62,.73),max(0.,-world.z)*.23);
  air=mix(air,vec3(.98,.842,.65),max(world.z,0.)*.44);
  air=mix(air,sky,max(1.-smoothstep(.03,.42,xy.y),smoothstep(.82,.995,media.z)));
 }
 if(world.x>.5&&media.z>.21){
  if(world.z<-.35)air=mix(air,vec3(.062,.362,.526)+vec3(.46,.43,.31)*light,.38*(-world.z));
  if(wind.z==1.)air=mix(air,vec3(.282,.529,.353)+vec3(.6,.45,.38)*light,.15);
  air=throughLeaves(air,xy);
 }
 c=mix(c,air,media.z);
 o=vec4(c,a);
}`;

const fullVS = `#version 300 es
void main(){gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);}`;
const sky = `#version 300 es
uniform highp sampler2D horizon;
${uniforms}
${shades}
uniform vec2 frame;
out vec4 o;
void main(){
 vec2 p=gl_FragCoord.xy/frame;
 vec2 sun=vec2(.79-.42*basis.y,.815);
 float r=length((p-sun)*vec2(.58,1.));
 float light=exp(-4.*r);
 float noise=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
 vec3 c;
 if(kind==0){
  vec3 top=mix(vec3(.77,.872,.913),vec3(.913,.952,.956),smoothstep(.6,1.,p.y));
  vec3 ground=mix(vec3(.962,.946,.891),vec3(.804,.868,.857),smoothstep(.05,.30,p.y));
  c=mix(ground,top,smoothstep(.25,.66,p.y));
  c+=vec3(.091,.074,.053)*exp(-pow((p.y-.366)*8.,2.));
  c-=vec3(.07,.066,.06)*exp(-abs(p.y-.286)*90.)*(.68+.32*cos(p.x*6.));
  c+=vec3(.17,.109,.035)*light;
  vec3 forest=mix(vec3(.38,.57,.56),vec3(.76,.86,.835),smoothstep(.02,.83,p.y));
  forest+=vec3(.46,.28,.105)*light;
  forest=mix(forest,vec3(.98,.78,.5),max(0.,world.z)*.48);
  forest=mix(forest,vec3(.29,.62,.73),max(0.,-world.z)*.23);
  if(world.x>.5){
   if(world.z<-.35)forest=mix(forest,vec3(.065,.335,.474)+vec3(.51,.46,.38)*light,.4*(-world.z));
   if(wind.z==1.)forest=mix(forest,vec3(.27,.547,.376)+vec3(.61,.422,.38)*light,.16);
   forest+=vec3(.19,.068,.01)*max(world.z,0.)*light;
   forest=throughLeaves(forest,p);
  }
  c=mix(c,forest,world.x);
  if(world.x<.5){
   float dx=.013*basis.y;
   c=texture(horizon,vec2((p.x-.5)*.69+.5+dx,1.-p.y)).rgb;
   c+=vec3(.064,.056,.025)*sin(.3*basis.w+p.x*4.)*light;
  }
  o=vec4(c+(noise-.5)*.022,world.w);
 }else{
  // Beams diverge from the same opening. The moving gaps in the canopy
  // modulate them together rather than animating brightness per leaf.
  float q=(p.x-sun.x-.066)/max(.19,1.22-p.y);
  float t=basis.w;
  float sky=.53+.47*sin(.39*t+.34);
  float w=q+.063*sin(t*.31);
  float rays=.32*exp(-abs(w+.92)*17.)+.49*exp(-abs(w+.57)*11.)
             +.26*exp(-abs(w+.41)*31.)+.48*exp(-abs(w+.21)*12.)
             +.23*exp(-abs(w-.14)*22.);
  if(world.x>.001){
   // The colour of a narrow strip of the actual rendered canopy tells
   // each beam how far the opening overhead extends. Blur the sampled
   // radiance to keep small moving leaves from producing sparkle.
   float x=clamp(sun.x+.066+q*.449,.014,.986);
   float transmission=dot(textureLod(gapMap,vec2(x,.5),4.).rgb,vec3(.24,.63,.13));
   vec2 gaps=shadeAt(vec2(x,.771));
   float gap=smoothstep(.21,.88,transmission)*(.96-.27*gaps.x-.47*gaps.y);
   float fan=pow(max(0.,cos(21.*q+1.7*sin(8.*q+basis.w*.24))),8.);
   float fine=pow(max(0.,cos(66.*q+sin(q*20.))),9.);
   rays=rays*(.54+gap*.8)+(.22*fan+.15*fine)*gap;
   light*=.82+.3*gap;
  }
  float alpha=(.4*light+rays*smoothstep(.04,.74,p.y)*(.25+sky*.61))*(.12+.84*world.x);
  alpha+=.036*world.x;
  if(world.x>.001&&wind.z==2.){
   float wave=sin(p.x*28.+p.y*36.+sin(14.*p.x+t*.29)+t*.42);
   alpha+=world.x*.068*smoothstep(.1,.91,p.y)*pow(.5+.5*wave,5.);
  }
  if(world.x<.5){
   float slow=sin(.18*t+p.x*5.);
   float mist=1.-smoothstep(.015,.094,abs(p.y-.297+.012*slow));
   float wisp=.5+.22*cos(p.x*13.-t*.14+p.y*38.)+.23*sin(p.y*217.+slow*2.);
   vec4 rootLight=vec4(mix(vec3(.73,.85,.86),vec3(1.,.946,.804),smoothstep(.26,.35,p.y)),(.12*light+mist*(.21+.42*wisp))*world.w);
   o=rootLight;
   return;
  }

  vec3 tint=mix(vec3(.655,.931,1.),vec3(1.,.899,.61),.5+world.z*.5);
  o=vec4(tint,min(.69,alpha)*world.w);
 }
}`;

export { VS, FS, fullVS, sky };
