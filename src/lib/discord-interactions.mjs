import { createPublicKey, verify } from 'node:crypto';
import { isManualCustomerAction, handleManualCustomer, moveCustomerPanel } from './discord-manual-customer.mjs';
import { createCustomerCard } from './discord-customer.mjs';
import { isScheduleAction, handleScheduleInteraction } from './discord-schedule.mjs';

const snowflake = value => typeof value === 'string' && /^\d{17,20}$/.test(value);
const keyPattern = /^[0-9a-f]{64}$/i;
export const leadActions = (resolved = false) => [{
    type: 1,
    components: [
        { type: 2, style: 3, label: resolved ? 'Resolved' : 'Resolve', custom_id: 'rcc:lead:resolve:v1', disabled: resolved },
        { type: 2, style: 4, label: 'Delete', custom_id: 'rcc:lead:delete:v1' },
    ],
}];

export function actionsEnabled(config) {
    return config.DISCORD_LEAD_ACTIONS_ENABLED === 'true' && keyPattern.test(config.DISCORD_PUBLIC_KEY || '');
}

export function validSignature(raw, signature, timestamp, publicKey, now = Date.now()) {
    if (!keyPattern.test(publicKey || '') || !/^[0-9a-f]{128}$/i.test(signature || '') || !/^\d{10}$/.test(timestamp || '')) return false;
    if (Math.abs(now - Number(timestamp) * 1000) > 300000) return false;
    try {
        const key = createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(publicKey, 'hex')]), format: 'der', type: 'spki' });
        return verify(null, Buffer.concat([Buffer.from(timestamp), raw]), key, Buffer.from(signature, 'hex'));
    } catch { return false; }
}

const reply = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const privateReply = content => reply({ type: 4, data: { content, flags: 64, allowed_mentions: { parse: [] } } });

function permitted(member, config) {
    if (!snowflake(member?.user?.id)) return false;
    try {
        const permissions = BigInt(member.permissions || '0');
        if ((permissions & (8n | 8192n)) !== 0n) return true; // Administrator or Manage Messages
    } catch { return false; }
    const roles = (config.DISCORD_LEAD_ROLE_IDS || '').split(',').map(s => s.trim()).filter(snowflake);
    return Array.isArray(member.roles) && member.roles.some(role => roles.includes(role));
}

// Copy only writable embed properties; Discord adds read-only proxy and size fields.
function editableEmbed(e) {
    const result = {};
    for (const key of ['title', 'description', 'url', 'timestamp', 'color']) if (e[key] != null) result[key] = e[key];
    if (e.author?.name) result.author = { name: e.author.name, ...(e.author.url ? { url: e.author.url } : {}), ...(e.author.icon_url ? { icon_url: e.author.icon_url } : {}) };
    if (e.footer?.text) result.footer = { text: e.footer.text, ...(e.footer.icon_url ? { icon_url: e.footer.icon_url } : {}) };
    for (const key of ['thumbnail', 'image']) if (e[key]?.url) result[key] = { url: e[key].url };
    if (Array.isArray(e.fields)) result.fields = e.fields.map(f => ({ name: f.name, value: f.value, inline: !!f.inline }));
    return result;
}

/** @param {Request} request */
export async function handleDiscordInteraction(request, config, fetcher = fetch, now = Date.now(), defer = null) {
    if (request.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);
    const raw = Buffer.from(await request.arrayBuffer());
    if (raw.length > 128000 || !validSignature(raw, request.headers.get('x-signature-ed25519'), request.headers.get('x-signature-timestamp'), config.DISCORD_PUBLIC_KEY, now)) {
        return reply({ error: 'Invalid signature' }, 401);
    }
    let i;
    try { i = JSON.parse(raw.toString('utf8')); } catch { return reply({ error: 'Invalid JSON' }, 400); }
    if (i?.type === 1) return reply({ type: 1 });
    if (isManualCustomerAction(i)) return handleManualCustomer(i, config, fetcher, now, permitted(i.member, config));
    if (isScheduleAction(i)) return handleScheduleInteraction(i, config, fetcher, now, permitted(i.member, config));
    if (i?.type !== 3 || i.data?.component_type !== 2) return privateReply('Unsupported interaction.');
    if (!actionsEnabled(config)) return privateReply('Lead actions are not enabled yet.');
    const action = i.data.custom_id;
    if (!['rcc:lead:resolve:v1', 'rcc:lead:delete:v1'].includes(action)) return privateReply('Unknown lead action.');
    const msg = i.message;
    if (!snowflake(i.guild_id) || !snowflake(config.DISCORD_CHANNEL_ID) || i.channel_id !== config.DISCORD_CHANNEL_ID ||
        !snowflake(msg?.id) || msg.channel_id !== i.channel_id || !snowflake(i.application_id) || msg.author?.id !== i.application_id ||
        msg.author?.bot !== true || !Array.isArray(msg.embeds) ||
        !msg.components?.some(row => row.components?.some(button => button.custom_id === action))) return privateReply('This is not an authorized lead message.');
    if (!permitted(i.member, config)) return privateReply('You do not have permission to manage leads.');
    const leadIndex = msg.embeds.findIndex(e => e.fields?.some(f => f.name === 'Lead Status') && e.fields?.some(f => f.name === 'Lead Reference'));
    if (leadIndex < 0) return privateReply('This message is not a recognized lead.');
    if (action === 'rcc:lead:resolve:v1') {
        const embeds = msg.embeds.map(editableEmbed);
        const embed = embeds[leadIndex];
        const status = embed.fields.find(f => f.name === 'Lead Status');
        if (status.value.startsWith('Resolved')) return privateReply('This lead has already been resolved.');
        status.value = 'Resolved — followed up\nBy <@' + i.member.user.id + '> • <t:' + Math.floor(now / 1000) + ':f>';
        if (config.DISCORD_CUSTOMERS_CHANNEL_ID) {
            try {
                const card = await createCustomerCard({ config, embed: msg.embeds[leadIndex], interaction: i, now, fetcher });
                if (defer) {
                    try { defer(moveCustomerPanel(config, fetcher, i.application_id, card.id).catch(() => { console.warn('RCC customer panel move failed'); })); } catch { /* Lead remains successfully resolved. */ }
                }
                status.value += '\n[View customer card](https://discord.com/channels/' + i.guild_id + '/' + card.channelId + '/' + card.id + ')';
            } catch {
                // Do not mark the lead resolved when card creation is unconfirmed.
                return privateReply('Customer card creation could not be confirmed. Check #customers before retrying. The lead remains open.');
            }
        }
        embed.color = 0x248046;
        return reply({ type: 7, data: { embeds, components: leadActions(true), allowed_mentions: { parse: [] } } });
    }
    if (!config.DISCORD_BOT_TOKEN) return privateReply('Bot credentials are not configured.');
    try {
        const response = await fetcher('https://discord.com/api/v10/channels/' + i.channel_id + '/messages/' + msg.id, {
            method: 'DELETE', headers: { Authorization: 'Bot ' + config.DISCORD_BOT_TOKEN }, signal: AbortSignal.timeout(1500),
        });
        if (response.ok || response.status === 404) return privateReply('Lead notification removed. CRM records were not changed.');
        return privateReply('Could not delete the lead notification. Try again.');
    } catch { return privateReply('Discord did not confirm deletion. Check the channel before retrying.'); }
}
