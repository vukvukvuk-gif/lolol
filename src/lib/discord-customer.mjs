export const customerBookingComponents = () => [{type:1,components:[{type:3,custom_id:'rcc:schedule:customer:new',placeholder:'Schedule a cleaning — choose frequency',min_values:1,max_values:1,options:[
            {label:'One-time',value:'once'},{label:'Weekly',value:'weekly'},{label:'Every 2 weeks',value:'biweekly'},{label:'Every 4 weeks',value:'fourweekly'},{label:'Monthly',value:'monthly'}
        ]}]},{type:1,components:[{type:2,style:2,label:'Refresh customer',custom_id:'rcc:schedule:customer:refresh'},{type:2,style:2,label:'Visit history',custom_id:'rcc:schedule:customer:history'},{type:2,style:2,label:'Edit contact',custom_id:'rcc:schedule:customer:contact'}]}];

const snowflake = value => typeof value === 'string' && /^\d{17,20}$/.test(value);

/** Build a card from the original signed lead message, never from client-supplied routing data. */
export function buildCustomerCard({ embed, guildId, channelId, messageId, userId, now }) {
    const get = name => embed.fields?.find(f => f.name === name)?.value;
    const field = (name, value, inline = true) => ({ name, value: typeof value === 'string' && value.trim() ? value.slice(0, 1024) : 'Not provided', inline });
    const fields = [
        field('Customer Name', get('Customer Name'), false),
        field('Phone Number', get('Phone Number')),
        field('Email Address', get('Email Address')),
        field('ZIP Code', get('ZIP Code')),
        field('Lead Source', get('Lead Source')),
        field('Customer Status', 'Contacted — booking pending'),
        field('Followed Up By', '<@' + userId + '>'),
        field('Follow-up Time', '<t:' + Math.floor(now / 1000) + ':f>'),
        field('Lead Reference', get('Lead Reference'), false),
    ];
    if (get('CRM Status')) fields.push(field('CRM Status', get('CRM Status'), false));
    return {
        allowed_mentions: { parse: [] },
        nonce: 'cust:' + messageId,
        enforce_nonce: true,
        embeds: [{
            author: { name: 'Royal Crest Cleaning' },
            title: 'Customer Card',
            description: 'Follow-up completed. Booking has not yet been confirmed.',
            color: 0xD4AF37,
            fields: [...fields, field('Original Lead', '[View lead](https://discord.com/channels/' + guildId + '/' + channelId + '/' + messageId + ')', false)],
            footer: { text: 'Royal Crest Cleaning • Customer Management' },
            timestamp: new Date(now).toISOString(),
        }],
    };
}

export async function createCustomerCard({ config, embed, interaction, now, fetcher = fetch }) {
    const target = config.DISCORD_CUSTOMERS_CHANNEL_ID;
    if (!snowflake(target) || target === interaction.channel_id || !config.DISCORD_BOT_TOKEN) throw new Error('Invalid customer channel configuration');
    const payload = buildCustomerCard({ embed, guildId: interaction.guild_id, channelId: interaction.channel_id, messageId: interaction.message.id, userId: interaction.member.user.id, now });
    if (config.DISCORD_SCHEDULING_ENABLED === 'true' && snowflake(config.DISCORD_SCHEDULE_MESSAGE_ID)) {
        payload.components = customerBookingComponents();
    }
    // Keep the synchronous Discord interaction within its three-second response deadline.
    const response = await fetcher('https://discord.com/api/v10/channels/' + target + '/messages', {
        method: 'POST',
        headers: { Authorization: 'Bot ' + config.DISCORD_BOT_TOKEN, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(1500),
    });
    if (!response.ok) throw new Error('Customer card delivery failed');
    const card = await response.json();
    if (!snowflake(card?.id) || card.channel_id !== target || card.author?.id !== interaction.application_id) throw new Error('Unexpected customer card response');
    return { id: card.id, channelId: target };
}
