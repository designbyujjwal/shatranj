import { CallBackup } from './callBackup';
import type { Square } from 'chess.js';
import type { PieceColor, MoveRecord, OnlineOpponent } from '../types';
import { duelSocketUrl, duelApiUrl } from './duelServer';
import { supabase } from './account';

export interface MultiplayerCallbacks {
  onRoomJoined?: (data: {
    roomId: string;
    side: PieceColor | 'spectator';
    hostName?: string;
    hostSide?: PieceColor;
    controlMode?: string;
    status: 'waiting' | 'active' | 'ended';
    fen: string;
    turn: 'w' | 'b';
    moves: MoveRecord[];
    opponent: OnlineOpponent | null;
  }) => void;
  onPlayerJoined?: (opponent: OnlineOpponent, status: 'waiting' | 'active' | 'ended') => void;
  onPlayerLeft?: (side: 'w' | 'b') => void;
  onMoveMade?: (data: {
    move: MoveRecord;
    fen: string;
    turn: 'w' | 'b';
    inCheck: boolean;
    isGameOver: boolean;
    result?: string;
    moves: MoveRecord[];
  }) => void;
  onUndoRequested?: (requestedBy: 'w' | 'b') => void;
  onUndoExecuted?: (data: { fen: string; turn: 'w' | 'b'; moves: MoveRecord[]; inCheck: boolean }) => void;
  onUndoDeclined?: () => void;
  onDrawOffered?: (offeredBy: 'w' | 'b') => void;
  onDrawDeclined?: () => void;
  onGameEnded?: (result: string) => void;
  onRematchStarted?: (data: { fen: string; turn: 'w' | 'b' }) => void;
  onRemoteStream?: (stream: MediaStream | null) => void;
  onLocalStream?: (stream: MediaStream | null) => void;
  onOpponentMediaState?: (data: { side: 'w' | 'b'; micMuted?: boolean; videoOff?: boolean }) => void;
  onOpponentLesson?: (inLesson: boolean) => void;
  onOpponentHold?: (h: { kind: 'lift' | 'move' | 'end'; square: string; x: number; z: number }) => void;   // the rival's carried piece, live   // the rival is learning the hand controls before the first move
  onOpponentClock?: (data: { enabled: boolean; minutes: number; times: { w: number; b: number } | null; restart: boolean }) => void;
  onRatedStatus?: (data: { wanted: boolean; live: boolean; reason: string }) => void;
  onRatingUpdate?: (data: { counted: boolean; w: { before: number; after: number; delta: number }; b: { before: number; after: number; delta: number } }) => void;
  onError?: (message: string, recoveryData?: { fen?: string; turn?: 'w' | 'b'; moves?: MoveRecord[] }) => void;
  onConnectionChange?: (connected: boolean) => void;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun3.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
    { urls: 'stun:stun.services.mozilla.com' },
  ],
  iceCandidatePoolSize: 10,
};

// Relay servers come from the duel server (/api/ice), so their credentials stay out of the game's code
let relayServers: Promise<RTCIceServer[]> | null = null;
const loadRelayServers = () =>
  (relayServers ??= fetch(duelApiUrl('/api/ice'))
    .then((r) => (r.ok ? r.json() : { iceServers: [] }))
    .then((j) => (Array.isArray(j.iceServers) ? j.iceServers : []))
    .catch(() => []));

class MultiplayerService {
  private ws: WebSocket | null = null;
  private pc: RTCPeerConnection | null = null;
  private dataChannel: RTCDataChannel | null = null;
  private localStream: MediaStream | null = null;
  private remoteStream: MediaStream | null = null;
  private currentRoomId: string | null = null;
  private mySide: PieceColor | 'spectator' | null = null;
  private isConnected = false;
  private callbacks: MultiplayerCallbacks = {};
  private wantRated = false;   // the host's choice in the book: a rated duel (only counts if both are signed in)
  public setRated(on: boolean) { this.wantRated = on; }
  // In the hand lesson: sent with the join (the lesson can start before the room is reached) and whenever it changes
  private inLesson = false;
  public setInLesson(on: boolean) {
    this.inLesson = on;
    if (this.ws?.readyState === WebSocket.OPEN && this.currentRoomId) {
      this.ws.send(JSON.stringify({ type: 'lesson_state', roomId: this.currentRoomId, inLesson: on }));
    }
  }
  public isRated() { return this.wantRated; }

  // The piece this player carries, streamed to the rival: lift and set-down at once, movement at most 30 times a second
  // (the latest position always goes out last)
  private holdLastSent = 0;
  private holdPending: ReturnType<typeof setTimeout> | null = null;
  public sendHold(h: { kind: 'lift' | 'move' | 'end'; square: string; x: number; z: number }) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.currentRoomId) return;
    const send = () => {
      this.holdLastSent = performance.now();
      this.ws?.send(JSON.stringify({ type: 'hold', roomId: this.currentRoomId, ...h }));
    };
    if (this.holdPending) { clearTimeout(this.holdPending); this.holdPending = null; }
    const wait = 33 - (performance.now() - this.holdLastSent);
    if (h.kind !== 'move' || wait <= 0) send();
    else this.holdPending = setTimeout(() => { this.holdPending = null; send(); }, wait);
  }

  // Heartbeat & Auto-reconnect
  private pingInterval: any = null;
  private reconnectTimer: any = null;
  private isIntentionalDisconnect = false;
  private lastJoinParams: { roomId: string; playerName: string; preferredSide: string; controlMode: string } | null = null;

  // WebRTC Perfect Negotiation State
  private makingOffer = false;
  private ignoreOffer = false;
  private isPolite = false;
  private pendingIceCandidates: RTCIceCandidateInit[] = [];
  // Relay servers are asked for on joining; a call waits (briefly) for the answer so a working relay is not missed
  private relayReady: Promise<unknown> = Promise.resolve();
  // The backup route: video and voice through the duel server when the direct call cannot connect
  private backup = new CallBackup(
    (type, d) => {
      if (this.ws?.readyState !== WebSocket.OPEN || !this.currentRoomId) return false;
      this.ws.send(JSON.stringify({ type, roomId: this.currentRoomId, d }));
      return true;
    },
    () => this.ws?.bufferedAmount ?? 0,
  );
  private backupWatch: ReturnType<typeof setTimeout> | null = null;
  private iceRestarts = 0;   // a direct call that keeps failing is retried twice, then the backup route carries it
  private reported = new Set<string>();   // one report per reason per call
  private messageQueue: Promise<void> = Promise.resolve();
  private relayIce: RTCIceServer[] = [];
  private mediaPromise: Promise<MediaStream | null> | null = null;

  public setCallbacks(callbacks: MultiplayerCallbacks) {
    this.callbacks = callbacks;
  }

  public getIsConnected(): boolean {
    return this.isConnected;
  }

  public getMySide(): PieceColor | 'spectator' | null {
    return this.mySide;
  }

  public getCurrentRoomId(): string | null {
    return this.currentRoomId;
  }

  public getLocalStream(): MediaStream | null {
    return this.localStream;
  }

  public setLocalStream(stream: MediaStream) {
    // The hand tracker hands over its camera alone: keep the microphone we already have, so the voice still goes out
    if (!stream.getAudioTracks().length && this.localStream) {
      const merged = new MediaStream(stream.getVideoTracks());
      this.localStream.getAudioTracks().forEach((t) => merged.addTrack(t));
      stream = merged;
    }
    this.localStream = stream;
    this.callbacks.onLocalStream?.(stream);
    if (this.pc) {
      this.attachLocalTracksToPC(stream);
    }
    if (this.backup.isSending()) { this.backup.stop(); this.backup.start(stream); }
    // The camera came first (hand tracking): the call still needs the voice, so ask for the microphone on its own
    if (!stream.getAudioTracks().length && this.currentRoomId) this.addMicrophone();
  }

  /** Add the microphone to a stream that has only the camera (the hand tracker's), keeping that camera. */
  private micPromise: Promise<void> | null = null;
  private addMicrophone(): Promise<void> {
    if (this.micPromise) return this.micPromise;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) return Promise.resolve();
    this.micPromise = navigator.mediaDevices
      .getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
      .then((mic) => {
        const track = mic.getAudioTracks()[0];
        if (!track) return;
        const merged = new MediaStream([...(this.localStream?.getVideoTracks() ?? []), track]);
        this.localStream = merged;
        this.callbacks.onLocalStream?.(merged);
        this.attachLocalTracksToPC(merged);
        if (this.backup.isSending()) { this.backup.stop(); this.backup.start(merged); }
        this.broadcastMediaState();   // the rival's card shows the microphone as on
      })
      .catch((err) => console.warn('[Multiplayer] No microphone for the call:', err))
      .finally(() => { this.micPromise = null; });
    return this.micPromise;
  }

  public getRemoteStream(): MediaStream | null {
    return this.remoteStream;
  }

  /**
   * Request local camera and microphone with fallback
   */
  public async initLocalMedia(): Promise<MediaStream | null> {
    if (this.localStream) return this.localStream;
    if (this.mediaPromise) return this.mediaPromise;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      return null;
    }

    this.mediaPromise = (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            width: { ideal: 640 },
            height: { ideal: 480 },
            frameRate: { ideal: 30, max: 30 },
            facingMode: 'user',
          },
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });

        this.localStream = stream;
        this.callbacks.onLocalStream?.(stream);
        this.attachLocalTracksToPC(stream);
        return stream;
      } catch (err: any) {
        console.warn('[Multiplayer] Full media request failed, attempting audio-only or video-only:', err);
        try {
          const videoOnly = await navigator.mediaDevices.getUserMedia({ video: true });
          this.localStream = videoOnly;
          this.callbacks.onLocalStream?.(videoOnly);
          this.attachLocalTracksToPC(videoOnly);
          return videoOnly;
        } catch {
          try {
            const audioOnly = await navigator.mediaDevices.getUserMedia({ audio: true });
            this.localStream = audioOnly;
            this.callbacks.onLocalStream?.(audioOnly);
            this.attachLocalTracksToPC(audioOnly);
            return audioOnly;
          } catch (audioErr) {
            console.warn('[Multiplayer] No media devices available:', audioErr);
            return null;
          }
        }
      } finally {
        this.mediaPromise = null;
      }
    })();

    return this.mediaPromise;
  }

  public async ensureLocalMedia(): Promise<MediaStream | null> {
    if (this.localStream) {
      if (!this.localStream.getAudioTracks().length) await this.addMicrophone();   // the hand tracker's camera alone has no voice
      return this.localStream;
    }
    if (this.mediaPromise) return this.mediaPromise;
    return this.initLocalMedia();
  }

  /**
   * Safely attach local tracks to the active RTCPeerConnection
   */
  private attachLocalTracksToPC(stream: MediaStream) {
    if (!this.pc) return;
    // One audio and one video transceiver per call: tracks go in with replaceTrack, which needs no new offer
    this.pc.getTransceivers().forEach((tr) => {
      if (tr.currentDirection === 'stopped') return;
      const kind = tr.receiver.track.kind;
      const track = kind === 'audio' ? stream.getAudioTracks()[0] : stream.getVideoTracks()[0];
      if (track && tr.sender.track !== track) {
        tr.sender.replaceTrack(track)
          .then(() => { if (kind === 'video') this.capCallVideo(tr.sender); })
          .catch((err) => console.warn('[Multiplayer] replaceTrack error:', err));
      }
    });
  }

  /**
   * The call's video is shown on small cards: about 480 px wide at 20 frames a second and at most 350 kbit/s is plenty,
   * and it keeps a relayed call (which is metered both ways) to a fifth of what an uncapped 640 px, 30 fps stream uses.
   * The hand tracker keeps its full camera; only what is sent is scaled down.
   */
  private capCallVideo(sender: RTCRtpSender) {
    const params = sender.getParameters();
    if (!params.encodings?.length) return;   // not negotiated yet: applied again once the call connects
    const width = sender.track?.getSettings().width || 640;
    const enc = params.encodings[0];
    enc.maxBitrate = 350_000;
    enc.maxFramerate = 20;
    enc.scaleResolutionDownBy = Math.max(1, width / 480);
    sender.setParameters(params).catch((err) => console.warn('[Multiplayer] video cap notice:', err));
  }

  private waitForRelays() {
    return Promise.race([this.relayReady, new Promise((r) => setTimeout(r, 3000))]);
  }

  /** If the direct call is not up after this long, the backup route carries video and voice */
  private armBackup(pc: RTCPeerConnection, afterMs: number) {
    if (this.backupWatch) clearTimeout(this.backupWatch);
    this.backupWatch = setTimeout(() => {
      this.backupWatch = null;
      if (this.pc !== pc || pc.connectionState === 'connected') return;
      console.log('[Multiplayer] Direct call not connected: using the backup route through the duel server');
      this.backup.start(this.localStream);
      this.reportCall(pc, 'backup');
    }, afterMs);
  }

  /** A short account of how the call tried to connect, written to the duel server's log */
  private async reportCall(pc: RTCPeerConnection, reason: string) {
    if (this.reported.has(reason)) return;
    this.reported.add(reason);
    try {
      const stats = await pc.getStats();
      const local: Record<string, number> = {}, remote: Record<string, number> = {};
      let pair = '';
      stats.forEach((r: any) => {
        if (r.type === 'local-candidate') local[`${r.candidateType}/${r.protocol}${r.relayProtocol ? '/' + r.relayProtocol : ''}`] = (local[`${r.candidateType}/${r.protocol}${r.relayProtocol ? '/' + r.relayProtocol : ''}`] || 0) + 1;
        if (r.type === 'remote-candidate') remote[`${r.candidateType}/${r.protocol}`] = (remote[`${r.candidateType}/${r.protocol}`] || 0) + 1;
        if (r.type === 'candidate-pair' && r.nominated) pair = r.state;
      });
      if (this.ws?.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({
          type: 'call_report', roomId: this.currentRoomId,
          data: { reason, connection: pc.connectionState, ice: pc.iceConnectionState, relays: this.relayIce.length, local, remote, pair, ua: navigator.userAgent.slice(0, 120) },
        }));
      }
    } catch { /* stats unavailable */ }
  }

  /**
   * Connect to WebSocket server and join room
   */
  public async joinRoom(
    roomId: string,
    playerName: string,
    preferredSide: 'w' | 'b' | 'random' = 'random',
    controlMode: string = 'virtual'
  ) {
    this.currentRoomId = roomId;
    this.isIntentionalDisconnect = false;
    this.lastJoinParams = { roomId, playerName, preferredSide, controlMode };
    this.relayReady = loadRelayServers().then((servers) => { this.relayIce = servers; });

    // Start local camera media in parallel
    this.ensureLocalMedia().catch((err) => {
      console.warn('[Multiplayer] Media stream notice:', err);
    });

    this.connectWs(this.lastJoinParams);
  }

  private connectWs(params: { roomId: string; playerName: string; preferredSide: string; controlMode: string }) {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.ws) {
      try {
        this.ws.close();
      } catch {}
      this.ws = null;
    }

    // Dedicated /api/ws endpoint prevents Vite HMR interference; the server may live elsewhere (duelServer)
    const wsUrl = duelSocketUrl();

    try {
      this.ws = new WebSocket(wsUrl);

      this.ws.onopen = () => {
        this.isConnected = true;
        this.callbacks.onConnectionChange?.(true);

        // Clear any previous ping interval and start a robust 12-second keep-alive heartbeat
        if (this.pingInterval) clearInterval(this.pingInterval);
        this.pingInterval = setInterval(() => {
          if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 12000);

        // The login token lets the server know which account sits in this seat (for rated games)
        const socket = this.ws;
        supabase.auth.getSession().catch(() => ({ data: { session: null } })).then(({ data }) => {
          if (!socket || socket.readyState !== WebSocket.OPEN) return;
          socket.send(
            JSON.stringify({
              type: 'join_room',
              roomId: params.roomId,
              playerName: params.playerName,
              preferredSide: this.mySide || params.preferredSide,
              controlMode: params.controlMode,
              rated: this.wantRated,
              inLesson: this.inLesson,
              accessToken: data.session?.access_token,
            })
          );
        });
      };

      this.ws.onmessage = async (event) => {
        try {
          const msg = JSON.parse(event.data);
          this.messageQueue = this.messageQueue.then(() => this.handleMessage(msg)).catch((err) => {
            console.error('[Multiplayer] Error handling WS message:', err);
          });
        } catch (err) {
          console.error('[Multiplayer] Error processing WS message:', err);
        }
      };

      this.ws.onerror = (err) => {
        console.warn('[Multiplayer] WS error:', err);
      };

      this.ws.onclose = () => {
        this.isConnected = false;
        this.callbacks.onConnectionChange?.(false);
        if (this.pingInterval) {
          clearInterval(this.pingInterval);
          this.pingInterval = null;
        }

        // Automatic seamless reconnection with exponential safety
        if (!this.isIntentionalDisconnect && this.lastJoinParams) {
          if (!this.reconnectTimer) {
            this.reconnectTimer = setTimeout(() => {
              this.reconnectTimer = null;
              if (!this.isIntentionalDisconnect && this.lastJoinParams) {
                console.log('[Multiplayer] Reconnecting to peer match...');
                this.connectWs(this.lastJoinParams);
              }
            }, 1800);
          }
        }
      };
    } catch (err: any) {
      this.callbacks.onError?.(err?.message || 'Failed to connect to multiplayer server.');
    }
  }

  /**
   * Initialize WebRTC Peer Connection with Perfect Negotiation pattern + RTCDataChannel
   */
  private setupPeerConnection() {
    if (this.pc) {
      try {
        this.pc.close();
      } catch {}
      this.pc = null;
    }

    if (this.dataChannel) {
      try {
        this.dataChannel.close();
      } catch {}
      this.dataChannel = null;
    }

    // Black is the polite peer; White is impolite (breaks symmetry/glare)
    this.isPolite = this.mySide === 'b';
    this.remoteStream = null;
    this.makingOffer = false;
    this.ignoreOffer = false;

    console.log(`[Multiplayer] Initializing WebRTC Peer Connection (isPolite: ${this.isPolite})`);

    // Development only: localStorage 'shatranj_test_no_direct' blocks every direct route, as a strict network does,
    // so the backup route can be tried on one computer
    let blockDirect = false;
    try { blockDirect = !!(import.meta as any).env?.DEV && !!localStorage.getItem('shatranj_test_no_direct'); } catch { /* no storage */ }
    const pc = new RTCPeerConnection(blockDirect
      ? { iceServers: [], iceTransportPolicy: 'relay' }
      : { ...RTC_CONFIG, iceServers: [...RTC_CONFIG.iceServers!, ...this.relayIce] });
    this.pc = pc;
    this.iceRestarts = 0;
    this.reported.clear();
    this.armBackup(pc, 10000);

    // Create low-latency P2P DataChannel for real-time move sync
    if (!this.isPolite) {
      try {
        const dc = pc.createDataChannel('chess_p2p', { ordered: true });
        this.setupDataChannel(dc);
      } catch (err) {
        console.warn('[Multiplayer] DataChannel create notice:', err);
      }
    }

    pc.ondatachannel = (event) => {
      console.log('[Multiplayer] ondatachannel received from peer:', event.channel.label);
      this.setupDataChannel(event.channel);
    };

    // White offers one video and one audio transceiver; Black answers on the ones the offer creates (see signal_offer)
    if (!this.isPolite) {
      try {
        pc.addTransceiver('video', { direction: 'sendrecv' });
        pc.addTransceiver('audio', { direction: 'sendrecv' });
      } catch (err) {
        console.warn('[Multiplayer] Transceiver notice:', err);
      }
    }

    // Attach existing local tracks
    if (this.localStream) {
      this.attachLocalTracksToPC(this.localStream);
    }

    // Perfect Negotiation onnegotiationneeded handler
    pc.onnegotiationneeded = async () => {
      try {
        this.makingOffer = true;
        console.log('[Multiplayer] onnegotiationneeded triggered - creating offer');
        await pc.setLocalDescription();
        if (pc.localDescription) {
          this.sendSignal('signal_offer', pc.localDescription);
        }
      } catch (err) {
        console.error('[Multiplayer] Error in onnegotiationneeded:', err);
      } finally {
        this.makingOffer = false;
      }
    };

    // Receive remote media tracks
    pc.ontrack = (event) => {
      if (this.pc !== pc) return;
      console.log('[Multiplayer] ontrack received:', event.track.kind, event.track.id);

      if (!this.remoteStream) {
        this.remoteStream = new MediaStream();
      }

      if (!this.remoteStream.getTracks().some((t) => t.id === event.track.id)) {
        this.remoteStream.addTrack(event.track);
      }

      // Always pass a new MediaStream instance wrapper so React's setRemoteStream detects reference changes
      const streamWrapper = new MediaStream(this.remoteStream.getTracks());
      this.callbacks.onRemoteStream?.(streamWrapper);

      const notifyChange = () => {
        if (this.remoteStream) {
          this.callbacks.onRemoteStream?.(new MediaStream(this.remoteStream.getTracks()));
        }
      };

      event.track.onunmute = notifyChange;
      event.track.onmute = notifyChange;
      event.track.onended = notifyChange;
    };

    // Gather and send ICE candidates
    pc.onicecandidate = (event) => {
      if (event.candidate && this.pc === pc) {
        this.sendSignal('signal_ice', event.candidate);
      }
    };

    pc.onconnectionstatechange = () => {
      console.log('[Multiplayer] Peer connection state:', pc.connectionState);
      if (this.pc !== pc) return;
      if (pc.connectionState === 'connected') {
        pc.getTransceivers().forEach((tr) => { if (tr.sender.track?.kind === 'video') this.capCallVideo(tr.sender); });
        // The direct call works: the backup route stands down and the card shows the full-quality call
        if (this.backupWatch) { clearTimeout(this.backupWatch); this.backupWatch = null; }
        this.backup.stop();
        if (this.backup.isReceiving() || this.remoteStream) {
          this.backup.resetReceiving();
          if (this.remoteStream) this.callbacks.onRemoteStream?.(new MediaStream(this.remoteStream.getTracks()));
        }
      }
      if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') this.armBackup(pc, 6000);
      if (pc.connectionState === 'failed') {
        this.reportCall(pc, 'failed');
        if (this.iceRestarts < 2) {
          this.iceRestarts++;
          try {
            pc.restartIce();
          } catch {}
        }
      }
    };

    pc.oniceconnectionstatechange = () => {
      console.log('[Multiplayer] ICE connection state:', pc.iceConnectionState);
    };
  }

  private setupDataChannel(channel: RTCDataChannel) {
    this.dataChannel = channel;
    channel.onopen = () => {
      console.log('[Multiplayer] P2P WebRTC DataChannel OPEN! Instant peer moves enabled.');
    };
    channel.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'p2p_move' && msg.data) {
          // Direct real-time move event from peer
          this.callbacks.onMoveMade?.(msg.data);
        }
      } catch (err) {
        console.warn('[Multiplayer] DataChannel message error:', err);
      }
    };
    channel.onclose = () => {
      if (this.dataChannel === channel) {
        this.dataChannel = null;
      }
    };
  }

  private sendSignal(type: 'signal_offer' | 'signal_answer' | 'signal_ice', data: any) {
    if (this.ws?.readyState === WebSocket.OPEN && this.currentRoomId) {
      this.ws.send(
        JSON.stringify({
          type,
          roomId: this.currentRoomId,
          data,
        })
      );
    }
  }

  private async flushPendingIceCandidates() {
    if (!this.pc || !this.pc.remoteDescription) return;
    const queued = [...this.pendingIceCandidates];
    this.pendingIceCandidates = [];
    for (const candidate of queued) {
      try {
        await this.pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (err) {
        console.warn('[Multiplayer] Error applying queued ICE candidate:', err);
      }
    }
  }

  /**
   * Handle incoming WebSocket events from server
   */
  private async handleMessage(msg: any) {
    const { type } = msg;

    switch (type) {
      case 'room_joined': {
        this.mySide = msg.side;
        this.callbacks.onRoomJoined?.(msg);
        this.callbacks.onOpponentLesson?.(!!msg.opponent?.inLesson);

        // Ensure local media is ready before setting up peer connection
        await Promise.race([
          this.ensureLocalMedia(),
          new Promise((r) => setTimeout(r, 1200)),
        ]);

        if (msg.opponent && msg.opponent.connected) {
          await this.waitForRelays();
          this.setupPeerConnection();
        }
        break;
      }

      case 'player_joined': {
        this.callbacks.onPlayerJoined?.(msg.opponent, msg.status);
        this.callbacks.onOpponentLesson?.(!!msg.opponent?.inLesson);

        // Opponent just joined our room: ensure local media and prepare peer connection
        await Promise.race([
          this.ensureLocalMedia(),
          new Promise((r) => setTimeout(r, 1200)),
        ]);

        await this.waitForRelays();
        this.setupPeerConnection();
        break;
      }

      case 'player_left': {
        this.callbacks.onPlayerLeft?.(msg.side);
        if (this.backupWatch) { clearTimeout(this.backupWatch); this.backupWatch = null; }
        this.backup.dispose();
        this.pendingIceCandidates = [];
        this.remoteStream = null;
        this.callbacks.onRemoteStream?.(null);
        if (this.pc) {
          try {
            this.pc.close();
          } catch {}
          this.pc = null;
        }
        break;
      }

      case 'move_made': {
        this.callbacks.onMoveMade?.(msg);
        break;
      }

      case 'undo_requested': {
        this.callbacks.onUndoRequested?.(msg.requestedBy);
        break;
      }

      case 'undo_executed': {
        this.callbacks.onUndoExecuted?.(msg);
        break;
      }

      case 'undo_declined': {
        this.callbacks.onUndoDeclined?.();
        break;
      }

      case 'draw_offered': {
        this.callbacks.onDrawOffered?.(msg.offeredBy);
        break;
      }

      case 'draw_declined': {
        this.callbacks.onDrawDeclined?.();
        break;
      }

      case 'game_ended': {
        this.callbacks.onGameEnded?.(msg.result);
        break;
      }

      case 'rated_status': {
        this.callbacks.onRatedStatus?.(msg);
        break;
      }

      case 'rating_update': {
        this.callbacks.onRatingUpdate?.(msg);
        break;
      }

      case 'rematch_started': {
        this.callbacks.onRematchStarted?.(msg);
        break;
      }

      // WebRTC SDP Offer
      case 'signal_offer': {
        await Promise.race([
          this.ensureLocalMedia(),
          new Promise((r) => setTimeout(r, 800)),
        ]);

        if (!this.pc) { await this.waitForRelays(); if (!this.pc) this.setupPeerConnection(); }

        const offer = msg.data;
        const offerCollision = this.makingOffer || this.pc!.signalingState !== 'stable';
        this.ignoreOffer = !this.isPolite && offerCollision;

        if (this.ignoreOffer) {
          console.log('[Multiplayer] Impolite peer ignoring colliding offer');
          return;
        }

        try {
          await this.pc!.setRemoteDescription(new RTCSessionDescription(offer));
          this.pc!.getTransceivers().forEach((tr) => {
            if (tr.direction !== 'stopped' && tr.direction !== 'sendrecv') tr.direction = 'sendrecv';
          });
          if (this.localStream) this.attachLocalTracksToPC(this.localStream);
          await this.flushPendingIceCandidates();
          await this.pc!.setLocalDescription();
          if (this.pc!.localDescription) {
            this.sendSignal('signal_answer', this.pc!.localDescription);
          }
        } catch (err) {
          console.error('[Multiplayer] Error handling offer:', err);
        }
        break;
      }

      // WebRTC SDP Answer
      case 'signal_answer': {
        if (this.pc) {
          try {
            await this.pc.setRemoteDescription(new RTCSessionDescription(msg.data));
            await this.flushPendingIceCandidates();
          } catch (err) {
            console.error('[Multiplayer] Error handling answer:', err);
          }
        }
        break;
      }

      // WebRTC ICE Candidate
      case 'signal_ice': {
        if (msg.data) {
          if (this.pc && this.pc.remoteDescription && this.pc.remoteDescription.type) {
            try {
              await this.pc.addIceCandidate(new RTCIceCandidate(msg.data));
            } catch (err) {
              if (!this.ignoreOffer) {
                console.warn('[Multiplayer] Error adding ICE candidate:', err);
              }
            }
          } else {
            // Queue ICE candidate until remote description is set
            this.pendingIceCandidates.push(msg.data);
          }
        }
        break;
      }

      // The rival's video and voice over the backup route (ignored once the direct call is up)
      case 'opponent_relay_video':
      case 'opponent_relay_audio': {
        if (this.pc?.connectionState === 'connected' || typeof msg.d !== 'string') break;
        const fresh = type === 'opponent_relay_video' ? this.backup.receiveVideo(msg.d) : this.backup.receiveAudio(msg.d);
        if (fresh) this.callbacks.onRemoteStream?.(fresh);
        // They cannot reach us directly either way: send ours by the same route
        if (!this.backup.isSending() && this.localStream) this.backup.start(this.localStream);
        break;
      }

      case 'opponent_hold': {
        this.callbacks.onOpponentHold?.(msg);
        break;
      }

      case 'opponent_lesson_state': {
        this.callbacks.onOpponentLesson?.(!!msg.inLesson);
        break;
      }

      case 'opponent_media_state': {
        this.callbacks.onOpponentMediaState?.(msg);
        break;
      }

      case 'opponent_clock': {
        this.callbacks.onOpponentClock?.(msg);
        break;
      }

      case 'error': {
        this.callbacks.onError?.(msg.message || 'Error from server', {
          fen: msg.fen,
          turn: msg.turn,
          moves: msg.moves,
        });
        break;
      }
    }
  }

  /**
   * Send a move via both P2P DataChannel (instant peer reflection) and authoritative WebSocket
   */
  public makeMove(from: Square, to: Square, promotion = 'q', optimisticPayload?: any) {
    // 1. Direct WebRTC P2P DataChannel send (sub-millisecond instant local delivery)
    if (this.dataChannel && this.dataChannel.readyState === 'open' && optimisticPayload) {
      try {
        this.dataChannel.send(
          JSON.stringify({
            type: 'p2p_move',
            data: optimisticPayload,
          })
        );
      } catch (err) {
        console.warn('[Multiplayer] P2P DataChannel send notice:', err);
      }
    }

    // 2. Authoritative Server send (validates, updates room FEN & annals, records history)
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.callbacks.onError?.('Not connected to match.');
      return;
    }

    this.ws.send(
      JSON.stringify({
        type: 'make_move',
        roomId: this.currentRoomId,
        from,
        to,
        promotion,
      })
    );
  }

  /**
   * Request Undo / Takeback
   */
  public requestUndo() {
    this.ws?.send(
      JSON.stringify({
        type: 'request_undo',
        roomId: this.currentRoomId,
      })
    );
  }

  /**
   * Respond to opponent's Undo Request
   */
  public respondUndo(accept: boolean) {
    this.ws?.send(
      JSON.stringify({
        type: 'respond_undo',
        roomId: this.currentRoomId,
        accept,
      })
    );
  }

  public acceptUndo() {
    this.respondUndo(true);
  }

  public declineUndo() {
    this.respondUndo(false);
  }

  /**
   * Offer Draw
   */
  public offerDraw() {
    this.ws?.send(
      JSON.stringify({
        type: 'offer_draw',
        roomId: this.currentRoomId,
      })
    );
  }

  /**
   * Respond to opponent's Draw Offer
   */
  public respondDraw(accept: boolean) {
    this.ws?.send(
      JSON.stringify({
        type: 'respond_draw',
        roomId: this.currentRoomId,
        accept,
      })
    );
  }

  public acceptDraw() {
    this.respondDraw(true);
  }

  public declineDraw() {
    this.respondDraw(false);
  }

  /**
   * Resign match
   */
  public resign() {
    this.ws?.send(
      JSON.stringify({
        type: 'resign',
        roomId: this.currentRoomId,
      })
    );
  }

  /**
   * Game clock: share the setting (and, after a move, both times) with the rival
   */
  public sendClock(data: { enabled: boolean; minutes: number; times?: { w: number; b: number }; restart?: boolean }) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.currentRoomId) return;
    this.ws.send(JSON.stringify({ type: 'clock_sync', roomId: this.currentRoomId, ...data }));
  }

  /**
   * A clock ran out: that side loses
   */
  public flag(side: 'w' | 'b') {
    this.ws?.send(
      JSON.stringify({
        type: 'flag',
        roomId: this.currentRoomId,
        side,
      })
    );
  }

  /**
   * Request Rematch
   */
  public requestRematch() {
    this.ws?.send(
      JSON.stringify({
        type: 'request_rematch',
        roomId: this.currentRoomId,
      })
    );
  }

  /**
   * Toggle local microphone
   */
  public toggleMic(enabled?: boolean): boolean {
    if (!this.localStream) return false;
    const audioTrack = this.localStream.getAudioTracks()[0];
    if (audioTrack) {
      audioTrack.enabled = enabled !== undefined ? enabled : !audioTrack.enabled;
      this.broadcastMediaState();
      return audioTrack.enabled;
    }
    return false;
  }

  /**
   * Toggle local camera
   */
  public toggleCamera(enabled?: boolean): boolean {
    if (!this.localStream) return false;
    const videoTrack = this.localStream.getVideoTracks()[0];
    if (videoTrack) {
      videoTrack.enabled = enabled !== undefined ? enabled : !videoTrack.enabled;
      this.broadcastMediaState();
      return videoTrack.enabled;
    }
    return false;
  }

  private broadcastMediaState() {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const audioTrack = this.localStream?.getAudioTracks()[0];
    const videoTrack = this.localStream?.getVideoTracks()[0];

    this.ws.send(
      JSON.stringify({
        type: 'media_state',
        roomId: this.currentRoomId,
        micMuted: audioTrack ? !audioTrack.enabled : true,
        videoOff: videoTrack ? !videoTrack.enabled : true,
      })
    );
  }

  /**
   * Leave room and clean up connections
   */
  public leaveRoom() {
    this.isIntentionalDisconnect = true;
    if (this.backupWatch) { clearTimeout(this.backupWatch); this.backupWatch = null; }
    this.backup.dispose();
    this.lastJoinParams = null;

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.pingInterval) {
      clearInterval(this.pingInterval);
      this.pingInterval = null;
    }

    if (this.dataChannel) {
      try {
        this.dataChannel.close();
      } catch {}
      this.dataChannel = null;
    }

    if (this.ws) {
      try {
        this.ws.close();
      } catch {}
      this.ws = null;
    }

    if (this.pc) {
      try {
        this.pc.close();
      } catch {}
      this.pc = null;
    }

    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => t.stop());
      this.localStream = null;
    }

    this.remoteStream = null;
    this.currentRoomId = null;
    this.mySide = null;
    this.isConnected = false;
    this.pendingIceCandidates = [];
  }
}

export const multiplayer = new MultiplayerService();
