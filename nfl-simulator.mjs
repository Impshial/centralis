// Simulation calculations accept schedule identities and simulated results only.
export const record = () => ({ w: 0, l: 0, t: 0 });
export const played = r => r.w + r.l + r.t;
export const percentage = r => played(r) ? (r.w + r.t / 2) / played(r) : 0;
export const recordLabel = r => `${r.w}-${r.l}-${r.t}`;
export const resultKey = g => String(g.id);

export function canImportWeekResults(week, now = Date.now()) {
  const start = Date.parse(week?.start);
  return week?.type === 2 && Number.isFinite(start) && start <= now;
}

// Actual results enter the simulation only through explicit import actions.
export function resultFromFinalGame(actual, scheduled) {
  if (!actual || actual.id !== scheduled.id) throw Error('This game was not found in the selected week. Try Refresh.');
  if (!actual.completed || actual.state !== 'post' || !/^STATUS_FINAL(?:_|$)/.test(actual.statusName || '')) {
    throw Error('This game does not have a final result yet.');
  }
  const away = actual.competitors?.find(t => t.side === 'away');
  const home = actual.competitors?.find(t => t.side === 'home');
  if (away?.id !== scheduled.away || home?.id !== scheduled.home) throw Error('The teams do not match the scheduled game. Try Refresh.');
  if ([away.score,home.score].some(s => s == null || String(s).trim() === '')) throw Error('Final scores are unavailable for this game.');
  return validateResult({away_score:away.score,home_score:home.score});
}

export function validateResult(value) {
  const score = v => {
    if (v == null || String(v).trim() === '') return null;
    if (!/^\d{1,3}$/.test(String(v)) || Number(v) > 999) throw Error('Scores must be whole numbers from 0 to 999.');
    return Number(v);
  };
  const away_score = score(value.away_score), home_score = score(value.home_score);
  if ((away_score === null) !== (home_score === null)) throw Error('Enter both scores. Blank scores are not zero.');
  let outcome = value.outcome || null;
  if (away_score !== null) {
    const actual = away_score === home_score ? 'tie' : away_score > home_score ? 'away' : 'home';
    if (outcome && outcome !== actual) throw Error('The scores do not match the selected outcome. Change the outcome or scores.');
    outcome = actual;
  }
  if (!['away', 'home', 'tie'].includes(outcome)) throw Error('Select a winner or tie, or enter both scores.');
  return { outcome, away_score, home_score };
}

export function randomScores(outcome, random = Math.random) {
  if (!['away','home','tie'].includes(outcome)) throw Error('Select a winner or tie before randomizing scores.');
  // Independent scoring events; no team-specific inputs or real-world statistics.
  const draw = () => {
    let points = 0;
    const drives = 4 + Math.floor(random() * 6);
    for (let i = 0; i < drives; i++) {
      const r = random();
      points += r < .45 ? 0 : r < .70 ? 3 : r < .96 ? 7 : r < .99 ? 6 : 2;
    }
    return points;
  };
  const a = draw(), b = draw();
  if (outcome === 'tie') return { outcome, away_score: a, home_score: a };
  const low = Math.min(a,b), high = a === b ? a + 3 : Math.max(a,b);
  return { outcome, away_score: outcome === 'away' ? high : low, home_score: outcome === 'home' ? high : low };
}
export const randomResult = (random = Math.random) => randomScores(random() < .5 ? 'away' : 'home', random);
export function remainingResults(games, results, random = Math.random) {
  return games.filter(g => !results[g.id]?.outcome).map(g => ({ game_id:g.id, ...randomResult(random) }));
}

export function calculateStandings(teams, games, results) {
  const rows = new Map(teams.map(t => [t.id, { ...t, ...record(), divisionRecord:record(), conferenceRecord:record(),
    homeRecord:record(), awayRecord:record(), pf:0, pa:0, scored:0, games:[], streak:'—', sos:0, sov:0 }]));
  const seen = new Set();
  for (const g of [...games].sort((a,b) => a.week-b.week || String(a.date).localeCompare(String(b.date)) || a.id.localeCompare(b.id))) {
    if (seen.has(g.id) || !results[g.id]) continue;
    seen.add(g.id);
    const away = rows.get(g.away), home = rows.get(g.home);
    if (!away || !home || away === home) continue;
    let r;
    try { r = validateResult(results[g.id]); } catch { continue; }
    for (const [t,opp,side,pf,pa] of [[away,home,'away',r.away_score,r.home_score],[home,away,'home',r.home_score,r.away_score]]) {
      const outcome = r.outcome === 'tie' ? 't' : r.outcome === side ? 'w' : 'l';
      t[outcome]++; t[`${side}Record`][outcome]++;
      if (t.conference === opp.conference) t.conferenceRecord[outcome]++;
      if (t.division === opp.division && t.conference === opp.conference) t.divisionRecord[outcome]++;
      if (pf !== null) { t.pf += pf; t.pa += pa; t.scored++; }
      t.games.push({ id:g.id, opponent:opp.id, outcome, pf, pa });
      const letter = outcome.toUpperCase();
      t.streak = t.streak.startsWith(letter) ? letter + (Number(t.streak.slice(1)) + 1) : letter + '1';
    }
  }
  for (const t of rows.values()) {
    const strength = wonOnly => {
      const total = record();
      t.games.filter(g => !wonOnly || g.outcome === 'w').forEach(g => {
        const opp = rows.get(g.opponent);
        for (const key of ['w','l','t']) total[key] += opp[key];
      });
      return percentage(total);
    };
    t.sos = strength(false); t.sov = strength(true); t.pct = percentage(t); t.diff = t.pf - t.pa;
  }
  return [...rows.values()];
}

const ratio = games => games.length ? games.reduce((sum,g) => sum + (g.outcome === 'w' ? 1 : g.outcome === 't' ? .5 : 0), 0) / games.length : null;
const net = games => games.length && games.every(g => g.pf !== null) ? games.reduce((sum,g) => sum + g.pf - g.pa, 0) : null;
const best = (pool, metric) => {
  const values = pool.map(metric);
  if (values.some(v => v === null || !Number.isFinite(v))) return pool;
  const max = Math.max(...values);
  return pool.filter((_,i) => Math.abs(values[i]-max)<1e-10);
};

// Stable replacement for the unavailable net-touchdown test and final coin toss.
// Team IDs are used only after all available simulated tiebreakers are exhausted.
const fallback = pool => [...pool].sort((a,b) => a.id.localeCompare(b.id, 'en', {numeric:true}))[0];

export function breakTie(pool, mode, allRows) {
  if (pool.length === 1) return pool[0];
  const ids = new Set(pool.map(t => t.id));
  const sameDivision = pool.every(t => t.division === pool[0].division && t.conference === pool[0].conference);
  if (mode !== 'division' && sameDivision) return breakTie(pool,'division',allRows);
  const common = pool.map(t => new Set(t.games.map(g => g.opponent).filter(id => !ids.has(id))));
  const commonIds = new Set([...common[0]].filter(id => common.every(set => set.has(id))));
  const commonGames = t => t.games.filter(g => commonIds.has(g.opponent));
  const conferenceGames = t => t.games.filter(g => allRows.find(o => o.id === g.opponent)?.conference === t.conference);
  const combinedRank = (t, league) => {
    const candidates = league ? allRows : allRows.filter(o => o.conference === t.conference);
    if (candidates.some(o => !o.games.length || o.scored !== o.games.length)) return null;
    return -(2 + candidates.filter(o => o.pf > t.pf).length + candidates.filter(o => o.pa < t.pa).length);
  };
  // In a multi-club wild-card tie only a sweep can decide head-to-head.
  if (mode !== 'division' && pool.length > 2) {
    const swept = (t,result) => pool.filter(o => o.id !== t.id).every(o => {
      const meetings = t.games.filter(g => g.opponent === o.id);
      return meetings.length && meetings.every(g => g.outcome === result);
    });
    const winner = pool.find(t => swept(t,'w'));
    if (winner) return winner;
    const remaining = pool.filter(t => !swept(t,'l'));
    if (remaining.length && remaining.length < pool.length) return breakTie(remaining,mode,allRows);
  }
  const headToHead = t => pool.every(a => pool.every(b => a.id === b.id || a.games.some(g => g.opponent === b.id)))
    ? ratio(t.games.filter(g => ids.has(g.opponent))) : null;
  const commonPct = t => mode !== 'division' && pool.some(o => commonGames(o).length < 4) ? null : ratio(commonGames(t));
  const criteria = [
    ...(mode === 'division' || pool.length === 2 ? [headToHead] : []),
    ...(mode === 'division' ? [t => played(t.divisionRecord) ? percentage(t.divisionRecord) : null, commonPct] : []),
    t => played(t.conferenceRecord) ? percentage(t.conferenceRecord) : null,
    ...(mode === 'division' ? [] : [commonPct]),
    t => t.sov, t => t.sos, t => combinedRank(t,false), t => combinedRank(t,true),
    t => net(mode === 'division' ? commonGames(t) : conferenceGames(t)), t => net(t.games)
  ];
  for (const criterion of criteria) {
    const remaining = best(pool,criterion);
    if (remaining.length < pool.length) return breakTie(remaining,mode,allRows);
  }
  return fallback(pool);
}

export function rankTeams(teams, mode, allRows = teams) {
  const remaining = [...teams], ranked = [];
  while (remaining.length) {
    const tied = best(remaining,t => percentage(t));
    const winner = breakTie(tied,mode,allRows);
    ranked.push(winner); remaining.splice(remaining.indexOf(winner),1);
  }
  return ranked;
}

export function playoffSeeds(rows, conference) {
  const members = rows.filter(t => t.conference === conference);
  const divisions = [...new Set(members.map(t => t.division))].map(id => rankTeams(members.filter(t => t.division === id),'division',rows));
  const leaders = rankTeams(divisions.map(d => d[0]),'conference',rows);
  const queues = divisions.map(d => d.slice(1)), wildcards = [];
  while (wildcards.length < 3 && queues.some(q => q.length)) {
    // Only the highest remaining club from each division enters each wild-card comparison.
    const winner = rankTeams(queues.flatMap(q => q.slice(0,1)),'conference',rows)[0];
    wildcards.push(winner); queues.find(q => q[0]?.id === winner.id).shift();
  }
  return [...leaders,...wildcards].map((t,i) => ({...t,seed:i+1,divisionLeader:i<leaders.length}));
}
