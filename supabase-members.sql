-- SQL zum Anlegen/Erweitern der Tabelle für Mitglieder-Synchronisation
create table if not exists public.users (
  user_id text primary key,
  username text,
  display_name text,
  avatar text,
  joined_at timestamptz,
  left_at timestamptz,
  status text not null default 'active', -- active | left
  mod_history jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

-- Falls die Tabelle bereits existiert: Spalten nachrüsten
alter table public.users add column if not exists display_name text;
alter table public.users add column if not exists avatar text;
alter table public.users add column if not exists joined_at timestamptz;
alter table public.users add column if not exists left_at timestamptz;
alter table public.users add column if not exists status text not null default 'active';
alter table public.users add column if not exists updated_at timestamptz not null default now();

-- Optional: Index für schnelles Filtern nach Status
create index if not exists idx_users_status on public.users (status);

-- Rechte fuer den Anon-Key (zusaetzlich zur Policy unten).
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.users to anon, authenticated;

-- Row-Level-Security: Der Bot nutzt den Anon-Key und braucht vollen Zugriff.
-- Ohne diese Policy schlaegt upsertMember mit
-- "new row violates row-level security policy" fehl.
alter table public.users enable row level security;

drop policy if exists users_bot_all on public.users;
create policy users_bot_all on public.users
  for all to anon, authenticated
  using (true)
  with check (true);
