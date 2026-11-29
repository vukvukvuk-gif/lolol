import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDiscordLead, sendDiscordLead } from '../src/lib/discord-lead.mjs';

const lead = { name: 'Test Customer', phone: '555-0100', email: 'test@example.com', zip: '33602', source: 'Landing page', reference: 'test-reference', crmConfigured: true, crmSaved: true };
const field = (payload, name) => payload.embeds[0].fields.find(item => item.name === name).value;

test('landing embed includes customer data, reference, source and CRM state', () => {
    const payload = buildDiscordLead(lead);
    assert.equal(payload.embeds[0].color, 0x3498DB);
    assert.equal(field(payload, 'Customer Name'), lead.name);
    assert.equal(field(payload, 'Phone Number'), lead.phone);
    assert.equal(field(payload, 'Email Address'), lead.email);
    assert.equal(field(payload, 'ZIP Code'), lead.zip);
    assert.equal(field(payload, 'Lead Reference'), lead.reference);
    assert.equal(field(payload, 'Lead Source'), lead.source);
    assert.equal(field(payload, 'CRM Status'), 'Saved');
    assert.deepEqual(payload.allowed_mentions, { parse: [] });
});

test('main and unknown sources are labeled without pretending to be landing leads', () => {
    const main = buildDiscordLead({ ...lead, source: 'Main website', crmSaved: false });
    assert.equal(main.embeds[0].color, 0x2ECC71);
    assert.match(field(main, 'CRM Status'), /Not saved/);
    const unknown = buildDiscordLead({ ...lead, source: 'Not specified', crmConfigured: false });
    assert.equal(unknown.embeds[0].color, 0xD4AF37);
    assert.equal(field(unknown, 'Lead Source'), 'Not specified');
    assert.equal(field(unknown, 'CRM Status'), 'Not configured');
});

test('delivery uses bot authentication, channel and JSON embed', async () => {
    await sendDiscordLead({ token: 'fake-token', channelId: '123456789012345678', lead, fetcher: async (url, options) => {
        assert.equal(url, 'https://discord.com/api/v10/channels/123456789012345678/messages');
        assert.equal(options.method, 'POST');
        assert.equal(options.headers.Authorization, 'Bot fake-token');
        assert.equal(field(JSON.parse(options.body), 'Customer Name'), lead.name);
        assert.ok(options.signal instanceof AbortSignal);
        return new Response(null, { status: 200 });
    } });
});

test('non-success responses and network errors reject', async () => {
    for (const status of [401, 403, 404, 429, 500]) {
        await assert.rejects(sendDiscordLead({ token: 'fake-token', channelId: '123456789012345678', lead, fetcher: async () => new Response(null, { status }) }), new RegExp(String(status)));
    }
    await assert.rejects(sendDiscordLead({ token: 'fake-token', channelId: '123456789012345678', lead, fetcher: async () => { throw new Error('network'); } }), /network/);
});

test('malformed channel IDs fail before sending credentials', async () => {
    await assert.rejects(sendDiscordLead({ token: 'fake-token', channelId: '../invalid', lead, fetcher: async () => { assert.fail('unexpected request'); } }), /Invalid Discord configuration/);
});
