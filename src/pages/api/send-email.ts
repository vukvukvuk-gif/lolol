import type { APIRoute } from "astro";
import { Resend } from "resend";
import { requestSource } from "../../lib/request-source.mjs";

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
    // Extended main-website quote fields; landing-page behavior is unchanged.
    const royalQuote = source === "Main website" && body.propertyType !== undefined;
    let quoteNotes = "";
    let formName = "";
    if (royalQuote) {
        const propertyType = body.propertyType;
        if (propertyType !== "residential" && propertyType !== "commercial") return reply(400, "Select a valid property type");
        const company = typeof body.company === "string" ? body.company.trim() : "";
        const service = typeof body.service === "string" ? body.service.trim() : "";
        const notes = typeof body.notes === "string" ? body.notes.trim() : "";
        const residentialServices = ["Recurring cleaning", "Deep cleaning", "Move-in / move-out", "Vacation rental cleaning", "Post-construction cleaning", "Other / not sure"];
        const commercialServices = ["Office cleaning", "Recurring commercial cleaning", "Post-construction cleaning", "One-time deep cleaning", "Other / not sure"];
        if (!/^[0-9]{5}(-[0-9]{4})?$/.test(zipCode) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return reply(400, "Enter a valid email and ZIP code");
        if (!(propertyType === "commercial" ? commercialServices : residentialServices).includes(service) || company.length > 180 || notes.length > 1000 || (propertyType === "commercial" && !company)) return reply(400, "Complete the required quote details");
        formName = propertyType === "commercial" ? "Commercial quote" : "Residential quote";
        quoteNotes = [formName, "Service: " + service, propertyType === "commercial" ? "Business: " + company : "", notes ? "Details: " + notes : ""].filter(Boolean).join("\n");
        // Never send redesigned main-site preview submissions to real customer systems.
        if (env("VERCEL_ENV") !== "production" || new URL(request.url).hostname === "dev.homecleaningco.com") {
            return new Response(JSON.stringify({message:"Preview successful",preview:true}), {status:200,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
        }
    }
    let text = `New cleaning request\nSource: ${source}\n\nName: ${firstName} ${lastName}\nEmail: ${email}\nPhone: ${phone}\nZIP code: ${zipCode}`;
    if (quoteNotes) text += "\n\n" + quoteNotes;
    const crmToken = env("CRM_LEAD_TOKEN");
    let crmSaved = false;
    if (crmToken) {
        const submissionId = typeof body.submissionId === "string" && /^[a-zA-Z0-9_-]{10,100}$/.test(body.submissionId) ? body.submissionId : crypto.randomUUID();
        const lead = { externalId: submissionId, name: firstName + " " + lastName, email, phone, zip: zipCode, source: source === "Main website" ? "main-website" : "landing-page", ...(royalQuote ? {formName, notes: quoteNotes} : {}) };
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
                from: env("RESEND_FROM_EMAIL") || "Home Cleaning & Co <onboarding@resend.dev>",
                to: [env("LEAD_NOTIFICATION_EMAIL") || "support@homecleaningco.com"],
                subject: `New cleaning request — ${source}`,
                text,
            });
            if (error) throw new Error("Email delivery failed");
        })());
    }
    if (!deliveries.length && !crmSaved) return reply(503, "Notifications are not configured");
    const results = await Promise.allSettled(deliveries);
    // A delivered email preserves the lead even if Telegram is temporarily unavailable.
    return crmSaved || results.some(result => result.status === "fulfilled")
        ? reply(200, "Success") : reply(502, "Unable to send request. Please try again or call us.");
};
