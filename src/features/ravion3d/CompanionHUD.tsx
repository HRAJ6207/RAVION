import React, { useEffect } from 'react';
import { CompanionId, CompanionMode, UIMachineState } from './types';

interface CompanionHUDProps {
  mode: CompanionMode;
  activeCompanion: CompanionId;
  projecting: boolean;
  uiState: UIMachineState;
  onChangeMode: (mode: CompanionMode) => void;
  onToggleProjection: () => void;
  onTriggerAlert: () => void;
  compact?: boolean;
}

export const CompanionHUD: React.FC<CompanionHUDProps> = ({
  mode,
  activeCompanion,
  projecting,
  uiState,
  onChangeMode,
  onToggleProjection,
  onTriggerAlert,
  compact = false,
}) => {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === '1') onChangeMode('single-vion');
      else if (e.key === '2') onChangeMode('single-riva');
      else if (e.key === '3') onChangeMode('dual-split');
      else if (e.key.toLowerCase() === 'd') onChangeMode('docked');
      else if (e.key === 'Escape' && projecting) onToggleProjection();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onChangeMode, onToggleProjection, projecting]);

  const btnClass = (active: boolean) =>
    `px-2.5 py-1.5 rounded-lg text-[11px] font-mono uppercase tracking-wider border transition-colors cursor-pointer whitespace-nowrap ${
      active
        ? 'bg-cyan-500/20 border-cyan-400/70 text-cyan-100'
        : 'bg-black/50 border-white/10 text-slate-300 hover:bg-white/10 hover:text-white'
    }`;

  return (
    <div
      role="region"
      aria-label="RAVION 3D Companion controls"
      className={`${compact ? 'relative' : 'fixed inset-x-0 bottom-3 z-30'} flex flex-col items-center gap-1.5 pointer-events-none px-2`}
    >
      <div aria-live={uiState === 'alert' ? 'assertive' : 'polite'} className="sr-only">
        {`Active companion: ${activeCompanion}. Stance: ${mode}. State: ${uiState}.`}
      </div>

      <nav
        aria-label="Companion stance selector"
        className="pointer-events-auto flex flex-wrap items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-[#050914]/85 backdrop-blur-xl px-2 py-1.5 shadow-xl"
      >
        <button
          type="button"
          className={btnClass(mode === 'single-vion')}
          aria-pressed={mode === 'single-vion'}
          onClick={() => onChangeMode('single-vion')}
        >
          Vion (1)
        </button>
        <button
          type="button"
          className={btnClass(mode === 'single-riva')}
          aria-pressed={mode === 'single-riva'}
          onClick={() => onChangeMode('single-riva')}
        >
          Riva (2)
        </button>
        <button
          type="button"
          className={btnClass(mode === 'dual-split')}
          aria-pressed={mode === 'dual-split'}
          onClick={() => onChangeMode('dual-split')}
        >
          Dual (3)
        </button>
        <button
          type="button"
          className={btnClass(mode === 'docked')}
          aria-pressed={mode === 'docked'}
          onClick={() => onChangeMode('docked')}
        >
          Dock (D)
        </button>
        <button
          type="button"
          className={btnClass(projecting)}
          aria-pressed={projecting}
          onClick={onToggleProjection}
        >
          {projecting ? 'Close Brief' : 'Project Brief'}
        </button>
        <button
          type="button"
          className="px-2.5 py-1.5 rounded-lg text-[11px] font-mono uppercase tracking-wider border border-rose-500/40 bg-rose-950/35 text-rose-200 hover:bg-rose-500/20 transition-colors cursor-pointer whitespace-nowrap"
          onClick={onTriggerAlert}
        >
          Pulse Alert
        </button>
      </nav>
    </div>
  );
};
