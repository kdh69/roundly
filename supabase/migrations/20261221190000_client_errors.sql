-- App error reports, so a failure on someone's phone is visible to us.
--
-- NO PATIENT DATA belongs here. The app scrubs every report on the device
-- before storing or sending it (see "ERROR REPORTING" in index.html); the short
-- length limits below are a backstop, not the protection.
create table if not exists client_errors (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  occurred_at timestamptz not null,
  created_at timestamptz not null default now(),
  kind text not null check (kind in ('crash','promise','request')),
  message text not null check (char_length(message) <= 300),
  stack text check (char_length(stack) <= 1200),
  view text check (char_length(view) <= 20),
  version text check (char_length(version) <= 16),
  platform text check (char_length(platform) <= 60)
);

create index if not exists client_errors_user_created_idx on client_errors (user_id, created_at);

alter table client_errors enable row level security;

revoke all on client_errors from anon, authenticated;
grant select, insert, delete on client_errors to authenticated;

-- Own rows only. No update policy: a report never changes once written.
create policy "Users read own client_errors" on client_errors
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Users add own client_errors" on client_errors
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Users delete own client_errors" on client_errors
  for delete to authenticated using ((select auth.uid()) = user_id);

-- Keep it small: drop this user's reports after 90 days, and quietly ignore
-- anything past 100 a day so a crash loop can't fill the database.
create or replace function limit_client_errors() returns trigger
language plpgsql set search_path = '' as $$
begin
  delete from public.client_errors
    where user_id = new.user_id and created_at < now() - interval '90 days';
  if (select count(*) from public.client_errors
      where user_id = new.user_id and created_at > now() - interval '1 day') >= 100 then
    return null;
  end if;
  return new;
end $$;

create trigger client_errors_limit before insert on client_errors
  for each row execute function limit_client_errors();
