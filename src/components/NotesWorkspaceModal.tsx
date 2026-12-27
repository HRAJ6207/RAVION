/**
 * RAVION Cloud Synced Notes Drawer & Workspace Modal
 *
 * Exposes `/users/{uid}/notes/{noteId}` via FirebaseContext:
 * - Create, edit (active notes), archive (one-way lock), and delete per-user notes
 * - Real-time search across title, content, and tags + status & tag filtering
 * - One-click Copy to Clipboard and Open in Chat integration
 */
import React, { useMemo, useState, useEffect } from 'react';
import {
  X,
  StickyNote,
  Plus,
  Search,
  Copy,
  Check,
  MessageSquare,
  Pencil,
  Archive,
  Trash2,
  AlertTriangle,
  ShieldCheck,
} from 'lucide-react';
import { useFirebase } from '../contexts/FirebaseContext.tsx';
import {
  BLUEPRINT_LIMITS,
  CloudSyncedNote,
  sanitizeNoteTags,
  timestampToMillis,
} from '../services/firebaseSyncService.ts';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';
import { getOfflineActionGuardMessage } from '../packages/pwa/offlinePolicy.ts';

export interface NotesWorkspaceModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSendToChat?: (prompt: string) => void;
}

type StatusFilter = 'active' | 'all' | 'archived';

export const NotesWorkspaceModal: React.FC<NotesWorkspaceModalProps> = ({
  isOpen,
  onClose,
  onSendToChat,
}) => {
  const {
    firebaseUser,
    syncedNotes,
    addNote,
    updateNote,
    archiveNote,
    deleteNote,
  } = useFirebase();

  const { isOnline } = usePWAInstall();
  const isCloudVerified = Boolean(firebaseUser?.uid && firebaseUser?.emailVerified);

  const [title, setTitle] = useState<string>('');
  const [content, setContent] = useState<string>('');
  const [tagsInput, setTagsInput] = useState<string>('');
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [busyNoteId, setBusyNoteId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('active');
  const [activeTagFilter, setActiveTagFilter] = useState<string | null>(null);
  const [showAllTags, setShowAllTags] = useState<boolean>(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  );

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const allTags = useMemo(() => {
    const tagSet = new Set<string>();
    for (const note of syncedNotes) {
      for (const t of note.tags || []) {
        if (t) tagSet.add(t);
      }
    }
    return Array.from(tagSet).sort();
  }, [syncedNotes]);

  const filteredNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return syncedNotes.filter((note) => {
      if (statusFilter !== 'all' && note.status !== statusFilter) {
        return false;
      }
      if (activeTagFilter && !(note.tags || []).includes(activeTagFilter)) {
        return false;
      }
      if (!q) return true;
      const haystack = `${note.title} ${note.content} ${(note.tags || []).join(' ')}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [syncedNotes, statusFilter, activeTagFilter, searchQuery]);

  if (!isOpen) return null;

  const resetForm = () => {
    setTitle('');
    setContent('');
    setTagsInput('');
    setEditingNoteId(null);
  };

  const handleStartEdit = (note: CloudSyncedNote) => {
    if (note.status !== 'active') return;
    setFeedback(null);
    setEditingNoteId(note.id);
    setTitle(note.title);
    setContent(note.content);
    setTagsInput((note.tags || []).join(', '));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!isOnline) {
      setFeedback({
        type: 'error',
        message: getOfflineActionGuardMessage('note_write'),
      });
      return;
    }
    if (!isCloudVerified) {
      setFeedback({
        type: 'error',
        message: 'Sign in with a verified account to save synced notes.',
      });
      return;
    }

    const trimmedTitle = title.trim();
    const trimmedContent = content.trim();
    if (!trimmedTitle || !trimmedContent) {
      setFeedback({
        type: 'error',
        message: 'Enter both a note title and content.',
      });
      return;
    }

    const parsedTags = sanitizeNoteTags(
      tagsInput
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
    );

    setIsSaving(true);
    try {
      if (editingNoteId) {
        const ok = await updateNote(editingNoteId, {
          title: trimmedTitle,
          content: trimmedContent,
          tags: parsedTags,
        });
        if (ok) {
          resetForm();
          setFeedback({ type: 'success', message: 'Updated synced note.' });
        } else {
          setFeedback({ type: 'error', message: 'Could not update note.' });
        }
      } else {
        const created = await addNote({
          title: trimmedTitle,
          content: trimmedContent,
          tags: parsedTags,
        });
        if (created) {
          resetForm();
          setStatusFilter('active');
          setFeedback({ type: 'success', message: `Saved "${created.title}".` });
        } else {
          setFeedback({ type: 'error', message: 'Could not create synced note.' });
        }
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleCopy = async (note: CloudSyncedNote) => {
    try {
      await navigator.clipboard.writeText(`${note.title}\n\n${note.content}`);
      setCopiedId(note.id);
      setTimeout(() => setCopiedId((prev) => (prev === note.id ? null : prev)), 1800);
    } catch {
      setFeedback({ type: 'error', message: 'Unable to copy to clipboard.' });
    }
  };

  const handleArchive = async (note: CloudSyncedNote) => {
    if (note.status !== 'active') return;
    setFeedback(null);
    setBusyNoteId(note.id);
    const ok = await archiveNote(note.id);
    setBusyNoteId(null);
    if (ok) {
      if (editingNoteId === note.id) resetForm();
      setFeedback({ type: 'success', message: `Archived "${note.title}".` });
    }
  };

  const handleDelete = async (note: CloudSyncedNote) => {
    setFeedback(null);
    setBusyNoteId(note.id);
    const ok = await deleteNote(note.id);
    setBusyNoteId(null);
    if (ok) {
      if (editingNoteId === note.id) resetForm();
      setFeedback({ type: 'success', message: `Deleted "${note.title}".` });
    }
  };

  const handleOpenInChat = (note: CloudSyncedNote) => {
    if (!onSendToChat) return;
    const tagLine = note.tags && note.tags.length > 0 ? `\nTags: ${note.tags.join(', ')}` : '';
    onSendToChat(`Use this saved note as context:\n\nTitle: ${note.title}${tagLine}\n\n${note.content}`);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-5 bg-black/80 backdrop-blur-md animate-fadeIn"
      role="dialog"
      aria-modal="true"
      aria-label="RAVION Synced Notes"
    >
      <div className="fixed inset-0 -z-10" onClick={onClose} />

      <div className="bg-[#030712]/95 revion-glass-card revion-modal-enter w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden border border-cyan-400/35 shadow-[0_24px_64px_rgba(0,0,0,0.85)]">
        {/* Header */}
        <div className="px-4 sm:px-6 py-3.5 border-b border-white/10 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-cyan-500/15 border border-cyan-400/40 flex items-center justify-center shrink-0">
              <StickyNote className="w-4 h-4 text-cyan-300" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-display font-bold text-white truncate">
                Workspace Notes
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                Synced privately to your verified RAVION account
                <span aria-hidden="true"> · </span>
                <span className="tabular-nums">{syncedNotes.length}</span> saved
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 hover:text-white transition-colors cursor-pointer shrink-0"
            aria-label="Close Notes"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
          {/* Left: Note Composer */}
          <section className="lg:col-span-5 p-4 sm:p-5 border-b lg:border-b-0 lg:border-r border-white/10 overflow-y-auto space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-display font-bold uppercase tracking-wider text-slate-200">
                {editingNoteId ? 'Edit Active Note' : 'New Cloud Note'}
              </h3>
              {editingNoteId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="text-[11px] text-cyan-300 hover:underline cursor-pointer"
                >
                  Cancel Edit
                </button>
              )}
            </div>

            {!isCloudVerified && (
              <div className="p-3 rounded-xl bg-amber-950/30 border border-amber-400/35 text-xs text-amber-200 flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                <span>Sign in with a verified email to create and sync notes across devices.</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-3">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="ravion-note-title" className="text-[11px] font-medium text-slate-300">
                    Title
                  </label>
                  <span className="text-[10px] font-mono text-slate-500 tabular-nums">
                    {title.length}/{BLUEPRINT_LIMITS.NOTE_TITLE_MAX}
                  </span>
                </div>
                <input
                  id="ravion-note-title"
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={BLUEPRINT_LIMITS.NOTE_TITLE_MAX}
                  placeholder="Project outline, meeting summary, or prompt draft..."
                  className="w-full px-3 py-2 rounded-xl bg-black/50 border border-white/15 text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="ravion-note-content" className="text-[11px] font-medium text-slate-300">
                    Content
                  </label>
                  <span className="text-[10px] font-mono text-slate-500 tabular-nums">
                    {content.length}/{BLUEPRINT_LIMITS.NOTE_CONTENT_MAX}
                  </span>
                </div>
                <textarea
                  id="ravion-note-content"
                  rows={6}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  maxLength={BLUEPRINT_LIMITS.NOTE_CONTENT_MAX}
                  placeholder="Capture key ideas or instructions to reuse with RIVO or RIVA..."
                  className="w-full px-3 py-2 rounded-xl bg-black/50 border border-white/15 text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 resize-y"
                />
              </div>

              <div>
                <label htmlFor="ravion-note-tags" className="block text-[11px] font-medium text-slate-300 mb-1">
                  Tags (comma separated, max {BLUEPRINT_LIMITS.NOTE_MAX_TAGS})
                </label>
                <input
                  id="ravion-note-tags"
                  type="text"
                  value={tagsInput}
                  onChange={(e) => setTagsInput(e.target.value)}
                  placeholder="e.g., research, prompts, roadmap"
                  className="w-full px-3 py-2 rounded-xl bg-black/50 border border-white/15 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                />
              </div>

              {feedback && (
                <div
                  role="status"
                  className={`p-2.5 rounded-xl border text-xs flex items-start gap-2 ${
                    feedback.type === 'success'
                      ? 'bg-emerald-500/10 border-emerald-400/35 text-emerald-200'
                      : 'bg-rose-500/10 border-rose-400/35 text-rose-200'
                  }`}
                >
                  {feedback.type === 'success' ? (
                    <Check className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                  )}
                  <span className="break-words">{feedback.message}</span>
                </div>
              )}

              {!isOnline && (
                <div className="p-2.5 rounded-xl bg-amber-950/35 border border-amber-400/35 text-[11px] text-amber-200">
                  {getOfflineActionGuardMessage('note_write')}
                </div>
              )}

              <button
                type="submit"
                disabled={!isOnline || isSaving || !isCloudVerified || !title.trim() || !content.trim()}
                className="revion-spring-btn w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-cyan-400 via-sky-500 to-violet-500 hover:from-cyan-300 hover:to-violet-400 disabled:opacity-50 disabled:cursor-not-allowed text-slate-950 font-bold text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>
                  {!isOnline
                    ? 'Offline (Read-Only)'
                    : isSaving
                    ? 'Saving...'
                    : editingNoteId
                    ? 'Save Changes'
                    : 'Save Note'}
                </span>
              </button>
            </form>
          </section>

          {/* Right: Search, Filters & Notes List */}
          <section className="lg:col-span-7 p-4 sm:p-5 flex flex-col gap-3 min-h-0 overflow-hidden">
            {/* Search & Status Filter */}
            <div className="flex flex-col sm:flex-row gap-2 shrink-0">
              <div className="relative flex-1 min-w-0">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search notes by title, text, or tag..."
                  data-testid="notes-search-input"
                  className="w-full pl-8 pr-3 py-2 rounded-xl bg-black/50 border border-white/15 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                />
              </div>

              <div
                role="group"
                aria-label="Filter notes by status"
                className="flex items-center gap-1 p-1 rounded-xl bg-black/45 border border-white/10 shrink-0"
              >
                {(['active', 'all', 'archived'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    aria-pressed={statusFilter === tab}
                    onClick={() => setStatusFilter(tab)}
                    className={`px-2.5 py-1.5 min-h-[32px] rounded-lg text-[11px] font-medium capitalize transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                      statusFilter === tab
                        ? 'bg-cyan-500/20 text-cyan-100 border border-cyan-400/40'
                        : 'text-slate-400 hover:text-white border border-transparent'
                    }`}
                  >
                    {tab}
                  </button>
                ))}
              </div>
            </div>

            {/* Interactive Tag Filter Controls */}
            {allTags.length > 0 && (() => {
              const visibleTags = showAllTags ? allTags : allTags.slice(0, 6);
              const hiddenTagsCount = Math.max(0, allTags.length - 6);
              return (
                <div
                  role="group"
                  aria-label="Filter notes by tag"
                  className="flex flex-wrap items-center gap-1.5 shrink-0"
                >
                  <button
                    type="button"
                    aria-pressed={activeTagFilter === null}
                    onClick={() => setActiveTagFilter(null)}
                    className={`px-2.5 py-1 rounded-md text-[11px] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                      activeTagFilter === null
                        ? 'bg-white/15 text-white font-medium border border-white/25'
                        : 'bg-white/5 text-slate-400 hover:text-white border border-transparent'
                    }`}
                  >
                    All tags
                  </button>
                  {visibleTags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      aria-pressed={activeTagFilter === tag}
                      onClick={() => setActiveTagFilter((prev) => (prev === tag ? null : tag))}
                      className={`px-2.5 py-1 rounded-md text-[11px] transition-colors cursor-pointer revion-wrap-anywhere focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                        activeTagFilter === tag
                          ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/40 font-medium'
                          : 'bg-white/5 text-slate-400 hover:text-white border border-transparent'
                      }`}
                    >
                      #{tag}
                    </button>
                  ))}
                  {hiddenTagsCount > 0 && (
                    <button
                      type="button"
                      aria-expanded={showAllTags}
                      onClick={() => setShowAllTags((prev) => !prev)}
                      className="px-2 py-1 rounded-md text-[11px] font-mono bg-white/10 hover:bg-cyan-500/20 border border-white/15 text-slate-200 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                    >
                      {showAllTags ? 'Show less' : `+${hiddenTagsCount}`}
                    </button>
                  )}
                </div>
              );
            })()}

            {/* Notes List */}
            <div className="flex-1 min-h-0 overflow-y-auto space-y-2.5 pr-0.5">
              {filteredNotes.length === 0 ? (
                <div className="py-12 px-4 text-center rounded-xl bg-black/35 border border-dashed border-white/10 space-y-1.5">
                  <StickyNote className="w-6 h-6 text-cyan-400/70 mx-auto" />
                  <p className="text-xs font-semibold text-slate-200">
                    {syncedNotes.length === 0 ? 'No synced notes yet' : 'No notes match your filter'}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    {syncedNotes.length === 0
                      ? 'Create a note on the left to sync it across sessions.'
                      : 'Try clearing the search query or switching status tabs.'}
                  </p>
                </div>
              ) : (
                filteredNotes.map((note, idx) => {
                  const updatedMs = timestampToMillis(note.updatedAt) || timestampToMillis(note.createdAt);
                  const isArchived = note.status === 'archived';
                  const isBusy = busyNoteId === note.id;

                  return (
                    <article
                      key={note.id}
                      data-testid={`note-card-${note.id}`}
                      style={{ '--revion-stagger-index': Math.min(idx, 8) } as React.CSSProperties}
                      className={`revion-stagger-item p-3.5 rounded-xl border transition-colors space-y-2 ${
                        isArchived
                          ? 'bg-black/30 border-white/10 opacity-80'
                          : 'bg-black/45 border-white/15 hover:border-cyan-400/40'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <h4 className="text-sm font-semibold text-white revion-wrap-anywhere leading-snug">
                            {note.title}
                          </h4>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400 mt-1">
                            <span className="inline-flex items-center gap-1">
                              {isArchived ? (
                                <Archive className="w-3 h-3 text-slate-400 shrink-0" aria-hidden="true" />
                              ) : (
                                <Check className="w-3 h-3 text-cyan-400 shrink-0" aria-hidden="true" />
                              )}
                              {isArchived ? 'Archived' : 'Active'}
                            </span>
                            {updatedMs > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="tabular-nums">
                                  {new Date(updatedMs).toLocaleString()}
                                </span>
                              </>
                            )}
                            {note.tags && note.tags.length > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-cyan-300/90 revion-wrap-anywhere">
                                  {note.tags.map((t) => `#${t}`).join(' ')}
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1 shrink-0">
                          {onSendToChat && (
                            <button
                              type="button"
                              onClick={() => handleOpenInChat(note)}
                              className="px-2.5 py-1 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-[11px] font-medium text-cyan-100 flex items-center gap-1 cursor-pointer whitespace-nowrap"
                              title="Open note in Chat"
                            >
                              <MessageSquare className="w-3 h-3" />
                              <span>Open in Chat</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => void handleCopy(note)}
                            className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 hover:text-white cursor-pointer"
                            title="Copy note"
                            aria-label="Copy note"
                          >
                            {copiedId === note.id ? (
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>

                          {!isArchived && (
                            <button
                              type="button"
                              disabled={!isOnline}
                              onClick={() => handleStartEdit(note)}
                              className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 hover:text-cyan-200 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                              title={!isOnline ? 'Paused while offline' : 'Edit note'}
                              aria-label="Edit note"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}

                          {!isArchived && (
                            <button
                              type="button"
                              disabled={!isOnline || isBusy}
                              onClick={() => void handleArchive(note)}
                              className="p-1.5 rounded-lg bg-white/5 hover:bg-amber-500/15 border border-white/10 hover:border-amber-400/40 text-slate-300 hover:text-amber-200 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                              title={!isOnline ? 'Paused while offline' : 'Archive note'}
                              aria-label="Archive note"
                            >
                              <Archive className="w-3.5 h-3.5" />
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={!isOnline || isBusy}
                            onClick={() => void handleDelete(note)}
                            className="p-1.5 rounded-lg bg-white/5 hover:bg-rose-500/20 border border-white/10 hover:border-rose-400/40 text-slate-300 hover:text-rose-300 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                            title={!isOnline ? 'Paused while offline' : 'Delete note'}
                            aria-label="Delete note"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <p className="text-xs text-slate-200 whitespace-pre-wrap revion-wrap-anywhere leading-relaxed">
                        {note.content}
                      </p>
                    </article>
                  );
                })
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
