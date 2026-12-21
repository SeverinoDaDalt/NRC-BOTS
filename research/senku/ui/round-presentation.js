import { defensePosition } from '../game_rules/defense-moves.js';

/** Derive cosmetic events from public, completed rounds. Never infer pending moves. */
export function roundPresentation(before,after){
  const empty={motions:[],effects:[]};
  if(!before || before.roomCode !== after.roomCode || before.gameId !== after.gameId || before.timelineId !== after.timelineId || after.moveNumber !== before.moveNumber+1 || after.history.length <= before.history.length)return empty;
  const moves=(after.mode === 'simultaneous' ? after.lastRound : [after.lastMove]).filter(move=>move && !move.pass);
  const motions=[],effects=[];
  const source=move=>before.board.find(piece=>piece.square === move.from && piece.color === move.color);
  const executes=move=>move.outcome !== 'cancelled';
  for(const move of moves){
    const piece=source(move);if(!piece)continue;
    if(executes(move)){
      motions.push({from:move.from,to:move.to,piece,captured:move.outcome === 'captured'});
      if(move.castle){const rook=before.board.find(piece=>piece.square === move.castle.from);if(rook)motions.push({from:rook.square,to:move.castle.to,piece:rook});}
    }else effects.push({kind:'ice',square:move.from});
  }
  if(moves.length === 2){
    const [a,b]=moves;
    if(!executes(a) && !executes(b) && (a.to === b.to || a.to === b.from || b.to === a.from || a.path?.some(square=>square === b.from || square === b.to) || b.path?.some(square=>square === a.from || square === a.to))){
      effects.push({kind:'bonk',square:a.from},{kind:'bonk',square:b.from});
    }
    for(const attacker of moves){
      const dodger=moves.find(move=>move.color !== attacker.color && move.from === attacker.to);
      if(!dodger || !executes(attacker) || !executes(dodger))continue;
      const piece=source(attacker);
      const survivor=after.board.find(other=>piece?.id ? other.id === piece.id : other.square === attacker.to && other.color === attacker.color);
      if(survivor)effects.push({kind:'anger',square:attacker.to});
    }
  }
  if(after.status.kind === 'both-kings-captured'){
    for(const king of before.board.filter(piece=>piece.type === 'k')){
      const move=moves.find(move=>move.from === king.square && executes(move));
      effects.push({kind:'nuke',square:move?.to ?? king.square});
    }
  }
  return {motions,effects};
}


/** A viewer's explicitly supplied attack only; this never reads an opponent plan. */
export function privateAttackPresentation(game,attack) {
  if (!attack || attack.pass || !game.board.some((piece)=>piece.square===attack.from&&piece.color===attack.color)) return null;
  const enPassant=(game.lastRound ?? []).filter((move)=>move.doubleStep&&move.outcome==='moved').flatMap((move)=>{
    const pawn=game.board.find((piece)=>piece.square===move.to&&piece.color===move.color&&piece.type==='p');
    return pawn ? [{id:pawn.id,color:pawn.color,to:`${move.from[0]}${(Number(move.from[1])+Number(move.to[1]))/2}`}] : [];
  });
  return {board:defensePosition({board:game.board,round:game.moveNumber,enPassant},attack).board,attack};
}
