const {PGlite}=require(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const fs=require('node:fs'),assert=require('node:assert/strict');
(async()=>{
  const db=new PGlite();
  try {
    await db.exec(`create role authenticated;create role anon;create role service_role;create schema auth;
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      grant usage on schema auth to authenticated;
      create table users(id integer primary key,clerk_user_id text);
      insert into users values(1,'00000000-0000-0000-0000-000000000001'),(2,'00000000-0000-0000-0000-000000000002');
      grant select on users to authenticated;`);
    await db.exec(fs.readFileSync('supabase/migrations/20261207140606_add_nfl_season_simulator.sql','utf8'));
    const login=async id=>db.exec(`reset role;set request.jwt.claim.sub='00000000-0000-0000-0000-00000000000${id}';set role authenticated;`);
    const insert=(user,season,id,result="'away',null,null")=>`insert into nfl_simulated_games(user_id,season,game_id,week,outcome,away_score,home_score) values(${user},${season},'${id}',1,${result})`;
    await login(1);
    await db.exec(insert(1,2025,1));
    await db.exec(insert(1,2026,1));
    await assert.rejects(db.exec(insert(1,2025,1)),/unique/);
    await assert.rejects(db.exec(insert(2,2025,2)),/row-level security/);
    for(const result of ["'away',0,7","'tie',3,7","'home',null,7","'home',-1,7","'away',1000,0"])
      await assert.rejects(db.exec(insert(1,2025,2,result)),/check constraint/);
    await db.exec(insert(1,2025,2,"'tie',0,0"));
    await db.exec(insert(1,2025,1,"'home',0,7")+' on conflict(user_id,season,game_id) do nothing');
    assert.equal((await db.query("select outcome from nfl_simulated_games where season=2025 and game_id='1'")).rows[0].outcome,'away');
    await login(2);
    assert.equal((await db.query('select * from nfl_simulated_games')).rows.length,0);
    assert.equal((await db.query("update nfl_simulated_games set outcome='tie' where user_id=1 returning *")).rows.length,0);
    await db.exec(insert(2,2025,1));
    await assert.rejects(db.exec('update nfl_simulated_games set user_id=1'),/row-level security/);
    await login(1);
    await db.exec("delete from nfl_simulated_games where user_id=1 and season=2025 and game_id='1'");
    assert.equal((await db.query('select * from nfl_simulated_games')).rows.length,2);
    await db.exec('delete from nfl_simulated_games where user_id=1 and season=2025');
    assert.equal((await db.query('select * from nfl_simulated_games')).rows.length,1);
    await db.exec('reset role;set role anon');
    await assert.rejects(db.exec('select * from nfl_simulated_games'),/permission denied/);
    await db.exec('reset role;delete from users where id=1');
    assert.deepEqual((await db.query('select distinct user_id from nfl_simulated_games')).rows,[{user_id:2}]);
    console.log('Simulator database passed: RLS, cross-user denial, uniqueness, scores, bulk preservation, scoped resets and account cascade.');
  } finally {await db.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
