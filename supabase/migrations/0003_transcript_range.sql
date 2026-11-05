-- Chat log export reads messages by time range.
create index if not exists messages_created_idx on messages (created_at);
