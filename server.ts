import express from 'express';
import http from 'http';
import path from 'path';
import { WebSocketServer, WebSocket } from 'ws';
import { Chess } from 'chess.js';
import { createServer as createViteServer } from 'vite';

// ---- Player accounts (Supabase): who is playing, and where rated results are written ----
// The URL and publishable key are public; the secret key lives only in the server's environment (Render),
// and without it rated games simply stay friendly.
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://xaurictspovpdevubdpl.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_b1_Rd8pHJdENa4NRYdReHw_pmTHpN2E';
const SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || '';

// The signed-in player behind a login token, or null (guest, expired or forged token)
async function verifyPlayer(token: unknown): Promise<string | null> {
  if (typeof token !== 'string' || token.length < 20) return null;
  try {
    const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${token}` } });
    if (!r.ok) return null;
    const u = await r.json();
    return typeof u?.id === 'string' ? u.id : null;
  } catch { return null; }
}

async function recordRatedGame(room: RoomState, result: 'w' | 'b' | 'draw', reason: string) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/record_rated_game`, {
    method: 'POST',
    headers: { apikey: SUPABASE_SECRET_KEY, Authorization: `Bearer ${SUPABASE_SECRET_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_room: room.roomId, p_white: room.ratedPlayers!.w, p_black: room.ratedPlayers!.b, p_result: result, p_reason: reason, p_moves: room.moves.map((m) => m.san) }),
  });
  if (!r.ok) throw new Error(`record_rated_game ${r.status}: ${await r.text()}`);
  return r.json();
}

interface PlayerConnection {
  id: string;
  userId?: string | null;   // the signed-in account, once its token is checked
  name: string;
  side: 'w' | 'b';
  ws: WebSocket;
  cameraReady: boolean;
  micMuted: boolean;
  videoOff: boolean;
  inLesson?: boolean;   // learning the hand controls on a practice board before the first move
}

interface RoomState {
  roomId: string;
  white?: PlayerConnection;
  black?: PlayerConnection;
  spectators: Map<string, { id: string; name: string; ws: WebSocket }>;
  chess: Chess;
  moves: Array<{
    san: string;
    from: string;
    to: string;
    color: string;
    piece: string;
    captured?: string;
    flags: string;
    timestamp: number;
  }>;
  status: 'waiting' | 'active' | 'ended';
  result?: string;
  hostSide?: 'w' | 'b';
  hostName?: string;
  controlMode?: 'virtual' | 'mouse' | 'voice';
  pendingUndo?: {
    requestedBy: 'w' | 'b';
  };
  pendingDraw?: {
    offeredBy: 'w' | 'b';
  };
  lastActivity: number;
  ratedWanted?: boolean;                        // the host asked for a rated duel
  ratedPlayers?: { w: string; b: string };      // locked at the first move: this game counts for these two accounts
  recorded?: boolean;
  clock?: { enabled: boolean; minutes: number; left: { w: number; b: number }; lastAt: number | null };   // the server's own clock, so a rated time-out can be checked
}

const rooms = new Map<string, RoomState>();

// Periodic cleanup of stale rooms (inactive for > 4 hours)
setInterval(() => {
  const now = Date.now();
  for (const [roomId, room] of rooms.entries()) {
    if (now - room.lastActivity > 4 * 60 * 60 * 1000) {
      rooms.delete(roomId);
    }
  }
}, 10 * 60 * 1000);

function getRoom(roomId: string): RoomState {
  let room = rooms.get(roomId);
  if (!room) {
    room = {
      roomId,
      spectators: new Map(),
      chess: new Chess(),
      moves: [],
      status: 'waiting',
      lastActivity: Date.now(),
    };
    rooms.set(roomId, room);
  }
  room.lastActivity = Date.now();
  return room;
}

function broadcastToRoom(room: RoomState, msg: any, excludeWs?: WebSocket) {
  const data = JSON.stringify(msg);
  if (room.white && room.white.ws !== excludeWs && room.white.ws.readyState === WebSocket.OPEN) {
    room.white.ws.send(data);
  }
  if (room.black && room.black.ws !== excludeWs && room.black.ws.readyState === WebSocket.OPEN) {
    room.black.ws.send(data);
  }
  for (const spectator of room.spectators.values()) {
    if (spectator.ws !== excludeWs && spectator.ws.readyState === WebSocket.OPEN) {
      spectator.ws.send(data);
    }
  }
}

// Rated if the host asked, both seats hold different signed-in accounts, and the server can record results
function ratedState(room: RoomState) {
  if (room.ratedPlayers) return { wanted: true, live: true, reason: '' };
  const wanted = !!room.ratedWanted;
  const w = room.white?.userId, b = room.black?.userId;
  const reason = !wanted ? '' : !SUPABASE_SECRET_KEY ? 'Rated games are not switched on yet. This one is friendly.'
    : !w || !b ? 'Both players must be signed in for a rated game. Until then it is friendly.'
    : w === b ? 'You cannot play a rated game against yourself.' : '';
  return { wanted, live: wanted && !reason, reason };
}
function sendRatedStatus(room: RoomState) {
  const st = ratedState(room);
  broadcastToRoom(room, { type: 'rated_status', wanted: st.wanted, live: st.live, reason: st.reason });
}

// Every way a game ends passes through here; a rated game is written to the ledger once
function finishGame(room: RoomState, winner: 'w' | 'b' | 'draw', reason: string) {
  room.status = 'ended';
  room.result = reason;
  room.pendingDraw = undefined;
  if (!room.ratedPlayers || room.recorded || room.moves.length < 2) return;   // a game abandoned before both sides moved is not rated
  room.recorded = true;
  recordRatedGame(room, winner, reason)
    .then((res) => broadcastToRoom(room, { type: 'rating_update', counted: !!res?.counted, w: res?.w, b: res?.b }))
    .catch((err) => { console.error('[Rated] could not record game', err); room.recorded = false; });
}

// The server's clock for a rated game: charge the mover for the time since the last move
function tickClock(room: RoomState, mover: 'w' | 'b') {
  const c = room.clock;
  if (!c?.enabled) return;
  const now = Date.now();
  if (c.lastAt !== null) c.left[mover] -= now - c.lastAt;   // the first move starts the clocks, as in the game
  c.lastAt = now;
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;   // hosts such as Render set PORT; 3000 locally
  const server = http.createServer(app);

  app.use((req, res, next) => {
    res.setHeader('Permissions-Policy', 'autoplay=*');
    // The game can be served from elsewhere (GitHub Pages) and still ask about rooms
    if (req.path.startsWith('/api/')) res.setHeader('Access-Control-Allow-Origin', '*');
    next();
  });

  app.use(express.json());

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', activeRooms: rooms.size });
  });

  // Relay (TURN) servers for players whose networks block a direct call. Set TURN_URLS (comma separated),
  // TURN_USERNAME and TURN_CREDENTIAL on the host; without them the call tries a direct link only.
  app.get('/api/ice', (_req, res) => {
    const urls = (process.env.TURN_URLS || '').split(',').map((u) => u.trim()).filter(Boolean);
    res.json({ iceServers: urls.length ? [{ urls, username: process.env.TURN_USERNAME, credential: process.env.TURN_CREDENTIAL }] : [] });
  });

  // Room metadata query
  app.get('/api/room/:roomId', (req, res) => {
    const { roomId } = req.params;
    const room = rooms.get(roomId);
    if (!room) {
      return res.json({ exists: false });
    }
    return res.json({
      exists: true,
      hasWhite: !!room.white,
      hasBlack: !!room.black,
      hostName: room.hostName,
      hostSide: room.hostSide,
      controlMode: room.controlMode || 'virtual',
      status: room.status,
      moveCount: room.moves.length,
      currentTurn: room.chess.turn(),
    });
  });

  // Attach WebSocket Server with dedicated path and clean upgrade handling
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    try {
      const pathname = request.url ? new URL(request.url, `http://${request.headers.host || 'localhost'}`).pathname : '';
      const secProtocol = request.headers['sec-websocket-protocol'] || '';
      // Let Vite HMR handle its own upgrade traffic
      if (typeof secProtocol === 'string' && secProtocol.includes('vite-hmr')) {
        return;
      }
      if (pathname.startsWith('/@vite') || pathname.startsWith('/@fs')) {
        return;
      }

      if (pathname === '/api/ws' || pathname === '/ws' || pathname === '/') {
        wss.handleUpgrade(request, socket, head, (ws) => {
          wss.emit('connection', ws, request);
        });
      }
    } catch (err) {
      console.error('[WS Upgrade Error]:', err);
    }
  });

  // Keep-alive heartbeat interval to prevent Cloud Run / browser idle timeouts
  const heartbeatInterval = setInterval(() => {
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.ping();
      }
    }
  }, 15000);

  wss.on('connection', (ws: WebSocket) => {
    let clientRoomId: string | null = null;
    let clientId: string = `p_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    let clientSide: 'w' | 'b' | 'spectator' | null = null;

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        const { type, roomId } = msg;

        // Heartbeat response
        if (type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong', timestamp: Date.now() }));
          return;
        }

        if (type === 'join_room') {
          const { playerName = 'Player', preferredSide = 'random', controlMode = 'virtual' } = msg;
          clientRoomId = roomId;
          const room = getRoom(roomId);

          const whiteConnected = !!(room.white && room.white.ws.readyState === WebSocket.OPEN);
          const blackConnected = !!(room.black && room.black.ws.readyState === WebSocket.OPEN);

          // Assign color side with robust reconnection handling
          let assignedSide: 'w' | 'b' | 'spectator' = 'spectator';

          if (room.white && (room.white.id === clientId || room.white.name === playerName || !whiteConnected) && preferredSide !== 'b') {
            assignedSide = 'w';
          } else if (room.black && (room.black.id === clientId || room.black.name === playerName || !blackConnected) && preferredSide !== 'w') {
            assignedSide = 'b';
          } else if (!whiteConnected && !blackConnected) {
            // First player to join (Host)
            if (preferredSide === 'b') {
              assignedSide = 'b';
            } else if (preferredSide === 'w') {
              assignedSide = 'w';
            } else {
              assignedSide = Math.random() < 0.5 ? 'w' : 'b';
            }
            room.hostName = playerName;
            room.hostSide = assignedSide;
            room.controlMode = controlMode;
            if (room.moves.length === 0) room.ratedWanted = !!msg.rated;
          } else if (!whiteConnected && blackConnected) {
            assignedSide = 'w';
          } else if (whiteConnected && !blackConnected) {
            assignedSide = 'b';
          } else if (preferredSide === 'w' && !whiteConnected) {
            assignedSide = 'w';
          } else if (preferredSide === 'b' && !blackConnected) {
            assignedSide = 'b';
          } else {
            assignedSide = 'spectator';
          }

          clientSide = assignedSide;

          if (assignedSide === 'w') {
            room.white = {
              id: clientId,
              name: playerName,
              side: 'w',
              ws,
              cameraReady: false,
              micMuted: false,
              videoOff: false,
              inLesson: !!msg.inLesson,
            };
          } else if (assignedSide === 'b') {
            room.black = {
              id: clientId,
              name: playerName,
              side: 'b',
              ws,
              cameraReady: false,
              micMuted: false,
              videoOff: false,
              inLesson: !!msg.inLesson,
            };
          } else {
            room.spectators.set(clientId, { id: clientId, name: playerName, ws });
          }

          // Check if match is now active (both players present)
          if (room.white && room.black && room.status === 'waiting') {
            room.status = 'active';
          }

          // Who is behind this seat: checked against Supabase, then everyone hears whether the game is rated
          if (assignedSide === 'w' || assignedSide === 'b') {
            const seat = assignedSide === 'w' ? room.white! : room.black!;
            verifyPlayer(msg.accessToken).then((userId) => {
              if (seat.ws !== ws) return;   // the seat changed hands meanwhile
              seat.userId = userId;
              sendRatedStatus(room);
            });
          }

          const opponent =
            assignedSide === 'w'
              ? room.black
              : assignedSide === 'b'
              ? room.white
              : undefined;

          // Send confirmation to joining player
          ws.send(
            JSON.stringify({
              type: 'room_joined',
              roomId,
              playerId: clientId,
              side: assignedSide,
              hostName: room.hostName,
              hostSide: room.hostSide,
              controlMode: room.controlMode,
              status: room.status,
              fen: room.chess.fen(),
              turn: room.chess.turn(),
              moves: room.moves,
              opponent: opponent
                ? {
                    id: opponent.id,
                    name: opponent.name,
                    side: opponent.side,
                    connected: true,
                    micMuted: opponent.micMuted,
                    videoOff: opponent.videoOff,
                    inLesson: !!opponent.inLesson,
                  }
                : null,
            })
          );

          // Notify existing opponent that player joined
          if (opponent && opponent.ws.readyState === WebSocket.OPEN) {
            opponent.ws.send(
              JSON.stringify({
                type: 'player_joined',
                opponent: {
                  id: clientId,
                  name: playerName,
                  side: assignedSide,
                  connected: true,
                  micMuted: false,
                  videoOff: false,
                  inLesson: !!msg.inLesson,
                },
                status: room.status,
              })
            );
          }

          return;
        }

        if (!clientRoomId) return;
        const room = rooms.get(clientRoomId);
        if (!room) return;
        room.lastActivity = Date.now();

        // 1. Move Execution
        if (type === 'make_move') {
          const { from, to, promotion = 'q' } = msg;
          const currentTurn = room.chess.turn();

          // Enforce side turn permissions
          if (clientSide !== currentTurn) {
            ws.send(
              JSON.stringify({
                type: 'error',
                message: "It is not your turn to play.",
                fen: room.chess.fen(),
                turn: room.chess.turn(),
                moves: room.moves,
              })
            );
            return;
          }

          try {
            const moveResult = room.chess.move({
              from,
              to,
              promotion,
            });

            if (moveResult) {
              const record = {
                san: moveResult.san,
                from: moveResult.from,
                to: moveResult.to,
                color: moveResult.color,
                piece: moveResult.piece,
                captured: moveResult.captured,
                flags: moveResult.flags,
                timestamp: Date.now(),
              };
              room.moves.push(record);
              tickClock(room, moveResult.color as 'w' | 'b');
              if (room.moves.length === 1 && ratedState(room).live) {   // the first move seals a rated game for these two accounts
                room.ratedPlayers = { w: room.white!.userId!, b: room.black!.userId! };
                sendRatedStatus(room);
              }

              let gameOverReason: string | undefined;
              if (room.chess.isCheckmate()) {
                gameOverReason = `Checkmate! ${moveResult.color === 'w' ? 'White' : 'Black'} wins!`;
                finishGame(room, moveResult.color as 'w' | 'b', gameOverReason);
              } else if (room.chess.isDraw()) {
                gameOverReason = 'Match drawn.';
                finishGame(room, 'draw', gameOverReason);
              }

              broadcastToRoom(room, {
                type: 'move_made',
                move: record,
                fen: room.chess.fen(),
                turn: room.chess.turn(),
                inCheck: room.chess.inCheck(),
                isGameOver: room.chess.isGameOver(),
                result: gameOverReason,
                moves: room.moves,
              });
            } else {
              ws.send(JSON.stringify({
                type: 'error',
                message: 'Illegal move.',
                fen: room.chess.fen(),
                turn: room.chess.turn(),
                moves: room.moves,
              }));
            }
          } catch (err: any) {
            ws.send(JSON.stringify({
              type: 'error',
              message: err?.message || 'Invalid move.',
              fen: room.chess.fen(),
              turn: room.chess.turn(),
              moves: room.moves,
            }));
          }
          return;
        }

        // 2. Undo Request & Response
        if (type === 'request_undo' && room.ratedPlayers) {
          ws.send(JSON.stringify({ type: 'error', message: 'Takebacks are off in rated games.' }));
          return;
        }
        if (type === 'request_undo') {
          if (clientSide === 'spectator') return;
          const opponent = clientSide === 'w' ? room.black : room.white;
          if (opponent && opponent.ws.readyState === WebSocket.OPEN) {
            room.pendingUndo = { requestedBy: clientSide! };
            opponent.ws.send(
              JSON.stringify({
                type: 'undo_requested',
                requestedBy: clientSide,
              })
            );
          }
          return;
        }

        if (type === 'respond_undo') {
          const { accept } = msg;
          if (room.pendingUndo) {
            const requester = room.pendingUndo.requestedBy === 'w' ? room.white : room.black;
            if (accept) {
              // Take back the requester's own last move: one ply if the rival hasn't replied yet, two if they have
              const plies = room.chess.turn() === room.pendingUndo.requestedBy ? 2 : 1;
              // (a player who hasn't moved yet has nothing to take back)
              const undoCount = room.moves.length >= plies ? plies : 0;
              for (let i = 0; i < undoCount; i++) {
                room.chess.undo();
                room.moves.pop();
              }

              broadcastToRoom(room, {
                type: 'undo_executed',
                fen: room.chess.fen(),
                turn: room.chess.turn(),
                moves: room.moves,
                inCheck: room.chess.inCheck(),
              });
            } else {
              if (requester && requester.ws.readyState === WebSocket.OPEN) {
                requester.ws.send(
                  JSON.stringify({
                    type: 'undo_declined',
                  })
                );
              }
            }
            room.pendingUndo = undefined;
          }
          return;
        }

        // 3. Draw Offer & Response
        if (type === 'offer_draw') {
          if (clientSide === 'spectator') return;
          const opponent = clientSide === 'w' ? room.black : room.white;
          if (opponent && opponent.ws.readyState === WebSocket.OPEN) {
            room.pendingDraw = { offeredBy: clientSide! };
            opponent.ws.send(
              JSON.stringify({
                type: 'draw_offered',
                offeredBy: clientSide,
              })
            );
          }
          return;
        }

        if (type === 'respond_draw') {
          const { accept } = msg;
          if (room.pendingDraw) {
            if (accept) {
              finishGame(room, 'draw', 'Draw agreed by both players.');
              broadcastToRoom(room, {
                type: 'game_ended',
                result: room.result,
              });
            } else {
              const offerer = room.pendingDraw.offeredBy === 'w' ? room.white : room.black;
              if (offerer && offerer.ws.readyState === WebSocket.OPEN) {
                offerer.ws.send(JSON.stringify({ type: 'draw_declined' }));
              }
            }
            room.pendingDraw = undefined;
          }
          return;
        }

        // 4. Resignation
        if (type === 'resign') {
          if (clientSide === 'spectator') return;
          if (room.status === 'ended') return;
          const winner = clientSide === 'w' ? 'Black' : 'White';
          finishGame(room, clientSide === 'w' ? 'b' : 'w', `${clientSide === 'w' ? 'White' : 'Black'} resigned. ${winner} wins!`);
          broadcastToRoom(room, {
            type: 'game_ended',
            result: room.result,
          });
          return;
        }

        // 4b. Game clock: pass the clock setting and both times on to the rival
        if (type === 'clock_sync') {
          if (clientSide === 'spectator') return;
          if (room.moves.length === 0 || msg.restart) {
            const ms = (Number(msg.minutes) || 10) * 60000;
            room.clock = { enabled: !!msg.enabled, minutes: Number(msg.minutes) || 10, left: { w: ms, b: ms }, lastAt: null };
          }
          const opponent = clientSide === 'w' ? room.black : room.white;
          if (opponent && opponent.ws.readyState === WebSocket.OPEN) {
            opponent.ws.send(
              JSON.stringify({
                type: 'opponent_clock',
                enabled: !!msg.enabled,
                minutes: Number(msg.minutes) || 10,
                times: msg.times && typeof msg.times.w === 'number' && typeof msg.times.b === 'number' ? msg.times : null,
                restart: !!msg.restart,
              })
            );
          }
          return;
        }

        // 4c. A clock ran out: that side loses (either player's game may report it; the first report ends it)
        if (type === 'flag') {
          if (clientSide === 'spectator' || room.status === 'ended') return;
          const side: 'w' | 'b' = msg.side === 'b' ? 'b' : 'w';
          if (room.ratedPlayers) {   // a rated time-out must agree with the server's own clock (2 s grace for the network)
            const c = room.clock;
            const left = !c?.enabled ? Infinity : c.left[side] - (room.chess.turn() === side && c.lastAt !== null ? Date.now() - c.lastAt : 0);
            if (left > 2000) return;
          }
          const flagged = side === 'b' ? 'Black' : 'White';
          const winner = flagged === 'White' ? 'Black' : 'White';
          finishGame(room, side === 'w' ? 'b' : 'w', `${flagged} ran out of time. ${winner} wins!`);
          broadcastToRoom(room, {
            type: 'game_ended',
            result: room.result,
          });
          return;
        }

        // 5. WebRTC Peer-to-Peer Signaling (Video & Audio exchange)
        if (type === 'signal_offer' || type === 'signal_answer' || type === 'signal_ice') {
          const targetOpponent = clientSide === 'w' ? room.black : clientSide === 'b' ? room.white : null;
          if (targetOpponent && targetOpponent.ws.readyState === WebSocket.OPEN) {
            targetOpponent.ws.send(
              JSON.stringify({
                type,
                sender: clientSide,
                data: msg.data,
              })
            );
          } else {
            console.log(`[Signaling] ${type} from ${clientSide} waiting for opponent in room ${clientRoomId}`);
          }
          return;
        }

        // 6. Media State (Mute/Video toggle notifications)
        if (type === 'media_state') {
          const { micMuted, videoOff } = msg;
          if (clientSide === 'w' && room.white) {
            room.white.micMuted = !!micMuted;
            room.white.videoOff = !!videoOff;
          } else if (clientSide === 'b' && room.black) {
            room.black.micMuted = !!micMuted;
            room.black.videoOff = !!videoOff;
          }
          const opponent = clientSide === 'w' ? room.black : room.white;
          if (opponent && opponent.ws.readyState === WebSocket.OPEN) {
            opponent.ws.send(
              JSON.stringify({
                type: 'opponent_media_state',
                side: clientSide,
                micMuted,
                videoOff,
              })
            );
          }
          return;
        }

        // The call's backup route: video frames and voice passed straight to the rival when their direct call cannot connect
        if (type === 'relay_video' || type === 'relay_audio') {
          const opponent = clientSide === 'w' ? room.black : clientSide === 'b' ? room.white : undefined;
          // A video frame is dropped when the rival's line is backed up, so their picture never falls behind; voice always goes
          const backedUp = type === 'relay_video' && opponent && opponent.ws.bufferedAmount > 64 * 1024;
          if (!backedUp && typeof msg.d === 'string' && msg.d.length < 300_000 && opponent && opponent.ws.readyState === WebSocket.OPEN) {
            opponent.ws.send(JSON.stringify({ type: type === 'relay_video' ? 'opponent_relay_video' : 'opponent_relay_audio', d: msg.d }));
          }
          return;
        }

        // How a player's call tried to connect: logged so failed calls can be diagnosed
        if (type === 'call_report') {
          console.log('[call-report]', JSON.stringify({ room: roomId, side: clientSide, ...(msg.data && typeof msg.data === 'object' ? msg.data : {}) }).slice(0, 2000));
          return;
        }

        // A piece being carried (lifted, moving, set down): passed straight to the rival so they see it live
        if (type === 'hold') {
          const opponent = clientSide === 'w' ? room.black : clientSide === 'b' ? room.white : undefined;
          const kind = msg.kind === 'lift' || msg.kind === 'move' || msg.kind === 'end' ? msg.kind : null;
          const square = typeof msg.square === 'string' && /^[a-h][1-8]$/.test(msg.square) ? msg.square : null;
          const x = Number(msg.x), z = Number(msg.z);
          if (kind && square && Number.isFinite(x) && Number.isFinite(z) && opponent && opponent.ws.readyState === WebSocket.OPEN) {
            opponent.ws.send(JSON.stringify({ type: 'opponent_hold', kind, square, x: Math.max(-5, Math.min(5, x)), z: Math.max(-5, Math.min(5, z)) }));
          }
          return;
        }

        // The player started or finished the hand lesson: the rival is told they are on their way
        if (type === 'lesson_state') {
          const me = clientSide === 'w' ? room.white : clientSide === 'b' ? room.black : undefined;
          if (me) me.inLesson = !!msg.inLesson;
          const opponent = clientSide === 'w' ? room.black : room.white;
          if (opponent && opponent.ws.readyState === WebSocket.OPEN) {
            opponent.ws.send(JSON.stringify({ type: 'opponent_lesson_state', inLesson: !!msg.inLesson }));
          }
          return;
        }

        // 7. Restart / Rematch Request
        if (type === 'request_rematch') {
          room.chess.reset();
          room.moves = [];
          room.status = 'active';
          room.result = undefined;
          room.ratedPlayers = undefined;
          room.recorded = false;
          if (room.clock) { const ms = room.clock.minutes * 60000; room.clock = { ...room.clock, left: { w: ms, b: ms }, lastAt: null }; }
          setTimeout(() => sendRatedStatus(room), 0);
          broadcastToRoom(room, {
            type: 'rematch_started',
            fen: room.chess.fen(),
            turn: room.chess.turn(),
          });
          return;
        }
      } catch (err) {
        console.error('[Server WS Error]:', err);
      }
    });

    ws.on('close', () => {
      if (!clientRoomId) return;
      const room = rooms.get(clientRoomId);
      if (!room) return;

      if (clientSide === 'w' && room.white?.id === clientId) {
        room.white = undefined;
        if (room.black && room.black.ws.readyState === WebSocket.OPEN) {
          room.black.ws.send(
            JSON.stringify({
              type: 'player_left',
              side: 'w',
            })
          );
        }
      } else if (clientSide === 'b' && room.black?.id === clientId) {
        room.black = undefined;
        if (room.white && room.white.ws.readyState === WebSocket.OPEN) {
          room.white.ws.send(
            JSON.stringify({
              type: 'player_left',
              side: 'b',
            })
          );
        }
      } else {
        room.spectators.delete(clientId);
      }

      if (!room.white && !room.black && room.spectators.size === 0) {
        room.status = 'waiting';
      }
    });
  });

  // Logo download route with attachment header
  app.get('/api/download-logo', (req, res) => {
    const variant = (req.query.variant as string) || 'standard';
    let file = 'shatranj-logo.png';
    if (variant === '4k') file = 'shatranj-logo-4k.png';
    else if (variant === 'dark') file = 'shatranj-logo-dark.png';
    else if (variant === 'crest') file = 'shatranj-crest.png';
    else if (variant === 'crest1024') file = 'shatranj-crest-1024.png';
    else if (variant === 'svg') file = 'shatranj-logo.svg';
    else if (variant === 'page-svg' || variant === 'page') file = 'shatranj-match-setup-page.svg';
    else if (variant === 'folio-svg' || variant === 'folio') file = 'shatranj-codex-folio.svg';
    else if (variant === 'page-png') file = 'shatranj-match-setup-page.png';
    else if (variant === 'folio-png') file = 'shatranj-codex-folio.png';

    const filePath = path.join(process.cwd(), 'public', file);
    res.download(filePath, file);
  });

  app.get('/api/download-page-svg', (req, res) => {
    const type = (req.query.type as string) || 'page';
    const file = type === 'folio' ? 'shatranj-codex-folio.svg' : 'shatranj-match-setup-page.svg';
    const filePath = path.join(process.cwd(), 'public', file);
    res.download(filePath, file);
  });

  // Vite integration
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Spatial 3D Chess server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
