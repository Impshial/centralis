import test from 'node:test';
import assert from 'node:assert/strict';
import {validateResult,randomResult,randomScores,remainingResults,calculateStandings,rankTeams,playoffSeeds,breakTie,record,canImportWeekResults,resultFromFinalGame} from '../nfl-simulator.mjs';
import {simulationTeams,simulationGame} from '../supabase/functions/nfl-api/service.mjs';

const teams = Array.from({length:32},(_,i)=>({id:String(i+1),name:`Team ${i+1}`,conference:i<16?'AFC':'NFC',division:String(Math.floor(i/4)),divisionName:`Division ${Math.floor(i/4)}`}));
const game=(id,away,home,week=1)=>({id:String(id),away:String(away),home:String(home),week});
const pick=(outcome,away_score=null,home_score=null)=>({outcome,away_score,home_score});
const row=(id,division='a',extra={})=>({id,division,conference:'AFC',...record(),divisionRecord:record(),conferenceRecord:record(),games:[],sos:0,sov:0,pf:0,pa:0,scored:0,...extra});

test('real-data controls allow current and past regular-season weeks, never future weeks',()=>{
  const week={type:2,start:'2025-09-04T00:00:00Z',end:'2025-09-10T23:59:59Z'},start=Date.parse(week.start),end=Date.parse(week.end);
  assert.equal(canImportWeekResults(week,start-1),false);
  assert.equal(canImportWeekResults(week,start),true);
  assert.equal(canImportWeekResults(week,start+1),true);
  assert.equal(canImportWeekResults(week,end),true);
  assert.equal(canImportWeekResults(week,end+1),true);
  assert.equal(canImportWeekResults({...week,type:3},end+1),false);
  assert.equal(canImportWeekResults({...week,start:null},end+1),false);
  assert.equal(canImportWeekResults({...week,start:'bad date'},end+1),false);
  assert.equal(canImportWeekResults(undefined,end+1),false);
});
test('actual import checks game and team identities, final status and complete scores',()=>{
  const scheduled=game(1,1,2);
  const actual={id:'1',completed:true,state:'post',statusName:'STATUS_FINAL',competitors:[
    {id:'2',side:'home',score:'0',winner:true},{id:'1',side:'away',score:'21',winner:false}]};
  assert.deepEqual(resultFromFinalGame(actual,scheduled),pick('away',21,0),'Compute winner from final scores, not provider flags or array order');
  assert.deepEqual(resultFromFinalGame({...actual,competitors:actual.competitors.map(t=>({...t,score:'0'}))},scheduled),pick('tie',0,0));
  for(const change of [{id:'9'},{state:'in'},{completed:false},{statusName:'STATUS_POSTPONED'},
    {competitors:[{id:'1',side:'home',score:'7'},{id:'2',side:'away',score:'0'}]},
    {competitors:actual.competitors.map(t=>({...t,score:''}))},
    {competitors:actual.competitors.map(t=>({...t,score:'bad'}))}]) assert.throws(()=>resultFromFinalGame({...actual,...change},scheduled));
  assert.throws(()=>resultFromFinalGame(null,scheduled));
});

test('blank scores, zero scores, ties, inferred outcomes and contradictions',()=>{
  assert.deepEqual(validateResult({outcome:'away',away_score:'',home_score:''}),pick('away'));
  assert.deepEqual(validateResult({away_score:0,home_score:0}),pick('tie',0,0));
  assert.deepEqual(validateResult({away_score:'3',home_score:'0'}),pick('away',3,0));
  for(const value of [pick('away',0,3),pick('tie',7,3),pick('away','',0),pick('home',-1,3),pick('home',1.5,3),pick('home',1000,1001),{}]) assert.throws(()=>validateResult(value));
});
test('winner-only outcomes count records but never manufacture points; edits and clear recompute',()=>{
  const games=[game(1,1,2),game(2,1,17,2),game(3,2,3,2)],results={'1':pick('away'),'2':pick('tie',0,0),'3':pick('home',7,21)};
  const rows=calculateStandings(teams,games,results),a=rows[0],b=rows[1];
  assert.deepEqual([a.w,a.l,a.t,a.pct,a.pf,a.pa,a.scored,a.streak],[1,0,1,.75,0,0,1,'T1']);
  assert.deepEqual(a.divisionRecord,{w:1,l:0,t:0});
  assert.deepEqual(a.conferenceRecord,{w:1,l:0,t:0});
  assert.deepEqual(a.awayRecord,{w:1,l:0,t:1});
  assert.deepEqual([b.w,b.l,b.pf,b.pa,b.streak],[0,2,7,21,'L2']);
  assert.equal(calculateStandings(teams,games,{'1':pick('home')})[0].l,1);
  assert.ok(calculateStandings(teams,games,{}).every(t=>t.w+t.l+t.t===0));
  assert.equal(calculateStandings(teams,[games[0],games[0]],results)[0].w,1,'Duplicate scheduled game counted once');
});
test('opponent strength weights repeated games, including ties; victory counts beaten opponents only',()=>{
  const rows=calculateStandings(teams,[game(1,1,2),game(2,1,2,2),game(3,1,3,3),game(4,2,4,3)],{
    '1':pick('away'),'2':pick('away'),'3':pick('tie'),'4':pick('away')});
  assert.equal(rows[0].sov,1/3);
  assert.equal(rows[0].sos,(1+1+.5)/(3+3+1));
});
test('random outcomes are an unbiased single choice and score randomization preserves outcome',()=>{
  let seed=121; const rng=()=>((seed=(seed*1664525+1013904223)>>>0)/4294967296);
  let away=0;
  for(let i=0;i<10000;i++) {
    const r=randomResult(rng); if(r.outcome==='away') away++;
    assert.deepEqual(validateResult(r),r);
    for(const outcome of ['away','home','tie']) assert.equal(validateResult(randomScores(outcome,rng)).outcome,outcome);
  }
  assert.ok(away>4800&&away<5200,`Equal-probability outcomes (${away}/10000)`);
  assert.throws(()=>randomScores(null));
  const existing={'1':pick('away')};
  assert.deepEqual(remainingResults([game(1,1,2),game(2,3,4)],existing,rng).map(r=>r.game_id),['2']);
  assert.deepEqual(existing,{'1':pick('away')});
});
test('division head-to-head precedes division record, conference ties use conference record',()=>{
  const a=row('1','a',{w:2,l:2,games:[{opponent:'2',outcome:'w',pf:null,pa:null}],divisionRecord:{w:1,l:2,t:0}});
  const b=row('2','a',{w:2,l:2,games:[{opponent:'1',outcome:'l',pf:null,pa:null}],divisionRecord:{w:2,l:1,t:0}});
  assert.equal(rankTeams([b,a],'division')[0].id,'1');
  const c=row('3','b',{conferenceRecord:{w:2,l:1,t:0}}),d=row('4','c',{conferenceRecord:{w:1,l:1,t:0}});
  assert.equal(breakTie([d,c],'conference',[c,d]).id,'3');
});
test('multi-club wild-card sweep and restart after elimination',()=>{
  const a=row('1','a'),b=row('2','b'),c=row('3','c');
  a.games=[{opponent:'2',outcome:'l'},{opponent:'3',outcome:'l'}];
  b.games=[{opponent:'1',outcome:'w'},{opponent:'3',outcome:'l'}];
  c.games=[{opponent:'1',outcome:'w'},{opponent:'2',outcome:'w'}];
  assert.equal(breakTie([a,b,c],'conference',[a,b,c]).id,'3');
  c.games=c.games.filter(g=>g.opponent!=='1');a.games=a.games.filter(g=>g.opponent!=='3');
  a.conferenceRecord={w:1,l:3,t:0}; b.conferenceRecord={w:3,l:1,t:0}; c.conferenceRecord={w:1,l:1,t:0};
  assert.equal(breakTie([a,b,c],'conference',[a,b,c]).id,'2');
});
test('common games require four games in conference tiebreaks, division comparisons use percentage',()=>{
  const a=row('1','a',{sov:.1}),b=row('2','b',{sov:.9});
  a.games=[{opponent:'9',outcome:'w'}]; b.games=[{opponent:'9',outcome:'l'}];
  assert.equal(breakTie([a,b],'conference',[a,b]).id,'2','Fewer than four common games skips criterion');
  a.games=Array.from({length:4},()=>({opponent:'9',outcome:'w'}));
  b.games=Array.from({length:4},()=>({opponent:'9',outcome:'l'}));
  assert.equal(breakTie([a,b],'conference',[a,b]).id,'1');
  a.division=b.division='a';a.games=a.games.slice(0,1);b.games=b.games.slice(0,2);
  assert.equal(breakTie([a,b],'division',[a,b]).id,'1');
});
test('strength, combined points rankings and unavailable-score fallback',()=>{
  const a=row('1','a'),b=row('2','b',{sov:.5});
  assert.equal(breakTie([a,b],'conference',[a,b]).id,'2');
  a.sov=b.sov=0;b.sos=.5;
  assert.equal(breakTie([a,b],'conference',[a,b]).id,'2');
  b.sos=0;a.games=[{opponent:'9',outcome:'w',pf:10,pa:3}];b.games=[{opponent:'8',outcome:'w',pf:30,pa:3}];
  Object.assign(a,{pf:10,pa:3,scored:1});Object.assign(b,{pf:30,pa:3,scored:1});
  assert.equal(breakTie([a,b],'conference',[a,b]).id,'2');
  a.scored=0;a.games[0].pf=null;
  assert.equal(breakTie([b,a],'conference',[a,b]).id,'1','Unavailable points fall through to stable IDs');
});
test('playoffs reserve four division leaders and three wild cards; initial records are all zero',()=>{
  const rows=calculateStandings(teams,[],{});
  Object.assign(rows[0],{w:9,l:8});Object.assign(rows[1],{w:12,l:5});Object.assign(rows[2],{w:11,l:6});
  Object.assign(rows[4],{w:5,l:12});Object.assign(rows[8],{w:8,l:9});Object.assign(rows[12],{w:7,l:10});
  const seeds=playoffSeeds(rows,'AFC');
  assert.equal(seeds.length,7);assert.equal(new Set(seeds.map(t=>t.id)).size,7);
  assert.deepEqual(seeds.slice(0,4).map(t=>t.id),['2','9','13','5']);
  assert.deepEqual(seeds.slice(4,6).map(t=>t.id),['3','1']);
  assert.ok(seeds.every((t,i)=>t.seed===i+1));
});
test('adapter allowlist excludes actual scores, wins, seeds, odds and performance',()=>{
  const conferences=['AFC','NFC'].map((abbreviation,i)=>({abbreviation,divisions:Array.from({length:4},(_,j)=>({id:String(i*4+j),name:`Division ${j}`,teams:teams.slice(i*16+j*4,i*16+j*4+4).map(t=>({...t,stats:{wins:17},seed:1,record:'17-0',odds:99}))}))}));
  const clean=simulationTeams(conferences);
  assert.equal(clean.length,32);
  assert.ok(clean.every(t=>!('stats'in t)&&!('seed'in t)&&!('odds'in t)&&!('record'in t)));
  const g=simulationGame({id:'1',date:'2025-09-01',completed:true,state:'post',competitors:[{id:'1',side:'away',score:'99',winner:true},{id:'2',side:'home',score:'0'}]},1);
  assert.deepEqual(Object.keys(g).sort(),['away','date','home','id','timeTbd','week']);
  assert.throws(()=>simulationTeams([]));
});
