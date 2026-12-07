const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const fs=require('node:fs'),assert=require('node:assert/strict');
const fixtures=JSON.parse(fs.readFileSync('node_modules/.cache/nfl/live-results.json','utf8'));
const header=fs.readFileSync('script.js','utf8').match(/const CENTRALIS_HEADER_MARKUP = `([\s\S]*?)`;/)[1];
const base=process.env.CENTRALIS_BASE_URL||'http://127.0.0.1:4173';

(async()=>{
  const {simulationTeams}=await import('../supabase/functions/nfl-api/service.mjs');
  const teams=simulationTeams(fixtures.teams.data.conferences);
  const weeks=[1,2].map(week=>({type:2,week,label:`Week ${week}`,start:`2025-09-${week===1?'04':'11'}T00:00:00Z`,end:`2025-09-${week===1?'10':'17'}T23:59:59Z`,byes:[],available:true,games:[]}));
  weeks[0].games=[{id:'101',week:1,date:'2025-09-07T17:00:00Z',away:'2',home:'19'}, {id:'102',week:1,date:'2025-09-07T17:00:00Z',away:'17',home:'20'}, {id:'103',week:1,date:'2025-09-07T17:00:00Z',away:'21',home:'6'}];
  weeks[1].games=[{id:'104',week:2,date:'2025-09-14T17:00:00Z',away:'2',home:'17'}];
  const calendar={year:2025,weeks,periods:[{type:2,label:'Regular Season',weeks}]};
  const mock=`document.querySelector('.site-header').innerHTML=${JSON.stringify(header)};
    document.querySelector('.app-shell').hidden=false;
    window.centralisCurrentAppUser={id:42};window.centralisGetCurrentAppUser=async()=>window.centralisCurrentAppUser;
    window.centralisSupabase={functions:{invoke:async(_,{body})=>{const r=await fetch('/nfl-test-api',{method:'POST',body:JSON.stringify(body)});return r.ok?{data:await r.json()}:{error:{context:r}};}},
      from(table){if(table!=='nfl_simulated_games')throw Error('Unexpected write/read: '+table);
        let mode='read',payload,options={},filters=[];
        const q={select(){return q},eq(k,v){filters.push(row=>row[k]===v);return q},in(k,values){filters.push(row=>values.includes(row[k]));return q},
        upsert(p,o){mode='save';payload=p;options=o;return q},delete(){mode='delete';return q},
        then(resolve){let rows=JSON.parse(localStorage.getItem('sim-results')||'[]'),data=[];
          if(window.failSave&&mode!=='read')return Promise.resolve({data:null,error:{message:'Save failed'}}).then(resolve);
          if(window.failRead&&mode==='read')return Promise.resolve({data:null,error:{message:'Read failed'}}).then(resolve);
          if(mode==='save'){for(const row of payload){const index=rows.findIndex(r=>r.user_id===row.user_id&&r.season===row.season&&r.game_id===row.game_id);if(index>=0&&options.ignoreDuplicates)continue;if(index>=0)rows[index]=row;else rows.push(row);data.push(row);}}
          else if(mode==='delete'){data=rows.filter(r=>filters.every(f=>f(r)));rows=rows.filter(r=>!filters.every(f=>f(r)));}
          else data=rows.filter(r=>filters.every(f=>f(r)));
          localStorage.setItem('sim-results',JSON.stringify(rows));return Promise.resolve({data,error:null}).then(resolve);
        }};return q;}};`;
  const browser=await chromium.launch({headless:true,channel:'chrome'});
  try {
    const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    let missing=false;
    await context.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.pathname==='/script.js')return route.fulfill({contentType:'text/javascript',body:mock});
      if(url.pathname==='/supabase-config.js')return route.fulfill({contentType:'text/javascript',body:''});
      if(url.pathname==='/nfl-test-api'){
        const b=route.request().postDataJSON();
        if(b.action==='bootstrap')return route.fulfill({json:{data:{seasons:[2025,2024],calendar},fetchedAt:new Date().toISOString()}});
        if(b.action==='calendar')return route.fulfill({json:{data:{...calendar,year:b.season},fetchedAt:new Date().toISOString()}});
        if(b.action==='simulation')return route.fulfill({json:{data:{season:b.season,teams,weeks:weeks.map(w=>missing&&w.week===2?{...w,available:false,games:[]}:w)},fetchedAt:new Date().toISOString()}});
        throw Error('Simulator must not request real game results: '+b.action);
      }
      if(url.origin!==base)return route.fulfill({status:200,body:''});
      return route.continue();
    });
    const ready=()=>page.waitForFunction(()=>document.querySelector('#nfl-content')?.getAttribute('aria-busy')==='false');
    const game=id=>page.locator(`[data-sim-game="${id}"]`);
    const action=(name,scope=page)=>scope.locator(`[data-sim-action="${name}"]`);
    const results=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('sim-results')||'[]'));
    const saved=()=>page.locator('[data-sim-status]').getByText(/saved\.|cleared\.|reset\.|simulated\./).waitFor();
    await page.goto(base+'/nfl.html?section=simulator&season=2025&type=2&week=1');await ready();
    assert.equal(await page.locator('.nfl-sim-divisions table').count(),4);
    assert.equal(await page.locator('[data-sim-game]').count(),2,'AFC includes interconference games');
    assert.equal(await game(101).locator('input').first().inputValue(),'');
    assert.equal(await page.locator('#nfl-week option').count(),2,'Regular-season weeks only');
    await action('away',game(101)).click();await saved();
    assert.equal((await results())[0].away_score,null,'Winner selection does not invent scores');
    assert.equal(await page.locator('[data-sim-team="2"] td').nth(1).textContent(),'1');
    await game(101).locator('[name="away_score"]').fill('7');await game(101).locator('[name="home_score"]').fill('14');
    await game(101).getByRole('button',{name:'Save scores',exact:true}).click();
    await game(101).getByText(/scores do not match/).waitFor();
    assert.equal((await results())[0].away_score,null);
    await game(101).locator('[name="away_score"]').fill('21');await game(101).getByRole('button',{name:'Save scores',exact:true}).click();await saved();
    const scored=(await results())[0];assert.equal(scored.away_score,21);assert.equal(scored.home_score,14);
    await action('NFC').click();
    assert.equal(await page.locator('[data-sim-game]').count(),2);
    assert.equal(await game(101).locator('[name="away_score"]').inputValue(),'21','Interconference result is shared');
    await action('scores',game(101)).click();await saved();
    assert.equal((await results())[0].outcome,'away');assert.ok((await results())[0].away_score>(await results())[0].home_score);
    await action('picture').click();assert.equal(await page.locator('.nfl-sim-seeds li').count(),7);
    await page.getByText('Division leader · First-round bye',{exact:true}).waitFor();
    await action('divisions').click();
    await page.evaluate(()=>window.failSave=true);
    await action('home',game(101)).click();await page.getByText(/Simulation could not be saved/).waitFor();
    assert.equal((await results())[0].outcome,'away');
    await page.evaluate(()=>window.failSave=false);
    const beforeBulk=(await results())[0];
    await action('random-week').click();await saved();
    assert.equal((await results()).length,3,'Bulk week applies to both conferences');
    assert.deepEqual((await results()).find(r=>r.game_id==='101'),beforeBulk,'Existing result preserved');
    await page.locator('#nfl-next').click();await ready();
    assert.equal(await page.locator('#nfl-week').inputValue(),'2:2');
    await action('random-season').click();await saved();assert.equal((await results()).length,4);
    await page.reload();await ready();assert.equal((await results()).length,4);
    page.once('dialog',dialog=>dialog.dismiss());await action('reset-season').click();assert.equal((await results()).length,4);
    page.once('dialog',dialog=>dialog.accept());await action('reset-week').click();await saved();assert.equal((await results()).length,3);
    await page.locator('#nfl-season').selectOption('2024');await ready();
    assert.equal(await page.locator('[data-sim-team="19"] td').nth(1).textContent(),'0','Seasons are independent');
    await action('random-season').click();await saved();assert.equal((await results()).length,7);
    page.once('dialog',dialog=>dialog.accept());await action('reset-season').click();await saved();assert.equal((await results()).length,3,'Reset is scoped to selected season');
    await page.locator('#nfl-season').selectOption('2025');await ready();
    await page.locator('#nfl-week').selectOption('2:1');await ready();
    await action('tie',game(101)).click();await saved();
    await action('scores',game(101)).click();await saved();
    const tie=(await results()).find(r=>r.game_id==='101');assert.equal(tie.away_score,tie.home_score);
    await action('clear',game(101)).click();await saved();assert.equal((await results()).length,2);
    await game(101).locator('[name="away_score"]').fill('0');await game(101).getByRole('button',{name:'Save scores',exact:true}).click();
    await game(101).getByText(/Enter both scores/).waitFor();
    await action('random-week').click();await saved();assert.equal((await results()).length,2,'Bulk preserves unsaved score drafts');
    await game(101).locator('[name="home_score"]').fill('0');await game(101).getByRole('button',{name:'Save scores',exact:true}).click();await saved();
    assert.equal((await results()).find(r=>r.game_id==='101').outcome,'tie');
    for(const width of [390,760,1440]) {
      await page.setViewportSize({width,height:1000});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`No page overflow at ${width}px`);
    }
    fs.mkdirSync('node_modules/.cache/nfl/screenshots',{recursive:true});
    await page.locator('#nfl-content').evaluate(el=>el.scrollTop=0);
    await page.screenshot({path:'node_modules/.cache/nfl/screenshots/simulator-desktop.png'});
    await game(101).scrollIntoViewIfNeeded();
    await page.screenshot({path:'node_modules/.cache/nfl/screenshots/simulator-games.png'});
    await page.setViewportSize({width:390,height:1000});
    await game(101).scrollIntoViewIfNeeded();
    await page.screenshot({path:'node_modules/.cache/nfl/screenshots/simulator-mobile.png'});
    missing=true;await page.locator('#nfl-refresh').click();await ready();
    assert.equal(await action('random-season').isDisabled(),true);
    await page.getByText(/Some weeks could not load/).waitFor();
    await page.evaluate(()=>window.failRead=true);await page.locator('#nfl-refresh').click();await ready();
    await page.getByText('Simulated results could not load. Try Refresh.').waitFor();
    assert.equal(await page.locator('[data-sim-action="random-season"]').count(),0,'Failed result load never exposes a blank editable simulation');
    missing=false;
    await page.evaluate(()=>{
      window.failRead=false;
      window.centralisCurrentAppUser={id:43};
      window.dispatchEvent(new CustomEvent('centralis:current-user-changed',{detail:{user:{id:43}}}));
    });
    await ready();
    assert.equal(await game(101).locator('[name="away_score"]').inputValue(),'','Switching accounts clears the previous user’s results');
    assert.equal(await page.locator('[data-sim-team="19"] td').nth(1).textContent(),'0');
    await action('random',game(101)).click();await saved();
    assert.equal((await results()).filter(r=>r.user_id===43).length,1);
    assert.equal((await results()).filter(r=>r.user_id===42).length,3);
    assert.deepEqual(errors,[]);
    console.log('Simulator browser passed: navigation, all divisions, interconference sync, scores, validation, persistence, bulk preservation, resets, seasons, errors and responsive widths.');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
