"""Play a candidate against a random bot through the local NRC engine."""

import argparse
import json
from pathlib import Path
import runpy

from nrc import DefenseBot, NoDefenseBot, to_wire
from nrc.engine import Engine

from random_bot import RandomDefenseBot, RandomNoDefenseBot


class LocalObservation(dict):
    def __init__(self, engine, session, color):
        self.engine = engine
        self.session = session
        self.color = color
        super().__init__(engine.call("observation", session=session, color=color))

    def preview(self, attack):
        return self.engine.call(
            "preview", session=self.session, color=self.color, attack=to_wire(attack)
        )


def play(engine, mode, white, black, max_rounds):
    session = engine.call("create", mode=mode)["id"]
    try:
        state = engine.call("public", session=session)
        for _ in range(max_rounds):
            if state["status"]["over"]:
                break
            for color, bot in (("white", white), ("black", black)):
                observation = LocalObservation(engine, session, color)
                engine.call(
                    "plan", session=session, color=color, plan=to_wire(bot.move(observation))
                )
            state = engine.call("public", session=session)
        status = state["status"]
        return {
            "mode": mode,
            "rounds": state["moveNumber"] - 1,
            "outcome": status["kind"] if status["over"] else "unfinished",
            "winner": status["winner"],
        }
    finally:
        if engine.process.poll() is None:
            engine.call("close", session=session)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mode", choices=("defense", "no-defense"), required=True)
    parser.add_argument("--rounds", type=int, default=20)
    parser.add_argument("--candidate", help="White bot in file.py:Class form")
    parser.add_argument(
        "--nrc-root", type=Path, default=Path(__file__).resolve().parents[2] / "NRC"
    )
    args = parser.parse_args()
    if args.rounds < 1:
        parser.error("--rounds must be positive")

    base, random_bot = (
        (DefenseBot, RandomDefenseBot)
        if args.mode == "defense"
        else (NoDefenseBot, RandomNoDefenseBot)
    )
    white = random_bot()
    if args.candidate:
        filename, separator, class_name = args.candidate.rpartition(":")
        if not separator or not filename or not class_name:
            parser.error("--candidate must use file.py:Class")
        white = runpy.run_path(filename)[class_name]()
        if not isinstance(white, base):
            parser.error(f"the candidate must implement {base.__name__}")

    engine = Engine(root=args.nrc_root)
    try:
        print(json.dumps(play(engine, args.mode, white, random_bot(), args.rounds), indent=2))
    finally:
        engine.close()


if __name__ == "__main__":
    main()
