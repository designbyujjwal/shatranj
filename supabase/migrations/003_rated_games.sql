-- Rated friend duels: finished games, and the one place ratings change.
-- Only the duel server (with the project's secret key) may record a game; players can read results.

create table if not exists public.games (
  id           uuid primary key default gen_random_uuid(),
  room_id      text not null,
  white_id     uuid references public.profiles (id) on delete set null,
  black_id     uuid references public.profiles (id) on delete set null,
  result       text not null check (result in ('w', 'b', 'draw')),
  reason       text not null,
  moves        text[] not null default '{}',
  counted      boolean not null default true,   -- false once the same two players have had 3 rated games in a day
  white_before integer, white_after integer,
  black_before integer, black_after integer,
  ended_at     timestamptz not null default now()
);
create index if not exists games_white_idx on public.games (white_id, ended_at desc);
create index if not exists games_black_idx on public.games (black_id, ended_at desc);

alter table public.games enable row level security;
drop policy if exists "games are public" on public.games;
create policy "games are public" on public.games for select using (true);
revoke all on public.games from anon, authenticated;
grant select on public.games to anon, authenticated;

-- Elo, K = 32. A win against a stronger player earns more; a loss to a weaker one costs more.
-- Only the first 3 rated games between the same pair in 24 hours move the ratings (no farming friends for points).
create or replace function public.record_rated_game(p_room text, p_white uuid, p_black uuid, p_result text, p_reason text, p_moves text[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  w_rating integer; b_rating integer;
  recent integer; is_counted boolean;
  expected numeric; score numeric; dw integer := 0;
  w_after integer; b_after integer;
begin
  if p_white is null or p_black is null or p_white = p_black then raise exception 'two different players are needed'; end if;
  if p_result not in ('w', 'b', 'draw') then raise exception 'bad result'; end if;
  select rating into w_rating from public.profiles where id = p_white for update;
  select rating into b_rating from public.profiles where id = p_black for update;
  if w_rating is null or b_rating is null then raise exception 'unknown player'; end if;

  select count(*) into recent from public.games g
   where g.counted and g.ended_at > now() - interval '24 hours'
     and ((g.white_id = p_white and g.black_id = p_black) or (g.white_id = p_black and g.black_id = p_white));
  is_counted := recent < 3;

  if is_counted then
    expected := 1 / (1 + power(10, (b_rating - w_rating) / 400.0));
    score := case p_result when 'w' then 1 when 'b' then 0 else 0.5 end;
    dw := round(32 * (score - expected));
  end if;
  w_after := greatest(100, w_rating + dw);
  b_after := greatest(100, b_rating - dw);

  update public.profiles set rating = w_after, games_played = games_played + 1,
    wins = wins + (p_result = 'w')::int, losses = losses + (p_result = 'b')::int, draws = draws + (p_result = 'draw')::int
   where id = p_white;
  update public.profiles set rating = b_after, games_played = games_played + 1,
    wins = wins + (p_result = 'b')::int, losses = losses + (p_result = 'w')::int, draws = draws + (p_result = 'draw')::int
   where id = p_black;

  insert into public.games (room_id, white_id, black_id, result, reason, moves, counted, white_before, white_after, black_before, black_after)
  values (p_room, p_white, p_black, p_result, p_reason, coalesce(p_moves, '{}'), is_counted, w_rating, w_after, b_rating, b_after);

  return jsonb_build_object('counted', is_counted,
    'w', jsonb_build_object('before', w_rating, 'after', w_after, 'delta', w_after - w_rating),
    'b', jsonb_build_object('before', b_rating, 'after', b_after, 'delta', b_after - b_rating));
end $$;
revoke all on function public.record_rated_game(text, uuid, uuid, text, text, text[]) from public, anon, authenticated;
grant execute on function public.record_rated_game(text, uuid, uuid, text, text, text[]) to service_role;
