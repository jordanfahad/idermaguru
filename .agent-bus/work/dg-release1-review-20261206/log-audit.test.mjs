import {it,expect,vi,afterEach,afterAll} from 'vitest';
import {writeFileSync,existsSync} from 'node:fs';
import {logModelFailure,resolveChatModel} from '@/lib/openai-models';
import {startProductSafety} from '@/services/product-safety';
import {translateInbound} from '@/services/inbound-translation';
import {withBudget} from '@/services/llm/budget';
import {POST as clientLog} from '@/app/api/voice-agent/client-log/route';
import {POST as sync} from '@/app/api/shopify/sync/route';
const {sentinel}=vi.hoisted(()=>({sentinel:'SYNTHETIC_PRIVATE_SENTINEL'}));
vi.mock('next/headers',()=>({cookies:async()=>{throw Error(sentinel);}}));
vi.mock('@/lib/supabase/server',()=>({getSupabaseAdmin:()=>null}));
vi.mock('@/server/db',()=>({getPrisma:()=>null,getTenantPrisma:()=>null}));
const evidence=[];
const request=data=>new Request('http://localhost/review',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});
afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks();vi.unstubAllGlobals();vi.unstubAllEnvs();});
afterAll(()=>{if(existsSync('.agent-bus/state/STOP'))throw Error('STOP present');writeFileSync('.agent-bus/work/dg-release1-review-20261206/log-evidence.json',JSON.stringify(evidence,null,2));});
it('redacts arbitrary model and upstream error values from model failure logs',()=>{
 const log=vi.spyOn(console,'error').mockImplementation(()=>{});
 for(const operation of ['llm','vision','TTS','STT'])logModelFailure(operation,sentinel,503,'server_error');
 const actual=log.mock.calls.map(c=>c.join(' '));evidence.push({name:'model-failure',actual});
 expect(actual.join('\n')).not.toContain(sentinel);expect(actual.every(l=>l.includes('"model":"custom-model"'))).toBe(true);
});
it('remap notices contain only a hardcoded replacement',()=>{
 const log=vi.spyOn(console,'info').mockImplementation(()=>{});
 resolveChatModel(' gpt-4o ');resolveChatModel('gpt-4o');
 evidence.push({name:'remap',actual:log.mock.calls});
 expect(log.mock.calls.flat().join(' ')).not.toContain('gpt-4o');
});
it('gate and translation logs exclude request, model text, and response errors',async()=>{
 vi.stubEnv('OPENAI_COMPATIBLE_API_KEY','synthetic-token');vi.stubEnv('OPENAI_COMPATIBLE_MODEL',sentinel);
 const log=vi.spyOn(console,'info').mockImplementation(()=>{});
 vi.stubGlobal('fetch',vi.fn(async()=>Response.json({error:sentinel},{status:503})));
 await startProductSafety([{original:sentinel,english:sentinel}],{freeText:sentinel}).result;
 await translateInbound(sentinel,'fr');
 evidence.push({name:'gate-and-translation',actual:log.mock.calls});
 expect(log.mock.calls.flat().join(' ')).not.toContain(sentinel);
});
it('budget message is fixed even if pending work contains private text',async()=>{
 vi.useFakeTimers();const log=vi.spyOn(console,'info').mockImplementation(()=>{});
 const task=withBudget(new Promise(()=>{}),100,undefined,'readAnswer');
 await vi.advanceTimersByTimeAsync(100);await task;
 evidence.push({name:'budget',actual:log.mock.calls});
 expect(log).toHaveBeenCalledWith('llm budget exceeded {readAnswer}');
});
it('client allowlists remove strings and unknown detail fields',async()=>{
 const log=vi.spyOn(console,'log').mockImplementation(()=>{});
 await clientLog(request({event:'line-played',detail:{chars:12,private:sentinel,text:sentinel}}));
 await clientLog(request({event:sentinel,detail:{chars:12}}));
 await clientLog(request({event:'transcribe-failed',detail:{status:502,bytes:3,ms:5,text:sentinel}}));
 evidence.push({name:'client-allowlist',actual:log.mock.calls});
 expect(log).toHaveBeenCalledTimes(2);expect(log.mock.calls.flat().join(' ')).not.toContain(sentinel);
});
it('records the unchanged raw-error sink in manual sync',async()=>{
 const log=vi.spyOn(console,'error').mockImplementation(()=>{});
 const response=await sync(request({shop:'synthetic.myshopify.com'}));
 const actual=log.mock.calls.map(c=>c.map(x=>x instanceof Error?x.message:String(x)).join(' '));
 evidence.push({name:'existing-sync-raw-error',status:response.status,actual});
 process.stdout.write('RAW LOG PROBE | '+actual.join(' | ')+'\n');
 expect(actual.join('\n')).toContain(sentinel);
});
