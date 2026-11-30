// Royal Crest Coastal Flow: one shared scroll phase for existing background motifs.
// No new DOM elements, no foreground animations, no continuous idle animation.
const host=document.body;
const home=document.querySelector('.crest-home');
const preference=window.matchMedia('(prefers-reduced-motion: reduce)');
if(home && host.classList.contains('home-theme')){
  let frame=0, running=false, x=0, y=0, targetX=0, targetY=0, lastTime=0;
  const getTarget=()=>{
    const unit=Math.max(window.innerHeight,540);
    const phase=Math.max(0,window.scrollY)/unit;
    const mobile=window.innerWidth<=760;
    // Gentle, bounded, coordinated movement. At the top the original motif placement is exact.
    targetX=(mobile?24:48)*Math.sin(phase*.95);
    targetY=(mobile?14:29)*Math.sin(phase*.68);
  };
  const paint=()=>{
    host.style.setProperty('--crest-flow-x',x.toFixed(2)+'px');
    host.style.setProperty('--crest-flow-y',y.toFixed(2)+'px');
  };
  const tick=(time)=>{
    frame=0;
    if(!running||preference.matches||document.hidden)return;
    const dt=lastTime?Math.min(50,time-lastTime):16.67;
    lastTime=time;
    const blend=1-Math.exp(-dt/145);
    x+=(targetX-x)*blend;
    y+=(targetY-y)*blend;
    if(Math.abs(targetX-x)<.08&&Math.abs(targetY-y)<.08){
      x=targetX;y=targetY;paint();lastTime=0;return;
    }
    paint();
    frame=window.requestAnimationFrame(tick);
  };
  const schedule=()=>{
    if(!running||preference.matches||document.hidden)return;
    getTarget();
    if(!frame){lastTime=0;frame=window.requestAnimationFrame(tick);}
  };
  const stop=()=>{
    running=false;
    if(frame)window.cancelAnimationFrame(frame);
    frame=0;lastTime=0;x=0;y=0;targetX=0;targetY=0;
    host.classList.remove('crest-flow-enabled');
    host.style.removeProperty('--crest-flow-x');
    host.style.removeProperty('--crest-flow-y');
  };
  const start=()=>{
    if(preference.matches||document.hidden)return;
    running=true;getTarget();x=targetX;y=targetY;paint();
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
