import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { networkInterfaces } from 'node:os';
import { SimultaneousChessGame } from '../game_rules/simultaneous-chess.js';
import { InvalidMoveError } from '../game_rules/game-rules.js';

const root = new URL('../', import.meta.url);
const failure = (status, message) => Object.assign(new Error(message), { status });
const token = () => randomBytes(24).toString('hex');

/** HTTP transport only: the shared game_rules engine owns every state transition. */
export function createGameServer({ publicOrigin = process.env.PUBLIC_ORIGIN, defense = true } = {}) {
  const rooms = new Map();
  const privateAttacks = new WeakMap();
  function snapshot(room, color) {
    const state = room.game.getState();
    if (!state.submittedColors.length) privateAttacks.delete(room.game);
    const ownAttack = state.submittedColors.includes(color) ? privateAttacks.get(room.game)?.get(color) ?? null : null;
    const defenseBoard = room.game.defensePreview(color);
    const availableMoves = (defenseBoard ?? state.board).filter((piece) => piece.color === color).flatMap((piece) => room.game.legalMoves(piece.square, color));
    const canSubmit = Boolean(room.black) && !state.status.over && !(state.phase === 'defense' ? state.defenseSubmittedColors : state.submittedColors).includes(color);
    const canWithdrawAttack = defense && state.submittedColors.includes(color) && !state.defenseSubmittedColors.includes(color);
    return { ...state, ownAttack, ...(defenseBoard ? {defenseBoard} : {}), network: true, playerColor: color, activeColor: color, canSubmit, canUndo: Boolean(room.black) && (canWithdrawAttack || (!state.submittedColors.length && state.canUndo) || !defense && state.canUndo), canConfigure: false, ...(defense ? {canWithdrawAttack} : {}),
      canPass: canSubmit && (state.phase === 'defense' || availableMoves.length === 0), opponentJoined: Boolean(room.black), availableMoves,
      roomCode: room.code, revision: room.revision, gameId: room.gameId, timelineId: room.timelineId,
      undoRequestedColors: [...room.undoRequests],
      rematchRequestedColors: [...room.rematchRequests], canRematch: Boolean(room.black) };
  }
  async function body(req) {
    if (!req.headers['content-type']?.startsWith('application/json')) throw failure(415, 'Send JSON.');
    let data = '';
    for await (const chunk of req) {
      data += chunk;
      if (data.length > 8192) throw failure(413, 'Request is too large.');
    }
    try {
      const parsed = JSON.parse(data);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
      return parsed;
    } catch { throw failure(400, 'Invalid JSON object.'); }
  }
  function send(res, status, data) {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(data));
  }
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) {
        if (req.headers.origin && req.headers.origin !== (publicOrigin || `http://${req.headers.host}`)) throw failure(403, 'Use this server’s own page.');
        const now = Date.now();
        for (const [code, room] of rooms) if (now - room.updated > 6 * 60 * 60 * 1000) rooms.delete(code);
        if (req.method === 'POST' && url.pathname === '/api/rooms') {
          const input = await body(req);
          if (rooms.size >= 1000) throw failure(503, 'Too many active rooms.');
          let code;
          do { code = randomBytes(2).toString('hex').toUpperCase(); } while (rooms.has(code));
          const room = { code, white: token(), black: null, game: new SimultaneousChessGame(undefined,{defense}), gameId: 1, timelineId: 0, undoRequests: new Set(), rematchRequests: new Set(), revision: 0, updated: now };
          rooms.set(code, room);
          return send(res, 201, { code, token: room.white, state: snapshot(room, 'white') });
        }
        const match = /^\/api\/rooms\/([A-F0-9]{4}|[A-F0-9]{8})\/(join|state|move|defense|withdraw|rematch|undo)$/.exec(url.pathname);
        if (!match) throw failure(404, 'Room not found.');
        const room = rooms.get(match[1]);
        if (!room) throw failure(404, 'Room expired or the host restarted. Create a new room.');
        room.updated = now;
        if (match[2] === 'join' && req.method === 'POST') {
          await body(req);
          if (room.black) throw failure(409, 'This room already has two players.');
          room.black = token(); room.revision++;
          return send(res, 200, { code: room.code, token: room.black, state: snapshot(room, 'black') });
        }
        const credential = req.headers.authorization?.replace(/^Bearer /, '');
        const color = credential === room.white ? 'white' : room.black && credential === room.black ? 'black' : null;
        if (!color) throw failure(401, 'Your player session is not valid.');
        if (match[2] === 'state' && req.method === 'GET') return send(res, 200, snapshot(room, color));
        if (match[2] === 'undo' && req.method === 'POST') {
          const input = await body(req);
          if (!room.black || !room.game.getState().canUndo) throw failure(409, 'There is nothing to undo.');
          if (defense && room.game.getState().submittedColors.length) throw failure(409,'Use Change attack before your defense is submitted.');
          if (input.gameId !== room.gameId || input.timelineId !== room.timelineId || input.revision !== room.revision) throw failure(409, 'The position changed. Review it before requesting or accepting undo.');
          if (!['request','decline'].includes(input.action)) throw failure(400, 'Choose request or decline.');
          if (input.action === 'decline') room.undoRequests.clear();
          else {
            room.undoRequests.add(color);
            if (room.undoRequests.size === 2) {
              room.game.undo();
              room.timelineId++;
              room.undoRequests.clear();
              room.rematchRequests.clear();
            }
          }
          room.revision++;
          return send(res, 200, snapshot(room, color));
        }
        if (match[2] === 'rematch' && req.method === 'POST') {
          const input = await body(req);
          if (!room.black) throw failure(409, 'Wait for the other player to join.');
          if (input.gameId !== room.gameId) throw failure(409, 'The game changed. Refresh before requesting a rematch.');
          room.rematchRequests.add(color);
          if (room.rematchRequests.size === 2) {
              room.game = new SimultaneousChessGame(undefined,{defense});
            room.gameId++;
            room.timelineId++;
            room.undoRequests.clear();
            room.rematchRequests.clear();
          }
          room.revision++;
          return send(res, 200, snapshot(room, color));
        }
        if (['move','defense','withdraw'].includes(match[2]) && req.method === 'POST') {
          const input = await body(req);
          if (!room.black) throw failure(409, 'Wait for the other player to join.');
          if (input.gameId !== room.gameId) throw failure(409, 'The game changed. Choose your move again.');
          if (input.timelineId !== room.timelineId) throw failure(409, 'The position was undone. Choose your move again.');
          if (input.round !== room.game.getState().moveNumber) throw failure(409, 'The round changed. Choose your move again.');
          if (match[2] === 'defense') room.game.submitDefense(color,input.move);
          else if (match[2] === 'withdraw') {
            if (!room.game.withdrawAttack(color)) throw failure(409,'No attack to change.');
            privateAttacks.get(room.game)?.delete(color);
            room.timelineId++;
          } else {
            const move=room.game.submitMove(color,input.move);
            if(!privateAttacks.has(room.game))privateAttacks.set(room.game,new Map());
            privateAttacks.get(room.game).set(color,move);
          }
          room.undoRequests.clear();
          room.revision++;
          return send(res, 200, snapshot(room, color));
        }
        throw failure(405, 'Method not allowed.');
      }
      if (!['GET', 'HEAD'].includes(req.method)) throw failure(405, 'Method not allowed.');
      const path = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      // Serve only the app's public modules, never project metadata or arbitrary files.
      if (path !== 'index.html' && !/^(ui|game_rules)\/[a-zA-Z0-9_/-]+\.(js|css)$/.test(path)) throw failure(404, 'File not found.');
      if (path.endsWith('.test.js') || path === 'ui/server.js') throw failure(404, 'File not found.');
      const data = await readFile(new URL(path, root));
      res.writeHead(200, { 'Content-Type': path.endsWith('.css') ? 'text/css' : path.endsWith('.js') ? 'text/javascript' : 'text/html', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
      res.end(req.method === 'HEAD' ? undefined : data);
    } catch (error) {
      send(res, error.status ?? (error instanceof InvalidMoveError ? 400 : error.code === 'ENOENT' ? 404 : 500), { error: error.status || error instanceof InvalidMoveError ? error.message : 'Server error.' });
    }
  });
  return server;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env.PORT || 8000);
  const server = createGameServer();
  server.listen(port, process.env.HOST || '0.0.0.0', () => {
    console.log(`NRC: http://localhost:${port}`);
    for (const entries of Object.values(networkInterfaces())) for (const entry of entries ?? []) {
      if (entry.family === 'IPv4' && !entry.internal) console.log(`Other computer: http://${entry.address}:${port}`);
    }
  });
  server.on('error', (error) => { console.error(error.message); process.exitCode = 1; });
}
