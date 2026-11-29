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
