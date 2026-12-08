# NFL Module

NFL is under Entertainment at `nfl.html`. It shares Centralis authentication,
theme tokens, Phosphor icons, and the shared header. ESPN responses and imagery are
not stored in Supabase. Favorites and simulation results (including final scores a user
explicitly copies) are owner-scoped; ESPN data is fetched through the
authenticated `nfl-api` Edge Function.

## Enable in Supabase

From the Centralis repository in PowerShell:

```powershell
npx supabase db push --dry-run
npx supabase db push
npx supabase functions deploy nfl-api --project-ref lztmpbxmntcktijcdcda
```

This workspace is already linked to `lztmpbxmntcktijcdcda`. If the CLI needs
authentication or this checkout has not been linked:

```powershell
npx supabase login
npx supabase link --project-ref lztmpbxmntcktijcdcda
```

Review the dry-run before applying. `db push` applies all outstanding migrations,
not just NFL. The NFL migration is `202610110001_add_nfl.sql`; it creates
`nfl_favorite_teams`, adds `user_settings.nfl_home_widget_visible`, and extends
existing admin count/activity/purge routines without replacing their handlers.
No extra API key or function secret is required. JWT verification stays enabled,
and the function also calls Supabase `getUser()` before accessing ESPN.

The base NFL migration and API are deployed. On December 7, 2026, the separate
Season Simulator migration was applied and `nfl-api` version 3 was deployed with
JWT verification enabled. The frontend changes are available in the local preview
at `http://127.0.0.1:4173/nfl.html?section=simulator` until published through Git.
Failure messages distinguish unavailable provider data and empty schedules.

## Behavior

- Games uses the week dropdown and previous/next arrows to browse the selected
  calendar week. Only that week is loaded/refreshed. Two-column game cards
  collapse to one column on narrow screens, with independent game and team links.
- The Games toolbar's In Progress toggle limits the selected week to live games
  (including halftime and overtime). It changes to All Games to clear the filter.
  The `live=1` URL parameter preserves this filter through refresh and navigation;
  Today returns to the current week without changing the filter.
- Conference standings sort by wins descending, then losses ascending; equal
  records retain provider order. Division grouping and playoff seeds are preserved.
- The NFL workspace fills the available window with scrolling inside the content
  pane, while the shared header, module navigation, and week controls remain visible.
- Routes use `section`, `id`, `season`, `type`, `week`, and `tab` query parameters.
  `from` and `fromTab` preserve the NFL return destination. Browser history works
  without application-wide routing changes.
- ESPN's season catalog and calendar determine available seasons, week IDs,
  transitions and postseason labels. Adjacent weeks never cross season boundaries.
- UTC provider dates render in `America/New_York` with an ET label. Offseason,
  TBD kickoff, overtime, ties, canceled and postponed games are distinct states.
- Current-season games and in-progress game details refresh every 60 seconds.
  Historical views do not poll. Background tabs pause. Homepage favorites use
  only the active calendar week and deduplicate games across selected teams.
  The homepage widget shares the dashboard's bordered, shaded panel styling.
- Active scores cache for 20 seconds, reference data for 15 minutes, and season
  metadata for 24 hours. Requests coalesce, upstream concurrency is limited to
  four, and each upstream request has a 12-second timeout. Refresh bypasses the
  relevant cache; last-known data remains marked stale on failure.
- Every upstream request identifies itself as `Centralis-NFL/1.0`. ESPN's CDN
  rejects Deno's default User-Agent with HTTP 403 even when PowerShell succeeds.
  Native Deno smoke verification is required before deploying adapter changes.
- Bye weeks use only explicit ESPN bye lists. Omitted bye metadata is not
  interpreted as "no byes" or inferred from missing games.
- Season stats filter ESPN's year rows. Career Stats uses the career statistics
  resource and provider totals, never situational splits. Career totals and player
  biographies are current; season-specific stats and schedules use the selector.
- ESPN sometimes supplies no historical roster entries or no player-tagged news.
  Those views say so without hiding the profile. Pro Bowl entries remain separate
  from the playoff bracket. Placeholder teams are not clickable team links.

## Verification

Deterministic adapter and browser-client tests:

```powershell
node --test tests/nfl.test.mjs
```

Live read-only adapter verification, with optional public response fixtures for UI
tests (fixtures are ignored under `node_modules/.cache/nfl`):

```powershell
node scripts/nfl-smoke.mjs --powershell --fixtures
```

The PowerShell option uses the Windows certificate store and forwards the same
headers as the service. It is not a substitute for testing the Edge runtime.
Run the complete adapter suite with native Deno fetch as well:

```powershell
$env:DENO_TLS_CA_STORE = 'system'
npx --yes deno run --no-lock --allow-net=site.api.espn.com,site.web.api.espn.com,sports.core.api.espn.com scripts/nfl-smoke.mjs
```

No credentials are sent to ESPN. This runtime check reads public sports data and
does not change Supabase or deploy a function. To apply the User-Agent fix, only
redeploy `nfl-api`; no additional database migration is needed.

Browser tests require Playwright and an installed Chrome browser. Set
`PLAYWRIGHT_MODULE` to the local Playwright package path when it isn't installed
in this repository, keep the preview server on port 4187, then run:

```powershell
node tests/nfl-browser.cjs
node tests/header-browser.cjs
```

These use isolated mock Supabase users and live-captured public ESPN responses.
They exercise all sections and detail tabs, URL history, save rollback, widget
visibility, refresh/stale states, foreground/background timers, light/dark theme
tokens, and 320/390/760/1024/1440/1920/2560px widths. They do not write user data.
The shared-header suite uses the real menu script without authentication or module
data. It checks touch menus across five pages, clipped-menu hit targets, outside
taps, navigation, mouse hover/click, and keyboard opening/dismissal.

The migration can also be executed in an isolated PGlite PostgreSQL instance:

```powershell
npm install --prefix node_modules/.cache/nfl-tools --no-save @electric-sql/pglite
$env:PGLITE_MODULE = (Resolve-Path 'node_modules/.cache/nfl-tools/node_modules/@electric-sql/pglite').Path
node tests/nfl-database.cjs
```

This verifies real PostgreSQL ownership policies, cross-user denial, duplicate
favorites, deletion, foreign keys, default preference, admin counts/activity,
combined-purge rollback, and delegation to existing admin handlers. It uses
minimal existing-app contracts, not a clone of the remote database. A signed-in
production smoke test remains necessary after deployment.

## Season Simulator

Open **NFL → Season Simulator** (`nfl.html?section=simulator`). The existing season
selector and week navigation are limited to regular-season weeks in this view.
AFC/NFC and Divisions/Standings/Playoff Picture selections are retained in the URL.
Divisions contains weekly games and bulk controls. Standings contains all four
conference division tables; tables scroll horizontally on small screens. Playoff
Picture contains the conference seeds. Weekly games include interconference
opponents and share a single result.

The `simulation` action in `nfl-api` uses the existing ESPN calendar, scoreboard,
and conference/division sources, but returns only an explicit allowlist of team
identities, logos, assignments, schedule dates, home/away IDs and bye metadata.
This schedule response excludes actual scores, winners, records, playoff seeds
and performance stats. Actual results enter the simulation only through the explicit
imports described below. Seasons must provide 32 distinct teams and four divisions per
conference. The current seven-seed format is used for all supported seasons.

Bye lists use explicit provider data where available. If all weeks load and every
team has the expected regular-season game count (17 since 2021; 16 before that),
missing bye lists can be derived from that complete schedule. Otherwise the page
reports bye information as unavailable. Failed weeks are not presented as empty
schedules. Stale schedules remain readable, but season-wide randomization requires
a successful complete refresh.

### Outcomes and scores

- Clicking a team saves a winner-only outcome without generating scores; Tie is
  also available. Outcome changes clear existing scores so contradictions cannot
  persist. Points statistics exclude winner-only games.
- Final scores are explicit drafts until **Save scores**. Both fields are required
  for a scored result; blanks are never zero. Valid pairs can infer an outcome when
  none is selected, but cannot contradict an already selected outcome.
- **Random winner** makes a 50/50 choice and generates matching scores.
  **Random scores** keeps the selected outcome, including ties. The generator uses
  independent scoring events without team strengths, odds or actual results.
- **Use real data** appears on each game once its regular-season calendar
  week starts, including the current week. It requests a fresh scoreboard for that season and week, verifies the
  game ID, home/away teams, final status and complete scores, then replaces only
  that game's saved outcome and scores. Future weeks have no button.
  Unfinished, postponed or missing games and stale/failed lookups leave the saved
  simulation unchanged. Imported results remain editable and update standings and
  seeds like other saved results. This uses the existing scoreboard API and result
  table; no additional migration or API deployment is required.
- **Use Real Data for Week** sits next to **Reset week** and is available for
  current and past weeks. It imports available final scores and winners for games
  involving the selected conference. When any of those games has a saved result
  or unsaved score draft, a dialog offers **Yes, replace all**, **No, fill untouched
  games**, or **Cancel**. Fill mode preserves changed games, including concurrent
  saves from another tab. Replace mode clears drafts only for games successfully
  imported. Missing, unfinished or invalid finals are skipped with a count, including
  games still in progress during the current week; failed
  lookups or saves retain existing results and drafts.
- The season randomization and reset buttons occupy a separate row above the
  week controls. **Randomize remaining games in week**, **Reset week**, and the
  weekly import apply only to games involving the selected AFC/NFC conference.
  Interconference games retain a shared result in both views. Season controls
  still apply to both conferences.
- Randomization preserves existing outcomes and local unsaved score drafts.
  Bulk inserts ignore existing composite keys, including results another browser
  tab saved after the initial load.
- Reset week/season requires confirmation. Week reset also preserves drafts for
  the other conference and other weeks. Clear removes an individual game.
  Changes recompute records, statistics and playoff seeds from saved results.

### Standings

`nfl-simulator.mjs` contains the pure calculation and tiebreaking functions. Records
include ties as half a win. Division, conference, home and away splits, chronological
streaks and points totals are computed from saved simulation results, including
actual scores explicitly copied by the user. SOS and SOV
aggregate opponents' simulated records, weighting each played matchup; SOV includes
wins only. Before the season is complete these strengths use games already played,
not future opponents. Points totals use only complete score pairs.

Division ranking and conference seeding follow the applicable procedures described
by the [NFL](https://www.nfl.com/standings/tie-breaking-procedures), including tied
subsets and restarts, wild-card head-to-head sweeps, division precedence, common
games, opponent strength, combined points rankings and net points. Division order
is preserved as subsequent wild cards are selected. Division leaders occupy seeds
1–4; the next three qualifying clubs occupy seeds 5–7. Seed 1 is marked for a bye.

Incomplete comparisons are skipped: head-to-head requires all candidate pairings;
conference common-games comparisons require at least four played games per club;
points comparisons require complete scores for the relevant games/teams. The engine
cannot derive net touchdowns from final scores. Unresolved ties use ascending ESPN
team ID instead of net touchdowns/coin toss. This fallback is deterministic and
shown in the page's rules disclosure. No live statistics resolve ties.

### Persistence and security

Migration `20261207140606_add_nfl_season_simulator.sql` creates
`public.nfl_simulated_games`. Its primary key is `(user_id, season, game_id)`.
Database constraints reject partial, negative, fractional, oversized or contradictory
score pairs. Scores are whole numbers from 0 through 999. Row-level security uses
the existing Centralis `users.clerk_user_id = auth.uid()::text` ownership convention.
Anonymous access is revoked. User deletion cascades to their simulated results.
All reads, saves and resets also explicitly scope the user and season in the client.
Live NFL tables and favorites are never updated by the simulator.

### Simulator verification

```powershell
node --test tests/nfl.test.mjs tests/nfl-simulator.test.mjs
node tests/nfl-simulator-database.cjs
node tests/nfl-simulator-browser.cjs
# Run the live check with native Deno before deploying nfl-api:
deno run --no-lock --allow-net=site.api.espn.com,site.web.api.espn.com,sports.core.api.espn.com scripts/nfl-simulator-smoke.mjs 2026
```

The database/browser tests use the same `PGLITE_MODULE` and `PLAYWRIGHT_MODULE`
overrides documented above; the simulator browser test defaults to port 4173.
Database tests execute the real migration and verify ownership, uniqueness,
constraints, concurrent bulk preservation, scoped resets and account deletion.
Browser tests use isolated users and simulated persistence to verify the UI flow,
shared interconference outcomes, edits, validation, refresh, season isolation,
separate tabs, conference-scoped weekly controls, current/past-week real-result imports,
future-week exclusion and preservation of in-progress games,
overwrite/fill/cancel choices, draft and concurrent-save preservation, unavailable/stale import protection,
resets, failure handling and 390/760/1440px layouts. Native Deno checks retrieved
32 teams, 18 weeks and 272 games for both 2025 and 2026, then simulated the complete
seasons and checked totals and seeds. Post-deployment SQL verified live constraints,
RLS and grants without creating user results. A signed-in production browser save
has not been performed by these automated tests.
