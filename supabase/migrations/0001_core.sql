-- Primewise chatbot: core tables (Phase 3).
-- Apply with the Supabase CLI (supabase db push) or paste into the SQL editor.
-- Row Level Security is enabled with NO policies: only the service-role key (used by the API server)
-- can read or write. The anon key, and therefore the browser, can never touch these tables.

create table if not exists conversations (
  id          uuid primary key,
  state       text not null,
  data        jsonb not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists conversations_updated_idx on conversations (updated_at);

create table if not exists messages (
  id              bigint generated always as identity primary key,
  conversation_id uuid not null references conversations(id) on delete cascade,
  role            text not null check (role in ('user', 'bot')),
  text            text not null,
  created_at      timestamptz not null default now()
);
create index if not exists messages_conversation_idx on messages (conversation_id, created_at);

-- One row per person (unique lower-cased email). Profile details live here, so the separate
-- users / founder_profiles / investor_profiles tables from the original design are not needed yet.
create table if not exists leads (
  id              uuid primary key default gen_random_uuid(),
  email           text not null unique check (email = lower(email)),
  name            text not null,
  phone           text,
  company         text,
  designation     text,
  role            text check (role in ('founder', 'investor', 'member', 'explorer')),
  goal            text,
  source          text not null,
  status          text not null check (status in ('new', 'qualifying', 'captured', 'checkout_started', 'converted')),
  notes           text,
  conversation_id uuid,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists leads_status_idx on leads (status, updated_at desc);

-- Proof of what each person agreed to, and which wording they saw.
create table if not exists consents (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid,
  email           text not null,
  purpose         text not null check (purpose in ('follow_up', 'marketing')),
  text_version    text not null,
  granted_at      timestamptz not null default now()
);
create index if not exists consents_email_idx on consents (email);

create table if not exists support_tickets (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid,
  email           text not null,
  name            text not null,
  reason          text not null,
  message         text not null,
  status          text not null default 'open' check (status in ('open', 'closed')),
  created_at      timestamptz not null default now()
);

create table if not exists meeting_requests (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid,
  email           text not null,
  name            text not null,
  topic           text not null,
  message         text,
  status          text not null default 'requested' check (status in ('requested', 'confirmed', 'cancelled')),
  created_at      timestamptz not null default now()
);

alter table conversations     enable row level security;
alter table messages          enable row level security;
alter table leads             enable row level security;
alter table consents          enable row level security;
alter table support_tickets   enable row level security;
alter table meeting_requests  enable row level security;

-- Housekeeping: drop idle conversations and their transcripts after 30 days.
-- Schedule with pg_cron if available:  select cron.schedule('pf-prune', '0 3 * * *', $$ delete from conversations where updated_at < now() - interval '30 days' $$);
