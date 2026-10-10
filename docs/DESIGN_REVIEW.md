# What I kept, changed and added versus the original workflow doc

The workflow doc's core idea is right: **separate conversation flow, AI, business logic and data**, and never let the AI invent prices, availability, bookings or membership status. All of that is built as written. Changes:

| Original | What was built | Why |
|---|---|---|
| Supabase tables: users, founder_profiles, investor_profiles, leads | One `leads` table (unique email) with role/goal/company | Three profile tables for data we mostly don't have yet is premature; add them when a real need appears |
| `membership_plans` and `events` tables | `knowledge/plans.json`, `events.json` behind an `EventProvider` interface | Primewise already owns plans (WooCommerce) and events (WordPress). A second copy drifts. Keep the files as seed data; replace with live reads |
| "Verify payment" as a conversation step | Signed WooCommerce webhook marks the lead converted | The chat can't know a payment succeeded; only the shop can. The bot never claims it |
| "Book meeting: check availability, book slot" | Meeting *request* form (+ optional booking link) | No calendar integration exists yet. Saying "booked" would be false, so the bot says "request" |
| "Event registration: submit and confirm" | Link to the event page + optional "keep me posted" | Registration lives on the website; duplicating it risks double systems |
| LLM does intent detection | Rules for intent, buttons first; LLM only rewrites answers from retrieved FAQ passages | Cheaper, testable, predictable. Free text is a fallback, not the main path |
| Consent: "ask permission before storing" | Required follow-up consent + optional marketing consent, stored with wording version | Auditable under DPDP/GDPR |
| (not in doc) | PII masking in transcripts, honeypot, rate limit, CORS allowlist, per-session locking, RLS | Public endpoint on a site collecting personal data |
| (not in doc) | Output guard: unverified ₹ amounts and URLs from the model are dropped | Enforces "AI must not invent prices" in code rather than only in the prompt |
| (not in doc) | Question-shaped text goes to FAQ before navigation ("how often are events held?") | Keyword intents alone misroute questions |
| Admin dashboard | Read-only API + CSV | Enough for the team to work leads now; a UI is easy later on top of the same endpoints |

## Suggestions not yet built (in rough priority order)
1. **Live events and plans sync** from WordPress/WooCommerce (replace the static providers).
2. **Calendar booking** (Calendly/Google) so meetings can truly be confirmed.
3. **Email auto-reply** to the visitor with their reference number.
4. **Analytics**: step drop-off, goal chosen, checkout clicks (events are already in `messages`).
5. **Hindi / Kannada** copy.
6. **Handoff to live chat** during staffed hours.
7. **Evaluation set**: log unanswered questions weekly and turn them into FAQ entries; that is the main way quality improves.

## Known limits
- Conversation state is per browser tab (session storage); a visitor who returns later starts at the welcome screen.
- If the final state save fails right after a form was stored, the visitor sees an error and may resubmit; leads dedupe by email but a second meeting request row would exist.
- Retrieval is keyword-based (IDF), tuned on 27 FAQ entries. It is deliberately conservative: below the threshold it says it doesn't know.
