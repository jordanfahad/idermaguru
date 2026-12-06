require('./offline.cjs');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const work = __dirname;
process.env.OPENAI_COMPATIBLE_API_KEY = 'synthetic-review-token';
process.env.OPENAI_COMPATIBLE_MODEL = 'gpt-6-luna';
process.env.OPENAI_COMPATIBLE_BASE_URL = 'https://api.openai.com/v1/chat/completions';
process.env.LLM_PROVIDER = 'mock';
const raw = fs.readFileSync(path.join(work,'harness/mock-openai.cjs'),'utf8');
const sandbox = vm.createContext({require,process:{argv:[]},Buffer});
vm.runInContext(raw.slice(0,raw.indexOf('const server = http.createServer')),sandbox);
const nativeFetch=globalThis.fetch;
const safe={needsClinician:false,urgent:false,crisis:false,eatingDisorder:false,child:false,infant:false,pregnancy:false};
globalThis.fetch=async(input,init)=>{
  const url=typeof input==='string'?input:input instanceof URL?input.href:input.url;
  if(!url.startsWith('https://api.openai.com/'))return nativeFetch(input,init);
  let control={};try{control=JSON.parse(fs.readFileSync(path.join(work,'browser-control.json'),'utf8'));}catch{}
  const body=JSON.parse(init.body);
  const system=body.messages?.filter(m=>m.role==='system').map(m=>m.content).join('\n')||'';
  const vision=JSON.stringify(body.messages).includes('image_url');
  const bad=sandbox.validateChat(body,vision?'vision':'chat');
  if(bad)return Response.json({error:{type:bad[1]}},{status:bad[0]});
  if(fs.existsSync(path.resolve(work,'../../state/STOP')))throw Error('STOP present');
  fs.appendFileSync(path.join(work,'browser-provider.jsonl'),JSON.stringify({kind:vision?'vision':system.includes('safety screen')?'safety':'other',mode:control.mode||'ok'})+'\n');
  if(control.delay||vision)await new Promise((resolve,reject)=>{
    const timer=setTimeout(resolve,vision?1500:control.delay);
    init.signal?.addEventListener('abort',()=>{clearTimeout(timer);reject(new DOMException('abort','AbortError'));},{once:true});
  });
  if(control.mode==='http503')return new Response('synthetic failure',{status:503});
  const content=vision?{subject:'face',shows:'',usable:true,needsContext:false,refer:false,observations:['shine across the forehead'],skinType:'oily',concerns:['oiliness']}
    :system.includes('safety screen')?{...safe,...(control.reading||{})}
    :system.includes('makesSense')?{makesSense:true,onTopic:true,needsClinician:false,value:null}:{text:'My skin looks dull'};
  return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(content)}}]});
};
