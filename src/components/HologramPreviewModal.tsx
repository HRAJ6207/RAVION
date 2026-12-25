/**
 * RAVION Holographic Companion Projection Modal
 *
 * Conceptual hardware projection interface grounded in Pepper's Ghost 45° optical prism
 * & 3D fan reference concepts. Explicitly marked as a CONCEPT PROTOTYPE while reflecting
 * live active companion persona state (RIVO / RIVA) with actions to return to the active HUD.
 */
import React from 'react';
import { VionAvatar } from '../packages/vion/VionAvatar.tsx';
import { Sparkles, X, Layers, Eye, ShieldCheck, ArrowLeft, MessageSquare, RefreshCw } from 'lucide-react';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog.ts';

interface HologramPreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  companionName?: string;
  persona?: 'male' | 'female';
  onTogglePersona?: () => void;
  onOpenChat?: () => void;
}

export const HologramPreviewModal: React.FC<HologramPreviewModalProps> = ({
  isOpen,
  onClose,
  companionName = 'RIVA',
  persona = 'female',
  onTogglePersona,
  onOpenChat,
}) => {
  const dialogRef = useAccessibleDialog<HTMLDivElement>({ isOpen, onClose });

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-black/85 backdrop-blur-2xl animate-fade-in select-none"
      role="dialog"
      aria-modal="true"
      aria-label="RAVION Holographic Display Terminal"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="w-full max-w-4xl max-h-[90vh] rounded-2xl glass-panel-highlight border border-white/10 flex flex-col overflow-hidden shadow-2xl outline-none"
      >
        {/* Header */}
        <div className="p-5 border-b border-white/10 flex items-center justify-between gap-3 bg-black/40">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 rounded-lg bg-violet-950/60 border border-violet-500/30 shrink-0">
              <Sparkles className="w-5 h-5 text-violet-400" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg font-bold text-white tracking-wide">
                  RAVION Holographic Display Terminal
                </h2>
                <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-violet-950/50 text-violet-300 border border-violet-500/30">
                  CONCEPT PROTOTYPE [DEMO / NOT CONFIGURED]
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Physical holographic projection preview for <strong className="text-cyan-300">{companionName}</strong> ({persona === 'male' ? 'RIVO' : 'RIVA'} companion state).
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Holographic Display Terminal"
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-white/10 transition-all cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Hologram Stage Viewport & Hardware Info */}
        <div className="flex-1 p-6 flex flex-col lg:flex-row gap-6 overflow-y-auto bg-black/30">
          {/* Left: Hologram Stage Simulator */}
          <div className="flex-1 relative flex flex-col items-center justify-center min-h-[360px] rounded-2xl bg-gradient-to-b from-[#05070A] to-[#0A0E17] border border-cyan-500/20 overflow-hidden">
            {/* Holographic Projection Cone Beam */}
            <div
              className="absolute inset-x-8 top-4 bottom-20 pointer-events-none opacity-30"
              style={{
                background: 'linear-gradient(180deg, rgba(0, 229, 255, 0.02) 0%, rgba(91, 124, 255, 0.25) 100%)',
                clipPath: 'polygon(30% 0%, 70% 0%, 100% 100%, 0% 100%)',
              }}
            />

            {/* Scanline Grid */}
            <div className="absolute inset-0 hologram-scanline pointer-events-none opacity-40" />

            {/* Live Companion Readout Chip */}
            <div className="absolute top-3 left-3 px-2.5 py-1 rounded-lg bg-black/60 border border-cyan-500/30 font-mono text-[10px] text-cyan-200 flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-cyan-400" />
              <span>LIVE STATE: {companionName}</span>
            </div>

            {/* Floating VION Avatar (Full-Body Projection) */}
            <div className="relative z-10 scale-95 -translate-y-5 filter drop-shadow-[0_0_35px_rgba(0,229,255,0.65)]">
              <VionAvatar size="md" variant="fullbody" interactive={false} />
            </div>

            {/* Optical Reflection Plane Line (45° angle reference) */}
            <div className="absolute inset-x-12 bottom-24 border-b border-cyan-400/40 border-dashed" />
            <div className="absolute bottom-26 right-14 font-mono text-[10px] text-cyan-400/70">
              45° Optical Reflection Plane (Acrylic Prism)
            </div>

            {/* Base Pedestal (Holographic Unit with Glowing Ring) */}
            <div className="absolute bottom-4 w-64 h-14 rounded-full bg-slate-900 border-2 border-violet-500/60 flex items-center justify-center shadow-[0_0_30px_rgba(138,92,255,0.6)]">
              <div className="w-56 h-8 rounded-full border border-cyan-400/80 flex items-center justify-center bg-black/60 shadow-[inset_0_0_15px_rgba(0,229,255,0.8)]">
                <span className="font-extrabold text-xs tracking-[0.4em] text-white">
                  RAVION
                </span>
              </div>
            </div>
          </div>

          {/* Right: Technical Hardware Breakdown Grounded in Reference */}
          <div className="w-full lg:w-80 space-y-4">
            <div className="p-4 rounded-xl glass-panel border border-white/5 space-y-2">
              <h3 className="text-xs font-bold text-white flex items-center gap-1.5 font-mono">
                <Layers className="w-4 h-4 text-cyan-400" />
                <span>HARDWARE LAYER STACK</span>
              </h3>
              <ul className="text-xs text-slate-400 space-y-1.5 font-mono">
                <li className="flex items-center justify-between">
                  <span>1. Transparent Film</span>
                  <span className="text-cyan-400">High-Transmittance</span>
                </li>
                <li className="flex items-center justify-between">
                  <span>2. 45° Prism Mirror</span>
                  <span className="text-cyan-400">Optical Grade</span>
                </li>
                <li className="flex items-center justify-between">
                  <span>3. High-Lumen Display</span>
                  <span className="text-cyan-400">2K Resolution</span>
                </li>
                <li className="flex items-center justify-between">
                  <span>4. Eye Tracking Sensor</span>
                  <span className="text-cyan-400">TOF Camera</span>
                </li>
                <li className="flex items-center justify-between">
                  <span>5. Beamforming Mic</span>
                  <span className="text-cyan-400">4-Array</span>
                </li>
                <li className="flex items-center justify-between">
                  <span>6. Base Processor</span>
                  <span className="text-cyan-400">RAVION Edge Host</span>
                </li>
              </ul>
            </div>

            <div className="p-4 rounded-xl glass-panel border border-white/5 space-y-2">
              <h3 className="text-xs font-bold text-white flex items-center gap-1.5 font-mono">
                <Eye className="w-4 h-4 text-violet-400" />
                <span>HOLOGRAPHIC OPTICAL MODES</span>
              </h3>
              <div className="space-y-2 text-xs text-slate-400">
                <p>
                  <strong className="text-slate-200">Pepper’s Ghost (Desktop Base):</strong> Inverted projection onto 45-degree angled glass creating realistic depth illusion.
                </p>
                <p>
                  <strong className="text-slate-200">3D Holographic Fan (Volumetric):</strong> High-speed persistence-of-vision LED rotor for 360-degree floating animations.
                </p>
              </div>
            </div>

            <div className="p-3 rounded-lg bg-emerald-950/30 border border-emerald-500/20 text-xs text-emerald-300 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>Synced with live {companionName} state (Hardware: NOT CONFIGURED / CONCEPT).</span>
            </div>
          </div>
        </div>

        {/* Footer Controls */}
        <div className="px-5 py-3.5 border-t border-white/10 bg-black/50 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {onTogglePersona && (
              <button
                type="button"
                onClick={onTogglePersona}
                className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-violet-500/15 border border-white/10 hover:border-violet-400/40 text-xs font-semibold text-slate-200 flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5 text-violet-300" />
                <span>Switch RIVO / RIVA</span>
              </button>
            )}
            {onOpenChat && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenChat();
                }}
                className="px-3 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/40 text-xs font-semibold text-cyan-100 flex items-center gap-1.5 cursor-pointer"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Open Live Chat</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Return to Active HUD</span>
          </button>
        </div>
      </div>
    </div>
  );
};
