/**
 * The game clock: each side has its own time, and only the side to move is counting down.
 * Times are kept as "what was left when this side's turn began" plus the moment it began,
 * so a slow frame or a hidden tab never loses or gains time.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

export type ClockSide = 'w' | 'b';
export type ClockTimes = Record<ClockSide, number>;

export const CLOCK_MINUTE_CHOICES = [3, 5, 10, 15] as const;

interface Options {
  minutes: number;
  /** whose clock should be running right now, or null when both are stopped */
  activeSide: ClockSide | null;
  /** called once when a side reaches zero */
  onTimeUp: (side: ClockSide) => void;
}

export function useChessClock({ minutes, activeSide, onTimeUp }: Options) {
  const full = minutes * 60_000;
  const baseRef = useRef<ClockTimes>({ w: full, b: full });
  const runningRef = useRef<ClockSide | null>(null);
  const sinceRef = useRef(0);
  const timeUpRef = useRef<ClockSide | null>(null);
  const onTimeUpRef = useRef(onTimeUp);
  onTimeUpRef.current = onTimeUp;
  const [times, setTimes] = useState<ClockTimes>({ w: full, b: full });

  const peek = useCallback((): ClockTimes => {
    const t = { ...baseRef.current };
    const side = runningRef.current;
    if (side) t[side] = Math.max(0, t[side] - (performance.now() - sinceRef.current));
    return t;
  }, []);

  // fold the running side's spent time into its base, so the next side starts counting from now
  const commit = useCallback(() => {
    baseRef.current = peek();
    sinceRef.current = performance.now();
  }, [peek]);

  const reset = useCallback(() => {
    baseRef.current = { w: full, b: full };
    sinceRef.current = performance.now();
    timeUpRef.current = null;
    setTimes({ w: full, b: full });
  }, [full]);

  /** take the rival's view of both clocks (online), counting on from this moment */
  const sync = useCallback((t: ClockTimes) => {
    if (timeUpRef.current) return;
    baseRef.current = { w: Math.max(0, t.w), b: Math.max(0, t.b) };
    sinceRef.current = performance.now();
    setTimes(peek());
  }, [peek]);

  useEffect(() => { reset(); }, [reset]);

  useEffect(() => {
    commit();
    runningRef.current = timeUpRef.current ? null : activeSide;
    setTimes(peek());
    if (!runningRef.current) return;
    const id = window.setInterval(() => {
      const t = peek();
      setTimes(t);
      const side = runningRef.current;
      if (side && t[side] <= 0 && !timeUpRef.current) {
        commit();
        timeUpRef.current = side;
        runningRef.current = null;
        window.clearInterval(id);
        onTimeUpRef.current(side);
      }
    }, 100);
    return () => window.clearInterval(id);
  }, [activeSide, commit, peek]);

  return { times, full, peek, reset, sync, timeUpRef };
}

/** 9:05, 0:42, and tenths in the last ten seconds (0:07.3) */
export function formatClock(ms: number): string {
  const clamped = Math.max(0, ms);
  if (clamped < 10_000) {
    const tenths = Math.floor(clamped / 100);
    return `0:0${Math.floor(tenths / 10)}.${tenths % 10}`;
  }
  const total = Math.ceil(clamped / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}
