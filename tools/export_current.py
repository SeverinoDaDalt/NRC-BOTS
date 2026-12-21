"""Export existing champions as independently installable Python-contract bots."""
import argparse
import json
from pathlib import Path
import shutil
import hashlib
import re

ADAPTER='''import json, os, subprocess
from pathlib import Path
from nrc import DefenseBot, NoDefenseBot
class EvolvedBot(DefenseBot, NoDefenseBot):
    def move(self, observation):
        root=Path(__file__).resolve().parent
        result=subprocess.run([os.environ.get("NRC_NODE","node"),"--jitless","--max-old-space-size=48",str(root/"policy-runner.mjs")],
            input=json.dumps(dict(observation)),text=True,capture_output=True,timeout=max(0.1,float(os.environ.get("NRC_MOVE_SECONDS","30"))-2),check=True)
        move=json.loads(result.stdout)
        if observation["mode"]=="defense":
            return {"attack":{k:v for k,v in move.items() if k!="defense"},"defense":move.get("defense")}
        return move
'''
RUNNER='''import {readFileSync} from 'node:fs';
import {chooseMove} from './bot/policy.js';
import {Random} from './bot/random.js';
const observation=JSON.parse(readFileSync(0,'utf8')), genome=JSON.parse(readFileSync(new URL('./champion.json',import.meta.url))).genome;
const seed=(observation.round*101+17)>>>0;
process.stdout.write(JSON.stringify(chooseMove(observation.position,observation.color,genome,new Random(seed),{candidates:6,iterations:80,depth:genome.searchDepth??1,continuationCandidates:2,guards:2,continuationGuards:1})));
'''


HOSTED_ADAPTER = '''import json, os, subprocess
from pathlib import Path
from nrc import NoDefenseBot
class EvolvedBot(NoDefenseBot):
    def move(self, observation):
        root=Path(__file__).resolve().parent
        process=subprocess.Popen([os.environ.get("NRC_NODE","node"),"--max-old-space-size=24","--max-semi-space-size=1","--optimize-for-size","--no-concurrent-recompilation",str(root/"policy-runner.mjs")],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True)
        plan=None
        try:
            process.stdin.write(json.dumps(dict(observation)));process.stdin.close()
            for line in process.stdout:
                value=json.loads(line)
                if 'progress' in value:observation.progress(value['progress']['completed'],value['progress']['total'])
                elif 'plan' in value:plan=value['plan']
                else:raise ValueError('Invalid policy result.')
            if process.wait()!=0 or plan is None:raise ValueError('Policy did not finish.')
            return plan
        finally:
            if process.poll() is None:process.kill()
            process.wait();process.stdout.close()
'''

def progress_policy(text):
    before="    const children = white.map((a) => black.map((b) => {"
    after="    let completed=0;const total=white.length*black.length;\n    if(!ply)options.onProgress?.({completed,total});\n"+before
    if before not in text:raise ValueError('Unsupported depth-three policy for progress instrumentation.')
    text=text.replace(before,after)
    before="      return visit(resolveRound(state, [a, b]).position, remaining - 1, ply + 1);"
    after="      const child=visit(resolveRound(state, [a, b]).position, remaining - 1, ply + 1);\n      if(!ply)options.onProgress?.({completed:++completed,total});\n      return child;"
    if before not in text:raise ValueError('Unsupported search recursion.')
    return text.replace(before,after)

def dogg_name(genome,run,mode):
    match=re.search(r'-(\d+)$',genome['id'].rsplit('/',1)[-1])
    serial=match[1] if match else hashlib.sha256(genome['id'].encode()).hexdigest()[:8]
    return f"DOGG-{run[2:10].replace('-','')}-{'D' if mode=='defense' else 'N'}{serial}-{hashlib.sha256(run.encode()).hexdigest()[:6]}"

HOSTED_RUNNER = "import {readFileSync} from 'node:fs';\nimport {chooseMove} from './bot/policy.js';\nimport {Random} from './bot/random.js';\nconst observation=JSON.parse(readFileSync(0,'utf8')), genome=JSON.parse(readFileSync(new URL('./champion.json',import.meta.url))).genome;\nconst seed=(observation.round*101+17)>>>0;\nconst plan=chooseMove(observation.position,observation.color,genome,new Random(seed),{candidates:6,iterations:80,depth:genome.searchDepth??1,continuationCandidates:2,guards:2,continuationGuards:1,onProgress:(value)=>process.stdout.write(JSON.stringify({progress:value})+'\\n')});\nprocess.stdout.write(JSON.stringify({plan})+'\\n');\n"


HOSTED_DEFENSE_ADAPTER = HOSTED_ADAPTER.replace('from nrc import NoDefenseBot','from nrc import DefenseBot').replace('class EvolvedBot(NoDefenseBot):','class EvolvedBot(DefenseBot):').replace('            return plan','            return {"attack":{k:v for k,v in plan.items() if k!="defense"},"defense":plan.get("defense")}')
HOSTED_BOTH_RUNNER = HOSTED_RUNNER.replace('const plan=chooseMove(', 'let lastProgress=-1;\nconst plan=chooseMove(').replace("onProgress:(value)=>process.stdout.write(JSON.stringify({progress:value})+'\\n')", "onProgress:(value)=>{const percent=Math.floor(100*value.completed/value.total);if(percent!==lastProgress){lastProgress=percent;process.stdout.write(JSON.stringify({progress:value})+'\\n');}}")

def enable_temperature(bundle):
    """Instrument the final policy sample in a hosted bundle."""
    file = bundle / 'bot/random.js'
    source = file.read_text()
    signature = 'export function sample(probabilities, rng) {'
    if signature not in source:
        raise ValueError(f'Unsupported sampler in {bundle.name}')
    file.write_text(source.replace(signature, """export function sample(probabilities, rng, temperature = 1) {
  if (temperature !== 1) {
    const peak = Math.max(...probabilities);
    const greedy = probabilities.indexOf(peak);
    if (temperature === 0) return greedy;
    const logPeak = Math.log(peak);
    const weights = probabilities.map(p => p > 0
      ? Math.exp((Math.log(p) - logPeak) / temperature)
      : 0);
    let remaining = rng.next() * weights.reduce((sum, weight) => sum + weight, 0);
    for (let index = 0; index < weights.length; index++) {
      if (remaining < weights[index]) return index;
      remaining -= weights[index];
    }
    return greedy;
  }""", 1))
    for file in bundle.glob('bot/*policy.js'):
        source = file.read_text()
        updated = source.replace('sample(strategy[color], rng)', 'sample(strategy[color], rng, options.temperature)')
        updated = updated.replace(
            'sample(solveMatrix(matrix, options.iterations ?? 80)[color], rng)',
            'sample(solveMatrix(matrix, options.iterations ?? 80)[color], rng, options.temperature)',
        )
        if 'sample(' in source and source == updated:
            raise ValueError(f'Unsupported policy sampling call in {file}')
        file.write_text(updated)
    file = bundle / 'policy-runner.mjs'
    source = file.read_text()
    if '{candidates:6,' not in source:
        raise ValueError(f'Unsupported runner in {bundle.name}')
    file.write_text(source.replace('{candidates:6,', '{temperature:observation.temperature??1,candidates:6,', 1))


def export(project,target,hosted_no_defense=False,hosted=False,leader_only=False):
    catalog=json.loads((project/'bot/data/active-runs.json').read_text())
    outputs=[]
    for mode,entry in catalog['modes'].items():
        source=Path(entry['source']);data_dir=Path(entry['dataDir'])
        pool=data_dir/'champions.json'
        if pool.exists() and not leader_only:
            bundle=json.loads(pool.read_text())
            exports=[{'rulesVersion':bundle['rulesVersion'],'rulesFingerprint':bundle['rulesFingerprint'],'runId':bundle['runId'],**item} for item in bundle['champions']]
        else:
            exports=[json.loads((data_dir/'champion.json').read_text())]
        for data in exports:
            genome=data['genome']
            if entry.get('family')!='SENKU':
                genome={**genome,'name':dogg_name(genome,data['runId'],mode)};data={**data,'genome':genome}
            identity=f"evolved-{mode}-{genome['name'].lower()}"
            pi_runtime=(hosted or hosted_no_defense and mode=='no-defense') and genome.get('searchDepth')==3
            if pi_runtime:identity+='-full-v6-temp-v1' if hosted else '-full-v5'
            if entry.get('family')!='SENKU':identity+='-canonical-v3'
            dest=target/identity
            if dest.exists():raise ValueError(f'Refusing to overwrite {dest}')
            dest.mkdir(parents=True)
            shutil.copytree(source/'game_rules',dest/'game_rules',ignore=shutil.ignore_patterns('*.test.js'))
            (dest/'bot').mkdir()
            for name in ('policy.js','random.js','genomes.js','mode.js','dogg-policy.js'):
                if (source/'bot'/name).exists():shutil.copy2(source/'bot'/name,dest/'bot'/name)
            (dest/'champion.json').write_text(json.dumps(data,indent=2)+'\n')
            adapter=ADAPTER;runner=RUNNER
            if pi_runtime:
                adapter=HOSTED_DEFENSE_ADAPTER if mode=='defense' else HOSTED_ADAPTER
                runner=HOSTED_BOTH_RUNNER if hosted else HOSTED_RUNNER
                (dest/'bot/policy.js').write_text(progress_policy((dest/'bot/policy.js').read_text()))
            (dest/'adapter.py').write_text(adapter);(dest/'policy-runner.mjs').write_text(runner)
            if pi_runtime and hosted:enable_temperature(dest)
            (dest/'package.json').write_text('{"type":"module","private":true}\n')
            (dest/'bot.json').write_text(json.dumps({'id':identity,'name':genome['name'],'entrypoint':'adapter.py:EvolvedBot',
                'modes':[mode],'fingerprints':{mode:entry['rulesFingerprint']},'provenance':{'runId':data['runId'],'genomeId':genome['id'],'family':entry.get('family','DOGG')}},indent=2)+'\n')
            if pi_runtime:
                manifest=json.loads((dest/'bot.json').read_text());manifest['moveSeconds']=900 if mode=='defense' else 300
                if hosted:
                    manifest['supportsTemperature'] = True
                    if entry.get('family') == 'SENKU':
                        manifest['name'] = re.sub(r'-[a-f0-9]{6}$', '', genome['name'])
                (dest/'bot.json').write_text(json.dumps(manifest,indent=2)+'\n')
            outputs.append(str(dest))
    return outputs

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--project',type=Path,default=Path(__file__).resolve().parents[1]);parser.add_argument('--output',type=Path,required=True)
    parser.add_argument('--hosted-no-defense',action='store_true',help='Export full depth-three no-defense search with JIT and a five-minute owner budget; training unchanged.')
    parser.add_argument('--hosted',action='store_true',help='Export both modes with full search and bounded progress; defense allows 15 minutes, no-defense 5 minutes per move.')
    parser.add_argument('--leader-only',action='store_true',help='Snapshot the dashboard leader from champion.json in each mode.')
    args=parser.parse_args();print('\n'.join(export(args.project,args.output,args.hosted_no_defense,args.hosted,args.leader_only)))
