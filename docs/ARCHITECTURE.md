# Architecture

## Request flow
`POST /api/chat {conversationId?, input}` where `input` is one of `start | action{id} | text | form{formId, values}`. Response: `{conversationId, state, reply{text, buttons, cards, form}, restarted}`. The widget only renders what the server returns; all logic is server side.

## Engine (`apps/server/src/workflow/engine.ts`)
`step(conversation, input, deps) → {conversation, reply}`. States: `WELCOME → IDENTIFY_GOAL → SELECT_NEXT_ACTION → {MEMBERSHIP_COMPARE → CHECKOUT | COLLECT → CONFIRM, EVENT_LIST → EVENT_COLLECT → EVENT_CONFIRM, MEETING_COLLECT → MEETING_CONFIRM, FAQ, HUMAN_HANDOFF → HANDOFF_COLLECT → HANDOFF_CONFIRM}`. Every state can be re-rendered from the saved conversation, which is what makes "answer a question, then resume" work. `menu`, `human` and free-text questions are honoured from any state.

Action ids: `role:*`, `goal:*`, `next:*`, `plan:*`, `event:*`, `ask:*`, `menu`, `human`, `resume`, `skip`.

## Dependencies (`deps.ts`) are interfaces, so each integration is swappable
| Interface | Implementations |
|---|---|
| `Store` | `MemoryStore`, `FileStore`, `SupabaseStore` |
| `FaqService` | `KeywordFaq` (deterministic retrieval; closest-topic fallback in helpful mode) |
| `EventProvider` | `StaticEventProvider` → replace with a WordPress/Eventin reader |
| `Notifier` | `LogNotifier`, `WebhookNotifier`, `CompositeNotifier` |
| `IntentClassifier` | `RuleIntentClassifier` |

## Rules that are enforced in code
- Prices come only from `plans.json`; FAQ text containing a price is rejected by a test.
- A submission is confirmed only after the database write succeeded; notification failure never fails a submission.
- Payment status changes only via the signed webhook.
- Transcripts keep everything the visitor types, including form details (by decision of Primewise). Treat the messages table and the Word export as personal data: admin-only access, retention per the privacy policy.
- Unknown session id → restart at welcome, never an error.

## Security notes
CORS allowlist; per-IP rate limit; 16 KB body limit; zod validation on every input; honeypot; no `innerHTML` in the widget; links restricted to http(s)/mailto/tel; Shadow DOM isolates styles; Supabase RLS with service-role-only access; webhook HMAC with constant-time compare; admin token compare is constant-time and CSV export neutralises spreadsheet formulas.
