/** Presentation only: the rules supply the result, the viewer supplies the side. */
export function resultPresentation(status, color) {
  if (!status.over) return null;
  if (!status.winner) return {kind:'draw',title:'DRAW',accent:'引分',detail:status.kind === 'threefold-repetition' ? 'The same position appeared three times.' : 'Two kings. One final clash.'};
  return status.winner === color
    ? {kind:'win',title:'YOU WIN',accent:'勝利',detail:'Your final move. Your victory.'}
    : {kind:'lose',title:'YOU LOSE',accent:'敗北',detail:'The battle ends. The rematch awaits.'};
}

/** A dismissed result stays dismissed through network polling. */
export class ResultOverlay {
  #dialog;
  #title;
  #accent;
  #detail;
  #shown = null;
  #timer;

  constructor(document) {
    this.#dialog = document.getElementById('result-dialog');
    this.#title = document.getElementById('result-title');
    this.#accent = document.getElementById('result-accent');
    this.#detail = document.getElementById('result-detail');
  }

  render(game, perspective, delay = 0) {
    const result = resultPresentation(game.status,game.playerColor ?? perspective);
    if (!result) {
      this.#shown = null;
      clearTimeout(this.#timer);
      if (this.#dialog.open) this.#dialog.close();
      return;
    }
    const key = `${game.gameId ?? 'local'}:${game.timelineId ?? 0}:${game.moveNumber}:${game.status.winner}`;
    if (key === this.#shown) return;
    clearTimeout(this.#timer);
    this.#shown = key;
    this.#dialog.dataset.result = result.kind;
    this.#title.textContent = result.title;
    this.#accent.textContent = result.accent;
    this.#detail.textContent = result.detail;
    if (!this.#dialog.open) {
      if (delay) this.#timer=setTimeout(()=>this.#dialog.showModal(),delay);
      else this.#dialog.showModal();
    }
  }
}
