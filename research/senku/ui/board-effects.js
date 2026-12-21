import {pieceSvg} from './pieces.js';
import {squarePoint} from './board-geometry.js';
import {roundPresentation} from './round-presentation.js';

const anger='<svg viewBox="0 0 40 40"><path d="M16 3v11H3M25 3v11h12M16 37V25H3"/></svg>';
const ice='<svg viewBox="0 0 80 80"><path d="M40 7v66M12 24l56 32M12 56l56-32M30 14l10 9 10-9M30 66l10-9 10 9M15 35l12-2-2-12M65 45l-12 2 2 12M15 45l12 2-2 12M65 35l-12-2 2-12"/></svg><span>FROZEN!</span>';
const bonk='<svg viewBox="0 0 100 100"><path d="m50 3 10 28 27-16-13 29 24 11-30 6 8 30-26-18-22 23 5-33L3 55l27-13-14-26 27 14Z"/></svg><span>BONK!</span>';
const nuke='<svg class="falling-bomb" viewBox="0 0 60 90"><path d="M18 5h24l-4 18c20 22 17 42-8 61C5 65 2 45 22 23Z"/><circle cx="30" cy="47" r="11"/><path class="bomb-mark" d="m30 47-3-10h6Zm0 0 10 3-4 6Zm0 0-7 9-4-7Z"/></svg><svg class="mushroom-cloud" viewBox="0 0 120 120"><path d="M47 109 40 74C5 86-6 55 17 39 5 10 40 4 57 20 79-2 110 15 104 37 135 51 115 85 81 74L75 109Z"/><path d="M30 54q15-14 30 0t30 0M49 85h24"/></svg><span>DOUBLE KO!</span>';

/** Transient board visuals; only resolved public moves enter this module. */
export class BoardEffects {
  #board; #document; #layer; #previous=null; #orientation; #timers=new Set(); #hidden=new Set();
  constructor(board,document){
    this.#board=board;this.#document=document;
    this.#layer=document.createElement('div');this.#layer.className='board-overlay board-effects';this.#layer.setAttribute('aria-hidden','true');
    board.parentElement.append(this.#layer);
  }
  #later(callback,delay){const timer=setTimeout(()=>{this.#timers.delete(timer);callback();},delay);this.#timers.add(timer);}
  #clear(){
    for(const timer of this.#timers)clearTimeout(timer);this.#timers.clear();
    for(const slot of this.#hidden)slot.classList.remove('motion-hidden');this.#hidden.clear();
    this.#layer.replaceChildren();
  }
  render(game,orientation){
    const before=this.#previous;
    const events=roundPresentation(before,game);
    const changed=this.#orientation !== orientation || before?.gameId !== game.gameId || before?.timelineId !== game.timelineId || before?.roomCode !== game.roomCode || before?.history.length !== game.history.length;
    if(changed)this.#clear();
    this.#previous=game;this.#orientation=orientation;
    if(!events.motions.length && !events.effects.length)return 0;
    const reduced=this.#document.defaultView.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const duration=reduced ? 0 : 420;
    for(const motion of events.motions)if(duration)this.#move(motion,duration);
    for(const effect of events.effects){
      const delay=effect.kind === 'bonk' ? 0 : effect.kind === 'ice' && events.effects.some(item=>item.kind === 'bonk') ? 550 : duration;
      this.#later(()=>this.#effect(effect,reduced),delay);
    }
    if(events.effects.some(effect=>effect.kind === 'nuke'))return reduced ? 1500 : 2400;
    return reduced ? 0 : duration+100;
  }
  #move({from,to,piece,captured},duration){
    const start=squarePoint(from,this.#orientation),end=squarePoint(to,this.#orientation);
    const ghost=this.#document.createElement('div');ghost.className='moving-piece';ghost.innerHTML=pieceSvg(piece.type,piece.color);
    const position=point=>({left:`${point.x*12.5}%`,top:`${point.y*12.5}%`});
    Object.assign(ghost.style,position(end));this.#layer.append(ghost);
    const destination=this.#board.querySelector(`[data-square="${to}"] .piece-slot`);
    if(destination && !captured){destination.classList.add('motion-hidden');this.#hidden.add(destination);}
    ghost.animate([{...position(start),opacity:1},{...position(end),opacity:captured ? .25 : 1}],{duration,easing:'cubic-bezier(.22,.7,.25,1)',fill:'both'});
    this.#later(()=>{ghost.remove();if(destination){destination.classList.remove('motion-hidden');this.#hidden.delete(destination);}},duration);
  }
  #effect({kind,square},reduced){
    const point=squarePoint(square,this.#orientation);if(!point)return;
    const effect=this.#document.createElement('div');effect.className=`comic-effect effect-${kind}${reduced ? ' static-effect' : ''}`;
    effect.style.left=`${point.x*12.5}%`;effect.style.top=`${point.y*12.5}%`;
    effect.innerHTML={anger,ice,bonk,nuke}[kind];this.#layer.append(effect);
    this.#later(()=>effect.remove(),reduced ? 1400 : kind === 'nuke' ? 2000 : 1500);
  }
}
