-- Zombie Battle: username/password cloud accounts.
-- Existing Supabase Auth users, profiles, saves and leaderboard rows are preserved.
begin;

create table if not exists public.zb_accounts (
  id uuid primary key default gen_random_uuid(),
  nickname text not null,
  nickname_key text not null unique,
  password_hash text,
  auth_user_id uuid unique references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.zb_player_saves (
  account_id uuid primary key references public.zb_accounts(id) on delete cascade,
  game_data jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.zb_leaderboard (
  account_id uuid primary key references public.zb_accounts(id) on delete cascade,
  nickname text not null,
  wave integer not null default 1 check (wave between 1 and 100),
  score bigint not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists public.zb_sessions (
  token_hash text primary key,
  account_id uuid not null references public.zb_accounts(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists zb_sessions_expiry_idx on public.zb_sessions(expires_at);

create table if not exists public.zb_auth_attempts (
  nickname_key text primary key,
  failed_count integer not null default 0,
  blocked_until timestamptz
);

-- Migrate existing cloud profiles without changing their IDs.
insert into public.zb_accounts (id, nickname, nickname_key, auth_user_id)
select p.id, p.nickname, lower(btrim(p.nickname)), p.id
from public.profiles p
where p.nickname is not null and btrim(p.nickname) <> ''
on conflict (id) do update
set nickname = excluded.nickname,
    nickname_key = excluded.nickname_key,
    auth_user_id = excluded.auth_user_id;

-- Copy existing cloud saves. Original tables are left untouched.
insert into public.zb_player_saves (account_id, game_data, updated_at)
select s.user_id, s.game_data, coalesce(s.updated_at, now())
from public.player_saves s
join public.zb_accounts a on a.id = s.user_id
on conflict (account_id) do nothing;

-- Copy existing leaderboard records. Original leaderboard is left untouched.
insert into public.zb_leaderboard (account_id, nickname, wave, score, updated_at)
select l.user_id, p.nickname, greatest(1, least(100, coalesce(l.wave, 1))),
       greatest(0, coalesce(l.score, 0)), coalesce(l.updated_at, now())
from public.leaderboard l
join public.profiles p on p.id = l.user_id
join public.zb_accounts a on a.id = l.user_id
on conflict (account_id) do nothing;

alter table public.zb_accounts enable row level security;
alter table public.zb_player_saves enable row level security;
alter table public.zb_leaderboard enable row level security;
alter table public.zb_sessions enable row level security;
alter table public.zb_auth_attempts enable row level security;

-- All access is mediated by the Edge Function using its server-only secret key.
revoke all on public.zb_accounts, public.zb_player_saves, public.zb_leaderboard,
  public.zb_sessions, public.zb_auth_attempts from anon, authenticated;

create or replace function public.zb_auth_failure(p_nickname_key text)
returns timestamptz
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_blocked timestamptz;
begin
  insert into public.zb_auth_attempts(nickname_key, failed_count, blocked_until)
  values (p_nickname_key, 1, null)
  on conflict (nickname_key) do update
    set failed_count = case
      when public.zb_auth_attempts.blocked_until is not null
       and public.zb_auth_attempts.blocked_until <= now() then 1
      else public.zb_auth_attempts.failed_count + 1
    end,
    blocked_until = case
      when (case
        when public.zb_auth_attempts.blocked_until is not null
         and public.zb_auth_attempts.blocked_until <= now() then 1
        else public.zb_auth_attempts.failed_count + 1
      end) >= 8 then now() + interval '15 minutes'
      else null
    end
  returning blocked_until into v_blocked;
  return v_blocked;
end;
$$;

create or replace function public.zb_auth_clear(p_nickname_key text)
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  delete from public.zb_auth_attempts where nickname_key = p_nickname_key;
$$;

revoke all on function public.zb_auth_failure(text) from public, anon, authenticated;
revoke all on function public.zb_auth_clear(text) from public, anon, authenticated;
grant execute on function public.zb_auth_failure(text) to service_role;
grant execute on function public.zb_auth_clear(text) to service_role;

commit;
