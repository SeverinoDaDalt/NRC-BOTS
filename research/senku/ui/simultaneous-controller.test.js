import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SimultaneousChessGame as VariantGame } from '../game_rules/simultaneous-chess.js';
import { LocalGameController } from './game-controller.js';
// Retain the original v1 lifecycle regressions alongside the new defense-phase suite.
class SimultaneousChessGame extends VariantGame { constructor(fen) { super(fen,{defense:false}); } }

function setup() {
  const game = new SimultaneousChessGame();
  const view = {render(state) {this.state = state;}, async choosePromotion() {return 'q';}, async confirmNewGame() {return true;}};
  const controller = new LocalGameController(game, view);
  controller.render();
  return {game,view,controller};
}
const plan = async (controller, from, to) => {await controller.selectSquare(from); await controller.selectSquare(to);};

test('planning is editable; locking hides the first move; second lock resolves both', async () => {
  const {game,view,controller} = setup();
  await plan(controller,'e2','e4');
  assert.equal(game.getState().activeColor,'white');
  assert.equal(view.state.draft.to,'e4');
  await plan(controller,'d2','d4');
  assert.equal(view.state.draft.to,'d4');
  controller.lockMove();
  assert.equal(view.state.draft,null);
  assert.equal(view.state.selectedSquare,null);
  assert.deepEqual(view.state.legalMoves,[]);
  assert.equal(game.getState().activeColor,'black');
  assert.equal(game.getState().history.length,0);
  await plan(controller,'e7','e5');
  controller.lockMove();
  assert.equal(game.getState().history.length,2);
  assert.equal(game.getState().moveNumber,2);
});

test('undo first clears a draft, then withdraws a submission, then undoes a round', async () => {
  const {game,view,controller} = setup();
  await plan(controller,'e2','e4'); controller.undo();
  assert.equal(view.state.draft,null);
  assert.equal(game.getState().moveNumber,1);
  await plan(controller,'e2','e4'); controller.lockMove();
  await plan(controller,'e7','e5'); controller.undo();
  assert.equal(game.getState().activeColor,'black');
  assert.equal(view.state.draft,null);
  controller.undo();
  assert.equal(game.getState().activeColor,'white');
  await plan(controller,'e2','e4'); controller.lockMove();
  await plan(controller,'e7','e5'); controller.lockMove();
  controller.undo();
  assert.equal(game.getState().moveNumber,1);
  assert.equal(game.getState().history.length,0);
});

test('Lock can change after submitting without withdrawing or duplicating a locked move', async () => {
  const {game,view,controller} = setup();
  controller.setRequireLock(false);
  await plan(controller,'e2','e3');
  controller.setRequireLock(true);
  assert.equal(view.state.requireLock,true);
  assert.deepEqual(game.getState().submittedColors,['white']);
  await plan(controller,'e7','e5');
  assert.equal(view.state.draft.to,'e5');
  controller.lockMove();
  controller.setRequireLock(false);
  assert.equal(view.state.requireLock,false);
  assert.equal(game.getState().moveNumber,2);
  await plan(controller,'d2','d4');
  assert.deepEqual(game.getState().submittedColors,['white']);
  await controller.newGame();
  controller.setRequireLock(true);
  assert.equal(view.state.requireLock,true);
  assert.equal(game.getState().history.length,0);
});

test('disabling Lock clears a draft without silently submitting it', async () => {
  const {game,view,controller}=setup();
  await plan(controller,'e2','e4');
  controller.setRequireLock(false);
  assert.equal(view.state.draft,null);
  assert.deepEqual(game.getState().submittedColors,[]);
  await plan(controller,'d2','d4');
  assert.deepEqual(game.getState().submittedColors,['white']);
});

test('optional locking submits on destination selection while still waiting for both sides', async () => {
  const {game,view,controller} = setup();
  controller.setRequireLock(false);
  await plan(controller,'e2','e4');
  assert.equal(view.state.requireLock,false);
  assert.equal(view.state.draft,null);
  assert.equal(game.getState().history.length,0);
  assert.equal(game.getState().board.some((piece) => piece.square === 'e2'),true);
  await plan(controller,'e7','e5');
  assert.equal(game.getState().history.length,2);
  assert.equal(game.getState().moveNumber,2);
});

test('dragging uses the same optional-lock submission and rejects invalid drops', async () => {
  const {game,view,controller} = setup();
  assert.equal(controller.beginDrag('e7'),false);
  assert.equal(controller.beginDrag('e2'),true);
  await controller.dropPiece('e2','e5');
  assert.equal(view.state.selectedSquare,null);
  assert.equal(view.state.draft,null);
  assert.equal(game.getState().submittedColors.length,0);
  controller.beginDrag('e2');
  await controller.dropPiece('e2','e4');
  assert.deepEqual(view.state.draft,{from:'e2',to:'e4'});
  assert.equal(game.getState().submittedColors.length,0);
  controller.lockMove();
  assert.deepEqual(game.getState().submittedColors,['white']);
  assert.equal(controller.beginDrag('e2'),false);
});

test('dragging without Lock submits immediately', async () => {
  const {game,view,controller} = setup();
  controller.setRequireLock(false);
  controller.beginDrag('e2');
  await controller.dropPiece('e2','e4');
  assert.equal(view.state.draft,null);
  assert.deepEqual(game.getState().submittedColors,['white']);
});

test('an accepted network undo clears a draft from the abandoned timeline', async () => {
  const local = new SimultaneousChessGame();
  let timelineId = 0;
  const remote = {getState:() => ({...local.getState(),network:true,gameId:1,timelineId}),legalMoves:(square) => local.legalMoves(square)};
  const view = {render(state) {this.state = state;}};
  const controller = new LocalGameController(remote,view);
  controller.render();
  await plan(controller,'e2','e4');
  assert.equal(view.state.draft.to,'e4');
  timelineId++;
  controller.render();
  assert.equal(view.state.draft,null);
  assert.equal(view.state.selectedSquare,null);
});

test('a promotion chosen after a network undo cannot draft a move on the abandoned board', async () => {
  const local = new SimultaneousChessGame('7k/P7/8/8/8/8/8/7K w - - 0 1');
  let timelineId = 0;
  let finishPromotion;
  const remote = {getState:() => ({...local.getState(),network:true,gameId:1,timelineId}),legalMoves:(square) => local.legalMoves(square)};
  const view = {render(state) {this.state = state;},choosePromotion:() => new Promise((resolve) => {finishPromotion=resolve;})};
  const controller = new LocalGameController(remote,view);
  controller.render();
  await controller.selectSquare('a7');
  const choosing = controller.selectSquare('a8');
  assert.equal(view.state.busy,true);
  timelineId++;
  controller.render();
  finishPromotion('q');
  await choosing;
  assert.equal(view.state.busy,false);
  assert.equal(view.state.draft,null);
  assert.equal(view.state.selectedSquare,null);
  assert.equal(view.state.message,'The position changed. Choose your move again.');
});
