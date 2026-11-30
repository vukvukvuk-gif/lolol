import {customerBookingComponents} from './discord-customer.mjs';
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
class ScheduleError extends Error {
 constructor(stage,status=null,providerCode=null){super(stage);this.stage=stage;this.status=status;this.providerCode=providerCode;}
}
async function checkedResponse(f,url,options,stage){
 let r;
 try{r=await call(f,url,options)}catch{throw new ScheduleError(stage+'_NETWORK')}
 if(!r.ok){
  let providerCode=null;
  try{const b=await r.json();if(Number.isSafeInteger(b?.code))providerCode=b.code;else if(Number.isSafeInteger(b?.error?.code))providerCode=b.error.code}catch{}
  throw new ScheduleError(stage,r.status,providerCode);
 }
 return r;
}
async function checkedJson(r,stage){
 try{return await r.json()}catch{throw new ScheduleError(stage+'_INVALID_RESPONSE')}
}
function diagnostics(error){
 return error instanceof ScheduleError?{stage:error.stage,upstreamStatus:error.status,providerCode:error.providerCode}:{stage:'UNEXPECTED_INTERNAL_ERROR'};
}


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
 const line=[...description.matchAll(/^[ \t]*Price per visit:[ \t]*([^\r\n]*)/gim)].at(-1);
 if(line){try{return priceCents(line[1])}catch{return null}}
 const raw=e.extendedProperties?.private?.rccPriceCents;
 return typeof raw==='string'&&/^\d{1,8}$/.test(raw)?Number(raw):null;
}
function cleanerOf(e){
 const desc=String(e?.description??'').replace(/<br\s*\/?>/gi,'\n').replace(/<\/(?:p|div)>/gi,'\n').replace(/<[^>]*>/g,'');
 const line=[...desc.matchAll(/^[ \t]*Assigned cleaner:[ \t]*([^\r\n]*)/gim)].at(-1);
 const value=clean(line?line[1]:e?.extendedProperties?.private?.rccCleaner,80);
 return /^(unassigned|none)$/i.test(value)?'':value;
}
const cleanerKey=e=>cleanerOf(e).normalize('NFKC').toLowerCase();
export function hasCleanerConflict(candidate,events){
 const key=cleanerKey(candidate),start=Date.parse(candidate.start?.dateTime),end=Date.parse(candidate.end?.dateTime);
 if(!key||!Number.isFinite(start)||!Number.isFinite(end))return false;
 return events.some(e=>e.id!==candidate.id&&e.status!=='cancelled'&&cleanerKey(e)===key&&Date.parse(e.start?.dateTime)<end&&Date.parse(e.end?.dateTime)>start);
}
function eventFrequency(e){
 if(e.rccSeriesUnavailable)return 'Recurring (series unavailable)';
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

const editableEvent=e=>e?.status!=='cancelled'&&typeof e?.id==='string'&&typeof e.etag==='string'&&!!e.etag&&!!e.start?.dateTime&&!!e.end?.dateTime&&!e.attendees?.length&&(!e.eventType||e.eventType==='default')&&!e.locked;
export const visitKey=e=>createHash('sha256').update(JSON.stringify([e.id,e.etag])).digest('hex').slice(0,32);
function visitOptions(events){
 return events.filter(editableEvent).slice(0,25).map(e=>({
  label:clean(e.summary,100)||'Untitled cleaning',
  description:clean(formatter.format(new Date(e.start.dateTime))+' Eastern',100),
  value:visitKey(e)
 }));
}
function manageRows(events){
 const options=visitOptions(events);
 if(!options.length)return [];
 return [['edit','Edit or reschedule one visit'],['cancel','Cancel one visit']].map(([action,placeholder])=>({type:1,components:[{type:3,custom_id:'rcc:schedule:manage:'+action,placeholder,min_values:1,max_values:1,options}]}));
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
  const line=when+'\n**'+(escape(e.summary)||'Untitled appointment')+'**\n'+(cents===null?'Price not entered':money(cents)+' / visit')+' · '+eventFrequency(e)+'\nCleaner: '+(escape(cleanerOf(e))||'Unassigned')+(hasCleanerConflict(e,active)?' · **Scheduling conflict**':'');
  if(lines.length>=25||size+line.length>3700){lines.push('More appointments available in Google Calendar.');break}
  size+=line.length+2;lines.push(line);
 }
 return {allowed_mentions:{parse:[]},embeds:[{title:'Royal Crest Cleaning — Job Schedule',description:lines.join('\n\n')||'No appointments scheduled in the next 14 days.',fields:[{name:'Scheduled visits',value:String(active.length),inline:true},{name:'Known booked revenue',value:money(known.reduce((a,b)=>a+b,0)),inline:true},{name:'Missing prices',value:String(active.length-known.length),inline:true}],color:0xD4AF37,footer:{text:'RCC schedule v1 • Next 14 days • Refresh to sync Google Calendar'},timestamp:new Date(now).toISOString()}],components:[...controls(),...manageRows(active)]};
}
function configured(c){return c.DISCORD_SCHEDULING_ENABLED==='true'&&snow(c.DISCORD_SCHEDULE_CHANNEL_ID)&&!!c.DISCORD_BOT_TOKEN&&!!c.GOOGLE_CALENDAR_ID&&!!c.GOOGLE_CALENDAR_SERVICE_ACCOUNT_JSON}
const call=(f,u,o={},ms=8000)=>f(u,{...o,signal:AbortSignal.timeout(ms)});
async function token(c,f){
 let creds;
 try{creds=JSON.parse(c.GOOGLE_CALENDAR_SERVICE_ACCOUNT_JSON)}catch{throw new ScheduleError('GOOGLE_CREDENTIALS_INVALID_JSON')}
 if(!creds?.client_email||!creds?.private_key)throw new ScheduleError('GOOGLE_CREDENTIALS_MISSING_FIELDS');
 const cacheKey=createHash('sha256').update(c.GOOGLE_CALENDAR_SERVICE_ACCOUNT_JSON).digest('hex');
 if(cache?.key===cacheKey&&cache.expires>Date.now()+60000)return cache.token;
 const iat=Math.floor(Date.now()/1000),enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
 const assertion=enc({alg:'RS256',typ:'JWT'})+'.'+enc({iss:creds.client_email,scope:'https://www.googleapis.com/auth/calendar.events',aud:'https://oauth2.googleapis.com/token',iat,exp:iat+3600});
 let signature;
 try{signature=createSign('RSA-SHA256').update(assertion).sign(creds.private_key).toString('base64url')}catch{throw new ScheduleError('GOOGLE_PRIVATE_KEY_INVALID')}
 const response=await checkedResponse(f,'https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:assertion+'.'+signature})},'GOOGLE_TOKEN');
 const data=await checkedJson(response,'GOOGLE_TOKEN');if(!data?.access_token)throw new ScheduleError('GOOGLE_TOKEN_MISSING');
 cache={key:cacheKey,token:data.access_token,expires:Date.now()+Math.min(Number(data.expires_in)||3600,3600)*1000};return cache.token;
}
async function google(c,f){
 const access=await token(c,f),base='https://www.googleapis.com/calendar/v3/calendars/'+encodeURIComponent(c.GOOGLE_CALENDAR_ID)+'/events';
 const headers={Authorization:'Bearer '+access,'Content-Type':'application/json'};
 return {
  async list(now,end=now+14*DAY){
   const query=new URLSearchParams({timeMin:new Date(now).toISOString(),timeMax:new Date(end).toISOString(),singleEvents:'true',orderBy:'startTime',maxResults:'250'});
   const events=[];let page;
   for(let n=0;n<4;n++){
    if(page)query.set('pageToken',page);
    const response=await checkedResponse(f,base+'?'+query,{headers},'GOOGLE_LIST_EVENTS');
    const data=await checkedJson(response,'GOOGLE_LIST_EVENTS');if(!Array.isArray(data?.items))throw new ScheduleError('GOOGLE_LIST_INVALID_ITEMS');
    events.push(...data.items);page=data.nextPageToken;if(!page)return events;
   }
   throw new ScheduleError('GOOGLE_LIST_PAGE_LIMIT');
  },
  async get(eventId){
   const r=await checkedResponse(f,base+'/'+encodeURIComponent(eventId),{headers},'GOOGLE_GET_EVENT');
   return checkedJson(r,'GOOGLE_GET_EVENT');
  },
  async change(event,patch){
   const options={method:patch?'PATCH':'DELETE',headers:{...headers,'If-Match':event.etag}};
   if(patch)options.body=JSON.stringify(patch);
   await checkedResponse(f,base+'/'+encodeURIComponent(event.id)+'?sendUpdates=none',options,patch?'GOOGLE_EDIT_VISIT':'GOOGLE_CANCEL_VISIT');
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
 const events=await client.list(now);
 // Resolve actual recurrence from the series master, not stale creation metadata.
 const masters=[...new Set(events.map(e=>e.recurringEventId).filter(Boolean))];
 const series=new Map();
 for(let n=0;n<Math.min(masters.length,32);n+=8){
  await Promise.all(masters.slice(n,n+8).map(async id=>{
   try{const e=await client.get(id);series.set(id,e.recurrence||[])}catch{series.set(id,null)}
  }));
 }
 const display=events.map(e=>e.recurringEventId?{...e,recurrence:series.get(e.recurringEventId)||[],rccSeriesUnavailable:!series.get(e.recurringEventId)?.length}:e);
 let agenda;try{agenda=buildAgenda(display,now)}catch{throw new ScheduleError('AGENDA_RENDER')}
 if(messageId){
  if(!snow(messageId))throw new ScheduleError('DISCORD_MESSAGE_ID_INVALID');
  const old=await checkedResponse(f,base+'/'+messageId,{headers},'DISCORD_READ_MESSAGE');
  const m=await checkedJson(old,'DISCORD_READ_MESSAGE');
  if(m?.channel_id!==channel||!m.author?.bot||!m.embeds?.[0]?.footer?.text?.startsWith('RCC schedule v1'))throw new ScheduleError('DISCORD_MESSAGE_NOT_RECOGNIZED');
 }else{agenda.nonce='rccsched'+channel.slice(-15);agenda.enforce_nonce=true}
 const r=await checkedResponse(f,base+(messageId?'/'+messageId:''),{method:messageId?'PATCH':'POST',headers,body:JSON.stringify(agenda)},messageId?'DISCORD_UPDATE_MESSAGE':'DISCORD_CREATE_MESSAGE');
 const m=await checkedJson(r,'DISCORD_WRITE_MESSAGE');if(!snow(m?.id)||m.channel_id!==channel)throw new ScheduleError('DISCORD_WRITE_UNCONFIRMED');
 return m.id;
}
export function editVisitPatch(event,fields,now=Date.now()){
 if(!editableEvent(event))fail('This visit is not editable from Discord.');
 const patch={};
 const title=String(fields.title??'').trim(),appointment=String(fields.appointment??'').trim(),duration=String(fields.minutes??'').trim(),price=String(fields.price??'').trim();
 if(title)patch.summary=clean(title,200);
 if(appointment||duration){
  let start=Date.parse(event.start.dateTime),minutes=(Date.parse(event.end.dateTime)-start)/60000;
  if(appointment){
   const match=/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})$/.exec(appointment);
   if(!match)fail('Use YYYY-MM-DD HH:MM in Eastern time.');
   start=localStart(match[1],match[2]);
  }
  if(duration)minutes=Number(duration);
  if(!Number.isFinite(start)||start<now||start>now+365*DAY||!Number.isInteger(minutes)||minutes<15||minutes>720)fail('Choose a future appointment and a duration of 15–720 minutes.');
  patch.start={dateTime:new Date(start).toISOString(),timeZone:TZ};
  patch.end={dateTime:new Date(start+minutes*60000).toISOString(),timeZone:TZ};
 }
 if(price){
  const cents=priceCents(price);
  // Append a canonical override; preserve existing description and private fields.
  const old=String(event.description??'');
  const sep=/<[a-z][^>]*>/i.test(old)?'<br>':'\n';
  patch.description=old+(old?sep:'')+'Price per visit: $'+(cents/100).toFixed(2);
  patch.extendedProperties={private:{...(event.extendedProperties?.private||{}),rccPriceCents:String(cents)}};
  if(event.extendedProperties?.shared)patch.extendedProperties.shared=event.extendedProperties.shared;
 }
 const cleaner=String(fields.cleaner??'').trim();
 if(cleaner){
  if(cleaner.length>80||/[\r\n<>]/.test(cleaner))fail('Enter a cleaner name or UNASSIGNED.');
  const name=/^(unassigned|none)$/i.test(cleaner)?'Unassigned':cleaner;
  const old=String(patch.description??event.description??'');
  const sep=/<[a-z][^>]*>/i.test(old)?'<br>':'\n';
  patch.description=old+(old?sep:'')+'Assigned cleaner: '+name;
  patch.extendedProperties={private:{...(event.extendedProperties?.private||{}),...(patch.extendedProperties?.private||{}),rccCleaner:name}};
  if(event.extendedProperties?.shared)patch.extendedProperties.shared=event.extendedProperties.shared;
 }
 if(!Object.keys(patch).length)fail('Enter at least one change.');
 return patch;
}
function manageModal(messageId,action,key){
 const row=(id,label,placeholder,max_length,required=false)=>({type:1,components:[{type:4,style:1,custom_id:id,label,placeholder,max_length,required}]});
 return {type:9,data:{custom_id:'rcc:schedule:visit:'+messageId+':'+action+':'+key,title:action==='cancel'?'Cancel this visit':'Edit this visit',components:action==='cancel'?[row('confirm','Type CANCEL to remove this visit','CANCEL',6,true)]:[
 row('title','New customer / service title','Leave blank to keep unchanged',200),
 row('appointment','New date/time (Eastern)','2027-01-05 09:00',16),
 row('minutes','New duration in minutes','180',3),
 row('price','New price per visit (USD)','180.00',10),row('cleaner','Assigned cleaner','Name or UNASSIGNED',80)
 ]}};
}
function modal(messageId,frequency='once',customer=null){
 const row=(id,label,placeholder,max_length)=>({type:1,components:[{type:4,style:1,custom_id:id,label,placeholder,max_length,required:true}]});
 return {type:9,data:{custom_id:'rcc:schedule:'+(customer?'customer:submit:':'submit:')+messageId+':'+frequency,title:'Schedule '+frequencies[frequency].label+' job',components:[
  (customer?{type:1,components:[{type:4,style:1,custom_id:'customer',label:'Customer (from card)',value:customer,max_length:100,required:true}]}:row('customer','Customer name','John Smith',100)),row('service','Cleaning service','Deep cleaning',100),
  row('appointment','Date and time (Eastern)','2027-01-05 09:00',16),row('minutes','Duration in minutes','180',3),row('price','Price per visit (USD)','180.00',10)
 ]}};
}

export function isScheduleAction(i){return typeof i?.data?.custom_id==='string'&&i.data.custom_id.startsWith('rcc:schedule:')}
export async function handleScheduleInteraction(i,c,f=fetch,now=Date.now(),authorized=false){
 if(!configured(c))return ephemeral('Scheduling is not enabled or configured.');
 if(!authorized||!snow(i.guild_id)||!snow(i.application_id))return ephemeral('You do not have permission to manage the schedule.');
 const action=i.data.custom_id,msg=i.message;
 const fromCustomer=action.startsWith('rcc:schedule:customer:');
 let customerName;
 if(fromCustomer){
  if(!snow(c.DISCORD_CUSTOMERS_CHANNEL_ID)||i.channel_id!==c.DISCORD_CUSTOMERS_CHANNEL_ID||!snow(c.DISCORD_SCHEDULE_MESSAGE_ID)||!snow(msg?.id)||msg.channel_id!==i.channel_id||msg.author?.id!==i.application_id||msg.author?.bot!==true)return ephemeral('This is not an authorized customer card, or the permanent schedule is not configured.');
  const card=msg.embeds?.find(e=>e.title==='Customer Card'&&e.footer?.text==='Royal Crest Cleaning • Customer Management'&&e.fields?.some(f=>f.name==='Lead Reference'));
  customerName=clean(card?.fields?.find(f=>f.name==='Customer Name')?.value);
  if(!customerName||customerName==='Not provided')return ephemeral('Customer name is missing from this card.');
  if(i.type===3&&action==='rcc:schedule:customer:new'){
   const frequency=i.data.values?.[0];
   if(i.data.component_type!==3||i.data.values?.length!==1||!frequencyInfo(frequency)||!msg.components?.some(r=>r.components?.some(x=>x.custom_id===action&&x.options?.some(o=>o.value===frequency))))return ephemeral('Choose a valid frequency on the customer card.');
   return json(modal(msg.id,frequency,customerName));
  }
  if(i.type!==5||!action.startsWith('rcc:schedule:customer:submit:'+msg.id+':'))return ephemeral('Unknown customer booking action.');
 }else if(i.channel_id!==c.DISCORD_SCHEDULE_CHANNEL_ID)return ephemeral('You do not have permission to manage the schedule.');
 const trustedMessage=msg&&snow(msg.id)&&msg.channel_id===i.channel_id&&msg.author?.id===i.application_id&&msg.author?.bot===true&&msg.embeds?.[0]?.footer?.text?.startsWith('RCC schedule v1')&&(!c.DISCORD_SCHEDULE_MESSAGE_ID||msg.id===c.DISCORD_SCHEDULE_MESSAGE_ID);
 if(!fromCustomer&&!trustedMessage)return ephemeral('This is not the authorized schedule message.');
 if(i.type===3&&action.startsWith('rcc:schedule:new:')){
  const f=action.slice('rcc:schedule:new:'.length);
  if(f==='v1')return json(modal(msg.id));
  if(frequencyInfo(f)?.rule)return json(modal(msg.id,f));
  return ephemeral('Unknown cleaning frequency.');
 }
 if(i.type===3&&['rcc:schedule:manage:edit','rcc:schedule:manage:cancel'].includes(action)){
  const key=i.data.values?.[0];
  if(i.data.component_type!==3||i.data.values?.length!==1||!(/^[0-9a-f]{32}$/).test(key||'')||!msg.components?.some(r=>r.components?.some(c=>c.custom_id===action&&c.options?.some(o=>o.value===key))))return ephemeral('Refresh the schedule and select a visit again.');
  return json(manageModal(msg.id,action.split(':').at(-1),key));
 }
 let job,management;
 const prefix='rcc:schedule:'+(fromCustomer?'customer:submit:':'submit:')+msg.id+':';
 if(i.type===5&&action.startsWith(prefix)){
  const fields={};for(const row of i.data.components||[])for(const input of row.components||[])if(input.type===4)fields[input.custom_id]=input.value;
  const match=/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})$/.exec(String(fields.appointment??'').trim());
  if(!match)return ephemeral('Enter date and time like 2027-01-05 09:00.');
  try{job=buildJob({...fields,...(fromCustomer?{customer:customerName}:{}),date:match[1],start:match[2],price:fields.price??'',frequency:action.slice(prefix.length)},i.id,now);if(fromCustomer)job.extendedProperties.private.rccCustomerCard=msg.id}catch(e){return ephemeral(e.message)}
 }else if(i.type===5&&action.startsWith('rcc:schedule:visit:'+msg.id+':')){
  const [mode,key,...extra]=action.slice(('rcc:schedule:visit:'+msg.id+':').length).split(':');
  if(extra.length||!['edit','cancel'].includes(mode)||!/^[0-9a-f]{32}$/.test(key||''))return ephemeral('Invalid visit action.');
  const fields={};for(const row of i.data.components||[])for(const input of row.components||[])if(input.type===4)fields[input.custom_id]=input.value;
  if(mode==='cancel'&&String(fields.confirm??'').trim()!=='CANCEL')return ephemeral('Cancellation was not confirmed.');
  management={mode,key,fields};
 }else if(i.type!==3||action!=='rcc:schedule:refresh:v1')return ephemeral('Unknown scheduling action.');
 if(!snow(i.id)||typeof i.token!=='string'||!i.token||i.token.length>300)return ephemeral('Invalid interaction.');
 // Acknowledge via Discord REST before performing Google network operations.
 const ack=await call(f,API+'/interactions/'+i.id+'/'+encodeURIComponent(i.token)+'/callback',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:5,data:{flags:64}})},1500);
 if(!ack.ok)return new Response(null,{status:202});
 let content,created=false,changed=false;
 try{
  const client=await google(c,f);
  if(job){await client.create(job);created=true}
  if(management){
   const event=(await client.list(now)).find(e=>editableEvent(e)&&visitKey(e)===management.key);
   if(!event)throw new ScheduleError('VISIT_STALE');
   let patch=null;
   if(management.mode==='edit'){try{patch=editVisitPatch(event,management.fields,now)}catch{throw new ScheduleError('VISIT_INVALID_EDIT')}}
   if(patch&&(patch.start||patch.extendedProperties?.private?.rccCleaner)){
    const candidate={...event,...patch};
    if(cleanerKey(candidate)){
     const overlaps=await client.list(Date.parse(candidate.start.dateTime),Date.parse(candidate.end.dateTime));
     if(hasCleanerConflict(candidate,overlaps))throw new ScheduleError('CLEANER_CONFLICT');
    }
   }
   await client.change(event,patch);changed=true;
  }
  await publish(c,f,now,client,fromCustomer?c.DISCORD_SCHEDULE_MESSAGE_ID:msg.id);
  content=job?'Job scheduled in Google Calendar and Discord.':changed?(management.mode==='cancel'?'Selected visit cancelled. Other recurring visits were not changed.':'Selected visit updated in Google Calendar and Discord.'):'Schedule refreshed from Google Calendar.';
 }catch(error){
  const stage=diagnostics(error).stage;
  content=created||changed?'Google Calendar saved the change, but Discord could not refresh. Press Refresh Calendar.':stage==='VISIT_STALE'||error?.status===412?'This appointment changed or disappeared. Refresh Calendar and select it again.':stage==='CLEANER_CONFLICT'?'This cleaner already has an overlapping visit. Choose another cleaner or time.':stage==='VISIT_INVALID_EDIT'?'Invalid edit. Enter a valid future date, duration or USD price and at least one change.':'Operation could not be confirmed. Check Google Calendar and the schedule channel before retrying.';
 }
 try{await call(f,API+'/webhooks/'+i.application_id+'/'+encodeURIComponent(i.token)+'/messages/@original',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({content,allowed_mentions:{parse:[]}})})}catch{}
 return new Response(null,{status:202});
}

export async function handleScheduleCron(request,c,f=fetch,now=Date.now()){
 if(request.method!=='GET')return json({error:'Use GET'},405);
 const expected=c.CRON_SECRET||'',provided=request.headers.get('authorization')||'';
 const a=Buffer.from('Bearer '+expected),b=Buffer.from(provided);
 if(expected.length<32||a.length!==b.length||!timingSafeEqual(a,b))return json({error:'Unauthorized'},401);
 if(!configured(c)||!snow(c.DISCORD_SCHEDULE_MESSAGE_ID))return json({error:'Set the permanent schedule message ID and scheduling credentials'},503);
 try{
  const client=await google(c,f),id=await publish(c,f,now,client,c.DISCORD_SCHEDULE_MESSAGE_ID);
  return json({ok:true,messageId:id});
 }catch(error){const details=diagnostics(error);console.warn('RCC scheduled refresh failed',JSON.stringify(details));return json({error:'Scheduled refresh failed',...details},502)}
}

export async function handleScheduleAdmin(request,c,f=fetch,now=Date.now()){
 if(request.method!=='POST')return json({error:'Use POST'},405);
 const expected=c.DISCORD_SCHEDULE_ADMIN_SECRET||'',provided=request.headers.get('authorization')||'';
 const a=Buffer.from('Bearer '+expected),b=Buffer.from(provided);
 if(expected.length<32||a.length!==b.length||!timingSafeEqual(a,b))return json({error:'Unauthorized'},401);
 if(!configured(c))return json({error:'Scheduling is not configured'},503);
 try{
  let body={};
  if(request.headers.get('content-type')?.includes('application/json')){
   try{body=await request.json()}catch{return json({error:'Invalid JSON'},400)}
  }
  if(body&&Object.hasOwn(body,'upgradeCustomerCard')){
   if(!snow(body.upgradeCustomerCard))return json({error:'Invalid customer message ID'},400);
   if(!snow(c.DISCORD_CUSTOMERS_CHANNEL_ID)||!snow(c.DISCORD_SCHEDULE_MESSAGE_ID))return json({error:'Set DISCORD_CUSTOMERS_CHANNEL_ID and DISCORD_SCHEDULE_MESSAGE_ID in Production'},503);
   const headers={Authorization:'Bot '+c.DISCORD_BOT_TOKEN,'Content-Type':'application/json'};
   const bot=await checkedJson(await checkedResponse(f,API+'/users/@me',{headers},'DISCORD_BOT_IDENTITY'),'DISCORD_BOT_IDENTITY');
   const url=API+'/channels/'+c.DISCORD_CUSTOMERS_CHANNEL_ID+'/messages/'+body.upgradeCustomerCard;
   const card=await checkedJson(await checkedResponse(f,url,{headers},'DISCORD_READ_CUSTOMER'),'DISCORD_READ_CUSTOMER');
   if(!snow(bot?.id)||bot.bot!==true||card?.id!==body.upgradeCustomerCard||card.channel_id!==c.DISCORD_CUSTOMERS_CHANNEL_ID||card.author?.id!==bot.id||card.author?.bot!==true||!card.embeds?.some(e=>e.title==='Customer Card'&&e.footer?.text==='Royal Crest Cleaning • Customer Management'&&e.fields?.some(x=>x.name==='Lead Reference')&&e.fields?.some(x=>x.name==='Customer Name')))return json({error:'Not an authorized customer card'},409);
   if(card.components?.some(r=>r.components?.some(x=>x.custom_id==='rcc:schedule:customer:new')))return json({ok:true,alreadyUpgraded:true,messageId:card.id});
   if(card.components?.length)return json({error:'Customer card already has unrelated controls; no changes made'},409);
   const updated=await checkedJson(await checkedResponse(f,url,{method:'PATCH',headers,body:JSON.stringify({components:customerBookingComponents(),allowed_mentions:{parse:[]}})},'DISCORD_UPGRADE_CUSTOMER'),'DISCORD_UPGRADE_CUSTOMER');
   if(updated?.id!==card.id||updated.channel_id!==card.channel_id||!updated.components?.some(r=>r.components?.some(x=>x.custom_id==='rcc:schedule:customer:new')))throw new ScheduleError('DISCORD_CUSTOMER_UPGRADE_UNCONFIRMED');
   return json({ok:true,upgraded:true,messageId:card.id});
  }
  const recover=body?.recoverMissing===true;
  const client=await google(c,f);
  let id,recovered=false;
  try{id=await publish(c,f,now,client,c.DISCORD_SCHEDULE_MESSAGE_ID)}catch(error){
   if(!recover||error?.stage!=='DISCORD_READ_MESSAGE'||error.status!==404||error.providerCode!==10008)throw error;
   id=await publish(c,f,now,client,undefined);recovered=true;
  }
  return json({ok:true,messageId:id,needsMessageId:recovered||!c.DISCORD_SCHEDULE_MESSAGE_ID,...(recovered?{recovered:true}:{})});
 }catch(error){
  const details=diagnostics(error);
  console.warn('RCC schedule publish failed',JSON.stringify(details));
  return json({error:'Could not publish schedule',...details},502);
 }
}
