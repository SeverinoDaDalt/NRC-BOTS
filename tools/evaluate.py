"""Run a trusted local candidate against a pinned board of hosted bot versions."""
import argparse
from collections import Counter
import importlib.util
import json
from pathlib import Path
import time
from nrc import DefenseBot,NoDefenseBot
from nrc.client import MatchClient

def evaluate(base,mode,entrypoint,opponents,games=2,max_rounds=50):
    filename,class_name=entrypoint.rsplit(':',1)
    spec=importlib.util.spec_from_file_location('candidate',Path(filename).resolve())
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    candidate=getattr(module,class_name)
    expected=DefenseBot if mode=='defense' else NoDefenseBot
    reports=[]
    for opponent in opponents:
        for game_number in range(games):
            color='white' if game_number%2==0 else 'black';client=MatchClient(base,mode)
            timings=[];started=time.monotonic();report={'opponent':opponent,'color':color,'mode':mode,'rated':False}
            try:
                bot=candidate()
                if not isinstance(bot,expected):raise TypeError('Wrong bot class for mode.')
                state=client.create(name='Local candidate',opponent=opponent,color=color)
                report['rulesFingerprint']=client.observation()['rulesFingerprint']
                while not state['status']['over'] and state['moveNumber']<=max_rounds:
                    if not state['canSubmit']:
                        if time.monotonic()-started>600:raise TimeoutError('Evaluation exceeded ten minutes.')
                        time.sleep(0.25);state=client.state();continue
                    observation=client.observation();begin=time.monotonic();plan=bot.move(observation);timings.append(time.monotonic()-begin)
                    round_number=state['moveNumber'];state=client.move(state,plan)
                    deadline=time.monotonic()+30
                    while state['moveNumber']==round_number and not state['status']['over']:
                        if time.monotonic()>deadline:raise TimeoutError('Opponent did not complete its turn.')
                        if state.get('botError'):raise ValueError(state['botError'])
                        time.sleep(0.25);state=client.state()
                status=state['status'];winner=status['winner']
                report.update(outcome=('win' if winner==color else 'loss' if winner else 'draw') if status['over'] else 'unfinished',
                              reason=status['kind'],rounds=state['moveNumber']-1)
            except Exception as error:
                report.update(outcome='error',error=str(error))
            finally:
                try:client.leave()
                except ValueError:pass
            report['mean_move_seconds']=sum(timings)/len(timings) if timings else None
            report['elapsed_seconds']=time.monotonic()-started;reports.append(report)
    return {'summary':dict(Counter(r['outcome'] for r in reports)),'games':reports}

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--site',default='http://127.0.0.1:8028/nrc');parser.add_argument('--mode',choices=('defense','no-defense'),required=True)
    parser.add_argument('--candidate',required=True,help='file.py:Class');parser.add_argument('--opponent',action='append');parser.add_argument('--games',type=int,default=2);parser.add_argument('--rounds',type=int,default=50)
    args=parser.parse_args();client=MatchClient(args.site,args.mode)
    ids=args.opponent or [b['id'] for b in client.bots()]
    print(json.dumps(evaluate(args.site,args.mode,args.candidate,ids,args.games,args.rounds),indent=2))
