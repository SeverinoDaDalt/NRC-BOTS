import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGameServer } from './server.js';

async function setup(t) {
  const server = createGameServer({defense:false});
  await new Promise((resolve) => server.listen(0,'127.0.0.1',resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  async function request(path,data,token) {
    const response = await fetch(origin+path,{method:data === undefined ? 'GET' : 'POST',headers:{...(data === undefined ? {} : {'Content-Type':'application/json'}),...(token ? {Authorization:`Bearer ${token}`} : {})},...(data === undefined ? {} : {body:JSON.stringify(data)})});
    return {status:response.status,data:await response.json()};
  }
  const white = (await request('/api/rooms',{})).data;
  const base = `/api/rooms/${white.code}`;
  const black = (await request(base+'/join',{})).data;
  const state = async () => (await request(base+'/state',undefined,white.token)).data;
  const move = (color,from,to,round=1,timelineId=0) => request(base+'/move',{gameId:1,timelineId,round,move:{from,to}},color === 'white' ? white.token : black.token);
  const undo = (color,snapshot,action='request') => request(base+'/undo',{gameId:snapshot.gameId,timelineId:snapshot.timelineId,revision:snapshot.revision,action},color === 'white' ? white.token : black.token);
  return {request,base,white,black,state,move,undo};
}

test('network undo requires consent, supports decline, restores the round, and rejects stale timeline moves', async (t) => {
  const {request,base,white,black,state,move,undo} = await setup(t);
  const initial = await state();
  assert.equal((await undo('white',initial)).status,409);
  await move('white','e2','e4'); await move('black','e7','e5');
  const played = await state();
  assert.equal(played.canUndo,true);
  assert.equal((await request(base+'/undo',{})).status,401);
  const offered = (await undo('white',played)).data;
  assert.deepEqual(offered.board,played.board);
  assert.deepEqual(offered.undoRequestedColors,['white']);
  assert.equal((await undo('black',played)).status,409);
  const declined = (await undo('black',offered,'decline')).data;
  assert.deepEqual(declined.undoRequestedColors,[]);
  assert.deepEqual(declined.history,played.history);
  const secondOffer = (await undo('black',declined)).data;
  const accepted = (await undo('white',secondOffer)).data;
  assert.deepEqual(accepted.board,initial.board);
  assert.deepEqual(accepted.history,[]);
  assert.deepEqual(accepted.submittedColors,[]);
  assert.deepEqual(accepted.undoRequestedColors,[]);
  assert.equal(accepted.moveNumber,1);
  assert.equal(accepted.timelineId,1);
  assert.equal(accepted.gameId,1);
  assert.equal(accepted.canUndo,false);
  assert.equal((await move('white','e2','e4')).status,409);
  assert.equal((await undo('black',offered)).status,409);
  assert.equal((await move('white','d2','d4',1,1)).status,200);
  assert.equal((await move('black','d7','d5',1,1)).data.moveNumber,2);
  assert.equal((await request(base+'/state',undefined,black.token)).data.history.length,2);
  assert.equal((await request(base+'/state',undefined,white.token)).data.timelineId,1);
});

test('undo of hidden submissions needs consent and preserves the previous completed round', async (t) => {
  const {state,move,undo} = await setup(t);
  await move('white','e2','e4'); await move('black','e7','e5');
  const played = await state();
  await move('black','d7','d5',2);
  const offered = (await undo('white',await state())).data;
  assert.deepEqual(offered.submittedColors,['black']);
  assert.equal(JSON.stringify(offered).includes('"from":"d7"'),false);
  assert.ok(offered.availableMoves.every((move) => move.color === 'white'));
  const accepted = (await undo('black',offered)).data;
  assert.deepEqual(accepted.submittedColors,[]);
  assert.deepEqual(accepted.board,played.board);
  assert.deepEqual(accepted.history,played.history);
  assert.equal(accepted.moveNumber,2);
  assert.equal((await move('black','d7','d5',2)).status,409);
  assert.equal((await move('black','d7','d6',2,1)).status,200);
});

test('moves invalidate undo votes, requests can be cancelled, and rematch clears undo state', async (t) => {
  const {request,base,white,black,state,move,undo} = await setup(t);
  await move('white','e2','e4');
  const offered = (await undo('black',await state())).data;
  const cancelled = (await undo('black',offered,'decline')).data;
  assert.deepEqual(cancelled.undoRequestedColors,[]);
  const secondOffer = (await undo('black',cancelled)).data;
  await move('black','e7','e5');
  assert.deepEqual((await state()).undoRequestedColors,[]);
  assert.equal((await undo('white',secondOffer)).status,409);
  const thirdOffer = (await undo('white',await state())).data;
  await request(base+'/rematch',{gameId:1},white.token);
  const rematch = (await request(base+'/rematch',{gameId:1},black.token)).data;
  assert.deepEqual(rematch.undoRequestedColors,[]);
  assert.equal(rematch.gameId,2);
  assert.equal((await undo('black',thirdOffer)).status,409);
});
