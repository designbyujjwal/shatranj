import React, { useEffect, useRef, useState } from 'react';
import { Timer } from 'lucide-react';
import { CLOCK_MINUTE_CHOICES, formatClock, type ClockSide, type ClockTimes } from '../utils/useChessClock';

const LOW_TIME_MS = 20_000;

/** One player's clock: just the time, over the same feathered haze as the move chronicle.
 *  Gold and glowing on the side to move, red and pulsing when time is short. */
export const ClockBar: React.FC<{ side: ClockSide; ms: number; active: boolean; timeUp: boolean }> = ({ side, ms, active, timeUp }) => {
  const low = ms <= LOW_TIME_MS;
  return (
    <div
      id={`chess-clock-${side}`}
      data-active={active}
      aria-label={`${side === 'w' ? 'White' : 'Black'} clock`}
      className={`relative px-4 py-1 transition-opacity duration-300 ${active || timeUp ? 'opacity-100' : 'opacity-60'}`}
    >
      <div className="chronicle-haze absolute -inset-3 -z-10 pointer-events-none" aria-hidden="true" />
      <span
        className={`font-cinzel font-bold tabular-nums text-[1.6rem] xl:text-[1.85rem] tracking-wide ${
          timeUp || low ? 'text-[#ff9b84]' : active ? 'text-[#f1d48d]' : 'text-[#f4ece1]'
        } ${active ? (low ? 'clock-time-low' : 'clock-time-live') : '[text-shadow:0_1px_3px_rgba(0,0,0,0.9)]'}`}
      >
        {formatClock(ms)}
      </span>
    </div>
  );
};

type Pt = { x: number; y: number };
type Box = { left: number; top: number; right: number; bottom: number };
const overlaps = (a: Box, b: Box) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
const GAP = 10;
const MARGIN = 12;

/** Both clocks against the board, as on a real table: the far player's above the far edge at its left corner,
 *  the near player's below the near edge at its right corner. They follow the board as the camera moves,
 *  and step aside from the top bar and the voice bar rather than sit on them. */
export const ChessClockPair: React.FC<{
  times: ClockTimes;
  activeSide: ClockSide | null;
  bottomSide: ClockSide;
  timeUpSide: ClockSide | null;
  getBoardCorners: () => Pt[] | null;
}> = ({ times, activeSide, bottomSide, timeUpSide, getBoardCorners }) => {
  const topSide: ClockSide = bottomSide === 'w' ? 'b' : 'w';
  const topRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const cornersRef = useRef(getBoardCorners);
  cornersRef.current = getBoardCorners;

  useEffect(() => {
    let raf = 0;
    const place = () => {
      raf = requestAnimationFrame(place);
      const corners = cornersRef.current();
      const top = topRef.current;
      const bottom = bottomRef.current;
      if (!corners || !top || !bottom) return;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      // the far edge is the pair of corners highest on screen, the near edge the lowest
      const byY = [...corners].sort((a, b) => a.y - b.y);
      const far = byY.slice(0, 2).sort((a, b) => a.x - b.x);
      const near = byY.slice(2).sort((a, b) => a.x - b.x);
      const header = document.getElementById('chess-top-header')?.getBoundingClientRect();
      const voice = document.getElementById('voice-control-hud')?.getBoundingClientRect();

      // far player: its left end over the far-left corner, sitting just above the far edge
      const tw = top.offsetWidth;
      const th = top.offsetHeight;
      let tl = Math.min(Math.max(far[0].x, MARGIN), vw - tw - MARGIN);
      let tt = Math.min(far[0].y, far[1].y) - GAP - th;
      if (header) tt = Math.max(tt, header.bottom + 4);
      top.style.transform = `translate(${Math.round(tl)}px, ${Math.round(tt)}px)`;

      // near player: its right end under the near-right corner, sitting just below the near edge
      const bw = bottom.offsetWidth;
      const bh = bottom.offsetHeight;
      let bl = Math.min(near[1].x, vw - MARGIN) - bw;
      bl = Math.max(bl, MARGIN);
      let bt = Math.min(Math.max(near[0].y, near[1].y) + GAP, vh - bh - MARGIN);
      if (voice && voice.width > 0) {
        let box = { left: bl, top: bt, right: bl + bw, bottom: bt + bh };
        if (overlaps(box, voice)) {
          // first try beside the voice bar, then above it
          bl = Math.min(Math.max(bl, voice.right + GAP), vw - bw - MARGIN);
          box = { left: bl, top: bt, right: bl + bw, bottom: bt + bh };
          if (overlaps(box, voice)) bt = voice.top - GAP - bh;
        }
      }
      bottom.style.transform = `translate(${Math.round(bl)}px, ${Math.round(bt)}px)`;
      top.style.opacity = bottom.style.opacity = '1';
    };
    raf = requestAnimationFrame(place);
    return () => cancelAnimationFrame(raf);
  }, []);

  const bar = (side: ClockSide) => (
    <ClockBar side={side} ms={times[side]} active={activeSide === side} timeUp={timeUpSide === side} />
  );
  return (
    <div id="chess-clocks" className="pointer-events-none select-none" aria-live="off">
      <div ref={topRef} className="fixed left-0 top-0 z-30 opacity-0 transition-opacity duration-300">{bar(topSide)}</div>
      <div ref={bottomRef} className="fixed left-0 top-0 z-30 opacity-0 transition-opacity duration-300">{bar(bottomSide)}</div>
    </div>
  );
};

/** The stopwatch button in the top bar: turn the clock on or off and choose the time. */
export const ClockSettingsButton: React.FC<{
  enabled: boolean;
  minutes: number;
  onChange: (enabled: boolean, minutes: number) => void;
  online: boolean;
}> = ({ enabled, minutes, onChange, online }) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        id="clock-settings-btn"
        onClick={() => setOpen((o) => !o)}
        className={`hud-paper w-10 h-10 rounded-full flex items-center justify-center relative ${enabled ? 'ring-1 ring-[#c99a4b]' : ''}`}
        title={enabled ? `Game clock: ${minutes} min each` : 'Game clock: off'}
        aria-label="Game clock"
        aria-expanded={open}
      >
        <Timer className="w-[18px] h-[18px] stroke-[1.8] text-current" />
        {enabled && <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-[#c99a4b] shadow-[0_0_6px_rgba(201,154,75,0.9)]" />}
      </button>

      {open && (
        <div
          id="clock-settings-panel"
          className="absolute right-0 top-full mt-2 z-50 w-64 p-3 rounded-xl hud-paper shadow-xl animate-in fade-in slide-in-from-top-2 duration-150"
        >
          <div className="flex items-center justify-between">
            <span className="font-cinzel font-bold text-xs tracking-wider text-[#821e25]">GAME CLOCK</span>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              id="clock-toggle"
              onClick={() => onChange(!enabled, minutes)}
              className={`relative w-11 h-6 rounded-full border transition-colors ${
                enabled ? 'bg-[#821e25] border-[#821e25]' : 'bg-[#7d481b]/15 border-[#7d481b]/30'
              }`}
            >
              <span
                className={`absolute top-0.5 w-[18px] h-[18px] rounded-full bg-[#f7f2e7] shadow transition-all ${
                  enabled ? 'left-[22px]' : 'left-0.5'
                }`}
              />
            </button>
          </div>

          <div className={`mt-3 grid grid-cols-4 gap-1.5 ${enabled ? '' : 'opacity-45'}`}>
            {CLOCK_MINUTE_CHOICES.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => onChange(true, m)}
                className={`py-1.5 rounded-lg border font-cinzel text-xs font-bold transition-all ${
                  enabled && m === minutes
                    ? 'bg-[#821e25] text-[#f7f2e7] border-[#821e25]'
                    : 'bg-[#f4ece1] text-[#3d1d07] border-[#7d481b]/25 hover:border-[#7d481b]/50'
                }`}
              >
                {m}<span className="font-cormorant italic font-normal text-[11px] ml-0.5">min</span>
              </button>
            ))}
          </div>

          <p className="mt-2.5 font-cormorant italic text-[13px] leading-snug text-[#7d481b]">
            Each side has its own time; yours runs only on your turn. The clocks start with the first move, and the
            side that runs out loses.{online ? ' This sets the clock for both players.' : ''} Changing it restarts both clocks.
          </p>
        </div>
      )}
    </div>
  );
};
