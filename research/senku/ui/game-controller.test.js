import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StandardChessGame } from '../game_rules/standard-chess.js';
import { LocalGameController } from './game-controller.js';

function setup(fen) {
  const game = new StandardChessGame(fen);
  const view = { render(state) { this.state = state; }, async choosePromotion() { return 'n'; }, async confirmNewGame() { return true; } };
  const controller = new LocalGameController(game, view);
  controller.render();
  return { game, view, controller };
}

test('select, reject invalid destination, play both sides, undo, and restart', async () => {
  const { controller, game, view } = setup();
  await controller.selectSquare('e7');
  assert.equal(view.state.selectedSquare, null);
  await controller.selectSquare('e2');
  await controller.selectSquare('e5');
  assert.equal(game.getState().history.length, 0);
  assert.equal(view.state.selectedSquare, 'e2');
  await controller.selectSquare('e4');
  await controller.selectSquare('e7');
  await controller.selectSquare('e5');
  assert.deepEqual(game.getState().history.map((move) => move.san), ['e4', 'e5']);
  controller.undo();
  assert.equal(game.getState().activeColor, 'black');
  await controller.newGame();
  assert.equal(game.getState().history.length, 0);
});

test('flipping is presentation only, and selection can be cleared', async () => {
  const { controller, game, view } = setup();
  const before = game.getState();
  await controller.selectSquare('e2');
  controller.flip();
  assert.equal(view.state.orientation, 'black');
  assert.equal(view.state.selectedSquare, 'e2');
  assert.deepEqual(game.getState(), before);
  controller.clearSelection();
  assert.equal(view.state.selectedSquare, null);
});

test('promotion waits for a choice, locks input, and supports cancellation', async () => {
  const { controller, game, view } = setup('7k/P7/8/8/8/8/8/7K w - - 0 1');
  let resolveChoice;
  view.choosePromotion = () => new Promise((resolve) => { resolveChoice = resolve; });
  await controller.selectSquare('a7');
  const pending = controller.selectSquare('a8');
  assert.equal(view.state.busy, true);
  await controller.selectSquare('h1');
  controller.undo();
  controller.flip();
  assert.equal(view.state.orientation, 'white');
  resolveChoice(null);
  await pending;
  assert.equal(game.getState().history.length, 0);
  assert.equal(view.state.busy, false);
  view.choosePromotion = async () => 'n';
  await controller.selectSquare('a8');
  assert.equal(game.getState().lastMove.promotion, 'n');
});

test('cancelling new game preserves the entire position and selection', async () => {
  const { controller, game, view } = setup();
  await controller.selectSquare('e2'); await controller.selectSquare('e4');
  await controller.selectSquare('d7');
  const before = game.getState();
  view.confirmNewGame = async () => false;
  await controller.newGame();
  assert.deepEqual(game.getState(), before);
  assert.equal(view.state.selectedSquare, 'd7');
  assert.equal(view.state.busy, false);
});
