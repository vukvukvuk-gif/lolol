# Royal Crest Cleaning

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

## Discord lead actions

Optional: set `DISCORD_PUBLIC_KEY` (Discord Developer Portal → General Information → Public Key) on the production environment. Redeploy; set the application's Interactions Endpoint URL to `https://royalcrestcleaning.com/api/discord-interactions` (or use the canonical production domain). Discord sends a signed PING. After successful verification set `DISCORD_LEAD_ACTIONS_ENABLED=true` and redeploy. Only enable preview for a dedicated test bot/channel or while intentionally testing; a Discord app has one interaction endpoint. `DISCORD_LEAD_ROLE_IDS` is an optional comma-separated list of trusted staff role IDs. Administrators and members with Manage Messages in the configured channel are also authorized. No CRM data is changed. Resolve edits the original embed and records the acting Discord user and time; Delete removes the clicked notification. Deletion is immediate and not reversible in Discord. Existing messages have no new buttons. In Make, add an action row (type 1) with success button (type 2, style 3, label Resolve, custom ID rcc:lead:resolve:v1) and danger button (type 2, style 4, label Delete, custom ID rcc:lead:delete:v1). Preserve the exact Lead Status and Lead Reference field names. Only the configured bot's messages in the configured channel are accepted. Offline tests: `node --test tests/discord*.test.mjs`. Live verification required; no durable status synchronization or atomic concurrent resolution is provided.

## Discord customer cards

Set `DISCORD_CUSTOMERS_CHANNEL_ID` to a dedicated private text channel in the same Discord server, distinct from `DISCORD_CHANNEL_ID`. Allow the existing bot View Channel, Send Messages and Embed Links there; restrict access to authorized staff. Set in Production and redeploy. If unset, Resolve retains its existing behavior. For any recognized lead source, Resolve creates a customer card with contact fields, source, follow-up actor/time, CRM status if present, and a link back to the original lead; only confirmed delivery triggers the original resolved update and customer-card link. Delete remains notification-only. No CRM mutation or booking is performed. Discord's enforced message nonce reduces duplicate cards for repeated clicks on the same message within its short deduplication window, but does not provide durable exactly-once delivery; after an ambiguous failure check the customer channel before retrying. Cross-channel post and source-message edit are not atomic. Existing resolved leads are not backfilled. Use the same server for both channels so message links work. Run `node --test tests/discord*.test.mjs` and test with fictional lead data before using live customer data.

## Standalone Discord scheduling trial (no CRM)

Google Calendar is the authoritative appointment store for this separate feature. It does not read or write CRM or website booking records. Create a private secondary calendar and enable Google Calendar API in a Google Cloud project. Create a service account, download its JSON key and share only the dedicated calendar with its client_email at Make changes to events permission. No domain-wide delegation or attendee invitations. Store JSON in the website Vercel server environment, never Git or chat. Set GOOGLE_CALENDAR_ID, GOOGLE_CALENDAR_SERVICE_ACCOUNT_JSON, DISCORD_SCHEDULING_ENABLED=true, DISCORD_SCHEDULE_CHANNEL_ID, DISCORD_SCHEDULE_ADMIN_SECRET (random 32+ characters), and retain existing bot token/public key. Authorized staff use the existing Discord lead roles or Manage Messages/Administrator. POST /api/discord-schedule with Authorization: Bearer <secret> initializes the agenda. Pin the returned Discord message and set DISCORD_SCHEDULE_MESSAGE_ID to the returned ID; redeploy. Do not run repeated initialization before setting the ID. The same protected POST refreshes that message; a periodic Make HTTP scenario can call it after initialization (never put secret in URL). Discord scheduling buttons open a five-field form in Eastern time and create a Google event with deterministic interaction ID, price per visit (USD) and native recurring rules for weekly, biweekly, every four weeks or monthly. Refresh Calendar reads the next 14 days, including edits made in Google. Existing signed interaction endpoint remains unchanged. Reschedule/cancel using Google Calendar for the trial; no automatic Google webhook, individual job cards, cleaner capacity checks yet. Google events are private; Discord agenda publishes event titles, frequency, and per-visit prices to the configured private channel. No customer emails, addresses or phone numbers are requested. Test fictional events first. Run node --test tests/discord*.test.mjs. No production merge before preview review.

### Recurring appointments and prices
Choose One-time, Weekly, Every 2 weeks, Every 4 weeks or Monthly on the schedule message before filling the form. Monthly repeats on the calendar day of the first visit and skips months without that day. Recurring series continue until changed in Google Calendar. The 14-day agenda counts each occurrence and shows known booked revenue, not collected payment. Events without a price are counted separately; for existing or manually-created Google events add `Price per visit: $180.00` on its own line in the description. This also overrides the original price metadata if edited. The frequency label on bot-created expanded instances is the original selected frequency; externally created or changed recurrence may require checking the series in Google Calendar. Refresh the pinned schedule after deployment to expose the new buttons. No new environment variables needed.

### Operations hardening
The agenda provides edit/reschedule and cancel selectors for up to 25 upcoming timed appointments without attendees. Each selection binds the specific event and its ETag. Edit fields are optional; cancel requires typing CANCEL. Only a single occurrence is edited/deleted, not the recurring series. Google Calendar remains the place to modify a whole series. The agenda fetches up to 32 recurring masters per refresh; unknown series are labeled honestly. To enable the daily Vercel refresh set a separate random 32+ character CRON_SECRET in Production and ensure DISCORD_SCHEDULE_MESSAGE_ID is set. Redeploy; vercel.json registers a daily 11:00 UTC cron (6 AM EST / 7 AM EDT, Hobby may execute within the hour). The GET cron refuses to create a new dashboard or run without authentication. For more frequent refreshes, schedule an existing Make HTTP POST to https://www.royalcrestcleaning.com/api/discord-schedule with JSON body {} and Authorization: Bearer <admin secret>, only after saving the permanent message ID. No extra CRM, public calendar or customer invitations. Test with fictional events; no payroll, payment ledger, customer card scheduling or cleaner assignment is implemented in this change.

To recover a confirmed deleted dashboard, POST the existing authenticated admin endpoint with JSON `{ "recoverMissing": true }`. Recovery creates a replacement only if Discord explicitly reports unknown message (404 / 10008). Save the returned new message ID in Vercel and redeploy before subsequent refreshes. Other errors do not trigger creation. Never use recovery as a routine refresh.

### Cleaner assignments and customer bookings
New customer cards created through Resolve contain a frequency selector when scheduling is enabled and the permanent schedule message is configured. Booking uses the signed card customer name, stores a private card ID reference, and refreshes the existing schedule; contact fields are not copied into Calendar. Old cards do not receive controls automatically; the existing schedule remains available. Customer status is not a booking ledger. Assign a cleaner by editing a visit and entering their name (or UNASSIGNED); Google event description supports an Assigned cleaner: Maria line. Same-name overlapping timed visits are checked at edit time against the target interval and flagged in the 14-day agenda, including edits made in Google. This is advisory/read-before-write, not an atomic lock; no staff roster, availability rules, multi-cleaner teams, or recurring-series assignment from Discord. Assignments are per visit; use Google Calendar to apply a whole-series change. No new credentials or CRM dependency.

Existing customer cards can be upgraded individually via authenticated POST /api/discord-schedule with JSON `{ "upgradeCustomerCard": "MESSAGE_ID" }`. This only edits interactive components of a recognized card owned by the configured bot in the configured customers channel. It does not create or change calendar events or overwrite the card's existing contact details. Requires permanent schedule ID. Already upgraded cards are a no-op; unrelated controls are not overwritten.

### Customer operations
Customer cards have Refresh customer, Visit history and Edit contact buttons. Card bookings store an exact private rccCustomerCard reference; booking and Discord visit edits/cancellations attempt to refresh that linked card. Manual Refresh customer queries linked visits (last 90 days, next 365 days); it does not guess links by names or claim past visits were completed. Changes made directly in Google Calendar are visible after card refresh. Contact edits affect Discord only; existing calendar titles do not change. Service address stays in the customer channel. Bulk upgrade/sync: authenticated POST /api/discord-schedule with JSON {"customerCards":"upgrade"} or {"customerCards":"sync"}; each scans up to 10 messages. Pass returned nextBefore as before on subsequent pages, stop at null; report failures separately. Existing cards with only the original dropdown are upgraded too. Bulk sync updates recognized bot cards from Calendar, but no automatic all-card sweep is configured. Existing schedule cron remains unchanged. No CRM dependency.

### Link existing visits
Refresh the schedule, select an unlinked appointment under Link existing visit to customer, paste the correct customer card message ID and type LINK. The bot verifies the card in the customer channel, checks the event version, patches only its private customer reference, then refreshes both displays. No event is recreated. Existing links cannot be reassigned by this action. For new bookings, use the customer's card or paste its message ID in the schedule booking form's customer field. Free-text bookings remain visibly unlinked. This link action applies to a single occurrence, not the entire recurring series; use the customer card to create new linked recurring series. Whole-series retroactive linking is not implemented. Google changes still require customer refresh or batch sync.

### Manual customer creation
Initialize once with authenticated POST /api/discord-schedule JSON {"initializeCustomerPanel":true}. Pin the returned Customer Management panel in the customers channel. No new environment variables; the existing scheduling admin secret authenticates setup. The panel is distinct from the schedule message ID and is recognized by bot ownership, channel, marker, and controls. Setup reuses a recognized panel among the 100 most recent messages; do not rerun setup if the pinned panel is older. Staff use Add Customer; name is required and phone/email/ZIP/service address optional. Cards use Manual entry and a unique manual reference; no original lead, CRM write, or calendar booking is created. Standard customer card controls are included when scheduling is enabled and the permanent schedule ID exists. The Discord nonce limits replay duplication during Discord's short deduplication window; separate submissions are not automatically merged by name. 

### Compact moving customer button
Re-run the existing initializeCustomerPanel admin request once to convert or replace the legacy panel. The panel contains only Add Customer. After confirmed manual creation or lead resolution, the bot posts a fresh panel below recent cards and then removes only older recognized bot panels in the last 100 messages. Lead-path rotation uses Vercel waitUntil so it does not delay interaction acknowledgement. Do not pin the moving button: its message ID changes. This is event-driven best effort, not a Discord sticky-message feature; arbitrary chat messages or simultaneous writes can move it out of last position. A rerun reconciles recent panels. If a stale modal lacks signed source metadata and its original panel was removed, reopen the newest button. Existing cards and schedule ID are untouched.
