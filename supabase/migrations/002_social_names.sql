-- Google and Facebook sign-ups: take the player's shown name from the provider
-- (full_name / name) instead of the stand-in username. The username stays player_xxxxxxxx
-- until the player picks one; the game asks them to on first sign-in.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  meta     jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  wanted   text := btrim(coalesce(meta ->> 'username', ''));
  shown    text := btrim(coalesce(nullif(meta ->> 'display_name', ''), nullif(meta ->> 'full_name', ''), meta ->> 'name', ''));
  fallback text := 'player_' || substr(replace(new.id::text, '-', ''), 1, 8);
begin
  if wanted !~ '^[A-Za-z0-9_]{3,20}$'
     or exists (select 1 from public.profiles p where lower(p.username) = lower(wanted)) then
    wanted := fallback;
  end if;
  shown := left(shown, 30);
  if char_length(shown) < 1 then
    shown := wanted;
  end if;
  insert into public.profiles (id, username, display_name) values (new.id, wanted, shown);
  return new;
end $$;
revoke all on function public.handle_new_user() from public;
