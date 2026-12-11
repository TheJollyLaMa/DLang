const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const path = require('node:path');
const { createServer } = require('../index');
const { openTool } = require('./learning-tools.cjs');
const START = Date.parse('2026-11-02T05:00:00Z');
const ADDRESS = '0x'+'1'.repeat(40);
const config = {id:'browser-fixture',timezone:'America/New_York',enrollmentCutoff:new Date(START).toISOString(),dayStarts:Array.from({length:8},(_,i)=>new Date(START+i*86400000).toISOString()),conceptPolicy:'recurring-12',level:1};
async function setup(t,{width=1280,reducedMotion='no-preference',scheduled=false,eligible=true,microphone=false}={}) {
  let rosterCalls=0;
  const server=createServer({fetchRoster:async()=>{rosterCalls++;return {contributors:[{github:'fixture',walletAddress:eligible?ADDRESS:'0x'+'9'.repeat(40)}]};}});
  server.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const base=`http://127.0.0.1:${server.address().port}`;
  const browser=await chromium.launch({headless:true,args:microphone?['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']:[]});
  t.after(async()=>{await browser.close();await new Promise(r=>server.close(r));});
  const context=await browser.newContext({viewport:{width,height:1000},reducedMotion,hasTouch:width===375});
  if(microphone)await context.grantPermissions(['microphone'],{origin:base});
  const external=[],errors=[];
  await context.route('**/*',route=>{
    if(route.request().url().startsWith(base+'/'))return route.continue();
    external.push(route.request().url());return route.abort();
  });
  if(scheduled)await context.route('**/dlang/round.json',route=>route.fulfill({json:config}));
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.clock.install({time:new Date(START-60000)});
  await page.addInitScript(address=>{
    window.__walletRequests=[];
    const provider={request:async({method})=>{
      window.__walletRequests.push(method);
      // Like MetaMask: eth_accounts is silent and only lists accounts this site was already granted.
      if(method==='eth_requestAccounts'){sessionStorage.setItem('fixture-wallet-granted','1');return[address];}
      if(method==='eth_accounts')return sessionStorage.getItem('fixture-wallet-granted')?[address]:[];
      if(method==='eth_chainId')return'0x2105';
      throw Error('Forbidden wallet operation: '+method);
    },on(){},removeListener(){}};
    window.ethers={BrowserProvider:class{constructor(provider){this.provider=provider;}}};
    window.addEventListener('eip6963:requestProvider',()=>window.dispatchEvent(new CustomEvent('eip6963:announceProvider',{detail:{info:{uuid:'fixture',name:'Offline fixture',rdns:'org.example.fixture',icon:'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>'},provider}})));
  },ADDRESS);
  await page.goto(base+'/dlang.html');
  await openTool(page,'week');
  await page.locator('#study-scene [data-target]').first().waitFor();
  await page.locator('decent-header wallet-connect #connect').waitFor();
  return{page,context,base,external,errors,rosterCalls:()=>rosterCalls};
}
async function screenshot(page,name){
  if(process.env.DLANG_EVIDENCE_DIR) await page.screenshot({path:path.join(process.env.DLANG_EVIDENCE_DIR,name),fullPage:true});
}
for(const width of [1280,375])test(`${width}px three-a-day practice: audible touch, persistence, real stats, daily cap and full library`,async t=>{
  const {page,errors}=await setup(t,{width,reducedMotion:'reduce'});
  await openTool(page,'practice');
  await page.clock.setSystemTime(new Date(2026,0,1,12));
  await page.evaluate(()=>{
    window.__spoken=[];
    window.SpeechSynthesisUtterance=class{constructor(text){this.text=text;}};
    Object.defineProperty(window,'speechSynthesis',{value:{cancel(){},getVoices:()=>[{lang:'hi-IN',name:'Hindi fixture'}],speak:u=>window.__spoken.push(u.text)}});
  });
  assert.equal(await page.locator('#practice-scene [data-target]').count(),0);
  await page.selectOption('#practice-language','hi');await page.click('#practice-start');
  await page.locator('#practice-scene [data-target]').first().click();
  await page.waitForFunction(()=>window.__spoken.length===1);
  await page.click('#practice-word');
  await page.waitForFunction(()=>window.__spoken.length===2);
  assert.match(await page.locator('#audio-status').textContent(),/device synthesis/);
  assert.equal(await page.evaluate(()=>window.__spoken.length),2);
  await page.click('#practice-remembered');
  const before=await page.evaluate(()=>JSON.parse(localStorage.getItem('dlang-practice-active-v1')));
  await page.reload();await openTool(page,'practice');await page.locator('#practice-scene [data-target]').first().waitFor();
  const after=await page.evaluate(()=>JSON.parse(localStorage.getItem('dlang-practice-active-v1')));
  assert.equal(after.deadline,before.deadline);assert.deepEqual(after.outcomes,before.outcomes);
  await page.click('#practice-finish');
  assert.equal(await page.locator('#practice-scene [data-target]').count(),0,'completed targets cannot access a stale session');
  for(let session=1;session<3;session++){
    await page.click('#practice-start');await page.clock.runFor(120001);
    await page.waitForFunction(()=>!localStorage.getItem('dlang-practice-active-v1'));
  }
  assert.match(await page.locator('#practice-summary').textContent(),/3 of 3.*3 completed/);
  assert.equal(await page.locator('#practice-start').isDisabled(),true);
  await page.click('#history-open');
  assert.match(await page.locator('#personal-stats').textContent(),/3 \/ 3Sessions today1Practice days1Objects touched/);
  await page.keyboard.press('Escape');
  await openTool(page,'library');
  await page.fill('#library-day','365');await page.locator('#library-day').dispatchEvent('change');
  await page.selectOption('#library-slot','2');
  assert.equal(await page.locator('#library-preview [data-target^="y1094-"]').count(),12);
  await page.locator('#library-preview [data-target]').first().click();assert.equal(await page.locator('#library-word').isDisabled(),false);
  await page.fill('#library-day','366');await page.locator('#library-day').dispatchEvent('change');
  assert.match(await page.locator('#dlang-status').textContent(),/1 to 365/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
  await screenshot(page,`dlang-year-${width}.png`);
  assert.deepEqual(errors,[]);
});
test('ENS artwork resolves against connected wallet; local artwork and profile stay wallet-scoped',async t=>{
  const {page,context,errors}=await setup(t);
  await context.route('https://artwork.example/**',route=>route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><circle cx="20" cy="20" r="20" fill="green"/></svg>'}));
  const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
  await page.evaluate(({png,address})=>{
    window.ethers.FetchRequest=class{};
    window.ethers.JsonRpcProvider=class{
      async lookupAddress(){return'observer.eth';}async resolveName(){return address;}
      async getResolver(){return{getAvatar:async()=>'https://artwork.example/avatar.svg',getText:async()=>'https://artwork.example/banner.svg'};}destroy(){}
    };
  },{png,address:ADDRESS});
  await page.locator('decent-header wallet-connect #connect').click();
  await page.waitForFunction(()=>document.getElementById('identity-status').textContent && !document.getElementById('identity-status').textContent.includes('Resolving'));
  assert.match(await page.locator('#identity-status').textContent(),/ENS artwork loaded/);
  await page.click('#history-open');
  assert.equal(await page.locator('#identity-banner').isVisible(),true);
  assert.match(await page.locator('#identity-links').textContent(),/observer.eth.*forward-resolved/);
  await page.fill('#identity-name','Connected observer');await page.locator('#identity-form button:not([type])').click();
  assert.equal(await page.evaluate(address=>JSON.parse(localStorage.getItem('dlang-personal-profile-v1:'+address.toLowerCase())).displayName,ADDRESS),'Connected observer');
  assert.equal(await page.evaluate(()=>localStorage.getItem('dlang-personal-profile-v1')),null);
  assert.deepEqual(errors,[]);
});
test('voice microphone is explicit, draft survives reload, unconfigured hosted publication is refused, delete remains local',async t=>{
  const {page,external,errors}=await setup(t,{microphone:true});
  const openVoiceStudio=async()=>{
    // The static button can be visible before mountAudio hydrates it after reload.
    await page.locator('#voice-language option[value="fr"]').waitFor({state:'attached'});
    await page.click('#voice-open');
    await page.locator('#voice-dialog[open]').waitFor({state:'visible'});
    await page.selectOption('#voice-language','fr');
  };
  await openTool(page,'practice');
  await openVoiceStudio();
  assert.equal(await page.locator('#voice-publish').isDisabled(),true);
  await page.click('#voice-record');
  await page.waitForFunction(()=>document.getElementById('voice-record').textContent==='Stop recording');
  await page.waitForTimeout(800);await page.clock.runFor(1000);
  await page.click('#voice-record');
  await page.waitForFunction(()=>!document.getElementById('voice-preview').disabled);
  assert.deepEqual(external,[],'recording does not upload');
  await page.reload();await openTool(page,'practice');await openVoiceStudio();
  await page.waitForFunction(()=>!document.getElementById('voice-preview').disabled);
  await page.click('#voice-publish');assert.match(await page.locator('#voice-status').textContent(),/public speaker credit/);
  await page.fill('#voice-speaker','Test speaker');await page.click('#voice-publish');
  await page.waitForFunction(()=>document.getElementById('voice-status').textContent.includes('Publish incomplete'));
  assert.match(await page.locator('#voice-status').textContent(),/Shared WORD persistence.*No upload started/);
  assert.equal(await page.locator('#voice-submission a').count(),0);
  await page.click('#voice-delete');await page.waitForFunction(()=>document.getElementById('voice-preview').disabled);
  await page.keyboard.press('Escape');
  assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
});
test('three-a-day local midnight caps the deadline; another tab cannot fork or silently continue a finished session',async t=>{
  const {page,context,base,errors}=await setup(t);
  await openTool(page,'practice');
  const late=new Date(2026,0,1,23,59,30);await page.clock.setSystemTime(late);
  await page.clock.pauseAt(new Date(late.getTime()+1000));
  const peer=await context.newPage();
  await peer.goto(base+'/dlang.html');await openTool(peer,'practice');
  await peer.waitForFunction(()=>document.getElementById('practice-summary').textContent.includes('0 of 3 sessions'));
  await peer.evaluate(()=>{
    window.__crossTabStatus=[];
    const status=document.getElementById('dlang-status');
    new MutationObserver(records=>{
      for(const record of records)for(const node of record.addedNodes)window.__crossTabStatus.push(node.textContent);
    }).observe(status,{childList:true});
  });
  await page.click('#practice-start');
  const attempt=await page.evaluate(()=>JSON.parse(localStorage.getItem('dlang-practice-active-v1')));
  assert.equal(attempt.deadline,new Date(2026,0,2).getTime());
  assert.ok(attempt.deadline-attempt.started>25000 && attempt.deadline-attempt.started<=30000);
  // Use Playwright's locator polling: this context's animation clock is paused.
  await peer.locator('#practice-start:disabled').waitFor({state:'attached'});
  // Narration initialization can replace this shared live region after the warning.
  assert.ok(await peer.evaluate(()=>window.__crossTabStatus.some(message=>message.includes('another tab'))));
  assert.equal(await peer.locator('#practice-start').isDisabled(),true);
  assert.equal(await peer.locator('#practice-scene [data-target]').count(),0);
  await peer.reload();await openTool(peer,'practice');await peer.locator('#practice-scene [data-target]').first().waitFor();
  // Both resumed tabs must cross midnight before either completion timer fires.
  await page.clock.setSystemTime(new Date(attempt.deadline));
  await page.clock.runFor(501);
  await page.waitForFunction(()=>!localStorage.getItem('dlang-practice-active-v1'));
  await peer.waitForFunction(()=>!document.querySelector('#practice-scene [data-target]'));
  const state=await page.evaluate(()=>JSON.parse(localStorage.getItem('dlang-practice-v1')));
  assert.equal(state.attempts.length,1);assert.equal(state.attempts[0].day,'2026-01-01');
  assert.equal(state.attempts[0].at,attempt.deadline-1);
  assert.match(await page.locator('#practice-summary').textContent(),/0 of 3 sessions today/);
  assert.deepEqual(errors,[]);
});
test('IPFS personal Kubo check, explicit public backup with exact-byte gateway verification, active/overwrite restore refusal',async t=>{
  const {page,context,base,errors}=await setup(t);
  await openTool(page,'practice');
  const cid='bafy'+'a'.repeat(52);let backup,uploads=0;
  await context.route(base+'/kubo/api/v0/version',route=>route.fulfill({json:{Version:'0.33-fixture'}}));
  await context.route(base+'/kubo/api/v0/add?**',async route=>{
    uploads++;backup=route.request().postDataBuffer().toString().match(/\r\n\r\n([\s\S]*?)\r\n--/)[1];
    await route.fulfill({json:{Hash:cid}});
  });
  await context.route(base+'/kubo/api/v0/cat?**',route=>route.fulfill({body:backup,contentType:'application/json'}));
  await page.click('#storage-open');await page.selectOption('#storage-provider','local');
  await page.fill('#storage-api',base+'/kubo');await page.fill('#storage-gateway','https://gateway.example/ipfs');
  await page.locator('#storage-form button[type=submit],#storage-form button:not([type])').click();
  await page.waitForFunction(()=>document.getElementById('storage-status').textContent.includes('reachable'));
  assert.equal(uploads,0);
  await page.click('#storage-backup');
  await page.waitForFunction(()=>document.getElementById('storage-status').textContent.includes('Verified public backup'));
  assert.equal(uploads,1);assert.deepEqual(Object.keys(JSON.parse(backup)),['version','practice']);
  await page.click('#storage-restore');await page.waitForFunction(()=>document.getElementById('storage-status').textContent.includes('Practice restored'));
  await page.keyboard.press('Escape');await page.click('#practice-start');await page.click('#storage-open');
  await page.click('#storage-restore');assert.match(await page.locator('#storage-status').textContent(),/Finish your active practice/);
  await page.keyboard.press('Escape');await page.click('#practice-finish');await page.click('#storage-open');
  await page.click('#storage-restore');
  await page.waitForFunction(()=>document.getElementById('storage-status').textContent.includes('different practice records'));
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('dlang-practice-v1')).attempts.length),1);
  await context.route(base+'/kubo/api/v0/cat?**',route=>route.fulfill({body:'wrong bytes'}));
  await page.click('#storage-backup');await page.waitForFunction(()=>document.getElementById('storage-status').textContent.includes('do not match'));
  assert.deepEqual(errors,[]);
});
test('denied microphone reports failure without draft, upload or persistent microphone access',async t=>{
  const {page,errors}=await setup(t);
  await openTool(page,'practice');
  await page.evaluate(()=>Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:async()=>{throw new DOMException('Permission denied','NotAllowedError');}}}));
  await page.click('#voice-open');await page.click('#voice-record');
  await page.waitForFunction(()=>document.getElementById('voice-status').textContent.includes('Permission denied'));
  assert.equal(await page.locator('#voice-record').isDisabled(),false);assert.equal(await page.locator('#voice-publish').isDisabled(),true);
  assert.deepEqual(errors,[]);
});
test('default receiving preview: 7 scenes, desktop keyboard, five labels, fresh exemplar, About and both ankhs',async t=>{
  const{page,external,errors,rosterCalls}=await setup(t);
  assert.equal(rosterCalls(),0);assert.deepEqual(await page.evaluate(()=>window.__walletRequests),[]);
  assert.match(await page.locator('#schedule').textContent(),/America\/New_York.*2026-11-16T14:00:00/);
  assert.match(await page.locator('#countdown').textContent(),/Get Ready/);
  assert.equal(await page.locator('#enroll').isDisabled(),true);
  assert.equal(await page.locator('#study-labels strong[lang]').count(),5);
  assert.deepEqual(await page.locator('#study-labels strong[lang]').evaluateAll(nodes=>nodes.map(n=>n.lang)),['en','es','fr','hi','zh-Hans']);
  const bounds=[];
  for(let i=0;i<7;i++){
    await page.selectOption('#scene-select',String(i));
    assert.equal(await page.locator('#study-scene [data-target]').count(),12);
    bounds.push(await page.locator('#study-scene [data-target]').evaluateAll(nodes=>nodes.map(n=>{
      const b=n.getBBox(),hit=n.querySelector('.hitbox');return{w:b.width,h:b.height,expectedW:+hit.getAttribute('width'),expectedH:+hit.getAttribute('height')};
    })));
    await screenshot(page,`dlang-scene-${i+1}-desktop.png`);
  }
  assert.ok(bounds.flat().every(b=>b.w<=b.expectedW+5&&b.h<=b.expectedH+5),'drawn target bounds fit hitboxes');
  await page.selectOption('#scene-select','0');
  await page.locator('#study-scene [data-target="d1-bicycle"]').focus();await page.keyboard.press('Enter');
  assert.match(await page.locator('#study-labels').textContent(),/bicycle.*bicicleta.*vélo/);
  await page.click('#recognition');
  assert.equal(await page.locator('#scene-select').inputValue(),'1');
  assert.equal(await page.locator('#study-labels [lang]').count(),0);
  await page.locator('#study-scene [data-target="d2-chair"]').click();
  assert.match(await page.locator('#recognition-status').textContent(),/Not this object/);
  await page.locator('#study-scene [data-target="d2-bicycle"]').click();
  assert.match(await page.locator('#recognition-status').textContent(),/different exemplar/);
  await page.selectOption('#language','other');assert.match(await page.locator('#dlang-status').textContent(),/Unsupported/);
  await page.locator('decent-header app-title button').click();
  assert.match(await page.locator('decent-header').textContent()||'',/^/);
  const about=page.locator('#about-dialog');
  await about.waitFor({state:'visible'});
  assert.match(await about.textContent(),/Supporter token.*future\/planned/);
  assert.equal(await about.locator('details, summary, select').count(),0);
  await page.keyboard.press('Escape');
  await page.locator('decent-header ankh-menu[side="left"] summary').click();
  await page.locator('decent-header ankh-menu[side="left"] button[data-item="admin"]').click();
  assert.equal(await page.locator('#admin-dialog').evaluate(n=>n.open),true);
  await page.keyboard.press('Escape');
  await page.locator('decent-header ankh-menu[side="right"] summary').click();
  await page.locator('decent-header ankh-menu[side="right"] button[data-item="profile"]').click();
  assert.equal(await page.locator('#history-dialog').evaluate(n=>n.open),true);
  await page.keyboard.press('Escape');
  // Right ankh: public community calendar falls back to the reviewed file when no host calendar runs.
  await page.locator('decent-header ankh-menu[side="right"] summary').click();
  await page.locator('decent-header ankh-menu[side="right"] button[data-item="calendar"]').click();
  await page.locator('#calendar-dialog[open] .dcal-agenda-item').first().waitFor();
  assert.match(await page.locator('#dcal-public-agenda').textContent(),/Voice week/i);
  assert.match(await page.locator('#dcal-public-status').textContent(),/published calendar file/);
  await page.keyboard.press('Escape');
  // Left ankh: the admin DCal is view-only until a calendar admin wallet connects.
  await page.locator('decent-header ankh-menu[side="left"] summary').click();
  await page.locator('decent-header ankh-menu[side="left"] button[data-item="admin-calendar"]').click();
  await page.locator('#calendar-admin-dialog[open]').waitFor();
  await page.waitForFunction(()=>/View only/.test(document.getElementById('dcal-admin-gate').textContent));
  assert.equal(await page.locator('#dcal-publish').isDisabled(),true);
  await page.keyboard.press('Escape');
  assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
});
test('375px touch pilot fixture: explicit whitelist, language lock, Go, reload, boundary, story, history, reduced FinishLine',async t=>{
  const{page,external,errors,rosterCalls}=await setup(t,{width:375,reducedMotion:'reduce',scheduled:true});
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
  assert.equal(overflow,0,'no horizontal page overflow at 375px');
  await page.locator('#study details summary').click();
  const listSizes=await page.locator('#study-objects button').evaluateAll(nodes=>nodes.map(n=>({w:n.getBoundingClientRect().width,h:n.getBoundingClientRect().height})));
  assert.ok(listSizes.every(b=>b.w>=44&&b.h>=44),'12 larger touch alternatives meet 44px');
  await page.locator('#study-objects button').first().tap();
  await page.locator('#study-zoom').tap();
  assert.equal(await page.locator('#study-zoom').getAttribute('aria-pressed'),'true');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0,'magnified canvas scrolls inside viewport');
  await page.locator('#study-zoom').tap();
  await screenshot(page,'dlang-mobile-375-study.png');
  assert.equal(rosterCalls(),0);
  await page.keyboard.press('Escape');
  await page.locator('decent-header wallet-connect #connect').tap();
  await page.waitForFunction(()=>document.getElementById('wallet-state').textContent.includes('Wallet connected'));
  await openTool(page,'week');
  assert.equal(rosterCalls(),0,'connect is not automatic registry authorization');
  await page.locator('#check-pilot').tap();await page.waitForFunction(()=>document.getElementById('pilot-status').textContent.includes('reviewed DLang pilot snapshot'));
  assert.equal(rosterCalls(),1);
  await page.selectOption('#language','fr');
  await page.locator('#enroll').tap();
  assert.match(await page.locator('#enrollment').textContent(),/Français locked/);
  assert.equal(await page.locator('#language').isDisabled(),true);
  await page.locator('#week-tab').tap();assert.equal(await page.locator('#go').isDisabled(),true);
  await page.clock.runFor(60000);
  await page.locator('#go').tap();
  assert.match(await page.locator('#timer').textContent(),/120s/);
  await page.locator('#attempt details summary').tap();
  await page.locator('#daily-objects button').first().tap();
  await page.locator('#answer').fill('la chaise');
  await page.locator('#answer-form button').tap();
  assert.match(await page.locator('#daily-state').textContent(),/1\/12/);
  const before=await page.evaluate(()=>JSON.parse(localStorage.getItem('dlang-local-preview-v1:browser-fixture')).attempts[0]);
  await page.reload();await openTool(page,'week');await page.locator('#study-scene [data-target]').first().waitFor();await page.locator('#week-tab').tap();
  const after=await page.evaluate(()=>JSON.parse(localStorage.getItem('dlang-local-preview-v1:browser-fixture')).attempts[0]);
  assert.equal(before.deadline,after.deadline);assert.equal(after.correct.length,1);
  assert.equal(await page.locator('#go').isDisabled(),true);
  await page.clock.runFor(120001);
  await page.locator('#finishline').waitFor({state:'visible'});
  assert.match(await page.locator('#finish-result').textContent(),/Today 1\/12/);
  assert.equal(await page.locator('#finishline').evaluate(n=>getComputedStyle(n).animationName),'none');
  await page.fill('#story','The bird waited while the café opened.');
  await page.locator('#save-story').tap();assert.match(await page.locator('#dlang-status').textContent(),/never graded/);
  await screenshot(page,'dlang-mobile-375-finish-reduced.png');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
  await page.locator('#history-open').tap();
  assert.match(await page.locator('#history').textContent(),/1\/84.*The bird/s);
  // Reload silently restores the remembered wallet (eth_accounts, no prompt) and never re-requests authority.
  assert.deepEqual(await page.evaluate(()=>window.__walletRequests),['eth_accounts','eth_chainId']);
  assert.match(await page.locator('#wallet-state').textContent(),/Wallet connected/);
  assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
});
test('confirmed pilot Sunday cutoff is visible, timer is capped and Get Ready retains previous FinishLine',async t=>{
  const{page,errors,external}=await setup(t);
  await page.evaluate(()=>{
    const round='dlang-pilot-preview-v1:2026-11-16';
    localStorage.setItem(`dlang-local-preview-v1:${round}`,JSON.stringify({version:1,round,language:'en',enrolledAt:Date.parse('2026-11-16T13:59:59Z'),attempts:{},stories:{}}));
  });
  await page.clock.setSystemTime(new Date('2026-11-22T22:59:30Z'));
  await page.clock.runFor(500);
  await page.click('#week-tab');
  assert.match(await page.locator('#daily-cutoff').textContent(),/Nov 22, 2026, 6:00 PM.*America\/New_York.*30s/);
  assert.match(await page.locator('#go').textContent(),/30s until cutoff/);
  await page.click('#go');
  const deadline=await page.evaluate(()=>JSON.parse(localStorage.getItem('dlang-local-preview-v1:dlang-pilot-preview-v1:2026-11-16')).attempts[6].deadline);
  assert.equal(deadline,Date.parse('2026-11-22T23:00:00Z'));
  await page.clock.runFor(30001);
  assert.match(await page.locator('#countdown').textContent(),/Get Ready/);
  assert.match(await page.locator('#finish-result').textContent(),/Previous week complete/);
  assert.equal(await page.locator('#go').isDisabled(),true);
  assert.match(await page.locator('#schedule').textContent(),/November 23/);
  await screenshot(page,'dlang-confirmed-sunday-get-ready.png');
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
});
test('missing configuration remains unavailable without disabling free study',async t=>{
  const{page,context}=await setup(t);
  await context.route('**/dlang/round.json',route=>route.fulfill({status:503,body:'Unavailable'}));
  await page.reload();await openTool(page,'week');await page.locator('#study-scene [data-target]').first().waitFor();
  assert.match(await page.locator('#schedule').textContent(),/unavailable/);
  assert.equal(await page.locator('#enroll').isDisabled(),true);
  assert.equal(await page.locator('#study-labels strong[lang]').count(),5);
});
test('whitelist refusal and ordinary-motion FinishLine do not expose financial actions',async t=>{
  const{page,errors,external}=await setup(t,{scheduled:true,eligible:false});
  await page.locator('decent-header wallet-connect #connect').click();
  await page.waitForFunction(()=>document.getElementById('wallet-state').textContent.includes('Wallet connected'));
  await page.click('#check-pilot');await page.waitForFunction(()=>document.getElementById('pilot-status').textContent.includes('refused'));
  assert.equal(await page.locator('#enroll').isDisabled(),true);
  await page.evaluate(({START})=>{
    localStorage.setItem('dlang-local-preview-v1:browser-fixture',JSON.stringify({version:1,round:'browser-fixture',language:'en',enrolledAt:START-1,attempts:{0:{startedAt:START,deadline:START+120000,correct:[],status:'finished'}},stories:{}}));
  },{START});
  await page.clock.runFor(60001);
  await page.click('#week-tab');
  await page.locator('#finishline').waitFor({state:'visible'});
  assert.equal(await page.locator('#finishline').evaluate(n=>getComputedStyle(n).animationName),'finish-enter');
  assert.deepEqual(await page.evaluate(()=>window.__walletRequests),['eth_requestAccounts','eth_chainId','eth_chainId']);
  assert.equal(await page.getByRole('button',{name:'Real $1 buy-in unavailable',exact:true}).isDisabled(),true);
  await screenshot(page,'dlang-desktop-finish.png');
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
});
for(const width of [1280,375])test(`${width}px receiving editorial About, five-language pinyin study, artwork profile and usable rabbit tutorial`,async t=>{
  const{page,external,errors,rosterCalls}=await setup(t,{width,reducedMotion:width===375?'reduce':'no-preference'});
  assert.doesNotMatch(await page.title(), /babelbet|duoduel/i);
  assert.doesNotMatch(await page.locator('body').textContent(), /babelbet|duoduel/i);
  assert.doesNotMatch(await page.evaluate(() => globalThis.DECENT_CONFIG.subtitle), /babelbet|duoduel/i);
  const tags=['en','es','fr','hi','zh-Hans'];
  assert.deepEqual(await page.locator('#language option').evaluateAll(nodes=>nodes.map(n=>n.value)),[...tags,'other']);
  assert.deepEqual(await page.locator('#study-languages input').evaluateAll(nodes=>nodes.map(n=>n.value)),tags);
  assert.equal(await page.locator('#study-labels strong[lang="hi"]').textContent(),'कुर्सी');
  assert.equal(await page.locator('#study-labels strong[lang="zh-Hans"]').textContent(),'椅子');
  assert.equal(await page.locator('#study-labels [lang="zh-Latn-pinyin"]').textContent(),'yǐzi');
  await page.uncheck('#study-languages input[value=en]');
  await page.uncheck('#study-languages input[value=fr]');
  assert.deepEqual(await page.locator('#study-labels strong[lang]').evaluateAll(nodes=>nodes.map(n=>n.lang)),['es','hi','zh-Hans']);
  await page.check('#study-languages input[value=en]');await page.check('#study-languages input[value=fr]');
  if(process.env.DLANG_EVIDENCE_DIR)await page.locator('#study').screenshot({path:path.join(process.env.DLANG_EVIDENCE_DIR,`dlang-five-languages-${width}.png`)});
  await page.locator('decent-header app-title button').focus();await page.keyboard.press('Enter');
  await page.locator('#about-dialog').waitFor({state:'visible'});
  assert.equal(await page.locator('#about-dialog details,#about-dialog summary,#about-dialog select').count(),0);
  assert.doesNotMatch(await page.locator('#about-dialog').innerText(), /babelbet|duoduel/i);
  assert.equal(await page.locator('#about-dialog img').evaluateAll(nodes=>nodes.every(n=>n.complete&&n.naturalWidth>0)),true);
  assert.equal(await page.locator('#about-dialog a[href="https://discord.gg/SCtcBggHPa"]').count(),1);
  assert.equal(await page.locator('#about-dialog a[href="https://github.com/TheJollyLaMa/DLang"]').count(),1);
  assert.match(await page.locator('#about-dialog').textContent(),/not yet minted/);
  assert.equal(await page.locator('#about-dialog').evaluate(n=>n.scrollWidth<=n.clientWidth),true);
  assert.equal(await page.locator('.about-rabbit').evaluate(n=>getComputedStyle(n).animationName),width===375?'none':'rabbit-drift');
  if(process.env.DLANG_EVIDENCE_DIR)await page.locator('#about-dialog').screenshot({path:path.join(process.env.DLANG_EVIDENCE_DIR,`dlang-editorial-about-${width}.png`)});
  await page.locator('#about-rabbit').click();
  await page.locator('#rabbit-dialog').waitFor({state:'visible'});
  assert.equal(await page.locator('#about-dialog').evaluate(n=>n.open),false);
  assert.match(await page.locator('#rabbit-progress').textContent(),/1 of 9/);
  assert.equal(await page.locator('#rabbit-back').isDisabled(),true);
  await page.click('#rabbit-next');assert.match(await page.locator('#rabbit-body').textContent(),/Hindi|हिन्दी/);
  await page.click('#rabbit-back');assert.match(await page.locator('#rabbit-progress').textContent(),/1 of 9/);
  for(let i=0;i<8;i++)await page.click('#rabbit-next');
  assert.match(await page.locator('#rabbit-next').textContent(),/Finish/);
  if(process.env.DLANG_EVIDENCE_DIR)await page.locator('#rabbit-dialog').screenshot({path:path.join(process.env.DLANG_EVIDENCE_DIR,`dlang-rabbit-${width}.png`)});
  await page.click('#rabbit-try');
  await page.locator('#history-dialog').waitFor({state:'visible'});
  await page.fill('#identity-name','A curious observer');
  await page.fill('#identity-ens','observer.eth');
  await page.locator('#identity-form button[type=submit],#identity-form button:not([type])').click();
  assert.match(await page.locator('#identity-status').textContent(),/saved/);
  assert.equal(await page.locator('#identity-form input[type=checkbox]').count(),0);
  assert.equal(await page.locator('#personal-stats>div').count(),6);
  const png=await page.evaluate(()=>{
    const canvas=document.createElement('canvas');canvas.width=32;canvas.height=32;
    const ctx=canvas.getContext('2d');ctx.fillStyle='#285b52';ctx.fillRect(0,0,32,32);
    ctx.fillStyle='#f6e5bb';ctx.beginPath();ctx.arc(16,16,10,0,Math.PI*2);ctx.fill();
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await page.locator('#identity-photo').setInputFiles({name:'local-observer.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  await page.waitForFunction(()=>document.getElementById('identity-status').textContent.includes('saved in this browser'));
  await page.locator('#identity-banner-file').setInputFiles({name:'banner.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  await page.waitForFunction(()=>document.getElementById('identity-banner').src.startsWith('data:image/'));
  await page.locator('#identity-form button:not([type])').click();
  assert.match(await page.locator('#identity-status').textContent(),/saved/);
  assert.match(await page.locator('#identity-image').getAttribute('src'),/^data:image\/png/);
  assert.equal(await page.locator('#history-dialog').evaluate(n=>n.scrollWidth<=n.clientWidth),true);
  if(process.env.DLANG_EVIDENCE_DIR)await page.locator('#history-dialog').screenshot({path:path.join(process.env.DLANG_EVIDENCE_DIR,`dlang-consent-profile-${width}.png`)});
  await page.reload();await openTool(page,'week');await page.locator('#study-scene [data-target]').first().waitFor();
  await page.click('#history-open');
  assert.equal(await page.locator('#identity-name').inputValue(),'A curious observer');
  assert.match(await page.locator('#identity-banner').getAttribute('src'),/^data:image\/png/);
  await page.click('#identity-clear');
  assert.equal(await page.evaluate(()=>localStorage.getItem('dlang-personal-profile-v1')),null);
  await page.keyboard.press('Escape');
  await page.locator('.tool-rail [data-open-panel="week"]').click();
  await page.click('#rabbit-open');
  for(let i=0;i<8;i++)await page.click('#rabbit-next');
  await page.click('#rabbit-next');assert.equal(await page.locator('#rabbit-dialog').evaluate(n=>n.open),false);
  await openTool(page,'week');
  assert.equal(await page.getByRole('button',{name:'Real $1 buy-in unavailable',exact:true}).isDisabled(),true);
  assert.equal(rosterCalls(),0);assert.deepEqual(await page.evaluate(()=>window.__walletRequests),[]);
  assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
});
