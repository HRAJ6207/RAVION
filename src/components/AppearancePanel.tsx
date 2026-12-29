/**
 * RAVION Appearance & Theme Customization Panel
 *
 * Allows toggling:
 * - Theme Accents: Cyan Tactical, Violet Noir, Emerald Pulse
 * - Layout Density: Standard vs Compact
 * - Companion Persona & Name (RIVO / RIVA) quick launcher
 * Persists per user via localStorage (keyed by userId) and applies immediately to root CSS variables.
 */
import React, { useEffect, useState } from 'react';
import { Palette, LayoutGrid, CheckCircle2, Sparkles, Sliders, Box } from 'lucide-react';
import {
  AppearancePreferences,
  THEME_ACCENT_OPTIONS,
  ThemeAccentId,
  UiDensityMode,
} from '../shared/appearancePreferences.ts';
import {
  CompanionStageMode,
  loadCompanionStageMode,
  saveCompanionStageMode,
  subscribeCompanionStageMode,
} from '../shared/companionStagePreferences.ts';
import { EditorialMoodSwitcher } from './EditorialMoodSwitcher.tsx';

export interface AppearancePanelProps {
  preferences: AppearancePreferences;
  onUpdatePreferences: (next: AppearancePreferences) => void;
  companionName: string;
  persona: 'male' | 'female';
  onTogglePersona: () => void;
  onOpenCompanionModal: () => void;
  userId?: string | null;
}

export const AppearancePanel: React.FC<AppearancePanelProps> = ({
  preferences,
  onUpdatePreferences,
  companionName,
  persona,
  onTogglePersona,
  onOpenCompanionModal,
  userId,
}) => {
  const [stageMode, setStageMode] = useState<CompanionStageMode>(() =>
    loadCompanionStageMode(userId)
  );
  const [stageAnnouncement, setStageAnnouncement] = useState<string>('');

  useEffect(() => {
    setStageMode(loadCompanionStageMode(userId));
    return subscribeCompanionStageMode((next) => setStageMode(next));
  }, [userId]);

  const handleSelectStageMode = (nextMode: CompanionStageMode) => {
    const saved = saveCompanionStageMode(nextMode, userId);
    setStageMode(saved);
    setStageAnnouncement(
      saved === 'expressive-3d'
        ? 'Companion stage switched to Expressive 3D Rig'
        : 'Companion stage switched to Classic Portrait'
    );
  };
  const handleSelectAccent = (accent: ThemeAccentId) => {
    onUpdatePreferences({ ...preferences, accent });
  };

  const handleSelectDensity = (density: UiDensityMode) => {
    onUpdatePreferences({ ...preferences, density });
  };

  return (
    <div className="flex-1 min-h-0 overflow-y-auto space-y-4 pr-0.5">
      {/* 1. Theme Accent Selector */}
      <section className="revion-glass-card p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-display font-bold text-white flex items-center gap-2">
              <Palette className="w-4 h-4 text-cyan-400" />
              <span>Theme Accent Palette</span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Customize the obsidian glass border luminance and active pill glow. Persisted per user.
            </p>
          </div>
          <span className="text-[10px] font-mono uppercase px-2.5 py-1 rounded-md bg-white/5 border border-white/10 text-cyan-200">
            Active: {THEME_ACCENT_OPTIONS.find((o) => o.id === preferences.accent)?.name}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {THEME_ACCENT_OPTIONS.map((option) => {
            const isSelected = preferences.accent === option.id;
            return (
              <button
                key={option.id}
                type="button"
                data-testid={`accent-option-${option.id}`}
                onClick={() => handleSelectAccent(option.id)}
                className={`p-4 rounded-xl border text-left transition-all cursor-pointer space-y-2.5 ${
                  isSelected
                    ? 'bg-white/[0.08] border-cyan-400/70 shadow-[0_0_20px_rgba(0,229,255,0.16)]'
                    : 'bg-black/45 border-white/10 hover:border-white/25'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div
                    className="h-3.5 w-16 rounded-full"
                    style={{
                      background: `linear-gradient(90deg, ${option.swatchFrom}, ${option.swatchTo})`,
                    }}
                  />
                  {isSelected && <CheckCircle2 className="w-4 h-4 text-cyan-300 shrink-0" />}
                </div>
                <div>
                  <div className="text-sm font-bold text-white">{option.name}</div>
                  <p className="text-[11px] text-slate-400 leading-relaxed mt-0.5">
                    {option.tagline}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* 1b. Editorial Mood Palette (Optional Layer — #030712 Default) */}
      <section className="revion-glass-card p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-display font-bold text-white flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-violet-300" />
              <span>Editorial Mood Backdrop</span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Optional ambient color atmosphere for hero and showcase surfaces. Defaults to #030712.
            </p>
          </div>
          <span className="text-[10px] font-mono uppercase px-2.5 py-1 rounded-md bg-white/5 border border-white/10 text-slate-300">
            Optional Layer
          </span>
        </div>
        <EditorialMoodSwitcher />
      </section>

      {/* 2. Interface Density */}
      <section className="revion-glass-card p-4 sm:p-5 space-y-3.5">
        <div>
          <h3 className="text-sm font-display font-bold text-white flex items-center gap-2">
            <LayoutGrid className="w-4 h-4 text-violet-400" />
            <span>Interface Density</span>
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Switch between spacious tactical breathing room or compact high-information density.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-xl">
          {(
            [
              {
                id: 'standard',
                title: 'Standard Density',
                desc: 'Balanced glass cards, 16px base scale, generous spacing across dashboard panels.',
              },
              {
                id: 'compact',
                title: 'Compact Density',
                desc: 'Tighter typography & card radius so more chat turns, jobs, and workflows fit on screen.',
              },
            ] as const
          ).map((mode) => {
            const active = preferences.density === mode.id;
            return (
              <button
                key={mode.id}
                type="button"
                data-testid={`density-option-${mode.id}`}
                onClick={() => handleSelectDensity(mode.id)}
                className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer space-y-1 ${
                  active
                    ? 'bg-cyan-500/15 border-cyan-400/65 text-white'
                    : 'bg-black/45 border-white/10 text-slate-300 hover:border-white/25'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs sm:text-sm font-bold">{mode.title}</span>
                  {active && <CheckCircle2 className="w-4 h-4 text-cyan-300 shrink-0" />}
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">{mode.desc}</p>
              </button>
            );
          })}
        </div>
      </section>

      {/* 3. Companion Stage Renderer (3D Rig vs Classic Portrait) */}
      <section className="revion-glass-card p-4 sm:p-5 space-y-3.5">
        <span className="sr-only" role="status" aria-live="polite">
          {stageAnnouncement}
        </span>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-display font-bold text-white flex items-center gap-2">
              <Box className="w-4 h-4 text-cyan-300" />
              <span>Companion Stage Renderer</span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Switch between the layered anime 3D companion stage with WebGL depth field or the classic official portrait view. Automatically respects reduced-motion preferences.
            </p>
          </div>
          <span className="text-[10px] font-mono uppercase px-2.5 py-1 rounded-md bg-white/5 border border-white/10 text-cyan-200">
            {stageMode === 'expressive-3d' ? '3D Rig Active' : 'Classic Portrait'}
          </span>
        </div>

        <div
          role="group"
          aria-label="Companion stage renderer mode"
          className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-xl"
        >
          {(
            [
              {
                id: 'expressive-3d',
                title: 'Expressive 3D Rig',
                desc: 'Layered high-res anime portraits with expression crossfades, breathing, gaze parallax, rim lighting, and WebGL mood aura with automatic CSS fallback.',
              },
              {
                id: 'classic-portrait',
                title: 'Classic Portrait',
                desc: 'Displays the existing official static character portrait card with minimal GPU usage.',
              },
            ] as const
          ).map((option) => {
            const active = stageMode === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={active}
                data-testid={`stage-mode-option-${option.id}`}
                onClick={() => handleSelectStageMode(option.id)}
                className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer space-y-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 ${
                  active
                    ? 'bg-cyan-500/15 border-cyan-400/65 text-white'
                    : 'bg-black/45 border-white/10 text-slate-300 hover:border-white/25'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs sm:text-sm font-bold">{option.title}</span>
                  {active && <CheckCircle2 className="w-4 h-4 text-cyan-300 shrink-0" />}
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">{option.desc}</p>
              </button>
            );
          })}
        </div>
      </section>

      {/* 4. Companion Persona (RIVO / RIVA) */}
      <section className="revion-glass-card p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <h3 className="text-sm font-display font-bold text-white flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-cyan-300" />
            <span>Companion Persona ({companionName})</span>
          </h3>
          <p className="text-xs text-slate-400">
            Active voice &amp; visual avatar: <strong>{persona === 'male' ? 'RIVO (Male)' : 'RIVA (Female)'}</strong>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onTogglePersona}
            className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-cyan-500/15 border border-cyan-400/40 text-xs font-semibold text-cyan-100 cursor-pointer"
          >
            Switch to {persona === 'male' ? 'RIVA' : 'RIVO'}
          </button>
          <button
            type="button"
            onClick={onOpenCompanionModal}
            className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-cyan-500/20 to-violet-500/25 hover:from-cyan-500/30 hover:to-violet-500/35 border border-cyan-400/45 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
          >
            <Sliders className="w-3.5 h-3.5 text-cyan-300" />
            <span>Customize Companion Voice &amp; Name</span>
          </button>
        </div>
      </section>
    </div>
  );
};
