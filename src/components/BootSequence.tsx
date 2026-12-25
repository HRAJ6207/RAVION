/**
 * RAVION Cinematic Boot Sequence Component (~6.0s sequence)
 * 
 * Strict sequence:
 * BLACK SCREEN ➔ SYSTEM INITIALIZATION ➔ NEURAL INITIALIZATION ➔
 * MEMORY INITIALIZATION ➔ SECURITY VERIFICATION ➔ CORE ACTIVATION ➔
 * ENERGY / STAR ➔ RAVION LOGO MATERIALIZATION ➔ PLATFORM READY
 * 
 * Includes: Skip / Replay controls for development and user control.
 */
import React, { useEffect, useState } from 'react';
import { RavionLogo } from './RavionLogo.tsx';

interface BootSequenceProps {
  onComplete: () => void;
  onSkip?: () => void;
}

type BootStage = 
  | 'BLACK'               // 0.0s - 0.8s
  | 'SYSTEM_INIT'         // 0.8s - 1.8s
  | 'NEURAL_INIT'         // 1.8s - 2.8s
  | 'MEMORY_SECURITY'     // 2.8s - 3.8s
  | 'CORE_STAR'           // 3.8s - 4.8s
  | 'LOGO_MATERIALIZATION'// 4.8s - 5.8s
  | 'TRANSITION';         // 5.8s - 6.4s

export const BootSequence: React.FC<BootSequenceProps> = ({ onComplete, onSkip }) => {
  const [stage, setStage] = useState<BootStage>('BLACK');
  const [logLines, setLogLines] = useState<string[]>([]);
  const [particleRadius, setParticleRadius] = useState<number>(4);

  useEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = [];

    // Stage 1: System Init (0.8s)
    timers.push(
      setTimeout(() => {
        setStage('SYSTEM_INIT');
        setLogLines((prev) => [...prev, '> Initializing RAVION Core Runtime... 100%']);
      }, 700)
    );

    // Stage 2: Neural Init (1.8s)
    timers.push(
      setTimeout(() => {
        setStage('NEURAL_INIT');
        setLogLines((prev) => [
          ...prev,
          '> Synchronizing Neural Reasoning Core... 100%',
          '> Activating Intent Parsing Matrix... 100%',
        ]);
      }, 1600)
    );

    // Stage 3: Memory & Security (2.8s)
    timers.push(
      setTimeout(() => {
        setStage('MEMORY_SECURITY');
        setLogLines((prev) => [
          ...prev,
          '> Binding 8-Tier Memory Fabric... 100%',
          '> Verifying Security Gatekeeper & AES-256 Seal... VERIFIED',
        ]);
      }, 2600)
    );

    // Stage 4: Core Ignition / Energy Star (3.8s)
    timers.push(
      setTimeout(() => {
        setStage('CORE_STAR');
        setParticleRadius(24);
      }, 3600)
    );

    // Stage 5: Logo Materialization (4.8s)
    timers.push(
      setTimeout(() => {
        setStage('LOGO_MATERIALIZATION');
      }, 4700)
    );

    // Stage 6: Smooth Transition (5.8s)
    timers.push(
      setTimeout(() => {
        setStage('TRANSITION');
      }, 5800)
    );

    // Complete (6.2s)
    timers.push(
      setTimeout(() => {
        onComplete();
      }, 6200)
    );

    return () => {
      timers.forEach(clearTimeout);
    };
  }, [onComplete]);

  const handleSkip = () => {
    if (onSkip) onSkip();
    else onComplete();
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#05070A] text-slate-200 flex flex-col items-center justify-center overflow-hidden select-none">
      {/* Background Animated Particle Grid */}
      <div className="absolute inset-0 bg-grid-cyber opacity-30 pointer-events-none" />

      {/* Top Controls: Skip Button */}
      <div className="absolute top-6 right-8 z-30">
        <button
          onClick={handleSkip}
          className="px-3.5 py-1.5 text-xs font-mono text-cyan-400 bg-cyan-950/40 hover:bg-cyan-900/60 border border-cyan-500/30 rounded-lg transition-all shadow-sm hover:shadow-cyan-500/20"
        >
          SKIP SEQUENCE [ESC]
        </button>
      </div>

      {/* Stage: Diagnostics Terminal Feed (Stages 1-3) */}
      {(stage === 'SYSTEM_INIT' || stage === 'NEURAL_INIT' || stage === 'MEMORY_SECURITY') && (
        <div className="absolute top-1/4 left-1/2 -translate-x-1/2 w-full max-w-md px-6 font-mono text-xs text-cyan-400/80 space-y-2 pointer-events-none transition-opacity duration-500">
          <div className="flex items-center gap-2 mb-3 text-slate-500 text-[11px]">
            <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-ping" />
            <span>RAVION PLATFORM INITIALIZATION PROTOCOL</span>
          </div>
          {logLines.map((line, idx) => (
            <div key={idx} className="animate-fade-in flex items-center justify-between text-cyan-300">
              <span>{line}</span>
            </div>
          ))}
          <div className="w-full bg-cyan-950/50 h-1 rounded-full overflow-hidden mt-4">
            <div
              className="bg-cyan-400 h-full transition-all duration-700 ease-out"
              style={{
                width: stage === 'SYSTEM_INIT' ? '30%' : stage === 'NEURAL_INIT' ? '65%' : '95%',
              }}
            />
          </div>
        </div>
      )}

      {/* Stage: Energy Star & Core Ignition (Stage 4) */}
      {stage === 'CORE_STAR' && (
        <div className="relative flex items-center justify-center animate-fade-in">
          {/* Outer Pulsing Flare Ring */}
          <div className="absolute w-72 h-72 rounded-full border border-cyan-400/40 animate-ping opacity-40 pointer-events-none" />
          <div className="absolute w-48 h-48 rounded-full border border-blue-500/50 animate-pulse pointer-events-none" />

          {/* Central Blue-White Energy Core */}
          <div
            className="rounded-full bg-gradient-to-r from-cyan-300 via-white to-blue-400 transition-all duration-700 shadow-[0_0_80px_30px_rgba(0,229,255,0.7)]"
            style={{
              width: `${particleRadius * 3}px`,
              height: `${particleRadius * 3}px`,
            }}
          />

          {/* Cross Flare Light Rays */}
          <div className="absolute w-96 h-[2px] bg-gradient-to-r from-transparent via-cyan-300 to-transparent blur-[1px]" />
          <div className="absolute h-96 w-[2px] bg-gradient-to-b from-transparent via-cyan-300 to-transparent blur-[1px]" />
        </div>
      )}

      {/* Stage: Logo Materialization (Stages 5-6) */}
      {(stage === 'LOGO_MATERIALIZATION' || stage === 'TRANSITION') && (
        <div className="relative flex flex-col items-center justify-center transition-all duration-1000 transform scale-105 animate-fade-in">
          {/* Ambient Radiant Glow Behind Logo */}
          <div className="absolute w-80 h-80 rounded-full bg-blue-600/30 blur-3xl pointer-events-none" />
          <div className="absolute w-48 h-48 rounded-full bg-cyan-400/40 blur-2xl pointer-events-none" />

          <RavionLogo
            size="xl"
            showWordmark={true}
            showTagline={true}
            isAnimated={true}
          />

          <div className="mt-8 font-mono text-xs text-cyan-400 tracking-[0.4em] uppercase animate-pulse">
            {stage === 'TRANSITION' ? 'INITIALIZING INTERFACE...' : 'RAVION CORE READY (LOCAL RUNTIME)'}
          </div>
        </div>
      )}

      {/* Bottom Status Ticker */}
      <div className="absolute bottom-6 left-8 right-8 flex items-center justify-between text-[11px] font-mono text-slate-500 border-t border-white/5 pt-3">
        <div className="flex items-center gap-2">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
          <span>SECURITY ENVELOPE: SECURE</span>
        </div>
        <div className="tracking-widest text-slate-400">
          ONE BRAIN · MANY PRODUCTS · ONE MEMORY
        </div>
        <div>v1.0.0-PROTOTYPE</div>
      </div>
    </div>
  );
};
