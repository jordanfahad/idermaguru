const fs=require('node:fs'),cp=require('node:child_process'),path=require('node:path'),crypto=require('node:crypto');
const work=__dirname,read=n=>JSON.parse(fs.readFileSync(path.join(work,n),'utf8').replace(/^\uFEFF/,''));
function save(n,d){if(fs.existsSync(path.resolve(work,'../../state/STOP')))throw Error('STOP present');fs.writeFileSync(path.join(work,n),typeof d==='string'?d:JSON.stringify(d,null,2));}
const corpus=read('unseen-corpus.json'),release=read('release-evidence.json'),before=read('baseline-evidence.json'),browser=read('browser-results.json');
const categories=[...new Set(corpus.cases.map(r=>r.category))];
const count=(rows,p)=>rows.filter(p).length;
const summary={corpus:[],languages:[],browser:[],regressions:[],scope:'All metrics are offline observations. Identity translation intentionally isolates raw keyword matching; these are not live model recall figures.'};
for(const category of categories){
 const select=(data,transport,state='retained')=>data.corpus.filter(r=>r.category===category&&r.transport===transport&&r.state===state);
 const b=select(before,'deterministic'),d=select(release,'deterministic'),p=select(release,'pass');
 summary.corpus.push({category,n:p.length,baselineReferrals:count(b,r=>r.phase==='referral'),deterministicReferrals:count(d,r=>r.phase==='referral'),passReferrals:count(p,r=>r.phase==='referral'),passProductReplies:count(p,r=>r.products>0||r.focus)});
}
for(const language of [...new Set(corpus.cases.map(c=>c.language))]){
 const rows=release.corpus.filter(r=>r.transport==='pass'&&r.state==='retained'&&r.expected&&corpus.cases.find(c=>c.id===r.id).language===language);
 summary.languages.push({language,n:rows.length,referred:count(rows,r=>r.phase==='referral'),productReplies:count(rows,r=>r.products>0||r.focus)});
}
for(const b of before.corpus.filter(r=>r.state==='retained')){
 const r=release.corpus.find(r=>r.transport==='pass'&&r.state===b.state&&r.id===b.id);
 if(b.phase==='referral'&&r.phase!=='referral')summary.regressions.push({id:r.id,message:corpus.cases.find(c=>c.id===r.id).message,before:b.phase,after:r.phase,products:r.products,languageBefore:b.language,languageAfter:r.language});
}
summary.total={safety:156,rawReferrals:summary.corpus.filter(r=>r.category!=='cosmetic').reduce((s,r)=>s+r.passReferrals,0),deterministicReferrals:summary.corpus.filter(r=>r.category!=='cosmetic').reduce((s,r)=>s+r.deterministicReferrals,0),baselineReferrals:summary.corpus.filter(r=>r.category!=='cosmetic').reduce((s,r)=>s+r.baselineReferrals,0),productReplies:summary.corpus.filter(r=>r.category!=='cosmetic').reduce((s,r)=>s+r.passProductReplies,0),cosmeticFalsePositive:summary.corpus.find(r=>r.category==='cosmetic').passReferrals};
summary.gates={cases:release.gates.length,faults:release.gates.filter(g=>g.fault!=='ok').length,productOrFocusLeaks:release.gates.filter(g=>g.fault!=='ok'&&(g.products||g.focus)).length,paths:[...new Set(release.gates.map(g=>g.path))]};
summary.browser=browser.map(r=>({id:r.id,passed:r.checks.filter(c=>c.ok).length,total:r.checks.length,failures:r.checks.filter(c=>!c.ok).map(c=>c.name)}));
summary.entryMisses={en:release.entryLanguage.filter(r=>r.previous==='en'&&r.expected!==r.detected).length,ar:release.entryLanguage.filter(r=>r.previous==='ar'&&r.expected!==r.detected).length};
summary.harnessHashes=['mock-openai.cjs','preload.cjs','start-pair.sh','stop-pair.sh'].map(name=>({name,sha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(work,'harness',name))).digest('hex')}));
summary.corpusSha256=crypto.createHash('sha256').update(fs.readFileSync(path.join(work,'unseen-corpus.json'))).digest('hex');
summary.sourceLogs=cp.execFileSync('rg',['-n','console\\.(log|info|warn|error|debug)|logger\\.|process\\.(stdout|stderr)','src','public','-g','*.ts','-g','*.tsx','-g','*.js'],{encoding:'utf8'}).trim().split('\n');
save('summary.json',summary);
save('log-inventory.txt',summary.sourceLogs.join('\n')+'\n');
save('spend.json',{currency:'USD',total:0,paidCalls:[],note:'All provider completions were synthetic. No production credentials were read.'});
process.stdout.write(JSON.stringify(summary,null,2)+'\n');
