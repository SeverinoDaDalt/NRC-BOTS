/** Pointer gestures only. The controller validates every drag and destination. */
export function bindPieceDragging(board, document, controller) {
  let gesture = null;
  let suppressClick = false;
  const cleanup = () => {
    if (!gesture) return;
    const previous = gesture;
    gesture = null;
    previous.ghost?.remove();
    previous.square.classList.remove('drag-source');
    if (board.hasPointerCapture(previous.pointerId)) board.releasePointerCapture(previous.pointerId);
  };
  board.addEventListener('dragstart', (event) => event.preventDefault());
  board.addEventListener('pointerdown', (event) => {
    suppressClick = false;
    if (event.button !== 0 || !event.isPrimary || gesture) return;
    const square = event.target.closest('[data-square]');
    if (square?.dataset.draggable !== 'true') return;
    gesture = {square, from:square.dataset.square, x:event.clientX, y:event.clientY, pointerId:event.pointerId};
  });
  board.addEventListener('pointermove', (event) => {
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    if (!gesture.ghost) {
      if (Math.hypot(event.clientX-gesture.x,event.clientY-gesture.y) < 6) return;
      if (!controller.beginDrag(gesture.from)) { cleanup(); return; }
      board.setPointerCapture(event.pointerId);
      const bounds = gesture.square.getBoundingClientRect();
      const ghost = document.createElement('div');
      ghost.className = 'drag-piece';
      ghost.setAttribute('aria-hidden','true');
      ghost.innerHTML = gesture.square.querySelector('.piece-slot').innerHTML;
      ghost.style.width = `${bounds.width}px`;
      ghost.style.height = `${bounds.height}px`;
      document.body.append(ghost);
      gesture.ghost = ghost;
      gesture.square.classList.add('drag-source');
      suppressClick = true;
    }
    gesture.ghost.style.left = `${event.clientX}px`;
    gesture.ghost.style.top = `${event.clientY}px`;
    event.preventDefault();
  });
  board.addEventListener('pointerup', (event) => {
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const {from,ghost} = gesture;
    const target = document.elementFromPoint(event.clientX,event.clientY)?.closest('[data-square]');
    cleanup();
    if (ghost) void controller.dropPiece(from, target && board.contains(target) ? target.dataset.square : null);
  });
  const cancel = () => {
    const dragging = Boolean(gesture?.ghost);
    cleanup();
    if (dragging) controller.clearSelection();
  };
  board.addEventListener('pointercancel',cancel);
  board.addEventListener('lostpointercapture',cancel);
  board.addEventListener('click', (event) => {
    if (suppressClick) { suppressClick = false; event.preventDefault(); event.stopImmediatePropagation(); }
  },true);
}
