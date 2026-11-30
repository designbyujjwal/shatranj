-- Shatranj accounts: one public profile per player.
-- Run once in the Supabase SQL editor (project "shatranj").

create table if not exists public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  username     text not null check (username ~ '^[A-Za-z0-9_]{3,20}$'),
  display_name text not null check (char_length(btrim(display_name)) between 1 and 30),
  rating       integer not null default 1500,
  games_played integer not null default 0,
  wins         integer not null default 0,
  losses       integer not null default 0,
  draws        integer not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- Usernames are unique regardless of case ("Rook" and "rook" can't both exist).
create unique index if not exists profiles_username_lower_idx on public.profiles (lower(username));

alter table public.profiles enable row level security;

-- Anyone may read profiles (names and ranks are public, for the leaderboard later).
drop policy if exists "profiles are public" on public.profiles;
create policy "profiles are public" on public.profiles
  for select using (true);

-- A signed-in player may change only their own row.
drop policy if exists "players edit own profile" on public.profiles;
create policy "players edit own profile" on public.profiles
  for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- Players can only ever change their name fields. Rating and results are written by the server.
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to anon, authenticated;
grant update (username, display_name) on public.profiles to authenticated;

create or replace function public.touch_profile()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists profiles_touch on public.profiles;
create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_profile();

-- A new sign-up gets its profile straight away, from the name it chose in the sign-up form.
-- If that name is missing, malformed or taken, it falls back to player_xxxxxxxx so sign-up never fails.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  wanted   text := btrim(coalesce(new.raw_user_meta_data ->> 'username', ''));
  shown    text := btrim(coalesce(new.raw_user_meta_data ->> 'display_name', ''));
  fallback text := 'player_' || substr(replace(new.id::text, '-', ''), 1, 8);
begin
  if wanted !~ '^[A-Za-z0-9_]{3,20}$'
     or exists (select 1 from public.profiles p where lower(p.username) = lower(wanted)) then
    wanted := fallback;
  end if;
  if char_length(shown) not between 1 and 30 then
    shown := wanted;
  end if;
  insert into public.profiles (id, username, display_name) values (new.id, wanted, shown);
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Lets the sign-up form say "that name is taken" before the player submits.
create or replace function public.username_available(name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select name ~ '^[A-Za-z0-9_]{3,20}$'
     and not exists (select 1 from public.profiles p where lower(p.username) = lower(name));
$$;
revoke all on function public.username_available(text) from public;
grant execute on function public.username_available(text) to anon, authenticated;

-- "Delete my account": removes the signed-in player and (by cascade) their profile.
create or replace function public.delete_my_account()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'not signed in';
  end if;
  delete from auth.users where id = auth.uid();
end $$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

revoke all on function public.handle_new_user() from public;
revoke all on function public.touch_profile() from public;
