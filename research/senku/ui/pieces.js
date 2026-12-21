// Original SVG artwork. Pieces are presentation only; their types come from rules.
export const PIECE_NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

const shapes = {
  p: '<circle cx="24" cy="13" r="5.5"/><path d="M18.5 22h11l-2 5 3.5 9H17l3.5-9z"/><path d="M16 36h16l2 5H14z"/>',
  r: '<path d="M12 8h6v5h4V8h4v5h4V8h6v11l-5 5v12H17V24l-5-5z"/><path d="M15 36h18l2 5H13z"/><path class="detail" d="M17 20h14M19 32h10"/>',
  n: '<path d="m14 7 9 3 6-4 1 7c7 5 9 10 8 16l-3 7H17l2-7 7-7-7 2-6 5-6-4 5-12z"/><path class="detail" d="m16 13 3 3m9 0c-1 6-4 8-7 11"/><circle class="eye" cx="19" cy="17" r="1.3"/><path d="M15 36h20l2 5H13z"/>',
  b: '<path d="M24 7c-5 4-10 8-10 13 0 4 4 7 10 7s10-3 10-7c0-5-5-9-10-13z"/><path class="detail" d="m26 12-6 9"/><path d="M20 27h8l3 9H17zM15 36h18l2 5H13z"/><circle cx="24" cy="6" r="2"/>',
  q: '<path d="m10 15 7 5 7-9 7 9 7-5-6 17H16z"/><path class="detail" d="M17 27h14"/><path d="M16 32h16v4H16zM14 36h20l2 5H12z"/><circle cx="9" cy="12" r="2.5"/><circle cx="24" cy="8" r="2.5"/><circle cx="39" cy="12" r="2.5"/>',
  k: '<path d="M22 5h4v4h4v4h-4v5h-4v-5h-4V9h4z"/><path d="M24 22c-4-8-13-7-13 0 0 4 4 9 6 11h14c2-2 6-7 6-11 0-7-9-8-13 0z"/><path class="detail" d="M24 22v8M17 29h14"/><path d="M16 33h16v3H16zM14 36h20l2 5H12z"/>',
};

export function pieceSvg(type, color) {
  return `<svg class="piece ${color}" viewBox="0 0 48 48" aria-hidden="true" focusable="false">${shapes[type]}</svg>`;
}
