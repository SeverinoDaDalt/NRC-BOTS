import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resultPresentation, ResultOverlay } from './result-overlay.js';

test('end-of-game text distinguishes the winner, loser, draw and unfinished games', () => {
  assert.equal(resultPresentation({over:true,winner:'white'},'white').title,'YOU WIN');
  assert.equal(resultPresentation({over:true,winner:'white'},'black').title,'YOU LOSE');
  assert.equal(resultPresentation({over:true,winner:'black'},'black').title,'YOU WIN');
  assert.equal(resultPresentation({over:true,winner:null},'white').kind,'draw');
  assert.equal(resultPresentation({over:false,winner:null},'white'),null);
});

test('polling does not reopen a dismissed result; undo and a later finish can show it again', () => {
  let openings=0;
  const dialog={dataset:{},open:false,showModal(){this.open=true;openings++;},close(){this.open=false;}};
  const elements={'result-dialog':dialog,'result-title':{},'result-accent':{},'result-detail':{}};
  const overlay=new ResultOverlay({getElementById:id=>elements[id]});
  const game={gameId:1,timelineId:0,moveNumber:8,playerColor:'black',status:{over:true,winner:'white'}};
  overlay.render(game,'white');
  assert.equal(elements['result-title'].textContent,'YOU LOSE');
  dialog.close();
  overlay.render(game,'white');
  assert.equal(openings,1);
  overlay.render({...game,timelineId:1,status:{over:false,winner:null}},'white');
  overlay.render({...game,timelineId:1},'white');
  assert.equal(openings,2);
  overlay.render({...game,status:{over:false,winner:null}},'white');
  assert.equal(dialog.open,false);
});

test('a delayed result survives polling but is cancelled if undo changes the board', async () => {
  let openings=0;
  const dialog={dataset:{},open:false,showModal(){this.open=true;openings++;},close(){this.open=false;}};
  const elements={'result-dialog':dialog,'result-title':{},'result-accent':{},'result-detail':{}};
  const overlay=new ResultOverlay({getElementById:id=>elements[id]});
  const game={gameId:1,timelineId:0,moveNumber:8,status:{over:true,winner:null}};
  overlay.render(game,'white',20);
  overlay.render({...game,timelineId:1,status:{over:false,winner:null}},'white');
  await new Promise(resolve=>setTimeout(resolve,30));
  assert.equal(openings,0);
  overlay.render({...game,timelineId:1},'white',20);
  overlay.render({...game,timelineId:1},'white',0);
  assert.equal(openings,0);
  await new Promise(resolve=>setTimeout(resolve,30));
  assert.equal(openings,1);
});
