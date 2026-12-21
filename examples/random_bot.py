"""Examples use the host's public observation and canonical rules helpers."""
import random
from nrc import DefenseBot,NoDefenseBot,TurnPlan

class RandomNoDefenseBot(NoDefenseBot):
    def move(self,observation):
        return random.choice(observation['legal_attacks']) if observation['legal_attacks'] else {'pass':True}

class RandomDefenseBot(DefenseBot):
    def move(self,observation):
        attack=random.choice(observation['legal_attacks']) if observation['legal_attacks'] else {'pass':True}
        guards=observation.preview(attack)['legal_defenses']
        return TurnPlan(attack,random.choice(guards) if guards else None)
