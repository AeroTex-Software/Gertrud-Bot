-- SQL zum Anlegen der Tabellen für das Invite-Tracking- und Belohnungssystem
create table if not exists public.user_invites (
  user_id text primary key references public.users(user_id) on delete cascade,
  code text not null unique,
  url text not null,
  channel_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.invite_joins (
  id bigint generated always as identity primary key,
  joined_user_id text not null,
  joined_tag text,
  inviter_id text not null references public.users(user_id) on delete cascade,
  code text not null,
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  status text not null default 'active', -- active | left
  updated_at timestamptz not null default now()
);

-- Indizes für schnelle Abfragen
create index if not exists idx_invite_joins_inviter on public.invite_joins (inviter_id);
create index if not exists idx_invite_joins_joined_user on public.invite_joins (joined_user_id);
create index if not exists idx_invite_joins_status on public.invite_joins (status);
create index if not exists idx_user_invites_code on public.user_invites (code);

-- Fremdschluessel zur users-Tabelle loesen:
-- Invites sollen auch dann funktionieren, wenn der Nutzer (noch) nicht in
-- public.users steht (z. B. solange dort die RLS-Policy fehlt).
alter table public.user_invites drop constraint if exists user_invites_user_id_fkey;
alter table public.invite_joins drop constraint if exists invite_joins_inviter_id_fkey;

-- Rechte fuer den Anon-Key (zusaetzlich zu den Policies unten).
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.user_invites to anon, authenticated;
grant select, insert, update, delete on public.invite_joins to anon, authenticated;
grant usage, select on all sequences in schema public to anon, authenticated;

-- Row-Level-Security: Der Bot nutzt den Anon-Key und braucht vollen Zugriff.
-- Ohne diese Policies schlaegt jedes Speichern mit
-- "new row violates row-level security policy" fehl.
alter table public.user_invites enable row level security;
alter table public.invite_joins enable row level security;

drop policy if exists user_invites_bot_all on public.user_invites;
create policy user_invites_bot_all on public.user_invites
  for all to anon, authenticated
  using (true)
  with check (true);

drop policy if exists invite_joins_bot_all on public.invite_joins;
create policy invite_joins_bot_all on public.invite_joins
  for all to anon, authenticated
  using (true)
  with check (true);
