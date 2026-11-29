const form = document.querySelector('#royal-quote');
if (form) {
  const company = form.querySelector('[name=company]');
  const companyField = document.querySelector('#company-field');
  const service = form.querySelector('[name=service]');
  const status = form.querySelector('.form-status');
  const button = form.querySelector('button[type=submit]');
  const notes = form.querySelector('[name=notes]');
  const choices = {residential:['Recurring cleaning','Deep cleaning','Move-in / move-out','Vacation rental cleaning','Post-construction cleaning','Other / not sure'],commercial:['Office cleaning','Recurring commercial cleaning','Post-construction cleaning','One-time deep cleaning','Other / not sure']};
  function syncType(){
    const commercial = form.elements.propertyType.value === 'commercial';
    companyField.hidden = !commercial;
    company.disabled = !commercial;
    company.required = commercial;
    service.replaceChildren(new Option('Select a service',''), ...choices[commercial?'commercial':'residential'].map(s=>new Option(s,s)));
    notes.placeholder = commercial ? 'Approximate square footage, facility type, preferred frequency, or special requests.' : 'Tell us about your space, preferred schedule, or special requests.';
  }
  form.querySelectorAll('[name=propertyType]').forEach(r=>r.addEventListener('change',syncType));
  document.querySelectorAll('[data-quote-type]').forEach(a=>a.addEventListener('click',()=>{
    const radio = form.querySelector('[value="'+a.dataset.quoteType+'"]');
    if(radio && !radio.checked){radio.checked=true;syncType();}
  }));
  syncType();
  let id = '';
  let busy = false;
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if(busy || !form.reportValidity())return;
    busy=true; button.disabled=true; status.className='form-status'; status.textContent='Sending your request…';
    const data = Object.fromEntries(new FormData(form));
    id ||= crypto.randomUUID();
    try{
      const res=await fetch('/api/send-email',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...data,source:'main-website',submissionId:id})});
      const result=await res.json().catch(()=>({}));
      if(!res.ok)throw new Error(result.message || 'We could not send your request. Please try again.');
      status.className='form-status success';
      status.textContent=result.preview ? 'Preview successful. No live lead or notification was sent.' : 'Thank you! Your quote request has been received. Our team will be in touch.';
      form.reset(); syncType(); id='';
    }catch(error){
      status.className='form-status error';
      status.textContent=error instanceof Error ? error.message : 'Please try again or call (727) 280-6338.';
    }finally{busy=false;button.disabled=false;}
  });
}
const film = document.querySelector('#brand-film');
if(film){
 fetch('/royal-crest/brand-film.mp4',{method:'HEAD'}).then(response=>{
   if(response.ok && response.headers.get('content-type')?.startsWith('video/')) film.hidden=false;
 }).catch(()=>{});
 const dialog=document.querySelector('#film-dialog');
 const video=dialog?.querySelector('video');
 film.addEventListener('click',()=>{if(!dialog||!video)return;video.src='/royal-crest/brand-film.mp4';dialog.showModal();video.play().catch(()=>{});});
 dialog?.querySelector('button')?.addEventListener('click',()=>dialog.close());
 dialog?.addEventListener('close',()=>{video?.pause();video?.removeAttribute('src');video?.load();});
}
