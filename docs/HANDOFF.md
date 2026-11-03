# Handoff checklist for the Primewise tech team

Everything below is required unless marked optional. Order matters.

## 1. Decide / confirm (see OPEN_QUESTIONS.md)
- Where the API will run (it is a Node service; WordPress hosting usually cannot run it). Any container host works: Render, Railway, Fly.io, a VPS, AWS/GCP. `Dockerfile` is included.
- Privacy policy URL and who owns data deletion requests.
- Website footer WhatsApp link (9467593280) differs from the bot's WhatsApp numbers.

## 2. Database (Supabase)
1. Create a Supabase project (region: Mumbai if available).
2. Run `supabase/migrations/0001_core.sql`, then `0002_events.sql` (SQL editor or `supabase db push`).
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
Set `ANTHROPIC_API_KEY`. Fuzzy questions are then answered by Claude from retrieved FAQ passages only; answers containing an unverified price or any URL are discarded. Without the key the bot still works from the FAQ.

`FAQ_MODE` (default `helpful`) controls how hard the bot tries to answer. In `helpful` mode, with the key set, any question the verified FAQ cannot answer is sent to Claude together with the whole knowledge base; general startup questions get a short "In general, ..." answer, and Primewise-specific facts it cannot verify (refunds, legal terms, dates, new prices) are left to the team. Invented prices and any URL are still discarded. Without the key it shows the closest verified topic. Set `FAQ_MODE=strict` to go back to verified-only answers with "I don't have verified information".

## 9. Admin
Set `ADMIN_TOKEN` (24+ chars). `GET /admin/stats`, `/admin/leads`, `/admin/leads.csv` (also `tickets`, `meetings`, `event-interests`) with `Authorization: Bearer <token>`. Read-only. A visual dashboard is not built; Supabase's table editor or the CSV export covers it for now.

## 10. Before go-live
- [ ] Privacy policy linked and consent wording approved (`apps/server/src/workflow/forms.ts`, bump `CONSENT_TEXT_VERSION` if changed)
- [ ] Every FAQ and plan reviewed by Primewise
- [ ] Test: free pass, Builder checkout, Trailblazer application, meeting request, leave a message, payment webhook (use a WooCommerce test order)
- [ ] Rate limit and CORS checked from the real domain
- [ ] Someone owns the inbox / Slack channel that receives notifications
