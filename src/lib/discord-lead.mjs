import { leadActions } from './discord-interactions.mjs';

/** @param {{name:string, phone:string, email:string, zip:string, source:string, reference:string, crmConfigured:boolean, crmSaved:boolean}} lead */
export function buildDiscordLead(lead, buttons = false) {
    const field = (name, value, inline = true) => ({ name, value: value || 'Not provided', inline });
    const landing = lead.source === 'Landing page';
    const main = lead.source === 'Main website';
    return {
        allowed_mentions: { parse: [] },
        ...(buttons ? { components: leadActions() } : {}),
        embeds: [{
            author: { name: 'Royal Crest Cleaning' },
            title: 'New Website Quote Request',
            description: 'A new customer has submitted a cleaning inquiry.',
            color: landing ? 0x3498DB : main ? 0x2ECC71 : 0xD4AF37,
            fields: [
                field('Customer Name', lead.name, false),
                field('Phone Number', lead.phone),
                field('Email Address', lead.email),
                field('ZIP Code', lead.zip),
                field('Lead Source', lead.source),
                field('Lead Status', 'Awaiting Contact'),
                field('CRM Status', lead.crmConfigured ? (lead.crmSaved ? 'Saved' : 'Not saved — manual recovery required') : 'Not configured'),
                field('Lead Reference', lead.reference, false),
            ],
            footer: { text: 'Royal Crest Cleaning • Lead Management' },
            timestamp: new Date().toISOString(),
        }],
    };
}

/** @param {{token:string, channelId:string, lead:Parameters<typeof buildDiscordLead>[0], fetcher?:typeof fetch, buttons?:boolean}} options */
export async function sendDiscordLead({ token, channelId, lead, fetcher = fetch, buttons = false }) {
    if (!token || !/^\d{17,20}$/.test(channelId)) throw new Error('Invalid Discord configuration');
    const response = await fetcher(`https://discord.com/api/v10/channels/${channelId}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(buildDiscordLead(lead, buttons)),
        signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error(`Discord delivery failed (${response.status})`);
}
