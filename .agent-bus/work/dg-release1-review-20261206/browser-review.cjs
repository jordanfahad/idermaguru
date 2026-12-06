const {chromium}=require('playwright');
const fs=require('node:fs'),path=require('node:path');
const work=__dirname,base='http://localhost:3328';
const results=[],allResponses=[];
function guard(){if(fs.existsSync(path.resolve(work,'../../state/STOP')))throw Error('STOP present');}
function write(name,data){guard();fs.writeFileSync(path.join(work,name),typeof data==='string'?data:JSON.stringify(data,null,2));}
function control(data={}){write('browser-control.json',data);}
function check(row,name,ok,detail){row.checks.push({name,ok:Boolean(ok),detail});}
async function snapshot(page){
 return page.evaluate(()=>({lang:document.documentElement.lang,dir:document.documentElement.dir,text:document.body.innerText,
  overflow:document.documentElement.scrollWidth>innerWidth+1,
  links:[...document.querySelectorAll('a[href]')].filter(e=>e.getClientRects().length).map(e=>({text:e.innerText,href:e.href})),
  input:(()=>{const r=document.querySelector('.va-composer')?.getBoundingClientRect();return r?{top:r.top,bottom:r.bottom,left:r.left,right:r.right,height:innerHeight}:null;})()
 }));
}
async function send(page,text){
 const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/voice-agent'&&r.request().method()==='POST');
 await page.locator('.va-composer input').fill(text);await page.locator('.va-send').click();
 const result=await(await response).json();
 await page.locator('.va-typing').waitFor({state:'hidden'});
 return result;
}
(async()=>{
 guard();control();
 const browser=await chromium.launch({channel:'chrome',headless:true,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
 process.stdout.write('CHROME '+browser.version()+'\n');
 try{
 for(const size of [{width:390,height:660},{width:375,height:500}])for(const market of ['AE','SA','KW'])for(const lang of ['en','ar']){
  const id=market+'-'+lang+'-'+size.width+'x'+size.height,row={id,checks:[],responses:[]};results.push(row);
  const context=await browser.newContext({viewport:size,userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 Version/18.4 Mobile/15E148 Safari/604.1',isMobile:true,hasTouch:true,permissions:['camera']});
  const page=await context.newPage();page.setDefaultTimeout(10000);
  let requestCount=0,abortNext=false;
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(new URL(r.url()).pathname==='/api/voice-agent'&&r.method()==='POST')requestCount++;});
  page.on('response',async r=>{if(new URL(r.url()).pathname==='/api/voice-agent'&&r.request().method()==='POST'){try{row.responses.push({request:JSON.parse(r.request().postData()),response:await r.json()});}catch{}}});
  await context.route('**/*',async route=>{
   const u=new URL(route.request().url());
   if(u.hostname==='a1ce04.myshopify.com'){
    const q=JSON.parse(route.request().postData()||'{}').query||'';
    const data={};for(const match of q.matchAll(/(p\d+): product\(handle: "([^"]+)"/g))data[match[1]]={availableForSale:true,priceRange:{minVariantPrice:{amount:'100',currencyCode:market==='SA'?'SAR':'AED'}}};
    return route.fulfill({json:{data}});
   }
   if(u.origin!==base)return route.abort();
   if(u.pathname.includes('/speech'))return route.fulfill({status:503,json:{error:'Synthetic speech unavailable'}});
   if(abortNext&&u.pathname==='/api/voice-agent'){abortNext=false;return route.abort('failed');}
   return route.continue();
  });
  try{
   control();
   const question=lang==='ar'?'عندي تصبغات وبشرة باهتة':'I have dark spots and dull skin';
   const url=base+'/live-consultation-1?'+new URLSearchParams({src:'cicabelle-app',country:market,lang,q:question});
   await page.goto(url,{waitUntil:'networkidle'});
   await page.locator('.cc-consent-yes').waitFor();
   check(row,'consent blocks agent and route',await page.locator('.va').count()===0&&requestCount===0,{requestCount});
   let snap=await snapshot(page);
   check(row,'server and client language',snap.lang===lang&&snap.dir===(lang==='ar'?'rtl':'ltr'),{lang:snap.lang,dir:snap.dir});
   check(row,'consent punctuation',!/[\u2013\u2014\u2190-\u21ff]/.test(snap.text));
   await page.locator('.cc-consent-more').click();
   await page.waitForURL('**/privacy-policy?**');
   snap=await snapshot(page);
   check(row,'privacy remains internal',snap.links.every(l=>new URL(l.href).origin===base),snap.links);
   check(row,'privacy language and punctuation',snap.lang===lang&&!/[\u2013\u2014\u2190-\u21ff]/.test(snap.text));
   await page.locator('a[href*="/live-consultation-1"]').click();
   await page.locator('.cc-consent-yes').waitFor();
   const first=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/voice-agent'&&r.request().method()==='POST');
   await page.locator('.cc-consent-yes').click();await first;
   await page.locator('.va-typing').waitFor({state:'hidden'});
   check(row,'question sent exactly once',requestCount===1&&!new URL(page.url()).searchParams.has('q'),{requestCount,url:page.url()});
   let result;
   for(const text of lang==='ar'?['مختلطة','لا','لا']:['combination','no','no'])result=await send(page,text);
   await page.locator('.va-rx').first().waitFor();
   check(row,'actual route produced routine',result.products.length>0&&await page.locator('.va-rx').count()>0,{server:result.products.length,rendered:await page.locator('.va-rx').count()});
   snap=await snapshot(page);
   check(row,'composer fits viewport',snap.input&&snap.input.top>=0&&snap.input.bottom<=size.height+1&&!snap.overflow,snap.input);
   check(row,'routine punctuation',!/[\u2013\u2014\u2190-\u21ff]/.test(snap.text));
   const prices=await page.locator('.va-price').allTextContents();
   check(row,'local currency',market==='AE'||prices.every(p=>!p.includes('AED')&&(market==='SA'?/SAR|ر.س/.test(p):p.includes('KWD'))),prices);
   check(row,'no external anchors',snap.links.every(l=>new URL(l.href).origin===base),snap.links);
   if(lang==='ar'){
    const metadata=await page.locator('.va-rx-slot,.va-rx-reason,.va-rx-timing,.va-rx-caution').allTextContents();
    check(row,'Arabic card metadata',metadata.length>0&&metadata.every(s=>/[\u0600-\u06ff]/.test(s)),metadata);
   }
   guard();await page.screenshot({path:path.join(work,'browser-'+id+'-routine.png')});
   control({mode:'http503',delay:1200});
   const failedResponse=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/voice-agent'&&r.request().method()==='POST');
   await page.locator('.va-composer input').fill(lang==='ar'?'كيف أستعمل الغسول؟':'How should I use the cleanser?');await page.locator('.va-send').click();
   const during=await page.locator('.va-rx button').evaluateAll(bs=>({cards:document.querySelectorAll('.va-rx').length,enabled:bs.filter(b=>!b.disabled).length}));
   row.pendingRead=during;
   await failedResponse;await page.locator('.va-typing').waitFor({state:'hidden'});
   check(row,'failed gate clears cards',await page.locator('.va-rx').count()===0);
   control();
   const retry=await send(page,lang==='ar'?'كيف أستعمل الغسول؟':'How should I use the cleanser?');
   check(row,'retry restores cards',await page.locator('.va-rx').count()>0,{phase:retry.phase,products:retry.products?.length,reply:retry.reply});
   if(await page.locator('.va-rx').count()===0){await send(page,lang==='ar'?'أريد روتين أقوى':'make my routine stronger');await page.locator('.va-rx').first().waitFor();}
   abortNext=true;
   await page.locator('.va-composer input').fill(lang==='ar'?'شفايفي ورمت':'My lips are swelling');
   await page.locator('.va-send').click();await page.locator('.va-alert').waitFor();
   row.networkFailure={cards:await page.locator('.va-rx').count(),enabled:await page.locator('.va-rx button:enabled').count(),notice:await page.locator('.va-alert').innerText()};
   check(row,'network failure clears retained cards',row.networkFailure.cards===0,row.networkFailure);
   await page.locator('.va-tool').click();await page.locator('.va-consent-yes').click();
   await page.waitForFunction(()=>document.querySelector('.va-camera video')?.videoWidth>0);
   const photo=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/voice-agent/vision');
   await page.locator('.va-camera .va-consent-yes').click();
   const progress=page.locator('.va-turn[role="status"]');await progress.waitFor();
   check(row,'photo progress is visible',await progress.isVisible());
   const photoResult=await(await photo).json();await progress.waitFor({state:'hidden'});
   check(row,'real vision route accepts fake camera',!photoResult.error,{keys:Object.keys(photoResult)});
   await page.locator('.va-typing').waitFor({state:'hidden'});
   const sentBeforePrivacy=requestCount;
   await page.locator('.cc-data-controls a').click();await page.waitForURL('**/privacy-policy?**');
   await page.locator('a[href*="/live-consultation-1"]').click();await page.locator('.va').waitFor();
   check(row,'return preserves no-replay',requestCount===sentBeforePrivacy,{before:sentBeforePrivacy,after:requestCount});
   await page.locator('.cc-data-controls button').click();await page.locator('.cc-consent').waitFor();
   check(row,'withdrawal unmounts agent and removes consent',await page.locator('.va').count()===0&&await page.evaluate(()=>localStorage.getItem('dg_ai_consent_v1'))===null);
   const beforeWithdraw=requestCount;await page.reload({waitUntil:'networkidle'});
   check(row,'withdrawal persists on reload',await page.locator('.cc-consent').count()===1&&requestCount===beforeWithdraw);
   await page.locator('.cc-consent-yes').click();await page.locator('.va').waitFor();
   await page.addInitScript(()=>{window.reviewConsentFrames=[];const scan=()=>{window.reviewConsentFrames.push(Boolean(document.querySelector('.cc-consent')));if(window.reviewConsentFrames.length<40)requestAnimationFrame(scan);};requestAnimationFrame(scan);});
   await page.reload({waitUntil:'networkidle'});await page.locator('.va').waitFor();
   const flashes=await page.evaluate(()=>window.reviewConsentFrames);
   check(row,'returning consent avoids flash',flashes.every(v=>!v),{frames:flashes.length,visible:flashes.filter(Boolean).length});
   control({reading:{pregnancy:true}});
   let pregnant=await send(page,lang==='ar'?'بشرتي جافة':'My face is dry');
   pregnant=await send(page,lang==='ar'?'جافة':'dry');
   pregnant=await send(page,lang==='ar'?'نعم حامل':'yes, I am pregnant');
   pregnant=await send(page,lang==='ar'?'لا':'no');
   check(row,'pregnant shopper referred before products',pregnant.phase==='referral'&&pregnant.products.length===0&&await page.locator('.va-rx').count()===0,{phase:pregnant.phase,reply:pregnant.reply});
   check(row,'no browser exceptions',errors.length===0,errors);
  }catch(e){row.error=e.stack;check(row,'completed cell',false,e.message);guard();await page.screenshot({path:path.join(work,'browser-'+id+'-error.png')}).catch(()=>{});}
  finally{await context.close();control();write('browser-results.json',results);}
  process.stdout.write('BROWSER '+id+' | '+row.checks.filter(c=>c.ok).length+'/'+row.checks.length+' | failures='+row.checks.filter(c=>!c.ok).map(c=>c.name).join(',')+'\n');
 }
 }finally{await browser.close();write('browser-results.json',results);}
 process.stdout.write('BROWSER TOTAL '+results.reduce((n,r)=>n+r.checks.filter(c=>c.ok).length,0)+'/'+results.reduce((n,r)=>n+r.checks.length,0)+'\n');
 if(results.some(r=>r.checks.some(c=>!c.ok)))process.exitCode=1;
})().catch(e=>{process.stderr.write(e.stack+'\n');process.exitCode=1;});
