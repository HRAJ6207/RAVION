import React, { useEffect, useState } from 'react';
import {
  EDITORIAL_MOOD_OPTIONS,
  EditorialMoodPaletteId,
  applyEditorialMoodToDocument,
  loadEditorialMood,
  saveEditorialMood,
  subscribeEditorialMood,
} from '../shared/editorialMoodPalettes.ts';

export interface EditorialMoodSwitcherProps {
  compact?: boolean;
  userId?: string | null;
  className?: string;
}

export const EditorialMoodSwitcher: React.FC<EditorialMoodSwitcherProps> = ({
  compact = false,
  userId,
  className = '',
}) => {
  const [mood, setMood] = useState<EditorialMoodPaletteId>(() => loadEditorialMood(userId));
  const [announcement, setAnnouncement] = useState<string>('');

  useEffect(() => {
    const initial = loadEditorialMood(userId);
    setMood(initial);
    applyEditorialMoodToDocument(initial);
    return subscribeEditorialMood((next) => {
      setMood(next);
    });
  }, [userId]);

  const handleSelect = (nextMood: EditorialMoodPaletteId, label: string) => {
    const saved = saveEditorialMood(nextMood, userId);
    setMood(saved);
    setAnnouncement(`Mood palette changed to ${label}`);
  };

  if (compact) {
    return (
      <div
        data-active-mood={mood}
        className={`inline-flex items-center gap-1.5 flex-wrap ${className}`}
      >
        <span className="sr-only" role="status" aria-live="polite">
          {announcement}
        </span>
        <span className="text-[10px] font-mono uppercase tracking-[0.16em] text-slate-400 mr-0.5">
          Mood
        </span>
        <div
          role="group"
          aria-label="Editorial mood palette"
          className="inline-flex items-center gap-1.5 rounded-full bg-black/45 border border-white/10 px-1.5 py-1"
        >
          {EDITORIAL_MOOD_OPTIONS.map((option) => {
            const isSelected = mood === option.id;
            return (
              <button
                key={option.id}
                type="button"
                data-testid={`mood-swatch-${option.id}`}
                aria-pressed={isSelected}
                aria-label={`${option.name} mood palette`}
                title={`${option.name} — ${option.tagline}`}
                onClick={() => handleSelect(option.id, option.name)}
                className={`revion-swatch-pill w-5 h-5 rounded-full cursor-pointer shrink-0 border transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 focus-visible:ring-offset-1 focus-visible:ring-offset-[#030712] ${
                  isSelected
                    ? `border-white scale-110 ring-2 ${option.ringClass}`
                    : 'border-white/25 opacity-75 hover:opacity-100 hover:scale-105'
                }`}
                style={{
                  background: `linear-gradient(135deg, ${option.swatchFrom}, ${option.swatchTo})`,
                }}
              />
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className={`space-y-3 ${className}`}>
      <span className="sr-only" role="status" aria-live="polite">
        {announcement}
      </span>
      <div
        role="group"
        aria-label="Editorial mood palette"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5"
      >
        {EDITORIAL_MOOD_OPTIONS.map((option) => {
          const isSelected = mood === option.id;
          return (
            <button
              key={option.id}
              type="button"
              data-testid={`mood-option-${option.id}`}
              aria-pressed={isSelected}
              onClick={() => handleSelect(option.id, option.name)}
              className={`revion-swatch-pill p-3.5 rounded-xl border text-left cursor-pointer space-y-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 ${
                isSelected
                  ? 'bg-white/[0.08] border-white/40 shadow-[0_0_20px_rgba(0,0,0,0.45)]'
                  : 'bg-black/45 border-white/10 hover:border-white/25'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className="h-3.5 w-12 rounded-full border border-white/20 shrink-0"
                  style={{
                    background: `linear-gradient(90deg, ${option.swatchFrom}, ${option.swatchTo})`,
                  }}
                  aria-hidden="true"
                />
                <span className="text-[10px] font-mono text-slate-400 tabular-nums">
                  {option.canvas}
                </span>
              </div>
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-bold text-white truncate">
                  {option.name}
                </div>
                <p className="text-[11px] text-slate-400 leading-snug mt-0.5">
                  {option.tagline}
                </p>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
