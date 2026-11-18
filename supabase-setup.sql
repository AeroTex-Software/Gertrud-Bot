-- ============================================================
--  Aerotex Bot – komplettes Supabase-Setup
--  Einmal im Supabase SQL Editor ausfuehren (Run).
--  Ist mehrfach ausfuehrbar und aendert keine vorhandenen Daten.
-- ============================================================

-- ---------- Mitglieder ----------
create table if not exists public.users (
  user_id text primary key,
  username text,
  display_name text,
  avatar text,
  joined_at timestamptz,
  left_at timestamptz,
  status text not null default 'active',
  mod_history jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.users add column if not exists display_name text;
alter table public.users add column if not exists avatar text;
alter table public.users add column if not exists joined_at timestamptz;
alter table public.users add column if not exists left_at timestamptz;
alter table public.users add column if not exists status text not null default 'active';
alter table public.users add column if not exists updated_at timestamptz not null default now();

create index if not exists idx_users_status on public.users (status);

-- ---------- Invites ----------
create table if not exists public.user_invites (
  user_id text primary key,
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
  inviter_id text not null,
  code text not null,
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  status text not null default 'active',
  updated_at timestamptz not null default now()
);

create index if not exists idx_invite_joins_inviter on public.invite_joins (inviter_id);
create index if not exists idx_invite_joins_joined_user on public.invite_joins (joined_user_id);
create index if not exists idx_invite_joins_status on public.invite_joins (status);
create index if not exists idx_user_invites_code on public.user_invites (code);

-- Fremdschluessel zur users-Tabelle loesen, damit Invites auch dann
-- funktionieren, wenn ein Nutzer (noch) nicht in public.users steht.
alter table public.user_invites drop constraint if exists user_invites_user_id_fkey;
alter table public.invite_joins drop constraint if exists invite_joins_inviter_id_fkey;

-- ---------- Rechte fuer den Anon-Key ----------
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.users to anon, authenticated;
grant select, insert, update, delete on public.user_invites to anon, authenticated;
grant select, insert, update, delete on public.invite_joins to anon, authenticated;
grant usage, select on all sequences in schema public to anon, authenticated;

-- ---------- RLS-Policies ----------
alter table public.users enable row level security;
alter table public.user_invites enable row level security;
alter table public.invite_joins enable row level security;

drop policy if exists users_bot_all on public.users;
create policy users_bot_all on public.users
  for all to anon, authenticated
  using (true)
  with check (true);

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
