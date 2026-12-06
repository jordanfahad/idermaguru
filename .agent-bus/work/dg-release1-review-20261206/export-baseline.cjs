const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const root=process.cwd(),work=path.join(root,'.agent-bus/work/dg-release1-review-20261206');
function gate(){if(fs.existsSync(path.join(root,'.agent-bus/state/STOP')))throw Error('STOP present');}
gate();
const files=cp.execFileSync('git',['ls-tree','-r','--name-only','facf86f','--','src'],{encoding:'utf8'}).trim().split('\n');
for(const file of files){gate();const target=path.resolve(work,'baseline',file);if(!target.startsWith(path.resolve(work,'baseline')+path.sep))throw Error('Path escaped review workspace');fs.mkdirSync(path.dirname(target),{recursive:true});gate();fs.writeFileSync(target,cp.execFileSync('git',['show','facf86f:'+file],{maxBuffer:20*1024*1024}));}
process.stdout.write('Exported '+files.length+' source files from facf86f under task work. No branch switch.\n');
