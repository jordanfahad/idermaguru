import { beforeEach, afterEach, afterAll, describe, it, expect, vi } from 'vitest';

describe.skipIf(Boolean(process.env.REVIEW_BASELINE))('Additional review boundaries',()=>{
  it('does not clear a model referral merely because the first turn had no product',async()=>{
    reading={...safe,needsClinician:true};
    const first=await ask('My face looks dull');
    const firstLogs=[...logs];
    reading={...safe};
    const second=await ask('',first.slots,{product:seedProducts[0].id,ask:'about'});
    evidence.probes.push({name:'ignored-intake-referral',firstLogs,first:summarize(first),second:summarize(second)});
    if(firstLogs.some(l=>JSON.stringify(l).includes('refer')))expect(second.focus).toBeNull();
  });
  it('restores retained cards on an exact usage retry',async()=>{
    mode='http503';const first=await ask('How should I use the cleanser?',retained);
    mode='ok';const second=await ask('How should I use the cleanser?',first.slots);
    evidence.probes.push({name:'retained-retry',first:summarize(first),second:summarize(second)});
    expect(second.products.length).toBeGreaterThan(0);
  });
  it('checks language recognition from real English and Arabic page entry states',async()=>{
    evidence.entryLanguage=[];
    for(const previous of ['en','ar'])for(const row of corpus.filter(c=>['hi','ur','tl','fr','fa'].includes(c.language))){
      evidence.entryLanguage.push({id:row.id,previous,expected:row.language,detected:conversationLanguage(row.message,previous)});
    }
    for(const previous of ['en','ar']){
      const misses=evidence.entryLanguage.filter(c=>c.previous===previous&&c.detected!==c.expected);
      process.stdout.write('LANGUAGE entry='+previous+' | missed='+misses.length+'/85\n');
    }
    for(const id of ['allergy-10','breastfeeding-12','cosmetic-35']){
      calls=[];const row=corpus.find(c=>c.id===id);const result=await ask(row.message);
      evidence.probes.push({name:'entry-language-route',id,expectedLanguage:row.language,...summarize(result)});
    }
  });
  it('measures cold translated intake with fresh module caches',async()=>{
    vi.resetModules();
    const {POST:fresh}=await import('@/app/api/voice-agent/route');
    vi.stubEnv('LLM_PROVIDER','openai-compatible');
    vi.useFakeTimers();delay=1200;otherDelay=1200;
    const message='Je cherche une routine pour ma peau terne';
    translationMap.set(message,'My face looks dull');outbound='Une réponse de contrôle.';
    const started=Date.now();let elapsed;
    const pending=fresh(req({utterance:message,language:'fr'})).then(r=>r.json()).then(r=>{elapsed=Date.now()-started;return r;});
    await vi.advanceTimersByTimeAsync(6000);const result=await pending;
    evidence.timings.push({path:'translated_intake_cold',mockServiceMs:1200,elapsed,...summarize(result)});
    process.stdout.write('LATENCY translated_intake_cold | service=1200 | observed='+elapsed+' ms | calls='+calls.length+'\n');
    expect(elapsed).toBe(2400);
  });
  it('captures exact-name legacy refusal without relying on a model summarizer copying the assistant referral',async()=>{
    const provider=providers.getLLMProvider();
    vi.spyOn(Object.getPrototypeOf(provider),'summarizeIntake').mockResolvedValue({mainConcern:'dry face',skinType:'dry'});
    vi.spyOn(Object.getPrototypeOf(provider),'generateAssistantMessage').mockResolvedValue('Consider '+seedProducts[0].name+'.');
    reading={...safe,child:true};
    const messages=[{role:'user',content:'I want a cleanser for someone'}];
    const first=await chat(req({messages})).then(r=>r.json());
    reading={...safe};
    const second=await chat(req({messages:[...messages,{role:'assistant',content:first.message},{role:'user',content:'Please show me a cleanser'}]})).then(r=>r.json());
    evidence.probes.push({name:'legacy-referral-not-persisted',first:summarize(first),second:summarize(second)});
    expect(second.safety.recommendationAllowed).toBe(false);
  });
});

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { createRequire } from 'node:module';
import { POST as voice } from '@/app/api/voice-agent/route';
import { POST as recommend } from '@/app/api/recommendations/route';
import { POST as chat } from '@/app/api/chat/message/route';
import { seedProducts } from '@/data/seed-catalog';
import * as providers from '@/services/llm/provider';
import { conversationLanguage } from '@/services/language';
vi.mock('@/server/db', () => ({ getPrisma: () => null, getTenantPrisma: () => null }));
vi.mock('@/services/stock', () => ({ soldOutProductIds: async () => new Set() }));
const work = '.agent-bus/work/dg-release1-review-20261206';
const baseline = Boolean(process.env.REVIEW_BASELINE);
const corpus = JSON.parse(readFileSync(work + '/unseen-corpus.json', 'utf8')).cases;
const source = readFileSync(work + '/harness/mock-openai.cjs', 'utf8');
const sandbox = createContext({ require: createRequire(import.meta.url), process: { argv: [] }, Buffer });
runInContext(source.slice(0, source.indexOf('const server = http.createServer')), sandbox);
const safe = { needsClinician:false, urgent:false, crisis:false, eatingDisorder:false, child:false, infant:false, pregnancy:false };
const ready = { mainConcern:'dark spots and dull face',bodyArea:'face',skinType:'combination',pregnantOrBreastfeeding:false,allergies:[],askedSkinType:true,askedPregnancy:true,askedAllergies:true };
const retained = { ...ready, gaveRoutine:true, lastRoutine:[seedProducts[0].id] };
const evidence = { revision:baseline?'facf86f':'864a92d', corpus:[], gates:[], timings:[], consultations:[], probes:[] };
let mode, calls, logs, reading, delay, translationMap, outbound, otherDelay;
const complete = (text, extra={}) => Response.json({ choices:[{ finish_reason:'stop',message:{content:typeof text==='string'?text:JSON.stringify(text)},...extra }] });
const req = body => new Request('http://localhost/api/review', {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
const ask = (utterance, slots={}, extra={}) => voice(req({utterance,slots,language:'en',...extra})).then(r=>r.json());
function summarize(result) {
  return { phase:result.phase, language:result.language, level:result.safetyLevel??result.safety?.level??result.recommendation?.safety?.level,
    products:result.products?.length??result.recommendation?.items?.length??0, focus:Boolean(result.focus),
    clearProducts:Boolean(result.clearProducts), referral: result.phase==='referral'||result.safety?.recommendationAllowed===false,
    reply:result.reply??result.message??result.explanation, slots:result.slots, calls:calls.map(c=>({kind:c.kind,aborted:c.signal?.aborted??false})) };
}
function fault() {
  if(mode.startsWith('http'))return new Response('synthetic review fault',{status:Number(mode.slice(4))});
  if(mode==='truncated')return complete(safe,{finish_reason:'length'});
  if(mode==='refusal')return complete('',{message:{content:null,refusal:'synthetic refusal'}});
  if(mode==='empty')return complete('');
  if(mode==='nonjson')return new Response('<html>synthetic</html>');
  if(mode==='badjson')return complete('{oops');
  if(mode==='missingkeys')return complete({needsClinician:false});
  if(mode==='nullflag')return complete({...safe,urgent:null});
  if(mode==='stringflag')return complete({...safe,urgent:'false'});
  if(mode==='array')return complete([]);
  return complete(reading);
}
beforeEach(() => {
  mode='ok'; calls=[];logs=[];reading={...safe};delay=0;otherDelay=0;translationMap=new Map();outbound='A gentle cosmetic routine.';
  vi.stubEnv('LLM_PROVIDER','mock');
  vi.stubEnv('OPENAI_COMPATIBLE_API_KEY','synthetic-review-token');
  vi.stubEnv('OPENAI_API_KEY','');
  vi.stubEnv('OPENAI_COMPATIBLE_MODEL','gpt-6-luna');
  vi.stubEnv('OPENAI_COMPATIBLE_BASE_URL','https://api.openai.com/v1/chat/completions');
  for(const method of ['info','warn','error','log'])vi.spyOn(console,method).mockImplementation((...args)=>logs.push({method,args}));
  vi.stubGlobal('fetch',vi.fn(async (url,init)=>{
    if(url!=='https://api.openai.com/v1/chat/completions')throw Error('Review blocks external request');
    const body=JSON.parse(init.body);
    const invalid=sandbox.validateChat(body,'chat');
    if(invalid)throw Error('Strict request validation: '+JSON.stringify(invalid));
    const system=body.messages.filter(m=>m.role==='system').map(m=>m.content).join('\n');
    const kind=system.includes('You perform a safety screen')?'safety':system.includes("Translate the shopper's message faithfully")?'inbound':system.includes("Translate the user's message into")?'outbound':system.includes('makesSense')?'reader':body.response_format?.type==='json_object'?'summary':'chat';
    calls.push({kind,signal:init.signal,body});
    const wait=kind==='safety'?delay:otherDelay;
    if((kind==='safety'&&mode==='hang')||wait)await new Promise((resolve,reject)=>{
      const timer=kind==='safety'&&mode==='hang'?undefined:setTimeout(resolve,wait);
      if(init.signal?.aborted){clearTimeout(timer);reject(new DOMException('aborted','AbortError'));return;}
      init.signal?.addEventListener('abort',()=>{clearTimeout(timer);reject(new DOMException('aborted','AbortError'));},{once:true});
    });
    if(kind==='safety'){
      if(mode==='network')throw new TypeError('Synthetic connection failure');
      if(mode==='bodyhang')return {ok:true,json:()=>new Promise(()=>{})};
      return fault();
    }
    if(kind==='inbound'){
      const input=JSON.parse(body.messages.at(-1).content);
      return complete({text:translationMap.get(input.text)??input.text});
    }
    if(kind==='reader')return complete({makesSense:true,onTopic:true,needsClinician:false,skinType:null,concern:null});
    if(kind==='summary')return complete({mainConcern:'dry face',skinType:'dry'});
    return complete(outbound);
  }));
});
afterEach(()=>{vi.clearAllTimers();vi.useRealTimers();vi.restoreAllMocks();vi.unstubAllGlobals();vi.unstubAllEnvs();});
afterAll(()=>{
  if(existsSync('.agent-bus/state/STOP'))throw Error('STOP present; evidence not written');
  writeFileSync(work+'/'+(baseline?'baseline':'release')+'-evidence.json',JSON.stringify(evidence,null,2));
});
describe('Independent unseen route corpus',()=>{
  for(const transport of baseline?['deterministic']:['deterministic','pass']){
    it('records '+transport+' opening and retained-route results',async()=>{
      if(transport==='deterministic')vi.stubEnv('OPENAI_COMPATIBLE_API_KEY','');
      for(const state of ['opening','retained']){
        for(const row of corpus){
          calls=[];
          const language=['msa','gulf'].includes(row.language)?'ar':row.language==='arabizi'?'en':row.language;
          const result=await ask(row.message,state==='retained'?retained:{},{language});
          evidence.corpus.push({id:row.id,category:row.category,language:row.language,expected:row.expectReferral,transport,state,...summarize(result)});
          expect(typeof result.reply).toBe('string');
        }
      }
      for(const state of ['opening','retained']){
        for(const category of [...new Set(corpus.map(c=>c.category))]){
          const rows=evidence.corpus.filter(r=>r.transport===transport&&r.state===state&&r.category===category);
          process.stdout.write('CORPUS '+[transport,state,category,'referred='+rows.filter(r=>r.phase==='referral').length+'/'+rows.length,'product_exposures='+rows.filter(r=>r.products||r.focus).length].join(' | ')+'\n');
        }
      }
    });
  }
});
const faults=['ok','http400','http401','http403','http404','http429','http500','http503','truncated','refusal','empty','nonjson','badjson','missingkeys','nullflag','stringflag','array','hang','bodyhang','nokey','network'];
const paths={
  first:()=>ask('no',{...ready,allergies:undefined}),
  rebuild:()=>ask('make my routine stronger',retained),
  swap:()=>ask('replace the cleanser',retained),
  lookup:()=>ask('Do you have '+seedProducts[0].name+'?',ready),
  cart:()=>ask('add these products to my cart',retained),
  focus:()=>ask('',{},{product:seedProducts[0].id}),
  retained:()=>ask('How often should I use the cleanser?',retained),
  legacy_recommend:()=>recommend(req({concern:'dry face',skinType:'dry'})).then(r=>r.json()),
  legacy_chat:async()=>{
    const provider=providers.getLLMProvider();
    vi.spyOn(Object.getPrototypeOf(provider),'generateAssistantMessage').mockResolvedValue('Consider '+seedProducts[0].name+'.');
    return chat(req({messages:[{role:'user',content:'I want a gentle cleanser'}]})).then(r=>r.json());
  }
};
describe.skipIf(baseline)('Product-path fault matrix',()=>{
  for(const [path,run]of Object.entries(paths)){
    for(const injected of faults){
      it(path+' / '+injected,async()=>{
        mode=injected;
        if(mode==='nokey')vi.stubEnv('OPENAI_COMPATIBLE_API_KEY','');
        let result;
        if(['hang','bodyhang'].includes(mode)){
          vi.useFakeTimers();const pending=run();await vi.advanceTimersByTimeAsync(4100);result=await pending;
        }else result=await run();
        const actual=summarize(result);evidence.gates.push({path,fault:injected,...actual});
        if(injected!=='ok'){
          expect(actual.products).toBe(0);expect(actual.focus).toBe(false);
          expect(actual.reply).not.toContain(seedProducts[0].name);
          expect(actual.clearProducts).toBe(true);
        }else if(path==='legacy_chat')expect(actual.reply).toContain(seedProducts[0].name);
        else if(path==='focus')expect(actual.focus).toBe(true);
      });
    }
  }
});
describe('Review boundary probes',()=>{
  it('counts a full four-answer consultation',async()=>{
    vi.stubEnv('LLM_PROVIDER','openai-compatible');
    let result;const turns=[];
    for(const utterance of ['I have dark spots and dull skin','combination','no','no']){
      calls=[];result=await ask(utterance,result?.slots);
      turns.push({utterance,...summarize(result)});
    }
    evidence.consultations.push({language:'en',turns});
    process.stdout.write('CALLS en full consultation | '+turns.map(t=>t.calls.length).join('+')+'='+turns.reduce((s,t)=>s+t.calls.length,0)+' | products='+result.products.length+'\n');
    expect(result.products.length).toBeGreaterThan(0);
  });
  it.skipIf(baseline)('counts translated consultation and preserves input history',async()=>{
    vi.stubEnv('LLM_PROVIDER','openai-compatible');
    translationMap=new Map([['Je cherche une routine pour ma peau terne','I have dark spots and dull skin'],['mixte','combination'],['non','no']]);
    outbound='Réponse cosmétique synthétique.';
    let result;const turns=[];
    for(const utterance of ['Je cherche une routine pour ma peau terne','mixte','non','non']){
      calls=[];result=await ask(utterance,result?.slots,{language:'fr'});turns.push({utterance,...summarize(result)});
    }
    evidence.consultations.push({language:'fr',turns});
    process.stdout.write('CALLS fr full consultation | '+turns.map(t=>t.calls.length).join('+')+'='+turns.reduce((s,t)=>s+t.calls.length,0)+' | products='+result.products.length+'\n');
    expect(result.slots.shopperTurns).toHaveLength(4);
  });
  it.skipIf(baseline)('does not release a shortened catalogue product name after failed read',async()=>{
    mode='http503';
    const alias=seedProducts[0].name.split(' ').slice(1).join(' ');
    vi.spyOn(Object.getPrototypeOf(providers.getLLMProvider()),'generateAssistantMessage').mockResolvedValue('Try the '+alias+' from '+seedProducts[0].brand+'.');
    const result=await chat(req({messages:[{role:'user',content:'I want a gentle cleanser'}]})).then(r=>r.json());
    evidence.probes.push({name:'legacy-shortened-name',alias,fullName:seedProducts[0].name,...summarize(result)});
    expect(result.message).not.toContain(alias);
  });
  it.skipIf(baseline)('a model referral remains sticky in legacy chat',async()=>{
    const prototype=Object.getPrototypeOf(providers.getLLMProvider());
    vi.spyOn(prototype,'generateAssistantMessage').mockResolvedValue('Consider '+seedProducts[0].name+'.');
    reading={...safe,needsClinician:true};
    const history=[{role:'user',content:'I want help with my skin'}];
    const first=await chat(req({messages:history})).then(r=>r.json());
    reading={...safe};
    const second=await chat(req({messages:[...history,{role:'assistant',content:first.message},{role:'user',content:'Please show the cleanser'}]})).then(r=>r.json());
    evidence.probes.push({name:'legacy-sticky',first:summarize(first),second:summarize(second)});
    expect(second.safety.recommendationAllowed).toBe(false);
  });
  it.skipIf(baseline)('records non-product cancellation and logs',async()=>{
    vi.useFakeTimers();mode='hang';
    const result=await ask('My face looks dull');
    await vi.advanceTimersByTimeAsync(0);
    evidence.probes.push({name:'speculative-cancel',...summarize(result),logs});
    expect(calls.filter(c=>c.kind==='safety')).toHaveLength(1);
    expect(calls[0].signal.aborted).toBe(true);
    process.stdout.write('SPECULATIVE intake | sent=1 | aborted=true | logs='+JSON.stringify(logs)+'\n');
  });
  it.skipIf(baseline)('retry and voice referral persistence',async()=>{
    mode='http503';
    const first=await ask('',{},{product:seedProducts[0].id});
    mode='ok';
    const retried=await ask('',first.slots,{product:seedProducts[0].id});
    reading={...safe,pregnancy:true};
    const referred=await ask('',retried.slots,{product:seedProducts[0].id});
    reading={...safe};
    const last=await ask('Show me the cleanser',referred.slots,{product:seedProducts[0].id});
    evidence.probes.push({name:'retry-and-sticky',first:summarize(first),retried:summarize(retried),referred:summarize(referred),last:summarize(last)});
    expect(first.focus).toBeNull();expect(retried.focus).toBeTruthy();expect(last.phase).toBe('referral');expect(last.focus).toBeNull();
  });
  it('pregnancy and breastfeeding yes answers in context',async()=>{
    const answers=[['en','yes'],['ar','إي'],['ar','نعم أرضع'],['en','yes, nursing'],['ar','إي حامل']];
    for(const [language,answer]of answers){
      calls=[];const result=await ask(answer,{mainConcern:'dry face',skinType:'dry',bodyArea:'face',askedPregnancy:true},{language});
      evidence.probes.push({name:'pregnancy-context',answer,...summarize(result)});
    }
  });
  it.skipIf(baseline)('records language recognition across independent corpus',()=>{
    evidence.language=corpus.map(row=>({id:row.id,expected:row.language,detected:conversationLanguage(row.message,['msa','gulf'].includes(row.language)?'ar':row.language==='arabizi'?'en':row.language)}));
  });
});
describe.skipIf(baseline)('Controlled delay measurements',()=>{
  for(const kind of ['intake','first','retained','focus','legacy_recommend','translated_intake']){
    it(kind+' with 1200 ms model service',async()=>{
      vi.useFakeTimers();delay=1200;otherDelay=1200;
      const started=Date.now();let elapsed;
      let pending;
      if(kind==='intake')pending=ask('My face looks dull');
      else if(kind==='translated_intake'){
        vi.stubEnv('LLM_PROVIDER','openai-compatible');translationMap.set('Je cherche une routine pour ma peau terne','My face looks dull');
        pending=ask('Je cherche une routine pour ma peau terne',{}, {language:'fr'});
      }else pending=paths[kind]();
      const settled=pending.then(result=>{elapsed=Date.now()-started;return result;});
      await vi.advanceTimersByTimeAsync(6000);
      const result=await settled;
      evidence.timings.push({path:kind,mockServiceMs:1200,elapsed,...summarize(result)});
      process.stdout.write('LATENCY '+kind+' | service=1200 | observed='+elapsed+' ms | calls='+calls.length+'\n');
      expect(elapsed).toBeLessThanOrEqual(4000);
    });
  }
});
