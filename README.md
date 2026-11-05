# Primewise Founders Club chatbot

A hybrid chatbot for thepfclub.com (WordPress): a **deterministic conversation workflow** with **grounded AI answers** and **lead capture**. The AI never decides prices, availability, bookings or payments.

```
WordPress page ── <script> widget (Shadow DOM, 13 KB) ──HTTPS──▶ API (Node/Fastify)
                                                                   ├─ workflow engine (state machine)
                                                                   ├─ FAQ retrieval (verified answers only)
                                                                   ├─ store: Supabase (prod) / file (dev)
                                                                   ├─ notifier: webhook → Slack/CRM/email
                                                                   ├─ /webhooks/woocommerce (payment verification)
                                                                   └─ /admin/* (read-only leads, CSV)
```

| Path | What |
|---|---|
| `apps/server` | API + workflow engine + tests |
| `apps/widget` | Embeddable chat widget (TypeScript, no framework) |
| `wordpress/primewise-chatbot` | WordPress plugin (settings page, loads the widget) |
| `knowledge/*.json` | **Verified content**: plans/prices, events, FAQ, contact. Edit here, no code changes |
| `supabase/migrations` | Database schema (RLS on, service-role only) |
| `docs/` | `HANDOFF.md` (start here, tech team), `ARCHITECTURE.md`, `DESIGN_REVIEW.md`, `OPEN_QUESTIONS.md` |

## Run it locally (5 minutes)

```bash
nvm use            # Node 22
npm install
npm run build:wp   # builds the widget and copies it into the WP plugin
npm run dev        # API on http://localhost:8787  (data in apps/server/.data/store.json)
npm run dev:widget # demo page on http://localhost:8080 (separate terminal)
npm run export:chats -- 2026-11-01 2026-11-04   # every chat in a date range as a Word file
npm test           # 125 tests
```

Open http://localhost:8080 and click the bubble. `npm run package:wp` produces `wordpress/primewise-chatbot-<version>.zip` for **Plugins → Add New → Upload**.

## Build phases (git history follows these)

1. **Core chatbot**: welcome, visitor type, goals, next actions, human contact
2. **Knowledge base**: verified FAQ retrieval, closest-topic fallback, no external AI
3. **Lead capture**: forms, consent records, Supabase store, team notifications
4. **Membership**: verified plan cards, checkout hand-off, Trailblazer application, WooCommerce webhook
5. **Events**: events list, details, interest capture
6. **Admin & ops**: read-only admin API/CSV, Docker, CI, docs

Next steps for the tech team are in [docs/HANDOFF.md](docs/HANDOFF.md).
