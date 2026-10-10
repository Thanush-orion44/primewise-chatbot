-- Phase 5: visitors who asked to be kept posted about a specific event.
-- Registration itself happens on thepfclub.com; this only records interest for the team.
create table if not exists event_interests (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid,
  email           text not null,
  event_id        text not null,
  event_title     text not null,
  event_date      date not null,
  created_at      timestamptz not null default now()
);
create index if not exists event_interests_event_idx on event_interests (event_id);
alter table event_interests enable row level security;
