// Homepage-only motion. Content stays visible without JS and before intersection.
const home=document.querySelector('.crest-home');
const motion=window.matchMedia('(prefers-reduced-motion: reduce)');
if(home && 'IntersectionObserver' in window){
  let observer=null;
  const animated=new WeakSet();
  const revealSelectors=[
    '.home-services .home-heading','.home-service',
    '.home-about-photo','.home-about-copy',
    '.home-process .home-heading','.process-grid li',
    '.review-heading','.home-area-grid>div','.home-area-grid>ul',
    '.home-faq-grid>div','.home-close-inner'
  ].join(',');
  const driftSelectors='.home-hero,.home-about,.home-reviews,.home-faq,.home-close';
  const clearMotion=()=>{
    observer?.disconnect();
    home.querySelectorAll('.crest-enter,.crest-drift,.crest-signature-in').forEach(el=>el.classList.remove('crest-enter','crest-drift','crest-signature-in'));
  };
  const enable=()=>{
    if(motion.matches)return;
    const signature=home.querySelector('.hero-signature');
    if(signature&&!animated.has(signature)){signature.classList.add('crest-signature-in');animated.add(signature);}
    observer=new IntersectionObserver(entries=>{
      for(const entry of entries){
        if(!entry.isIntersecting)continue;
        const el=entry.target;
        observer.unobserve(el);
        if(animated.has(el)||motion.matches)continue;
        animated.add(el);
        // Don't animate controls while keyboard focus is inside the region.
        if(el.contains(document.activeElement))continue;
        if(el.matches(driftSelectors)){el.classList.add('crest-drift');continue;}
        if(el.matches('.home-service,.process-grid li')){
          const siblings=Array.from(el.parentElement.children);
          el.style.setProperty('--crest-delay',Math.min(siblings.indexOf(el)*65,130)+'ms');
        }
        el.classList.add('crest-enter');
      }
    },{threshold:0.10});
    home.querySelectorAll(revealSelectors+','+driftSelectors).forEach(el=>{if(!animated.has(el))observer.observe(el);});
  };
  enable();
  motion.addEventListener('change',()=>{clearMotion();if(!motion.matches)enable();});
}
