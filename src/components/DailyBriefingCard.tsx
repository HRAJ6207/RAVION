/**
 * RAVION Proactive Daily Briefing Hub Card
 *
 * Compact, collapsible obsidian-glass card on the Dashboard displaying:
 * - Recent Workspace Notes (honest sync status)
 * - Scheduled Automations due today (with timezone-aware labels)
 * - Memory Visualizer highlights (explicitly preserving LOCAL / DERIVED labels)
 * Includes one-tap "Ask RIVO/RIVA to Summarize" and Open Notes / Automations / Memory shortcuts.
 */
import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Sun,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  StickyNote,
  CalendarClock,
  Database,
  Sparkles,
  ArrowRight,
  Lock,
} from 'lucide-react';
import {
  intelligenceClient,
  DailyBriefingResponse,
} from '../services/intelligenceClient.ts';
import { sanitizeUserFacingModelText } from '../shared/ravionBrandSanitizer.ts';
import { authProvider } from '../packages/auth/localSovereignAuthProvider.ts';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';

export interface DailyBriefingCardProps {
  companionName: string;
  isAuthenticated: boolean;
  isEmailVerified?: boolean;
  defaultExpanded?: boolean;
  onSummarizeInChat: (prompt: string) => void;
  onOpenNotes?: () => void;
  onOpenAutomations?: () => void;
  onOpenMemory?: () => void;
}

export const DailyBriefingCard: React.FC<DailyBriefingCardProps> = ({
  companionName,
  isAuthenticated,
  isEmailVerified = true,
  defaultExpanded = false,
  onSummarizeInChat,
  onOpenNotes,
  onOpenAutomations,
  onOpenMemory,
}) => {
  const { isOnline } = usePWAInstall();
  const [isExpanded, setIsExpanded] = useState<boolean>(defaultExpanded);
  const [briefing, setBriefing] = useState<DailyBriefingResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showAllTopics, setShowAllTopics] = useState<boolean>(false);
  const mountedRef = useRef<boolean>(true);

  useEffect(() => {
    if (defaultExpanded) {
      setIsExpanded(true);
    }
  }, [defaultExpanded]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadBriefing = useCallback(async () => {
    if (!isAuthenticated) {
      setBriefing(null);
      setErrorMessage(null);
      return;
    }

    if (!isEmailVerified) {
      setBriefing(null);
      setErrorMessage('Verify your email to unlock your Daily Briefing.');
      return;
    }

    if (!authProvider.getCurrentSession()) {
      setBriefing(null);
      setErrorMessage(null);
      return;
    }

    if (!isOnline) {
      return;
    }

    setIsLoading(true);
    setErrorMessage(null);
    let tz = 'UTC';
    try {
      tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
      tz = 'UTC';
    }

    const res = await intelligenceClient.getDailyBriefing(tz);
    if (!mountedRef.current) return;
    setIsLoading(false);
    if (res.data) {
      setBriefing(res.data);
    } else if (res.status === 403) {
      setBriefing(null);
      setErrorMessage('Verify your email to unlock your Daily Briefing.');
    } else if (res.status === 401) {
      setBriefing(null);
      setErrorMessage(null);
    } else {
      setErrorMessage(res.error || 'Daily Briefing is temporarily unavailable.');
    }
  }, [isAuthenticated, isEmailVerified, isOnline]);

  useEffect(() => {
    if (isAuthenticated && isEmailVerified && authProvider.getCurrentSession()) {
      if (isOnline) {
        void loadBriefing();
      }
    } else if (isAuthenticated && !isEmailVerified) {
      setBriefing(null);
      setErrorMessage('Verify your email to unlock your Daily Briefing.');
    } else {
      setBriefing(null);
      setErrorMessage(null);
    }
  }, [isAuthenticated, isEmailVerified, isOnline, loadBriefing]);

  const notesCount = briefing?.notes?.length ?? 0;
  const dueCount = briefing?.automations?.dueTodayCount ?? 0;
  const highlightCount = briefing?.memoryHighlights?.sessionCount ?? 0;
  const semanticBadge = briefing?.memoryHighlights?.semanticBackendLabel || 'LOCAL / DERIVED';

  const handleSummarize = () => {
    const prompt =
      briefing?.summaryPrompt ||
      `Give me a concise Daily Briefing covering my recent Workspace Notes, scheduled automations due today, and key memory highlights.`;
    onSummarizeInChat(prompt);
  };

  return (
    <section
      data-testid="daily-briefing-card"
      style={{ '--revion-stagger-index': 6 } as React.CSSProperties}
      className="revion-glass-card revion-stagger-item px-3 py-2 sm:px-4 sm:py-2.5 flex flex-col gap-2 sm:gap-2.5 overflow-hidden"
    >
      {/* Compact Header Strip */}
      <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2 min-w-0">
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0">
          <button
            type="button"
            data-testid="daily-briefing-toggle"
            aria-controls="daily-briefing-body"
            onClick={() => setIsExpanded((prev) => !prev)}
            className="revion-spring-btn inline-flex items-center gap-1.5 sm:gap-2 text-left cursor-pointer group min-w-0 shrink-0 rounded-lg px-1 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
            aria-expanded={isExpanded}
          >
            <Sun className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-amber-300 shrink-0" aria-hidden="true" />
            <span className="text-[11px] sm:text-xs font-display font-bold tracking-[0.12em] sm:tracking-[0.14em] text-slate-100 uppercase group-hover:text-cyan-200 transition-colors whitespace-nowrap">
              DAILY BRIEFING
            </span>
            {isExpanded ? (
              <ChevronUp className="w-3.5 h-3.5 text-slate-400 group-hover:text-white shrink-0" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 group-hover:text-white shrink-0" aria-hidden="true" />
            )}
          </button>

          {isAuthenticated && briefing && (
            <div
              data-testid="daily-briefing-summary-chips"
              className="flex flex-wrap items-center gap-1 text-[9px] sm:text-[10px] font-mono min-w-0 tabular-nums"
            >
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/10 border border-amber-400/30 text-amber-200 whitespace-nowrap">
                <StickyNote className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                {notesCount} note{notesCount === 1 ? '' : 's'}
              </span>
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-cyan-500/10 border border-cyan-400/30 text-cyan-200 whitespace-nowrap">
                <CalendarClock className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                {dueCount} due
              </span>
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-violet-500/10 border border-violet-400/30 text-violet-200 whitespace-nowrap">
                <Database className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                {highlightCount} session{highlightCount === 1 ? '' : 's'}
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap w-full sm:w-auto sm:justify-end min-w-0">
          {isAuthenticated && (
            <button
              type="button"
              data-testid="daily-briefing-summarize-btn"
              disabled={!isOnline}
              title={!isOnline ? 'Paused while offline' : `Ask ${companionName} to summarize`}
              onClick={handleSummarize}
              className="revion-spring-btn inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-gradient-to-r from-cyan-500/20 to-violet-500/20 hover:from-cyan-500/30 hover:to-violet-500/30 disabled:opacity-45 disabled:cursor-not-allowed border border-cyan-400/45 text-[10.5px] sm:text-[11px] font-medium text-cyan-100 cursor-pointer whitespace-nowrap"
            >
              <Sparkles className="w-3 h-3 text-cyan-300 shrink-0" />
              <span>Ask {companionName} to Summarize</span>
            </button>
          )}
          {onOpenNotes && (
            <button
              type="button"
              data-testid="daily-briefing-notes-btn"
              onClick={onOpenNotes}
              className="revion-spring-btn inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[10.5px] sm:text-[11px] text-slate-200 cursor-pointer whitespace-nowrap shrink-0"
            >
              <StickyNote className="w-3 h-3 text-amber-300 shrink-0" />
              <span>Notes</span>
            </button>
          )}
          {onOpenAutomations && (
            <button
              type="button"
              data-testid="daily-briefing-automations-btn"
              onClick={onOpenAutomations}
              className="revion-spring-btn inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[10.5px] sm:text-[11px] text-slate-200 cursor-pointer whitespace-nowrap shrink-0"
            >
              <CalendarClock className="w-3 h-3 text-cyan-300 shrink-0" />
              <span>Automations</span>
            </button>
          )}
          {isAuthenticated && isEmailVerified && (
            <button
              type="button"
              onClick={() => void loadBriefing()}
              disabled={isLoading || !isOnline}
              aria-label="Refresh Daily Briefing"
              title={!isOnline ? 'Offline — showing cached briefing' : 'Refresh Daily Briefing'}
              className="revion-spring-btn p-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 hover:text-cyan-200 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
          )}
        </div>
      </div>

      {/* Expanded Body */}
      {isExpanded && (
        <div id="daily-briefing-body" className="pt-2 border-t border-white/10 min-w-0">
          {!isAuthenticated ? (
            <div className="flex items-center gap-2 text-xs text-slate-400 py-1.5">
              <Lock className="w-4 h-4 text-cyan-400 shrink-0" />
              <span>Sign in with a verified account to view your private Daily Briefing.</span>
            </div>
          ) : errorMessage ? (
            <div className="text-xs text-amber-200 bg-amber-950/25 border border-amber-400/30 rounded-lg px-2.5 py-1.5">
              {errorMessage}
            </div>
          ) : isLoading && !briefing ? (
            <div className="text-xs font-mono text-slate-400 py-2">Loading briefing...</div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2 sm:gap-3 min-w-0">
              {/* Recent Notes */}
              <div
                style={{ '--revion-stagger-index': 0 } as React.CSSProperties}
                className="revion-stagger-item p-2.5 sm:p-3 rounded-xl bg-black/35 border border-white/10 space-y-1.5 sm:space-y-2 min-w-0"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-mono uppercase text-amber-200 flex items-center gap-1.5">
                    <StickyNote className="w-3.5 h-3.5" />
                    <span>Recent Notes</span>
                  </span>
                  {onOpenNotes && (
                    <button
                      type="button"
                      onClick={onOpenNotes}
                      className="text-[10px] text-cyan-300 hover:text-white inline-flex items-center gap-0.5 cursor-pointer"
                    >
                      <span>Open</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  )}
                </div>
                {briefing?.notes && briefing.notes.length > 0 ? (
                  <ul className="space-y-1.5">
                    {briefing.notes.slice(0, 3).map((note) => (
                      <li key={note.id} className="text-xs text-slate-200">
                        <div className="font-medium truncate">{note.title}</div>
                        <div className="text-[11px] text-slate-400 truncate">
                          {sanitizeUserFacingModelText(note.contentPreview)}
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[11px] text-slate-400">
                    {briefing?.notesSource === 'unavailable'
                      ? briefing.notesMessage || 'Cloud Workspace Notes sync is currently offline.'
                      : 'No active Workspace Notes yet.'}
                  </p>
                )}
              </div>

              {/* Automations Due Today */}
              <div
                style={{ '--revion-stagger-index': 1 } as React.CSSProperties}
                className="revion-stagger-item p-2.5 sm:p-3 rounded-xl bg-black/35 border border-white/10 space-y-1.5 sm:space-y-2 min-w-0"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-mono uppercase text-cyan-200 flex items-center gap-1.5">
                    <CalendarClock className="w-3.5 h-3.5" />
                    <span>Automations Due</span>
                  </span>
                  {onOpenAutomations && (
                    <button
                      type="button"
                      onClick={onOpenAutomations}
                      className="text-[10px] text-cyan-300 hover:text-white inline-flex items-center gap-0.5 cursor-pointer"
                    >
                      <span>Open</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  )}
                </div>
                {briefing?.automations?.dueToday && briefing.automations.dueToday.length > 0 ? (
                  <ul className="space-y-1.5">
                    {briefing.automations.dueToday.slice(0, 3).map((wf) => (
                      <li key={wf.id} className="text-xs text-slate-200 flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-medium truncate">{wf.name}</div>
                          <div className="text-[10px] font-mono text-slate-400 truncate">
                            {wf.scheduleLabel}
                          </div>
                        </div>
                        {wf.isDueNow && (
                          <span className="shrink-0 px-1.5 py-0.5 rounded bg-cyan-500/20 border border-cyan-400/40 text-[9px] font-mono text-cyan-200">
                            DUE
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[11px] text-slate-400">
                    No recurring automations scheduled for today ({briefing?.timezone || 'UTC'}).
                  </p>
                )}
              </div>

              {/* Memory Highlights */}
              <div
                style={{ '--revion-stagger-index': 2 } as React.CSSProperties}
                className="revion-stagger-item p-2.5 sm:p-3 rounded-xl bg-black/35 border border-white/10 space-y-1.5 sm:space-y-2 min-w-0"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-mono uppercase text-violet-200 flex items-center gap-1.5">
                    <Database className="w-3.5 h-3.5" />
                    <span>Memory Highlights</span>
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-violet-500/10 border border-violet-400/30 text-[9px] font-mono text-violet-200">
                    {semanticBadge}
                  </span>
                </div>
                <div className="text-[11px] text-slate-300 space-y-1">
                  <div>
                    Sessions: <strong className="text-white">{briefing?.memoryHighlights?.sessionCount ?? 0}</strong>{' '}
                    · Media metadata: <strong className="text-white">{briefing?.memoryHighlights?.mediaMetadataCount ?? 0}</strong>
                  </div>
                  {briefing?.memoryHighlights?.latestSessionPrompt && (
                    <div className="text-slate-400 truncate">
                      Latest: &ldquo;{sanitizeUserFacingModelText(briefing.memoryHighlights.latestSessionPrompt)}&rdquo;
                    </div>
                  )}
                  {briefing?.memoryHighlights?.topTopics && briefing.memoryHighlights.topTopics.length > 0 && (() => {
                    const topics = briefing.memoryHighlights.topTopics;
                    const visibleTopics = showAllTopics ? topics : topics.slice(0, 3);
                    const hiddenCount = Math.max(0, topics.length - 3);
                    return (
                      <div className="flex flex-wrap items-center gap-1 pt-0.5">
                        {visibleTopics.map((topic) => (
                          <span
                            key={topic}
                            className="px-1.5 py-0.5 rounded bg-white/5 border border-white/10 text-[10px] font-mono text-violet-200 revion-wrap-anywhere"
                          >
                            #{topic}
                          </span>
                        ))}
                        {hiddenCount > 0 && (
                          <button
                            type="button"
                            onClick={() => setShowAllTopics((prev) => !prev)}
                            aria-expanded={showAllTopics}
                            className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-violet-500/20 border border-white/15 hover:border-violet-400/40 text-[10px] font-mono text-slate-200 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                          >
                            {showAllTopics ? 'Show less' : `+${hiddenCount}`}
                          </button>
                        )}
                      </div>
                    );
                  })()}
                  {onOpenMemory && (
                    <button
                      type="button"
                      onClick={onOpenMemory}
                      className="text-[10px] text-cyan-300 hover:text-white inline-flex items-center gap-0.5 pt-0.5 cursor-pointer"
                    >
                      <span>Open Memory Fabric</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
