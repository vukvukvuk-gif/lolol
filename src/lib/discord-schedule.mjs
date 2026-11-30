import {initializeCustomerPanel} from './discord-manual-customer.mjs';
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

const linkedCustomer=e=>snow(e?.extendedProperties?.private?.rccCustomerCard)?e.extendedProperties.private.rccCustomerCard:null;
export function customerLinkPatch(event,cardId){
 if(!editableEvent(event)||!snow(cardId))fail('Invalid appointment or customer card.');
 const existing=linkedCustomer(event);
 if(existing&&existing!==cardId)fail('This appointment is already linked to a different customer.');
 const patch={extendedProperties:{private:{...(event.extendedProperties?.private||{}),rccCustomerCard:cardId}}};
 if(event.extendedProperties?.shared)patch.extendedProperties.shared=event.extendedProperties.shared;
 return patch;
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
 const rows=[['edit','Edit or reschedule one visit'],['cancel','Cancel one visit']].map(([action,placeholder])=>({type:1,components:[{type:3,custom_id:'rcc:schedule:manage:'+action,placeholder,min_values:1,max_values:1,options}]}));
 const unlinked=visitOptions(events.filter(e=>!linkedCustomer(e)));
 if(unlinked.length)rows.push({type:1,components:[{type:3,custom_id:'rcc:schedule:manage:link',placeholder:'Link existing visit to customer',min_values:1,max_values:1,options:unlinked}]});
 return rows;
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
  const line=when+'\n**'+(escape(e.summary)||'Untitled appointment')+'**\n'+(cents===null?'Price not entered':money(cents)+' / visit')+' · '+eventFrequency(e)+'\nCleaner: '+(escape(cleanerOf(e))||'Unassigned')+(hasCleanerConflict(e,active)?' · **Scheduling conflict**':'')+'\n'+(linkedCustomer(e)?'Customer linked':'**Customer not linked**');
  if(lines.length>=25||size+line.length>3700){lines.push('More appointments available in Google Calendar.');break}
  size+=line.length+2;lines.push(line);
 }
 return {allowed_mentions:{parse:[]},embeds:[{title:'Royal Crest Cleaning — Job Schedule',description:lines.join('\n\n')||'No appointments scheduled in the next 14 days.',fields:[{name:'Scheduled visits',value:String(active.length),inline:true},{name:'Known booked revenue',value:money(known.reduce((a,b)=>a+b,0)),inline:true},{name:'Missing prices',value:String(active.length-known.length),inline:true},{name:'Unlinked visits',value:String(active.filter(e=>!linkedCustomer(e)).length),inline:true}],color:0xD4AF37,footer:{text:'RCC schedule v1 • Next 14 days • Refresh to sync Google Calendar'},timestamp:new Date(now).toISOString()}],components:[...controls(),...manageRows(active)]};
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
  async list(now,end=now+14*DAY,cardId=null){
   const query=new URLSearchParams({timeMin:new Date(now).toISOString(),timeMax:new Date(end).toISOString(),singleEvents:'true',orderBy:'startTime',maxResults:'250'});
   if(cardId)query.set('privateExtendedProperty','rccCustomerCard='+cardId);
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
 return {type:9,data:{custom_id:'rcc:schedule:visit:'+messageId+':'+action+':'+key,title:action==='link'?'Link visit to customer':action==='cancel'?'Cancel this visit':'Edit this visit',components:action==='link'?[row('card','Customer card message ID','Copy ID from the correct customer card',20,true),row('confirm','Type LINK to confirm this visit','LINK',4,true)]:action==='cancel'?[row('confirm','Type CANCEL to remove this visit','CANCEL',6,true)]:[
 row('title','New customer / service title','Leave blank to keep unchanged',200),
 row('appointment','New date/time (Eastern)','2027-01-05 09:00',16),
 row('minutes','New duration in minutes','180',3),
 row('price','New price per visit (USD)','180.00',10),row('cleaner','Assigned cleaner','Name or UNASSIGNED',80)
 ]}};
}
function modal(messageId,frequency='once',customer=null){
 const row=(id,label,placeholder,max_length)=>({type:1,components:[{type:4,style:1,custom_id:id,label,placeholder,max_length,required:true}]});
 return {type:9,data:{custom_id:'rcc:schedule:'+(customer?'customer:submit:':'submit:')+messageId+':'+frequency,title:'Schedule '+frequencies[frequency].label+' job',components:[
  (customer?{type:1,components:[{type:4,style:1,custom_id:'customer',label:'Customer (from card)',value:customer,max_length:100,required:true}]}:row('customer','Customer name or card message ID','Name or ID copied from customer card',100)),row('service','Cleaning service','Deep cleaning',100),
  row('appointment','Date and time (Eastern)','2027-01-05 09:00',16),row('minutes','Duration in minutes','180',3),row('price','Price per visit (USD)','180.00',10)
 ]}};
}

export function isScheduleAction(i){return typeof i?.data?.custom_id==='string'&&i.data.custom_id.startsWith('rcc:schedule:')}

const customerField=(card,name)=>card.embeds?.find(e=>e.title==='Customer Card')?.fields?.find(x=>x.name===name)?.value;
const validCard=(card,c,botId)=>snow(card?.id)&&card.channel_id===c.DISCORD_CUSTOMERS_CHANNEL_ID&&card.author?.id===botId&&card.author?.bot===true&&card.embeds?.some(e=>e.title==='Customer Card'&&e.footer?.text==='Royal Crest Cleaning • Customer Management'&&e.fields?.some(x=>x.name==='Lead Reference')&&e.fields?.some(x=>x.name==='Customer Name'));
const customerButtonIds=new Set(['rcc:schedule:customer:new','rcc:schedule:customer:refresh','rcc:schedule:customer:history','rcc:schedule:customer:contact']);
const ownControls=card=>(card.components||[]).every(r=>r.components?.every(x=>customerButtonIds.has(x.custom_id)));
function customerEmbed(card){
 const e=card.embeds.find(e=>e.title==='Customer Card');
 const copy={};
 for(const key of ['title','description','color','timestamp','url'])if(e[key]!=null)copy[key]=e[key];
 if(e.author?.name)copy.author={name:e.author.name,...(e.author.icon_url?{icon_url:e.author.icon_url}:{})};
 if(e.footer?.text)copy.footer={text:e.footer.text,...(e.footer.icon_url?{icon_url:e.footer.icon_url}:{})};
 copy.fields=e.fields.map(x=>({name:x.name,value:x.value,inline:!!x.inline}));
 return copy;
}
function setCustomerField(e,name,value,inline=true){
 const f=e.fields.find(x=>x.name===name);
 if(f){f.value=value;f.inline=inline}else if(e.fields.length<25)e.fields.push({name,value,inline});
 else throw new ScheduleError('CUSTOMER_FIELD_LIMIT');
}
function eventTime(e){return Date.parse(e.start?.dateTime||e.start?.date)}
export function customerVisits(events,cardId,now){
 const linked=events.filter(e=>e?.status!=='cancelled'&&e.extendedProperties?.private?.rccCustomerCard===cardId&&Number.isFinite(eventTime(e)));
 return {upcoming:linked.filter(e=>eventTime(e)>=now).sort((a,b)=>eventTime(a)-eventTime(b)),past:linked.filter(e=>eventTime(e)<now).sort((a,b)=>eventTime(b)-eventTime(a))};
}
export function projectCustomer(card,events,now=Date.now()){
 const {upcoming,past}=customerVisits(events,card.id,now),next=upcoming[0],e=customerEmbed(card);
 // Scope is explicitly bounded; past appointments do not establish completion or payment.
 e.color=next?0x248046:0xD4AF37;
 e.description=next?'Linked upcoming booking in Google Calendar.':'No linked upcoming appointment in the next 365 days.';
 setCustomerField(e,'Customer Status',next?'Scheduled':past.length?'No upcoming linked visit':'Booking pending / no linked visit');
 setCustomerField(e,'Next cleaning',next?'<t:'+Math.floor(eventTime(next)/1000)+':F>':'None in next 365 days',false);
 setCustomerField(e,'Next service',next?clean(next.summary,200)||'Untitled cleaning':'—',false);
 setCustomerField(e,'Visit end',next&&Number.isFinite(Date.parse(next.end?.dateTime))?'<t:'+Math.floor(Date.parse(next.end.dateTime)/1000)+':t>':'—');
 setCustomerField(e,'Frequency',next?eventFrequency(next):'—');
 setCustomerField(e,'Price per visit',next&&eventPrice(next)!==null?money(eventPrice(next)):'Not recorded');
 setCustomerField(e,'Assigned cleaner',next?clean(cleanerOf(next),80)||'Unassigned':'—');
 setCustomerField(e,'Linked visits (next 365 days)',String(upcoming.length));
 return e;
}
function historyText(events,cardId,now){
 const {upcoming,past}=customerVisits(events,cardId,now);
 const line=e=>'<t:'+Math.floor(eventTime(e)/1000)+':f> · '+escape(e.summary)+' · '+(eventPrice(e)===null?'Price missing':money(eventPrice(e)));
 return '**Upcoming linked visits (next 365 days)**\n'+(upcoming.slice(0,5).map(line).join('\n')||'None')+'\n\n**Past linked appointments (last 90 days; not proof of completion)**\n'+(past.slice(0,5).map(line).join('\n')||'None')+'\n\n'+upcoming.length+' upcoming / '+past.length+' past in the queried period.';
}
async function customerEvents(client,cardId,now){
 const events=await client.list(now-90*DAY,now+365*DAY,cardId);
 const linked=events.filter(e=>e.extendedProperties?.private?.rccCustomerCard===cardId);
 const masters=[...new Set(linked.map(e=>e.recurringEventId).filter(Boolean))],series=new Map();
 for(let n=0;n<Math.min(masters.length,16);n+=8)await Promise.all(masters.slice(n,n+8).map(async id=>{try{series.set(id,(await client.get(id)).recurrence||[])}catch{series.set(id,null)}}));
 return linked.map(e=>e.recurringEventId?{...e,recurrence:series.get(e.recurringEventId)||[],rccSeriesUnavailable:!series.get(e.recurringEventId)?.length}:e);
}
const botHeaders=c=>({Authorization:'Bot '+c.DISCORD_BOT_TOKEN,'Content-Type':'application/json'});
const customerUrl=(c,id)=>API+'/channels/'+c.DISCORD_CUSTOMERS_CHANNEL_ID+'/messages'+(id?'/'+id:'');
async function readCustomer(c,f,id,botId){
 const card=await checkedJson(await checkedResponse(f,customerUrl(c,id),{headers:botHeaders(c)},'DISCORD_READ_CUSTOMER'),'DISCORD_READ_CUSTOMER');
 if(!validCard(card,c,botId)||card.id!==id)throw new ScheduleError('CUSTOMER_CARD_NOT_RECOGNIZED');
 return card;
}
async function writeCustomer(c,f,card,body){
 const updated=await checkedJson(await checkedResponse(f,customerUrl(c,card.id),{method:'PATCH',headers:botHeaders(c),body:JSON.stringify({...body,allowed_mentions:{parse:[]}})},'DISCORD_UPDATE_CUSTOMER'),'DISCORD_UPDATE_CUSTOMER');
 if(updated?.id!==card.id||updated.channel_id!==card.channel_id)throw new ScheduleError('DISCORD_CUSTOMER_UPDATE_UNCONFIRMED');
}
async function syncCustomer(c,f,client,id,botId,now){
 if(!snow(c.DISCORD_CUSTOMERS_CHANNEL_ID)||!snow(id))return;
 const events=await customerEvents(client,id,now);
 const card=await readCustomer(c,f,id,botId);
 // Do not overwrite cards with unrelated embeds or controls.
 if(card.embeds.length!==1||!ownControls(card))throw new ScheduleError('CUSTOMER_UNRELATED_CONTENT');
 const embed=projectCustomer(card,events,now);
 await writeCustomer(c,f,card,{embeds:[embed],components:customerBookingComponents()});
 return events;
}
const contactNames={name:'Customer Name',phone:'Phone Number',email:'Email Address',zip:'ZIP Code',address:'Service address'};
function contactModal(card){
 const row=(id,label,max_length)=>({type:1,components:[{type:4,style:1,custom_id:id,label,max_length,required:false,placeholder:'Blank keeps current; CLEAR removes',...(customerField(card,contactNames[id])&&customerField(card,contactNames[id])!=='Not provided'?{value:clean(customerField(card,contactNames[id]),max_length)}:{})}]});
 return {type:9,data:{custom_id:'rcc:schedule:customer:contact-submit:'+card.id,title:'Edit customer contact',components:[row('name','Customer name',100),row('phone','Phone number',50),row('email','Email address',100),row('zip','ZIP code',20),row('address','Service address',250)]}};
}
export function contactPatch(card,fields){
 const e=customerEmbed(card);
 let changes=0;
 for(const [key,label] of Object.entries(contactNames)){
  const value=String(fields[key]??'').trim();
  if(!value)continue;
  if(key==='name'&&value==='CLEAR')fail('Customer name cannot be removed.');
  const limit={name:100,phone:50,email:100,zip:20,address:250}[key];
  if(value.length>limit||/[\r\n<>]/.test(value))fail('Invalid contact field.');
  if(key==='email'&&value!=='CLEAR'&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))fail('Invalid email address.');
  const next=value==='CLEAR'?'Not provided':value;
  if(next!==customerField(card,label)){setCustomerField(e,label,next,key!=='address'&&key!=='name');changes++}
 }
 return {embed:e,changes};
}
async function bulkCustomerPage(c,f,client,now,before=null,mode='upgrade'){
 const headers=botHeaders(c),bot=await checkedJson(await checkedResponse(f,API+'/users/@me',{headers},'DISCORD_BOT_IDENTITY'),'DISCORD_BOT_IDENTITY');
 if(!snow(bot?.id)||bot.bot!==true)throw new ScheduleError('DISCORD_BOT_IDENTITY_INVALID');
 const q=new URLSearchParams({limit:'10'});if(before)q.set('before',before);
 const cards=await checkedJson(await checkedResponse(f,customerUrl(c)+'?'+q,{headers},'DISCORD_LIST_CUSTOMERS'),'DISCORD_LIST_CUSTOMERS');
 if(!Array.isArray(cards))throw new ScheduleError('DISCORD_LIST_CUSTOMERS_INVALID');
 const result={scanned:cards.length,updated:0,skipped:0,failed:0,nextBefore:cards.length===10?cards.at(-1).id:null};
 // Bounded parallelism. A single failing card is reported, not silently retried.
 for(let n=0;n<cards.length;n+=3)await Promise.all(cards.slice(n,n+3).map(async card=>{
  if(!validCard(card,c,bot.id)||!ownControls(card)||card.embeds.length!==1){result.skipped++;return}
  try{
   if(mode==='sync'){await syncCustomer(c,f,client,card.id,bot.id,now);result.updated++}
   else{
    const ids=new Set((card.components||[]).flatMap(r=>r.components||[]).map(x=>x.custom_id));
    if([...customerButtonIds].every(x=>ids.has(x))){result.skipped++;return}
    await writeCustomer(c,f,card,{components:customerBookingComponents()});result.updated++;
   }
  }catch{result.failed++}
 }));
 return result;
}

export async function handleScheduleInteraction(i,c,f=fetch,now=Date.now(),authorized=false){
 if(!configured(c))return ephemeral('Scheduling is not enabled or configured.');
 if(!authorized||!snow(i.guild_id)||!snow(i.application_id))return ephemeral('You do not have permission to manage the schedule.');
 const action=i.data.custom_id;
 const fromCustomer=action.startsWith('rcc:schedule:customer:');
 const channel=i.channel_id??i.channel?.id;
 if(i.channel_id&&i.channel?.id&&i.channel_id!==i.channel.id)return ephemeral('Interaction channel mismatch.');
 const target=fromCustomer?c.DISCORD_CUSTOMERS_CHANNEL_ID:c.DISCORD_SCHEDULE_CHANNEL_ID;
 if(channel!==target)return ephemeral('This is not the configured scheduling channel.');
 let msg=i.message;
 // Discord modal submissions can omit source message data. Resolve the exact
 // server-issued message ID from the signed custom ID, never a user form field.
 if(i.type===5){
  const match=/^rcc:schedule:(?:customer:)?(?:submit|visit|contact-submit):(\d{17,20})(?::|$)/.exec(action);
  if(!match)return ephemeral('Invalid scheduling form reference.');
  const sourceId=match[1];
  if(!fromCustomer&&c.DISCORD_SCHEDULE_MESSAGE_ID&&sourceId!==c.DISCORD_SCHEDULE_MESSAGE_ID)return ephemeral('Schedule message ID mismatch. Open the configured pinned schedule.');
  if(msg?.id&&msg.id!==sourceId)return ephemeral('Scheduling form source message mismatch.');
  if(!msg?.id||!msg.author||!msg.embeds?.length||!msg.channel_id){
   try{
    const response=await call(f,API+'/channels/'+target+'/messages/'+sourceId,{headers:botHeaders(c)},1200);
    if(!response.ok)return ephemeral('Could not verify original scheduling message. Reopen the form.');
    msg=await response.json();
    if(msg?.id!==sourceId)return ephemeral('Scheduling form source message mismatch.');
   }catch{return ephemeral('Could not verify original scheduling message. Reopen the form.')}
  }
 }
 let customerName,customerAction=null;
 if(fromCustomer){
  if(!snow(c.DISCORD_CUSTOMERS_CHANNEL_ID)||channel!==c.DISCORD_CUSTOMERS_CHANNEL_ID||!snow(c.DISCORD_SCHEDULE_MESSAGE_ID)||!snow(msg?.id)||msg.channel_id!==channel||msg.author?.id!==i.application_id||msg.author?.bot!==true)return ephemeral('This is not an authorized customer card, or the permanent schedule is not configured.');
  const card=msg.embeds?.find(e=>e.title==='Customer Card'&&e.footer?.text==='Royal Crest Cleaning • Customer Management'&&e.fields?.some(f=>f.name==='Lead Reference'));
  customerName=clean(card?.fields?.find(f=>f.name==='Customer Name')?.value);
  if(!customerName||customerName==='Not provided')return ephemeral('Customer name is missing from this card.');
  if(i.type===3&&action==='rcc:schedule:customer:new'){
   const frequency=i.data.values?.[0];
   if(i.data.component_type!==3||i.data.values?.length!==1||!frequencyInfo(frequency)||!msg.components?.some(r=>r.components?.some(x=>x.custom_id===action&&x.options?.some(o=>o.value===frequency))))return ephemeral('Choose a valid frequency on the customer card.');
   return json(modal(msg.id,frequency,customerName));
  }
  if(i.type===3&&action==='rcc:schedule:customer:contact')return json(contactModal(msg));
  if(i.type===3&&['rcc:schedule:customer:refresh','rcc:schedule:customer:history'].includes(action))customerAction=action.split(':').at(-1);
  else if(i.type===5&&action==='rcc:schedule:customer:contact-submit:'+msg.id)customerAction='contact';
  else if(i.type!==5||!action.startsWith('rcc:schedule:customer:submit:'+msg.id+':'))return ephemeral('Unknown customer booking action.');
 }
 if(!fromCustomer){
  if(!snow(msg?.id))return ephemeral('Schedule source message missing.');
  if(c.DISCORD_SCHEDULE_MESSAGE_ID&&msg.id!==c.DISCORD_SCHEDULE_MESSAGE_ID)return ephemeral('Schedule message ID mismatch. Open the configured pinned schedule.');
  if(msg.channel_id!==channel)return ephemeral('Schedule source channel mismatch.');
  if(msg.author?.id!==i.application_id||msg.author?.bot!==true)return ephemeral('Schedule source bot identity mismatch.');
  if(!msg.embeds?.[0]?.footer?.text?.startsWith('RCC schedule v1'))return ephemeral('Schedule source format mismatch. Refresh the pinned schedule.');
 }
 if(i.type===3&&action.startsWith('rcc:schedule:new:')){
  const f=action.slice('rcc:schedule:new:'.length);
  if(f==='v1')return json(modal(msg.id));
  if(frequencyInfo(f)?.rule)return json(modal(msg.id,f));
  return ephemeral('Unknown cleaning frequency.');
 }
 if(i.type===3&&['rcc:schedule:manage:edit','rcc:schedule:manage:cancel','rcc:schedule:manage:link'].includes(action)){
  const key=i.data.values?.[0];
  if(i.data.component_type!==3||i.data.values?.length!==1||!(/^[0-9a-f]{32}$/).test(key||'')||!msg.components?.some(r=>r.components?.some(c=>c.custom_id===action&&c.options?.some(o=>o.value===key))))return ephemeral('Refresh the schedule and select a visit again.');
  return json(manageModal(msg.id,action.split(':').at(-1),key));
 }
 let job,management,bookingCard=null;
 const prefix='rcc:schedule:'+(fromCustomer?'customer:submit:':'submit:')+msg.id+':';
 if(customerAction){ /* handled after acknowledgement */ }
 else if(i.type===5&&action.startsWith(prefix)){
  const fields={};for(const row of i.data.components||[])for(const input of row.components||[])if(input.type===4)fields[input.custom_id]=input.value;
  const match=/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})$/.exec(String(fields.appointment??'').trim());
  if(!match)return ephemeral('Enter date and time like 2027-01-05 09:00.');
  try{
   bookingCard=fromCustomer?msg.id:snow(String(fields.customer??'').trim())?String(fields.customer).trim():null;
   job=buildJob({...fields,...(fromCustomer?{customer:customerName}:bookingCard?{customer:'Customer pending verification'}:{}),date:match[1],start:match[2],price:fields.price??'',frequency:action.slice(prefix.length)},i.id,now);
  }catch(e){return ephemeral(e.message)}
 }else if(i.type===5&&action.startsWith('rcc:schedule:visit:'+msg.id+':')){
  const [mode,key,...extra]=action.slice(('rcc:schedule:visit:'+msg.id+':').length).split(':');
  if(extra.length||!['edit','cancel','link'].includes(mode)||!/^[0-9a-f]{32}$/.test(key||''))return ephemeral('Invalid visit action.');
  const fields={};for(const row of i.data.components||[])for(const input of row.components||[])if(input.type===4)fields[input.custom_id]=input.value;
  if(mode==='cancel'&&String(fields.confirm??'').trim()!=='CANCEL')return ephemeral('Cancellation was not confirmed.');
  if(mode==='link'&&(!snow(String(fields.card??'').trim())||String(fields.confirm??'').trim()!=='LINK'))return ephemeral('Enter the customer card message ID and type LINK to confirm.');
  management={mode,key,fields};
 }else if(i.type!==3||action!=='rcc:schedule:refresh:v1')return ephemeral('Unknown scheduling action.');
 if(!snow(i.id)||typeof i.token!=='string'||!i.token||i.token.length>300)return ephemeral('Invalid interaction.');
 // Acknowledge via Discord REST before performing Google network operations.
 const ack=await call(f,API+'/interactions/'+i.id+'/'+encodeURIComponent(i.token)+'/callback',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:5,data:{flags:64}})},1500);
 if(!ack.ok)return new Response(null,{status:202});
 let content,created=false,changed=false,linkedCard=null;
 try{
  const client=await google(c,f);
  if(job){
   if(bookingCard){
    if(!snow(c.DISCORD_CUSTOMERS_CHANNEL_ID))throw new ScheduleError('CUSTOMER_CHANNEL_NOT_CONFIGURED');
    const card=await readCustomer(c,f,bookingCard,i.application_id);
    const name=clean(customerField(card,'Customer Name'));
    if(!name||name==='Not provided')throw new ScheduleError('CUSTOMER_NAME_MISSING');
    const service=job.summary.slice(job.summary.indexOf(' — ')+3);
    job.summary=name+' — '+service;
    job.extendedProperties.private.rccCustomerCard=bookingCard;
   }
   await client.create(job);created=true;linkedCard=job.extendedProperties.private.rccCustomerCard;
  }
  if(management){
   const event=(await client.list(now)).find(e=>editableEvent(e)&&visitKey(e)===management.key);
   if(!event)throw new ScheduleError('VISIT_STALE');
   let patch=null;
   if(management.mode==='edit'){try{patch=editVisitPatch(event,management.fields,now)}catch{throw new ScheduleError('VISIT_INVALID_EDIT')}}
   if(management.mode==='link'){
    if(!snow(c.DISCORD_CUSTOMERS_CHANNEL_ID))throw new ScheduleError('CUSTOMER_CHANNEL_NOT_CONFIGURED');
    const cardId=String(management.fields.card).trim();
    const card=await readCustomer(c,f,cardId,i.application_id);
    const name=clean(customerField(card,'Customer Name'));
    if(!name||name==='Not provided')throw new ScheduleError('CUSTOMER_NAME_MISSING');
    try{patch=customerLinkPatch(event,cardId)}catch{throw new ScheduleError('CUSTOMER_LINK_CONFLICT')}
   }
   if(patch&&(patch.start||patch.extendedProperties?.private?.rccCleaner)){
    const candidate={...event,...patch};
    if(cleanerKey(candidate)){
     const overlaps=await client.list(Date.parse(candidate.start.dateTime),Date.parse(candidate.end.dateTime));
     if(hasCleanerConflict(candidate,overlaps))throw new ScheduleError('CLEANER_CONFLICT');
    }
   }
   await client.change(event,patch);changed=true;linkedCard=patch?.extendedProperties?.private?.rccCustomerCard||linkedCustomer(event);
  }
  if(customerAction==='contact'){
   const fields={};for(const row of i.data.components||[])for(const input of row.components||[])if(input.type===4)fields[input.custom_id]=input.value;
   const fresh=await readCustomer(c,f,msg.id,i.application_id);
   if(fresh.embeds.length!==1||!ownControls(fresh))throw new ScheduleError('CUSTOMER_UNRELATED_CONTENT');
   // Reject stale form edits if contact details changed since the signed source card.
   if(Object.values(contactNames).some(name=>customerField(fresh,name)!==customerField(msg,name)))throw new ScheduleError('CUSTOMER_CONTACT_STALE');
   const patch=contactPatch(fresh,fields);
   if(patch.changes)await writeCustomer(c,f,fresh,{embeds:[patch.embed],components:customerBookingComponents()});
   content=patch.changes?'Customer contact updated. Existing calendar event titles are unchanged.':'No contact changes.';
  }else if(customerAction==='history'){
   content=historyText(await customerEvents(client,msg.id,now),msg.id,now);
  }else if(customerAction==='refresh'){
   await syncCustomer(c,f,client,msg.id,i.application_id,now);content='Customer card refreshed from Google Calendar.';
  }else{
  await publish(c,f,now,client,fromCustomer?c.DISCORD_SCHEDULE_MESSAGE_ID:msg.id);
  content=job?'Job scheduled in Google Calendar and Discord.':changed?(management.mode==='cancel'?'Selected visit cancelled. Other recurring visits were not changed.':management.mode==='link'?'Existing appointment linked to customer. No duplicate appointment created.':'Selected visit updated in Google Calendar and Discord.'):'Schedule refreshed from Google Calendar.';
  if(snow(linkedCard)){try{await syncCustomer(c,f,client,linkedCard,i.application_id,now)}catch{content+=' Customer card refresh failed; use Refresh customer.'}}
  }
 }catch(error){
  const stage=diagnostics(error).stage;
  content=created||changed?'Google Calendar saved the change, but Discord could not refresh. Press Refresh Calendar.':stage==='VISIT_STALE'||error?.status===412?'This appointment changed or disappeared. Refresh Calendar and select it again.':stage==='CUSTOMER_LINK_CONFLICT'?'This visit is already linked to another customer or is no longer editable.':stage.startsWith('DISCORD_READ_CUSTOMER')||stage==='CUSTOMER_CARD_NOT_RECOGNIZED'||stage==='CUSTOMER_NAME_MISSING'?'Could not verify the customer card. Copy its message ID from the customers channel.':stage==='CUSTOMER_CONTACT_STALE'?'Contact details changed. Reopen the customer form.':stage==='CLEANER_CONFLICT'?'This cleaner already has an overlapping visit. Choose another cleaner or time.':stage==='VISIT_INVALID_EDIT'?'Invalid edit. Enter a valid future date, duration or USD price and at least one change.':'Operation could not be confirmed. Check Google Calendar and the schedule channel before retrying.';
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
 try{
  let body={};
  if(request.headers.get('content-type')?.includes('application/json')){
   try{body=await request.json()}catch{return json({error:'Invalid JSON'},400)}
  }
  if(body?.initializeCustomerPanel===true)return initializeCustomerPanel(c,f);
  if(!configured(c))return json({error:'Scheduling is not configured'},503);
  if(body?.diagnoseSchedule===true){
   const expected=c.DISCORD_SCHEDULE_MESSAGE_ID||null;
   const supplied=body.messageId??null;
   if(supplied!==null&&!snow(supplied))return json({error:'Invalid message ID'},400);
   if(!snow(expected))return json({ok:false,stage:'SCHEDULE_MESSAGE_ID_NOT_CONFIGURED',configuredMessageId:expected===null?null:'invalid'},409);
   const headers=botHeaders(c);
   const bot=await checkedJson(await checkedResponse(f,API+'/users/@me',{headers},'DISCORD_BOT_IDENTITY'),'DISCORD_BOT_IDENTITY');
   const m=await checkedJson(await checkedResponse(f,API+'/channels/'+c.DISCORD_SCHEDULE_CHANNEL_ID+'/messages/'+expected,{headers},'DISCORD_READ_MESSAGE'),'DISCORD_READ_MESSAGE');
   return json({ok:true,configuredMessageId:expected,suppliedMessageMatches:supplied===null?null:supplied===expected,channelMatches:m.channel_id===c.DISCORD_SCHEDULE_CHANNEL_ID,botMatches:m.author?.id===bot.id&&m.author?.bot===true,formatMatches:!!m.embeds?.[0]?.footer?.text?.startsWith('RCC schedule v1')});
  }
  if(body&&Object.hasOwn(body,'customerCards')){
   if(!snow(c.DISCORD_CUSTOMERS_CHANNEL_ID)||!snow(c.DISCORD_SCHEDULE_MESSAGE_ID))return json({error:'Set customer channel and permanent schedule message ID'},503);
   const mode=body.customerCards,before=body.before??null;
   if(!['upgrade','sync'].includes(mode)||(before!==null&&!snow(before)))return json({error:'Invalid customer batch request'},400);
   const client=mode==='sync'?await google(c,f):null;
   return json({ok:true,...await bulkCustomerPage(c,f,client,now,before,mode)});
  }
  if(body&&Object.hasOwn(body,'upgradeCustomerCard')){
   if(!snow(body.upgradeCustomerCard))return json({error:'Invalid customer message ID'},400);
   if(!snow(c.DISCORD_CUSTOMERS_CHANNEL_ID)||!snow(c.DISCORD_SCHEDULE_MESSAGE_ID))return json({error:'Set DISCORD_CUSTOMERS_CHANNEL_ID and DISCORD_SCHEDULE_MESSAGE_ID in Production'},503);
   const headers={Authorization:'Bot '+c.DISCORD_BOT_TOKEN,'Content-Type':'application/json'};
   const bot=await checkedJson(await checkedResponse(f,API+'/users/@me',{headers},'DISCORD_BOT_IDENTITY'),'DISCORD_BOT_IDENTITY');
   const url=API+'/channels/'+c.DISCORD_CUSTOMERS_CHANNEL_ID+'/messages/'+body.upgradeCustomerCard;
   const card=await checkedJson(await checkedResponse(f,url,{headers},'DISCORD_READ_CUSTOMER'),'DISCORD_READ_CUSTOMER');
   if(!snow(bot?.id)||bot.bot!==true||card?.id!==body.upgradeCustomerCard||card.channel_id!==c.DISCORD_CUSTOMERS_CHANNEL_ID||card.author?.id!==bot.id||card.author?.bot!==true||!card.embeds?.some(e=>e.title==='Customer Card'&&e.footer?.text==='Royal Crest Cleaning • Customer Management'&&e.fields?.some(x=>x.name==='Lead Reference')&&e.fields?.some(x=>x.name==='Customer Name')))return json({error:'Not an authorized customer card'},409);
   if(!ownControls(card))return json({error:'Customer card already has unrelated controls; no changes made'},409);
   const ids=new Set((card.components||[]).flatMap(r=>r.components||[]).map(x=>x.custom_id));
   if([...customerButtonIds].every(x=>ids.has(x)))return json({ok:true,alreadyUpgraded:true,messageId:card.id});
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
