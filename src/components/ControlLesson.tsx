import React, { useEffect, useRef } from 'react';
import { voiceControl } from '../services/voiceControl';

/** The steps of the first game played by hand or by voice, in order. */
export type LessonKind = 'hand' | 'voice';
export type LessonStep = 'hand' | 'hover' | 'pinch' | 'move' | 'release' | 'listen' | 'say' | 'done';

type Step = { id: LessonStep; title: string; line: string };

const handSteps = (): Step[] => [
  { id: 'hand', title: 'Show your hand', line: 'Hold up one hand so the camera can see it.' },
  { id: 'hover', title: 'Point at the pawn', line: 'The blue dot follows your index finger. Move it over the pawn.' },
  { id: 'pinch', title: 'Pinch to hold', line: 'Pinch your thumb and index finger together to pick up the pawn.' },
  { id: 'move', title: 'Move to a green dot', line: 'Keep pinching and move the pawn onto one of the green dots.' },
  { id: 'release', title: 'Release the pinch', line: 'Open your fingers to set the pawn down.' },
  { id: 'done', title: 'You are ready', line: 'Well done. The game begins.' },
];

const voiceSteps = (square: string, holdToTalk: boolean): Step[] => [
  { id: 'listen', title: 'Allow the microphone', line: 'Allow the microphone if the browser asks, so the herald can hear you.' },
  {
    id: 'say',
    title: 'Say your move',
    line: holdToTalk ? `Hold Space, say "Pawn to ${square}", then let go.` : `Say "Pawn to ${square}" out loud.`,
  },
  { id: 'done', title: 'You are ready', line: 'Well done. Say every move the same way: the piece, then the square. The game begins.' },
];

/**
 * Shown once, before the first game played by hand or by voice: one pawn on the board and one instruction at a time.
 * Voice lines are spoken by the herald, so the microphone knows them as its own words and never takes them as a move.
 */
export const ControlLesson: React.FC<{
  kind: LessonKind;
  step: LessonStep;
  square: string;   // where the pawn goes by voice: "E4" for White, "E5" for Black
  holdToTalk: boolean;
  onSkip: () => void;
}> = ({ kind, step, square, holdToTalk, onSkip }) => {
  const steps = kind === 'voice' ? voiceSteps(square, holdToTalk) : handSteps();
  const index = Math.max(0, steps.findIndex((s) => s.id === step));
  const current = steps[index];

  // Each instruction is said once, the first time the player reaches it; a step repeated after a slip is only shown
  const spokenUpTo = useRef(-1);
  useEffect(() => {
    if (index <= spokenUpTo.current) return;
    spokenUpTo.current = index;
    if (kind === 'voice') {
      // the herald has just read the move back: let it finish before the closing words
      const timer = setTimeout(() => voiceControl.say(current.line), step === 'done' ? 1600 : 0);
      return () => clearTimeout(timer);
    }
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(current.line);
      u.rate = 1.05;
      u.volume = 0.9;
      window.speechSynthesis.speak(u);
    } catch { /* no speech in this browser: the card still shows the words */ }
  }, [index, current.line, kind, step]);

  useEffect(() => () => { if (kind === 'hand') { try { window.speechSynthesis.cancel(); } catch { /* nothing to stop */ } } }, [kind]);

  return (
    <div className="fixed top-5 left-1/2 -translate-x-1/2 z-50 select-none pointer-events-none" role="status" aria-live="polite">
      <div className="hud-paper rounded-xl px-6 py-4 w-[min(30rem,calc(100vw-2rem))] text-center pointer-events-auto">
        <div className="text-[10px] font-cinzel font-bold uppercase tracking-[0.2em] text-[#7d481b]">
          {kind === 'voice' ? 'Learn your voice' : 'Learn the hand'} · {Math.min(index + 1, steps.length - 1)} of {steps.length - 1}
        </div>
        <div className="mt-1 font-cinzel font-bold text-lg text-[#3a1d08]">{current.title}</div>
        <p className="mt-1 font-cormorant italic text-base leading-snug text-[#5c3010]">{current.line}</p>
        <div className="mt-3 flex items-center justify-center gap-1.5" aria-hidden="true">
          {steps.slice(0, -1).map((s, i) => (
            <span
              key={s.id}
              className={`h-1.5 rounded-full transition-all duration-300 ${
                i < index || step === 'done' ? 'w-1.5 bg-[#821e25]' : i === index ? 'w-5 bg-[#821e25]' : 'w-1.5 bg-[#7d481b]/30'
              }`}
            />
          ))}
        </div>
        {step !== 'done' && (
          <button
            type="button"
            onClick={onSkip}
            className="mt-3 font-cinzel text-[11px] font-bold uppercase tracking-wider text-[#7d481b] hover:text-[#821e25] underline underline-offset-4 cursor-pointer"
          >
            Skip the lesson
          </button>
        )}
      </div>
    </div>
  );
};
