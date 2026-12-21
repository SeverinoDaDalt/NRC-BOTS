import { InvalidMoveError } from '../game_rules/game-rules.js';
import { privateAttackPresentation } from './round-presentation.js';

/** Coordinates local player input. The injected rules own move legality. */
export class LocalGameController {
  #game;
  #view;
  #selected = null;
  #orientation = 'white';
  #busy = false;
  #draft = null;
  #requireLock = true;
  #gameId;
  #timelineId;
  #phase;
  #round;
  #ownAttacks = new Map();

  /** @param {import('../game_rules/game-rules.js').GameRules} game */
  constructor(game, view, { requireLock = true } = {}) {
    this.#game = game;
    this.#view = view;
    this.#orientation = game.getState().playerColor ?? 'white';
    this.#requireLock = requireLock;
  }

  render(message = '') {
    const state = this.#game.getState();
    if (state.gameId !== this.#gameId || state.timelineId !== this.#timelineId || state.moveNumber !== this.#round) this.#ownAttacks.clear();
    if (state.gameId !== this.#gameId || state.timelineId !== this.#timelineId || state.phase !== this.#phase || state.moveNumber !== this.#round) {
      this.#selected = null;
      this.#draft = null;
      this.#gameId = state.gameId;
      this.#timelineId = state.timelineId;
      this.#phase = state.phase;
      this.#round = state.moveNumber;
    }
    const ownAttack=state.ownAttack ?? (state.submittedColors?.includes(state.activeColor) || state.controlsBusy ? this.#ownAttacks.get(state.activeColor) : null);
    const projection=privateAttackPresentation(state,ownAttack);
    this.#view.render({
      game: {...state,attackProjection:projection?.attack,defenseBoard:state.defenseBoard ?? projection?.board ?? this.#game.defensePreview?.(state.activeColor)},
      selectedSquare: this.#selected,
      legalMoves: this.#selected ? this.#game.legalMoves(this.#selected) : [],
      orientation: this.#orientation,
      busy: this.#busy,
      message,
      draft: this.#draft,
      requireLock: this.#requireLock,
    });
  }

  beginDrag(square) {
    const state = this.#game.getState();
    if (this.#busy || state.status.over || state.canSubmit === false || !this.#game.legalMoves(square).length) return false;
    this.#selected = square;
    this.#draft = null;
    this.render();
    return true;
  }

  async dropPiece(from, to) {
    if (this.#selected !== from) return;
    if (to !== from && this.#game.legalMoves(from).some((move) => move.to === to)) await this.selectSquare(to);
    else this.clearSelection();
  }

  async rematch() {
    if (this.#busy) return;
    if (!this.#game.getState().network) return this.newGame();
    this.clearSelection();
    await this.#game.rematch();
  }

  async selectSquare(square) {
    if (this.#busy) return;
    const state = this.#game.getState();
    if (state.status.over || state.canSubmit === false) return;
    if (this.#selected === square) {
      this.#selected = null;
      this.render();
      return;
    }
    const candidates = this.#selected ? this.#game.legalMoves(this.#selected).filter((move) => move.to === square) : [];
    if (candidates.length) {
      let promotion;
      if (candidates.some((move) => move.promotion)) {
        const from = this.#selected;
        this.#busy = true;
        this.render();
        try {
          promotion = await this.#view.choosePromotion(state.activeColor, candidates.map((move) => move.promotion));
        } finally {
          this.#busy = false;
        }
        if (!promotion) { this.render(); return; }
        const current = this.#game.getState();
        if (current.gameId !== state.gameId || current.timelineId !== state.timelineId || current.moveNumber !== state.moveNumber || current.canSubmit === false || this.#selected !== from) {
          this.#selected = null;
          this.#draft = null;
          this.render('The position changed. Choose your move again.');
          return;
        }
      }
      try {
        const move = { from: this.#selected, to: square, ...(promotion ? { promotion } : {}) };
        if (state.mode === 'simultaneous' && this.#requireLock) this.#draft = move;
        else this.#submit(move);
        this.#selected = null;
        this.render();
      } catch (error) {
        if (!(error instanceof InvalidMoveError)) throw error;
        this.render(error.message);
      }
      return;
    }
    const piece = (state.defenseBoard ?? this.#game.defensePreview?.(state.activeColor) ?? state.board).find((piece) => piece.square === square);
    if (piece?.color === state.activeColor) {
      this.#draft = null;
      this.#selected = square;
      this.render();
    } else {
      this.render(this.#selected ? 'Choose a highlighted square, or select another piece.' : `Select a ${state.activeColor} piece to move.`);
    }
  }

  clearSelection() {
    if (this.#busy) return;
    this.#selected = null;
    this.#draft = null;
    this.render();
  }

  undo() {
    if (this.#busy) return;
    if (!this.#draft) {
      const state = this.#game.getState();
      if (state.canWithdrawAttack && this.#game.withdrawAttack) this.#game.withdrawAttack(state.activeColor);
      else this.#game.undo();
    }
    this.#draft = null;
    this.#selected = null;
    this.render();
  }

  declineUndo() {
    if (this.#busy || !this.#game.getState().network) return;
    void this.#game.declineUndo();
  }

  flip() {
    if (this.#busy) return;
    this.#orientation = this.#orientation === 'white' ? 'black' : 'white';
    this.render();
  }

  async newGame() {
    if (this.#busy) return;
    if (this.#game.getState().canUndo || this.#draft) {
      this.#busy = true;
      this.render();
      let confirmed;
      try { confirmed = await this.#view.confirmNewGame(); }
      finally { this.#busy = false; }
      if (!confirmed) { this.render(); return; }
    }
    this.#game.restart();
    this.#selected = null;
    this.#draft = null;
    this.render();
  }

  lockMove() {
    if (this.#busy || !this.#draft) return;
    try {
      this.#submit(this.#draft);
      this.#draft = null;
      this.#selected = null;
      this.render();
    } catch (error) {
      if (!(error instanceof InvalidMoveError)) throw error;
      this.render(error.message);
    }
  }

  pass() {
    if (this.#busy || !this.#game.getState().canPass) return;
    this.#submit({ pass: true });
    this.#draft = null;
    this.#selected = null;
    this.render();
  }

  #submit(input) {
    const state=this.#game.getState();
    const attack=state.phase !== 'defense' && (input.pass ? {pass:true,color:state.activeColor} : this.#game.legalMoves(input.from).find((move)=>move.to===input.to&&move.promotion===input.promotion));
    const result=this.#game.playMove(input);
    if(attack)this.#ownAttacks.set(state.activeColor,structuredClone(attack));
    return result;
  }

  setRequireLock(enabled) {
    const state = this.#game.getState();
    if (this.#busy || state.controlsBusy) return;
    this.#requireLock = Boolean(enabled);
    this.#selected = null;
    this.#draft = null;
    this.render(this.#requireLock ? 'Lock enabled for your next move.' : 'Lock disabled. Choose a destination to submit your next move.');
  }
}
