/**
 * Live browser recipe. Set NBA_SCOUT_PLAYWRIGHT to the absolute path of
 * playwright/index.mjs when Playwright is installed outside the project.
 */
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {DEFAULT_PROFILE} from '../docs/data.mjs';

const playwright=process.env.NBA_SCOUT_PLAYWRIGHT
  ? pathToFileURL(process.env.NBA_SCOUT_PLAYWRIGHT).href : 'playwright';
const {chromium,devices}=await import(playwright);
const browser=await chromium.launch({executablePath:process.env.NBA_SCOUT_CHROME || undefined,headless:true});
const mobile=await browser.newContext({...devices['iPhone 13'],ignoreHTTPSErrors:false});
const app=await mobile.newPage();
const base=process.env.NBA_SCOUT_URL || 'https://f-duck.github.io/nba-fantasy-scout/';
const critical=[];
app.on('pageerror',error=>critical.push(error.message));

try {
  const response=await app.goto(base,{waitUntil:'domcontentloaded'});
  assert.equal(response.status(),200);
  await app.getByRole('heading',{name:'Tableau de bord',exact:true}).waitFor();
  await app.waitForFunction(()=>/\d.*–.*\d/.test(document.querySelector('.score')?.textContent??''),{},{timeout:180000});
  await app.getByRole('button',{name:'Actualiser',exact:true}).waitFor({timeout:180000});
  const refreshStatus=await app.locator('#status').textContent();
  await app.getByRole('link',{name:'Paramètres',exact:true}).click();
  await app.getByRole('heading',{name:'Paramètres',exact:true}).waitFor();
  assert.equal(await app.locator('[name=league]').inputValue(),DEFAULT_PROFILE.league);
  assert.equal(await app.locator('[name=manager]').inputValue(),DEFAULT_PROFILE.manager);
  assert.equal(await app.locator('[name=sorare]').inputValue(),DEFAULT_PROFILE.sorare);
  const sourceProof=await app.getByRole('heading',{name:'Sources et fraîcheur'}).locator('..').textContent();
  if(process.env.NBA_SCOUT_REQUIRE_OFFICIAL_PDF==='1') assert.match(sourceProof,/[1-9]\d* statuts officiels/);
  await app.locator('[name=overrides]').fill('Victor Wembanyama = 15\nMiles Bridges = 15');
  await app.getByRole('button',{name:'Enregistrer',exact:true}).click();
  await app.waitForFunction(()=>document.querySelector('#status').textContent.includes('enregistrés'));
  await app.getByRole('link',{name:'Sleeper',exact:true}).click();
  await app.getByRole('heading',{name:'Mon effectif',exact:true}).waitFor();
  assert.match(await app.locator('summary').allTextContents().then(x=>x.join(' ')),/28 règles/);
  const sleeper=await app.locator('.score').first().textContent();
  assert.match(sleeper,/\d.*–.*\d/);
  const scoutRows=await app.locator('table').last().locator('tbody tr').count();
  assert(scoutRows>=1);
  const opportunityText=await app.locator('#view').textContent();
  for(const heading of ['Opportunités confirmées','Opportunités anticipées','Opportunités de matchup'])
    assert(opportunityText.includes(heading),`catégorie manquante: ${heading}`);
  assert.match(opportunityText,/Bas \/ central \/ haut fantasy/);
  assert.equal(await app.locator('[name=sort]').inputValue(),'highupside');
  assert.equal(await app.locator('[name=minPotential]').inputValue(),'45');
  assert.match(opportunityText,/Record L5\/L10\/saison/);
  assert.match(opportunityText,/45\+\/50\+\/60\+\/70\+/);
  assert.match(await app.evaluate(()=>getComputedStyle(document.body).backgroundImage),/radial-gradient/);
  assert(await app.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'overflow horizontal de la page');

  await app.getByRole('link',{name:'Recherche',exact:true}).click();
  await app.locator('[name=player0]').fill("Kel'el Ware");
  await app.locator('[name=player1]').fill('Miles Bridges');
  await app.locator('[name=player2]').fill('Jarrett Allen');
  await app.getByRole('button',{name:'Analyser',exact:true}).click();
  await app.locator('.compare article').last().waitFor({timeout:180000});
  const analysed=await app.locator('.compare h2').allTextContents();
  assert.equal(analysed.length,3);
  assert.match(analysed[0],/Ware/);
  assert.match(await app.locator('.compare').textContent(),/Dix dernières performances observées/);
  await app.locator('[data-watch]').first().click();

  await app.getByRole('link',{name:'Sorare',exact:true}).click();
  await app.getByRole('heading',{name:'Sorare NBA',exact:true}).waitFor();
  const inventory=await app.locator('article').first().textContent();
  assert.match(inventory,/\d{3,4} cartes/);
  assert.match(await app.locator('#view').textContent(),/shrinkage exploratoire de 25 %/);
  if(process.env.NBA_SCOUT_WINDOW_START && process.env.NBA_SCOUT_WINDOW_END) {
    await app.locator('[name=manualCompetition]').fill('Divination · simulation');
    await app.locator('[name=manualWeek]').fill('124');
    await app.locator('[name=start]').fill(process.env.NBA_SCOUT_WINDOW_START);
    await app.locator('[name=end]').fill(process.env.NBA_SCOUT_WINDOW_END);
    await app.locator('[name=favourites]').fill('Victor Wembanyama, Luka Dončić');
    await app.locator('[name=required]').fill('Victor Wembanyama, Miles Bridges');
    await app.getByRole('button',{name:'Optimiser',exact:true}).click();
    await app.waitForFunction(()=>/simulés|Aucune composition|Vérifiez/.test(document.querySelector('#status').textContent),{},{timeout:90000});
    const result=await app.locator('#status').textContent();
    const lineups=await app.locator('.grid article').allTextContents();
    console.log(JSON.stringify({sorareSimulation:result,lineups:await app.locator('.score').allTextContents(),
      firstLineup:lineups[0]?.replace(/\s+/g,' '),requiredField:await app.locator('[name=required]').inputValue()}));
    assert.match(result,/4 objectifs simulés/);
    for (const lineup of lineups) {
      assert.match(lineup,/Wembanyama/);
      assert.match(lineup,/Miles Bridges/);
      assert.match(lineup,/Divination 15 %/);
    }
  }

  await app.evaluate(()=>navigator.serviceWorker.ready);
  await app.reload({waitUntil:'networkidle'});
  await app.waitForFunction(()=>!!navigator.serviceWorker.controller);
  await mobile.setOffline(true);
  await app.reload({waitUntil:'domcontentloaded'});
  await app.getByRole('heading',{name:'Sorare NBA',exact:true}).waitFor();
  assert.match(await app.locator('article').first().textContent(),/\d{3,4} cartes/);
  await app.getByRole('link',{name:'Paramètres',exact:true}).click();
  await app.getByRole('heading',{name:'Paramètres',exact:true}).waitFor();
  assert.match(await app.locator('[name=overrides]').inputValue(),/milesbridges = 15/);
  assert.deepEqual(critical,[]);
  const desktop=await browser.newPage({viewport:{width:1440,height:900}});
  await desktop.goto(base+'#sorare',{waitUntil:'domcontentloaded'});
  await desktop.getByRole('heading',{name:'Sorare NBA',exact:true}).waitFor();
  await desktop.getByRole('button',{name:'Actualiser',exact:true}).waitFor({timeout:180000});
  assert.match(await desktop.locator('article').first().textContent(),/\d{3,4} cartes/);
  await desktop.getByRole('link',{name:'Sleeper',exact:true}).click();
  await desktop.getByRole('heading',{name:'Mon effectif',exact:true}).waitFor();
  assert(await desktop.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'overflow horizontal desktop');
  console.log(JSON.stringify({refreshStatus,sleeper,scoutRows,opportunityCategories:true,analysed,inventory:inventory.trim(),offline:true,
    officialPDF:sourceProof.match(/\d+ statuts officiels/)?.[0]??null,desktop:true,autoLoaded:true,customSettingsPreserved:true,
    viewport:await app.evaluate(()=>innerWidth),noPageErrors:true}));
} finally {
  await browser.close();
}
