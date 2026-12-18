/**
 * The call's backup route. When the direct video call cannot connect (strict office or mobile networks block it and
 * no relay is available), video and voice travel through the duel server's WebSocket instead, which already works
 * for both players because the game itself uses it.
 *
 * Video: small JPEG frames (320×240, about 8 a second). Voice: 16 kHz mono PCM in 100 ms chunks.
 * The receiving side turns them back into a normal MediaStream, so the video card shows it like any call.
 */

const FRAME_W = 320, FRAME_H = 240, FRAME_MS = 125, JPEG_Q = 0.5;   // about 8 frames a second
const VOICE_RATE = 16000;
const MAX_BUFFERED = 32 * 1024;   // about 3 frames: a frame is skipped rather than queued, so the picture never falls behind

type Send = (type: 'relay_video' | 'relay_audio', data: string) => boolean;

const toBase64 = (bytes: Uint8Array) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromBase64 = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

export class CallBackup {
  // Sending
  private sending = false;
  private frameTimer: ReturnType<typeof setInterval> | null = null;
  private frameVideo: HTMLVideoElement | null = null;
  private frameCanvas: HTMLCanvasElement | null = null;
  private micCtx: AudioContext | null = null;
  private micNodes: AudioNode[] = [];

  // Receiving
  private outCanvas: HTMLCanvasElement | null = null;
  private outCtx2d: CanvasRenderingContext2D | null = null;
  private speakerCtx: AudioContext | null = null;
  private speakerDest: MediaStreamAudioDestinationNode | null = null;
  private nextPlay = 0;
  private stream: MediaStream | null = null;
  private lastReceived = 0;

  constructor(private send: Send, private bufferedAmount: () => number) {}

  public isSending() { return this.sending; }
  /** Frames or voice arrived in the last few seconds */
  public isReceiving() { return performance.now() - this.lastReceived < 4000; }

  public start(local: MediaStream | null) {
    if (this.sending || !local) return;
    this.sending = true;
    const video = local.getVideoTracks()[0];
    const audio = local.getAudioTracks()[0];

    if (video) {
      const v = document.createElement('video');
      v.muted = true;
      v.playsInline = true;
      v.srcObject = new MediaStream([video]);
      v.play().catch(() => {});
      const c = document.createElement('canvas');
      c.width = FRAME_W;
      c.height = FRAME_H;
      const g = c.getContext('2d');
      this.frameVideo = v;
      this.frameCanvas = c;
      this.frameTimer = setInterval(() => {
        if (!g || !video.enabled || video.readyState !== 'live' || v.readyState < 2) return;   // camera off: nothing sent
        if (this.bufferedAmount() > MAX_BUFFERED) return;
        // Cover the frame (crop to 4:3) so the rival's card is filled the same way as a direct call
        const vw = v.videoWidth, vh = v.videoHeight, scale = Math.max(FRAME_W / vw, FRAME_H / vh);
        const sw = FRAME_W / scale, sh = FRAME_H / scale;
        g.drawImage(v, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, FRAME_W, FRAME_H);
        this.send('relay_video', c.toDataURL('image/jpeg', JPEG_Q));
      }, FRAME_MS);
    }

    if (audio) {
      try {
        const ctx = new AudioContext();
        ctx.resume().catch(() => {});
        const src = ctx.createMediaStreamSource(new MediaStream([audio]));
        const proc = ctx.createScriptProcessor(4096, 1, 1);
        const step = ctx.sampleRate / VOICE_RATE;
        let carry: number[] = [];
        proc.onaudioprocess = (e) => {
          if (!audio.enabled) return;   // muted: send nothing
          const input = e.inputBuffer.getChannelData(0);
          // Average down to 16 kHz
          const out: number[] = carry;
          for (let pos = 0; pos + step <= input.length; pos += step) {
            let sum = 0, n = 0;
            for (let k = Math.floor(pos); k < Math.floor(pos + step); k++) { sum += input[k]; n++; }
            out.push(n ? sum / n : 0);
          }
          carry = [];
          const chunk = VOICE_RATE / 10;   // 100 ms
          let i = 0;
          for (; i + chunk <= out.length; i += chunk) {
            const pcm = new Int16Array(chunk);
            for (let j = 0; j < chunk; j++) pcm[j] = Math.max(-1, Math.min(1, out[i + j])) * 0x7fff;
            this.send('relay_audio', toBase64(new Uint8Array(pcm.buffer)));
          }
          carry = out.slice(i);
        };
        const silent = ctx.createGain();
        silent.gain.value = 0;
        src.connect(proc);
        proc.connect(silent);
        silent.connect(ctx.destination);
        this.micCtx = ctx;
        this.micNodes = [src, proc, silent];
      } catch (err) {
        console.warn('[CallBackup] voice capture notice:', err);
      }
    }
  }

  public stop() {
    if (!this.sending) return;
    this.sending = false;
    if (this.frameTimer) clearInterval(this.frameTimer);
    this.frameTimer = null;
    if (this.frameVideo) { this.frameVideo.srcObject = null; this.frameVideo = null; }
    this.frameCanvas = null;
    this.micNodes.forEach((n) => { try { n.disconnect(); } catch { /* gone */ } });
    this.micNodes = [];
    this.micCtx?.close().catch(() => {});
    this.micCtx = null;
  }

  /** The stream the rival's card shows while the backup route carries the call */
  private ensureStream() {
    if (this.stream) return this.stream;
    const c = document.createElement('canvas');
    c.width = FRAME_W;
    c.height = FRAME_H;
    this.outCanvas = c;
    this.outCtx2d = c.getContext('2d');
    this.outCtx2d?.fillRect(0, 0, FRAME_W, FRAME_H);
    const tracks: MediaStreamTrack[] = [...c.captureStream(10).getVideoTracks()];
    try {
      this.speakerCtx = new AudioContext();
      this.speakerDest = this.speakerCtx.createMediaStreamDestination();
      tracks.push(...this.speakerDest.stream.getAudioTracks());
      // Browsers start audio suspended until the page is used: wake it on the next click or key
      const wake = () => this.speakerCtx?.resume().catch(() => {});
      wake();
      window.addEventListener('pointerdown', wake, { capture: true });
      window.addEventListener('keydown', wake, { capture: true });
    } catch (err) {
      console.warn('[CallBackup] voice playback notice:', err);
    }
    this.stream = new MediaStream(tracks);
    return this.stream;
  }

  /** Returns the stream to show when it was just created (the caller hands it to the video card), else null */
  public receiveVideo(dataUrl: string): MediaStream | null {
    const fresh = !this.stream;
    const stream = this.ensureStream();
    this.lastReceived = performance.now();
    const img = new Image();
    img.onload = () => this.outCtx2d?.drawImage(img, 0, 0, FRAME_W, FRAME_H);
    img.src = dataUrl;
    return fresh ? stream : null;
  }

  public receiveAudio(b64: string): MediaStream | null {
    const fresh = !this.stream;
    const stream = this.ensureStream();
    this.lastReceived = performance.now();
    const ctx = this.speakerCtx, dest = this.speakerDest;
    if (ctx && dest) {
      const bytes = fromBase64(b64);
      const pcm = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
      const buf = ctx.createBuffer(1, pcm.length, VOICE_RATE);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 0x7fff;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(dest);
      // A small cushion against uneven arrival; if it has drifted too far behind, catch up
      const now = ctx.currentTime;
      if (this.nextPlay < now + 0.05 || this.nextPlay > now + 0.6) this.nextPlay = now + 0.15;
      src.start(this.nextPlay);
      this.nextPlay += buf.duration;
    }
    return fresh ? stream : null;
  }

  public resetReceiving() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.outCanvas = null;
    this.outCtx2d = null;
    this.speakerCtx?.close().catch(() => {});
    this.speakerCtx = null;
    this.speakerDest = null;
    this.nextPlay = 0;
    this.lastReceived = 0;
  }

  public dispose() {
    this.stop();
    this.resetReceiving();
  }
}
