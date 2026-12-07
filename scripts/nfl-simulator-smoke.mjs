// Read-only native Node/Deno check of the simulator's complete schedule boundary.
import {createNflService} from '../supabase/functions/nfl-api/service.mjs';
import {calculateStandings,randomResult,playoffSeeds} from '../nfl-simulator.mjs';
import assert from 'node:assert/strict';
const season=Number(globalThis.Deno?.args?.[0] || globalThis.process?.argv?.[2] || 2025);
const {data}=await createNflService().run({action:'simulation',season});
assert.equal(data.teams.length,32);
assert.ok(data.weeks.length && data.weeks.every(w=>w.available),'All weeks must load');
const games=data.weeks.flatMap(w=>w.games);
assert.equal(new Set(games.map(g=>g.id)).size,games.length);
for(const g of games) assert.deepEqual(Object.keys(g).sort(),['away','date','home','id','timeTbd','week']);
assert.ok(data.teams.every(t=>!('stats'in t)&&!('record'in t)&&!('seed'in t)));
const zero=calculateStandings(data.teams,games,{});
assert.ok(zero.every(t=>t.w+t.l+t.t===0));
const results=Object.fromEntries(games.map(g=>[g.id,randomResult()]));
const rows=calculateStandings(data.teams,games,results);
assert.equal(rows.reduce((sum,t)=>sum+t.w,0),games.length);
assert.equal(rows.reduce((sum,t)=>sum+t.l,0),games.length);
assert.equal(rows.reduce((sum,t)=>sum+t.pf,0),rows.reduce((sum,t)=>sum+t.pa,0));
for(const conference of ['AFC','NFC']) {
  const seeds=playoffSeeds(rows,conference);
  assert.equal(seeds.length,7);assert.equal(new Set(seeds.map(t=>t.id)).size,7);
  assert.equal(new Set(seeds.slice(0,4).map(t=>t.division)).size,4);
}
console.log(JSON.stringify({season,teams:data.teams.length,weeks:data.weeks.length,games:games.length,weeksWithByeData:data.weeks.filter(w=>w.byes!==null).length,simulation:'passed'}));
