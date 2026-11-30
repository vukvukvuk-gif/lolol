import {customerBookingComponents} from './discord-customer.mjs';
const API='https://discord.com/api/v10';
const snow=v=>typeof v==='string'&&/^\d{17,20}$/.test(v);
const PREFIX='rcc:customer-manual:';
const MARKER='RCC customer management panel v1';
const headers=c=>({Authorization:'Bot '+c.DISCORD_BOT_TOKEN,'Content-Type':'application/json'});
const json=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
const privateReply=content=>json({type:4,data:{content,flags:64,allowed_mentions:{parse:[]}}});
const call=(f,url,opts={},ms=1500)=>f(url,{...opts,signal:AbortSignal.timeout(ms)});
const configured=c=>snow(c.DISCORD_CUSTOMERS_CHANNEL_ID)&&!!c.DISCORD_BOT_TOKEN;
export const isManualCustomerAction=i=>typeof i?.data?.custom_id==='string'&&i.data.custom_id.startsWith(PREFIX);
export function buildCustomerPanel(){
 return {allowed_mentions:{parse:[]},embeds:[{author:{name:'Royal Crest Cleaning'},title:'Customer Management',description:'Add customers from referrals, phone calls, walk-ins or any other source. No lead is required. Open an individual customer card to schedule a cleaning or manage contact details.',color:0xD4AF37,footer:{text:MARKER}}],components:[{type:1,components:[{type:2,style:3,label:'Add Customer',custom_id:PREFIX+'new'}]}]};
}
function validPanel(m,c,botId){
 return snow(m?.id)&&m.channel_id===c.DISCORD_CUSTOMERS_CHANNEL_ID&&m.author?.id===botId&&m.author?.bot===true&&m.embeds?.some(e=>e.title==='Customer Management'&&e.footer?.text===MARKER)&&m.components?.some(r=>r.components?.some(b=>b.custom_id===PREFIX+'new'));
}
export function manualCustomerPayload(fields,i,c,now){
 const limits={name:100,phone:50,email:100,zip:20,address:250};
 const data={};
 for(const [key,max] of Object.entries(limits)){
  const value=String(fields[key]??'').trim();
  if(value.length>max||/[\r\n<>]/.test(value))throw Error('Invalid '+key+' field.');
  data[key]=value;
 }
 if(!data.name)throw Error('Customer name is required.');
 if(data.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email))throw Error('Enter a valid email address or leave it blank.');
 if(data.zip&&!/^\d{5}(?:-\d{4})?$/.test(data.zip))throw Error('Enter a valid US ZIP code or leave it blank.');
 if(!snow(i.id)||!snow(i.member?.user?.id))throw Error('Invalid customer creation request.');
 const field=(name,value,inline=true)=>({name,value:value||'Not provided',inline});
 const payload={allowed_mentions:{parse:[]},nonce:'manual:'+i.id,enforce_nonce:true,embeds:[{
  author:{name:'Royal Crest Cleaning'},title:'Customer Card',description:'Manually added customer. No booking has been confirmed.',color:0xD4AF37,
  fields:[field('Customer Name',data.name,false),field('Phone Number',data.phone),field('Email Address',data.email),field('ZIP Code',data.zip),field('Lead Source','Manual entry'),field('Customer Status','Booking pending'),field('Created By','<@'+i.member.user.id+'>'),field('Created Time','<t:'+Math.floor(now/1000)+':f>'),field('Lead Reference','manual:'+i.id,false),field('Service address',data.address,false)],
  footer:{text:'Royal Crest Cleaning • Customer Management'},timestamp:new Date(now).toISOString()
 }]};
 if(c.DISCORD_SCHEDULING_ENABLED==='true'&&snow(c.DISCORD_SCHEDULE_MESSAGE_ID))payload.components=customerBookingComponents();
 return payload;
}
function modal(id){
 const row=(key,label,max_length,required=false)=>({type:1,components:[{type:4,style:1,custom_id:key,label,max_length,required}]});
 return {type:9,data:{custom_id:PREFIX+'submit:'+id,title:'Add Customer',components:[row('name','Customer name',100,true),row('phone','Phone number',50),row('email','Email address',100),row('zip','ZIP code',20),row('address','Service address',250)]}};
}
export async function handleManualCustomer(i,c,f=fetch,now=Date.now(),authorized=false){
 if(!configured(c))return privateReply('Customer management is not configured.');
 const channel=i.channel_id??i.channel?.id;
 if(!authorized||!snow(i.guild_id)||!snow(i.application_id)||!snow(i.member?.user?.id)||channel!==c.DISCORD_CUSTOMERS_CHANNEL_ID||(i.channel_id&&i.channel?.id&&i.channel_id!==i.channel.id))return privateReply('You do not have permission to add customers here.');
 const action=i.data.custom_id;
 if(i.type===3&&action===PREFIX+'new'){
  if(!validPanel(i.message,c,i.application_id))return privateReply('Open the authorized customer management panel.');
  return json(modal(i.message.id));
 }
 if(i.type!==5||!action.startsWith(PREFIX+'submit:'))return privateReply('Unknown customer action.');
 const panelId=action.slice((PREFIX+'submit:').length);
 if(!snow(panelId)||!snow(i.id)||typeof i.token!=='string'||!i.token||i.token.length>300||(i.message?.id&&i.message.id!==panelId))return privateReply('Invalid customer form reference.');
 const fields={};
 for(const row of i.data.components||[])for(const input of row.components||[])if(input.type===4&&['name','phone','email','zip','address'].includes(input.custom_id))fields[input.custom_id]=input.value;
 let payload;
 try{payload=manualCustomerPayload(fields,i,c,now)}catch(e){return privateReply(e.message)}
 if(i.message?.author&&i.message?.embeds?.length&&!validPanel(i.message,c,i.application_id))return privateReply('Open the authorized customer management panel.');
 // Defer first; verify the panel from the bot API before writing a card.
 const callback=API+'/interactions/'+i.id+'/'+encodeURIComponent(i.token)+'/callback';
 try{const ack=await call(f,callback,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:5,data:{flags:64}})});if(!ack.ok)return new Response(null,{status:202})}catch{return new Response(null,{status:202})}
 let content='Customer creation could not be confirmed. Check the customer channel before retrying.';
 try{
  const url=API+'/channels/'+channel+'/messages';
  const r=await call(f,url+'/'+panelId,{headers:headers(c)},8000);
  if(!r.ok)throw Error('Panel unavailable');
  const panel=await r.json();
  if(panel.id!==panelId||!validPanel(panel,c,i.application_id))throw Error('Panel invalid');
  const posted=await call(f,url,{method:'POST',headers:headers(c),body:JSON.stringify(payload)},8000);
  if(!posted.ok)throw Error('Card creation failed');
  const card=await posted.json();
  if(!snow(card?.id)||card.channel_id!==channel||card.author?.id!==i.application_id)throw Error('Card unconfirmed');
  content='Customer added. [View customer card](https://discord.com/channels/'+i.guild_id+'/'+channel+'/'+card.id+').';
 }catch{}
 try{await call(f,API+'/webhooks/'+i.application_id+'/'+encodeURIComponent(i.token)+'/messages/@original',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({content,allowed_mentions:{parse:[]}})},8000)}catch{}
 return new Response(null,{status:202});
}
export async function initializeCustomerPanel(c,f=fetch){
 if(!configured(c))return json({error:'Customer channel or bot credentials not configured'},503);
 try{
  const h=headers(c),base=API+'/channels/'+c.DISCORD_CUSTOMERS_CHANNEL_ID+'/messages';
  const botResponse=await call(f,API+'/users/@me',{headers:h},8000);
  if(!botResponse.ok)throw Error('Bot identity');
  const bot=await botResponse.json();if(!snow(bot?.id)||bot.bot!==true)throw Error('Bot identity');
  // Scan recent messages for the existing panel. Pin the panel after setup.
  const r=await call(f,base+'?limit=100',{headers:h},8000);
  if(!r.ok)throw Error('Read customer channel');
  const messages=await r.json();if(!Array.isArray(messages))throw Error('Read customer channel');
  const old=messages.find(m=>validPanel(m,c,bot.id));
  if(old)return json({ok:true,messageId:old.id,alreadyExists:true});
  const payload={...buildCustomerPanel(),nonce:'rccpanel'+c.DISCORD_CUSTOMERS_CHANNEL_ID.slice(-15),enforce_nonce:true};
  const p=await call(f,base,{method:'POST',headers:h,body:JSON.stringify(payload)},8000);
  if(!p.ok)throw Error('Create panel');
  const m=await p.json();
  if(!validPanel(m,c,bot.id))throw Error('Panel unconfirmed');
  return json({ok:true,messageId:m.id,alreadyExists:false});
 }catch{return json({error:'Could not initialize customer panel. Check bot access to the customer channel.'},502)}
}
