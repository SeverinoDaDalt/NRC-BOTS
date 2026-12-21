import {readFile,writeFile,mkdir,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {assembleSource,project} from './senku-source.mjs';
import {selectBaselines} from '../research/senku/bot/baselines.js';
const prepareOnly=process.argv.includes('--prepare-only');
const path=join(project,'runtime-data/active-runs.json');
let registry;
try {
  registry=JSON.parse(await readFile(path,'utf8'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  console.error('Training requires an existing local run registry. See README.md for the bot quickstart.');
  process.exit(1);
}
const dogg=JSON.parse(await readFile(join(project,'runtime-data/dogg-runs-20261215.json'),'utf8'));
if(!Object.values(registry.modes).every(r=>r.family==='SENKU')){
 const modes={};
 for(const [index,mode] of ['defense','no-defense'].entries()){
  const previous=dogg.modes[mode],directory=join(project,`runtime-data/runs/20261215-SENKU-${mode}`),source=join(directory,'source'),dataDir=join(directory,'data');
  try{await readFile(join(dataDir,'checkpoint.json'));throw new Error('SENKU checkpoint already exists; refusing an implicit reset.');}catch(error){if(error.code!=='ENOENT')throw error;}
  await assembleSource(source,mode,previous);await mkdir(dataDir,{recursive:true});
  const {rulesFingerprint}=await import(pathToFileURL(join(source,'bot/training-server.js')));const fingerprint=await rulesFingerprint();
  const checkpoint=JSON.parse(await readFile(join(previous.dataDir,'checkpoint.json'),'utf8'));
  const baselines=selectBaselines(checkpoint,mode,fingerprint);await writeFile(join(dataDir,'baselines.json'),JSON.stringify(baselines,null,2)+'\n');
  const {createEvolution}=await import(pathToFileURL(join(source,'bot/evolution.js')));
  const runId=`SENKU-261215-${mode}-${createHash('sha256').update(source).digest('hex').slice(0,6)}`;
  const state=createEvolution({seed:2026121501+index,mode,family:'SENKU',date:'261215',depth:3,parallelGames:3},runId,fingerprint,baselines.models);
  state.status='ready';await writeFile(join(dataDir,'checkpoint.json'),JSON.stringify(state));
  const record={mode,family:'SENKU',date:'261215',runId,source,dataDir,port:mode==='defense'?8011:8015,service:`nrc-senku-261215-${mode}.service`,rulesVersion:previous.rulesVersion,rulesFingerprint:fingerprint,
   config:state.config,status:'ready',dashboard:`http://localhost:${mode==='defense'?8011:8015}/`,previousRunId:previous.runId,previousDashboard:`http://localhost:${mode==='defense'?8019:8021}/`,approval:'User requested fresh SENKU depth-3 five-champion runs in both modes; qualification 3 wins out of 5.'};
  await writeFile(join(directory,'run-plan.json'),JSON.stringify(record,null,2)+'\n');
  modes[mode]=record;
 }
 registry={defaultMode:'defense',modes,historicalModes:Object.fromEntries(Object.entries(dogg.modes).map(([m,r])=>[m,{...r,family:'DOGG',status:'archived',port:m==='defense'?8019:8021,dashboard:`http://localhost:${m==='defense'?8019:8021}/`}])),policy:'PC-only SENKU training. Fixed DOGG baselines. Pi publication stays manual.'};
 await writeFile(path,JSON.stringify(registry,null,2)+'\n');
 await writeFile(join(project,'runtime-data/active-run.json'),JSON.stringify(modes.defense,null,2)+'\n');
 await writeFile(join(project,'runtime-data/no-defense-run.json'),JSON.stringify(modes['no-defense'],null,2)+'\n');
 const catalogPath=join(project,'runtime-data/run-catalog.json'),catalog=JSON.parse(await readFile(catalogPath,'utf8'));
 catalog.previousActiveModes=registry.historicalModes;catalog.activeModes=modes;catalog.active=modes.defense;catalog.trainingFamily='SENKU';
 for(const archived of catalog.archives??[])archived.family='DOGG';await writeFile(catalogPath,JSON.stringify(catalog,null,2)+'\n');
}
if(!prepareOnly){
 for(const r of Object.values(registry.modes)){
  if(spawnSync('systemctl',['--user','is-active','--quiet',r.service]).status!==0){
   const args=['--user','--collect',`--unit=${r.service}`,'--property=Restart=on-failure','--property=RestartSec=5','--property=TimeoutStopSec=45','--property=CPUQuota=300%','--property=MemoryMax=3G',`--working-directory=${r.source}`,process.execPath,join(r.source,'bot/training-server.js'),'--port',String(r.port),'--data-dir',r.dataDir];
   const result=spawnSync('systemd-run',args,{stdio:'inherit'});if(result.status)throw new Error('SENKU service launch failed.');
  }
  r.status='running';
 }
 await writeFile(path,JSON.stringify(registry,null,2)+'\n');
}
console.log(JSON.stringify({prepared:true,started:!prepareOnly,modes:registry.modes},null,2));
