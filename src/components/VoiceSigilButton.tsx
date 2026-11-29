import React, { useEffect, useRef, useState } from 'react';
import { voiceControl } from '../services/voiceControl';

// The voice bar's medallion: a dark disc with a rose-gold rim and a microphone between laurel sprigs,
// circled by a ring of glowing beads and three fluid rings. The rings never stand still: at rest they
// breathe slowly; while the mic is open they swell and ripple with the player's real voice level, and
// when the herald speaks they pulse word by word. Hold it (or Space) to speak.

const C = 100;                 // centre of the 200 x 200 drawing
const BEADS = 44;
const STEPS = 96;              // points per fluid ring
const RINGS = [
  // radius, thickness, opacity, and three wave layers: [lobes, speed, phase]
  { r: 80, w: 1.6, o: 0.95, waves: [[3, 1.1, 0.0], [5, -1.7, 1.3], [2, 0.6, 2.1]] },
  { r: 86, w: 1.1, o: 0.7, waves: [[4, -0.9, 0.7], [6, 1.5, 2.6], [3, 0.5, 4.0]] },
  { r: 92, w: 0.8, o: 0.45, waves: [[2, 0.7, 1.9], [5, -1.2, 0.4], [7, 1.9, 3.3]] },
] as const;

/** Radius offset of a fluid ring at angle a and time t (a sum of slow sine waves, so it looks alive, not mechanical) */
const wave = (waves: readonly (readonly number[])[], a: number, t: number) =>
  0.55 * Math.sin(waves[0][0] * a + t * waves[0][1] + waves[0][2]) +
  0.3 * Math.sin(waves[1][0] * a + t * waves[1][1] + waves[1][2]) +
  0.15 * Math.sin(waves[2][0] * a + t * waves[2][1] + waves[2][2]);

/** A smooth closed path through the points (Catmull-Rom turned into Bézier curves) */
const smoothPath = (p: number[][]) => {
  const n = p.length;
  let d = `M${p[0][0].toFixed(2)} ${p[0][1].toFixed(2)}`;
  for (let i = 0; i < n; i++) {
    const p0 = p[(i - 1 + n) % n], p1 = p[i], p2 = p[(i + 1) % n], p3 = p[(i + 2) % n];
    const c1x = p1[0] + (p2[0] - p0[0]) / 6, c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6, c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += ` C${c1x.toFixed(2)} ${c1y.toFixed(2)} ${c2x.toFixed(2)} ${c2y.toFixed(2)} ${p2[0].toFixed(2)} ${p2[1].toFixed(2)}`;
  }
  return d + ' Z';
};

type TalkState = ReturnType<typeof voiceControl.getTalkState>;

interface Props {
  /** Open-mic mode: a tap pauses or resumes listening instead of holding to talk */
  onToggleMic?: () => void;
  className?: string;
}

export const VoiceSigilButton: React.FC<Props> = ({ onToggleMic, className = '' }) => {
  const [talk, setTalk] = useState<TalkState>(() => voiceControl.getTalkState());
  const [holdMode, setHoldMode] = useState(() => voiceControl.getHoldToTalk());
  const rootRef = useRef<HTMLButtonElement>(null);
  const ringRefs = useRef<(SVGPathElement | null)[]>([]);
  const beadRefs = useRef<(SVGCircleElement | null)[]>([]);
  const talkRef = useRef(talk);
  talkRef.current = talk;

  useEffect(() => voiceControl.onTalkStateChange((s) => {
    setTalk(s);
    setHoldMode(voiceControl.getHoldToTalk());
  }), []);

  // The living rings: every frame, voice level → wave height, smoothed like a real meter (quick rise, slow fall)
  useEffect(() => {
    const target = { player: 0, herald: 0 };
    const shown = { player: 0, herald: 0 };
    const off = voiceControl.onVoiceLevel((level, who) => {
      target[who] = who === 'herald' ? Math.max(target.herald, level) : level;
    });
    const calm = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let energy = 0;   // how awake the rings are: 0 at rest, 1 while listening
    let t = 0, last = performance.now(), raf = 0;

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      for (const k of ['player', 'herald'] as const) {
        shown[k] += (target[k] - shown[k]) * (target[k] > shown[k] ? 0.45 : 0.1);
      }
      target.herald *= 0.9;   // each spoken word is a pulse that dies away
      const state = talkRef.current;
      const awake = state === 'live' ? 1 : state === 'starting' ? 0.6 : 0;
      energy += (awake - energy) * 0.08;
      const voice = Math.max(shown.player, shown.herald * 0.8);
      // time runs faster when there is voice, so the rings quicken as you speak
      t += dt * (calm ? 0.25 : 0.55 + energy * 0.6 + voice * 1.6);
      const amp = (calm ? 0.6 : 1.4) + energy * 1.8 + voice * 10;

      RINGS.forEach((ring, i) => {
        const el = ringRefs.current[i];
        if (!el) return;
        const r0 = ring.r + voice * (3 + i * 2);   // the rings also open outward with the voice
        const points: number[][] = [];
        for (let s = 0; s < STEPS; s++) {
          const a = (2 * Math.PI * s) / STEPS;
          const r = r0 + amp * (1 + i * 0.35) * wave(ring.waves, a, t);
          points.push([C + r * Math.cos(a), C + r * Math.sin(a)]);
        }
        el.setAttribute('d', smoothPath(points));
      });

      const turn = t * 0.12;
      for (let b = 0; b < BEADS; b++) {
        const el = beadRefs.current[b];
        if (!el) continue;
        const a = (2 * Math.PI * b) / BEADS + turn;
        const swell = wave(RINGS[0].waves, a, t * 0.8);
        const r = 72.5 + amp * 0.35 * swell;
        el.setAttribute('cx', (C + r * Math.cos(a)).toFixed(2));
        el.setAttribute('cy', (C + r * Math.sin(a)).toFixed(2));
        const big = b % 4 === 0 ? 0.6 : 0;
        el.setAttribute('r', (1.15 + big + Math.max(0, swell) * (0.5 + voice * 1.2)).toFixed(2));
        el.setAttribute('opacity', (0.45 + 0.35 * energy + 0.3 * Math.max(0, swell)).toFixed(2));
      }

      const root = rootRef.current;
      if (root) {
        root.style.setProperty('--lvl', voice.toFixed(3));
        root.style.setProperty('--glow', (energy * 0.7 + voice * 0.6 + shown.herald * 0.4).toFixed(3));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { off(); cancelAnimationFrame(raf); };
  }, []);

  const live = talk === 'live';
  const starting = talk === 'starting';
  const state = live ? 'live' : starting ? 'starting' : talk === 'off' ? 'off' : 'idle';

  const holdHandlers = holdMode
    ? {
        onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
          e.preventDefault();
          try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
          voiceControl.pressToTalk();
        },
        onPointerUp: () => voiceControl.releaseToTalk(),
        onPointerCancel: () => voiceControl.releaseToTalk(),
      }
    : { onClick: onToggleMic };

  return (
    <button
      ref={rootRef}
      id="voice-hold-to-talk-btn"
      type="button"
      data-state={state}
      aria-label={holdMode ? 'Hold to speak a move (or hold Space)' : live ? 'Pause listening' : 'Resume listening'}
      aria-pressed={live || starting}
      title={holdMode ? 'Hold (or hold Space), say your move, then let go' : live ? 'Listening: tap to pause' : 'Paused: tap to listen'}
      {...holdHandlers}
      onContextMenu={(e) => e.preventDefault()}
      style={{ touchAction: 'none' }}
      className={`voice-sigil relative rounded-full cursor-pointer ${className}`}
    >
      <svg viewBox="0 0 200 200" className="w-full h-full overflow-visible" aria-hidden="true">
        <defs>
          <radialGradient id="vs-disc" cx="50%" cy="42%" r="60%">
            <stop offset="0%" stopColor="#4a2e1f" />
            <stop offset="100%" stopColor="#1a100a" />
          </radialGradient>
          <radialGradient id="vs-warm" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#ffd2a1" stopOpacity="0.95" />
            <stop offset="55%" stopColor="#f0985a" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#c0602e" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* fluid rings, outermost first */}
        <g className="sigil-rings" fill="none" strokeLinecap="round">
          {[...RINGS].reverse().map((ring, ri) => {
            const i = RINGS.length - 1 - ri;
            return <path key={i} ref={(el) => { ringRefs.current[i] = el; }} stroke="#f2c29a" strokeWidth={ring.w} opacity={ring.o} />;
          })}
        </g>

        {/* the bead ring */}
        <g className="sigil-beads" fill="#ffd9b4">
          {Array.from({ length: BEADS }, (_, b) => (
            <circle key={b} ref={(el) => { beadRefs.current[b] = el; }} cx={C} cy={C - 72.5} r={1.2} />
          ))}
        </g>

        {/* the medallion */}
        <circle cx={C} cy={C} r={64} fill="url(#vs-disc)" />
        <circle className="sigil-warm" cx={C} cy={C} r={62} fill="url(#vs-warm)" />
        <circle cx={C} cy={C} r={64} fill="none" stroke="#e8b48a" strokeWidth={2.2} />
        <circle cx={C} cy={C} r={58} fill="none" stroke="#e8b48a" strokeWidth={0.8} opacity={0.55} />

        {/* emblem: a microphone between two laurel sprigs */}
        <g className="sigil-emblem" fill="none" stroke="#f3cfa8" strokeLinecap="round" strokeLinejoin="round">
          <rect x={90} y={70} width={20} height={34} rx={10} strokeWidth={3.2} />
          <path d="M80 92 A20 20 0 0 0 120 92 M100 112 L100 124 M89 124 L111 124" strokeWidth={3.2} />
          <path d="M72 112 Q66 96 72 80 M78 120 Q70 112 68 102" strokeWidth={1.8} opacity={0.85} />
          <path d="M128 112 Q134 96 128 80 M122 120 Q130 112 132 102" strokeWidth={1.8} opacity={0.85} />
          <g fill="#f3cfa8" stroke="none" opacity={0.85}>
            <ellipse cx={67} cy={92} rx={2.4} ry={5} transform="rotate(-20 67 92)" />
            <ellipse cx={70} cy={104} rx={2.4} ry={5} transform="rotate(-45 70 104)" />
            <ellipse cx={133} cy={92} rx={2.4} ry={5} transform="rotate(20 133 92)" />
            <ellipse cx={130} cy={104} rx={2.4} ry={5} transform="rotate(45 130 104)" />
          </g>
        </g>

        {/* a soft ripple that leaves the medallion when the mic opens */}
        <circle className="sigil-ripple" cx={C} cy={C} r={66} fill="none" stroke="#ffd9b4" strokeWidth={1.5} />
      </svg>

      <style>{`
        .voice-sigil { --lvl: 0; --glow: 0; transition: transform 160ms ease-out; }
        .voice-sigil {
          filter: drop-shadow(0 2px 4px rgba(0,0,0,0.5))
                  drop-shadow(0 0 calc(3px + var(--glow) * 12px) rgba(255,176,120,calc(0.25 + var(--glow) * 0.6)));
        }
        .voice-sigil .sigil-rings { opacity: calc(0.75 + var(--glow) * 0.25); filter: drop-shadow(0 0 calc(1px + var(--glow) * 4px) rgba(255,190,140,0.9)); }
        .voice-sigil .sigil-beads { filter: drop-shadow(0 0 calc(0.5px + var(--glow) * 3px) rgba(255,214,170,0.95)); }
        .voice-sigil .sigil-warm { opacity: calc(var(--glow) * 0.85); transition: opacity 200ms ease-out; }
        .voice-sigil .sigil-emblem { transition: stroke 200ms ease-out; }
        .voice-sigil[data-state="live"] .sigil-emblem { stroke: #fff1dc; }
        /* listening: the rings light up, brighter and warmer, and shine more as the voice rises */
        .voice-sigil[data-state="live"] .sigil-rings path { stroke: #ffe4c4; transition: stroke 200ms ease-out; }
        .voice-sigil[data-state="live"] .sigil-rings {
          opacity: 1;
          filter: drop-shadow(0 0 calc(2px + var(--lvl) * 4px) rgba(255,205,150,0.95))
                  drop-shadow(0 0 calc(6px + var(--lvl) * 8px) rgba(255,150,80,0.55));
        }
        .voice-sigil[data-state="live"] .sigil-beads { fill: #fff0dc; filter: drop-shadow(0 0 calc(1.5px + var(--lvl) * 3px) rgba(255,214,170,1)); }
        .voice-sigil[data-state="live"] { transform: scale(calc(1.03 + var(--lvl) * 0.06)); }
        .voice-sigil[data-state="off"] { filter: drop-shadow(0 2px 4px rgba(0,0,0,0.5)) grayscale(0.6) brightness(0.6); }
        .voice-sigil .sigil-ripple { opacity: 0; transform-origin: 100px 100px; }
        .voice-sigil[data-state="live"] .sigil-ripple { animation: sigil-ripple 0.9s ease-out 1; }
        @keyframes sigil-ripple {
          0% { opacity: 0.85; transform: scale(1); }
          100% { opacity: 0; transform: scale(1.7); }
        }
        @media (prefers-reduced-motion: reduce) { .voice-sigil .sigil-ripple { animation: none !important; } }
      `}</style>
    </button>
  );
};
