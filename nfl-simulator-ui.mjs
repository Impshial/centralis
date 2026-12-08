import {escapeHtml as e, imageMarkup, eastern, empty} from './nfl-client.mjs';
import {calculateStandings, rankTeams, playoffSeeds, recordLabel, randomScores, randomResult, remainingResults, validateResult, canImportWeekResults, resultFromFinalGame} from './nfl-simulator.mjs?v=current-week-real-data-4';
import {createSimulationStore} from './nfl-simulator-store.mjs?v=week-real-data-3';

const button = (action,label,extra='') => `<button type="button" class="nfl-control" data-sim-action="${action}" ${extra}>${label}</button>`;
const pct = n => n.toFixed(3).replace(/^0/,'');
const team = t => `${imageMarkup(t.logo,t.abbreviation)}<span>${e(t.name)}</span>`;

export function createSimulator(api, root) {
  const store = createSimulationStore(api), drafts = new Map();
  let view, saving = null, sequence = 0, importDialog = null;
  function message(text,error=false) {
    const target = root.querySelector('[data-sim-status]');
    if (target) { target.textContent = text; target.classList.toggle('is-error',error); }
  }
  function chooseWeekImport(week, conference) {
    const dialog = document.createElement('dialog');
    dialog.className = 'nfl-sim-import-dialog';
    dialog.setAttribute('aria-labelledby','nfl-sim-import-title');
    dialog.setAttribute('aria-describedby','nfl-sim-import-description');
    dialog.innerHTML = `<form method="dialog"><h2 id="nfl-sim-import-title">Replace changed games?</h2><p id="nfl-sim-import-description">Week ${e(week)} (${e(conference)}) has saved results or unsaved scores. Replace those changes with real scores and winners, or fill only untouched games?</p><div class="nfl-sim-bulk"><button class="nfl-control" value="cancel">Cancel</button><button class="nfl-control" value="fill" autofocus>No, fill untouched games</button><button class="nfl-control" value="replace">Yes, replace all</button></div></form>`;
    document.body.append(dialog);
    importDialog = dialog;
    return new Promise(resolve => {
      dialog.addEventListener('close',()=>{
        if(importDialog === dialog) importDialog = null;
        dialog.remove(); resolve(dialog.returnValue);
      },{once:true});
      dialog.showModal();
    });
  }
  function standingsMarkup(rows) {
    if (view.tab === 'picture') {
      return `<section class="nfl-section"><h2>${e(view.conference)} Playoff Picture</h2><ol class="nfl-sim-seeds">${playoffSeeds(rows,view.conference).map(t =>
        `<li class="${t.divisionLeader ? 'is-division-leader' : ''}"><strong class="nfl-sim-seed">${t.seed}</strong><span class="nfl-team-link">${team(t)}</span><span>${recordLabel(t)}</span><small>${t.seed === 1 ? 'Division leader · First-round bye' : t.divisionLeader ? 'Division leader' : 'Wild card'}</small></li>`).join('')}</ol><p class="nfl-muted">Provisional seeds based on simulated results.</p></section>`;
    }
    const labels = ['Team','W','L','T','Pct','Div','Conf','Home','Away','PF','PA','Diff','Streak','SOS','SOV'];
    const titles = ['Team','Wins','Losses','Ties','Winning percentage','Division record','Conference record','Home record','Away record','Points for','Points against','Point differential','Current streak','Strength of schedule','Strength of victory'];
    return `<section class="nfl-section nfl-sim-divisions">${[...new Set(view.data.teams.filter(t => t.conference === view.conference).map(t => t.division))].map(id => {
      const division = rows.filter(t => t.conference === view.conference && t.division === id);
      const title = division[0].divisionName;
      return `<h2>${e(title)}</h2><div class="nfl-table-wrap" tabindex="0" aria-label="${e(title)} simulated standings"><table class="nfl-table"><caption>${e(title)} simulated standings</caption><thead><tr>${labels.map((l,i) => `<th scope="col" title="${titles[i]}">${l}</th>`).join('')}</tr></thead><tbody>${rankTeams(division,'division',rows).map(t => `<tr data-sim-team="${e(t.id)}"><td><span class="nfl-team-link">${team(t)}</span></td>${[t.w,t.l,t.t,pct(t.pct),recordLabel(t.divisionRecord),recordLabel(t.conferenceRecord),recordLabel(t.homeRecord),recordLabel(t.awayRecord),t.scored?t.pf:'—',t.scored?t.pa:'—',t.scored?t.diff:'—',t.streak,pct(t.sos),pct(t.sov)].map(v => `<td>${e(v)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    }).join('')}</section>`;
  }
  function gameMarkup(g) {
    const r = view.results[g.id] || {}, draft = drafts.get(`${view.season}:${g.id}`) || r;
    const t = new Map(view.data.teams.map(t => [t.id,t]));
    return `<form class="nfl-sim-game" data-sim-game="${e(g.id)}" aria-label="${e(t.get(g.away).name)} at ${e(t.get(g.home).name)}">
      <div class="nfl-sim-game-heading"><small>${g.date ? `${e(eastern(g.date,{weekday:'short',month:'short',day:'numeric'}))} · ${g.timeTbd ? 'Time TBD' : e(eastern(g.date,{hour:'numeric',minute:'2-digit'}))+' ET'}` : 'Date TBD'}</small><span>${r.outcome ? r.away_score === null ? 'Winner only' : 'Completed' : 'Not simulated'}</span></div>
      ${['away','home'].map(side => `<div class="nfl-sim-competitor"><button type="button" class="nfl-team-link" data-sim-action="${side}" aria-label="Select ${e(t.get(g[side]).name)} as winner" aria-pressed="${r.outcome === side}"><span class="nfl-sim-indicator" aria-hidden="true">${r.outcome === side ? '✓' : '○'}</span>${team(t.get(g[side]))}<small>${side === 'away' ? 'Away' : 'Home'}</small></button><label><span class="sr-only">${e(t.get(g[side]).name)} final score</span><input type="number" min="0" max="999" step="1" inputmode="numeric" name="${side}_score" value="${e(draft[`${side}_score`] ?? '')}" aria-label="${e(t.get(g[side]).name)} final score" placeholder="—"></label></div>`).join('')}
      <div class="nfl-sim-game-actions">${button('tie','Tie',`aria-pressed="${r.outcome==='tie'}"`)}${button('random','Random winner', 'title="Choose either team with equal probability and generate scores"')}${button('scores','Random scores',`${!r.outcome?'disabled':''} title="Keep the selected outcome and generate scores"`)}${canImportWeekResults(view.data.weeks.find(w=>w.week===g.week)) ? button('actual','Use real data','title="Replace this simulated result with the actual final score"') : ''}<button type="submit" class="nfl-control">Save scores</button>${button('clear','Clear',r.outcome||drafts.has(`${view.season}:${g.id}`)?'':'disabled')}</div>
      <p class="nfl-sim-game-status" role="status">${drafts.has(`${view.season}:${g.id}`)?'Unsaved scores':''}</p></form>`;
  }
  function paint() {
    if (!root.querySelector('[data-simulator]')) return;
    const scroll = root.scrollTop;
    const {data,week,conference,tab,results} = view;
    const current = data.weeks.find(w => w.week === week);
    const games = current?.games || [];
    const teams = new Map(data.teams.map(t => [t.id,t]));
    const visible = games.filter(g => teams.get(g.away)?.conference === conference || teams.get(g.home)?.conference === conference);
    const completed = visible.filter(g => results[g.id]?.outcome).length;
    const allGames = data.weeks.flatMap(w => w.games), rows = calculateStandings(data.teams,allGames,results);
    root.querySelector('[data-simulator]').innerHTML = `<div class="nfl-section-heading"><h2>Season Simulator</h2><small>${view.season} regular season</small></div>
      <nav class="nfl-tabs" aria-label="Simulated conference">${['AFC','NFC'].map(c=>button(c,c,`aria-pressed="${c===conference}"`)).join('')}</nav>
      <nav class="nfl-tabs" aria-label="Simulator view">${[['divisions','Divisions'],['standings','Standings'],['picture','Playoff Picture']].map(([id,label])=>button(id,label,`aria-pressed="${id===tab}"`)).join('')}</nav>
      <p class="nfl-muted">${allGames.filter(g=>results[g.id]?.outcome).length} of ${allGames.length} loaded games simulated. Picks without scores count toward records; points use saved score pairs.</p>
      <p data-sim-status class="nfl-sim-status" role="status" aria-live="polite"></p>
      ${view.stale || data.weeks.some(w=>!w.available||w.stale) ? '<p class="nfl-sim-warning">Some weeks could not load or refresh. Refresh before randomizing the remaining season.</p>' : ''}
      ${tab !== 'divisions' ? standingsMarkup(rows) : `
      <section class="nfl-section"><div class="nfl-section-heading"><h2>Weekly Games</h2><span>${current ? `Week ${week} · ${e(eastern(current.start,{month:'short',day:'numeric'}))} – ${e(eastern(current.end,{month:'short',day:'numeric'}))} ET` : 'No regular-season schedule'}</span></div>
      <p class="nfl-muted">${completed} completed · ${visible.length-completed} remaining in ${conference}</p>
      <div class="nfl-sim-bulk" role="group" aria-label="Season controls">${button('random-season','Randomize remaining games in season',view.stale||!data.weeks.length||data.weeks.some(w=>!w.available||w.stale)?'disabled':'')}${button('reset-season','Reset season')}</div>
      <div class="nfl-sim-bulk" role="group" aria-label="Week controls">${button('random-week','Randomize remaining games in week',!current?.available||current?.stale||!visible.length?'disabled':'')}${button('reset-week','Reset week',!current?.available||!visible.length?'disabled':'')}${canImportWeekResults(current)?button('actual-week','Use Real Data for Week',!current?.available||current?.stale||!visible.length?'disabled':''):''}</div>
      <p class="nfl-muted">Week controls apply to ${conference} games. Season controls apply to both conferences.</p>
      ${!current?.available ? empty('This week’s schedule is unavailable. Try Refresh.') : visible.length ? visible.map(gameMarkup).join('') : empty('No games for this conference this week.')}
      ${current?.available ? `<p class="nfl-muted">${current.byes === null ? 'Bye information is unavailable.' : `On bye: ${current.byes.map(id=>teams.get(id)).filter(t=>t?.conference===conference).map(t=>e(t.name)).join(', ') || 'None'}`}</p>`:''}</section>`}
      <details class="nfl-sim-rules"><summary>Simulation and tiebreaker rules</summary><p>Random outcomes use no actual scores, records, odds, or team strengths. Each team has a 50% chance when randomizing a winner. Selecting an outcome does not generate scores. For current and past weeks, the real-data controls import available final scores. Unfinished games stay unchanged.</p><p>Standings use saved simulation results, including any actual results you chose to copy. Opponent strengths weight each played matchup. Tiebreakers follow the <a href="https://www.nfl.com/standings/tie-breaking-procedures" target="_blank" rel="noopener">NFL procedures</a> where the required simulated data is available. Incomplete head-to-head or common-game comparisons and points comparisons with missing scores are skipped. Net touchdowns are unavailable; remaining ties use ascending team ID instead of a coin toss, so rankings stay consistent. Seeds are provisional until the season is complete.</p></details>`;
    root.scrollTop = scroll;
  }
  async function mutate(work, success) {
    if (saving) return;
    const original = view;
    root.querySelectorAll('[data-simulator] button,[data-simulator] input').forEach(el => el.disabled = true);
    message('Saving...');
    saving = (async () => {
      try {
        const status = await work();
        const results = await store.load(original.season);
        if (view === original) { view.results = results; paint(); message(status ?? success); }
      } catch(error) { if(view === original) { paint(); message(error.message,true); } }
      finally { saving = null; }
    })();
    await saving;
  }
  root.addEventListener('input', event => {
    const form = event.target.closest('[data-sim-game]');
    if (!form || !view) return;
    drafts.set(`${view.season}:${form.dataset.simGame}`,{away_score:form.elements.away_score.value,home_score:form.elements.home_score.value});
    form.querySelector('.nfl-sim-game-status').textContent = 'Unsaved scores';
    form.querySelector('[data-sim-action="clear"]').disabled = false;
  });
  root.addEventListener('submit', async event => {
    const form = event.target.closest('[data-sim-game]');
    if (!form) return;
    event.preventDefault();
    if (saving) return;
    const id=form.dataset.simGame, key=`${view.season}:${id}`;
    let result;
    try { result=validateResult({away_score:form.elements.away_score.value,home_score:form.elements.home_score.value,outcome:view.results[id]?.outcome}); }
    catch(error) { form.querySelector('.nfl-sim-game-status').textContent=error.message; return; }
    await mutate(async()=>{ await store.save(view.season,view.data.weeks.flatMap(w=>w.games),[{game_id:id,...result}]); drafts.delete(key); },'Scores saved.');
  });
  root.addEventListener('click', async event => {
    const control=event.target.closest('[data-sim-action]');
    if (!control || saving) return;
    const action=control.dataset.simAction;
    if (['AFC','NFC','divisions','standings','picture'].includes(action)) {
      if (['AFC','NFC'].includes(action)) view.conference=action; else view.tab=action;
      const url=new URL(location.href); url.searchParams.set('conference',view.conference); url.searchParams.set('tab',view.tab);
      history.replaceState({},'',url); paint(); return;
    }
    const games=view.data.weeks.flatMap(w=>w.games), teams=new Map(view.data.teams.map(t=>[t.id,t]));
    const weekGames=games.filter(g=>g.week===view.week && [g.away,g.home].some(id=>teams.get(id)?.conference===view.conference));
    if (action === 'actual-week') {
      const original=view, week=original.data.weeks.find(w=>w.week===original.week);
      await mutate(async()=>{
        if(!canImportWeekResults(week)) throw Error('Real data is available only for current and past weeks.');
        if(!week.available || week.stale || !weekGames.length) throw Error('Refresh the week’s schedule before importing results.');
        const latest=await store.load(original.season);
        if(view!==original) return '';
        const changed=g=>Boolean(latest[g.id]?.outcome || drafts.has(`${original.season}:${g.id}`));
        const choice=weekGames.some(changed)?await chooseWeekImport(original.week,original.conference):'fill';
        if(view!==original || !['replace','fill'].includes(choice)) return '';
        const replace=choice==='replace', selected=replace?weekGames:weekGames.filter(g=>!changed(g));
        if(!selected.length) return 'No untouched games to import.';
        const response=await api.request('scoreboard',{season:original.season,type:2,week:original.week},true);
        if(view!==original) return '';
        if(response.stale) throw Error('The actual results could not refresh. Try again.');
        const actual=new Map((response.data.games || []).map(g=>[g.id,g])), results=[];
        for(const game of selected) {
          try { results.push({game_id:game.id,...resultFromFinalGame(actual.get(game.id),game)}); }
          catch { /* Keep games without a matching, valid final score unchanged. */ }
        }
        if(!results.length) throw Error('No final scores are available for the selected games. No results were changed.');
        const saved=await store.save(original.season,games,results,!replace);
        if(view!==original) return '';
        for(const id of saved) drafts.delete(`${original.season}:${id}`);
        const unavailable=selected.length-results.length, kept=weekGames.length-saved.length-unavailable;
        return `Actual results saved for ${saved.length} game${saved.length===1?'':'s'}.`+
          (kept?` ${kept} changed game${kept===1?' was':'s were'} kept.`:'')+
          (unavailable?` ${unavailable} game${unavailable===1?' had':'s had'} no valid final score.`:'');
      },'Actual results saved.'); return;
    }
    if (action.startsWith('reset-')) {
      const isWeek=action==='reset-week';
      if (!window.confirm(`Reset ${isWeek?`week ${view.week} (${view.conference})`:`the ${view.season} season`}? This removes simulated results and unsaved scores for ${isWeek?`${view.conference} games`:'both conferences'}.`)) return;
      await mutate(async()=>{
        await store.reset(view.season,isWeek?weekGames.map(g=>g.id):null);
        for (const key of drafts.keys()) if (key.startsWith(`${view.season}:`) && (!isWeek || weekGames.some(g=>key===`${view.season}:${g.id}`))) drafts.delete(key);
      },'Simulation reset.'); return;
    }
    if (action.startsWith('random-')) {
      await mutate(async()=>{
        const results=await store.load(view.season);
        const remaining=(action==='random-week'?weekGames:games).filter(g=>!drafts.has(`${view.season}:${g.id}`));
        await store.save(view.season,games,remainingResults(remaining,results),true);
      },'Remaining games simulated. Existing results and unsaved scores were preserved.'); return;
    }
    const id=control.closest('[data-sim-game]')?.dataset.simGame;
    if (!id) return;
    const key=`${view.season}:${id}`;
    const original=view, selectedGame=games.find(g=>g.id===id);
    await mutate(async()=>{
      if(action==='clear') await store.reset(view.season,[id]);
      else {
        let result;
        if(action==='actual') {
          if(!canImportWeekResults(view.data.weeks.find(w=>w.week===selectedGame.week))) throw Error('Real data is available only for current and past weeks.');
          const response=await api.request('scoreboard',{season:original.season,type:2,week:selectedGame.week},true);
          if(view!==original) return;
          if(response.stale) throw Error('The actual result could not refresh. Try again.');
          result=resultFromFinalGame(response.data.games?.find(g=>g.id===id),selectedGame);
        } else result=action==='random'?randomResult():action==='scores'?randomScores(view.results[id]?.outcome):{outcome:action,away_score:null,home_score:null};
        await store.save(view.season,games,[{game_id:id,...result}]);
      }
      drafts.delete(key);
    },action==='clear'?'Game cleared.':action==='actual'?'Actual result saved.':'Result saved.');
  });
  return {
    async render(season,week,refresh=false) {
      const token=++sequence;
      if(saving) await saving;
      const [response,results]=await Promise.all([api.request('simulation',{season},refresh),store.load(season)]);
      if(token!==sequence) return '';
      const p=new URLSearchParams(location.search);
      view={season,week,data:response.data,stale:response.stale,results,conference:p.get('conference')==='NFC'?'NFC':'AFC',tab:['standings','picture'].includes(p.get('tab'))?p.get('tab'):'divisions'};
      return '<div data-simulator></div>';
    },
    mount:paint,
    clearUser() { sequence++; drafts.clear(); view=null; importDialog?.close('cancel'); },
    get saving() {return Boolean(saving);}
  };
}
