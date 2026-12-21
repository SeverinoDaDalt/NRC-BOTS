import test from 'node:test';
import assert from 'node:assert/strict';
import { createGameServer } from './server.js';
import { SimultaneousChessGame } from '../game_rules/simultaneous-chess.js';
import { LocalGameController } from './game-controller.js';

test('controller submits attack, allows changing it, then guards or skips with either Lock preference', async () => {
  for (const lock of [true,false]) {
    const game=new SimultaneousChessGame('7k/8/8/3p4/2P5/8/8/5B1K w - - 0 1');
    const view={render(state){this.state=state;},async choosePromotion(){return 'q';}};
    const controller=new LocalGameController(game,view,{requireLock:lock});controller.render();
    const play=async(from,to)=>{await controller.selectSquare(from);await controller.selectSquare(to);if(lock)controller.lockMove();};
    await play('h1','g1');await play('d5','c4');
    assert.equal(view.state.game.phase,'defense');assert.equal(game.getState().history.length,0);
    controller.undo();assert.equal(game.getState().phase,'attack');
    await play('h1','h2');
    await play('f1','c4');
    assert.deepEqual(game.getState().defenseSubmittedColors,['white']);
    controller.pass();
    assert.equal(game.getState().moveNumber,2);assert.equal(game.getState().board.find((p)=>p.square==='d5').frozenUntil,2);
  }
});

test('network defenses stay private; personal attack undo survives other defense and rejects stale requests', async(t) => {
  const server=createGameServer();await new Promise((accept)=>server.listen(0,'127.0.0.1',accept));
  t.after(async()=>{server.closeAllConnections();await new Promise((accept)=>server.close(accept));});
  const origin=`http://127.0.0.1:${server.address().port}`;
  const request=async(path,data,token)=>{
    const response=await fetch(origin+path,{method:data===undefined?'GET':'POST',headers:{...(data===undefined?{}:{'Content-Type':'application/json'}),...(token?{Authorization:`Bearer ${token}`}:{})},...(data===undefined?{}:{body:JSON.stringify(data)})});
    return {status:response.status,data:await response.json()};
  };
  const white=(await request('/api/rooms',{})).data,base=`/api/rooms/${white.code}`;
  const black=(await request(base+'/join',{})).data;
  const send=(seat,action,move,timelineId=0)=>request(base+'/'+action,{gameId:1,timelineId,round:1,move},seat.token);
  const initial=white.state.board;
  const waiting=(await send(white,'move',{from:'e2',to:'e4'})).data;
  assert.equal(waiting.phase,'attack');assert.equal(waiting.ownAttack.from,'e2');assert.equal(waiting.ownAttack.to,'e4');
  const opponentWaiting=(await request(base+'/state',undefined,black.token)).data;
  assert.equal(opponentWaiting.ownAttack,null);assert.equal(JSON.stringify(opponentWaiting).includes('"to":"e4"'),false);
  const restored=(await request(base+'/state',undefined,white.token)).data;assert.deepEqual(restored.ownAttack,waiting.ownAttack);
  const attacks=(await send(black,'move',{from:'e7',to:'e5'})).data;
  assert.equal(attacks.ownAttack.color,'black');assert.equal(attacks.ownAttack.to,'e5');
  assert.equal(attacks.phase,'defense');assert.deepEqual(attacks.history,[]);assert.deepEqual(attacks.board,initial);
  // New square-guard rule intentionally supersedes the old rejection: e7 is now guardable after e7-e5.
  assert.equal((await send(black,'defense',{from:'f8',to:'e7'})).status,200);
  assert.ok(attacks.defenseBoard.some((piece)=>piece.square==='e5'&&piece.color==='black'));
  assert.ok(attacks.defenseBoard.some((piece)=>piece.square==='e2'&&piece.color==='white'));
  const forWhite=(await request(base+'/state',undefined,white.token)).data;
  assert.equal(JSON.stringify(forWhite).includes('"defenderId":"f8"'),false);
  assert.ok(forWhite.defenseBoard.some((piece)=>piece.square==='e4'&&piece.color==='white'));
  assert.ok(forWhite.defenseBoard.some((piece)=>piece.square==='e7'&&piece.color==='black'));
  assert.equal(forWhite.ownAttack.to,'e4');
  const blackWaiting=(await request(base+'/state',undefined,black.token)).data;assert.equal(blackWaiting.ownAttack.to,'e5');
  assert.deepEqual(forWhite.defenseSubmittedColors,['black']);assert.equal(forWhite.canWithdrawAttack,true);
  assert.equal((await send(black,'withdraw',{})).status,400);
  const changed=await send(white,'withdraw',{});assert.equal(changed.status,200);assert.equal(changed.data.timelineId,1);assert.equal(changed.data.ownAttack,null);
  assert.equal((await send(white,'move',{from:'d2',to:'d4'})).status,409);
  const resubmitted=await send(white,'move',{from:'d2',to:'d4'},1);assert.equal(resubmitted.data.phase,'defense');
  assert.deepEqual(resubmitted.data.defenseSubmittedColors,['black']);
  const done=await send(white,'defense',{pass:true},1);assert.equal(done.status,200);assert.equal(done.data.moveNumber,2);assert.equal(done.data.ownAttack,null);
  assert.equal(done.data.history.length,2);assert.equal(done.data.lastRound[1].defense.from,'f8');
});


test('controller selects a moving defender on the private expected board',async()=>{
  const game=new SimultaneousChessGame('k7/8/1b6/8/8/8/7R/6K1 w - - 0 1');
  const view={render(state){this.state=state;}};
  const controller=new LocalGameController(game,view,{requireLock:false});controller.render();
  for(const [from,to] of [['h2','g2'],['b6','g1']]){await controller.selectSquare(from);await controller.selectSquare(to);}
  assert.ok(view.state.game.defenseBoard.some((piece)=>piece.square==='g2'&&piece.type==='r'));
  await controller.selectSquare('g2');assert.equal(view.state.selectedSquare,'g2');
  await controller.selectSquare('g1');controller.pass();
  assert.equal(game.getState().lastRound[0].defense.from,'g2');
  assert.ok(game.getState().board.some((piece)=>piece.square==='g1'&&piece.color==='white'));
});
