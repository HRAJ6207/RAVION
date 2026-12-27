/**
 * RAVION — Unified Multimodal AI Chat Workspace
 *
 * Gemini / ChatGPT-style conversational interface combining:
 * - Collapsible left drawer with saved conversations & full-text search
 * - Prominent `+` composer menu for Attach/Capture (Photo, Video, Audio, Camera,
 *   Voice Recording, Media Vault) & Create/Tools pills (Image Gen/Edit, Video Gen,
 *   Animate Image, Music Gen, Transcribe Audio, Web Search)
 * - Automatic RIVO/RIVA natural-language intent detection & inline media rendering
 * - Client Canvas + MediaRecorder WebM fallback for Free Studio video/animation jobs
 * - Shared inline Gemini Live bidirectional voice controls & live transcript bubbles
 */
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  Send,
  StopCircle,
  Plus,
  Trash2,
  RotateCcw,
  Copy,
  Check,
  MessageSquare,
  Bot,
  Sparkles,
  AlertTriangle,
  ExternalLink,
  Mic,
  MicOff,
  Volume2,
  Image as ImageIcon,
  X,
  Menu,
  PanelLeft,
  ArrowDown,
  RefreshCw,
  Search,
  Video,
  Music,
  Wand2,
  Film,
  FileAudio,
  Globe,
  Camera,
  Upload,
  FolderOpen,
  Download,
  BookmarkCheck,
  Loader2,
  Crown,
  StickyNote,
  CalendarClock,
  Play,
  SlidersHorizontal,
  Pin,
  PinOff,
  Pencil,
  MoreVertical,
} from 'lucide-react';
import { vionEngine, resolveCompanionDisplayName } from '../packages/vion/stateEngine.ts';
import { VionPersona } from '../packages/vion/types.ts';
import { ProviderId, ExecutionMode } from '../packages/providers/types.ts';
import { AssistantMarkdown } from './AssistantMarkdown.tsx';
import {
  ConversationTurn,
  ScopedMemoryIdentity,
  TurnRichMetadata,
} from '../packages/memory/conversationStore.ts';
import {
  clearChatUrlParams,
  ConversationThreadSummary,
  createFreshSessionId,
  filterOutDeletedSessions,
  filterThreadsLocally,
  getDisplayThreadTitle,
  isSessionTombstoned,
  normalizeThreadTitle,
  readChatUrlSessionParam,
  readDeletedSessionTombstones,
  readStoredActiveSessionId,
  recordDeletedSessionTombstone,
  removeDeletedSessionTombstone,
  resolveNextSessionAfterDelete,
  sortThreadsByPinAndRecency,
  writeStoredActiveSessionId,
} from '../packages/memory/threadManagement.ts';
import {
  AsyncJob,
  MediaAsset,
  NormalizedTranscript,
  NormalizedWebSearchResults,
} from '../packages/capabilities/types.ts';
import {
  ChatToolMode,
  detectChatCapabilityIntent,
} from '../packages/capabilities/chatIntentDetector.ts';
import {
  classifyVoiceActionForConfirmation,
  VoicePendingActionPlan,
} from '../packages/capabilities/voiceActionConfirmation.ts';
import { FreeMediaQuotaSummary, MemorySearchResult } from '../packages/storage/types.ts';
import { intelligenceClient, ImageAttachmentPayload } from '../services/intelligenceClient.ts';
import { capabilityClient } from '../services/capabilityClient.ts';
import { renderRecipeToWebmInBrowser } from '../utils/clientVideoRenderer.ts';
import { getLocalTimeGreeting } from '../packages/core-runtime/timeGreeting.ts';
import { UserProfile } from '../packages/auth/types.ts';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog.ts';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';
import { getOfflineActionGuardMessage } from '../packages/pwa/offlinePolicy.ts';
import { LiveVoiceSessionController } from '../hooks/useLiveVoiceSession.ts';
import { authProvider } from '../packages/auth/localSovereignAuthProvider.ts';
import { useFirebase } from '../contexts/FirebaseContext.tsx';
import {
  formatRavionModelBadge,
  formatRavionProviderLabel,
  sanitizeUserFacingModelText,
} from '../shared/ravionBrandSanitizer.ts';

interface ChatWorkspaceProps {
  isOpen?: boolean;
  embedded?: boolean;
  externalSessionId?: string;
  onSessionChange?: (sessionId: string) => void;
  sharedTurns?: ConversationTurn[];
  onSharedTurnsChange?: React.Dispatch<React.SetStateAction<ConversationTurn[]>>;
  externalStreamingDelta?: string;
  isExternalStreaming?: boolean;
  liveVoice?: LiveVoiceSessionController;
  onTogglePersona?: () => void;
  onHistoryMutated?: () => void;
  onClose?: () => void;
  initialPrompt?: string;
  onInitialPromptConsumed?: () => void;
  selectedProvider: ProviderId;
  onSelectProvider: (id: ProviderId) => void;
  geminiConfigured: boolean;
  localStatus?: string;
  storagePersistence?: string;
  user?: UserProfile | null;
  onOpenLocalModal?: () => void;
  onOpenCapabilityModal?: () => void;
  onOpenMediaModal?: () => void;
  onOpenNotesModal?: () => void;
  onOpenAutomations?: () => void;
  onOpenUpgradeModal?: () => void;
  onOpenCompanionSettings?: () => void;
  onSwitchToDashboard?: () => void;
}

type SavedSessionSummary = ConversationThreadSummary;

interface AttachedMediaItem {
  kind: 'image' | 'video' | 'audio' | 'file';
  name: string;
  mimeType: string;
  base64: string;
  dataUrl: string;
  assetId?: string;
}

interface ToolOptionMeta {
  id: Exclude<ChatToolMode, 'auto'>;
  label: string;
  shortLabel: string;
  description: string;
  placeholder: string;
  icon: React.ComponentType<{ className?: string }>;
  supportsAspectRatio?: boolean;
  quotaKind?: 'video' | 'animation' | 'music';
}

const TOOL_OPTIONS: ToolOptionMeta[] = [
  {
    id: 'image_generate',
    label: 'Generate Image',
    shortLabel: 'Generate Image',
    description: 'Create images from text descriptions',
    placeholder: 'Describe the image you want to create...',
    icon: ImageIcon,
    supportsAspectRatio: true,
  },
  {
    id: 'image_edit',
    label: 'Edit Image',
    shortLabel: 'Edit Image',
    description: 'Modify an uploaded or recent image',
    placeholder: 'Describe how to edit the image...',
    icon: Wand2,
    supportsAspectRatio: true,
  },
  {
    id: 'video_generate',
    label: 'Generate Video',
    shortLabel: 'Generate Video',
    description: 'Synthesize a 6-second video clip',
    placeholder: 'Describe the video scene and camera motion...',
    icon: Video,
    supportsAspectRatio: true,
    quotaKind: 'video',
  },
  {
    id: 'image_animate',
    label: 'Animate Image',
    shortLabel: 'Animate Image',
    description: 'Turn an image into smooth motion',
    placeholder: 'Describe how the photo should move...',
    icon: Film,
    supportsAspectRatio: true,
    quotaKind: 'animation',
  },
  {
    id: 'music_generate',
    label: 'Generate Music',
    shortLabel: 'Generate Music',
    description: 'Compose an original audio track',
    placeholder: 'Describe mood, tempo, and instruments...',
    icon: Music,
    quotaKind: 'music',
  },
  {
    id: 'audio_transcribe',
    label: 'Transcribe Audio',
    shortLabel: 'Transcribe Audio',
    description: 'Convert speech or audio into timestamped text',
    placeholder: 'Add optional language or context notes, then send with audio...',
    icon: FileAudio,
  },
  {
    id: 'web_search',
    label: 'Web Search',
    shortLabel: 'Web Search',
    description: 'Search live sources with citations',
    placeholder: 'What would you like to search the web for?',
    icon: Globe,
  },
];

function readFileAsAttachment(
  file: File,
  kindOverride?: AttachedMediaItem['kind']
): Promise<AttachedMediaItem> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = dataUrl.indexOf(',');
      const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
      const inferredMime =
        file.type ||
        (file.name.toLowerCase().endsWith('.mp3')
          ? 'audio/mpeg'
          : file.name.toLowerCase().endsWith('.wav')
          ? 'audio/wav'
          : file.name.toLowerCase().endsWith('.m4a')
          ? 'audio/mp4'
          : file.name.toLowerCase().endsWith('.mp4')
          ? 'video/mp4'
          : file.name.toLowerCase().endsWith('.webm')
          ? kindOverride === 'video'
            ? 'video/webm'
            : 'audio/webm'
          : 'application/octet-stream');
      const resolvedKind: AttachedMediaItem['kind'] =
        kindOverride ||
        (inferredMime.startsWith('image/')
          ? 'image'
          : inferredMime.startsWith('video/')
          ? 'video'
          : inferredMime.startsWith('audio/')
          ? 'audio'
          : 'file');
      resolve({
        kind: resolvedKind,
        name: file.name,
        mimeType: inferredMime,
        base64,
        dataUrl,
      });
    };
    reader.onerror = () => reject(new Error(`Unable to read "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

function triggerDownload(href: string, filename: string): void {
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

function extensionForMime(mimeType: string, fallback = 'bin'): string {
  const lower = (mimeType || '').toLowerCase();
  if (lower.includes('png')) return 'png';
  if (lower.includes('jpeg') || lower.includes('jpg')) return 'jpg';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('svg')) return 'svg';
  if (lower.includes('mp4')) return 'mp4';
  if (lower.includes('webm')) return 'webm';
  if (lower.includes('mpeg') || lower.includes('mp3')) return 'mp3';
  if (lower.includes('wav')) return 'wav';
  return fallback;
}

function formatTranscriptTime(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function normalizeImageMime(mime: string): 'image/jpeg' | 'image/png' | 'image/webp' {
  const lower = (mime || '').toLowerCase();
  if (lower.includes('png')) return 'image/png';
  if (lower.includes('webp')) return 'image/webp';
  return 'image/jpeg';
}

function friendlyEngineLabel(providerId?: string): string {
  if (!providerId) return '';
  return formatRavionProviderLabel(providerId);
}

export const ChatWorkspace: React.FC<ChatWorkspaceProps> = ({
  isOpen = true,
  embedded = false,
  externalSessionId,
  onSessionChange,
  sharedTurns,
  onSharedTurnsChange,
  externalStreamingDelta = '',
  isExternalStreaming = false,
  liveVoice,
  onTogglePersona,
  onHistoryMutated,
  onClose,
  initialPrompt,
  onInitialPromptConsumed,
  selectedProvider,
  onSelectProvider,
  geminiConfigured,
  localStatus = 'LOCAL_RUNTIME_UNAVAILABLE',
  user,
  onOpenLocalModal,
  onOpenMediaModal,
  onOpenNotesModal,
  onOpenAutomations,
  onOpenUpgradeModal,
  onSwitchToDashboard,
}) => {
  const { syncMediaAssetMetadata, deleteConversationThread } = useFirebase();
  const handleClose = onClose || onSwitchToDashboard;
  const dialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: isOpen !== false && !embedded,
    onClose: handleClose,
  });

  const deletedSessionIdsRef = useRef<Set<string>>(readDeletedSessionTombstones(user?.id));
  useEffect(() => {
    deletedSessionIdsRef.current = readDeletedSessionTombstones(user?.id);
  }, [user?.id]);

  const [currentSessionId, setCurrentSessionId] = useState<string>(() => {
    const ext = externalSessionId?.trim();
    if (ext && !isSessionTombstoned(user?.id, ext)) return ext;
    return (
      readChatUrlSessionParam(user?.id) ||
      readStoredActiveSessionId(user?.id) ||
      createFreshSessionId()
    );
  });
  const currentSessionIdRef = useRef<string>(currentSessionId);
  currentSessionIdRef.current = currentSessionId;
  const sessionLoadSeqRef = useRef<number>(0);
  const listLoadSeqRef = useRef<number>(0);
  const savedSessionsRef = useRef<SavedSessionSummary[]>([]);

  useEffect(() => {
    const ext = externalSessionId?.trim();
    if (!ext || ext === currentSessionId) return;
    if (deletedSessionIdsRef.current.has(ext) || isSessionTombstoned(user?.id, ext)) {
      clearChatUrlParams();
      return;
    }
    currentSessionIdRef.current = ext;
    setCurrentSessionId(ext);
  }, [externalSessionId, currentSessionId, user?.id]);

  const onSessionChangeRef = useRef(onSessionChange);
  onSessionChangeRef.current = onSessionChange;
  useEffect(() => {
    if (
      deletedSessionIdsRef.current.has(currentSessionId) ||
      isSessionTombstoned(user?.id, currentSessionId)
    ) {
      return;
    }
    writeStoredActiveSessionId(user?.id, currentSessionId);
    onSessionChangeRef.current?.(currentSessionId);
  }, [currentSessionId, user?.id]);

  const [savedSessions, setSavedSessions] = useState<SavedSessionSummary[]>([]);
  savedSessionsRef.current = savedSessions;
  const [drawerSearchQuery, setDrawerSearchQuery] = useState('');
  const [drawerSearchResults, setDrawerSearchResults] = useState<MemorySearchResult[]>([]);
  const [isSearchingDrawer, setIsSearchingDrawer] = useState(false);
  const [openThreadMenuId, setOpenThreadMenuId] = useState<string | null>(null);
  const [renamingSessionId, setRenamingSessionId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeleteSessionId, setConfirmDeleteSessionId] = useState<string | null>(null);
  const [threadActionBusyId, setThreadActionBusyId] = useState<string | null>(null);
  const [threadActionError, setThreadActionError] = useState<string | null>(null);

  const sortedSessions = useMemo(
    () => sortThreadsByPinAndRecency(savedSessions),
    [savedSessions]
  );

  const filteredDrawerThreads = useMemo(
    () => filterThreadsLocally(savedSessions, drawerSearchQuery),
    [savedSessions, drawerSearchQuery]
  );

  const pinnedThreads = useMemo(
    () => sortedSessions.filter((s) => Boolean(s.isPinned)),
    [sortedSessions]
  );
  const recentThreads = useMemo(
    () => sortedSessions.filter((s) => !s.isPinned),
    [sortedSessions]
  );

  // Desktop drawer defaults open (collapsible); mobile uses slide-over drawer
  const [isDesktopDrawerOpen, setIsDesktopDrawerOpen] = useState(true);
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState(false);

  const [localConversationTurns, setLocalConversationTurns] = useState<ConversationTurn[]>([]);
  const conversationTurns = sharedTurns !== undefined ? sharedTurns : localConversationTurns;
  const setConversationTurns: React.Dispatch<React.SetStateAction<ConversationTurn[]>> = useCallback(
    (updater) => {
      if (onSharedTurnsChange) {
        onSharedTurnsChange(updater);
      } else {
        setLocalConversationTurns(updater);
      }
    },
    [onSharedTurnsChange]
  );

  const [inputPrompt, setInputPrompt] = useState<string>('');
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [activeToolProgressLabel, setActiveToolProgressLabel] = useState<string | null>(null);
  const [activeStreamingDelta, setActiveStreamingDelta] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedTurnId, setCopiedTurnId] = useState<string | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState<boolean>(false);
  const [isDictating, setIsDictating] = useState<boolean>(false);
  const [lastSubmittedPrompt, setLastSubmittedPrompt] = useState<string>('');
  const [activePersona, setActivePersona] = useState<VionPersona>(
    user?.companionPreferences?.persona || vionEngine.getPersona()
  );

  // Gemini-style `+` menu, active tool chip, attachments, camera & recorder state
  const { isOnline } = usePWAInstall();
  const [isPlusMenuOpen, setIsPlusMenuOpen] = useState(false);
  const [activeTool, setActiveTool] = useState<ChatToolMode>('auto');
  const [selectedAspectRatio, setSelectedAspectRatio] = useState<'1:1' | '16:9' | '9:16'>('1:1');
  const [attachedMedia, setAttachedMedia] = useState<AttachedMediaItem | null>(null);
  const [freeQuota, setFreeQuota] = useState<FreeMediaQuotaSummary | null>(null);
  const [vaultPickerImages, setVaultPickerImages] = useState<MediaAsset[]>([]);
  const [showVaultPicker, setShowVaultPicker] = useState(false);
  const [vaultSavedAssetIds, setVaultSavedAssetIds] = useState<Record<string, boolean>>({});
  const [savingVaultTurnId, setSavingVaultTurnId] = useState<string | null>(null);
  const [runningAutomationIds, setRunningAutomationIds] = useState<Record<string, boolean>>({});
  const [automationRunResults, setAutomationRunResults] = useState<
    Record<string, { ok: boolean; text: string }>
  >({});
  const [pendingVoiceAction, setPendingVoiceAction] = useState<VoicePendingActionPlan | null>(null);
  const [voiceConfirmDraft, setVoiceConfirmDraft] = useState<string>('');
  const isVoiceInputRef = useRef<boolean>(false);
  const latestDictationTextRef = useRef<string>('');

  // Inline Camera Capture
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const cameraVideoRef = useRef<HTMLVideoElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);

  // Inline Voice / Audio Recorder (for transcription or voice file attachment)
  const [isRecordingClip, setIsRecordingClip] = useState(false);
  const [recordingClipSeconds, setRecordingClipSeconds] = useState(0);
  const clipRecorderRef = useRef<MediaRecorder | null>(null);
  const clipStreamRef = useRef<MediaStream | null>(null);
  const clipChunksRef = useRef<Blob[]>([]);
  const clipTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const chatScrollContainerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const plusMenuRef = useRef<HTMLDivElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const dictationRecRef = useRef<any>(null);
  const consumedInitialPromptRef = useRef<string | null>(null);

  useEffect(() => {
    if (user?.companionPreferences?.persona) {
      setActivePersona(user.companionPreferences.persona);
    }
    return vionEngine.subscribe((_s, _m, nextPersona) => setActivePersona(nextPersona));
  }, [user?.companionPreferences?.persona]);

  const userDisplayName = user?.displayName || 'You';
  const companionName = resolveCompanionDisplayName(
    activePersona,
    user?.companionPreferences?.companionName || vionEngine.getCompanionName()
  );

  const identity: ScopedMemoryIdentity = useMemo(
    () => ({
      tenantId: 'default_tenant',
      userId: user?.id || 'unauthenticated',
      workspaceId: 'ravion_main',
      sessionId: currentSessionId,
    }),
    [user?.id, currentSessionId]
  );

  const activeExecutionMode: ExecutionMode =
    selectedProvider === 'ollama'
      ? 'LOCAL_MODEL'
      : selectedProvider === 'gemini'
      ? 'REMOTE_CLOUD'
      : 'SIMULATED_MOCK';

  // Close `+` popover on outside click
  useEffect(() => {
    if (!isPlusMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (plusMenuRef.current && !plusMenuRef.current.contains(e.target as Node)) {
        setIsPlusMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [isPlusMenuOpen]);

  const stopCameraCapture = useCallback(() => {
    if (cameraStreamRef.current) {
      cameraStreamRef.current.getTracks().forEach((t) => t.stop());
      cameraStreamRef.current = null;
    }
    setIsCameraOpen(false);
  }, []);

  const stopAudioClipRecorderCleanup = useCallback(() => {
    if (clipTimerRef.current) {
      clearInterval(clipTimerRef.current);
      clipTimerRef.current = null;
    }
    if (clipRecorderRef.current && clipRecorderRef.current.state !== 'inactive') {
      try {
        clipRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    if (clipStreamRef.current) {
      clipStreamRef.current.getTracks().forEach((t) => t.stop());
      clipStreamRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      stopCameraCapture();
      stopAudioClipRecorderCleanup();
      if (dictationRecRef.current) {
        try {
          dictationRecRef.current.abort();
        } catch {}
      }
    };
  }, [stopCameraCapture, stopAudioClipRecorderCleanup]);

  // Load saved sessions & free quota (guarded against stale responses & deleted tombstones)
  const loadSessionsList = useCallback(async () => {
    if (!user?.id || !authProvider.getCurrentSession()) return;
    const reqSeq = ++listLoadSeqRef.current;
    try {
      const list = await intelligenceClient.listSessions({
        tenantId: identity.tenantId,
        userId: identity.userId,
        workspaceId: identity.workspaceId,
      });
      if (reqSeq !== listLoadSeqRef.current) return;

      const tombstones = readDeletedSessionTombstones(user.id);
      for (const id of deletedSessionIdsRef.current) tombstones.add(id);
      const filtered = filterOutDeletedSessions(list || [], tombstones);

      if (filtered.length > 0) {
        setSavedSessions(filtered);
        if (tombstones.has(currentSessionIdRef.current)) {
          const fallbackId = filtered[0].sessionId;
          currentSessionIdRef.current = fallbackId;
          setCurrentSessionId(fallbackId);
          writeStoredActiveSessionId(user.id, fallbackId);
          onSessionChangeRef.current?.(fallbackId);
        }
      } else {
        setSavedSessions([]);
        if (tombstones.has(currentSessionIdRef.current)) {
          const freshId = createFreshSessionId();
          currentSessionIdRef.current = freshId;
          setCurrentSessionId(freshId);
          setConversationTurns([]);
          writeStoredActiveSessionId(user.id, freshId);
          onSessionChangeRef.current?.(freshId);
        }
      }
    } catch {
      // ignore
    }
  }, [user?.id, identity.tenantId, identity.userId, identity.workspaceId, setConversationTurns]);

  const refreshFreeQuota = useCallback(async () => {
    if (!authProvider.getCurrentSession()) return;
    const quota = await capabilityClient.getFreeMediaQuota();
    if (quota) setFreeQuota(quota);
  }, []);

  useEffect(() => {
    if (!user?.id || !authProvider.getCurrentSession()) return;
    void loadSessionsList();
    void refreshFreeQuota();
  }, [user?.id, loadSessionsList, refreshFreeQuota]);

  // Debounced full-text memory search in drawer
  useEffect(() => {
    const q = drawerSearchQuery.trim();
    if (!q || !user?.id || !authProvider.getCurrentSession()) {
      setDrawerSearchResults([]);
      setIsSearchingDrawer(false);
      return;
    }
    setIsSearchingDrawer(true);
    const timer = setTimeout(() => {
      void intelligenceClient
        .searchMemory(identity, q, 20)
        .then((res) => {
          const tombstones = readDeletedSessionTombstones(user.id);
          for (const id of deletedSessionIdsRef.current) tombstones.add(id);
          setDrawerSearchResults((res || []).filter((item) => !tombstones.has(item.sessionId)));
        })
        .catch(() => setDrawerSearchResults([]))
        .finally(() => setIsSearchingDrawer(false));
    }, 220);
    return () => clearTimeout(timer);
  }, [drawerSearchQuery, user?.id, identity]);

  // Load session turns (guarded against deleted IDs & stale in-flight fetches)
  const loadSessionTurns = useCallback(
    async (sessionId: string) => {
      if (!user?.id || !authProvider.getCurrentSession()) return;
      if (deletedSessionIdsRef.current.has(sessionId) || isSessionTombstoned(user.id, sessionId)) {
        setConversationTurns([]);
        return;
      }
      const reqSeq = ++sessionLoadSeqRef.current;
      setErrorMessage(null);
      setActiveStreamingDelta('');
      setActiveToolProgressLabel(null);

      try {
        const turns = await intelligenceClient.getSessionHistory({
          ...identity,
          sessionId,
        });
        if (reqSeq !== sessionLoadSeqRef.current) return;
        if (
          deletedSessionIdsRef.current.has(sessionId) ||
          isSessionTombstoned(user.id, sessionId) ||
          currentSessionIdRef.current !== sessionId
        ) {
          return;
        }
        if (turns && turns.length > 0) {
          setConversationTurns(turns);
        } else if (!onSharedTurnsChange) {
          setConversationTurns([
            {
              id: `init_${sessionId}`,
              role: 'assistant',
              content: `${getLocalTimeGreeting()}, ${userDisplayName}. I'm ${companionName} — ask anything, search the web, or create images, videos, and music right here.`,
              timestamp: Date.now(),
            },
          ]);
        }
      } catch (err) {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setErrorMessage('Could not refresh conversation history right now.');
        }
      }
    },
    [user?.id, identity, onSharedTurnsChange, userDisplayName, companionName, setConversationTurns]
  );

  const loadedSessionRef = useRef<string | null>(null);
  useEffect(() => {
    if (!user?.id || !authProvider.getCurrentSession()) return;
    if (
      deletedSessionIdsRef.current.has(currentSessionId) ||
      isSessionTombstoned(user.id, currentSessionId)
    ) {
      return;
    }
    if (
      onSharedTurnsChange &&
      sharedTurns &&
      sharedTurns.length > 0 &&
      (loadedSessionRef.current === null || loadedSessionRef.current === currentSessionId)
    ) {
      loadedSessionRef.current = currentSessionId;
      return;
    }
    loadedSessionRef.current = currentSessionId;
    void loadSessionTurns(currentSessionId);
  }, [currentSessionId, user?.id, onSharedTurnsChange, loadSessionTurns]);

  // Handle initialPrompt handoff from Dashboard Ask bar
  useEffect(() => {
    const trimmed = initialPrompt?.trim();
    if (!trimmed || consumedInitialPromptRef.current === trimmed) return;
    consumedInitialPromptRef.current = trimmed;
    const timer = setTimeout(() => {
      void handleSendMessage(trimmed);
      onInitialPromptConsumed?.();
    }, 120);
    return () => clearTimeout(timer);
  }, [initialPrompt]);

  // Auto-scroll
  useEffect(() => {
    if (!showScrollBottom) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [
    conversationTurns,
    activeStreamingDelta,
    externalStreamingDelta,
    activeToolProgressLabel,
    liveVoice?.liveUserTranscript,
    liveVoice?.liveAssistantTranscript,
    showScrollBottom,
  ]);

  const handleScroll = () => {
    if (!chatScrollContainerRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = chatScrollContainerRef.current;
    setShowScrollBottom(scrollHeight - scrollTop - clientHeight > 120);
  };

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    setShowScrollBottom(false);
  };

  const handleNewChat = () => {
    intelligenceClient.cancelActiveStream();
    setIsProcessing(false);
    setActiveStreamingDelta('');
    setActiveToolProgressLabel(null);
    setErrorMessage(null);

    const newSessionId = `session_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    setCurrentSessionId(newSessionId);
    setConversationTurns([]);
    setIsMobileDrawerOpen(false);
    setSavedSessions((prev) => [
      {
        sessionId: newSessionId,
        workspaceId: 'ravion_main',
        createdAt: Date.now(),
        lastActiveAt: Date.now(),
        initialPrompt: 'New conversation',
      },
      ...prev,
    ]);
    setTimeout(() => textareaRef.current?.focus(), 80);
  };

  const handleSelectSession = (sessionId: string) => {
    if (sessionId === currentSessionId) {
      setIsMobileDrawerOpen(false);
      return;
    }
    intelligenceClient.cancelActiveStream();
    setIsProcessing(false);
    setActiveStreamingDelta('');
    setActiveToolProgressLabel(null);
    setErrorMessage(null);
    setCurrentSessionId(sessionId);
    setIsMobileDrawerOpen(false);
  };

  const handleTogglePinSession = async (session: SavedSessionSummary, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setOpenThreadMenuId(null);
    if (!isOnline) {
      setThreadActionError('You are offline. Reconnect to pin or unpin conversations.');
      return;
    }
    const nextPinned = !session.isPinned;
    setThreadActionBusyId(session.sessionId);
    setThreadActionError(null);
    const res = await intelligenceClient.updateSessionMetadata(
      { ...identity, sessionId: session.sessionId },
      { isPinned: nextPinned }
    );
    setThreadActionBusyId(null);
    if (res.ok && res.session) {
      setSavedSessions((prev) =>
        sortThreadsByPinAndRecency(
          prev.map((item) => (item.sessionId === session.sessionId ? { ...item, ...res.session } : item))
        )
      );
      onHistoryMutated?.();
    } else if (!res.ok) {
      setThreadActionError(res.error || 'Could not update pin state.');
    }
  };

  const handleStartRenameSession = (session: SavedSessionSummary, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setOpenThreadMenuId(null);
    setConfirmDeleteSessionId(null);
    setThreadActionError(null);
    setRenamingSessionId(session.sessionId);
    setRenameDraft(session.title || session.initialPrompt || '');
  };

  const handleSaveRenameSession = async (sessionId: string) => {
    if (!isOnline) {
      setThreadActionError('You are offline. Reconnect to rename conversations.');
      return;
    }
    const normalized = normalizeThreadTitle(renameDraft);
    setThreadActionBusyId(sessionId);
    setThreadActionError(null);
    const res = await intelligenceClient.updateSessionMetadata(
      { ...identity, sessionId },
      { title: normalized || null }
    );
    setThreadActionBusyId(null);
    if (res.ok && res.session) {
      setSavedSessions((prev) =>
        sortThreadsByPinAndRecency(
          prev.map((item) => (item.sessionId === sessionId ? { ...item, ...res.session } : item))
        )
      );
      setRenamingSessionId(null);
      setRenameDraft('');
      onHistoryMutated?.();
    } else if (!res.ok) {
      setThreadActionError(res.error || 'Could not rename conversation.');
    }
  };

  const handleRequestDeleteSession = (sessionId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setOpenThreadMenuId(null);
    setRenamingSessionId(null);
    setThreadActionError(null);
    setConfirmDeleteSessionId(sessionId);
  };

  const handleDeleteSession = async (sessionId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!isOnline) {
      setThreadActionError('You are offline. Reconnect to delete conversations.');
      return;
    }
    const wasActive = sessionId === currentSessionIdRef.current;

    // Immediately invalidate in-flight fetches and cancel any stream on the target thread
    sessionLoadSeqRef.current += 1;
    listLoadSeqRef.current += 1;
    if (wasActive) {
      intelligenceClient.cancelActiveStream();
    }

    // Record persistent tombstone synchronously so stale sync/reload cannot reopen it
    deletedSessionIdsRef.current.add(sessionId);
    recordDeletedSessionTombstone(user?.id, sessionId);
    clearChatUrlParams();

    setThreadActionBusyId(sessionId);
    setThreadActionError(null);
    const ok = await intelligenceClient.clearSessionHistory({
      ...identity,
      sessionId,
    });
    setThreadActionBusyId(null);
    setConfirmDeleteSessionId(null);
    if (!ok) {
      deletedSessionIdsRef.current.delete(sessionId);
      removeDeletedSessionTombstone(user?.id, sessionId);
      setThreadActionError('Could not delete conversation right now.');
      return;
    }

    // Remove cloud copy in parallel so Firestore fallback can never resurrect the thread
    void deleteConversationThread(sessionId);

    const remaining = savedSessionsRef.current.filter(
      (s) => s.sessionId !== sessionId && !deletedSessionIdsRef.current.has(s.sessionId)
    );
    savedSessionsRef.current = remaining;
    setSavedSessions(remaining);
    setDrawerSearchResults((prev) => prev.filter((item) => item.sessionId !== sessionId));

    if (wasActive) {
      const nextSessionId = resolveNextSessionAfterDelete(
        remaining,
        sessionId,
        deletedSessionIdsRef.current
      );
      currentSessionIdRef.current = nextSessionId;
      loadedSessionRef.current = remaining.length === 0 ? nextSessionId : null;
      setIsProcessing(false);
      setActiveStreamingDelta('');
      setActiveToolProgressLabel(null);
      setErrorMessage(null);
      setConversationTurns([]);
      setCurrentSessionId(nextSessionId);
      writeStoredActiveSessionId(user?.id, nextSessionId);
      onSessionChangeRef.current?.(nextSessionId);
    }

    onHistoryMutated?.();
  };

  const handleClearCurrentSession = async () => {
    const targetSessionId = currentSessionIdRef.current;
    sessionLoadSeqRef.current += 1;
    listLoadSeqRef.current += 1;
    intelligenceClient.cancelActiveStream();
    setIsProcessing(false);
    setActiveStreamingDelta('');
    setActiveToolProgressLabel(null);
    setErrorMessage(null);

    const success = await intelligenceClient.clearSessionHistory({
      ...identity,
      sessionId: targetSessionId,
    });
    if (success) {
      deletedSessionIdsRef.current.add(targetSessionId);
      recordDeletedSessionTombstone(user?.id, targetSessionId);
      clearChatUrlParams();
      void deleteConversationThread(targetSessionId);

      const remaining = savedSessionsRef.current.filter(
        (s) => s.sessionId !== targetSessionId && !deletedSessionIdsRef.current.has(s.sessionId)
      );
      savedSessionsRef.current = remaining;
      setSavedSessions(remaining);
      setDrawerSearchResults((prev) => prev.filter((item) => item.sessionId !== targetSessionId));

      const nextSessionId = createFreshSessionId();
      currentSessionIdRef.current = nextSessionId;
      loadedSessionRef.current = nextSessionId;
      setCurrentSessionId(nextSessionId);
      writeStoredActiveSessionId(user?.id, nextSessionId);
      onSessionChangeRef.current?.(nextSessionId);
      setConversationTurns([
        {
          id: `init_${Date.now()}`,
          role: 'assistant',
          content: `Conversation cleared. What would you like to work on next, ${userDisplayName}?`,
          timestamp: Date.now(),
        },
      ]);
      onHistoryMutated?.();
    }
  };

  // Attach file handlers
  const handleFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>,
    kindOverride?: AttachedMediaItem['kind']
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setIsPlusMenuOpen(false);
    setErrorMessage(null);
    try {
      const item = await readFileAsAttachment(file, kindOverride);
      setAttachedMedia(item);
      if (item.kind === 'audio' && activeTool === 'auto') {
        setActiveTool('audio_transcribe');
      }
      textareaRef.current?.focus();
    } catch (err) {
      setErrorMessage((err as Error).message);
    }
  };

  // Open camera snapshot capture
  const handleOpenCamera = async () => {
    setIsPlusMenuOpen(false);
    setCameraError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      cameraStreamRef.current = stream;
      setIsCameraOpen(true);
      setTimeout(() => {
        if (cameraVideoRef.current) {
          cameraVideoRef.current.srcObject = stream;
          void cameraVideoRef.current.play().catch(() => {});
        }
      }, 60);
    } catch (err) {
      setCameraError(
        err instanceof Error
          ? `Camera unavailable: ${err.message}`
          : 'Camera permission was denied or unavailable.'
      );
      setIsCameraOpen(true);
    }
  };

  const handleSnapCameraPhoto = () => {
    const video = cameraVideoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
    const commaIdx = dataUrl.indexOf(',');
    const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
    setAttachedMedia({
      kind: 'image',
      name: `camera-${Date.now()}.jpg`,
      mimeType: 'image/jpeg',
      base64,
      dataUrl,
    });
    stopCameraCapture();
    textareaRef.current?.focus();
  };

  // Record audio clip for transcription or attachment
  const handleToggleAudioClipRecord = async () => {
    setIsPlusMenuOpen(false);
    if (isRecordingClip) {
      if (clipRecorderRef.current && clipRecorderRef.current.state !== 'inactive') {
        clipRecorderRef.current.stop();
      }
      setIsRecordingClip(false);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      clipStreamRef.current = stream;
      clipChunksRef.current = [];
      const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/mp4';
      const recorder = new MediaRecorder(stream, { mimeType });
      clipRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          clipChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const blob = new Blob(clipChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = typeof reader.result === 'string' ? reader.result : '';
          const commaIdx = dataUrl.indexOf(',');
          const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
          setAttachedMedia({
            kind: 'audio',
            name: `voice-clip-${Date.now()}.${mimeType.includes('mp4') ? 'm4a' : 'webm'}`,
            mimeType: recorder.mimeType || 'audio/webm',
            base64,
            dataUrl,
          });
          setActiveTool('audio_transcribe');
        };
        reader.readAsDataURL(blob);
        stopAudioClipRecorderCleanup();
      };

      recorder.start();
      setRecordingClipSeconds(0);
      setIsRecordingClip(true);
      clipTimerRef.current = setInterval(() => {
        setRecordingClipSeconds((s) => s + 1);
      }, 1000);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? `Microphone error: ${err.message}` : 'Could not access microphone.'
      );
    }
  };

  // Pick from Media Vault inline
  const handleOpenInlineVaultPicker = async () => {
    setIsPlusMenuOpen(false);
    setShowVaultPicker((v) => !v);
    const images = await capabilityClient.getMediaAssets(identity, 'IMAGE');
    setVaultPickerImages(images);
  };

  const handleSelectVaultImage = (asset: MediaAsset) => {
    const commaIdx = asset.storageLocation.indexOf(',');
    const base64 =
      asset.storageLocation.startsWith('data:') && commaIdx >= 0
        ? asset.storageLocation.slice(commaIdx + 1)
        : '';
    setAttachedMedia({
      kind: 'image',
      name: asset.title || 'Vault Image',
      mimeType: asset.mimeType || 'image/png',
      base64,
      dataUrl: asset.storageLocation,
      assetId: asset.assetId,
    });
    setShowVaultPicker(false);
    textareaRef.current?.focus();
  };

  // Composer inline Live Voice toggle
  const handleComposerMicClick = () => {
    if (liveVoice) {
      liveVoice.toggleVoiceSession();
      return;
    }
    if (isDictating) {
      try {
        dictationRecRef.current?.stop();
      } catch {}
      setIsDictating(false);
      vionEngine.onVoiceListeningEnd();
      return;
    }
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (SpeechRecognition) {
      try {
        latestDictationTextRef.current = '';
        const recog = new SpeechRecognition();
        recog.continuous = false;
        recog.interimResults = true;
        recog.lang = 'en-US';
        recog.onstart = () => {
          setIsDictating(true);
          setPendingVoiceAction(null);
          vionEngine.onVoiceListening();
        };
        recog.onresult = (e: any) => {
          let text = '';
          for (let i = 0; i < e.results.length; i++) {
            text += e.results[i][0].transcript;
          }
          latestDictationTextRef.current = text;
          isVoiceInputRef.current = Boolean(text.trim());
          setInputPrompt(text);
        };
        recog.onerror = () => {
          setIsDictating(false);
          vionEngine.onVoiceListeningEnd();
        };
        recog.onend = () => {
          setIsDictating(false);
          vionEngine.onVoiceListeningEnd();
          const spoken = latestDictationTextRef.current.trim();
          if (!spoken) return;
          const lastAssistant = [...conversationTurns]
            .reverse()
            .find((t) => t.role === 'assistant')?.content;
          const plan = classifyVoiceActionForConfirmation({
            prompt: spoken,
            selectedTool: activeTool,
            aspectRatioOverride: activeTool !== 'auto' ? selectedAspectRatio : undefined,
            hasImageAttachment: attachedMedia?.kind === 'image',
            hasAudioAttachment: attachedMedia?.kind === 'audio',
            hasVideoAttachment: attachedMedia?.kind === 'video',
            previousAssistantText: lastAssistant,
            timezone: (() => {
              try {
                return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
              } catch {
                return 'UTC';
              }
            })(),
          });
          if (plan) {
            setPendingVoiceAction(plan);
            setVoiceConfirmDraft(plan.prompt);
          }
        };
        dictationRecRef.current = recog;
        recog.start();
      } catch {
        setIsDictating(false);
      }
    }
  };

  // Find latest image in conversation turns when user asks to edit or animate a prior image
  const findRecentConversationImage = useCallback((): {
    assetId?: string;
    dataUrl: string;
    mimeType: string;
    base64: string;
  } | null => {
    for (let i = conversationTurns.length - 1; i >= 0; i--) {
      const turn = conversationTurns[i];
      const metaAsset = turn.metadata?.asset;
      if (metaAsset && metaAsset.type === 'IMAGE' && metaAsset.storageLocation) {
        const commaIdx = metaAsset.storageLocation.indexOf(',');
        const base64 =
          metaAsset.storageLocation.startsWith('data:') && commaIdx >= 0
            ? metaAsset.storageLocation.slice(commaIdx + 1)
            : '';
        return {
          assetId: metaAsset.assetId,
          dataUrl: metaAsset.storageLocation,
          mimeType: metaAsset.mimeType || 'image/png',
          base64,
        };
      }
      const att = turn.metadata?.attachment;
      if (att && att.kind === 'image' && att.previewUrl) {
        const commaIdx = att.previewUrl.indexOf(',');
        const base64 =
          att.previewUrl.startsWith('data:') && commaIdx >= 0
            ? att.previewUrl.slice(commaIdx + 1)
            : '';
        return {
          dataUrl: att.previewUrl,
          mimeType: att.mimeType || 'image/png',
          base64,
        };
      }
    }
    return null;
  }, [conversationTurns]);

  // Helper to persist a rich turn cleanly in UI + SQLite
  const appendRichTurnPair = async (
    userContent: string,
    userAttachmentMeta: TurnRichMetadata | undefined,
    assistantTurnData: Omit<ConversationTurn, 'id' | 'timestamp'>
  ) => {
    const tempUserId = `usr_${Date.now()}_${Math.random().toString(36).substring(2, 5)}`;
    const tempAsstId = `asst_${Date.now() + 1}_${Math.random().toString(36).substring(2, 5)}`;

    const optimisticUser: ConversationTurn = {
      id: tempUserId,
      role: 'user',
      content: userContent,
      timestamp: Date.now(),
      metadata: userAttachmentMeta,
    };
    const optimisticAsst: ConversationTurn = {
      id: tempAsstId,
      timestamp: Date.now() + 1,
      ...assistantTurnData,
    };

    setConversationTurns((prev) => [...prev, optimisticUser, optimisticAsst]);

    if (authProvider.getCurrentSession()) {
      if (
        deletedSessionIdsRef.current.has(identity.sessionId) ||
        isSessionTombstoned(user?.id, identity.sessionId)
      ) {
        return;
      }
      await intelligenceClient.appendSessionTurn(identity, {
        role: 'user',
        content: userContent,
        metadata: userAttachmentMeta,
      });
      if (
        deletedSessionIdsRef.current.has(identity.sessionId) ||
        isSessionTombstoned(user?.id, identity.sessionId)
      ) {
        return;
      }
      await intelligenceClient.appendSessionTurn(identity, assistantTurnData);
      void loadSessionsList();
      onHistoryMutated?.();
    }
  };

  // Poll async capability job + handle browser Canvas WebM fallback inline
  const awaitAsyncJobInChat = async (
    initialJob: AsyncJob<MediaAsset>,
    onProgress: (label: string) => void
  ): Promise<AsyncJob<MediaAsset>> => {
    let job = initialJob;
    const deadline = Date.now() + 120_000;

    while (
      Date.now() < deadline &&
      (job.status === 'QUEUED' || job.status === 'PROCESSING') &&
      !job.requiresClientRender
    ) {
      onProgress(job.currentStage || `Processing (${job.progressPercent}%)...`);
      await new Promise((r) => setTimeout(r, 1200));
      const latest = await capabilityClient.getJob(job.jobId);
      if (!latest) break;
      job = latest;
    }

    if (
      (job.status === 'CLIENT_RENDER_REQUIRED' || job.requiresClientRender) &&
      job.clientRenderRecipe
    ) {
      onProgress('Rendering playable WebM video in browser...');
      const rendered = await renderRecipeToWebmInBrowser(job.clientRenderRecipe, (pct) => {
        onProgress(`Rendering motion frames (${pct}%)...`);
      });
      const attached = await capabilityClient.completeClientRenderJob(job.jobId, {
        videoDataUrl: rendered.dataUrl,
        mimeType: rendered.mimeType,
        durationSeconds: rendered.durationSeconds,
        fileSizeBytes: rendered.fileSizeBytes,
      });
      if (attached.success && attached.job) {
        return attached.job;
      }
      throw new Error(attached.error || 'Could not finalize browser-rendered WebM video.');
    }

    return job;
  };

  const handleSaveAssetToVault = async (asset: MediaAsset, turnId: string) => {
    setSavingVaultTurnId(turnId);
    const res = await capabilityClient.saveMediaAsset(asset, identity);
    setSavingVaultTurnId(null);
    if (res.success && res.asset) {
      setVaultSavedAssetIds((prev) => ({ ...prev, [asset.assetId]: true }));
      void syncMediaAssetMetadata(res.asset);
    } else {
      setErrorMessage(res.error || 'Could not save asset to Media Vault.');
    }
  };

  const handleSaveTranscriptToVault = async (
    transcript: NonNullable<TurnRichMetadata['transcript']>,
    turnId: string
  ) => {
    const formatted =
      transcript.segments && transcript.segments.length > 0
        ? transcript.segments
            .map((s) => `[${formatTranscriptTime(s.startMs)}] ${s.text}`)
            .join('\n')
        : transcript.text;
    const utf8Bytes = new TextEncoder().encode(formatted);
    let binary = '';
    for (let i = 0; i < utf8Bytes.length; i++) {
      binary += String.fromCharCode(utf8Bytes[i]);
    }
    const dataUrl = `data:text/plain;base64,${btoa(binary)}`;
    const asset: MediaAsset = {
      assetId: `ast_trsc_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      ownerId: identity.userId,
      workspaceId: identity.workspaceId,
      tenantId: identity.tenantId,
      type: 'TRANSCRIPT',
      title: `Transcript · ${transcript.transcriptId}`,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      providerId: transcript.providerId || 'gemini',
      modelOrService: transcript.modelUsed || 'audio-transcription',
      status: 'READY',
      storageLocation: dataUrl,
      mimeType: 'text/plain',
      durationSeconds: transcript.durationSeconds,
      permissions: 'READ_WRITE',
      metadata: {
        text: transcript.text,
        segments: transcript.segments,
        language: transcript.detectedLanguage,
      },
      isSimulated: false,
    };
    await handleSaveAssetToVault(asset, turnId);
  };

  // Unified Submit Handler (Chat + Auto/Explicit Multimodal Execution)
  const handleSendMessage = async (
    promptToSend?: string,
    options?: { bypassVoiceConfirm?: boolean }
  ) => {
    const rawText = (promptToSend ?? inputPrompt).trim();
    const currentAttachment = attachedMedia;
    const toolAtSubmit = activeTool;

    if ((!rawText && !currentAttachment) || isProcessing) return;

    // Protect dictated voice commands against misheard accidental saves, schedules, or quota spend.
    // Explicit typed commands (promptToSend === undefined & !isVoiceInputRef.current) dispatch immediately.
    if (
      promptToSend === undefined &&
      isVoiceInputRef.current &&
      !options?.bypassVoiceConfirm
    ) {
      const lastAssistant = [...conversationTurns]
        .reverse()
        .find((t) => t.role === 'assistant')?.content;
      const plan = classifyVoiceActionForConfirmation({
        prompt: rawText,
        selectedTool: toolAtSubmit,
        aspectRatioOverride: toolAtSubmit !== 'auto' ? selectedAspectRatio : undefined,
        hasImageAttachment: currentAttachment?.kind === 'image',
        hasAudioAttachment: currentAttachment?.kind === 'audio',
        hasVideoAttachment: currentAttachment?.kind === 'video',
        previousAssistantText: lastAssistant,
        timezone: (() => {
          try {
            return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
          } catch {
            return 'UTC';
          }
        })(),
      });
      if (plan) {
        setPendingVoiceAction(plan);
        setVoiceConfirmDraft(plan.prompt);
        return;
      }
    }

    isVoiceInputRef.current = false;
    latestDictationTextRef.current = '';
    setPendingVoiceAction(null);
    setVoiceConfirmDraft('');

    const effectivePrompt =
      rawText ||
      (currentAttachment?.kind === 'audio'
        ? 'Transcribe this audio'
        : currentAttachment?.kind === 'image' && toolAtSubmit === 'image_edit'
        ? 'Enhance lighting and clarity'
        : currentAttachment?.kind === 'image' && toolAtSubmit === 'image_animate'
        ? 'Gentle cinematic camera motion'
        : currentAttachment?.kind === 'image'
        ? 'Analyze and describe this image'
        : 'Process attached file');

    const detected = detectChatCapabilityIntent({
      prompt: effectivePrompt,
      selectedTool: toolAtSubmit,
      aspectRatioOverride:
        toolAtSubmit !== 'auto'
          ? toolAtSubmit === 'image_generate' || toolAtSubmit === 'image_edit'
            ? selectedAspectRatio
            : toolAtSubmit === 'video_generate' || toolAtSubmit === 'image_animate'
            ? selectedAspectRatio
            : undefined
          : undefined,
      hasImageAttachment: currentAttachment?.kind === 'image',
      hasAudioAttachment: currentAttachment?.kind === 'audio',
      hasVideoAttachment: currentAttachment?.kind === 'video',
    });

    setInputPrompt('');
    setLastSubmittedPrompt(effectivePrompt);
    setErrorMessage(null);
    setAttachedMedia(null);
    setIsPlusMenuOpen(false);
    setShowVaultPicker(false);
    if (textareaRef.current) textareaRef.current.style.height = 'auto';

    // Update sidebar title if first message (skip deleted sessions)
    if (
      !deletedSessionIdsRef.current.has(currentSessionId) &&
      !isSessionTombstoned(user?.id, currentSessionId)
    ) {
      setSavedSessions((prev) =>
        prev.map((s) =>
          s.sessionId === currentSessionId &&
          (!s.initialPrompt || s.initialPrompt === 'New conversation' || s.initialPrompt === 'Current conversation')
            ? { ...s, initialPrompt: effectivePrompt.slice(0, 48), lastActiveAt: Date.now() }
            : s
        )
      );
    }

    const userAttachmentMeta: TurnRichMetadata | undefined = currentAttachment
      ? {
          kind: 'attachment',
          attachment: {
            name: currentAttachment.name,
            mimeType: currentAttachment.mimeType,
            kind: currentAttachment.kind,
            previewUrl: currentAttachment.kind === 'image' ? currentAttachment.dataUrl : undefined,
          },
        }
      : undefined;

    // Multimodal Capability Path
    if (detected.action !== 'chat' && detected.action !== 'chat_with_image') {
      setIsProcessing(true);
      setActiveToolProgressLabel('Starting...');
      vionEngine.onPromptSubmit();
      vionEngine.onActivity('capability_execution', true);

      try {
        if (detected.action === 'media.image.generate') {
          setActiveToolProgressLabel('Generating image...');
          const res = await capabilityClient.invokeCapability<MediaAsset>(
            'media.image.generate',
            {
              prompt: effectivePrompt,
              aspectRatio: detected.aspectRatio,
            },
            identity,
            true
          );
          if (!res.success || !res.result) {
            throw new Error(res.error || 'Image generation failed.');
          }
          const asset = res.result;
          setVaultSavedAssetIds((prev) => ({ ...prev, [asset.assetId]: true }));
          void syncMediaAssetMetadata(asset);

          const badge = formatRavionModelBadge(
            asset.modelOrService,
            asset.providerId,
            asset.metadata
          );

          await appendRichTurnPair(effectivePrompt, userAttachmentMeta, {
            role: 'assistant',
            content: `Created an image for "${effectivePrompt}".`,
            providerId: asset.providerId,
            model: asset.modelOrService,
            metadata: {
              kind: 'image',
              capabilityId: 'media.image.generate',
              asset: {
                assetId: asset.assetId,
                type: asset.type,
                title: asset.title,
                storageLocation: asset.storageLocation,
                mimeType: asset.mimeType,
                providerId: asset.providerId,
                modelOrService: asset.modelOrService,
                dimensions: asset.dimensions,
                metadata: asset.metadata,
              },
              badgeLabel: badge,
              vaultSaved: true,
            },
          });
        } else if (detected.action === 'media.image.edit') {
          const sourceImg =
            currentAttachment?.kind === 'image'
              ? {
                  assetId: currentAttachment.assetId,
                  base64: currentAttachment.base64,
                  mimeType: currentAttachment.mimeType,
                }
              : findRecentConversationImage();

          if (!sourceImg) {
            setIsProcessing(false);
            setActiveToolProgressLabel(null);
            await appendRichTurnPair(effectivePrompt, userAttachmentMeta, {
              role: 'assistant',
              content:
                'Attach a photo using the `+` button (or generate an image first), then tell me how you want to edit it.',
            });
            return;
          }

          setActiveToolProgressLabel('Editing image...');
          const res = await capabilityClient.invokeCapability<MediaAsset>(
            'media.image.edit',
            {
              sourceAssetId: sourceImg.assetId,
              sourceImageBase64: sourceImg.base64 || undefined,
              sourceImageMimeType: sourceImg.mimeType,
              aspectRatio: detected.aspectRatio,
              instructions: effectivePrompt,
              preserveOriginal: true,
            },
            identity,
            true
          );
          if (!res.success || !res.result) {
            throw new Error(res.error || 'Image edit failed.');
          }
          const asset = res.result;
          setVaultSavedAssetIds((prev) => ({ ...prev, [asset.assetId]: true }));
          void syncMediaAssetMetadata(asset);

          const badge = formatRavionModelBadge(
            asset.modelOrService,
            asset.providerId,
            asset.metadata
          );

          await appendRichTurnPair(effectivePrompt, userAttachmentMeta, {
            role: 'assistant',
            content: `Updated the image with your edits ("${effectivePrompt}").`,
            providerId: asset.providerId,
            model: asset.modelOrService,
            metadata: {
              kind: 'image',
              capabilityId: 'media.image.edit',
              asset: {
                assetId: asset.assetId,
                type: asset.type,
                title: asset.title,
                storageLocation: asset.storageLocation,
                mimeType: asset.mimeType,
                providerId: asset.providerId,
                modelOrService: asset.modelOrService,
                dimensions: asset.dimensions,
                metadata: asset.metadata,
              },
              badgeLabel: badge,
              vaultSaved: true,
            },
          });
        } else if (
          detected.action === 'media.video.generate' ||
          detected.action === 'media.image.animate' ||
          detected.action === 'media.music.generate'
        ) {
          let payload: Record<string, unknown> = {};
          if (detected.action === 'media.video.generate') {
            payload = {
              prompt: effectivePrompt,
              aspectRatio: detected.aspectRatio,
              durationSeconds: 6,
            };
            setActiveToolProgressLabel('Creating video scene...');
          } else if (detected.action === 'media.image.animate') {
            const sourceImg =
              currentAttachment?.kind === 'image'
                ? {
                    assetId: currentAttachment.assetId,
                    base64: currentAttachment.base64,
                    mimeType: currentAttachment.mimeType,
                  }
                : findRecentConversationImage();

            if (!sourceImg) {
              setIsProcessing(false);
              setActiveToolProgressLabel(null);
              await appendRichTurnPair(effectivePrompt, userAttachmentMeta, {
                role: 'assistant',
                content:
                  'Attach a photo using `+` (or generate an image first), and I will animate it into a video clip for you.',
              });
              return;
            }
            payload = {
              sourceAssetId: sourceImg.assetId,
              sourceImageBase64: sourceImg.base64 || undefined,
              sourceImageMimeType: sourceImg.mimeType,
              animationInstruction: effectivePrompt,
              aspectRatio: detected.aspectRatio,
            };
            setActiveToolProgressLabel('Animating image...');
          } else {
            payload = {
              description: effectivePrompt,
              durationSeconds: 30,
            };
            setActiveToolProgressLabel('Composing music track...');
          }

          const invokeRes = await capabilityClient.invokeCapability<AsyncJob<MediaAsset>>(
            detected.action,
            payload,
            identity,
            true
          );
          if (!invokeRes.success || !invokeRes.result) {
            throw new Error(invokeRes.error || 'Could not start media generation.');
          }

          const finishedJob = await awaitAsyncJobInChat(invokeRes.result, (lbl) =>
            setActiveToolProgressLabel(lbl)
          );
          void refreshFreeQuota();

          if (finishedJob.status === 'TIER_UPGRADE_REQUIRED') {
            await appendRichTurnPair(effectivePrompt, userAttachmentMeta, {
              role: 'assistant',
              content: sanitizeUserFacingModelText(
                finishedJob.error?.message ||
                  'Daily free allowance reached for this studio tool. Upgrade to RAVION Pro for unlimited creation, or try again tomorrow after 00:00 UTC.'
              ),
              metadata: {
                kind: 'tier_upgrade',
                capabilityId: detected.action,
                tierUpgrade: {
                  capabilityId: detected.action,
                  message: sanitizeUserFacingModelText(
                    finishedJob.error?.message ||
                      'Daily free allowance reached (2/day).'
                  ),
                  jobId: finishedJob.jobId,
                },
              },
            });
          } else if (finishedJob.status === 'COMPLETED' && finishedJob.resultAsset) {
            const asset = finishedJob.resultAsset;
            setVaultSavedAssetIds((prev) => ({ ...prev, [asset.assetId]: true }));
            void syncMediaAssetMetadata(asset);

            const badge = formatRavionModelBadge(
              asset.modelOrService,
              asset.providerId,
              asset.metadata
            );
            const kind = asset.type === 'MUSIC' || asset.type === 'AUDIO' ? 'music' : 'video';

            await appendRichTurnPair(effectivePrompt, userAttachmentMeta, {
              role: 'assistant',
              content:
                kind === 'music'
                  ? `Composed your music track for "${effectivePrompt}".`
                  : `Generated your ${detected.action === 'media.image.animate' ? 'animated clip' : 'video'} for "${effectivePrompt}".`,
              providerId: asset.providerId,
              model: asset.modelOrService,
              metadata: {
                kind,
                capabilityId: detected.action,
                jobId: finishedJob.jobId,
                asset: {
                  assetId: asset.assetId,
                  type: asset.type,
                  title: asset.title,
                  storageLocation: asset.storageLocation,
                  mimeType: asset.mimeType,
                  providerId: asset.providerId,
                  modelOrService: asset.modelOrService,
                  dimensions: asset.dimensions,
                  durationSeconds: asset.durationSeconds,
                  metadata: asset.metadata,
                },
                badgeLabel: badge,
                vaultSaved: true,
              },
            });
          } else {
            throw new Error(finishedJob.error?.message || 'Generation did not complete.');
          }
        } else if (detected.action === 'audio.transcribe') {
          if (!currentAttachment || currentAttachment.kind !== 'audio' || !currentAttachment.base64) {
            setIsProcessing(false);
            setActiveToolProgressLabel(null);
            await appendRichTurnPair(effectivePrompt, userAttachmentMeta, {
              role: 'assistant',
              content:
                'Attach an audio file or record a voice clip using the `+` menu, and I will transcribe it for you.',
            });
            return;
          }

          setActiveToolProgressLabel('Transcribing audio...');
          const res = await capabilityClient.invokeCapability<NormalizedTranscript>(
            'audio.transcribe',
            {
              audioBase64: currentAttachment.base64,
              audioMimeType: currentAttachment.mimeType,
              languageHint: 'en-US',
            },
            identity,
            false
          );
          if (!res.success || !res.result) {
            throw new Error(res.error || 'Audio transcription failed.');
          }
          const transcript = res.result;

          await appendRichTurnPair(effectivePrompt, userAttachmentMeta, {
            role: 'assistant',
            content: transcript.text,
            providerId: transcript.providerId,
            model: transcript.modelUsed,
            metadata: {
              kind: 'transcript',
              capabilityId: 'audio.transcribe',
              transcript: {
                transcriptId: transcript.transcriptId,
                text: transcript.text,
                detectedLanguage: transcript.detectedLanguage,
                confidenceScore: transcript.confidenceScore,
                durationSeconds: transcript.durationSeconds,
                segments: transcript.segments,
                providerId: transcript.providerId,
                modelUsed: transcript.modelUsed,
              },
              badgeLabel: transcript.detectedLanguage || 'Transcript',
            },
          });
        } else if (detected.action === 'network.search') {
          setActiveToolProgressLabel('Searching the web...');
          const res = await capabilityClient.invokeCapability<NormalizedWebSearchResults>(
            'network.search',
            { query: effectivePrompt },
            identity,
            false
          );
          if (!res.success || !res.result) {
            throw new Error(res.error || 'Web search failed.');
          }
          const searchData = res.result;

          await appendRichTurnPair(effectivePrompt, userAttachmentMeta, {
            role: 'assistant',
            content:
              searchData.summary ||
              searchData.results[0]?.snippet ||
              `Here is what I found for "${effectivePrompt}".`,
            providerId: searchData.providerId,
            model: searchData.modelUsed,
            metadata: {
              kind: 'web_search',
              capabilityId: 'network.search',
              webSearch: {
                searchId: searchData.searchId,
                query: searchData.query,
                summary: searchData.summary,
                results: searchData.results.map((r) => ({
                  title: r.title,
                  url: r.url,
                  snippet: r.snippet,
                  sourceDomain: r.sourceDomain,
                })),
                providerId: searchData.providerId,
                modelUsed: searchData.modelUsed,
                groundingMode: searchData.groundingMode,
                badgeLabel: searchData.badgeLabel,
              },
              badgeLabel: searchData.badgeLabel || 'Live Web Search',
            },
          });
        }

        vionEngine.onTaskSuccess(3000);
        setActiveTool('auto');
      } catch (err) {
        setErrorMessage(sanitizeUserFacingModelText((err as Error).message));
        vionEngine.onTaskError(3500);
      } finally {
        setIsProcessing(false);
        setActiveToolProgressLabel(null);
      }
      return;
    }

    // Standard Conversational / Multimodal Vision Streaming Path
    setIsProcessing(true);
    setActiveToolProgressLabel(null);
    setActiveStreamingDelta('');
    vionEngine.onPromptSubmit();

    const tempUserTurn: ConversationTurn = {
      id: `usr_${Date.now()}`,
      role: 'user',
      content: effectivePrompt,
      timestamp: Date.now(),
      metadata: userAttachmentMeta,
    };
    setConversationTurns((prev) => [...prev, tempUserTurn]);

    const imageAttachmentPayload: ImageAttachmentPayload | undefined =
      currentAttachment?.kind === 'image' && currentAttachment.base64
        ? {
            mimeType: normalizeImageMime(currentAttachment.mimeType),
            dataBase64: currentAttachment.base64,
          }
        : undefined;

    try {
      await intelligenceClient.sendStreamRequest(
        effectivePrompt,
        identity,
        selectedProvider,
        {
          onActivity: (act) => {
            const isTool =
              act.status === 'IN_PROGRESS' &&
              (act.category === 'CAPABILITY_EXECUTION' || Boolean(act.capabilityUsed));
            vionEngine.onActivity(act.category.toLowerCase(), isTool);
          },
          onAction: (actionPayload) => {
            if (actionPayload?.action === 'workspace.notes.create') {
              setActiveToolProgressLabel('Note ready');
            } else if (actionPayload?.action === 'automation.schedule.create') {
              setActiveToolProgressLabel('Automation scheduled');
            }
          },
          onDelta: (delta) => {
            vionEngine.onStreamToken(false);
            setActiveStreamingDelta((prev) => prev + delta);
          },
          onDone: (fullText, updatedTurns, finalResponse) => {
            setIsProcessing(false);
            setActiveStreamingDelta('');
            setActiveToolProgressLabel(null);
            vionEngine.onTaskSuccess(3200);

            if (updatedTurns && updatedTurns.length > 0) {
              setConversationTurns(updatedTurns);
            } else {
              const assistantTurn: ConversationTurn = {
                id: `asst_${Date.now()}`,
                role: 'assistant',
                content: fullText,
                timestamp: Date.now(),
                providerId: finalResponse?.providerId || selectedProvider,
                model: finalResponse?.model,
                isSimulated: finalResponse?.isSimulated ?? selectedProvider === 'mock_simulated',
                executionMode: finalResponse?.executionMode || activeExecutionMode,
                metadata: (finalResponse as { metadata?: TurnRichMetadata } | undefined)?.metadata,
              };
              setConversationTurns((prev) => [...prev, assistantTurn]);
            }

            void loadSessionsList();
            onHistoryMutated?.();
          },
          onError: (err) => {
            setIsProcessing(false);
            setActiveStreamingDelta('');
            setErrorMessage(sanitizeUserFacingModelText(err.message));
            vionEngine.onTaskError(3500);
          },
        },
        undefined,
        45000,
        imageAttachmentPayload
      );
    } finally {
      setIsProcessing(false);
    }
  };

  const handleCancelStream = () => {
    intelligenceClient.cancelActiveStream();
    setIsProcessing(false);
    setActiveToolProgressLabel(null);
    vionEngine.onTaskWarning(2500);
  };

  const handleRetryLast = () => {
    if (lastSubmittedPrompt) {
      void handleSendMessage(lastSubmittedPrompt);
    }
  };

  const copyToClipboard = (text: string, id: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedTurnId(id);
    setTimeout(() => setCopiedTurnId(null), 2000);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSendMessage();
    }
  };

  const handleTextareaInput = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const nextVal = e.target.value;
    setInputPrompt(nextVal);
    if (!nextVal.trim()) {
      isVoiceInputRef.current = false;
      latestDictationTextRef.current = '';
      setPendingVoiceAction(null);
      setVoiceConfirmDraft('');
    } else if (pendingVoiceAction) {
      setVoiceConfirmDraft(nextVal);
    }
    e.target.style.height = 'auto';
    e.target.style.height = `${Math.min(e.target.scrollHeight, 160)}px`;
  };

  const activeToolMeta = TOOL_OPTIONS.find((t) => t.id === activeTool) || null;
  const activeFreeQuotaCount = useMemo(() => {
    if (!freeQuota || !activeToolMeta?.quotaKind) return null;
    if (freeQuota.unlimited) return { isUnlimited: true, remaining: null, limit: null };
    const slot = freeQuota[activeToolMeta.quotaKind];
    return { isUnlimited: false, remaining: slot.remaining, limit: slot.limit };
  }, [freeQuota, activeToolMeta]);

  const companionStatusText = isProcessing
    ? activeToolProgressLabel || 'Thinking...'
    : liveVoice?.isActive
    ? liveVoice.status === 'SPEAKING'
      ? 'Speaking'
      : 'Listening'
    : 'Ready';

  const quickStartSuggestions = [
    {
      label: 'Create an image of a cyberpunk Tokyo alley at rain',
      tool: 'image_generate' as ChatToolMode,
      icon: ImageIcon,
    },
    {
      label: 'Generate a 6s cinematic video of glowing ocean bioluminescence',
      tool: 'video_generate' as ChatToolMode,
      icon: Video,
    },
    {
      label: 'Compose a calm lo-fi synthwave ambient track',
      tool: 'music_generate' as ChatToolMode,
      icon: Music,
    },
    {
      label: 'Search the web for the latest AI breakthroughs today',
      tool: 'web_search' as ChatToolMode,
      icon: Globe,
    },
  ];

  if (isOpen === false) return null;

  const renderThreadRow = (session: SavedSessionSummary) => {
    const isActive = session.sessionId === currentSessionId;
    const isMenuOpen = openThreadMenuId === session.sessionId;
    const isRenaming = renamingSessionId === session.sessionId;
    const isConfirmingDelete = confirmDeleteSessionId === session.sessionId;
    const isBusy = threadActionBusyId === session.sessionId;
    const displayTitle = sanitizeUserFacingModelText(getDisplayThreadTitle(session));

    if (isConfirmingDelete) {
      return (
        <div
          key={session.sessionId}
          data-testid={`thread-delete-confirm-${session.sessionId}`}
          className="px-2.5 py-2 rounded-xl bg-rose-950/35 border border-rose-400/40 space-y-1.5"
        >
          <div className="text-[11px] text-rose-100 leading-snug">
            Delete &ldquo;<span className="font-semibold">{displayTitle}</span>&rdquo;?
          </div>
          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              data-testid="thread-delete-cancel-btn"
              onClick={(e) => {
                e.stopPropagation();
                setConfirmDeleteSessionId(null);
              }}
              className="px-2 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-[10px] text-slate-200 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="thread-delete-confirm-btn"
              disabled={isBusy || !isOnline}
              onClick={(e) => void handleDeleteSession(session.sessionId, e)}
              className="px-2 py-1 rounded-lg bg-rose-500/80 hover:bg-rose-500 disabled:opacity-50 text-[10px] font-semibold text-white cursor-pointer"
            >
              {isBusy ? 'Deleting...' : 'Delete'}
            </button>
          </div>
        </div>
      );
    }

    if (isRenaming) {
      return (
        <form
          key={session.sessionId}
          data-testid={`thread-rename-form-${session.sessionId}`}
          onSubmit={(e) => {
            e.preventDefault();
            void handleSaveRenameSession(session.sessionId);
          }}
          className="px-2 py-1.5 rounded-xl bg-cyan-950/35 border border-cyan-400/45 space-y-1.5"
          onClick={(e) => e.stopPropagation()}
        >
          <input
            type="text"
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            maxLength={120}
            autoFocus
            data-testid="thread-rename-input"
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setRenamingSessionId(null);
                setRenameDraft('');
              }
            }}
            placeholder="Thread title..."
            className="w-full px-2 py-1 rounded-md bg-black/60 border border-white/15 text-xs text-white focus:border-cyan-400 focus:outline-none"
          />
          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={() => {
                setRenamingSessionId(null);
                setRenameDraft('');
              }}
              className="px-2 py-0.5 rounded bg-white/5 hover:bg-white/10 text-[10px] text-slate-300 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              data-testid="thread-rename-save-btn"
              disabled={isBusy || !isOnline}
              className="px-2 py-0.5 rounded bg-cyan-500/80 hover:bg-cyan-500 disabled:opacity-50 text-[10px] font-semibold text-slate-950 cursor-pointer"
            >
              {isBusy ? 'Saving...' : 'Save'}
            </button>
          </div>
        </form>
      );
    }

    return (
      <div
        key={session.sessionId}
        data-testid={`thread-row-${session.sessionId}`}
        className={`relative w-full text-left px-2 py-1.5 rounded-xl transition-all flex items-center gap-1.5 text-xs group ${
          isActive
            ? 'bg-cyan-950/45 border border-cyan-500/40 text-white'
            : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.04] border border-transparent'
        }`}
      >
        <div
          role="button"
          tabIndex={0}
          onClick={() => {
            setOpenThreadMenuId(null);
            handleSelectSession(session.sessionId);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setOpenThreadMenuId(null);
              handleSelectSession(session.sessionId);
            }
          }}
          className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer"
        >
          {session.isPinned ? (
            <Pin className="w-3.5 h-3.5 shrink-0 text-amber-300" />
          ) : (
            <MessageSquare
              className={`w-3.5 h-3.5 shrink-0 ${
                isActive ? 'text-cyan-400' : 'text-slate-500 group-hover:text-slate-300'
              }`}
            />
          )}
          <div className="min-w-0 flex-1">
            <div className="font-medium truncate text-[12px] text-slate-200">
              {displayTitle}
            </div>
            <div className="text-[10px] text-slate-500 tabular-nums truncate">
              {new Date(session.lastActiveAt).toLocaleDateString([], {
                month: 'short',
                day: 'numeric',
              })}
              {session.lastMessageSnippet
                ? ` · ${sanitizeUserFacingModelText(session.lastMessageSnippet)}`
                : ''}
            </div>
          </div>
        </div>

        <button
          type="button"
          data-testid={`thread-menu-btn-${session.sessionId}`}
          onClick={(e) => {
            e.stopPropagation();
            setOpenThreadMenuId((prev) =>
              prev === session.sessionId ? null : session.sessionId
            );
          }}
          className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 shrink-0 cursor-pointer"
          aria-label="Conversation options"
          aria-expanded={isMenuOpen}
        >
          <MoreVertical className="w-3.5 h-3.5" />
        </button>

        {isMenuOpen && (
          <div
            role="menu"
            data-testid={`thread-menu-${session.sessionId}`}
            onClick={(e) => e.stopPropagation()}
            className="absolute right-1.5 top-9 z-30 w-36 rounded-xl bg-[#0B1120] border border-white/15 shadow-xl p-1 space-y-0.5"
          >
            <button
              type="button"
              role="menuitem"
              data-testid="thread-action-pin"
              disabled={isBusy || !isOnline}
              onClick={(e) => void handleTogglePinSession(session, e)}
              className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-[11px] text-slate-200 hover:bg-white/10 disabled:opacity-45 cursor-pointer"
            >
              {session.isPinned ? (
                <>
                  <PinOff className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                  <span>Unpin</span>
                </>
              ) : (
                <>
                  <Pin className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                  <span>Pin chat</span>
                </>
              )}
            </button>
            <button
              type="button"
              role="menuitem"
              data-testid="thread-action-rename"
              disabled={isBusy || !isOnline}
              onClick={(e) => handleStartRenameSession(session, e)}
              className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-[11px] text-slate-200 hover:bg-white/10 disabled:opacity-45 cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
              <span>Rename</span>
            </button>
            <button
              type="button"
              role="menuitem"
              data-testid="thread-action-delete"
              disabled={isBusy || !isOnline || savedSessions.length <= 1}
              onClick={(e) => handleRequestDeleteSession(session.sessionId, e)}
              className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-[11px] text-rose-300 hover:bg-rose-950/60 disabled:opacity-40 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5 shrink-0" />
              <span>Delete</span>
            </button>
          </div>
        )}
      </div>
    );
  };

  const renderDrawerContent = (isMobile: boolean) => (
    <div
      className="flex flex-col h-full bg-[#060911] overflow-x-hidden"
      onClick={() => {
        if (openThreadMenuId) setOpenThreadMenuId(null);
      }}
    >
      {/* Drawer Top: New Chat + Close (mobile) */}
      <div className="p-3 border-b border-white/5 flex items-center gap-2">
        <button
          type="button"
          onClick={handleNewChat}
          className="flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/40 text-cyan-100 text-xs font-semibold transition-all cursor-pointer active:scale-[0.98]"
        >
          <Plus className="w-4 h-4 text-cyan-300" />
          <span>New Chat</span>
        </button>
        {isMobile && (
          <button
            type="button"
            onClick={() => setIsMobileDrawerOpen(false)}
            className="p-2 rounded-lg text-slate-400 hover:text-white cursor-pointer"
            aria-label="Close conversations drawer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Search past conversations */}
      <div className="px-3 pt-2.5 pb-1.5">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={drawerSearchQuery}
            onChange={(e) => setDrawerSearchQuery(e.target.value)}
            placeholder="Search titles & messages..."
            data-testid="chat-drawer-search-input"
            className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-black/50 border border-white/10 focus:border-cyan-400/50 text-xs text-slate-200 placeholder-slate-500 focus:outline-none"
          />
          {drawerSearchQuery && (
            <button
              type="button"
              onClick={() => setDrawerSearchQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-200 cursor-pointer"
              aria-label="Clear search"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
        {threadActionError && (
          <div className="mt-1.5 px-2 py-1 rounded-lg bg-amber-950/35 border border-amber-400/30 text-[10px] text-amber-200 flex items-center justify-between gap-1">
            <span className="min-w-0 truncate">{threadActionError}</span>
            <button
              type="button"
              onClick={() => setThreadActionError(null)}
              className="text-amber-300 hover:text-white shrink-0 cursor-pointer"
              aria-label="Dismiss message"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}
      </div>

      {/* Conversations or Search Matches */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden px-2 py-1 space-y-1">
        {drawerSearchQuery.trim() ? (
          <>
            {filteredDrawerThreads.length > 0 && (
              <div className="space-y-1 mb-2">
                <div className="px-2 py-1 text-[10px] font-mono text-slate-500 uppercase tracking-wider">
                  Threads ({filteredDrawerThreads.length})
                </div>
                {filteredDrawerThreads.map(renderThreadRow)}
              </div>
            )}

            <div className="px-2 py-1 text-[10px] font-mono text-slate-500 uppercase tracking-wider">
              {isSearchingDrawer
                ? 'Searching messages...'
                : `Message Matches (${drawerSearchResults.length})`}
            </div>
            {!isSearchingDrawer &&
            drawerSearchResults.length === 0 &&
            filteredDrawerThreads.length === 0 ? (
              <div className="px-3 py-4 text-xs text-slate-500 text-center">
                No matching conversations found.
              </div>
            ) : (
              drawerSearchResults.map((match) => (
                <button
                  key={match.turnId}
                  type="button"
                  onClick={() => handleSelectSession(match.sessionId)}
                  className="w-full text-left p-2.5 rounded-xl bg-white/[0.02] hover:bg-cyan-500/10 border border-white/5 hover:border-cyan-500/30 transition-all cursor-pointer space-y-1"
                >
                  <div className="flex items-center justify-between text-[10px] text-cyan-300 font-medium">
                    <span>{match.role === 'user' ? 'You' : companionName}</span>
                    <span className="text-slate-500 tabular-nums">
                      {new Date(match.timestamp).toLocaleDateString([], {
                        month: 'short',
                        day: 'numeric',
                      })}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-300 line-clamp-2 leading-snug">
                    {sanitizeUserFacingModelText(match.content)}
                  </div>
                </button>
              ))
            )}
          </>
        ) : (
          <>
            {pinnedThreads.length > 0 && (
              <div className="space-y-1 mb-2" data-testid="pinned-threads-section">
                <div className="px-2 py-1 text-[10px] font-mono text-amber-300/80 uppercase tracking-wider flex items-center gap-1">
                  <Pin className="w-3 h-3" />
                  <span>Pinned ({pinnedThreads.length})</span>
                </div>
                {pinnedThreads.map(renderThreadRow)}
              </div>
            )}

            <div className="px-2 py-1 text-[10px] font-mono text-slate-500 uppercase tracking-wider">
              Recent Chats ({recentThreads.length})
            </div>
            {recentThreads.map(renderThreadRow)}
          </>
        )}
      </div>

      {/* Drawer Footer: Notes & Media Vault shortcuts */}
      {(onOpenNotesModal || onOpenMediaModal) && (
        <div className="p-2.5 border-t border-white/5 space-y-1.5">
          {onOpenNotesModal && (
            <button
              type="button"
              onClick={onOpenNotesModal}
              className="w-full flex items-center justify-between px-3 py-2 rounded-xl bg-white/[0.03] hover:bg-cyan-500/10 border border-white/5 hover:border-cyan-500/30 text-xs text-slate-300 hover:text-white transition-all cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <StickyNote className="w-3.5 h-3.5 text-cyan-400" />
                <span>Workspace Notes</span>
              </span>
              <ExternalLink className="w-3 h-3 text-slate-500" />
            </button>
          )}
          {onOpenMediaModal && (
            <button
              type="button"
              onClick={onOpenMediaModal}
              className="w-full flex items-center justify-between px-3 py-2 rounded-xl bg-white/[0.03] hover:bg-cyan-500/10 border border-white/5 hover:border-cyan-500/30 text-xs text-slate-300 hover:text-white transition-all cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <FolderOpen className="w-3.5 h-3.5 text-cyan-400" />
                <span>Media Vault</span>
              </span>
              <ExternalLink className="w-3 h-3 text-slate-500" />
            </button>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div
      className={
        embedded
          ? 'w-full flex-1 min-h-0 h-full flex flex-col'
          : 'fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 lg:p-6 bg-black/85 backdrop-blur-md animate-in fade-in duration-200'
      }
      role={embedded ? 'region' : 'dialog'}
      aria-modal={embedded ? undefined : 'true'}
      aria-label="RAVION Chat Workspace"
    >
      {!embedded && <div className="fixed inset-0 -z-10" onClick={handleClose} />}

      <div
        ref={dialogRef}
        tabIndex={embedded ? undefined : -1}
        className={
          embedded
            ? 'revion-glass-card w-full flex-1 min-h-0 h-full !rounded-2xl flex overflow-hidden outline-none'
            : 'relative w-full max-w-[95vw] sm:max-w-6xl lg:max-w-7xl h-[94vh] max-h-[960px] bg-[#040813] border border-cyan-500/35 rounded-2xl shadow-[0_0_50px_rgba(0,240,255,0.2)] flex overflow-hidden outline-none'
        }
      >
        {/* Mobile Slide-Over Drawer */}
        {isMobileDrawerOpen && (
          <>
            <div
              className="fixed inset-0 bg-black/70 backdrop-blur-sm z-40 lg:hidden"
              onClick={() => setIsMobileDrawerOpen(false)}
            />
            <aside className="fixed inset-y-0 left-0 w-72 z-50 border-r border-cyan-500/20 lg:hidden">
              {renderDrawerContent(true)}
            </aside>
          </>
        )}

        {/* Desktop Collapsible Drawer */}
        {isDesktopDrawerOpen && (
          <aside
            data-testid="chat-history-drawer"
            className="hidden lg:flex w-68 xl:w-72 shrink-0 border-r border-cyan-500/15 flex-col min-h-0"
          >
            {renderDrawerContent(false)}
          </aside>
        )}

        {/* Main Chat Area */}
        <main className="flex-1 flex flex-col h-full min-w-0 min-h-0 overflow-hidden bg-[#03060B] relative">
          {/* Clean Chat Header */}
          <header className="h-14 px-3 sm:px-5 bg-[#060A13]/90 backdrop-blur-md border-b border-cyan-500/15 flex items-center justify-between gap-2 shrink-0 z-20">
            <div className="flex items-center gap-2.5 min-w-0">
              {/* Mobile Drawer Toggle */}
              <button
                type="button"
                onClick={() => setIsMobileDrawerOpen(true)}
                className="p-1.5 rounded-lg bg-white/5 text-slate-300 hover:text-white lg:hidden cursor-pointer shrink-0"
                title="Conversations"
                aria-label="Open conversations"
              >
                <Menu className="w-4 h-4" />
              </button>

              {/* Desktop Drawer Toggle */}
              <button
                type="button"
                data-testid="chat-drawer-toggle-button"
                onClick={() => setIsDesktopDrawerOpen((v) => !v)}
                className="hidden lg:flex p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer shrink-0"
                title={isDesktopDrawerOpen ? 'Hide chat history' : 'Show chat history'}
                aria-label={isDesktopDrawerOpen ? 'Hide chat history' : 'Show chat history'}
              >
                <PanelLeft className="w-4 h-4" />
              </button>

              {/* Companion Identity & Clean Status */}
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-full bg-cyan-950/80 border border-cyan-400/40 flex items-center justify-center shrink-0">
                  <Bot className="w-4 h-4 text-cyan-300" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-white truncate">
                      {companionName}
                    </span>
                    <span className="text-[11px] text-cyan-300/80 hidden sm:inline">
                      · {companionStatusText}
                    </span>
                  </div>
                </div>
              </div>

              {onTogglePersona && (
                <button
                  type="button"
                  onClick={onTogglePersona}
                  className="hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/5 hover:bg-cyan-500/15 border border-white/10 text-[11px] text-slate-300 hover:text-white cursor-pointer transition-colors"
                  title="Switch companion between RIVO and RIVA"
                >
                  <Sparkles className="w-3 h-3 text-cyan-300" />
                  <span>{activePersona === 'male' ? 'RIVA' : 'RIVO'}</span>
                </button>
              )}
            </div>

            {/* Clean Right Controls */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {!isDesktopDrawerOpen && (
                <button
                  type="button"
                  onClick={handleNewChat}
                  className="hidden lg:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/35 text-xs text-cyan-200 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>New</span>
                </button>
              )}

              {/* Subtle Engine Selector */}
              <div
                className="flex items-center bg-black/50 p-0.5 rounded-xl border border-white/10 text-[11px]"
                role="group"
                aria-label="Intelligence engine"
              >
                <button
                  type="button"
                  onClick={() => onSelectProvider('gemini')}
                  className={`px-2.5 py-1 rounded-lg font-medium transition-all cursor-pointer ${
                    selectedProvider === 'gemini'
                      ? 'bg-cyan-500/25 text-cyan-100 border border-cyan-400/40'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                  title={geminiConfigured ? 'Cloud AI ready' : 'Cloud AI'}
                >
                  Cloud
                </button>
                <button
                  type="button"
                  onClick={() => onSelectProvider('ollama')}
                  className={`px-2.5 py-1 rounded-lg font-medium transition-all cursor-pointer ${
                    selectedProvider === 'ollama'
                      ? 'bg-emerald-500/25 text-emerald-100 border border-emerald-400/40'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                  title={localStatus === 'LOCAL_MODEL_AVAILABLE' ? 'Local model online' : 'Local model'}
                >
                  Local
                </button>
              </div>

              {onOpenNotesModal && (
                <button
                  type="button"
                  onClick={onOpenNotesModal}
                  className="hidden sm:flex p-1.5 sm:p-2 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 hover:text-cyan-300 border border-white/10 transition-all cursor-pointer"
                  title="Open Workspace Notes"
                  aria-label="Open Workspace Notes"
                >
                  <StickyNote className="w-3.5 h-3.5" />
                </button>
              )}

              {onOpenMediaModal && (
                <button
                  type="button"
                  onClick={onOpenMediaModal}
                  className="hidden sm:flex p-1.5 sm:p-2 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 hover:text-cyan-300 border border-white/10 transition-all cursor-pointer"
                  title="Open Media Vault"
                  aria-label="Open Media Vault"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                </button>
              )}

              <button
                type="button"
                onClick={handleClearCurrentSession}
                className="p-1.5 sm:p-2 rounded-lg bg-white/5 hover:bg-rose-950/40 text-slate-400 hover:text-rose-300 border border-white/10 transition-all cursor-pointer"
                title="Clear conversation"
                aria-label="Clear conversation"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>

              {handleClose && (
                <button
                  type="button"
                  onClick={handleClose}
                  className="p-1.5 sm:p-2 rounded-lg bg-white/5 hover:bg-white/10 text-slate-400 hover:text-white border border-white/10 transition-all cursor-pointer"
                  title="Back to Home"
                  aria-label="Back to Home"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </header>

          {/* Message Stream */}
          <div
            ref={chatScrollContainerRef}
            onScroll={handleScroll}
            className="flex-1 overflow-y-auto overflow-x-hidden px-3 sm:px-6 py-4 space-y-5"
          >
            {conversationTurns.length === 0 &&
            !liveVoice?.liveUserTranscript &&
            !liveVoice?.liveAssistantTranscript &&
            !isExternalStreaming ? (
              <div className="h-full flex flex-col items-center justify-center text-center p-4 max-w-2xl mx-auto space-y-5">
                <div className="w-14 h-14 rounded-2xl bg-cyan-950/50 border border-cyan-500/35 flex items-center justify-center text-cyan-300 shadow-lg">
                  <Sparkles className="w-7 h-7" />
                </div>
                <div className="space-y-1.5">
                  <h2 className="text-lg font-semibold text-white">
                    {getLocalTimeGreeting()}, {userDisplayName}
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-400 max-w-md mx-auto">
                    Ask {companionName} anything, attach photos or audio with <span className="text-cyan-300 font-semibold">+</span>, or create images, videos, and music right in this chat.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full pt-1">
                  {quickStartSuggestions.map((item, idx) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => {
                          setActiveTool(item.tool);
                          void handleSendMessage(item.label);
                        }}
                        className="p-3 text-left rounded-xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/10 hover:border-cyan-400/40 text-xs text-slate-200 transition-all cursor-pointer flex items-start gap-2.5"
                      >
                        <Icon className="w-4 h-4 text-cyan-300 shrink-0 mt-0.5" />
                        <span className="leading-snug">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              conversationTurns.map((turn) => {
                const isUser = turn.role === 'user';
                const meta = turn.metadata;
                const asset = meta?.asset;
                const isSavedInVault =
                  Boolean(meta?.vaultSaved) ||
                  (asset ? Boolean(vaultSavedAssetIds[asset.assetId]) : false);
                const label = meta?.badgeLabel
                  ? sanitizeUserFacingModelText(meta.badgeLabel)
                  : turn.providerId
                  ? friendlyEngineLabel(turn.providerId)
                  : '';

                return (
                  <div
                    key={turn.id}
                    className={`flex flex-col ${isUser ? 'items-end' : 'items-start'} w-full max-w-4xl mx-auto`}
                  >
                    <div
                      className={`min-w-0 max-w-[92%] sm:max-w-[82%] rounded-2xl px-4 py-3 text-xs sm:text-[13px] leading-relaxed space-y-2.5 relative group break-words ${
                        isUser
                          ? 'bg-gradient-to-br from-cyan-950/60 to-blue-950/45 border border-cyan-500/35 text-slate-100 rounded-br-sm'
                          : 'bg-[#080D18]/95 border border-white/10 text-slate-100 rounded-bl-sm'
                      }`}
                    >
                      {/* Turn Header */}
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pb-1 border-b border-white/5">
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <span
                            className={`font-semibold ${
                              isUser ? 'text-cyan-300' : 'text-violet-300'
                            }`}
                          >
                            {isUser ? userDisplayName : companionName}
                          </span>
                          {!isUser && label && (
                            <span className="px-2 py-0.5 rounded-md bg-white/[0.05] border border-white/10 text-[10px] text-slate-300">
                              {label}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 text-slate-500 shrink-0 tabular-nums text-[10px]">
                          <span>
                            {new Date(turn.timestamp).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                          <button
                            type="button"
                            onClick={() => copyToClipboard(turn.content, turn.id)}
                            className="opacity-70 sm:opacity-0 group-hover:opacity-100 p-1 text-slate-400 hover:text-white transition-opacity cursor-pointer"
                            title="Copy message"
                            aria-label="Copy message"
                          >
                            {copiedTurnId === turn.id ? (
                              <Check className="w-3 h-3 text-emerald-400" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                          </button>
                        </div>
                      </div>

                      {/* User Attachment Preview inside user bubble */}
                      {isUser && meta?.attachment && (
                        <div className="rounded-xl bg-black/40 border border-white/10 p-2 flex items-center gap-2.5">
                          {meta.attachment.kind === 'image' && meta.attachment.previewUrl ? (
                            <img
                              src={meta.attachment.previewUrl}
                              alt={meta.attachment.name}
                              className="w-16 h-16 rounded-lg object-cover border border-white/10 shrink-0"
                            />
                          ) : (
                            <div className="w-9 h-9 rounded-lg bg-cyan-950/60 border border-cyan-500/30 flex items-center justify-center shrink-0">
                              <FileAudio className="w-4 h-4 text-cyan-300" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="text-xs text-slate-200 truncate font-medium">
                              {meta.attachment.name}
                            </div>
                            <div className="text-[10px] text-slate-400 uppercase">
                              {meta.attachment.kind}
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Message Text (User stays plain text; RIVO/RIVA render clean Markdown) */}
                      {isUser ? (
                        <div className="text-slate-100 whitespace-pre-wrap break-words select-text">
                          {turn.content}
                        </div>
                      ) : (
                        <AssistantMarkdown content={turn.content} />
                      )}

                      {/* Rich Inline Generated Image */}
                      {asset && asset.type === 'IMAGE' && asset.storageLocation && (
                        <div className="space-y-2 pt-1">
                          <img
                            src={asset.storageLocation}
                            alt={asset.title}
                            className="max-h-96 w-auto rounded-xl border border-white/10 object-contain bg-black/40"
                          />
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                triggerDownload(
                                  asset.storageLocation,
                                  `${asset.assetId}.${extensionForMime(asset.mimeType, 'png')}`
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-slate-200 cursor-pointer"
                            >
                              <Download className="w-3 h-3" />
                              <span>Download</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const commaIdx = asset.storageLocation.indexOf(',');
                                const base64 =
                                  asset.storageLocation.startsWith('data:') && commaIdx >= 0
                                    ? asset.storageLocation.slice(commaIdx + 1)
                                    : '';
                                setAttachedMedia({
                                  kind: 'image',
                                  name: asset.title,
                                  mimeType: asset.mimeType,
                                  base64,
                                  dataUrl: asset.storageLocation,
                                  assetId: asset.assetId,
                                });
                                setActiveTool('image_edit');
                                textareaRef.current?.focus();
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/5 hover:bg-cyan-500/15 border border-white/10 text-[11px] text-cyan-200 cursor-pointer"
                            >
                              <Wand2 className="w-3 h-3" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const commaIdx = asset.storageLocation.indexOf(',');
                                const base64 =
                                  asset.storageLocation.startsWith('data:') && commaIdx >= 0
                                    ? asset.storageLocation.slice(commaIdx + 1)
                                    : '';
                                setAttachedMedia({
                                  kind: 'image',
                                  name: asset.title,
                                  mimeType: asset.mimeType,
                                  base64,
                                  dataUrl: asset.storageLocation,
                                  assetId: asset.assetId,
                                });
                                setActiveTool('image_animate');
                                textareaRef.current?.focus();
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/5 hover:bg-cyan-500/15 border border-white/10 text-[11px] text-cyan-200 cursor-pointer"
                            >
                              <Film className="w-3 h-3" />
                              <span>Animate</span>
                            </button>
                            <button
                              type="button"
                              disabled={savingVaultTurnId === turn.id}
                              onClick={() =>
                                void handleSaveAssetToVault(asset as MediaAsset, turn.id)
                              }
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] cursor-pointer ${
                                isSavedInVault
                                  ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                                  : 'bg-white/5 hover:bg-white/10 border-white/10 text-slate-200'
                              }`}
                            >
                              <BookmarkCheck className="w-3 h-3" />
                              <span>{isSavedInVault ? 'In Vault' : 'Save to Vault'}</span>
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Rich Inline Playable Video / Animation */}
                      {asset && asset.type === 'VIDEO' && asset.storageLocation && (
                        <div className="space-y-2 pt-1">
                          <video
                            src={asset.storageLocation}
                            controls
                            playsInline
                            className="max-h-96 w-full rounded-xl border border-white/10 bg-black"
                          />
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                triggerDownload(
                                  asset.storageLocation,
                                  `${asset.assetId}.${extensionForMime(asset.mimeType, 'webm')}`
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-slate-200 cursor-pointer"
                            >
                              <Download className="w-3 h-3" />
                              <span>Download</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void handleSaveAssetToVault(asset as MediaAsset, turn.id)
                              }
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] cursor-pointer ${
                                isSavedInVault
                                  ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                                  : 'bg-white/5 hover:bg-white/10 border-white/10 text-slate-200'
                              }`}
                            >
                              <BookmarkCheck className="w-3 h-3" />
                              <span>{isSavedInVault ? 'In Vault' : 'Save to Vault'}</span>
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Rich Inline Playable Music */}
                      {asset && (asset.type === 'MUSIC' || asset.type === 'AUDIO') && asset.storageLocation && (
                        <div className="space-y-2 pt-1 rounded-xl bg-black/40 border border-white/10 p-3">
                          <audio src={asset.storageLocation} controls className="w-full" />
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                triggerDownload(
                                  asset.storageLocation,
                                  `${asset.assetId}.${extensionForMime(asset.mimeType, 'wav')}`
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-slate-200 cursor-pointer"
                            >
                              <Download className="w-3 h-3" />
                              <span>Download Audio</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void handleSaveAssetToVault(asset as MediaAsset, turn.id)
                              }
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] cursor-pointer ${
                                isSavedInVault
                                  ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                                  : 'bg-white/5 hover:bg-white/10 border-white/10 text-slate-200'
                              }`}
                            >
                              <BookmarkCheck className="w-3 h-3" />
                              <span>{isSavedInVault ? 'In Vault' : 'Save to Vault'}</span>
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Rich Inline Transcript Card */}
                      {meta?.transcript && (
                        <div className="space-y-2 pt-1 rounded-xl bg-black/40 border border-white/10 p-3">
                          {meta.transcript.segments && meta.transcript.segments.length > 0 && (
                            <div className="space-y-1 max-h-44 overflow-y-auto pr-1">
                              {meta.transcript.segments.map((seg, i) => (
                                <div key={i} className="flex gap-2 text-[11px]">
                                  <span className="font-mono text-cyan-300 shrink-0 tabular-nums">
                                    [{formatTranscriptTime(seg.startMs)}]
                                  </span>
                                  <span className="text-slate-300">{seg.text}</span>
                                </div>
                              ))}
                            </div>
                          )}
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                void handleSaveTranscriptToVault(meta.transcript!, turn.id)
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-slate-200 cursor-pointer"
                            >
                              <BookmarkCheck className="w-3 h-3" />
                              <span>Save Transcript to Vault</span>
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Rich Inline Web Search Source Citations */}
                      {meta?.webSearch && meta.webSearch.results.length > 0 && (
                        <div className="space-y-2 pt-1">
                          {meta.webSearch.groundingMode === 'ungrounded_free_tier' && (
                            <div className="text-[11px] text-amber-200 bg-amber-950/35 border border-amber-400/30 rounded-lg px-2.5 py-1.5">
                              RAVION Search · Standard mode (live search quota temporarily reached)
                            </div>
                          )}
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {meta.webSearch.results.slice(0, 4).map((src, idx) => (
                              <a
                                key={idx}
                                href={src.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="p-2.5 rounded-xl bg-black/45 hover:bg-cyan-950/35 border border-white/10 hover:border-cyan-400/40 transition-all space-y-1 block"
                              >
                                <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-cyan-200">
                                  <span className="truncate">{src.title}</span>
                                  <ExternalLink className="w-3 h-3 shrink-0 text-slate-400" />
                                </div>
                                <div className="text-[10px] text-slate-400 truncate">
                                  {src.sourceDomain}
                                </div>
                              </a>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Workspace Note Saved Confirmation Card */}
                      {meta?.noteAction && (
                        <div
                          data-testid="chat-note-saved-card"
                          className="mt-2 p-3 rounded-xl bg-amber-950/20 border border-amber-400/35 space-y-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <StickyNote className="w-4 h-4 text-amber-300 shrink-0" />
                              <span className="text-xs font-semibold text-amber-100 truncate">
                                {meta.noteAction.title}
                              </span>
                            </div>
                            <span
                              className={`shrink-0 px-2 py-0.5 rounded-md text-[10px] font-medium border ${
                                meta.noteAction.synced
                                  ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                                  : 'bg-slate-500/15 border-slate-400/40 text-slate-200'
                              }`}
                            >
                              {meta.noteAction.synced ? 'Saved to Notes' : 'Draft · Local'}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-300 line-clamp-2 whitespace-pre-wrap">
                            {meta.noteAction.content}
                          </p>
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                            <div className="flex flex-wrap gap-1">
                              {(meta.noteAction.tags || []).slice(0, 4).map((tag) => (
                                <span
                                  key={tag}
                                  className="px-1.5 py-0.5 rounded bg-white/5 border border-white/10 text-[10px] text-slate-300"
                                >
                                  #{tag}
                                </span>
                              ))}
                            </div>
                            {onOpenNotesModal && (
                              <button
                                type="button"
                                onClick={onOpenNotesModal}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/45 text-[11px] font-medium text-amber-100 cursor-pointer"
                              >
                                <StickyNote className="w-3 h-3" />
                                <span>Open in Notes</span>
                              </button>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Scheduled Automation Confirmation Card */}
                      {meta?.automationAction && (
                        <div
                          data-testid="chat-automation-scheduled-card"
                          className="mt-2 p-3 rounded-xl bg-cyan-950/25 border border-cyan-400/35 space-y-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <CalendarClock className="w-4 h-4 text-cyan-300 shrink-0" />
                              <span className="text-xs font-semibold text-cyan-100 truncate">
                                {meta.automationAction.name}
                              </span>
                            </div>
                            <span className="shrink-0 px-2 py-0.5 rounded-md bg-cyan-500/15 border border-cyan-400/40 text-[10px] font-medium text-cyan-200">
                              {meta.automationAction.nextRunLabel}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-300 line-clamp-2">
                            {meta.automationAction.prompt}
                          </p>
                          {automationRunResults[meta.automationAction.id] && (
                            <div
                              className={`px-2.5 py-1.5 rounded-lg border text-[11px] whitespace-pre-wrap line-clamp-3 ${
                                automationRunResults[meta.automationAction.id].ok
                                  ? 'bg-emerald-950/35 border-emerald-400/35 text-emerald-100'
                                  : 'bg-rose-950/35 border-rose-400/35 text-rose-100'
                              }`}
                            >
                              {automationRunResults[meta.automationAction.id].text}
                            </div>
                          )}
                          <div className="flex flex-wrap items-center gap-2 pt-0.5">
                            <button
                              type="button"
                              disabled={Boolean(runningAutomationIds[meta.automationAction.id])}
                              onClick={() => {
                                const wfId = meta.automationAction!.id;
                                setRunningAutomationIds((prev) => ({ ...prev, [wfId]: true }));
                                void intelligenceClient
                                  .runAutomation(wfId, selectedProvider)
                                  .then((res) => {
                                    setAutomationRunResults((prev) => ({
                                      ...prev,
                                      [wfId]: {
                                        ok: res.success,
                                        text: sanitizeUserFacingModelText(
                                          res.outputText || res.error || (res.success ? 'Run completed.' : 'Run failed.')
                                        ),
                                      },
                                    }));
                                  })
                                  .finally(() => {
                                    setRunningAutomationIds((prev) => ({ ...prev, [wfId]: false }));
                                  });
                              }}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 disabled:opacity-50 border border-cyan-400/45 text-[11px] font-medium text-cyan-100 cursor-pointer"
                            >
                              {runningAutomationIds[meta.automationAction.id] ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Play className="w-3 h-3" />
                              )}
                              <span>
                                {runningAutomationIds[meta.automationAction.id] ? 'Running...' : 'Run Now'}
                              </span>
                            </button>
                            {onOpenAutomations && (
                              <button
                                type="button"
                                onClick={onOpenAutomations}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/15 text-[11px] font-medium text-slate-200 cursor-pointer"
                              >
                                <SlidersHorizontal className="w-3 h-3" />
                                <span>Manage</span>
                              </button>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Inline Tier Upgrade Action Card */}
                      {meta?.tierUpgrade && onOpenUpgradeModal && (
                        <div className="pt-1">
                          <button
                            type="button"
                            onClick={onOpenUpgradeModal}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-xs font-medium text-amber-100 cursor-pointer"
                          >
                            <Crown className="w-3.5 h-3.5 text-amber-300" />
                            <span>View Tier Limits</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}

            {/* Live Interim Spoken User Transcript Bubble */}
            {liveVoice?.liveUserTranscript && (
              <div
                data-testid="chat-live-user-bubble"
                className="flex flex-col items-end w-full max-w-4xl mx-auto animate-fadeIn"
              >
                <div className="min-w-0 max-w-[92%] sm:max-w-[82%] rounded-2xl rounded-br-sm p-3.5 bg-gradient-to-br from-cyan-950/60 to-blue-950/45 border border-cyan-400/55 text-slate-100 text-xs space-y-1.5 shadow-[0_0_20px_rgba(0,229,255,0.16)] break-words">
                  <div className="flex items-center justify-between gap-2 text-[11px] pb-1 border-b border-cyan-400/20">
                    <span className="font-semibold text-cyan-300">{userDisplayName} · Live</span>
                  </div>
                  <div className="text-slate-100 text-xs sm:text-[13px] leading-relaxed whitespace-pre-wrap">
                    {liveVoice.liveUserTranscript}
                  </div>
                </div>
              </div>
            )}

            {/* Live Interim Assistant Spoken Reply Bubble */}
            {liveVoice?.liveAssistantTranscript && !isProcessing && (
              <div
                data-testid="chat-live-assistant-bubble"
                className="flex flex-col items-start w-full max-w-4xl mx-auto animate-fadeIn"
              >
                <div className="min-w-0 max-w-[92%] sm:max-w-[82%] rounded-2xl rounded-bl-sm p-3.5 bg-[#080D18]/95 border border-emerald-400/45 text-slate-100 text-xs space-y-1.5 shadow-[0_0_20px_rgba(16,185,129,0.16)] break-words">
                  <div className="flex items-center justify-between gap-2 text-[11px] pb-1 border-b border-white/10">
                    <span className="font-semibold text-emerald-300">{companionName} · Speaking</span>
                  </div>
                  <div className="text-slate-100 text-xs sm:text-[13px] leading-relaxed whitespace-pre-wrap">
                    {liveVoice.liveAssistantTranscript}
                  </div>
                </div>
              </div>
            )}

            {/* In-Flight Streaming or Multimodal Progress Bubble */}
            {(isProcessing || isExternalStreaming) && (
              <div className="flex flex-col items-start w-full max-w-4xl mx-auto animate-fadeIn">
                <div className="min-w-0 max-w-[92%] sm:max-w-[82%] rounded-2xl rounded-bl-sm p-4 bg-[#080D18]/95 border border-cyan-500/40 space-y-2 shadow-lg break-words">
                  <div className="flex items-center justify-between gap-3 text-[11px] pb-1 border-b border-white/10">
                    <span className="text-cyan-300 font-semibold flex items-center gap-2">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>
                        {activeToolProgressLabel || `${companionName} is responding...`}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={handleCancelStream}
                      className="flex items-center gap-1 text-rose-400 hover:text-rose-300 cursor-pointer font-medium"
                    >
                      <StopCircle className="w-3.5 h-3.5" />
                      <span>Cancel</span>
                    </button>
                  </div>

                  {(activeStreamingDelta || externalStreamingDelta) && (
                    <AssistantMarkdown
                      content={activeStreamingDelta || externalStreamingDelta}
                      className="text-xs sm:text-[13px]"
                    />
                  )}
                </div>
              </div>
            )}

            {/* Error Banner */}
            {errorMessage && (
              <div className="max-w-4xl mx-auto p-3.5 rounded-xl bg-rose-950/40 border border-rose-500/40 text-xs text-rose-200 space-y-2">
                <div className="flex items-center gap-2 font-semibold text-rose-300">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>Could not complete request</span>
                </div>
                <p className="text-xs text-rose-200/90 leading-relaxed">
                  {sanitizeUserFacingModelText(errorMessage)}
                </p>
                {errorMessage.includes('LOCAL_HOST_UNREACHABLE') ? (
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        onSelectProvider('gemini');
                        setErrorMessage(null);
                        handleRetryLast();
                      }}
                      className="px-3 py-1 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-cyan-100 text-xs cursor-pointer"
                    >
                      Switch to Cloud AI & Retry
                    </button>
                    {onOpenLocalModal && (
                      <button
                        type="button"
                        onClick={onOpenLocalModal}
                        className="px-3 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/15 text-slate-200 text-xs cursor-pointer"
                      >
                        Configure Local Engine
                      </button>
                    )}
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={handleRetryLast}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-rose-900/50 hover:bg-rose-900/80 border border-rose-500/40 text-white text-xs cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Retry</span>
                  </button>
                )}
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {showScrollBottom && (
            <button
              type="button"
              onClick={scrollToBottom}
              className="absolute right-6 bottom-28 p-2 rounded-full bg-cyan-950/90 hover:bg-cyan-900 border border-cyan-400/40 text-cyan-300 shadow-xl transition-all cursor-pointer z-10"
              title="Scroll to bottom"
              aria-label="Scroll to bottom"
            >
              <ArrowDown className="w-4 h-4" />
            </button>
          )}

          {/* Bottom Composer Area */}
          <div className="px-3 sm:px-6 py-3 bg-[#050811]/95 backdrop-blur-md border-t border-cyan-500/15 shrink-0 space-y-2">
            {/* Hidden file inputs for + menu */}
            <input
              ref={photoInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => void handleFileChange(e, 'image')}
            />
            <input
              ref={videoInputRef}
              type="file"
              accept="video/*"
              className="hidden"
              onChange={(e) => void handleFileChange(e, 'video')}
            />
            <input
              ref={audioInputRef}
              type="file"
              accept="audio/*,.mp3,.wav,.m4a,.webm"
              className="hidden"
              onChange={(e) => void handleFileChange(e, 'audio')}
            />

            {/* Inline Live Voice Status Bar */}
            {liveVoice && (liveVoice.isActive || liveVoice.error) && (
              <div
                data-testid="chat-inline-voice-bar"
                className="max-w-4xl mx-auto px-3 py-2 rounded-xl bg-[#071022]/95 border border-cyan-400/40 flex flex-wrap items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <span
                    data-testid="chat-voice-status-badge"
                    className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold uppercase border bg-cyan-500/20 border-cyan-400/60 text-cyan-200 shrink-0"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-current animate-pulse" />
                    <span>{liveVoice.status}</span>
                  </span>

                  {liveVoice.isActive && (
                    <div className="hidden sm:flex items-center gap-[2px] h-5 shrink-0" aria-hidden="true">
                      {liveVoice.eqLevels.slice(12, 24).map((lvl, idx) => (
                        <span
                          key={idx}
                          className="w-[2px] rounded-full bg-cyan-400 transition-all duration-75"
                          style={{ height: `${Math.max(4, Math.round(lvl * 18))}px` }}
                        />
                      ))}
                    </div>
                  )}

                  <span className="text-xs text-slate-300 truncate">
                    {liveVoice.error
                      ? sanitizeUserFacingModelText(liveVoice.error)
                      : `${companionName} is listening — speak anytime`}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {onTogglePersona && (
                    <button
                      type="button"
                      onClick={onTogglePersona}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/5 hover:bg-cyan-500/20 border border-white/15 text-[11px] text-cyan-200 cursor-pointer"
                    >
                      <Sparkles className="w-3 h-3" />
                      <span>{companionName}</span>
                    </button>
                  )}
                  {liveVoice.isActive && (
                    <>
                      <button
                        type="button"
                        onClick={liveVoice.toggleMicMute}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/15 text-[11px] text-slate-200 cursor-pointer"
                      >
                        {liveVoice.isMicMuted ? <MicOff className="w-3 h-3" /> : <Mic className="w-3 h-3" />}
                        <span>{liveVoice.isMicMuted ? 'Unmute' : 'Mute'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={liveVoice.stopSession}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/25 hover:bg-rose-500/40 border border-rose-400/60 text-[11px] text-rose-100 cursor-pointer"
                      >
                        <StopCircle className="w-3 h-3" />
                        <span>Stop</span>
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}

            {/* Inline Camera Capture Card */}
            {isCameraOpen && (
              <div className="max-w-4xl mx-auto p-3 rounded-2xl bg-[#070E1E] border border-cyan-500/35 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-white flex items-center gap-2">
                    <Camera className="w-4 h-4 text-cyan-300" />
                    <span>Capture Photo</span>
                  </span>
                  <button
                    type="button"
                    onClick={stopCameraCapture}
                    className="p-1 text-slate-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                {cameraError ? (
                  <p className="text-xs text-rose-300">{cameraError}</p>
                ) : (
                  <div className="flex flex-col sm:flex-row items-center gap-3">
                    <video
                      ref={cameraVideoRef}
                      playsInline
                      muted
                      className="w-full sm:w-56 h-36 rounded-xl bg-black object-cover border border-white/10"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleSnapCameraPhoto}
                        className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-black text-xs font-semibold cursor-pointer"
                      >
                        Take Photo
                      </button>
                      <button
                        type="button"
                        onClick={stopCameraCapture}
                        className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 text-xs cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Inline Media Vault Image Picker */}
            {showVaultPicker && (
              <div className="max-w-4xl mx-auto p-3 rounded-2xl bg-[#070E1E] border border-cyan-500/30 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-white">
                    Pick an Image from Media Vault
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowVaultPicker(false)}
                    className="p-1 text-slate-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                {vaultPickerImages.length === 0 ? (
                  <p className="text-xs text-slate-400">No saved images in Media Vault yet.</p>
                ) : (
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    {vaultPickerImages.slice(0, 12).map((img) => (
                      <button
                        key={img.assetId}
                        type="button"
                        onClick={() => handleSelectVaultImage(img)}
                        className="shrink-0 w-16 h-16 rounded-xl overflow-hidden border border-white/10 hover:border-cyan-400 cursor-pointer bg-black"
                        title={img.title}
                      >
                        <img
                          src={img.storageLocation}
                          alt={img.title}
                          className="w-full h-full object-cover"
                        />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Recording Audio Clip Bar */}
            {isRecordingClip && (
              <div className="max-w-4xl mx-auto px-3.5 py-2 rounded-xl bg-rose-950/40 border border-rose-400/50 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs text-rose-200">
                  <span className="w-2 h-2 rounded-full bg-rose-400 animate-ping" />
                  <span>Recording audio clip...</span>
                  <span className="font-mono tabular-nums">
                    {formatTranscriptTime(recordingClipSeconds * 1000)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleToggleAudioClipRecord()}
                  className="px-3 py-1 rounded-lg bg-rose-500/30 hover:bg-rose-500/50 border border-rose-400/60 text-xs font-medium text-white cursor-pointer"
                >
                  Stop & Attach
                </button>
              </div>
            )}

            {/* Pre-Dispatch Voice-to-Action Confirmation Card */}
            {pendingVoiceAction && !isProcessing && (
              <div
                data-testid="voice-action-confirm-card"
                className="max-w-4xl mx-auto p-3 rounded-xl bg-amber-950/30 border border-amber-400/45 shadow-lg space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/20 border border-amber-400/40 text-[10px] font-semibold uppercase tracking-wide text-amber-200">
                      <Mic className="w-3 h-3" />
                      <span>{pendingVoiceAction.label}</span>
                    </span>
                    <span className="text-[11px] text-slate-300 truncate">
                      {pendingVoiceAction.summary}
                    </span>
                  </div>
                  <span className="text-[10px] text-amber-200/80">
                    Review voice command before running
                  </span>
                </div>

                <input
                  type="text"
                  data-testid="voice-action-confirm-input"
                  value={voiceConfirmDraft}
                  onChange={(e) => {
                    const updated = e.target.value;
                    setVoiceConfirmDraft(updated);
                    setInputPrompt(updated);
                    if (!updated.trim()) {
                      isVoiceInputRef.current = false;
                      latestDictationTextRef.current = '';
                    }
                  }}
                  aria-label="Edit voice command before confirming"
                  className="w-full px-2.5 py-1.5 rounded-lg bg-black/50 border border-white/15 focus:border-amber-400/60 text-xs text-slate-100 placeholder-slate-500 focus:outline-none"
                />

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    data-testid="voice-action-cancel-button"
                    onClick={() => {
                      setPendingVoiceAction(null);
                      setVoiceConfirmDraft('');
                      isVoiceInputRef.current = false;
                      latestDictationTextRef.current = '';
                    }}
                    className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/15 text-[11px] font-medium text-slate-200 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    data-testid="voice-action-confirm-button"
                    disabled={!voiceConfirmDraft.trim()}
                    onClick={() => {
                      const confirmedText = voiceConfirmDraft.trim();
                      if (!confirmedText) return;
                      setPendingVoiceAction(null);
                      setVoiceConfirmDraft('');
                      isVoiceInputRef.current = false;
                      latestDictationTextRef.current = '';
                      void handleSendMessage(confirmedText, { bypassVoiceConfirm: true });
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-amber-500/25 hover:bg-amber-500/35 disabled:opacity-50 border border-amber-400/55 text-[11px] font-semibold text-amber-100 cursor-pointer"
                  >
                    <Check className="w-3 h-3" />
                    <span>Confirm {pendingVoiceAction.label}</span>
                  </button>
                </div>
              </div>
            )}

            {/* Main Gemini-Style Composer Box */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSendMessage();
              }}
              className="max-w-4xl mx-auto rounded-2xl bg-[#070B14] border border-white/12 focus-within:border-cyan-500/50 transition-all p-2 sm:p-2.5 space-y-2 shadow-2xl relative"
            >
              {/* Active Tool Chip, Aspect Ratio Selector & Attachment Chip */}
              {(activeToolMeta || attachedMedia) && (
                <div className="flex flex-wrap items-center gap-2 px-1.5 pt-0.5">
                  {activeToolMeta && (
                    <div
                      data-testid="active-tool-chip"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-cyan-500/15 border border-cyan-400/45 text-xs font-medium text-cyan-200"
                    >
                      <activeToolMeta.icon className="w-3.5 h-3.5" />
                      <span>{activeToolMeta.shortLabel}</span>
                      <button
                        type="button"
                        onClick={() => setActiveTool('auto')}
                        className="ml-0.5 p-0.5 rounded hover:bg-cyan-400/20 text-cyan-300 cursor-pointer"
                        aria-label={`Remove ${activeToolMeta.shortLabel} tool`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  )}

                  {activeToolMeta?.supportsAspectRatio && (
                    <div className="inline-flex items-center bg-black/50 rounded-lg border border-white/10 p-0.5 text-[11px]">
                      {(['1:1', '16:9', '9:16'] as const).map((ratio) => (
                        <button
                          key={ratio}
                          type="button"
                          onClick={() => setSelectedAspectRatio(ratio)}
                          className={`px-2 py-0.5 rounded-md cursor-pointer transition-colors ${
                            selectedAspectRatio === ratio
                              ? 'bg-cyan-500/25 text-cyan-100 font-medium'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {ratio}
                        </button>
                      ))}
                    </div>
                  )}

                  {activeFreeQuotaCount && (
                    <span className="text-[11px] text-slate-400 tabular-nums">
                      {activeFreeQuotaCount.isUnlimited
                        ? 'Unlimited · Pro'
                        : `${activeFreeQuotaCount.remaining}/${activeFreeQuotaCount.limit} Free Remaining Today`}
                    </span>
                  )}

                  {attachedMedia && (
                    <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-xl bg-white/5 border border-white/15 text-xs text-slate-200">
                      {attachedMedia.kind === 'image' && attachedMedia.dataUrl ? (
                        <img
                          src={attachedMedia.dataUrl}
                          alt={attachedMedia.name}
                          className="w-5 h-5 rounded object-cover"
                        />
                      ) : (
                        <FileAudio className="w-3.5 h-3.5 text-cyan-300" />
                      )}
                      <span className="max-w-[160px] truncate">{attachedMedia.name}</span>
                      <button
                        type="button"
                        onClick={() => setAttachedMedia(null)}
                        className="text-slate-400 hover:text-white cursor-pointer"
                        aria-label="Remove attachment"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Input Row: [+] Button + Textarea + Live Mic + Send */}
              <div className="flex items-end flex-nowrap gap-1.5 sm:gap-2 px-0.5 sm:px-1 min-w-0">
                {/* Prominent + Menu Trigger & Popover */}
                <div className="relative shrink-0" ref={plusMenuRef}>
                  <button
                    type="button"
                    data-testid="chat-plus-menu-button"
                    onClick={() => setIsPlusMenuOpen((v) => !v)}
                    disabled={isProcessing || !isOnline}
                    className={`revion-spring-btn w-9 h-9 rounded-xl flex items-center justify-center border cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                      isPlusMenuOpen
                        ? 'bg-cyan-500/25 border-cyan-400/60 text-cyan-200 rotate-45'
                        : 'bg-white/5 hover:bg-cyan-500/15 border-white/10 hover:border-cyan-400/40 text-slate-200 hover:text-cyan-200'
                    }`}
                    title={
                      !isOnline
                        ? getOfflineActionGuardMessage('media')
                        : 'Attach media or choose a creation tool'
                    }
                    aria-label="Open media and tools menu"
                  >
                    <Plus className="w-4 h-4" />
                  </button>

                  {isPlusMenuOpen && (
                    <div
                      data-testid="chat-plus-popover"
                      className="revion-popover-enter absolute bottom-12 left-0 w-[calc(100vw-2.25rem)] max-w-[20rem] sm:w-96 sm:max-w-none rounded-2xl bg-[#070C18] border border-cyan-500/35 shadow-[0_12px_40px_rgba(0,0,0,0.75)] p-3 z-50 space-y-3"
                    >
                      {/* Section 1: Attach & Capture */}
                      <div className="space-y-1.5">
                        <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400 px-1">
                          Attach & Capture
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => photoInputRef.current?.click()}
                            className="revion-spring-btn flex items-center gap-2 px-2.5 py-2 rounded-xl bg-white/[0.03] hover:bg-white/[0.08] border border-white/5 text-xs text-slate-200 cursor-pointer text-left"
                          >
                            <Upload className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                            <span>Upload Photo</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => videoInputRef.current?.click()}
                            className="revion-spring-btn flex items-center gap-2 px-2.5 py-2 rounded-xl bg-white/[0.03] hover:bg-white/[0.08] border border-white/5 text-xs text-slate-200 cursor-pointer text-left"
                          >
                            <Video className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                            <span>Upload Video</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => audioInputRef.current?.click()}
                            className="revion-spring-btn flex items-center gap-2 px-2.5 py-2 rounded-xl bg-white/[0.03] hover:bg-white/[0.08] border border-white/5 text-xs text-slate-200 cursor-pointer text-left"
                          >
                            <FileAudio className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                            <span>Upload Audio</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleOpenCamera()}
                            className="revion-spring-btn flex items-center gap-2 px-2.5 py-2 rounded-xl bg-white/[0.03] hover:bg-white/[0.08] border border-white/5 text-xs text-slate-200 cursor-pointer text-left"
                          >
                            <Camera className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                            <span>Camera Photo</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleAudioClipRecord()}
                            className="revion-spring-btn flex items-center gap-2 px-2.5 py-2 rounded-xl bg-white/[0.03] hover:bg-white/[0.08] border border-white/5 text-xs text-slate-200 cursor-pointer text-left"
                          >
                            <Mic className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                            <span>Record Audio</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleOpenInlineVaultPicker()}
                            className="revion-spring-btn flex items-center gap-2 px-2.5 py-2 rounded-xl bg-white/[0.03] hover:bg-white/[0.08] border border-white/5 text-xs text-slate-200 cursor-pointer text-left"
                          >
                            <FolderOpen className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                            <span>From Vault</span>
                          </button>
                        </div>
                      </div>

                      {/* Section 2: Create & Tools */}
                      <div className="space-y-1.5 pt-2 border-t border-white/10">
                        <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400 px-1">
                          Create & Tools
                        </div>
                        <div className="grid grid-cols-1 gap-1 max-h-56 overflow-y-auto">
                          {TOOL_OPTIONS.map((tool) => {
                            const Icon = tool.icon;
                            const isSelected = activeTool === tool.id;
                            return (
                              <button
                                key={tool.id}
                                type="button"
                                onClick={() => {
                                  setActiveTool(tool.id);
                                  if (
                                    tool.id === 'video_generate' ||
                                    tool.id === 'image_animate'
                                  ) {
                                    setSelectedAspectRatio('16:9');
                                  } else if (
                                    tool.id === 'image_generate' ||
                                    tool.id === 'image_edit'
                                  ) {
                                    setSelectedAspectRatio('1:1');
                                  }
                                  setIsPlusMenuOpen(false);
                                  textareaRef.current?.focus();
                                }}
                                className={`flex items-center gap-2.5 px-2.5 py-2 rounded-xl border text-left transition-colors cursor-pointer ${
                                  isSelected
                                    ? 'bg-cyan-500/20 border-cyan-400/50 text-white'
                                    : 'bg-white/[0.02] hover:bg-white/[0.07] border-transparent text-slate-200'
                                }`}
                              >
                                <Icon className="w-4 h-4 text-cyan-300 shrink-0" />
                                <div className="min-w-0 flex-1">
                                  <div className="text-xs font-medium">{tool.label}</div>
                                  <div className="text-[10px] text-slate-400 truncate">
                                    {tool.description}
                                  </div>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Prompt Textarea */}
                <textarea
                  ref={textareaRef}
                  value={inputPrompt}
                  onChange={handleTextareaInput}
                  onKeyDown={handleKeyDown}
                  disabled={isProcessing}
                  rows={1}
                  placeholder={
                    !isOnline
                      ? 'Offline — read-only mode until connectivity returns'
                      : isProcessing
                      ? 'Working on your request...'
                      : liveVoice?.isActive
                      ? `Live Voice (${liveVoice.status}) — speak or type to ${companionName}...`
                      : activeToolMeta
                      ? activeToolMeta.placeholder
                      : `Ask ${companionName} anything, or use + to create media...`
                  }
                  className="min-w-0 flex-1 w-full bg-transparent text-slate-100 placeholder-slate-500 text-xs sm:text-[13px] resize-none focus:outline-none min-h-[36px] max-h-[160px] leading-relaxed py-1.5"
                />

                {/* Inline Live Voice Mic Button */}
                <button
                  type="button"
                  data-testid="chat-composer-mic-button"
                  onClick={handleComposerMicClick}
                  className={`p-2 rounded-xl transition-all cursor-pointer shrink-0 border ${
                    liveVoice?.isActive
                      ? liveVoice.isMicMuted
                        ? 'bg-amber-500/25 border-amber-400 text-amber-200'
                        : liveVoice.status === 'SPEAKING'
                        ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200 animate-pulse'
                        : 'bg-cyan-500/25 border-cyan-400 text-cyan-200 shadow-[0_0_14px_rgba(0,229,255,0.4)] animate-pulse'
                      : isDictating
                      ? 'bg-rose-500/30 border-rose-500 text-rose-300 animate-pulse'
                      : 'border-transparent text-slate-400 hover:text-cyan-300 hover:bg-white/5'
                  }`}
                  title={
                    liveVoice?.isActive
                      ? `Live Voice active (${liveVoice.status})`
                      : `Talk with ${companionName}`
                  }
                  aria-label={
                    liveVoice?.isActive
                      ? `Stop Live Voice with ${companionName}`
                      : `Start Live Voice with ${companionName}`
                  }
                >
                  {liveVoice?.isMicMuted ? (
                    <MicOff className="w-4 h-4" />
                  ) : (
                    <Mic className="w-4 h-4" />
                  )}
                </button>

                {/* Send or Stop */}
                {isProcessing ? (
                  <button
                    type="button"
                    onClick={handleCancelStream}
                    className="p-2 sm:p-2.5 rounded-xl bg-rose-600/30 hover:bg-rose-600/50 text-rose-300 border border-rose-500/40 transition-all cursor-pointer shrink-0"
                    title="Cancel"
                    aria-label="Cancel"
                  >
                    <StopCircle className="w-4 h-4" />
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={!isOnline || (!inputPrompt.trim() && !attachedMedia)}
                    className={`p-2 sm:p-2.5 rounded-xl transition-all shrink-0 ${
                      isOnline && (inputPrompt.trim() || attachedMedia)
                        ? 'bg-cyan-500 hover:bg-cyan-400 text-black shadow-lg shadow-cyan-500/25 cursor-pointer active:scale-95'
                        : 'bg-white/5 text-slate-600 cursor-not-allowed'
                    }`}
                    title={!isOnline ? getOfflineActionGuardMessage('chat_send') : 'Send (Enter)'}
                    aria-label="Send message"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                )}
              </div>

              {/* Clean Footer */}
              <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-slate-500 pt-1 border-t border-white/5">
                <div className="flex items-center gap-2.5">
                  <span className="hidden sm:inline">Enter to send · Shift+Enter for new line</span>
                  <button
                    type="button"
                    onClick={handleComposerMicClick}
                    className="text-cyan-400 hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <Volume2 className="w-3 h-3" />
                    <span>
                      {liveVoice?.isActive ? `Live Voice (${liveVoice.status})` : 'Start Live Voice'}
                    </span>
                  </button>
                </div>
                <span className="tabular-nums">{inputPrompt.length} / 8000</span>
              </div>
            </form>
          </div>
        </main>
      </div>
    </div>
  );
};
