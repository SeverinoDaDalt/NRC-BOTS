import { pieceSvg, PIECE_NAMES } from './pieces.js';
import { bindPieceDragging } from './piece-drag.js';
import { ResultOverlay } from './result-overlay.js';
import { BoardArrows } from './board-arrows.js';
import { BoardEffects } from './board-effects.js';

const capitalize = (value) => value[0].toUpperCase() + value.slice(1);
const opposite = (color) => color === 'white' ? 'black' : 'white';

function statusText(game, requireLock) {
  const color = capitalize(game.activeColor);
  if (game.mode === 'simultaneous') {
    if (game.bot && game.roundLimitReached) return {title:`${game.roundLimit}-round limit reached`,detail:'This practice game is unfinished. Undo a round to explore another move, or start a new game.'};
    if (game.status.kind === 'threefold-repetition') return {title:'Draw by repetition',detail:'The same complete-round position occurred three times, including castling, en passant and freeze eligibility.'};
    if (game.status.over) return { title: game.status.winner ? `${capitalize(game.status.winner)} wins` : 'Both kings captured', detail: game.status.winner ? game.network ? 'The opposing king was captured. Request a rematch to play again.' : 'The opposing king was captured. Undo the round or start a new game.' : 'Both kings were captured in the same round. The game is a draw.' };
    if (game.phase === 'defense') return game.defenseSubmittedColors?.includes(game.playerColor ?? game.activeColor) ? {title:'Defense submitted',detail:'Waiting for your opponent to finish their attack and defense. Both plans stay hidden until resolution.'} : {title:`${color}: defend or skip`,detail:'Preview after your own attack: select an unfrozen defender and a reachable friendly piece or empty square, or skip. A failed attack cancels a guard by or on its frozen piece. You may still change your attack.'};
    if (game.bot) return game.botError ? {title:'Champion unavailable',detail:game.botError} : game.botThinking ? {title:'Champion is choosing',detail:'The bot is choosing from the shared starting board. Your move stays private.'} : {title:`${color}: plan your move`,detail:game.canPass ? 'No selectable attack. Pass, then choose or skip defense.' : requireLock ? 'The champion has chosen privately. Lock your attack, then choose or skip defense before either attack executes.' : 'The champion has chosen privately. Choose an attack destination, then choose or skip defense.'};
    if (game.network && !game.opponentJoined) return {title:'Waiting for opponent', detail:`Share room ${game.roomCode} and the host’s network address. You play ${game.playerColor}.`};
    if (game.network && game.submittedColors.includes(game.playerColor)) return {title:'Move submitted', detail:'Your move is hidden. Waiting for the other player to submit.'};
    if (game.network) return {title:`${color}: plan your move`, detail:requireLock ? 'Lock your attack, then immediately choose or skip defense. No need to wait for the other attack.' : 'Choose your attack, then immediately choose or skip defense. Both plans stay hidden.'};
    return { title: `${color}: plan your move`, detail: game.canPass ? 'No selectable attack. Pass, then choose or skip defense.' : requireLock ? 'Lock your attack, then choose or skip defense before passing to the other player.' : 'Choose your attack, then choose or skip defense before passing to the other player.' };
  }
  switch (game.status.kind) {
    case 'checkmate': return { title: `${capitalize(game.status.winner)} wins`, detail: 'Checkmate. A well-earned finish. Start again or undo to explore another line.' };
    case 'stalemate': return { title: 'Draw by stalemate', detail: `${color} has no legal moves and is not in check.` };
    case 'insufficient-material': return { title: 'Draw', detail: 'Insufficient material to deliver checkmate.' };
    case 'threefold-repetition': return { title: 'Draw by repetition', detail: 'The same position has occurred three times.' };
    case 'fifty-move': return { title: 'Draw · 50-move rule', detail: 'Fifty moves per side without a pawn move or capture.' };
    case 'check': return { title: `${color} is in check`, detail: 'Your king is under attack. Choose a move that gets it to safety.' };
    default: return { title: `${color} to move`, detail: game.history.length ? 'Take your time. You control both sides of the board.' : 'You’re playing both sides. White goes first.' };
  }
}

/** DOM rendering, keyboard navigation, and dialogs; no move validation. */
export class ChessView {
  #document;
  #elements;
  #controller;
  #squares = [];
  #orientation;
  #historyKey = null;
  #result;
  #arrows;
  #effects;

  constructor(document) {
    this.#document = document;
    this.#result = new ResultOverlay(document);
    this.#elements = Object.fromEntries([...document.querySelectorAll('[id]')].map((element) => [element.id, element]));
    this.#arrows = new BoardArrows(this.#elements.board,document,this.#elements['draw-arrows'],this.#elements['clear-arrows']);
    this.#effects = new BoardEffects(this.#elements.board,document);
  }

  bind(controller) {
    this.#controller = controller;
    bindPieceDragging(this.#elements.board, this.#document, controller);
    this.#elements.board.addEventListener('click', (event) => {
      const square = event.target.closest('[data-square]');
      if (square) void controller.selectSquare(square.dataset.square);
    });
    this.#elements.board.addEventListener('keydown', (event) => this.#navigateBoard(event));
    this.#elements.board.addEventListener('focusin', (event) => {
      const target = event.target.closest('[data-square]');
      if (target) for (const square of this.#squares) square.tabIndex = square === target ? 0 : -1;
    });
    this.#elements['undo-button'].addEventListener('click', () => controller.undo());
    this.#elements['decline-undo-button'].addEventListener('click', () => controller.declineUndo());
    this.#elements['flip-button'].addEventListener('click', () => controller.flip());
    this.#elements['new-game-button'].addEventListener('click', () => void controller.newGame());
    this.#elements['rematch-button'].addEventListener('click', () => void controller.rematch());
    this.#elements['lock-move-button'].addEventListener('click', () => controller.lockMove());
    this.#elements['pass-button'].addEventListener('click', () => controller.pass());
    this.#elements['require-lock'].addEventListener('change', (event) => controller.setRequireLock(event.target.checked));
  }

  render({ game, selectedSquare, legalMoves, orientation, busy, message, draft, requireLock = true }) {
    if (orientation !== this.#orientation) this.#buildBoard(orientation);
    const pieces = new Map((game.defenseBoard ?? game.board).map((piece) => [piece.square, piece]));
    const destinations = new Map(legalMoves.map((move) => [move.to, move]));
    this.#elements.board.classList.toggle('defense-phase',game.phase === 'defense');
    const projectedSquares=new Set(game.attackProjection ? [game.attackProjection.to,game.attackProjection.castle?.to].filter(Boolean) : []);
    this.#elements['projection-note'].hidden=!game.attackProjection;
    this.#elements['projection-note'].textContent=game.attackProjection ? `Your private attack projection: ${game.attackProjection.from} → ${game.attackProjection.to}. Waiting for the round to resolve.` : '';
    for (const element of this.#squares) {
      const square = element.dataset.square;
      const piece = pieces.get(square);
      const destination = destinations.get(square);
      const isSelected = selectedSquare === square;
      const inCheck = ['check', 'checkmate'].includes(game.status.kind) && piece?.type === 'k' && piece.color === game.activeColor;
      element.classList.toggle('selected', isSelected);
      element.classList.toggle('projected-piece',projectedSquares.has(square));
      element.classList.toggle('last-move', game.lastMove?.from === square || game.lastMove?.to === square);
      element.classList.toggle('legal-move', Boolean(destination));
      element.classList.toggle('capture-move', Boolean(destination && (piece || destination.captured)));
      element.classList.toggle('in-check', inCheck);
      element.classList.toggle('draft-move', draft?.from === square || draft?.to === square);
      element.classList.toggle('frozen', Boolean(piece?.frozenUntil >= game.moveNumber));
      element.classList.toggle('last-move', game.mode === 'simultaneous' ? game.lastRound.some((move) => move.from === square || move.to === square) : game.lastMove?.from === square || game.lastMove?.to === square);
      element.setAttribute('aria-pressed', String(isSelected));
      element.setAttribute('aria-disabled', String(busy || game.status.over || game.canSubmit === false));
      element.dataset.draggable = String(Boolean(piece && piece.color === game.activeColor && (piece.frozenUntil ?? 0) < game.moveNumber && !busy && !game.status.over && game.canSubmit !== false));
      element.setAttribute('aria-label', `${square}${piece ? `, ${piece.color} ${PIECE_NAMES[piece.type]}` : ', empty'}${piece?.frozenUntil >= game.moveNumber ? ', frozen this round' : ''}${destination ? ', candidate destination' : ''}${inCheck ? ', in check' : ''}`);
      const pieceKey = piece ? `${piece.color}-${piece.type}` : '';
      if (element.dataset.piece !== pieceKey) {
        element.querySelector('.piece-slot').innerHTML = piece ? pieceSvg(piece.type, piece.color) : '';
        element.dataset.piece = pieceKey;
      }
    }
    const status = statusText(game, requireLock);
    this.#elements['game-settings'].hidden = game.mode !== 'simultaneous';
    this.#elements['require-lock'].checked = requireLock;
    this.#elements['require-lock'].disabled = busy || game.controlsBusy;
    this.#elements['settings-help'].textContent = 'Change Lock anytime. This affects your next move; an already submitted move stays submitted.';
    this.#elements['game-status'].textContent = status.title;
    this.#elements['status-detail'].textContent = message || status.detail;
    this.#elements['turn-indicator'].className = `turn-indicator ${game.activeColor}${game.status.over ? ' finished' : ''}`;
    this.#elements['move-number'].textContent = `${game.mode === 'simultaneous' ? 'Round' : 'Move'} ${game.moveNumber}`;
    this.#elements['ply-count'].textContent = `${game.history.length} ${game.history.length === 1 ? 'move' : 'moves'}`;
    const undoRequests = game.undoRequestedColors ?? [];
    const undoRequested = undoRequests.includes(game.playerColor);
    const undoTarget = game.submittedColors?.length ? 'clear the submitted moves for this round' : 'take back the last complete round';
    this.#elements['undo-button'].disabled = busy || !(game.canUndo || draft) || (!draft && undoRequested);
    this.#elements['undo-button'].title = draft ? 'Clear planned move' : game.network ? `Both players must agree to ${undoTarget}` : game.submittedColors?.length ? 'Withdraw locked move' : game.mode === 'simultaneous' ? 'Undo the last complete round' : 'Undo the last move';
    this.#elements['undo-label'].textContent = draft ? 'Clear plan' : game.canWithdrawAttack ? 'Change attack' : game.network ? undoRequested ? 'Undo requested' : undoRequests.length ? 'Accept undo' : 'Request undo' : 'Undo';
    this.#elements['undo-notice'].hidden = !game.network || !undoRequests.length;
    this.#elements['undo-status'].textContent = undoRequested ? `Waiting for your opponent to agree to ${undoTarget}.` : `Your opponent wants to ${undoTarget}.`;
    this.#elements['decline-undo-button'].textContent = undoRequested ? 'Cancel request' : 'Decline undo';
    this.#elements['decline-undo-button'].disabled = busy || game.controlsBusy;
    this.#elements['variant-controls'].hidden = game.mode !== 'simultaneous';
    this.#elements['lock-move-button'].disabled = busy || !draft || game.status.over || game.canSubmit === false;
    this.#elements['lock-move-button'].hidden = !requireLock;
    this.#elements['lock-move-button'].textContent = game.phase === 'defense' ? `Confirm ${game.activeColor} defense` : `Lock ${game.activeColor} move`;
    this.#elements['draft-summary'].textContent = draft ? `${draft.from.toUpperCase()} → ${draft.to.toUpperCase()}${draft.promotion ? ` = ${PIECE_NAMES[draft.promotion]}` : ''} · ${game.phase === 'defense' ? 'Protect this piece' : 'Not locked yet'}` : game.phase === 'defense' ? 'Preview after your attack: choose a defender and friendly piece or empty square, or skip' : requireLock ? 'No move selected' : `${capitalize(game.activeColor)} · Select a destination to submit`;
    this.#elements['pass-button'].hidden = !game.canPass;
    this.#elements['pass-button'].disabled = busy || game.canSubmit === false;
    this.#elements['pass-button'].textContent = game.phase === 'defense' ? 'Skip defense' : 'Pass frozen turn';
    this.#elements['round-results'].replaceChildren();
    if (game.mode === 'simultaneous') for (const move of game.lastRound) {
      const line = this.#document.createElement('p');
      line.textContent = `${capitalize(move.color)}: ${move.san} · ${move.outcome}${move.reason ? ` — ${move.reason}` : ''}${move.defense ? move.defense.pass ? ' · Defense skipped' : ` · Guard ${move.defense.from} → ${move.defense.to}${move.defense.status === 'cancelled' ? ` cancelled: ${move.defense.reason ?? 'guard failed'}` : ''}` : ''}`;
      this.#elements['round-results'].append(line);
    }
    this.#elements['new-game-button'].disabled = busy || game.network;
    const rematch = this.#elements['rematch-button'];
    const requests = game.rematchRequestedColors ?? [];
    rematch.hidden = !game.network;
    rematch.disabled = busy || !game.canRematch || requests.includes(game.playerColor);
    rematch.textContent = requests.includes(game.playerColor) ? 'Rematch requested' : requests.length ? 'Accept rematch' : 'Rematch';
    this.#elements['rematch-status'].textContent = !game.network || !requests.length ? '' : requests.includes(game.playerColor) ? 'Waiting for your opponent to accept the rematch.' : 'Your opponent wants a rematch. Accept to start a fresh game.';
    this.#elements['flip-button'].disabled = busy;
    this.#elements['board-help'].textContent = message || (game.roundLimitReached ? 'Practice limit reached. Undo a round or start a new game.' : game.status.over ? 'Game finished. Undo a move or start fresh.' : draft ? 'Move planned. Lock it in, or select a piece to change it.' : selectedSquare ? `${selectedSquare.toUpperCase()} selected · Choose a highlighted square.` : game.mode === 'simultaneous' ? 'Hints show predictions. Frozen pieces have a blue outline.' : 'Select a piece to see its legal moves.');
    this.#renderPlayer('top-player', opposite(orientation), game);
    this.#renderPlayer('bottom-player', orientation, game);
    this.#renderHistory(game.history);
    this.#elements['last-round-legend'].hidden = game.mode !== 'simultaneous' || !game.lastRound.length;
    this.#arrows.render(game,orientation);
    const resultDelay = this.#effects.render(game,orientation);
    this.#result.render(game,orientation,resultDelay);
  }

  choosePromotion(color, choices) {
    const container = this.#elements['promotion-choices'];
    container.replaceChildren();
    for (const type of ['q', 'r', 'b', 'n'].filter((type) => choices.includes(type))) {
      const button = this.#document.createElement('button');
      button.className = 'promotion-option';
      button.value = type;
      button.setAttribute('aria-label', `Promote to ${PIECE_NAMES[type]}`);
      button.innerHTML = `${pieceSvg(type, color)}<span>${capitalize(PIECE_NAMES[type])}</span>`;
      container.append(button);
    }
    return this.#openDialog(this.#elements['promotion-dialog']).then((value) => choices.includes(value) ? value : null);
  }

  confirmNewGame() {
    return this.#openDialog(this.#elements['new-game-dialog']).then((value) => value === 'confirm');
  }

  #openDialog(dialog) {
    dialog.returnValue = 'cancel';
    return new Promise((resolve) => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true });
      dialog.showModal();
    });
  }

  #buildBoard(orientation) {
    const focused = this.#document.activeElement?.dataset.square;
    const files = orientation === 'white' ? 'abcdefgh' : 'hgfedcba';
    const ranks = orientation === 'white' ? '87654321' : '12345678';
    const fragment = this.#document.createDocumentFragment();
    this.#squares = [];
    for (const [row, rank] of [...ranks].entries()) {
      for (const [column, file] of [...files].entries()) {
        const square = `${file}${rank}`;
        const element = this.#document.createElement('button');
        const isDark = ('abcdefgh'.indexOf(file) + Number(rank)) % 2 === 1;
        element.type = 'button';
        element.className = `square ${isDark ? 'dark' : 'light'}`;
        element.dataset.square = square;
        element.tabIndex = square === (focused || 'e2') ? 0 : -1;
        element.innerHTML = `${column === 0 ? `<span class="rank-label" aria-hidden="true">${rank}</span>` : ''}<span class="piece-slot"></span><span class="move-hint" aria-hidden="true"></span>${row === 7 ? `<span class="file-label" aria-hidden="true">${file}</span>` : ''}`;
        this.#squares.push(element);
        fragment.append(element);
      }
    }
    this.#elements.board.replaceChildren(fragment);
    this.#orientation = orientation;
    if (focused) this.#squares.find((element) => element.dataset.square === focused)?.focus();
  }

  #renderPlayer(id, color, game) {
    const active = color === game.activeColor && !game.status.over && game.canSubmit !== false;
    const captures = game.history.filter((move) => move.color === color).flatMap((move) => move.captures ?? (move.captured ? [move.captured] : []));
    const capturedMarkup = captures.map((type) => pieceSvg(type, opposite(color))).join('');
    const element = this.#elements[id];
    element.classList.toggle('active-player', active);
    element.innerHTML = `<span class="player-avatar ${color}" aria-hidden="true">${pieceSvg('k', color)}</span><div class="player-name"><strong>${capitalize(color)}</strong><span>${game.bot ? color === game.playerColor ? 'You · Human player' : 'Champion bot' : game.network ? color === game.playerColor ? 'You · Network player' : 'Opponent' : 'You · Local player'}</span></div><div class="captured-pieces" aria-label="${captures.length} pieces captured by ${color}">${capturedMarkup}</div><span class="player-state${active ? ' is-active' : ''}">${game.status.over || game.roundLimitReached ? 'Finished' : game.submittedColors?.includes(color) ? 'Submitted' : active ? 'Planning' : 'Waiting'}</span>`;
  }

  #renderHistory(history) {
    // Selection and board flips do not disturb the history's scroll position.
    const key = JSON.stringify(history.map(({color, san}) => [color, san]));
    if (key === this.#historyKey) return;
    this.#historyKey = key;
    const container = this.#elements['move-history'];
    container.replaceChildren();
    this.#elements['history-empty'].hidden = history.length !== 0;
    let row;
    for (const [index, move] of history.entries()) {
      if (index === 0 || move.color === 'white') {
        row = this.#document.createElement('li');
        row.innerHTML = `<span class="history-number">${Math.floor(index / 2) + 1}.</span><span class="white-move">—</span><span class="black-move">—</span>`;
        container.append(row);
      }
      const cell = row.querySelector(`.${move.color}-move`);
      cell.textContent = move.san;
      cell.setAttribute('aria-label', `${capitalize(move.color)} ${move.san}`);
      if (index === history.length - 1) cell.classList.add('latest-move');
    }
    this.#elements['history-scroll'].scrollTop = this.#elements['history-scroll'].scrollHeight;
  }

  #navigateBoard(event) {
    const element = event.target.closest('[data-square]');
    if (!element) return;
    const index = this.#squares.indexOf(element);
    let next = index;
    switch (event.key) {
      case 'ArrowRight': next = Math.floor(index / 8) * 8 + Math.min(7, index % 8 + 1); break;
      case 'ArrowLeft': next = Math.floor(index / 8) * 8 + Math.max(0, index % 8 - 1); break;
      case 'ArrowDown': next = Math.min(63, index + 8); break;
      case 'ArrowUp': next = Math.max(0, index - 8); break;
      case 'Home': next = Math.floor(index / 8) * 8; break;
      case 'End': next = Math.floor(index / 8) * 8 + 7; break;
      case 'Escape': this.#controller.clearSelection(); event.preventDefault(); return;
      default: return;
    }
    event.preventDefault();
    this.#squares[next].focus();
  }
}
