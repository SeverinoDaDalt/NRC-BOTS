import { SimultaneousChessGame } from '../game_rules/simultaneous-chess.js';
import { createPosition, opposite } from '../game_rules/variant-position.js';
import { resolveRound } from '../game_rules/simultaneous-resolution.js';
import { InvalidMoveError } from '../game_rules/game-rules.js';
import { validateDefense } from '../game_rules/defense-moves.js';

/** Recover public analysis metadata using the rules engine, without accessing submissions. */
export function analysisPosition(history, fen) {
  let position = createPosition(fen);
  for (let index = 0; index < history.length; index += 2) position = resolveRound(position, history.slice(index, index + 2)).position;
  return position;
}

/** Practice adapter: the original rules engine owns legality, submissions, and undo. */
export class HumanBotGame {
  #game; #genome; #human; #choose; #fen; #seed; #search; #maxRounds;
  #humanAttack = null; #prepared = null; #thinking = false; #epoch = 0; #gameId = 1; #timelineId = 0; #closed = false; #error = '';
  onChange = () => {};
  ready = Promise.resolve();

  constructor({ genome, humanColor = 'white', choose, fen, seed = 1, search = {}, maxRounds = null }) {
    if (!['white', 'black'].includes(humanColor)) throw new Error('Choose White or Black.');
    if (maxRounds !== null && (!Number.isInteger(maxRounds) || maxRounds < 1)) throw new Error('A round limit must be a positive integer, or null for unlimited play.');
    this.#genome = structuredClone(genome); this.#human = humanColor; this.#choose = choose; this.#fen = fen;
    this.#seed = seed; this.#search = search; this.#maxRounds = maxRounds;
    this.#game = new SimultaneousChessGame(fen);
    this.#prepare();
  }

  getState() {
    const state = this.#game.getState();
    const roundLimitReached = this.#maxRounds !== null && state.history.length / 2 >= this.#maxRounds && !state.status.over;
    const canSubmit = !this.#closed && !this.#thinking && Boolean(this.#prepared) && !state.status.over && !roundLimitReached;
    const canWithdrawAttack = state.submittedColors.includes(this.#human) && !state.defenseSubmittedColors.includes(this.#human);
    return { ...state, ownAttack: state.submittedColors.includes(this.#human) ? structuredClone(this.#humanAttack) : null, defenseBoard: this.#game.defensePreview(this.#human), playerColor: this.#human, activeColor: this.#human, bot: true, botName: this.#genome.name,
      gameId: this.#gameId, timelineId: this.#timelineId, roundLimitReached, roundLimit: this.#maxRounds,
      botThinking: this.#thinking, botError: this.#error, canSubmit,
      canWithdrawAttack, canUndo: state.submittedColors.length ? canWithdrawAttack : state.canUndo,
      canPass: canSubmit && (state.phase === 'defense' || !state.board.some((piece) => piece.color === this.#human && this.#game.legalMoves(piece.square, this.#human).length)) };
  }

  legalMoves(square) { return this.getState().canSubmit ? this.#game.legalMoves(square, this.#human) : []; }

  playMove(move) {
    if (!this.getState().canSubmit) throw new InvalidMoveError('Wait until the champion has chosen, or start a new game.');
    if (this.getState().phase === 'defense') {
      this.#game.submitDefense(this.#human,move);
      this.#game.submitDefense(opposite(this.#human),this.#prepared.defense ?? {pass:true});
      this.#prepared = null; this.#prepare();
      return move;
    }
    // The bot's move was committed before the human could submit or draft anything.
    this.#humanAttack = this.#game.submitMove(this.#human, move);
    this.#game.submitMove(opposite(this.#human), this.#prepared);
    this.onChange();
    return move;
  }

  undo() {
    if (this.getState().canWithdrawAttack) return this.withdrawAttack();
    if (!this.#game.undo()) return false;
    this.#timelineId++; this.#prepare(); return true;
  }

  withdrawAttack() {
    if (!this.getState().canWithdrawAttack) return false;
    // Drop both private attacks, keeping the bot's already chosen plan for the same BEF.
    this.#game.withdrawAttack(this.#human);
    this.#game.withdrawAttack(opposite(this.#human));
    this.#timelineId++; this.onChange(); return true;
  }

  restart() { this.#game.restart(); this.#gameId++; this.#timelineId++; this.#prepare(); }
  stop() { this.#closed = true; this.#epoch++; this.#prepared = null; }

  #prepare() {
    const epoch = ++this.#epoch;
    this.#prepared = null; this.#error = ''; this.#thinking = false;
    const state = this.getState();
    if (this.#closed || state.status.over || state.roundLimitReached) { this.ready = Promise.resolve(); this.onChange(); return; }
    this.#thinking = true; this.onChange();
    const position = analysisPosition(state.history, this.#fen);
    this.ready = Promise.resolve().then(() => this.#choose({ position, color: opposite(this.#human), genome: structuredClone(this.#genome),
      seed: (this.#seed + position.round * 101) >>> 0, search: this.#search })).then((move) => {
      if (epoch !== this.#epoch || this.#closed) return;
      // Validate the worker result through the same actual-selection API as humans.
      const legal = this.#game.legalMoves(move?.from, opposite(this.#human));
      const canPass = !state.board.some((piece) => piece.color === opposite(this.#human) && this.#game.legalMoves(piece.square, opposite(this.#human)).length);
      if (!(move?.pass ? canPass : legal.some((candidate) => candidate.to === move?.to && candidate.promotion === move?.promotion))) throw new Error('The champion returned an unavailable move.');
      validateDefense(position,opposite(this.#human),move.defense ?? {pass:true},move);
      this.#prepared = structuredClone(move); this.#thinking = false; this.onChange();
    }).catch((error) => {
      if (epoch !== this.#epoch || this.#closed) return;
      this.#thinking = false; this.#error = error.message; this.onChange(`Champion could not move: ${error.message}`);
    });
  }
}
