// Slow, user-controllable review carousel. Static horizontal scrolling works without JS.
const root=document.querySelector('[data-review-carousel]');
if(root){
 const track=root.querySelector('.review-track'),slides=[...root.querySelectorAll('.review-slide')],dots=[...root.querySelectorAll('[data-review-dot]')],controls=root.querySelector('.review-controls'),dotbar=root.querySelector('.review-dots'),pause=root.querySelector('[data-review-pause]'),position=root.querySelector('.review-position');
 if(track&&slides.length&&controls&&dotbar&&pause&&position){
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  let active=0,timer=null,manualPause=motion.matches,hover=false,focus=false,inView=false,scrollTimer=null;
  const stop=()=>{if(timer!==null)clearTimeout(timer);timer=null;};
  const sync=()=>{position.textContent=String(active+1).padStart(2,'0')+' / '+String(slides.length).padStart(2,'0');dots.forEach((dot,i)=>{if(i===active)dot.setAttribute('aria-current','true');else dot.removeAttribute('aria-current');});pause.setAttribute('aria-pressed',String(manualPause));pause.setAttribute('aria-label',manualPause?'Resume automatic review rotation':'Pause automatic review rotation');};
  const schedule=()=>{stop();if(manualPause||hover||focus||!inView||document.hidden)return;timer=setTimeout(()=>go(active+1),14000);};
  const go=(i,instant=false)=>{active=(i+slides.length)%slides.length;const left=slides[active].offsetLeft-slides[0].offsetLeft;track.scrollTo({left,behavior:instant||motion.matches||active===0&&i>=slides.length?'auto':'smooth'});sync();schedule();};
  controls.hidden=false;dotbar.hidden=false;
  root.querySelector('[data-review-prev]')?.addEventListener('click',()=>go(active-1));
  root.querySelector('[data-review-next]')?.addEventListener('click',()=>go(active+1));
  pause.addEventListener('click',()=>{manualPause=!manualPause;sync();schedule();});
  dots.forEach((dot,i)=>dot.addEventListener('click',()=>go(i)));
  root.addEventListener('mouseenter',()=>{hover=true;stop();});root.addEventListener('mouseleave',()=>{hover=false;schedule();});
  root.addEventListener('focusin',()=>{focus=true;stop();});root.addEventListener('focusout',e=>{if(!root.contains(e.relatedTarget)){focus=false;schedule();}});
  track.addEventListener('keydown',e=>{if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();go(active+(e.key==='ArrowRight'?1:-1));}});
  track.addEventListener('scroll',()=>{clearTimeout(scrollTimer);scrollTimer=setTimeout(()=>{let best=0;let distance=Infinity;slides.forEach((s,i)=>{const d=Math.abs(s.offsetLeft-slides[0].offsetLeft-track.scrollLeft);if(d<distance){best=i;distance=d;}});active=best;sync();schedule();},150);},{passive:true});
  document.addEventListener('visibilitychange',schedule);
  motion.addEventListener('change',e=>{manualPause=e.matches;sync();schedule();});
  if('IntersectionObserver'in window)new IntersectionObserver(([e])=>{inView=e.isIntersecting;schedule();},{threshold:.15}).observe(root);else inView=true;
  // Resize without animation, preserving the selected review.
  window.addEventListener('resize',()=>go(active,true),{passive:true});
  sync();schedule();
 }
}
