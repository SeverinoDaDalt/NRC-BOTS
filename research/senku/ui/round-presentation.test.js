import {test} from 'node:test';
import assert from 'node:assert/strict';
import {SimultaneousChessGame} from '../game_rules/simultaneous-chess.js';
import {roundPresentation,privateAttackPresentation} from './round-presentation.js';
import {squarePoint,squareAtPointer} from './board-geometry.js';

function played(fen,white,black){
  const game=new SimultaneousChessGame(fen),before=game.getState();
  game.playMove({from:white[0],to:white[1]});game.playMove({from:black[0],to:black[1]});
  game.submitDefense('white',{pass:true});game.submitDefense('black',{pass:true});
  return {before,after:game.getState()};
}

test('bishop swap produces two simultaneous motions and anger on both surviving attackers',()=>{
  const {before,after}=played('7k/8/8/8/8/3b4/8/5B1K w - - 0 1',['f1','d3'],['d3','f1']);
  const events=roundPresentation(before,after);
  assert.deepEqual(events.motions.map(({from,to})=>[from,to]),[['f1','d3'],['d3','f1']]);
  assert.deepEqual(events.effects,[{kind:'anger',square:'d3'},{kind:'anger',square:'f1'}]);
  assert.deepEqual(roundPresentation(after,after),{motions:[],effects:[]});
});

test('frontal pawn cancellation freezes it; the bishop moves without a false dodge',()=>{
  const {before,after}=played('7k/8/1p6/8/8/8/8/5B1K w - - 0 1',['f1','b5'],['b6','b5']);
  const events=roundPresentation(before,after);
  assert.deepEqual(events.effects,[{kind:'ice',square:'b6'}]);
  assert.equal(events.motions.length,1);
  assert.equal(events.motions[0].to,'b5');
});

test('mutually blocked rooks trigger ice and a knocked effect for each piece',()=>{
  const {before,after}=played('7k/8/r7/8/8/8/R7/7K w - - 0 1',['a2','a7'],['a6','a8']);
  const events=roundPresentation(before,after);
  assert.equal(events.motions.length,0);
  assert.deepEqual(events.effects.map(effect=>effect.kind),['ice','ice','bonk','bonk']);
});

test('double king capture drops exactly one nuke at each captured king',()=>{
  const {before,after}=played('k7/7r/8/8/8/8/R7/7K w - - 0 1',['a2','a8'],['h7','h1']);
  assert.deepEqual(roundPresentation(before,after).effects,[{kind:'nuke',square:'a8'},{kind:'nuke',square:'h1'}]);
});

test('castling animates king and rook; hidden submissions, undo and reconnects do not invent motion',()=>{
  const {before,after}=played('7k/8/8/8/8/8/8/4K2R w K - 0 1',['e1','g1'],['h8','g8']);
  assert.deepEqual(roundPresentation(before,after).motions.map(({from,to})=>[from,to]),[['e1','g1'],['h1','f1'],['h8','g8']]);
  assert.deepEqual(roundPresentation(before,{...before,submittedColors:['black']}),{motions:[],effects:[]});
  assert.equal(roundPresentation(before,{...after,timelineId:1}).motions.length,0);
  assert.equal(roundPresentation(null,after).effects.length,0);
});

test('annotation geometry maps both board orientations and rejects pointers outside the board',()=>{
  assert.deepEqual(squarePoint('a8'),{x:.5,y:.5});
  assert.deepEqual(squarePoint('a8','black'),{x:7.5,y:7.5});
  const bounds={left:10,top:20,width:800,height:800};
  assert.equal(squareAtPointer(60,70,bounds),'a8');
  assert.equal(squareAtPointer(60,70,bounds,'black'),'h1');
  assert.equal(squareAtPointer(810,70,bounds),null);
  assert.equal(squarePoint('z3'),null);
});


test('anger marks the attacker whose target dodged, not the escaping pawn',()=>{
  const {before,after}=played('7k/8/8/2p5/1P6/8/8/7K w - - 0 1',['b4','b5'],['c5','b4']);
  assert.deepEqual(roundPresentation(before,after).effects,[{kind:'anger',square:'b4'}]);
});


test('private projected attacks reuse rule projection for castling, promotion and previous-round en passant',()=>{
  for(const [fen,input,expected] of [
    ['7k/8/8/8/8/8/8/4K2R w K - 0 1',{from:'e1',to:'g1'},[['g1','k'],['f1','r']]],
    ['7k/P7/8/8/8/8/8/7K w - - 0 1',{from:'a7',to:'a8',promotion:'q'},[['a8','q']]],
  ]){
    const game=new SimultaneousChessGame(fen),attack=game.submitMove('white',input),before=game.getState();
    const projection=privateAttackPresentation(before,attack);
    for(const [square,type] of expected)assert.equal(projection.board.find((piece)=>piece.square===square).type,type);
    assert.deepEqual(game.getState(),before);assert.equal(privateAttackPresentation(before,null),null);
  }
  const game=new SimultaneousChessGame('7k/3p4/8/4P3/8/8/8/7K w - - 0 1');
  game.submitMove('white',{from:'h1',to:'g1'});game.submitMove('black',{from:'d7',to:'d5'});game.submitDefense('white',{pass:true});game.submitDefense('black',{pass:true});
  const attack=game.submitMove('white',{from:'e5',to:'d6'}),projection=privateAttackPresentation(game.getState(),attack);
  assert.equal(projection.board.some((piece)=>piece.square==='d5'),false);assert.equal(projection.board.find((piece)=>piece.square==='d6').color,'white');
});
