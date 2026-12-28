import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const root=path.join(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const require=createRequire(import.meta.url);
const {_electron}=require('playwright-core');
test('guided dashboard previews, tests only with consent, and saves selected slot', {timeout:90000},async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ik-ui-guided-dashboard-'));
 const requests=[];
 const server=http.createServer((req,res)=>{
  let body='';req.on('data',d=>body+=d);req.on('end',()=>{
   res.setHeader('content-type','application/json');
   if(req.method==='GET')return res.end(JSON.stringify({data:[]}));
   const {model}=JSON.parse(body);requests.push(model);
   res.end(JSON.stringify({model,choices:[{message:{role:'assistant',content:'1: 391\n2: 3\n3: tenalp\n4: 42\n5: 7\n6: no\n7: Wednesday\n8: 3.2'}}],usage:{prompt_tokens:200,completion_tokens:50}}));
  });
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const env={...process.env,IK_UI_BACKGROUND:'1',INFINITYKEYS_HOME:path.join(dir,'vault'),INFINITYKEYS_KEYSTORE:'file',INFINITYKEYS_USER_DATA:path.join(dir,'electron'),INFINITYKEYS_GATEWAY_PORT:'19558',INFINITYKEYS_NO_STARTUP_CHECK:'1',INFINITYKEYS_DRY_OPEN:'1'};
 delete env.INFINITYKEYS_PROFILE;delete env.INFINITYKEYS_SMOKE_DIR;
 let app;
 try{
  execFileSync(process.execPath,['--input-type=module','-e',`
   import {Vault} from './src/core/vault.js';
   const v=new Vault().init(),base='http://127.0.0.1:${server.address().port}/v1';
   for(const [name,model] of [['Free One','fixture-free-one'],['Free Two','fixture-free-two'],['Paid','fixture-paid']]){
    const k=v.addKey({provider:'custom',name,secret:'dummy-only-'+model,baseUrl:base,check:{method:'GET',url:base+'/models',auth:'bearer'}});v.addToChain([k.id],model,1);
   }
   v.updateSettings({pricingOverrides:{'fixture-free-one':{in:0,out:0},'fixture-free-two':{in:0,out:0},'fixture-paid':{in:1,out:2}}});
  `],{env,cwd:root});
  app=await _electron.launch({executablePath:require('electron'),args:[root],env});
  const page=await app.firstWindow();page.setDefaultTimeout(15000);
  const until=async(fn)=>{for(let n=0;n<100;n++){if(await fn())return;await page.waitForTimeout(100);}assert.fail('condition not met');};
  await page.locator('#nav [data-view="universal"]').click();
  await page.locator('#ukGuided .uk-goals button:not(:disabled)').first().waitFor();
  assert.equal(await page.locator('#ukGuided [data-act="ukGoal"]').count(),4);
  await page.locator('[data-act="ukGoal"][data-mode="cheap"]').click();
  await page.locator('#ukFreeOnly').check();
  assert.doesNotMatch(await page.locator('.uk-flow').textContent(),/Paid/);
  assert.equal(requests.length,0);
  assert.equal((await page.evaluate(()=>window.ik.call('state:get'))).chain.length,3);
  await page.locator('[data-act="ukReviewTest"]').click();
  const review=page.locator('#testReview');await review.waitFor();
  assert.doesNotMatch(await review.textContent(),/Paid|dummy-only|Listed as free/);
  assert.match(await review.textContent(),/override is zero/);
  await page.keyboard.press('Escape');await review.waitFor({state:'detached'});
  assert.equal(requests.length,0);
  await page.locator('[data-act="ukReviewTest"]').click();
  await review.locator('[value="send"]').click();
  await until(()=>page.evaluate(()=>document.querySelector('.uk-test-row [role="status"]')?.textContent.includes('results this session')));
  assert.deepEqual(requests.sort(),['fixture-free-one','fixture-free-two']);
  if(process.env.IK_SHOT_DIR){
   const win=await app.browserWindow(page);
   for(const [w,h] of [[1440,900],[460,840]]){await win.evaluate((x,s)=>x.setContentSize(...s),[w,h]);await page.waitForTimeout(250);await page.screenshot({path:path.join(process.env.IK_SHOT_DIR,`universal-guided-${w}.png`)});assert.ok(await page.evaluate(()=>document.querySelector('main').scrollWidth<=document.querySelector('main').clientWidth+1),'no horizontal overflow');}
   await win.evaluate((x)=>x.setContentSize(1440,900));
  }
  await page.locator('[data-act="ukSaveDraft"]').click();
  assert.match(await page.locator('dialog.pass-dialog[open]').textContent(),/Paid/);
  await page.keyboard.press('Escape');
  await page.locator('dialog.pass-dialog[open]').waitFor({state:'hidden'});
  assert.equal((await page.evaluate(()=>window.ik.call('state:get'))).chain.length,3, 'cancelling removal preserves every saved route');
  await page.locator('[data-act="ukSaveDraft"]').click();
  await page.locator('dialog.pass-dialog[open] button').last().click();   // names the keys that leave
  await until(()=>page.evaluate(async()=>(await window.ik.call('state:get')).chain.length===2));
  const state=await page.evaluate(()=>window.ik.call('state:get'));
  assert.ok(state.chain.every(k=>k.name!=='Paid'));
  await page.locator('[data-act="ukMore"]').click(); await page.locator('.uk-slots [data-i="2"]').click();
  assert.equal((await page.evaluate(()=>window.ik.call('state:get'))).universals.find(k=>k.slot===2).chain.length,0);
 }finally{await app?.close().catch(()=>{});server.closeAllConnections?.();server.close();fs.rmSync(dir,{recursive:true,force:true});}
});
