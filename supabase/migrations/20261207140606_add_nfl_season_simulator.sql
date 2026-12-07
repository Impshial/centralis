begin;

create table public.nfl_simulated_games (
  user_id integer not null references public.users(id) on delete cascade,
  season integer not null check (season between 1900 and 2200),
  game_id text not null check (game_id ~ '^[1-9][0-9]{0,19}$'),
  week integer not null check (week between 1 and 30),
  outcome text not null check (outcome in ('away','home','tie')),
  away_score integer check (away_score between 0 and 999),
  home_score integer check (home_score between 0 and 999),
  updated_at timestamptz not null default now(),
  primary key (user_id,season,game_id),
  constraint nfl_simulated_scores_match check (
    (away_score is null and home_score is null) or
    (away_score is not null and home_score is not null and
      ((outcome='away' and away_score>home_score) or
       (outcome='home' and home_score>away_score) or
       (outcome='tie' and home_score=away_score)))
  )
);
alter table public.nfl_simulated_games enable row level security;
create policy nfl_simulated_games_owner on public.nfl_simulated_games
  for all to authenticated
  using (user_id in (select u.id from public.users u where u.clerk_user_id=(select auth.uid())::text))
  with check (user_id in (select u.id from public.users u where u.clerk_user_id=(select auth.uid())::text));
revoke all on public.nfl_simulated_games from anon;
grant select,insert,update,delete on public.nfl_simulated_games to authenticated;
grant all on public.nfl_simulated_games to service_role;
comment on table public.nfl_simulated_games is 'Private simulated outcomes, separate from all live NFL results. One game per user and season.';

commit;
