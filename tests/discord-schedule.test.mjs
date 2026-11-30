import test from 'node:test';
import assert from 'node:assert/strict';
import {localStart,buildJob,buildAgenda,handleScheduleInteraction,handleScheduleAdmin} from '../src/lib/discord-schedule.mjs';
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
