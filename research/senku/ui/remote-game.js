import { InvalidMoveError } from '../game_rules/game-rules.js';

export async function roomRequest(path, { token, data } = {}) {
  // Resolve inside the app mount so /nrc/ works behind a prefix-stripping proxy.
  const base = new URL('../', import.meta.url);
  if (base.port === '8017') base.port = '8018';
  const url = new URL(path.replace(/^\//, ''), base);
  const response = await fetch(url, { method: data === undefined ? 'GET' : 'POST', headers: {
    ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}),
  }, ...(data !== undefined ? { body: JSON.stringify(data) } : {}), signal: AbortSignal.timeout(6000) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Could not reach the host.');
  return result;
}

/** Client projection. It never executes rules or reveals an opponent's submission. */
export class RemoteChessGame {
  #session;
  #state;
  #timer;
  #posting = false;
  #polling = false;
  #closed = false;
  onChange = () => {};

  constructor(session, state) { this.#session = session; this.#state = state; }
  getState() { return structuredClone({ ...this.#state, canSubmit: this.#state.canSubmit && !this.#posting, canUndo:this.#state.canUndo && !this.#posting, controlsBusy:this.#posting, canConfigureControls: !this.#posting }); }
  legalMoves(square) { return this.#state.canSubmit && !this.#posting ? this.#state.availableMoves.filter((move) => move.from === square) : []; }
  start() { this.#timer = setInterval(() => void this.#poll(), 800); }
  stop() { this.#closed = true; clearInterval(this.#timer); }
  #accept(state) {
    if (this.#closed || state.revision < this.#state.revision) return;
    this.#state = state;
    this.onChange();
  }
  async #poll() {
    if (this.#posting || this.#polling || this.#closed) return;
    this.#polling = true;
    try { this.#accept(await roomRequest(`/api/rooms/${this.#session.code}/state`, {token:this.#session.token})); }
    catch (error) { this.#state.canSubmit = false; this.onChange(`Connection lost. Retrying… ${error.message}`); }
    finally { this.#polling = false; }
  }
  playMove(move) {
    if (this.#posting || !this.#state.canSubmit) throw new InvalidMoveError('Wait for the opponent or the next round.');
    this.#posting = true;
    this.#state.canSubmit = false;
    void roomRequest(`/api/rooms/${this.#session.code}/${this.#state.phase === 'defense' ? 'defense' : 'move'}`, {token:this.#session.token, data:{gameId:this.#state.gameId, timelineId:this.#state.timelineId, round:this.#state.moveNumber, move}})
      .then((state) => this.#accept(state))
      .catch(async (error) => {
        if (this.#closed) return;
        // A dropped reply may follow an accepted move; fetch authoritative state,
        // never retry a move into the next round.
        try { this.#accept(await roomRequest(`/api/rooms/${this.#session.code}/state`, {token:this.#session.token})); } catch {}
        this.onChange(error.message);
      }).finally(() => { this.#posting = false; if (!this.#closed) this.onChange(); });
    return move;
  }
  undo() { return this.#state.canWithdrawAttack ? this.#control('withdraw',{gameId:this.#state.gameId,timelineId:this.#state.timelineId,round:this.#state.moveNumber}) : this.#undoAction('request'); }
  declineUndo() { return this.#undoAction('decline'); }
  #undoAction(action) {
    if (!this.#state.canUndo) return;
    return this.#control('undo',{gameId:this.#state.gameId,timelineId:this.#state.timelineId,revision:this.#state.revision,action});
  }
  async rematch() {
    if (!this.#state.canRematch) return;
    return this.#control('rematch',{gameId:this.#state.gameId});
  }
  async #control(action,data) {
    if (this.#posting || this.#closed) return;
    this.#posting = true; this.onChange();
    let message = '';
    try { this.#accept(await roomRequest(`/api/rooms/${this.#session.code}/${action}`, {token:this.#session.token, data})); }
    catch (error) {
      message = error.message;
      try { this.#accept(await roomRequest(`/api/rooms/${this.#session.code}/state`,{token:this.#session.token})); } catch {}
    }
    finally { this.#posting = false; if (!this.#closed) this.onChange(message); }
  }
  restart() { throw new InvalidMoveError('Use Rematch to start a new game with both players’ agreement.'); }
}
