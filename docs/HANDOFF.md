# Handoff checklist for the Primewise tech team

Everything below is required unless marked optional. Order matters.

## 1. Decide / confirm (see OPEN_QUESTIONS.md)
- Where the API will run (it is a Node service; WordPress hosting usually cannot run it). Any container host works: Render, Railway, Fly.io, a VPS, AWS/GCP. `Dockerfile` is included.
- Privacy policy URL and who owns data deletion requests.
- Website footer WhatsApp link (9467593280) differs from the bot's WhatsApp numbers.

## 2. Database (Supabase)
1. Create a Supabase project (region: Mumbai if available).
2. Run `supabase/migrations/0001_core.sql`, `0002_events.sql`, then `0003_transcript_range.sql` (SQL editor or `supabase db push`).
3. Copy the **service-role** key and project URL into the API's environment (`SUPABASE_URL`, `SUPABASE_SERVICE_KEY`). Never put the service key in WordPress or any browser code. RLS is enabled with no policies, so the anon key cannot read anything.
4. Optional: schedule the 30-day conversation cleanup shown at the bottom of `0001_core.sql`.

## 3. Deploy the API
```bash
docker build -t primewise-chatbot .
docker run -p 8787:8787 --env-file .env primewise-chatbot
```
Required env: `ALLOWED_ORIGINS=https://thepfclub.com` (add staging), `TRUST_PROXY=true` behind a proxy, `SUPABASE_*`, `NODE_ENV=production`. Put it behind HTTPS (e.g. `chatbot-api.thepfclub.com`). Health check: `GET /health`. All variables are documented in `.env.example`.

## 4. Install the WordPress plugin
1. `npm run package:wp` (or download the CI artifact) → `wordpress/primewise-chatbot-0.1.0.zip`.
2. Plugins → Add New → Upload → Activate.
3. Settings → Primewise Chatbot: API URL, brand colour, tick **Enable**. (Or pin the URL in `wp-config.php`: `define('PF_CHATBOT_API_URL','https://...');`)
4. Test on staging first. The widget hides itself on WooCommerce cart/checkout/account pages by default.
5. If you use a page cache / CDN, purge it after enabling. If you use a strict CSP, allow the API origin in `connect-src`.

## 5. Team notifications
Set `NOTIFY_WEBHOOK_URL` to a Slack Workflow / Zapier / Make / n8n hook (or your CRM's intake). Each event is JSON `{type, reference, name, email, ...}`; if `NOTIFY_WEBHOOK_SECRET` is set the body is signed in header `x-pf-signature` (hex HMAC-SHA256). Event types: `meeting_request`, `support_ticket`, `membership_application`, `event_interest`, `payment_confirmed`.

## 6. Payment verification (WooCommerce)
WooCommerce → Settings → Advanced → Webhooks → Add: Topic **Order updated**, Delivery URL `https://<api>/webhooks/woocommerce`, Secret = `WOO_WEBHOOK_SECRET`. Paid orders (`processing`/`completed`) mark the matching lead (by billing email) as `converted`. Orders from people who never used the chatbot are ignored.

## 7. Keep content current
- Plans/prices: `knowledge/plans.json` (the bot only ever states prices from this file, and the checkout links come from it). Today it is a copy of the membership page; change it when prices change, or replace it with a sync from WooCommerce products.
- Events: `knowledge/events.json` is seed data (past events are hidden automatically). **Replace `StaticEventProvider`** (`apps/server/src/workflow/events-provider.ts`) with one that reads your events plugin (the site's `/etn/` URLs suggest Eventin): implement `listUpcoming(now, limit)` and `get(id, now)`.
- FAQ: `knowledge/faq.json`. Primewise team should review every answer once.
- Optional booking link: add `"booking": "https://calendly.com/..."` to `knowledge/links.json` and a "Pick a time yourself" button appears.

## 8. Optional: AI answers
The bot answers only from the verified knowledge files; there is no external AI service and no API key. `FAQ_MODE` (default `helpful`) controls what happens when no FAQ entry answers a question exactly: `helpful` shows the closest verified topic, clearly labelled, and offers the team; `strict` says it has no verified information and offers the team. Add answers to `knowledge/faq.json` to close gaps.


## 9. Admin
Set `ADMIN_TOKEN` (24+ chars). `GET /admin/stats`, `/admin/leads`, `/admin/leads.csv` (also `tickets`, `meetings`, `event-interests`) with `Authorization: Bearer <token>`. Read-only. A visual dashboard is not built; Supabase's table editor or the CSV export covers it for now.

## 10. Before go-live
- [ ] Privacy policy linked and consent wording approved (`apps/server/src/workflow/forms.ts`, bump `CONSENT_TEXT_VERSION` if changed)
- [ ] Every FAQ and plan reviewed by Primewise
- [ ] Test: free pass, Builder checkout, Trailblazer application, meeting request, leave a message, payment webhook (use a WooCommerce test order)
- [ ] Rate limit and CORS checked from the real domain
- [ ] Someone owns the inbox / Slack channel that receives notifications


## Chat logs (every conversation)

Every message, from the visitor and from Riya, is stored with its time. Nothing is masked: names, emails and phone numbers typed in chat, and everything submitted in a form (field by field), appear in the log as entered. Button presses are stored as plain words such as "Pressed: I'm a founder". Each form submission is also saved as a structured record (lead, ticket, meeting request, application or event interest) with the reference (PW-XXXXXXXX) that Riya shows the visitor; the Word log shows the same reference, so the two can be matched. In production this lives in Supabase (`messages` table; run `supabase/migrations/0003_transcript_range.sql`).

Word export, IST dates, both inclusive (default: last 7 days, maximum 92 days):

- Download: `GET /admin/transcripts.docx?from=2026-11-01&to=2026-11-04` with `Authorization: Bearer <ADMIN_TOKEN>`.
- JSON: `GET /admin/transcripts?from=...&to=...`.
- From a terminal on any machine with the `.env`: `npm run export:chats -- 2026-11-01 2026-11-04`.

The Word file has a summary table (one row per chat) and then one page per chat with Time / Who / Message. Do not schedule the 30-day clean-up mentioned at the bottom of `0001_core.sql` if chats must be kept longer. Chats contain personal data: keep `ADMIN_TOKEN` secret and follow the privacy policy's retention period.
