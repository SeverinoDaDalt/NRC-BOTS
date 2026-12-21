import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGameServer } from './server.js';

test('two authenticated players share authoritative, private, round-safe network play', async (t) => {
  const server = createGameServer({defense:false});
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  async function request(path, data, token) {
    if (path.endsWith('/move') && data) data = {gameId:1,timelineId:0,...data};
    const response = await fetch(origin + path, { method:data === undefined ? 'GET' : 'POST', headers:{...(data === undefined ? {} : {'Content-Type':'application/json'}), ...(token ? {Authorization:`Bearer ${token}`} : {})}, ...(data === undefined ? {} : {body:JSON.stringify(data)}) });
    return {status:response.status, data:await response.json()};
  }
  const created = await request('/api/rooms', {});
  assert.equal(created.status,201);
  const white = created.data;
  assert.match(white.code,/^[A-F0-9]{4}$/);
  assert.equal(white.state.canSubmit,false);
  assert.equal(white.state.rulesVersion,'bef-aft-v1');
  assert.equal(white.state.options,undefined);
  const base = `/api/rooms/${white.code}`;
  assert.equal((await request(base+'/state')).status,401);
  const joined = await request(base+'/join',{});
  assert.equal(joined.status,200);
  const black = joined.data;
  assert.equal(black.state.playerColor,'black');
  assert.equal((await request(base+'/join',{})).status,409);
  const initial = (await request(base+'/state',undefined,white.token)).data;
  assert.equal(initial.canSubmit,true);
  assert.equal(initial.availableMoves.every((move) => move.color === 'white'),true);
  assert.equal((await request(base+'/move',{round:1,move:{from:'e2',to:'e4'}},black.token)).status,400);
  assert.equal((await request(base+'/move',{round:0,move:{from:'e7',to:'e5'}},black.token)).status,409);
  const pending = await request(base+'/move',{round:1,move:{from:'e7',to:'e5'}},black.token);
  assert.equal(pending.status,200);
  assert.deepEqual(pending.data.board,initial.board);
  const otherView = (await request(base+'/state',undefined,white.token)).data;
  assert.deepEqual(otherView.submittedColors,['black']);
  assert.equal(otherView.history.length,0);
  assert.equal(JSON.stringify(otherView).includes('"to":"e5"'),false);
  assert.equal((await request(base+'/move',{round:1,move:{from:'d7',to:'d5'}},black.token)).status,400);
  const resolved = await request(base+'/move',{round:1,move:{from:'e2',to:'e4'}},white.token);
  assert.equal(resolved.status,200);
  assert.equal(resolved.data.moveNumber,2);
  assert.equal(resolved.data.board.find((piece) => piece.square === 'e4').color,'white');
  assert.equal(resolved.data.board.find((piece) => piece.square === 'e5').color,'black');
  const refreshed = (await request(base+'/state',undefined,black.token)).data;
  assert.deepEqual(refreshed.board,resolved.data.board);
  assert.equal(refreshed.history.length,2);
  assert.equal((await request(base+'/move',{round:1,move:{from:'e5',to:'e4'}},black.token)).status,409);
  assert.equal((await request(base+'/move',{round:2,move:{from:'d2',to:'d4'}},white.token)).status,200);
  // One player cannot reset an active game; both seats consent, and tokens stay valid.
  assert.equal((await request(base+'/rematch',{gameId:1})).status,401);
  const offered = await request(base+'/rematch',{gameId:1},white.token);
  assert.deepEqual(offered.data.rematchRequestedColors,['white']);
  assert.deepEqual(offered.data.board,resolved.data.board);
  assert.equal(offered.data.gameId,1);
  assert.equal((await request(base+'/rematch',{gameId:1},white.token)).data.gameId,1);
  const accepted = await request(base+'/rematch',{gameId:1},black.token);
  assert.equal(accepted.data.gameId,2);
  assert.equal(accepted.data.moveNumber,1);
  assert.equal(accepted.data.history.length,0);
  assert.equal(accepted.data.board.length,32);
  assert.deepEqual(accepted.data.rematchRequestedColors,[]);
  assert.deepEqual(accepted.data.submittedColors,[]);
  assert.equal((await request(base+'/move',{round:1,move:{from:'e2',to:'e4'}},white.token)).status,409);
  assert.equal((await request(base+'/rematch',{gameId:1},white.token)).status,409);
  assert.equal((await request(base+'/move',{gameId:2,timelineId:1,round:1,move:{from:'e2',to:'e4'}},white.token)).status,200);
  assert.equal((await request(base+'/move',{gameId:2,timelineId:1,round:1,move:{from:'e7',to:'e5'}},black.token)).data.moveNumber,2);
  for (const path of ['/AGENTS.md','/.git/config','/ui/server.js','/ui/server.test.js']) assert.equal((await fetch(origin+path)).status,404);
  assert.equal((await fetch(origin+'/')).status,200);
  assert.equal((await fetch(origin+'/api/rooms',{method:'POST',headers:{Origin:'https://example.com','Content-Type':'application/json'},body:'{}'})).status,403);
});

test('HTTPS proxy origin is explicit and unrelated origins stay rejected', async (t) => {
  const server = createGameServer({defense:false,publicOrigin:'https://inmynd.duckdns.org'});
  await new Promise((resolve) => server.listen(0,'127.0.0.1',resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); });
  const url = `http://127.0.0.1:${server.address().port}/api/rooms`;
  for (const [origin,status] of [['https://inmynd.duckdns.org',201],['https://example.com',403]]) {
    assert.equal((await fetch(url,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:'{}'})).status,status);
  }
});
