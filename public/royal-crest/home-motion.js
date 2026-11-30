// Scroll-linked background parallax only. No DOM layout changes or idle loop.
const host=document.body;
const home=host.classList.contains('home-theme')&&document.querySelector('.crest-home');
const landing=host.classList.contains('landing-theme')&&document.querySelector('#quote.hero');
const preference=window.matchMedia('(prefers-reduced-motion: reduce)');
if(home || landing){
  const selectors=home?'.crest-home :is(.home-hero,.home-about,.home-reviews,.home-faq,.home-close),.site-footer':'main > .hero, main > .faq, body > footer';
  const layers=Array.from(document.querySelectorAll(selectors)).map(el=>({el,x:0,y:0,tx:0,ty:0,near:false,initialized:false}));
  let frame=0,running=false,lastTime=0,dirty=true;
  const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
  const measure=()=>{
    const vh=Math.max(1,window.innerHeight);
    const mobile=window.innerWidth<=760;
    const sx=mobile?65:120,sy=mobile?72:135;
    const scroll=Math.max(0,window.scrollY);
    const phase=scroll/Math.max(vh,540);
    for(const l of layers){
      const rect=l.el.getBoundingClientRect();
      l.near=rect.bottom>-vh*.25&&rect.top<vh*1.25;
      if(!l.near){l.initialized=false;continue;}
      const progress=clamp((vh-rect.top)/(vh+rect.height),0,1);
      // Background travels with the scroll but more slowly than the page.
      // Shared horizontal phase keeps the motifs visually coordinated.
      l.tx=sx*Math.sin(phase*.85);
      l.ty=sy*(progress*2-1);
      if(scroll===0&&l.el.matches('.home-hero,.hero')){l.tx=0;l.ty=0;}
      if(!l.initialized){l.x=l.tx;l.y=l.ty;l.initialized=true;}
    }
  };
  const paint=(l)=>{
    l.el.style.setProperty('--crest-flow-x',l.x.toFixed(2)+'px');
    l.el.style.setProperty('--crest-flow-y',l.y.toFixed(2)+'px');
  };
  const tick=(time)=>{
    frame=0;
    if(!running||preference.matches||document.hidden)return;
    if(dirty){dirty=false;measure();}
    const dt=lastTime?Math.min(50,time-lastTime):16.67;
    lastTime=time;
    const blend=1-Math.exp(-dt/110);
    let moving=false;
    for(const l of layers){
      if(!l.near)continue;
      l.x+=(l.tx-l.x)*blend;l.y+=(l.ty-l.y)*blend;
      if(Math.abs(l.tx-l.x)<.1&&Math.abs(l.ty-l.y)<.1){l.x=l.tx;l.y=l.ty;}else moving=true;
      paint(l);
    }
    if(moving)frame=window.requestAnimationFrame(tick);else lastTime=0;
  };
  const schedule=()=>{
    if(!running||preference.matches||document.hidden)return;
    dirty=true;
    if(!frame){lastTime=0;frame=window.requestAnimationFrame(tick);}
  };
  const stop=()=>{
    running=false;
    if(frame)window.cancelAnimationFrame(frame);
    frame=0;lastTime=0;
    host.classList.remove('crest-flow-enabled');
    for(const l of layers){l.initialized=false;l.el.style.removeProperty('--crest-flow-x');l.el.style.removeProperty('--crest-flow-y');}
  };
  const start=()=>{
    if(preference.matches||document.hidden)return;
    running=true;measure();
    for(const l of layers){if(l.near)paint(l);}
    host.classList.add('crest-flow-enabled');
  };
  window.addEventListener('scroll',schedule,{passive:true});
  window.addEventListener('resize',schedule,{passive:true});
  window.addEventListener('pageshow',()=>{if(!running)start();else schedule();});
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){if(frame)window.cancelAnimationFrame(frame);frame=0;lastTime=0;}
    else if(!running)start();else schedule();
  });
  preference.addEventListener('change',()=>{if(preference.matches)stop();else start();});
  start();
}
