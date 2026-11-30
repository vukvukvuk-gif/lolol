import test from 'node:test';
import assert from 'node:assert/strict';
import {localStart,buildJob,buildAgenda,handleScheduleInteraction,handleScheduleAdmin,handleScheduleCron,visitKey,editVisitPatch,hasCleanerConflict,projectCustomer,customerVisits,contactPatch,customerLinkPatch} from '../src/lib/discord-schedule.mjs';
const id='123456789012345678',now=Date.parse('2026-11-29T12:00:00Z');
const config={DISCORD_SCHEDULING_ENABLED:'true',DISCORD_SCHEDULE_CHANNEL_ID:id,DISCORD_BOT_TOKEN:'fake',GOOGLE_CALENDAR_ID:'fake',GOOGLE_CALENDAR_SERVICE_ACCOUNT_JSON:'{}'};
test('Eastern daylight saving conversion and invalid dates',()=>{
 assert.equal(new Date(localStart('2026-12-02','09:00')).toISOString(),'2026-12-02T14:00:00.000Z');
 assert.equal(new Date(localStart('2027-07-02','09:00')).toISOString(),'2027-07-02T13:00:00.000Z');
 for(const [date,time] of [['2027-02-30','09:00'],['2027-03-14','02:30'],['2027-11-07','01:30']])assert.throws(()=>localStart(date,time));
});
test('job event ID is stable across retries and exact duration preserved',()=>{
 const values={customer:'Example',service:'Deep clean',date:'2026-12-02',start:'09:00',minutes:'130'};
 const a=buildJob(values,id,now),b=buildJob(values,id,now);
 assert.equal(a.id,b.id);assert.equal(a.end.dateTime,'2026-12-02T16:10:00.000Z');assert.equal(a.visibility,'private');
 assert.throws(()=>buildJob({...values,minutes:'0'},id,now));
});
test('agenda excludes cancellations and limits mentions',()=>{
 const a=buildAgenda([{summary:'Example',start:{date:'2026-12-02'}},{summary:'Hidden',status:'cancelled'}],now);
 assert.match(a.embeds[0].description,/Example/);assert.doesNotMatch(a.embeds[0].description,/Hidden/);assert.deepEqual(a.allowed_mentions,{parse:[]});assert.equal(a.components[0].components.length,2);
});
const i={type:3,guild_id:id,channel_id:id,application_id:id,data:{custom_id:'rcc:schedule:new:v1'},message:{id,channel_id:id,author:{id,bot:true},embeds:[{footer:{text:'RCC schedule v1'}}]}};
const noFetch=async()=>assert.fail('Unexpected external request');
test('authorized schedule button opens modal',async()=>{
 const r=await(await handleScheduleInteraction(i,config,noFetch,now,true)).json();assert.equal(r.type,9);assert.equal(r.data.components.length,5);
});
test('unauthorized or foreign message cannot open scheduling modal',async()=>{
 for(const [event,allowed] of [[i,false],[{...i,channel_id:'223456789012345678'},true],[{...i,message:{...i.message,author:{id:'223456789012345678',bot:true}}},true]]){
  const r=await(await handleScheduleInteraction(event,config,noFetch,now,allowed)).json();assert.equal(r.type,4);
 }
});
test('schedule admin rejects missing or wrong secret before external requests',async()=>{
 const r=await handleScheduleAdmin(new Request('https://example.com/api/discord-schedule',{method:'POST',headers:{authorization:'Bearer wrong'}}),{...config,DISCORD_SCHEDULE_ADMIN_SECRET:'x'.repeat(40)},noFetch,now);assert.equal(r.status,401);
});

test('price and recurring rules are persisted to Google with per-visit dollars',()=>{
 const values={customer:'Example',service:'Standard',date:'2026-12-02',start:'09:00',minutes:'120',price:'180.50'};
 for(const [frequency,rule] of [['once',undefined],['weekly','RRULE:FREQ=WEEKLY;INTERVAL=1'],['biweekly','RRULE:FREQ=WEEKLY;INTERVAL=2'],['fourweekly','RRULE:FREQ=WEEKLY;INTERVAL=4'],['monthly','RRULE:FREQ=MONTHLY;INTERVAL=1']]){
  const j=buildJob({...values,frequency},id,now);
  assert.equal(j.recurrence?.[0],rule);assert.equal(j.extendedProperties.private.rccPriceCents,'18050');assert.match(j.description,/Price per visit: \$180\.50/);
  assert.equal(j.start.timeZone,'America/New_York');
 }
 for(const price of ['','-1','1.001','NaN','1000000'])assert.throws(()=>buildJob({...values,price},id,now));
 assert.throws(()=>buildJob({...values,frequency:'constructor'},id,now));
});
test('agenda counts recurring instances, excludes cancellations, and reports missing prices separately',()=>{
 const event={summary:'Example',start:{date:'2026-12-02'},recurringEventId:'series',extendedProperties:{private:{rccPriceCents:'18050',rccFrequency:'biweekly'}}};
 const a=buildAgenda([event,{...event,start:{date:'2026-12-09'},description:'Price per visit: $200.00'},{summary:'Manual event',start:{date:'2026-12-03'}},{...event,status:'cancelled'}],now);
 const fields=Object.fromEntries(a.embeds[0].fields.map(f=>[f.name,f.value]));
 assert.equal(fields['Known booked revenue'],'$380.50');assert.equal(fields['Scheduled visits'],'3');assert.equal(fields['Missing prices'],'1');assert.match(a.embeds[0].description,/Every 2 weeks/);assert.match(a.embeds[0].description,/Price not entered/);
});
test('recurring buttons open a five-field priced modal',async()=>{
 const r=await(await handleScheduleInteraction({...i,data:{custom_id:'rcc:schedule:new:monthly'}},config,noFetch,now,true)).json();
 assert.equal(r.type,9);assert.match(r.data.custom_id,/:monthly$/);assert.equal(r.data.components.length,5);assert.equal(r.data.components[4].components[0].custom_id,'price');
});
test('invalid price on a recurring submission fails before any network request',async()=>{
 const event={...i,type:5,data:{custom_id:'rcc:schedule:submit:'+id+':weekly',components:Object.entries({customer:'Example',service:'Standard',appointment:'2026-12-02 09:00',minutes:'120',price:'-10'}).map(([custom_id,value])=>({components:[{type:4,custom_id,value}]}))}};
 const r=await(await handleScheduleInteraction(event,config,noFetch,now,true)).json();assert.equal(r.type,4);assert.match(r.data.content,/valid USD price/);
});

test('admin reports sanitized provider failure stages without leaking credentials',async()=>{
 const {generateKeyPairSync}=await import('node:crypto');
 const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 const c={...config,DISCORD_SCHEDULE_ADMIN_SECRET:'x'.repeat(40),GOOGLE_CALENDAR_SERVICE_ACCOUNT_JSON:JSON.stringify({client_email:'fake@example.com',private_key:privateKey.export({type:'pkcs8',format:'pem'})}),DISCORD_SCHEDULE_MESSAGE_ID:id};
 const req=()=>new Request('https://example.com/api/discord-schedule',{method:'POST',headers:{authorization:'Bearer '+c.DISCORD_SCHEDULE_ADMIN_SECRET}});
 const mock=stage=>async(url,opts)=>{
  if(url.includes('oauth2.googleapis.com'))return Response.json({access_token:'secret-token',expires_in:3600});
  if(url.includes('googleapis.com'))return stage==='google'?Response.json({error:{code:403,message:'PRIVATE'}},{status:403}):Response.json({items:[]});
  if(opts.method==='PATCH')return Response.json({code:50035,message:'PRIVATE'},{status:400});
  return stage==='missing'?Response.json({code:10008,message:'PRIVATE'},{status:404}):Response.json({id,channel_id:id,author:{bot:true},embeds:[{footer:{text:'RCC schedule v1'}}]});
 };
 for(const [stage,expected,status,providerCode] of [['google','GOOGLE_LIST_EVENTS',403,403],['missing','DISCORD_READ_MESSAGE',404,10008],['bad','DISCORD_UPDATE_MESSAGE',400,50035]]){
  const r=await handleScheduleAdmin(req(),c,mock(stage),now);
  assert.equal(r.status,502);const b=await r.json();assert.equal(b.stage,expected);assert.equal(b.upstreamStatus,status);assert.equal(b.providerCode,providerCode);assert.doesNotMatch(JSON.stringify(b),/PRIVATE|secret-token|fake@example/);
 }
 const r=await handleScheduleAdmin(req(),{...c,GOOGLE_CALENDAR_SERVICE_ACCOUNT_JSON:'{broken'},noFetch,now);
 assert.equal((await r.json()).stage,'GOOGLE_CREDENTIALS_INVALID_JSON');
});

const visit={id:'google_instance_123',etag:'"rev1"',summary:'Test Cleaning',start:{dateTime:'2026-12-02T14:00:00Z'},end:{dateTime:'2026-12-02T16:00:00Z'},recurringEventId:'master',description:'Preserve notes',extendedProperties:{private:{rccFrequency:'weekly',other:'keep'}}};
test('visit selectors bind event version and avoid meetings with attendees',()=>{
 const a=buildAgenda([visit,{...visit,id:'meeting',attendees:[{email:'x@example.com'}]}],now);
 const selects=a.components.flatMap(r=>r.components).filter(c=>c.type===3);
 assert.equal(selects.length,3);assert.equal(selects[0].options.length,1);assert.equal(selects[0].options[0].value,visitKey(visit));
 assert.notEqual(visitKey(visit),visitKey({...visit,etag:'"rev2"'}));
});
test('editing a single visit preserves other properties and duration',()=>{
 const p=editVisitPatch(visit,{appointment:'2026-12-03 10:00',price:'200.25'},now);
 assert.equal(p.start.dateTime,'2026-12-03T15:00:00.000Z');assert.equal(p.end.dateTime,'2026-12-03T17:00:00.000Z');assert.equal(p.extendedProperties.private.other,'keep');
 assert.match(p.description,/Preserve notes/);assert.match(p.description,/Price per visit: \$200.25/);assert.equal(p.recurrence,undefined);
 assert.throws(()=>editVisitPatch(visit,{},now));assert.throws(()=>editVisitPatch(visit,{price:'-1'},now));
 const a=buildAgenda([{...visit,...p}],now);assert.match(a.embeds[0].description,/\$200.25/);
});
test('management selection opens confirmation modal and rejects unlisted visit',async()=>{
 const a=buildAgenda([visit],now),key=visitKey(visit),event={...i,message:{...i.message,components:a.components},data:{custom_id:'rcc:schedule:manage:cancel',component_type:3,values:[key]}};
 const r=await(await handleScheduleInteraction(event,config,noFetch,now,true)).json();assert.equal(r.type,9);assert.match(r.data.custom_id,/:cancel:/);
 const bad=await(await handleScheduleInteraction({...event,data:{...event.data,values:['f'.repeat(32)]}},config,noFetch,now,true)).json();assert.equal(bad.type,4);
});
test('cron fails closed without secret or permanent message',async()=>{
 const c={...config,CRON_SECRET:'z'.repeat(40)};
 const req=new Request('https://example.com/api/discord-schedule-cron',{headers:{authorization:'Bearer '+c.CRON_SECRET}});
 assert.equal((await handleScheduleCron(req,config,noFetch,now)).status,401);
 assert.equal((await handleScheduleCron(req,c,noFetch,now)).status,503);
});

test('live-shaped mocked visit edit uses the exact instance and ETag, then refreshes',async()=>{
 const {generateKeyPairSync}=await import('node:crypto');
 const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 const c={...config,DISCORD_SCHEDULE_MESSAGE_ID:id,GOOGLE_CALENDAR_SERVICE_ACCOUNT_JSON:JSON.stringify({client_email:'mock@example.com',private_key:privateKey.export({type:'pkcs8',format:'pem'})})};
 let mutation,agenda,followup;
 const f=async(url,opts)=>{
  if(url.includes('oauth2.googleapis.com'))return Response.json({access_token:'fake',expires_in:3600});
  if(url.includes('googleapis.com')){
   if(opts.method==='PATCH'){mutation={url,opts,body:JSON.parse(opts.body)};return Response.json({...visit,...mutation.body})}
   if(url.endsWith('/master'))return Response.json({recurrence:['RRULE:FREQ=WEEKLY;INTERVAL=2']});
   return Response.json({items:[mutation?{...visit,...mutation.body}:visit]});
  }
  if(url.includes('/callback'))return new Response(null,{status:204});
  if(url.includes('/webhooks/')){followup=JSON.parse(opts.body);return Response.json({})}
  if(opts.method==='PATCH'){agenda=JSON.parse(opts.body);return Response.json({id,channel_id:id})}
  return Response.json({id,channel_id:id,author:{bot:true},embeds:[{footer:{text:'RCC schedule v1'}}]});
 };
 const event={...i,id,token:'mock-token',type:5,data:{custom_id:'rcc:schedule:visit:'+id+':edit:'+visitKey(visit),components:[{components:[{type:4,custom_id:'price',value:'210.50'}]}]}};
 assert.equal((await handleScheduleInteraction(event,c,f,now,true)).status,202);
 assert.match(mutation.url,/google_instance_123\?sendUpdates=none$/);assert.equal(mutation.opts.headers['If-Match'],'"rev1"');assert.match(agenda.embeds[0].description,/Every 2 weeks/);assert.match(agenda.embeds[0].description,/\$210.50/);assert.match(followup.content,/updated/);
 mutation=null;followup=null;
 const stale={...event,data:{...event.data,custom_id:'rcc:schedule:visit:'+id+':edit:'+'f'.repeat(32)}};
 await handleScheduleInteraction(stale,c,f,now,true);assert.equal(mutation,null);assert.match(followup.content,/changed or disappeared/);
});
test('missing dashboard recovery is explicit and only handles confirmed unknown message',async()=>{
 const {generateKeyPairSync}=await import('node:crypto');
 const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 const c={...config,DISCORD_SCHEDULE_ADMIN_SECRET:'q'.repeat(40),DISCORD_SCHEDULE_MESSAGE_ID:id,GOOGLE_CALENDAR_SERVICE_ACCOUNT_JSON:JSON.stringify({client_email:'mock2@example.com',private_key:privateKey.export({type:'pkcs8',format:'pem'})})};
 let posts=0;
 const f=async(url,opts)=>{
  if(url.includes('oauth2.googleapis.com'))return Response.json({access_token:'fake',expires_in:3600});
  if(url.includes('googleapis.com'))return Response.json({items:[]});
  if(opts.method==='POST'){posts++;return Response.json({id:'223456789012345678',channel_id:id})}
  return Response.json({code:10008},{status:404});
 };
 const req=recover=>new Request('https://example.com/api/discord-schedule',{method:'POST',headers:{authorization:'Bearer '+c.DISCORD_SCHEDULE_ADMIN_SECRET,'content-type':'application/json'},body:JSON.stringify({recoverMissing:recover})});
 assert.equal((await handleScheduleAdmin(req(false),c,f,now)).status,502);assert.equal(posts,0);
 const r=await(await handleScheduleAdmin(req(true),c,f,now)).json();assert.equal(r.recovered,true);assert.equal(r.needsMessageId,true);assert.equal(posts,1);
});

test('cleaner assignment keeps price and flags overlapping visits only for the same cleaner',()=>{
 const patch=editVisitPatch(visit,{cleaner:'Maria',price:'230'},now),e={...visit,...patch};
 assert.match(patch.description,/Assigned cleaner: Maria/);assert.equal(patch.extendedProperties.private.rccPriceCents,'23000');
 const clash={...e,id:'other',start:{dateTime:'2026-12-02T15:00:00Z'},end:{dateTime:'2026-12-02T17:00:00Z'}};
 assert.equal(hasCleanerConflict(e,[clash]),true);assert.equal(hasCleanerConflict(e,[{...clash,description:'Assigned cleaner: James'}]),false);
 assert.equal(hasCleanerConflict(e,[{...clash,start:{dateTime:e.end.dateTime}}]),false);
 assert.match(buildAgenda([e,clash],now).embeds[0].description,/Scheduling conflict/);
 const p=editVisitPatch(e,{cleaner:'UNASSIGNED'},now);assert.equal(hasCleanerConflict({...e,...p},[clash]),false);
});
test('customer card booking opens a prefilled modal only in the configured channel',async()=>{
 const customerChannel='323456789012345678',cardId='423456789012345678';
 const c={...config,DISCORD_CUSTOMERS_CHANNEL_ID:customerChannel,DISCORD_SCHEDULE_MESSAGE_ID:id};
 const event={...i,channel_id:customerChannel,data:{custom_id:'rcc:schedule:customer:new',component_type:3,values:['weekly']},message:{...i.message,id:cardId,channel_id:customerChannel,embeds:[{title:'Customer Card',footer:{text:'Royal Crest Cleaning • Customer Management'},fields:[{name:'Customer Name',value:'Fictional Customer'},{name:'Lead Reference',value:'test'}]}],components:[{components:[{custom_id:'rcc:schedule:customer:new',options:[{value:'weekly'}]}]}]}};
 const r=await(await handleScheduleInteraction(event,c,noFetch,now,true)).json();assert.equal(r.type,9);assert.match(r.data.custom_id,/:weekly$/);assert.equal(r.data.components[0].components[0].value,'Fictional Customer');
 assert.equal((await(await handleScheduleInteraction(event,c,noFetch,now,false)).json()).type,4);
 assert.equal((await(await handleScheduleInteraction({...event,channel_id:id},c,noFetch,now,true)).json()).type,4);
});

test('admin upgrades only a recognized bot-owned customer card without changing embed data',async()=>{
 const customerChannel='323456789012345678',cardId='423456789012345678';
 const c={...config,DISCORD_CUSTOMERS_CHANNEL_ID:customerChannel,DISCORD_SCHEDULE_MESSAGE_ID:id,DISCORD_SCHEDULE_ADMIN_SECRET:'x'.repeat(40)};
 const req=()=>new Request('https://example.com/api/discord-schedule',{method:'POST',headers:{authorization:'Bearer '+c.DISCORD_SCHEDULE_ADMIN_SECRET,'content-type':'application/json'},body:JSON.stringify({upgradeCustomerCard:cardId})});
 const card={id:cardId,channel_id:customerChannel,author:{id,bot:true},embeds:[{title:'Customer Card',footer:{text:'Royal Crest Cleaning • Customer Management'},fields:[{name:'Customer Name',value:'Example'},{name:'Lead Reference',value:'test'}]}]};
 let writes=0;
 const mock=(message)=>async(url,opts)=>{
  if(url.endsWith('/users/@me'))return Response.json({id,bot:true});
  assert.match(url,new RegExp('/'+customerChannel+'/messages/'+cardId+'$'));
  if(opts.method==='PATCH'){
   writes++;const p=JSON.parse(opts.body);assert.equal(p.embeds,undefined);assert.equal(p.content,undefined);assert.equal(p.components[0].components[0].options.length,5);
   return Response.json({...message,components:p.components});
  }
  return Response.json(message);
 };
 assert.equal((await(await handleScheduleAdmin(req(),c,mock(card),now)).json()).upgraded,true);assert.equal(writes,1);
 assert.equal((await handleScheduleAdmin(req(),c,mock({...card,author:{id:cardId,bot:true}}),now)).status,409);assert.equal(writes,1);
 assert.equal((await handleScheduleAdmin(req(),{...c,DISCORD_SCHEDULE_MESSAGE_ID:undefined},noFetch,now)).status,503);
});

const customerCard={id:'423456789012345678',channel_id:'323456789012345678',author:{id,bot:true},embeds:[{title:'Customer Card',footer:{text:'Royal Crest Cleaning • Customer Management'},fields:[{name:'Customer Name',value:'Example'},{name:'Lead Reference',value:'test'},{name:'Phone Number',value:'555-0100'}]}]};
test('customer projection uses exact card links, excludes cancelled visits and does not claim completion',()=>{
 const linked={...visit,extendedProperties:{private:{rccCustomerCard:customerCard.id,rccPriceCents:'18000',rccCleaner:'Maria'}}};
 const past={...linked,id:'past',start:{dateTime:'2026-11-20T14:00:00Z'}};
 const foreign={...linked,id:'foreign',extendedProperties:{private:{rccCustomerCard:id}}};
 const e=projectCustomer(customerCard,[linked,past,foreign,{...linked,status:'cancelled'}],now);
 const fields=Object.fromEntries(e.fields.map(f=>[f.name,f.value]));
 assert.equal(fields['Customer Status'],'Scheduled');assert.equal(fields['Phone Number'],'555-0100');assert.equal(fields['Price per visit'],'$180.00');assert.equal(fields['Linked visits (next 365 days)'],'1');
 assert.equal(customerVisits([linked,past,foreign],customerCard.id,now).past.length,1);
 const cancelled=projectCustomer(customerCard,[past,{...linked,status:'cancelled'}],now);
 assert.equal(cancelled.fields.find(f=>f.name==='Customer Status').value,'No upcoming linked visit');
});
test('contact edits preserve identity, allow clearing contact fields and reject invalid email',()=>{
 const p=contactPatch(customerCard,{phone:'CLEAR',address:'123 Example Street',email:'test@example.com'});
 assert.equal(p.changes,3);assert.equal(p.embed.fields.find(f=>f.name==='Lead Reference').value,'test');
 assert.equal(p.embed.fields.find(f=>f.name==='Phone Number').value,'Not provided');
 assert.throws(()=>contactPatch(customerCard,{email:'bad'}));assert.throws(()=>contactPatch(customerCard,{name:'CLEAR'}));
});
test('bulk upgrade scans bounded page and never writes foreign cards',async()=>{
 const c={...config,DISCORD_CUSTOMERS_CHANNEL_ID:customerCard.channel_id,DISCORD_SCHEDULE_MESSAGE_ID:id,DISCORD_SCHEDULE_ADMIN_SECRET:'x'.repeat(40)};
 const req=new Request('https://example.com/api/discord-schedule',{method:'POST',headers:{authorization:'Bearer '+c.DISCORD_SCHEDULE_ADMIN_SECRET,'content-type':'application/json'},body:JSON.stringify({customerCards:'upgrade'})});
 let writes=0;
 const mock=async(url,opts)=>{
  if(url.endsWith('/users/@me'))return Response.json({id,bot:true});
  if(url.includes('?limit=10'))return Response.json([customerCard,{...customerCard,id:'523456789012345678',author:{id:'623456789012345678',bot:true}}]);
  assert.equal(opts.method,'PATCH');writes++;const p=JSON.parse(opts.body);assert.equal(p.embeds,undefined);return Response.json({...customerCard,components:p.components});
 };
 const result=await(await handleScheduleAdmin(req,c,mock,now)).json();
 assert.equal(result.updated,1);assert.equal(result.skipped,1);assert.equal(writes,1);assert.equal(result.nextBefore,null);
});

test('wrong dashboard ID is rejected with actionable diagnosis',async()=>{
 const r=await(await handleScheduleInteraction(i,{...config,DISCORD_SCHEDULE_MESSAGE_ID:'223456789012345678'},noFetch,now,true)).json();
 assert.match(r.data.content,/message ID mismatch/);
});
test('modal with missing source is verified by fetching exact configured message',async()=>{
 const event={...i,type:5,message:undefined,data:{custom_id:'rcc:schedule:submit:'+id+':once',components:[]}};
 let fetched=0;
 const f=async(url)=>{fetched++;assert.match(url,new RegExp('/'+id+'/messages/'+id+'$'));return Response.json(i.message)};
 const r=await(await handleScheduleInteraction(event,{...config,DISCORD_SCHEDULE_MESSAGE_ID:id},f,now,true)).json();
 assert.equal(fetched,1);assert.match(r.data.content,/date and time/);
 const bad=await(await handleScheduleInteraction({...event,data:{...event.data,custom_id:'rcc:schedule:submit:223456789012345678:once'}},{...config,DISCORD_SCHEDULE_MESSAGE_ID:id},noFetch,now,true)).json();
 assert.match(bad.data.content,/message ID mismatch/);
});
test('read-only schedule diagnosis compares configured ID and verifies bot and message format',async()=>{
 const c={...config,DISCORD_SCHEDULE_MESSAGE_ID:id,DISCORD_SCHEDULE_ADMIN_SECRET:'x'.repeat(40)};
 const r=new Request('https://example.com/api/discord-schedule',{method:'POST',headers:{authorization:'Bearer '+c.DISCORD_SCHEDULE_ADMIN_SECRET,'content-type':'application/json'},body:JSON.stringify({diagnoseSchedule:true,messageId:'223456789012345678'})});
 const f=async(url,opts)=>{assert.notEqual(opts.method,'PATCH');return Response.json(url.endsWith('/users/@me')?{id,bot:true}:i.message)};
 const b=await(await handleScheduleAdmin(r,c,f,now)).json();
 assert.equal(b.configuredMessageId,id);assert.equal(b.suppliedMessageMatches,false);assert.equal(b.botMatches,true);assert.equal(b.formatMatches,true);
});

test('link patch preserves event metadata and refuses reassignment',()=>{
 const p=customerLinkPatch(visit,customerCard.id);
 assert.equal(p.extendedProperties.private.other,'keep');assert.equal(p.extendedProperties.private.rccCustomerCard,customerCard.id);
 assert.equal(p.start,undefined);assert.equal(p.summary,undefined);assert.equal(p.recurrence,undefined);
 assert.throws(()=>customerLinkPatch({...visit,...p},id));
 const agenda=buildAgenda([visit,{...visit,...p,id:'linked'}],now);
 assert.match(agenda.embeds[0].description,/Customer not linked/);assert.match(agenda.embeds[0].description,/Customer linked/);
 const link=agenda.components.flatMap(r=>r.components).find(c=>c.custom_id==='rcc:schedule:manage:link');
 assert.equal(link.options.length,1);assert.equal(link.options[0].value,visitKey(visit));
});
test('link dropdown opens explicit confirmation modal',async()=>{
 const a=buildAgenda([visit],now);
 const event={...i,message:{...i.message,components:a.components},data:{custom_id:'rcc:schedule:manage:link',component_type:3,values:[visitKey(visit)]}};
 const r=await(await handleScheduleInteraction(event,config,noFetch,now,true)).json();
 assert.equal(r.type,9);assert.match(r.data.custom_id,/:link:/);assert.equal(r.data.components.length,2);
});
test('existing visit link is a conditional patch, not a new booking, and refreshes both views',async()=>{
 const {generateKeyPairSync}=await import('node:crypto');
 const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 const c={...config,DISCORD_CUSTOMERS_CHANNEL_ID:customerCard.channel_id,DISCORD_SCHEDULE_MESSAGE_ID:id,GOOGLE_CALENDAR_SERVICE_ACCOUNT_JSON:JSON.stringify({client_email:'link-test@example.com',private_key:privateKey.export({type:'pkcs8',format:'pem'})})};
 let event={...visit,recurringEventId:undefined},changes=0,newEvents=0,agenda,cardUpdate,reply;
 const f=async(url,opts)=>{
  if(url.includes('oauth2.googleapis.com'))return Response.json({access_token:'mock',expires_in:3600});
  if(url.includes('googleapis.com')){
   if(opts.method==='POST'){newEvents++;return Response.json({})}
   if(opts.method==='PATCH'){changes++;assert.equal(opts.headers['If-Match'],visit.etag);event={...event,...JSON.parse(opts.body)};return Response.json(event)}
   return Response.json({items:[event]});
  }
  if(url.includes('/callback'))return new Response(null,{status:204});
  if(url.includes('/webhooks/')){reply=JSON.parse(opts.body);return Response.json({})}
  if(url.endsWith('/'+customerCard.id)){
   if(opts.method==='PATCH'){cardUpdate=JSON.parse(opts.body);return Response.json(customerCard)}
   return Response.json(customerCard);
  }
  if(opts.method==='PATCH'){agenda=JSON.parse(opts.body);return Response.json({id,channel_id:id})}
  return Response.json(i.message);
 };
 const request={...i,id,token:'mock-token',type:5,data:{custom_id:'rcc:schedule:visit:'+id+':link:'+visitKey(event),components:[{components:[{type:4,custom_id:'card',value:customerCard.id}]},{components:[{type:4,custom_id:'confirm',value:'LINK'}]}]}};
 assert.equal((await handleScheduleInteraction(request,c,f,now,true)).status,202);
 assert.equal(changes,1);assert.equal(newEvents,0);assert.equal(event.extendedProperties.private.rccCustomerCard,customerCard.id);
 assert.match(agenda.embeds[0].description,/Customer linked/);
 assert.equal(cardUpdate.embeds[0].fields.find(f=>f.name==='Customer Status').value,'Scheduled');assert.match(reply.content,/No duplicate/);
});
