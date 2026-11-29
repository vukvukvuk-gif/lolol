import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { handleDiscordInteraction, leadActions, actionsEnabled } from '../src/lib/discord-interactions.mjs';
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const now = 1780000000000;
const channel = '123456789012345678', app = '223456789012345678', user = '323456789012345678', message = '423456789012345678', guild = '523456789012345678';
const config = { DISCORD_PUBLIC_KEY: publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('hex'), DISCORD_CHANNEL_ID:channel, DISCORD_BOT_TOKEN:'fake', DISCORD_LEAD_ACTIONS_ENABLED:'true' };
const event = (action='resolve') => ({ type:3, application_id:app, guild_id:guild, channel_id:channel, member:{user:{id:user},permissions:'8192',roles:[]}, data:{component_type:2,custom_id:'rcc:lead:'+action+':v1'}, message:{id:message,channel_id:channel,author:{id:app,bot:true},components:leadActions(),embeds:[{title:'New Customer Inquiry',color:123,fields:[{name:'Lead Status',value:'Awaiting Contact'},{name:'Lead Reference',value:'test'},{name:'Customer Name',value:'Fake Customer'}]}]} });
function req(body, {tampered=false, stamp=String(now/1000)}={}) {
    const raw=JSON.stringify(body);
    const signature=sign(null,Buffer.from(stamp+raw),privateKey).toString('hex');
    return new Request('https://example.com/api/discord-interactions',{method:'POST',headers:{'x-signature-ed25519':signature,'x-signature-timestamp':stamp},body:tampered?raw+' ':raw});
}
const noFetch = async () => assert.fail('unexpected API call');
test('signed PING works even before actions enabled',async()=>assert.deepEqual(await (await handleDiscordInteraction(req({type:1}),{...config,DISCORD_LEAD_ACTIONS_ENABLED:'false'},noFetch,now)).json(),{type:1}));
test('tampering and stale timestamp rejected',async()=>{for(const r of [req({type:1},{tampered:true}),req({type:1},{stamp:String(now/1000-301)})])assert.equal((await handleDiscordInteraction(r,config,noFetch,now)).status,401)});
test('resolve updates original, preserves customer, disables resolve',async()=>{const r=await (await handleDiscordInteraction(req(event()),config,noFetch,now)).json();assert.equal(r.type,7);assert.equal(r.data.embeds[0].color,0x248046);assert.match(r.data.embeds[0].fields[0].value,/Resolved.*followed up/);assert.equal(r.data.embeds[0].fields[2].value,'Fake Customer');assert.equal(r.data.components[0].components[0].disabled,true);assert.equal(r.data.components[0].components[1].label,'Delete')});
test('unauthorized member, channel and foreign author cannot act',async()=>{for(const change of [i=>i.member.permissions='0',i=>i.channel_id='923456789012345678',i=>i.message.author.id=user]){const i=event('delete');change(i);const r=await(await handleDiscordInteraction(req(i),config,noFetch,now)).json();assert.equal(r.type,4);assert.match(r.data.content,/permission|authorized/)}});
test('explicit staff role can resolve',async()=>{const i=event();i.member.permissions='0';i.member.roles=[guild];const r=await(await handleDiscordInteraction(req(i),{...config,DISCORD_LEAD_ROLE_IDS:guild},noFetch,now)).json();assert.equal(r.type,7)});
test('delete targets only clicked bot message',async()=>{const r=await(await handleDiscordInteraction(req(event('delete')),config,async(url,opts)=>{assert.equal(url,'https://discord.com/api/v10/channels/'+channel+'/messages/'+message);assert.equal(opts.method,'DELETE');assert.equal(opts.headers.Authorization,'Bot fake');return new Response(null,{status:204})},now)).json();assert.match(r.data.content,/removed/);assert.equal(r.data.flags,64)});
test('delete failure is not reported as success',async()=>{const r=await(await handleDiscordInteraction(req(event('delete')),config,async()=>new Response(null,{status:403}),now)).json();assert.match(r.data.content,/Could not delete/)});
test('disabled and unknown actions do not modify messages',async()=>{assert.equal(actionsEnabled({...config,DISCORD_LEAD_ACTIONS_ENABLED:'false'}),false);const r=await(await handleDiscordInteraction(req(event()),{...config,DISCORD_LEAD_ACTIONS_ENABLED:'false'},noFetch,now)).json();assert.match(r.data.content,/not enabled/);const i=event();i.data.custom_id='unknown';assert.match((await(await handleDiscordInteraction(req(i),config,noFetch,now)).json()).data.content,/Unknown/)});

const customers = '623456789012345678', cardId = '723456789012345678';
const customerConfig = {...config,DISCORD_CUSTOMERS_CHANNEL_ID:customers};
test('resolve creates a customer card before updating the original lead',async()=>{
    const i=event(); i.message.embeds[0].fields.push({name:'Phone Number',value:'555-0100'},{name:'Email Address',value:'fake@example.com'},{name:'Lead Source',value:'Meta Ads'});
    const r=await(await handleDiscordInteraction(req(i),customerConfig,async(url,opts)=>{
        assert.equal(url,'https://discord.com/api/v10/channels/'+customers+'/messages');
        assert.equal(opts.method,'POST'); assert.equal(opts.headers.Authorization,'Bot fake');
        const p=JSON.parse(opts.body); assert.equal(p.nonce,'cust:'+message);assert.equal(p.enforce_nonce,true);
        assert.deepEqual(p.allowed_mentions,{parse:[]});
        const field=name=>p.embeds[0].fields.find(f=>f.name===name).value;
        assert.equal(field('Customer Name'),'Fake Customer');assert.equal(field('Lead Source'),'Meta Ads');
        assert.equal(field('Customer Status'),'Contacted — booking pending');assert.equal(field('ZIP Code'),'Not provided');
        assert.match(field('Original Lead'),new RegExp(message));
        return Response.json({id:cardId,channel_id:customers,author:{id:app}});
    },now)).json();
    assert.equal(r.type,7);assert.match(r.data.embeds[0].fields[0].value,new RegExp(cardId));assert.equal(r.data.components[0].components[0].disabled,true);
});
test('failed or unconfirmed card delivery leaves lead open',async()=>{
    for(const fetcher of [async()=>new Response(null,{status:403}),async()=>{throw Error('timeout')},async()=>Response.json({id:cardId,channel_id:channel,author:{id:app}})]){
        const r=await(await handleDiscordInteraction(req(event()),customerConfig,fetcher,now)).json();
        assert.equal(r.type,4);assert.match(r.data.content,/lead remains open/);
    }
});
test('same or invalid customer channel rejected without posting',async()=>{
    for(const target of [channel,'invalid']){
        const r=await(await handleDiscordInteraction(req(event()),{...config,DISCORD_CUSTOMERS_CHANNEL_ID:target},noFetch,now)).json();
        assert.match(r.data.content,/lead remains open/);
    }
});
test('already resolved leads do not create a second card',async()=>{
    const i=event(); i.message.embeds[0].fields[0].value='Resolved — followed up';
    const r=await(await handleDiscordInteraction(req(i),customerConfig,noFetch,now)).json();
    assert.match(r.data.content,/already been resolved/);
});
test('unauthorized users cannot create customer cards',async()=>{
    const i=event();i.member.permissions='0';
    const r=await(await handleDiscordInteraction(req(i),customerConfig,noFetch,now)).json();
    assert.match(r.data.content,/permission/);
});
test('delete never posts a customer card',async()=>{
    const r=await(await handleDiscordInteraction(req(event('delete')),customerConfig,async(url,opts)=>{
        assert.equal(opts.method,'DELETE');assert.match(url,new RegExp('/'+channel+'/messages/'+message+'$'));
        return new Response(null,{status:204});
    },now)).json();
    assert.match(r.data.content,/removed/);
});
