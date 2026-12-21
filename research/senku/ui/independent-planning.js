import { SimultaneousChessGame } from '../game_rules/simultaneous-chess.js';
import { createPosition } from '../game_rules/variant-position.js';
import { resolveRound } from '../game_rules/simultaneous-resolution.js';
import { defenseMoves, defensePosition, validateDefense } from '../game_rules/defense-moves.js';
import { InvalidMoveError } from '../game_rules/game-rules.js';

// Derive analysis metadata only from completed public rounds.
export function planningPosition(state, fen) {
  let position = createPosition(fen);
  for (let i=0;i<state.history.length;i+=2) position=resolveRound(position,state.history.slice(i,i+2)).position;
  return position;
}

/** A seat's planning stage depends only on that seat's own submissions. */
export function planningView(state, color, queuedColors=[], position) {
  if (!state.rulesVersion?.startsWith('bef-aft-defense')) return state;
  const attacked=state.submittedColors.includes(color);
  const defenseSubmittedColors=[...new Set([...state.defenseSubmittedColors,...queuedColors])];
  const committed=defenseSubmittedColors.includes(color);
  const phase=attacked?'defense':'attack';
  const canSubmit=state.opponentJoined!==false&&!state.status.over&&!committed;
  let availableMoves=state.availableMoves;
  let defenseBoard;
  if(attacked && state.ownAttack){
    position??=planningPosition(state);
    defenseBoard=structuredClone(defensePosition(position,state.ownAttack).board);
    availableMoves=committed?[]:defenseMoves(position,color,state.ownAttack);
  }
  return {...state,phase,activeColor:color,defenseSubmittedColors,canSubmit,
    ...(defenseBoard?{defenseBoard}:{}),...(availableMoves?{availableMoves}:{}),
    canWithdrawAttack:attacked&&!committed,
    canUndo:attacked?!committed:state.submittedColors.length?false:state.canUndo,
    canPass:canSubmit&&(attacked || (availableMoves?.length===0))};
}

/** Hot-seat planning adapter. All validation and resolution use the unchanged shared rules. */
export class IndependentPlanningGame {
  #game;#fen;#attacks=new Map();#guards=new Map();#position;
  constructor(fen){this.#fen=fen;this.#game=new SimultaneousChessGame(fen);this.#position=createPosition(fen);}
  getState(){
    const state=this.#game.getState();
    const color=this.#guards.has('white')?'black':'white';
    const ownAttack=structuredClone(this.#attacks.get(color)??null);
    const availableMoves=state.board.filter(p=>p.color===color).flatMap(p=>this.#game.legalMoves(p.square,color));
    return planningView({...state,activeColor:color,ownAttack,availableMoves},color,[...this.#guards.keys()],this.#position);
  }
  legalMoves(square){const state=this.getState();return state.canSubmit?state.availableMoves.filter(move=>move.from===square):[];}
  playMove(input){
    const state=this.getState(),color=state.activeColor;
    if(!state.canSubmit)throw new InvalidMoveError('Your plan is already committed.');
    let move;
    if(state.phase==='defense'){
      move=validateDefense(this.#position,color,input,this.#attacks.get(color));this.#guards.set(color,move);
    }else{move=this.#game.submitMove(color,input);this.#attacks.set(color,move);}
    this.#flush();return structuredClone(move);
  }
  #flush(){
    if(this.#game.getState().submittedColors.length!==2)return;
    const round=this.#game.getState().moveNumber;
    for(const [color,guard] of this.#guards){
      if(!this.#game.getState().defenseSubmittedColors.includes(color))this.#game.submitDefense(color,guard);
    }
    if(this.#game.getState().moveNumber!==round){this.#attacks.clear();this.#guards.clear();this.#position=planningPosition(this.#game.getState(),this.#fen);}
  }
  undo(){
    const state=this.getState();
    if(!state.canUndo)return false;
    if(state.canWithdrawAttack){this.#game.withdrawAttack(state.activeColor);this.#attacks.delete(state.activeColor);return true;}
    const result=this.#game.undo();if(result)this.#position=planningPosition(this.#game.getState(),this.#fen);return result;
  }
  restart(){this.#game.restart();this.#attacks.clear();this.#guards.clear();this.#position=createPosition(this.#fen);}
}
