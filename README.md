# NRC-BOTS

Python examples and SENKU bot research for the [NRC engine](https://github.com/SeverinoDaDalt/NRC).

## Run a local match

Use Node.js 20 or later and Python 3.10 or later. Clone the repositories side by
side, then run either game mode from the NRC-BOTS checkout.

```sh
git clone https://github.com/SeverinoDaDalt/NRC.git
git clone https://github.com/SeverinoDaDalt/NRC-BOTS.git
cd NRC-BOTS
PYTHONPATH=../NRC/sdk/python python3 examples/play_local.py --mode defense
PYTHONPATH=../NRC/sdk/python python3 examples/play_local.py --mode no-defense
```

The default matchup uses two random bots. Copy [`random_bot.py`](examples/random_bot.py)
and implement `move`, then pass `--candidate my_bot.py:MyBot` to play white
against the random bot. The [NRC bot contract](https://github.com/SeverinoDaDalt/NRC/blob/main/docs/BOT_API.md)
describes the observation, legal attacks, and optional defense. Use `--nrc-root`
if the engine checkout is elsewhere.

## Research

[`research/senku/`](research/senku) contains the three-round search, evolutionary
trainer, and local dashboard. `npm test` runs the trainer regression tests in
both modes with generated fixtures and the sibling NRC checkout. The trainer
uses three fixed baselines and a five-champion league. Training runs and saved
models are local data. `npm run train` resumes a configured local run and
requires its run registry.
