import React, { useState, useEffect } from 'react';
import {
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Sparkles,
  HelpCircle,
  CheckCircle2,
  AlertCircle,
  Info,
  ChevronDown,
  ChevronUp,
  Minimize2,
  Maximize2,
  EyeOff,
  Eye,
} from 'lucide-react';
import type { VoiceControlState } from '../types';
import { voiceControl } from '../services/voiceControl';
import { VoiceSigilButton } from './VoiceSigilButton';

interface VoiceControlHUDProps {
  voiceState: VoiceControlState;
  onToggleMic: () => void;
  onToggleVoiceFeedback?: () => void;
  onToggleFeedback?: () => void;
  onSimulateCommand?: (cmd: string) => void;
  isPlayerTurn?: boolean;
  currentTurn?: 'w' | 'b';
  playerColor?: 'w' | 'b';
}

export const VoiceControlHUD: React.FC<VoiceControlHUDProps> = ({
  voiceState,
  onToggleMic,
  onToggleVoiceFeedback,
  onToggleFeedback,
  onSimulateCommand,
  isPlayerTurn,
  currentTurn,
  playerColor = 'w',
}) => {
  // Check user preference for minimized or hidden HUD
  const [isMinimized, setIsMinimized] = useState<boolean>(() => {
    return localStorage.getItem('spatial_chess_voice_hud_minimized') === 'true';
  });
  const [isCompletelyHidden, setIsCompletelyHidden] = useState<boolean>(() => {
    return localStorage.getItem('spatial_chess_voice_hud_hidden') === 'true';
  });
  const [showHelpSheet, setShowHelpSheet] = useState<boolean>(false);
  const [menuOpen, setMenuOpen] = useState(false);

  // Hold to talk: Space (or the hold button) opens the mic for one command
  const [holdMode, setHoldMode] = useState<boolean>(() => voiceControl.getHoldToTalk());
  const [talk, setTalk] = useState(() => voiceControl.getTalkState());
  useEffect(() => voiceControl.onTalkStateChange(setTalk), []);
  const holding = holdMode && voiceState.isListening;
  const handleToggleHoldMode = () => {
    const next = !holdMode;
    voiceControl.setHoldToTalk(next);
    setHoldMode(next);
  };

  const toggleFeedback = onToggleFeedback || onToggleVoiceFeedback;
  const isMyTurn = isPlayerTurn !== undefined ? isPlayerTurn : currentTurn === playerColor;

  // Persist minimize state
  const handleToggleMinimize = () => {
    const next = !isMinimized;
    setIsMinimized(next);
    localStorage.setItem('spatial_chess_voice_hud_minimized', String(next));
  };

  const handleToggleHide = () => {
    const next = !isCompletelyHidden;
    setIsCompletelyHidden(next);
    localStorage.setItem('spatial_chess_voice_hud_hidden', String(next));
  };

  const sampleCommands = [
    'Bishop to C4',
    'Queen to F4',
    'Pawn to E4',
    'Knight to F3',
    'Move Pawn to D3',
    'Castle Kingside',
    'Undo Move',
  ];

  // If user opted to completely hide it, show a discreet micro indicator badge in bottom right corner
  if (isCompletelyHidden) {
    return (
      <div
        id="voice-control-hud-hidden-trigger"
        className="fixed bottom-3 right-3 sm:right-6 z-40 pointer-events-auto select-none"
      >
        <button
          type="button"
          onClick={handleToggleHide}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-full hud-paper text-[11px] shadow-md transition-all"
          title="Voice listening is active. Click to show voice HUD"
        >
          <span
            className={`w-2 h-2 rounded-full transition-colors duration-200 ${
              voiceState.isListening
                ? 'bg-emerald-600 shadow-[0_0_8px_rgba(5,150,105,0.6)]'
                : 'bg-[#821e25]'
            }`}
          />
          <Mic className="w-3 h-3 text-[#7d481b]" />
          <span className="hidden sm:inline font-cinzel font-semibold">Voice</span>
          <Eye className="w-3 h-3 text-[#7d481b]/70 ml-0.5" />
        </button>
      </div>
    );
  }

  // Minimized pill mode: Ultra-compact, non-intrusive floating pill
  if (isMinimized) {
    return (
      <div
        id="voice-control-hud-minimized"
        className="fixed bottom-3 left-1/2 -translate-x-1/2 z-40 pointer-events-auto select-none max-w-sm w-auto px-2"
      >
        <div className="flex items-center gap-2 px-3 py-1.5 rounded-full hud-paper">
          {/* Quick Mic Toggle inside minimized pill */}
          <button
            type="button"
            onClick={onToggleMic}
            className={`p-1 rounded-full transition-all cursor-pointer ${
              voiceState.isListening
                ? 'bg-gradient-to-tr from-[#7d481b] to-[#a35e26] text-[#f7f2e7]'
                : 'bg-[#7d481b]/10 text-[#7d481b]/80 hover:text-[#821e25]'
            }`}
            title={voiceState.isListening ? 'Microphone listening (click to pause)' : 'Microphone paused (click to start)'}
          >
            {voiceState.isListening ? <Mic className="w-3 h-3" /> : <MicOff className="w-3 h-3" />}
          </button>

          {/* Spoken Text or Quick Status */}
          <button
            type="button"
            onClick={handleToggleMinimize}
            className="flex items-center gap-1.5 text-left cursor-pointer group"
            title="Click to expand voice listening bar"
          >
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 transition-colors duration-200 ${
                voiceState.isListening
                  ? 'bg-emerald-600'
                  : 'bg-[#821e25]'
              }`}
            />
            <span className="text-[11px] font-medium text-[#3d1d07] group-hover:text-[#821e25] max-w-[170px] sm:max-w-[220px] truncate">
              {voiceState.interimTranscript ? (
                <span className="text-[#821e25] italic">"{voiceState.interimTranscript}"</span>
              ) : voiceState.lastFeedback ? (
                <span>{voiceState.lastFeedback}</span>
              ) : voiceState.isListening ? (
                <span className="text-[#7d481b]/80">Voice listening...</span>
              ) : (
                <span className="text-[#7d481b]/80">Mic paused</span>
              )}
            </span>
          </button>

          {/* Expand Button */}
          <button
            type="button"
            onClick={handleToggleMinimize}
            className="p-1 rounded-full text-[#7d481b]/80 hover:text-[#821e25] hover:bg-[#7d481b]/10 transition-colors"
            title="Expand Voice Bar"
          >
            <ChevronUp className="w-3.5 h-3.5" />
          </button>

          {/* Hide completely button */}
          <button
            type="button"
            onClick={handleToggleHide}
            className="p-1 rounded-full text-[#7d481b]/80 hover:text-[#821e25] hover:bg-[#7d481b]/10 transition-colors"
            title="Hide Voice HUD completely"
          >
            <EyeOff className="w-3 h-3" />
          </button>
        </div>
      </div>
    );
  }

  // Small & Sleek Default Mode
  return (
    <div
      id="voice-control-hud"
      className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 w-[90%] max-w-lg pointer-events-auto select-none"
    >
      {/* Expandable Voice Help Cheat Sheet */}
      {showHelpSheet && (
        <div className="mb-2 p-3 rounded-xl hud-paper shadow-xl space-y-2 animate-in fade-in slide-in-from-bottom-2 duration-150 text-xs">
          <div className="flex items-center justify-between border-b border-[#7d481b]/15 pb-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-cinzel font-bold text-[#821e25]">
              <Sparkles className="w-3 h-3 text-[#7d481b]" />
              <span>VOICE CHESS COMMANDS</span>
            </div>
            <button
              type="button"
              onClick={() => setShowHelpSheet(false)}
              className="text-[10px] text-[#7d481b] hover:text-[#821e25] px-2 py-0.5 rounded-full bg-[#7d481b]/10 font-cinzel font-bold"
            >
              Close
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-1 text-[11px]">
            {sampleCommands.map((cmd) => (
              <button
                key={cmd}
                type="button"
                onClick={() => onSimulateCommand?.(cmd)}
                className="text-left px-2 py-1 rounded-lg bg-[#f4ece1] hover:bg-[#ede3d2] border border-[#7d481b]/20 hover:border-[#7d481b]/40 text-[#3d1d07] transition-all font-cinzel text-[10px]"
              >
                "{cmd}"
              </button>
            ))}
          </div>

          <div className="text-[10px] text-[#7d481b] pt-0.5 flex items-center justify-between font-cormorant italic">
            <span>Files <strong className="text-[#821e25]">A–H</strong> • Ranks <strong className="text-[#821e25]">1–8</strong></span>
            <span>Say "Castle", "Undo", or "Camera"</span>
          </div>
        </div>
      )}

      {/* The bar: the sigil (hold to talk) at its left end, the herald's words, and every option under ⋮ */}
      <div className="relative isolate pl-[2.1rem] sm:pl-[2.45rem]">
        {/* the medallion sits above the band; the band begins behind its centre, as if drawn out of it */}
        <div className="absolute left-0 top-1/2 -translate-y-1/2 z-20 w-[4.2rem] h-[4.2rem] sm:w-[4.9rem] sm:h-[4.9rem]">
          <VoiceSigilButton onToggleMic={onToggleMic} className="w-full h-full" />
        </div>

        <div className="relative z-0 flex items-center gap-2 min-h-[2.5rem] sm:min-h-[2.8rem] pl-[2.9rem] sm:pl-[3.35rem] pr-1">
          {/* the see-through band: smoke, a warm sheen by the medallion and two fine rose-gold rules,
              all fading out together to the right (the mask fades the blur too, so no box edge shows) */}
          <div
            aria-hidden
            className="voice-band pointer-events-none absolute inset-0 -z-10 backdrop-blur-[3px]"
            style={{
              background:
                'radial-gradient(120% 140% at 0% 50%, rgba(232,180,138,0.16), rgba(232,180,138,0) 45%),' +
                'linear-gradient(180deg, rgba(36,22,14,0.74), rgba(20,12,8,0.82))',
              WebkitMaskImage: 'linear-gradient(90deg, #000 0%, #000 62%, rgba(0,0,0,0.55) 84%, transparent 100%)',
              maskImage: 'linear-gradient(90deg, #000 0%, #000 62%, rgba(0,0,0,0.55) 84%, transparent 100%)',
            }}
          >
            <span className="absolute inset-x-0 top-0 h-px bg-[#e8b48a]/85" />
            <span className="absolute inset-x-0 top-[3px] h-px bg-[#e8b48a]/20" />
            <span className="absolute inset-x-0 bottom-[3px] h-px bg-[#e8b48a]/20" />
            <span className="absolute inset-x-0 bottom-0 h-px bg-[#e8b48a]/85" />
          </div>

          {/* the herald's words, in the game's own hand: Cinzel for what it says, Cormorant italic for what it heard */}
          <div className="flex-1 min-w-0 truncate text-[#f4ece1] [text-shadow:0_1px_3px_rgba(0,0,0,0.9)]">
            {(() => {
              const fb = voiceState.lastFeedback;
              const tone =
                voiceState.feedbackType === 'question' ? 'text-[#f1d48d]'
                : voiceState.feedbackType === 'error' ? 'text-[#f2a08f]'
                : voiceState.feedbackType === 'warning' ? 'text-[#f3c07e]'
                : voiceState.feedbackType === 'success' ? 'text-[#f1d48d]'
                : 'text-[#f4ece1]';
              // What the player is saying, word by word as the browser hears it: each new (or revised) word
              // fades in, the newest one glows, and a long sentence keeps its latest words in view
              if (voiceState.interimTranscript) {
                const all = voiceState.interimTranscript.trim().split(/\s+/);
                const words = all.slice(-9);
                const offset = all.length - words.length;
                return (
                  <span key="heard" className="voice-line voice-heard font-cormorant italic text-[16px] sm:text-[18px] text-[#f1d48d]">
                    {offset > 0 ? '“…' : '“'}
                    {words.map((w, i) => (
                      <span key={`${offset + i}:${w}`} className={`voice-word ${i === words.length - 1 ? 'is-newest' : ''}`}>
                        {w}{i < words.length - 1 ? ' ' : ''}
                      </span>
                    ))}
                    ”
                  </span>
                );
              }
              // The mic is open and nothing heard yet
              if (talk === 'live' || talk === 'starting') {
                return (
                  <span key="listening" className="voice-line font-cormorant italic text-[16px] sm:text-[18px] text-[#f1d48d]/90">
                    {talk === 'live' ? 'Listening' : 'Opening the mic'}
                    <span className="voice-dots" aria-hidden><i>.</i><i>.</i><i>.</i></span>
                  </span>
                );
              }
              if (fb) {
                return (
                  <span key={fb} className={`voice-line font-cinzel font-semibold tracking-[0.06em] text-[12.5px] sm:text-[14px] ${tone}`}>
                    {fb}
                  </span>
                );
              }
              return (
                <span key="status" className="voice-line font-cormorant italic text-[15px] sm:text-[17px] text-[#f4ece1]/80">
                  {voiceState.isListening ? 'Voice listening…' : 'Mic paused'}
                </span>
              );
            })()}
            <style>{`
              .voice-line { display: inline-block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; vertical-align: middle; animation: voice-line-in 260ms ease-out; }
              @keyframes voice-line-in { from { opacity: 0; transform: translateY(3px); filter: blur(1px); } to { opacity: 1; transform: none; filter: none; } }
              .voice-heard { animation: none; }
              .voice-word { display: inline; white-space: pre; animation: voice-word-in 220ms ease-out both; }
              .voice-word.is-newest { text-shadow: 0 0 8px rgba(241,212,141,0.75), 0 1px 3px rgba(0,0,0,0.9); }
              @keyframes voice-word-in { from { opacity: 0; filter: blur(3px); } to { opacity: 1; filter: none; } }
              .voice-dots i { font-style: normal; animation: voice-dot 1.2s ease-in-out infinite; opacity: 0.2; }
              .voice-dots i:nth-child(2) { animation-delay: 0.2s; }
              .voice-dots i:nth-child(3) { animation-delay: 0.4s; }
              @keyframes voice-dot { 0%, 100% { opacity: 0.2; } 40% { opacity: 1; } }
              @media (prefers-reduced-motion: reduce) { .voice-line, .voice-word, .voice-dots i { animation: none; opacity: 1; } }
            `}</style>
          </div>

          {/* ⋮ all the options */}
          <div className="relative shrink-0">
            <button
              id="voice-menu-btn"
              type="button"
              onClick={() => setMenuOpen((o) => !o)}
              aria-label="Voice options"
              aria-expanded={menuOpen}
              className="relative w-8 h-9 rounded-full flex flex-col items-center justify-center gap-[4px] hover:bg-[#e8b48a]/15 transition-colors cursor-pointer"
            >
              {/* a sparkle by the dots, the band's closing ornament */}
              <svg aria-hidden className="voice-bar-sparkle pointer-events-none absolute -inset-2 w-11 h-12 overflow-visible" viewBox="0 0 44 48">
                <path d="M36 9 L37 13 L41 14 L37 15 L36 19 L35 15 L31 14 L35 13 Z" fill="#ffe3c4" />
              </svg>
              <span className="relative w-[5px] h-[5px] rounded-full bg-[#e8b48a]" />
              <span className="relative w-[5px] h-[5px] rounded-full bg-[#e8b48a]" />
              <span className="relative w-[5px] h-[5px] rounded-full bg-[#e8b48a]" />
              <style>{`
                .voice-bar-sparkle path { transform-origin: 36px 14px; animation: voice-bar-twinkle 2.8s ease-in-out infinite; }
                @keyframes voice-bar-twinkle { 0%, 100% { opacity: 0.35; transform: scale(0.75) rotate(0deg); } 50% { opacity: 1; transform: scale(1.1) rotate(45deg); } }
                @media (prefers-reduced-motion: reduce) { .voice-bar-sparkle path { animation: none; } }
              `}</style>
            </button>
            {menuOpen && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)} />
                <div
                  role="menu"
                  className="absolute right-0 bottom-full mb-3 z-50 w-60 py-1.5 rounded-xl hud-paper shadow-xl animate-in fade-in slide-in-from-bottom-2 duration-150"
                >
                  {[
                    { label: holdMode ? 'Mode: hold to talk' : 'Mode: open mic', hint: holdMode ? 'switch to open mic' : 'switch to hold Space', icon: <Mic className="w-3.5 h-3.5" />, act: handleToggleHoldMode, show: true },
                    { label: voiceState.isListening ? 'Turn voice off' : 'Turn voice on', icon: voiceState.isListening ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />, act: onToggleMic, show: true },
                    { label: voiceState.voiceFeedbackEnabled ? 'Spoken replies: on' : 'Spoken replies: off', icon: voiceState.voiceFeedbackEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />, act: toggleFeedback, show: !!toggleFeedback },
                    { label: 'Voice commands', icon: <HelpCircle className="w-3.5 h-3.5" />, act: () => setShowHelpSheet(!showHelpSheet), show: true },
                    { label: 'Shrink the bar', icon: <Minimize2 className="w-3.5 h-3.5" />, act: handleToggleMinimize, show: true },
                    { label: 'Hide the bar', icon: <EyeOff className="w-3.5 h-3.5" />, act: handleToggleHide, show: true },
                  ].filter((i) => i.show).map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      role="menuitem"
                      onClick={() => { setMenuOpen(false); item.act?.(); }}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left text-[#3d1d07] hover:bg-[#7d481b]/10 transition-colors cursor-pointer"
                    >
                      <span className="text-[#7d481b]">{item.icon}</span>
                      <span className="flex flex-col">
                        <span className="font-cinzel text-[11px] font-bold tracking-wide">{item.label}</span>
                        {item.hint && <span className="font-cormorant italic text-[11px] text-[#7d481b]/80 leading-tight">{item.hint}</span>}
                      </span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
