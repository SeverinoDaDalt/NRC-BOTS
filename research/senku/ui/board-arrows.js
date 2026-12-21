import {squarePoint,squareAtPointer,svgElement} from './board-geometry.js';

/** Annotations live only in this view. No game state, storage or transport. */
export class BoardArrows {
  #board; #document; #layer; #orientation='white'; #private=[]; #moves=[]; #pieces=[]; #projection=null;
  #gesture=null; #mode=false; #identity; #round; #button;

  constructor(board,document,button,clearButton) {
    this.#board=board; this.#document=document; this.#button=button;
    this.#layer=svgElement(document,'svg',{viewBox:'0 0 800 800',class:'board-overlay board-arrows','aria-hidden':'true'});
    board.parentElement.append(this.#layer);
    button.addEventListener('click',()=>{this.#mode=!this.#mode;this.#updateMode();});
    clearButton.addEventListener('click',()=>this.clear());
    board.addEventListener('contextmenu',event=>event.preventDefault());
    board.addEventListener('pointerdown',event=>{
      if(event.button !== 2 && !(event.button === 0 && this.#mode)) {if(event.button === 0)this.clear();return;}
      if(this.#gesture || !event.isPrimary)return;
      const from=this.#at(event);
      if(!from)return;
      event.preventDefault();event.stopImmediatePropagation();
      this.#gesture={from,to:from,id:event.pointerId};
      board.setPointerCapture(event.pointerId);
      this.#draw();
    },true);
    board.addEventListener('pointermove',event=>{
      if(this.#gesture?.id !== event.pointerId)return;
      event.preventDefault();event.stopImmediatePropagation();
      this.#gesture.to=this.#at(event);this.#draw();
    },true);
    board.addEventListener('pointerup',event=>{
      if(this.#gesture?.id !== event.pointerId)return;
      event.preventDefault();event.stopImmediatePropagation();
      const {from,id}=this.#gesture, to=this.#at(event);
      this.#gesture=null;
      if(board.hasPointerCapture(id))board.releasePointerCapture(id);
      if(to){
        const index=this.#private.findIndex(arrow=>arrow.from === from && arrow.to === to);
        if(index < 0)this.#private.push({from,to});else this.#private.splice(index,1);
      }
      this.#draw();
    },true);
    const cancel=()=>{this.#gesture=null;this.#draw();};
    board.addEventListener('pointercancel',cancel);
    board.addEventListener('lostpointercapture',()=>{if(this.#gesture)cancel();});
    board.addEventListener('click',event=>{if(this.#mode){event.preventDefault();event.stopImmediatePropagation();}},true);
    board.addEventListener('keydown',event=>{if(event.key === 'Escape'){this.clear();this.#mode=false;this.#updateMode();}});
  }

  #at(event){return squareAtPointer(event.clientX,event.clientY,this.#board.getBoundingClientRect(),this.#orientation);}
  #updateMode(){
    this.#button.setAttribute('aria-pressed',String(this.#mode));
    this.#board.classList.toggle('drawing-arrows',this.#mode);
  }
  clear(){this.#private=[];this.#draw();}
  render(game,orientation){
    const identity=`${game.roomCode ?? 'local'}:${game.gameId ?? 0}:${game.timelineId ?? 0}`;
    if(this.#identity !== identity || this.#round !== game.moveNumber){this.#private=[];this.#gesture=null;}
    this.#identity=identity;this.#round=game.moveNumber;this.#orientation=orientation;
    this.#moves=(game.mode === 'simultaneous' ? game.lastRound : [game.lastMove]).filter(Boolean);
    this.#pieces=game.defenseBoard ?? game.board;
    this.#projection=game.attackProjection;
    this.#draw();
  }
  #draw(){
    this.#layer.replaceChildren();
    for(const move of this.#moves.filter(move=>!move.pass)){
      const frozen=move.outcome === 'cancelled';
      this.#arrow(move,frozen ? '#80dcff' : move.color === 'white' ? '#e5a528' : '#209dbd',frozen ? 'played-arrow frozen-arrow' : 'played-arrow');
    }
    for(const move of this.#moves){
      const guard=move.defense;
      if(!guard || guard.pass)continue;
      const cancelled=guard.status === 'cancelled';
      const color=cancelled ? '#f58d9b' : move.color === 'white' ? '#8ce5b5' : '#c1afff';
      const side=move.color === 'white' ? 'White' : 'Black';
      this.#arrow(guard,color,cancelled ? 'guard-arrow cancelled-guard' : 'guard-arrow',`Last round: ${side} guard ${guard.from} → ${guard.to}${cancelled ? ` cancelled: ${guard.reason ?? 'guard failed'}` : ''}`);
      if(!cancelled){
        if(guard.targetKind === 'square')this.#shield(guard.to,color,side,true);
        else {
          const protectedPiece=this.#pieces.find(piece=>piece.id === guard.protectedId);
          if(protectedPiece)this.#shield(protectedPiece.square,color,side);
        }
      }
    }
    if(this.#projection){
      const color=this.#projection.color === 'white' ? '#d49419' : '#209dbd';
      this.#arrow(this.#projection,color,'projected-arrow','Your private attack projection; waiting for round resolution');
      if(this.#projection.castle)this.#arrow(this.#projection.castle,color,'projected-arrow projected-castle','Your private castling rook projection');
    }
    for(const arrow of this.#private)this.#arrow(arrow,'#ae58e9','private-arrow');
    if(this.#gesture?.to)this.#arrow(this.#gesture,'#dcb6ff','private-arrow arrow-preview');
  }
  #arrow({from,to},color,className,label){
    const start=squarePoint(from,this.#orientation), end=squarePoint(to,this.#orientation);
    if(!start || !end)return;
    const group=svgElement(this.#document,'g',{class:className,opacity:'.78','data-from':from,'data-to':to});
    const frozen=className.includes('frozen-arrow'),guard=className.includes('guard-arrow'),projected=className.includes('projected-arrow');
    if(label || frozen){
      const title=svgElement(this.#document,'title');title.textContent=label ?? `${from}–${to}: failed attack; attacker freezes next round`;group.append(title);
    }
    if(from === to)group.append(svgElement(this.#document,'circle',{cx:start.x*100,cy:start.y*100,r:36,fill:'none',stroke:color,'stroke-width':9}));
    else {
      const x1=start.x*100,y1=start.y*100,x2=end.x*100,y2=end.y*100;
      const angle=Math.atan2(y2-y1,x2-x1),length=Math.hypot(x2-x1,y2-y1);
      const head=Math.min(guard ? 24 : 32,length*.32), width=guard ? 13 : 18;
      const bx=x2-Math.cos(angle)*head,by=y2-Math.sin(angle)*head;
      group.append(svgElement(this.#document,'line',{x1,y1,x2:bx,y2:by,stroke:color,'stroke-width':guard ? 7 : 13,'stroke-linecap':'round','stroke-dasharray':projected ? '7 12' : guard ? '14 10' : frozen ? '18 13' : 'none'}));
      group.append(svgElement(this.#document,'polygon',{points:`${x2},${y2} ${bx-Math.sin(angle)*width},${by+Math.cos(angle)*width} ${bx+Math.sin(angle)*width},${by-Math.cos(angle)*width}`,fill:color}));
      if(guard)group.append(svgElement(this.#document,'circle',{cx:x1,cy:y1,r:8,fill:color,stroke:'#0d1117','stroke-width':3}));
      if(frozen){
        const ice=svgElement(this.#document,'text',{x:(x1+x2)/2,y:(y1+y2)/2,'text-anchor':'middle','dominant-baseline':'central','font-size':40,fill:'#b7f4ff',stroke:'#163341','stroke-width':2,'paint-order':'stroke'});ice.textContent='❄';group.append(ice);
      }
    }
    this.#layer.append(group);
  }
  #shield(square,color,side,emptyTarget=false){
    const point=squarePoint(square,this.#orientation);
    if(!point)return;
    const group=svgElement(this.#document,'g',{class:`last-guard-shield${emptyTarget ? ' last-square-guard' : ''}`,'data-square':square});
    const title=svgElement(this.#document,'title');title.textContent=`Last round: ${side} ${emptyTarget ? 'guarded this square' : 'protected this piece'}`;group.append(title);
    group.append(svgElement(this.#document,'rect',{x:point.x*100-44,y:point.y*100-44,width:88,height:88,rx:9,fill:'none',stroke:color,'stroke-width':4,opacity:'.85'}));
    const badge=svgElement(this.#document,'g',{transform:`translate(${point.x*100+16} ${point.y*100+12}) scale(1.3)`});
    badge.append(svgElement(this.#document,'path',{d:'M2 3 L10 1 L18 3 V11 C18 17 10 23 10 23 S2 17 2 11 Z',fill:color,stroke:'#0d1117','stroke-width':1.5}));
    const letter=svgElement(this.#document,'text',{x:10,y:14,'text-anchor':'middle','font-size':10,'font-weight':700,fill:'#0d1117'});letter.textContent=side[0];badge.append(letter);
    group.append(badge);this.#layer.append(group);
  }
}
