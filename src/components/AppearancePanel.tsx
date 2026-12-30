/**
 * RAVION Appearance & Theme Customization Panel
 *
 * Allows toggling:
 * - Theme Accents: Cyan Tactical, Violet Noir, Emerald Pulse
 * - Layout Density: Standard vs Compact
 * - Companion Persona & Name (RIVO / RIVA) quick launcher
 * Persists per user via localStorage (keyed by userId) and applies immediately to root CSS variables.
 */
import React from 'react';
import { Palette, LayoutGrid, CheckCircle2, Sparkles, Sliders } from 'lucide-react';
import {
  AppearancePreferences,
  THEME_ACCENT_OPTIONS,
  ThemeAccentId,
  UiDensityMode,
} from '../shared/appearancePreferences.ts';
import { EditorialMoodSwitcher } from './EditorialMoodSwitcher.tsx';

export interface AppearancePanelProps {
  preferences: AppearancePreferences;
  onUpdatePreferences: (next: AppearancePreferences) => void;
  companionName: string;
  persona: 'male' | 'female';
  onTogglePersona: () => void;
  onOpenCompanionModal: () => void;
}

export const AppearancePanel: React.FC<AppearancePanelProps> = ({
  preferences,
  onUpdatePreferences,
  companionName,
  persona,
  onTogglePersona,
  onOpenCompanionModal,
}) => {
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

      {/* 3. Companion Persona (RIVO / RIVA) */}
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

      {/* 4. 3D Stage & Motion Fallbacks */}
      <section className="revion-glass-card p-4 sm:p-5 space-y-3">
        <div>
          <h3 className="text-sm font-display font-bold text-white flex items-center gap-2">
            <Sliders className="w-4 h-4 text-cyan-300" />
            <span>3D Stage &amp; Motion Fallbacks</span>
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Controls applied immediately to the interactive Vion &amp; Riva 3D Companion Stage.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="flex items-start gap-2.5 p-3 rounded-xl border border-white/10 bg-black/45 cursor-pointer text-xs text-slate-200">
            <input
              type="checkbox"
              data-testid="toggle-force-reduced-motion"
              checked={Boolean(preferences.forceReducedMotion)}
              onChange={(e) =>
                onUpdatePreferences({
                  ...preferences,
                  forceReducedMotion: e.target.checked,
                })
              }
              className="mt-0.5"
            />
            <span>
              <strong className="block text-white">Force Reduced Motion</strong>
              <span className="text-[11px] text-slate-400">
                Halts breathing, pointer parallax, and animated 3D transitions immediately.
              </span>
            </span>
          </label>

          <label className="flex items-start gap-2.5 p-3 rounded-xl border border-white/10 bg-black/45 cursor-pointer text-xs text-slate-200">
            <input
              type="checkbox"
              data-testid="toggle-webgl-fallback"
              checked={Boolean(preferences.webglFallbackEnabled)}
              onChange={(e) =>
                onUpdatePreferences({
                  ...preferences,
                  webglFallbackEnabled: e.target.checked,
                })
              }
              className="mt-0.5"
            />
            <span>
              <strong className="block text-white">WebGL Static Fallback</strong>
              <span className="text-[11px] text-slate-400">
                Renders transparent cutout portraits directly instead of initializing WebGL.
              </span>
            </span>
          </label>
        </div>
      </section>
    </div>
  );
};
