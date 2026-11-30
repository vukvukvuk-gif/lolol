import {createSign,createHash,timingSafeEqual} from 'node:crypto';

const TZ='America/New_York', DAY=86400000, API='https://discord.com/api/v10';
const snow=v=>typeof v==='string'&&/^\d{17,20}$/.test(v);
const clean=(v,max=100)=>String(v??'').replace(/[\r\n\t]+/g,' ').trim().slice(0,max);
const escape=v=>clean(v).replace(/([\\*_~|<>])/g,'\\$1');
const json=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
const ephemeral=content=>json({type:4,data:{content,flags:64,allowed_mentions:{parse:[]}}});
const formatter=new Intl.DateTimeFormat('en-CA',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const fail=m=>{throw Error(m)};
let cache;

const frequencies={
 once:{label:'One-time'},
 weekly:{label:'Weekly',rule:'RRULE:FREQ=WEEKLY;INTERVAL=1'},
 biweekly:{label:'Every 2 weeks',rule:'RRULE:FREQ=WEEKLY;INTERVAL=2'},
 fourweekly:{label:'Every 4 weeks',rule:'RRULE:FREQ=WEEKLY;INTERVAL=4'},
 monthly:{label:'Monthly',rule:'RRULE:FREQ=MONTHLY;INTERVAL=1'}
};
const frequencyInfo=v=>Object.hasOwn(frequencies,v)?frequencies[v]:null;
export function priceCents(value){
 const text=String(value??'').trim().replace(/^\$/,'');
 if(!/^\d{1,6}(?:\.\d{1,2})?$/.test(text))fail('Enter a valid USD price per visit, e.g. 180 or 180.50.');
 const [whole,fraction='']=text.split('.');
 return Number(whole)*100+Number(fraction.padEnd(2,'0'));
}
const money=c=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(c/100);
function eventPrice(e){
 // Human-editable description takes precedence. A malformed price is unknown, not zero.
 const description=String(e.description??'').replace(/<br\s*\/?>/gi,'\n').replace(/<\/(?:p|div)>/gi,'\n').replace(/<[^>]*>/g,'');
 const line=description.match(/^\s*Price per visit:\s*([^\r\n]*)/im);
 if(line){try{return priceCents(line[1])}catch{return null}}
 const raw=e.extendedProperties?.private?.rccPriceCents;
 return typeof raw==='string'&&/^\d{1,8}$/.test(raw)?Number(raw):null;
}
function eventFrequency(e){
 if(!e.recurringEventId&&!e.recurrence?.length)return 'One-time';
 const f=frequencyInfo(e.extendedProperties?.private?.rccFrequency);
 if(e.recurrence?.length){
  const rule=e.recurrence.find(x=>x.startsWith('RRULE:'));
  if(rule){const parts=Object.fromEntries(rule.slice(6).split(';').map(x=>x.split('=')));
   if(parts.FREQ==='WEEKLY'&&['1','2','4'].includes(parts.INTERVAL||'1'))return frequencies[({1:'weekly',2:'biweekly',4:'fourweekly'})[parts.INTERVAL||'1']].label;
   if(parts.FREQ==='MONTHLY'&&(parts.INTERVAL||'1')==='1')return 'Monthly';
  }
  return 'Recurring';
 }
 return f?.rule?f.label:'Recurring';
}


export function localStart(day,clock){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(clock))fail('Use YYYY-MM-DD and 24-hour HH:MM.');
 const naive=Date.parse(day+'T'+clock+':00Z');if(!Number.isFinite(naive)||new Date(naive).toISOString().slice(0,16)!==day+'T'+clock)fail('Invalid date.');
 const matches=[];
 for(const offset of [4,5]){
  const time=naive+offset*3600000, p=Object.fromEntries(formatter.formatToParts(time).map(x=>[x.type,x.value]));
  if(p.year+'-'+p.month+'-'+p.day===day&&p.hour+':'+p.minute===clock)matches.push(time);
 }
 if(matches.length!==1)fail('This local time is ambiguous or does not exist because of daylight saving time.');
 return matches[0];
}

export function buildJob(values,interactionId,now=Date.now()){
 const customer=clean(values.customer),service=clean(values.service),start=localStart(String(values.date??'').trim(),String(values.start??'').trim());
 const minutes=Number(values.minutes);
 const frequency=values.frequency??'once', option=frequencyInfo(frequency);
 if(!option)fail('Choose a supported cleaning frequency.');
 const cents=values.price===undefined?null:priceCents(values.price);
 if(!customer||!service||!Number.isInteger(minutes)||minutes<15||minutes>720)fail('Enter customer, service, and a duration of 15–720 minutes.');
 if(start<now||start>now+365*DAY)fail('Choose a future time within one year.');
 if(!snow(interactionId))fail('Invalid interaction.');
 return {id:'rcc'+createHash('sha256').update(interactionId).digest('hex').slice(0,48),summary:customer+' — '+service,
  start:{dateTime:new Date(start).toISOString(),timeZone:TZ},end:{dateTime:new Date(start+minutes*60000).toISOString(),timeZone:TZ},
  ...(option.rule?{recurrence:[option.rule]}:{}),
  description:'Royal Crest Cleaning\n'+(cents===null?'':'Price per visit: $'+(cents/100).toFixed(2)+'\n')+'Frequency: '+option.label,
  extendedProperties:{private:{rccInteraction:interactionId,rccFrequency:frequency,...(cents===null?{}:{rccPriceCents:String(cents)})}},visibility:'private'};
}

const controls=()=>[{type:1,components:[{type:2,style:3,label:'Schedule One-time',custom_id:'rcc:schedule:new:v1'},{type:2,style:2,label:'Refresh Calendar',custom_id:'rcc:schedule:refresh:v1'}]},{type:1,components:['weekly','biweekly','fourweekly','monthly'].map(f=>({type:2,style:1,label:frequencies[f].label,custom_id:'rcc:schedule:new:'+f}))}];
export function buildAgenda(events,now=Date.now()){
 const active=events.filter(e=>e.status!=='cancelled');
 const prices=active.map(eventPrice), known=prices.filter(v=>v!==null);
 const lines=[];let size=0;
 for(const e of active){
  const start=e.start?.dateTime,end=e.end?.dateTime;
  const when=start&&end&&Number.isFinite(Date.parse(start))&&Number.isFinite(Date.parse(end))?'<t:'+Math.floor(Date.parse(start)/1000)+':f> – <t:'+Math.floor(Date.parse(end)/1000)+':t>':escape(e.start?.date||'Date unavailable')+' · All day';
  const cents=eventPrice(e);
  const line=when+'\n**'+(escape(e.summary)||'Untitled appointment')+'**\n'+(cents===null?'Price not entered':money(cents)+' / visit')+' · '+eventFrequency(e);
  if(lines.length>=25||size+line.length>3700){lines.push('More appointments available in Google Calendar.');break}
  size+=line.length+2;lines.push(line);
 }
 return {allowed_mentions:{parse:[]},embeds:[{title:'Royal Crest Cleaning — Job Schedule',description:lines.join('\n\n')||'No appointments scheduled in the next 14 days.',fields:[{name:'Scheduled visits',value:String(active.length),inline:true},{name:'Known booked revenue',value:money(known.reduce((a,b)=>a+b,0)),inline:true},{name:'Missing prices',value:String(active.length-known.length),inline:true}],color:0xD4AF37,footer:{text:'RCC schedule v1 • Next 14 days • Refresh to sync Google Calendar'},timestamp:new Date(now).toISOString()}],components:controls()};
}
function configured(c){return c.DISCORD_SCHEDULING_ENABLED==='true'&&snow(c.DISCORD_SCHEDULE_CHANNEL_ID)&&!!c.DISCORD_BOT_TOKEN&&!!c.GOOGLE_CALENDAR_ID&&!!c.GOOGLE_CALENDAR_SERVICE_ACCOUNT_JSON}
const call=(f,u,o={},ms=8000)=>f(u,{...o,signal:AbortSignal.timeout(ms)});
async function token(c,f){
 const creds=JSON.parse(c.GOOGLE_CALENDAR_SERVICE_ACCOUNT_JSON);
 if(!creds.client_email||!creds.private_key)fail('Invalid Google service account configuration.');
 const cacheKey=createHash('sha256').update(c.GOOGLE_CALENDAR_SERVICE_ACCOUNT_JSON).digest('hex');
 if(cache?.key===cacheKey&&cache.expires>Date.now()+60000)return cache.token;
 const iat=Math.floor(Date.now()/1000),enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
 const assertion=enc({alg:'RS256',typ:'JWT'})+'.'+enc({iss:creds.client_email,scope:'https://www.googleapis.com/auth/calendar.events',aud:'https://oauth2.googleapis.com/token',iat,exp:iat+3600});
 const signature=createSign('RSA-SHA256').update(assertion).sign(creds.private_key).toString('base64url');
 const response=await call(f,'https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:assertion+'.'+signature})});
 if(!response.ok)fail('Google authorization failed.');
 const data=await response.json();if(!data.access_token)fail('Google authorization failed.');
 cache={key:cacheKey,token:data.access_token,expires:Date.now()+Math.min(Number(data.expires_in)||3600,3600)*1000};return cache.token;
}
async function google(c,f){
 const access=await token(c,f),base='https://www.googleapis.com/calendar/v3/calendars/'+encodeURIComponent(c.GOOGLE_CALENDAR_ID)+'/events';
 const headers={Authorization:'Bearer '+access,'Content-Type':'application/json'};
 return {
  async list(now){
   const query=new URLSearchParams({timeMin:new Date(now).toISOString(),timeMax:new Date(now+14*DAY).toISOString(),singleEvents:'true',orderBy:'startTime',maxResults:'250'});
   const events=[];let page;
   for(let n=0;n<4;n++){
    if(page)query.set('pageToken',page);
    const response=await call(f,base+'?'+query,{headers});if(!response.ok)fail('Could not read the shared Google Calendar.');
    const data=await response.json();if(!Array.isArray(data.items))fail('Invalid Google response.');
    events.push(...data.items);page=data.nextPageToken;if(!page)return events;
   }
   fail('Calendar has too many appointments to summarize safely.');
  },
  async create(job){
   const response=await call(f,base+'?sendUpdates=none',{method:'POST',headers,body:JSON.stringify(job)});
   if(response.ok)return;
   if(response.status===409){
    const existing=await call(f,base+'/'+job.id,{headers});
    if(existing.ok&&(await existing.json()).extendedProperties?.private?.rccInteraction===job.extendedProperties.private.rccInteraction)return;
   }
   fail('Google did not confirm the booking. Check the calendar before retrying.');
  }
 };
}
async function publish(c,f,now,client,messageId){
 const channel=c.DISCORD_SCHEDULE_CHANNEL_ID,base=API+'/channels/'+channel+'/messages';
 const headers={Authorization:'Bot '+c.DISCORD_BOT_TOKEN,'Content-Type':'application/json'};
 const agenda=buildAgenda(await client.list(now),now);
 if(messageId){
  if(!snow(messageId))fail('Invalid schedule message ID.');
  const old=await call(f,base+'/'+messageId,{headers});if(!old.ok)fail('Could not verify schedule message.');
  const m=await old.json();
  if(m.channel_id!==channel||!m.author?.bot||!m.embeds?.[0]?.footer?.text?.startsWith('RCC schedule v1'))fail('Not an authorized schedule message.');
 }else{agenda.nonce='rccsched'+channel.slice(-15);agenda.enforce_nonce=true}
 const r=await call(f,base+(messageId?'/'+messageId:''),{method:messageId?'PATCH':'POST',headers,body:JSON.stringify(agenda)});
 if(!r.ok)fail('Discord schedule update failed.');
 const m=await r.json();if(!snow(m.id)||m.channel_id!==channel)fail('Discord did not confirm schedule delivery.');
 return m.id;
}
function modal(messageId,frequency='once'){
 const row=(id,label,placeholder,max_length)=>({type:1,components:[{type:4,style:1,custom_id:id,label,placeholder,max_length,required:true}]});
 return {type:9,data:{custom_id:'rcc:schedule:submit:'+messageId+':'+frequency,title:'Schedule '+frequencies[frequency].label+' job',components:[
  row('customer','Customer name','John Smith',100),row('service','Cleaning service','Deep cleaning',100),
  row('appointment','Date and time (Eastern)','2027-01-05 09:00',16),row('minutes','Duration in minutes','180',3),row('price','Price per visit (USD)','180.00',10)
 ]}};
}

export function isScheduleAction(i){return typeof i?.data?.custom_id==='string'&&i.data.custom_id.startsWith('rcc:schedule:')}
export async function handleScheduleInteraction(i,c,f=fetch,now=Date.now(),authorized=false){
 if(!configured(c))return ephemeral('Scheduling is not enabled or configured.');
 if(!authorized||!snow(i.guild_id)||i.channel_id!==c.DISCORD_SCHEDULE_CHANNEL_ID||!snow(i.application_id))return ephemeral('You do not have permission to manage the schedule.');
 const action=i.data.custom_id,msg=i.message;
 const trustedMessage=msg&&snow(msg.id)&&msg.channel_id===i.channel_id&&msg.author?.id===i.application_id&&msg.author?.bot===true&&msg.embeds?.[0]?.footer?.text?.startsWith('RCC schedule v1')&&(!c.DISCORD_SCHEDULE_MESSAGE_ID||msg.id===c.DISCORD_SCHEDULE_MESSAGE_ID);
 if(!trustedMessage)return ephemeral('This is not the authorized schedule message.');
 if(i.type===3&&action.startsWith('rcc:schedule:new:')){
  const f=action.slice('rcc:schedule:new:'.length);
  if(f==='v1')return json(modal(msg.id));
  if(frequencyInfo(f)?.rule)return json(modal(msg.id,f));
  return ephemeral('Unknown cleaning frequency.');
 }
 let job;
 const prefix='rcc:schedule:submit:'+msg.id+':';
 if(i.type===5&&action.startsWith(prefix)){
  const fields={};for(const row of i.data.components||[])for(const input of row.components||[])if(input.type===4)fields[input.custom_id]=input.value;
  const match=/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})$/.exec(String(fields.appointment??'').trim());
  if(!match)return ephemeral('Enter date and time like 2027-01-05 09:00.');
  try{job=buildJob({...fields,date:match[1],start:match[2],price:fields.price??'',frequency:action.slice(prefix.length)},i.id,now)}catch(e){return ephemeral(e.message)}
 }else if(i.type!==3||action!=='rcc:schedule:refresh:v1')return ephemeral('Unknown scheduling action.');
 if(!snow(i.id)||typeof i.token!=='string'||!i.token||i.token.length>300)return ephemeral('Invalid interaction.');
 // Acknowledge via Discord REST before performing Google network operations.
 const ack=await call(f,API+'/interactions/'+i.id+'/'+encodeURIComponent(i.token)+'/callback',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:5,data:{flags:64}})},1500);
 if(!ack.ok)return new Response(null,{status:202});
 let content,created=false;
 try{
  const client=await google(c,f);
  if(job){await client.create(job);created=true}
  await publish(c,f,now,client,msg.id);
  content=job?'Job scheduled in Google Calendar and Discord.':'Schedule refreshed from Google Calendar.';
 }catch{content=created?'Job was saved in Google Calendar, but the Discord agenda could not refresh. Press Refresh Calendar.':'Operation could not be confirmed. Check Google Calendar and the schedule channel before retrying.'}
 try{await call(f,API+'/webhooks/'+i.application_id+'/'+encodeURIComponent(i.token)+'/messages/@original',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({content,allowed_mentions:{parse:[]}})})}catch{}
 return new Response(null,{status:202});
}

export async function handleScheduleAdmin(request,c,f=fetch,now=Date.now()){
 if(request.method!=='POST')return json({error:'Use POST'},405);
 const expected=c.DISCORD_SCHEDULE_ADMIN_SECRET||'',provided=request.headers.get('authorization')||'';
 const a=Buffer.from('Bearer '+expected),b=Buffer.from(provided);
 if(expected.length<32||a.length!==b.length||!timingSafeEqual(a,b))return json({error:'Unauthorized'},401);
 if(!configured(c))return json({error:'Scheduling is not configured'},503);
 try{
  const client=await google(c,f),id=await publish(c,f,now,client,c.DISCORD_SCHEDULE_MESSAGE_ID);
  return json({ok:true,messageId:id,needsMessageId:!c.DISCORD_SCHEDULE_MESSAGE_ID});
 }catch{return json({error:'Could not publish schedule. Check Google sharing, Discord permissions and environment settings.'},502)}
}
+(cents/100).toFixed(2)+'\n')+'Frequency: '+option.label,
  extendedProperties:{private:{rccInteraction:interactionId,rccFrequency:frequency,...(cents===null?{}:{rccPriceCents:String(cents)})}},visibility:'private'};
}

const controls=()=>[{type:1,components:[{type:2,style:3,label:'Schedule Job',custom_id:'rcc:schedule:new:v1'},{type:2,style:2,label:'Refresh Calendar',custom_id:'rcc:schedule:refresh:v1'}]}];
export function buildAgenda(events,now=Date.now()){
 const lines=[];let size=0;
 for(const e of events){
  if(e.status==='cancelled')continue;
  const start=e.start?.dateTime,end=e.end?.dateTime;
  const when=start&&end&&Number.isFinite(Date.parse(start))&&Number.isFinite(Date.parse(end))?'<t:'+Math.floor(Date.parse(start)/1000)+':f> – <t:'+Math.floor(Date.parse(end)/1000)+':t>':escape(e.start?.date||'Date unavailable')+' · All day';
  const line=when+'\n**'+(escape(e.summary)||'Untitled appointment')+'**';
  if(lines.length>=25||size+line.length>3700){lines.push('More appointments available in Google Calendar.');break}
  size+=line.length+2;lines.push(line);
 }
 return {allowed_mentions:{parse:[]},embeds:[{title:'Royal Crest Cleaning — Job Schedule',description:lines.join('\n\n')||'No appointments scheduled in the next 14 days.',color:0xD4AF37,footer:{text:'RCC schedule v1 • Next 14 days • Refresh to sync Google Calendar'},timestamp:new Date(now).toISOString()}],components:controls()};
}
function configured(c){return c.DISCORD_SCHEDULING_ENABLED==='true'&&snow(c.DISCORD_SCHEDULE_CHANNEL_ID)&&!!c.DISCORD_BOT_TOKEN&&!!c.GOOGLE_CALENDAR_ID&&!!c.GOOGLE_CALENDAR_SERVICE_ACCOUNT_JSON}
const call=(f,u,o={},ms=8000)=>f(u,{...o,signal:AbortSignal.timeout(ms)});
async function token(c,f){
 const creds=JSON.parse(c.GOOGLE_CALENDAR_SERVICE_ACCOUNT_JSON);
 if(!creds.client_email||!creds.private_key)fail('Invalid Google service account configuration.');
 const cacheKey=createHash('sha256').update(c.GOOGLE_CALENDAR_SERVICE_ACCOUNT_JSON).digest('hex');
 if(cache?.key===cacheKey&&cache.expires>Date.now()+60000)return cache.token;
 const iat=Math.floor(Date.now()/1000),enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
 const assertion=enc({alg:'RS256',typ:'JWT'})+'.'+enc({iss:creds.client_email,scope:'https://www.googleapis.com/auth/calendar.events',aud:'https://oauth2.googleapis.com/token',iat,exp:iat+3600});
 const signature=createSign('RSA-SHA256').update(assertion).sign(creds.private_key).toString('base64url');
 const response=await call(f,'https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:assertion+'.'+signature})});
 if(!response.ok)fail('Google authorization failed.');
 const data=await response.json();if(!data.access_token)fail('Google authorization failed.');
 cache={key:cacheKey,token:data.access_token,expires:Date.now()+Math.min(Number(data.expires_in)||3600,3600)*1000};return cache.token;
}
async function google(c,f){
 const access=await token(c,f),base='https://www.googleapis.com/calendar/v3/calendars/'+encodeURIComponent(c.GOOGLE_CALENDAR_ID)+'/events';
 const headers={Authorization:'Bearer '+access,'Content-Type':'application/json'};
 return {
  async list(now){
   const query=new URLSearchParams({timeMin:new Date(now).toISOString(),timeMax:new Date(now+14*DAY).toISOString(),singleEvents:'true',orderBy:'startTime',maxResults:'250'});
   const response=await call(f,base+'?'+query,{headers});if(!response.ok)fail('Could not read the shared Google Calendar.');
   const data=await response.json();if(!Array.isArray(data.items))fail('Invalid Google response.');
   return data.items;
  },
  async create(job){
   const response=await call(f,base+'?sendUpdates=none',{method:'POST',headers,body:JSON.stringify(job)});
   if(response.ok)return;
   if(response.status===409){
    const existing=await call(f,base+'/'+job.id,{headers});
    if(existing.ok&&(await existing.json()).extendedProperties?.private?.rccInteraction===job.extendedProperties.private.rccInteraction)return;
   }
   fail('Google did not confirm the booking. Check the calendar before retrying.');
  }
 };
}
async function publish(c,f,now,client,messageId){
 const channel=c.DISCORD_SCHEDULE_CHANNEL_ID,base=API+'/channels/'+channel+'/messages';
 const headers={Authorization:'Bot '+c.DISCORD_BOT_TOKEN,'Content-Type':'application/json'};
 const agenda=buildAgenda(await client.list(now),now);
 if(messageId){
  if(!snow(messageId))fail('Invalid schedule message ID.');
  const old=await call(f,base+'/'+messageId,{headers});if(!old.ok)fail('Could not verify schedule message.');
  const m=await old.json();
  if(m.channel_id!==channel||!m.author?.bot||!m.embeds?.[0]?.footer?.text?.startsWith('RCC schedule v1'))fail('Not an authorized schedule message.');
 }else{agenda.nonce='rccsched'+channel.slice(-15);agenda.enforce_nonce=true}
 const r=await call(f,base+(messageId?'/'+messageId:''),{method:messageId?'PATCH':'POST',headers,body:JSON.stringify(agenda)});
 if(!r.ok)fail('Discord schedule update failed.');
 const m=await r.json();if(!snow(m.id)||m.channel_id!==channel)fail('Discord did not confirm schedule delivery.');
 return m.id;
}
function modal(messageId){
 const row=(id,label,placeholder,max_length)=>({type:1,components:[{type:4,style:1,custom_id:id,label,placeholder,max_length,required:true}]});
 return {type:9,data:{custom_id:'rcc:schedule:submit:'+messageId,title:'Schedule cleaning job',components:[
  row('customer','Customer name','John Smith',100),row('service','Cleaning service','Deep cleaning',100),
  row('date','Date (YYYY-MM-DD)','2027-01-05',10),row('start','Start time (24-hour Eastern)','09:00',5),row('minutes','Duration in minutes','180',3)
 ]}};
}

export function isScheduleAction(i){return typeof i?.data?.custom_id==='string'&&i.data.custom_id.startsWith('rcc:schedule:')}
export async function handleScheduleInteraction(i,c,f=fetch,now=Date.now(),authorized=false){
 if(!configured(c))return ephemeral('Scheduling is not enabled or configured.');
 if(!authorized||!snow(i.guild_id)||i.channel_id!==c.DISCORD_SCHEDULE_CHANNEL_ID||!snow(i.application_id))return ephemeral('You do not have permission to manage the schedule.');
 const action=i.data.custom_id,msg=i.message;
 const trustedMessage=msg&&snow(msg.id)&&msg.channel_id===i.channel_id&&msg.author?.id===i.application_id&&msg.author?.bot===true&&msg.embeds?.[0]?.footer?.text?.startsWith('RCC schedule v1')&&(!c.DISCORD_SCHEDULE_MESSAGE_ID||msg.id===c.DISCORD_SCHEDULE_MESSAGE_ID);
 if(!trustedMessage)return ephemeral('This is not the authorized schedule message.');
 if(i.type===3&&action==='rcc:schedule:new:v1')return json(modal(msg.id));
 let job;
 if(i.type===5&&action==='rcc:schedule:submit:'+msg.id){
  const fields={};for(const row of i.data.components||[])for(const input of row.components||[])if(input.type===4)fields[input.custom_id]=input.value;
  try{job=buildJob(fields,i.id,now)}catch(e){return ephemeral(e.message)}
 }else if(i.type!==3||action!=='rcc:schedule:refresh:v1')return ephemeral('Unknown scheduling action.');
 if(!snow(i.id)||typeof i.token!=='string'||!i.token||i.token.length>300)return ephemeral('Invalid interaction.');
 // Acknowledge via Discord REST before performing Google network operations.
 const ack=await call(f,API+'/interactions/'+i.id+'/'+encodeURIComponent(i.token)+'/callback',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:5,data:{flags:64}})},1500);
 if(!ack.ok)return new Response(null,{status:202});
 let content,created=false;
 try{
  const client=await google(c,f);
  if(job){await client.create(job);created=true}
  await publish(c,f,now,client,msg.id);
  content=job?'Job scheduled in Google Calendar and Discord.':'Schedule refreshed from Google Calendar.';
 }catch{content=created?'Job was saved in Google Calendar, but the Discord agenda could not refresh. Press Refresh Calendar.':'Operation could not be confirmed. Check Google Calendar and the schedule channel before retrying.'}
 try{await call(f,API+'/webhooks/'+i.application_id+'/'+encodeURIComponent(i.token)+'/messages/@original',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({content,allowed_mentions:{parse:[]}})})}catch{}
 return new Response(null,{status:202});
}

export async function handleScheduleAdmin(request,c,f=fetch,now=Date.now()){
 if(request.method!=='POST')return json({error:'Use POST'},405);
 const expected=c.DISCORD_SCHEDULE_ADMIN_SECRET||'',provided=request.headers.get('authorization')||'';
 const a=Buffer.from('Bearer '+expected),b=Buffer.from(provided);
 if(expected.length<32||a.length!==b.length||!timingSafeEqual(a,b))return json({error:'Unauthorized'},401);
 if(!configured(c))return json({error:'Scheduling is not configured'},503);
 try{
  const client=await google(c,f),id=await publish(c,f,now,client,c.DISCORD_SCHEDULE_MESSAGE_ID);
  return json({ok:true,messageId:id,needsMessageId:!c.DISCORD_SCHEDULE_MESSAGE_ID});
 }catch{return json({error:'Could not publish schedule. Check Google sharing, Discord permissions and environment settings.'},502)}
}
