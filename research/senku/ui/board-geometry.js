export function squarePoint(square, orientation = 'white') {
  const file = 'abcdefgh'.indexOf(square?.[0]);
  const rank = Number(square?.[1])-1;
  if (file < 0 || !Number.isInteger(rank) || rank < 0 || rank > 7 || square.length !== 2) return null;
  return orientation === 'white' ? {x:file+.5,y:7.5-rank} : {x:7.5-file,y:rank+.5};
}

export function squareAtPointer(x,y,bounds,orientation = 'white') {
  if(bounds.width <= 0 || bounds.height <= 0)return null;
  const column = Math.floor((x-bounds.left)/bounds.width*8);
  const row = Math.floor((y-bounds.top)/bounds.height*8);
  if (column < 0 || column > 7 || row < 0 || row > 7) return null;
  return orientation === 'white' ? `${'abcdefgh'[column]}${8-row}` : `${'hgfedcba'[column]}${row+1}`;
}

export const svgElement = (document,tag,attributes = {}) => {
  const element=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for(const [key,value] of Object.entries(attributes)) element.setAttribute(key,String(value));
  return element;
};
