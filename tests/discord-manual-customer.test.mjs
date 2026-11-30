import test from 'node:test';
import assert from 'node:assert/strict';
import {buildCustomerPanel,manualCustomerPayload,handleManualCustomer,initializeCustomerPanel,moveCustomerPanel} from '../src/lib/discord-manual-customer.mjs';
import {handleScheduleAdmin} from '../src/lib/discord-schedule.mjs';
const id='123456789012345678',channel='223456789012345678',panelId='323456789012345678',cardId='423456789012345678',user='523456789012345678',now=Date.parse('2026-11-30T12:00:00Z');
const config={DISCORD_CUSTOMERS_CHANNEL_ID:channel,DISCORD_BOT_TOKEN:'mock',DISCORD_SCHEDULE_MESSAGE_ID:'623456789012345678',DISCORD_SCHEDULING_ENABLED:'true',DISCORD_SCHEDULE_ADMIN_SECRET:'x'.repeat(40)};
const panel={...buildCustomerPanel(),id:panelId,channel_id:channel,author:{id,bot:true}};
const i={type:3,id,application_id:id,guild_id:id,channel_id:channel,member:{user:{id:user}},message:panel,data:{custom_id:'rcc:customer-manual:new'}};
const noFetch=async()=>assert.fail('Unexpected API call');
test('manual card requires only name and is compatible with existing customer controls',()=>{
 const p=manualCustomerPayload({name:'Example Customer'},i,config,now),fields=Object.fromEntries(p.embeds[0].fields.map(x=>[x.name,x.value]));
 assert.equal(fields['Customer Name'],'Example Customer');assert.equal(fields['Lead Source'],'Manual entry');assert.equal(fields['Lead Reference'],'manual:'+id);assert.equal(fields['Phone Number'],'Not provided');assert.equal(fields['Original Lead'],undefined);assert.equal(p.components[0].components[0].options.length,5);
 assert.equal(p.enforce_nonce,true);assert.ok(p.nonce.length<=25);assert.ok(manualCustomerPayload({name:'Example'},{...i,id:'12345678901234567890'},config,now).nonce.length<=25);
 assert.throws(()=>manualCustomerPayload({name:' '},i,config,now));assert.throws(()=>manualCustomerPayload({name:'Example',email:'bad'},i,config,now));
});
test('only staff using the correct bot panel can open manual form',async()=>{
 const r=await(await handleManualCustomer(i,config,noFetch,now,true)).json();assert.equal(r.type,9);assert.equal(r.data.components.length,5);
 for(const [event,authorized] of [[i,false],[{...i,channel_id:id},true],[{...i,message:{...panel,author:{id:user,bot:true}}},true]]){
  assert.equal((await(await handleManualCustomer(event,config,noFetch,now,authorized)).json()).type,4);
 }
});
test('manual form creates a single card through configured channel and no calendar or CRM calls',async()=>{
 let posts=0,reply; const newer={...panel,id:'723456789012345678'};
 const f=async(url,opts)=>{
  if(url.includes('/callback'))return new Response(null,{status:204});
  if(url.includes('/webhooks/')){reply=JSON.parse(opts.body);return Response.json({})}
  if(url.endsWith('/'+panelId)&&opts.method==='DELETE')return new Response(null,{status:204});
  if(url.endsWith('/'+panelId))return Response.json(panel);
  if(url.endsWith('?limit=100'))return Response.json([panel,{id:cardId}]);
  if(opts.method==='POST'&&JSON.parse(opts.body).components?.[0]?.components?.[0]?.custom_id==='rcc:customer-manual:new')return Response.json(newer);
  assert.equal(url,'https://discord.com/api/v10/channels/'+channel+'/messages');assert.equal(opts.method,'POST');posts++;return Response.json({id:cardId,channel_id:channel,author:{id}});
 };
 const event={...i,type:5,message:undefined,token:'mock-token',data:{custom_id:'rcc:customer-manual:submit:'+panelId,components:[{components:[{type:4,custom_id:'name',value:'Example'}]}]}};
 assert.equal((await handleManualCustomer(event,config,f,now,true)).status,202);
 assert.equal(posts,1);assert.match(reply.content,/Customer added/);
});
test('panel setup is authenticated and reuses recognized existing panel',async()=>{
 const req=secret=>new Request('https://example.com/api/discord-schedule',{method:'POST',headers:{authorization:'Bearer '+secret,'content-type':'application/json'},body:JSON.stringify({initializeCustomerPanel:true})});
 assert.equal((await handleScheduleAdmin(req('wrong'),config,noFetch,now)).status,401);
 const f=async(url,opts)=>{assert.notEqual(opts.method,'POST');return Response.json(url.endsWith('/users/@me')?{id,bot:true}:[panel])};
 const r=await(await handleScheduleAdmin(req(config.DISCORD_SCHEDULE_ADMIN_SECRET),config,f,now)).json();assert.equal(r.messageId,panelId);assert.equal(r.alreadyExists,true);
});
test('panel creation returns confirmed ID and does not create a customer',async()=>{
 let writes=0;
 const f=async(url,opts)=>{
  if(url.endsWith('/users/@me'))return Response.json({id,bot:true});
  if(url.endsWith('?limit=100'))return Response.json([]);
  writes++;assert.equal(JSON.parse(opts.body).embeds,undefined);assert.equal(JSON.parse(opts.body).components[0].components[0].label,'Add Customer');return Response.json(panel);
 };
 const r=await(await initializeCustomerPanel(config,f)).json();assert.equal(r.ok,true);assert.equal(r.alreadyExists,false);assert.equal(writes,1);
});

test('compact panel has no embed or visible text',()=>{
 const p=buildCustomerPanel();assert.equal(p.embeds,undefined);assert.equal(p.content,undefined);assert.equal(p.components[0].components[0].label,'Add Customer');
});
test('move posts new panel below card then removes only recognized old control',async()=>{
 const legacy={...panel,embeds:[{title:'Customer Management',footer:{text:'RCC customer management panel v1'}}]};
 const card={id:cardId,channel_id:channel,author:{id,bot:true},embeds:[{title:'Customer Card'}]};
 const newest={...panel,id:'723456789012345678'};
 const operations=[];
 const f=async(url,opts)=>{
  if(url.endsWith('?limit=100'))return Response.json([card,legacy]);
  operations.push([opts.method,url]);
  if(opts.method==='POST')return Response.json(newest);
  assert.equal(url.endsWith('/'+panelId),true);return new Response(null,{status:204});
 };
 const r=await moveCustomerPanel(config,f,id,cardId);
 assert.equal(r.messageId,newest.id);assert.deepEqual(operations.map(x=>x[0]),['POST','DELETE']);
});
test('failed replacement never removes existing control',async()=>{
 let deletes=0;
 const f=async(url,opts)=>{
  if(url.endsWith('?limit=100'))return Response.json([{id:cardId},panel]);
  if(opts.method==='DELETE')deletes++;
  return Response.json({error:'mock'},{status:500});
 };
 await assert.rejects(()=>moveCustomerPanel(config,f,id,cardId));assert.equal(deletes,0);
});
