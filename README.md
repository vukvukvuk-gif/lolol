# Home Cleaning & Co

Astro + React marketing site and booking flow for a home cleaning business.

## Local Setup

1. Install dependencies:

```sh
npm install
```

2. Copy the example env file and fill in real values:

```sh
copy .env.production.example .env
```

3. Start the app:

```sh
npm run dev
```

## Required Environment Variables

- `DATABASE_URL`: Neon/Postgres connection string used by pricing, places, bookings, and availability APIs.
- `RESEND_API_KEY`: Resend API key for lead emails.
- `LEAD_NOTIFICATION_EMAIL`: Inbox that receives quote requests.
- `RESEND_FROM_EMAIL`: Verified sender used by Resend.

## Deploying To Vercel

1. Push this folder to a GitHub repository.
2. Import the repo into Vercel.
3. Set the four environment variables above in the Vercel project settings.
4. Deploy.

The project already includes:

- Astro Vercel adapter
- `output: "server"` for API routes
- `vercel.json` with `framework: "astro"`

## Build Commands

```sh
npm run build
npm run preview
```

## Promotional landing page

`/landing` contains the cleaning voucher landing page. Source: `src/pages/landing.astro`; dedicated styles, script, and photos: `public/landing-assets/`. The homepage is unchanged. The form uses the existing `/api/send-email` endpoint and the Resend environment variables documented above. A successful request sends a lead; it does not confirm a booking or automatically issue a voucher.

## Discord lead notifications (optional)

Set server-side Vercel environment variables `DISCORD_BOT_TOKEN` and `DISCORD_CHANNEL_ID` to the existing Royal Crest Cleaning bot token and destination text-channel ID. The bot needs View Channel, Send Messages and Embed Links in that channel. Never expose the token in client code, screenshots or source control. Set both variables on the intended Vercel environment and redeploy. For preview testing, use a trusted branch and preferably a separate private test channel.

Both quote forms use `/api/send-email`. Discord sends a branded embed with the source, contact details, ZIP, submission reference and CRM result. Landing-page leads are blue, main-website leads green, and unspecified sources gold. Telegram, email and CRM delivery remain independent of Discord. If Discord fails, an existing successful delivery or CRM save still returns success; if all configured destinations fail and CRM is not saved, the endpoint returns an error. Failed Discord messages are logged without customer details or credentials; delivery is best-effort, not durably queued. Repeated submissions can send duplicate notifications. Keep the channel restricted to authorized employees.

Run the offline Discord helper tests with `node --test tests/discord-lead.test.mjs`. To verify deployment, submit fictional details from the preview landing page and homepage, confirm the branded bot posts in the intended channel, and check existing CRM and notification paths.
