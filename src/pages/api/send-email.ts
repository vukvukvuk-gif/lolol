import type { APIRoute } from "astro";
import { Resend } from "resend";
import { requestSource } from "../../lib/request-source.mjs";
import { sendDiscordLead } from "../../lib/discord-lead.mjs";
import { actionsEnabled } from "../../lib/discord-interactions.mjs";

export const prerender = false;
const env = (key: string) => process.env[key] || import.meta.env[key];
const reply = (status: number, message: string) => new Response(JSON.stringify({ message }), {
    status, headers: { "Content-Type": "application/json" },
});

export const POST: APIRoute = async ({ request }) => {
    let body: Record<string, unknown>;
    try { body = await request.json(); } catch { return reply(400, "Invalid request"); }
    const fields = ["firstName", "lastName", "email", "phone", "zipCode"] as const;
    if (!body || fields.some(key => typeof body[key] !== "string" || !(body[key] as string).trim() || (body[key] as string).length > 254)) {
        return reply(400, "All form fields are required and must be valid");
    }
    const [firstName, lastName, email, phone, zipCode] = fields.map(key => (body[key] as string).trim());
    const source = requestSource(body.source, request.headers.get("referer"), request.url);
    let text = `New cleaning request\nSource: ${source}\n\nName: ${firstName} ${lastName}\nEmail: ${email}\nPhone: ${phone}\nZIP code: ${zipCode}`;
    const submissionId = typeof body.submissionId === "string" && /^[a-zA-Z0-9_-]{10,100}$/.test(body.submissionId) ? body.submissionId : crypto.randomUUID();
    const crmToken = env("CRM_LEAD_TOKEN");
    let crmSaved = false;
    if (crmToken) {
        const lead = { externalId: submissionId, name: firstName + " " + lastName, email, phone, zip: zipCode, source: source === "Main website" ? "main-website" : "landing-page" };
        for (let attempt = 0; attempt < 2 && !crmSaved; attempt++) {
            try {
                const crmResponse = await fetch("https://home-cleaning-crm.vercel.app/api/leads", {
                    method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + crmToken },
                    body: JSON.stringify(lead), signal: AbortSignal.timeout(5000),
                });
                crmSaved = crmResponse.ok;
            } catch { /* Keep the original notification delivery available. */ }
        }
        text += crmSaved ? "\nCRM: saved" : "\nCRM: NOT SAVED — add this lead manually. Check the CRM connection key.";
    }
    const token = env("TELEGRAM_BOT_TOKEN");
    const chatId = env("TELEGRAM_CHAT_ID");
    const resendKey = env("RESEND_API_KEY");
    const deliveries: Promise<void>[] = [];
    // Discord credentials are server-only. Never expose them in the quote form.
    const discordToken = process.env.DISCORD_BOT_TOKEN;
    const discordChannelId = process.env.DISCORD_CHANNEL_ID;
    if (discordToken && discordChannelId) {
        deliveries.push(sendDiscordLead({
            token: discordToken,
            channelId: discordChannelId,
            buttons: actionsEnabled(process.env),
            lead: { name: firstName + " " + lastName, phone, email, zip: zipCode, source, reference: submissionId, crmConfigured: Boolean(crmToken), crmSaved },
        }).catch(() => {
            // Do not log customer data, credentials or Discord response bodies.
            console.warn("Discord lead notification failed");
            throw new Error("Discord notification delivery failed");
        }));
    } else if (discordToken || discordChannelId) {
        console.warn("Discord lead notification configuration incomplete");
    }

    if (token && chatId) {
        deliveries.push((async () => {
            const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ chat_id: chatId, text, link_preview_options: { is_disabled: true } }),
                signal: AbortSignal.timeout(10000),
            });
            const result = await response.json();
            if (!response.ok || !result.ok) throw new Error("Notification delivery failed");
        })());
    }
    if (resendKey) {
        deliveries.push((async () => {
            const { error } = await new Resend(resendKey).emails.send({
                from: env("RESEND_FROM_EMAIL") || "Royal Crest Cleaning <onboarding@resend.dev>",
                to: [env("LEAD_NOTIFICATION_EMAIL") || "support@royalcrestcleaning.com"],
                subject: `New cleaning request — ${source}`,
                text,
            });
            if (error) throw new Error("Email delivery failed");
        })());
    }
    if (!deliveries.length && !crmSaved) return reply(503, "Notifications are not configured");
    const results = await Promise.allSettled(deliveries);
    // A saved CRM record or any successful notification preserves the lead.
    return crmSaved || results.some(result => result.status === "fulfilled")
        ? reply(200, "Success") : reply(502, "Unable to send request. Please try again or call us.");
};
