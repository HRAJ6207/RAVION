/**
 * RAVION Flagship Desktop Dashboard
 *
 * Implements the obsidian-glass, cyan-violet neon desktop command interface with
 * dynamic RIVO (Male) & RIVA (Female) companion personas while keeping 100% real
 * backend API integrations, real hardware telemetry (GET /api/hardware/profile),
 * opt-in location, mount-safe camera stream handling, real Web Audio/Speech
 * visualization, and verified SQLite backup downloads.
 */
import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  MapPin,
  RefreshCw,
  Video,
  VideoOff,
  Activity,
  AudioWaveform,
  Volume2,
  VolumeX,
  Zap,
  Globe,
  FileText,
  Search,
  Settings,
  FolderOpen,
  Terminal,
  ArrowRight,
  Mic,
  MicOff,
  ShieldCheck,
  Send,
  CheckCircle2,
  AlertCircle,
  CloudDownload,
  Loader2,
  X,
  Navigation,
  Sparkles,
  StopCircle,
  MessageSquare,
  RotateCcw,
  Plus,
  Maximize2,
  ArrowLeft,
  Palette,
  Cpu,
  Camera,
  Droplets,
  Wind,
} from 'lucide-react';

import { ProviderId, ExecutionMode } from '../packages/providers/types.ts';
import {
  formatRavionModelBadge,
  sanitizeUserFacingModelText,
} from '../shared/ravionBrandSanitizer.ts';
import { UserProfile } from '../packages/auth/types.ts';
import { ConversationTurn, ScopedMemoryIdentity } from '../packages/memory/conversationStore.ts';
import {
  clearChatUrlParams,
  createFreshSessionId,
  filterOutDeletedSessions,
  isSessionTombstoned,
  readChatUrlSessionParam,
  readDeletedSessionTombstones,
  readStoredActiveSessionId,
  recordDeletedSessionTombstone,
  writeStoredActiveSessionId,
} from '../packages/memory/threadManagement.ts';
import { routeDirectChatMediaIntent } from '../packages/capabilities/chatIntentDetector.ts';
import { AsyncJob, MediaAsset } from '../packages/capabilities/types.ts';
import { capabilityClient } from '../services/capabilityClient.ts';
import {
  intelligenceClient,
  HardwareProfileResponse,
  EnvironmentWeatherResponse,
  ImageAttachmentPayload,
} from '../services/intelligenceClient.ts';
import {
  vionEngine,
  resolveCompanionDisplayName,
  getCompanionWakeWord,
  getCompanionStatusLabel,
} from '../packages/vion/stateEngine.ts';
import { VionPersona } from '../packages/vion/types.ts';
import { WorldTimeCard } from './DashboardClockCards.tsx';
import { NavSectionKey } from './LeftNavigationRail.tsx';
import { ChatWorkspace } from './ChatWorkspace.tsx';
import { AutomationWorkflowPanel } from './AutomationWorkflowPanel.tsx';
import { SettingsControlPanel, SettingsTabKey } from './SettingsControlPanel.tsx';
import { DailyBriefingCard } from './DailyBriefingCard.tsx';
import { AppearancePreferences, DEFAULT_APPEARANCE_PREFERENCES } from '../shared/appearancePreferences.ts';
import {
  CompanionStageMode,
  loadCompanionStageMode,
  resolveCompanionStageState,
  subscribeCompanionStageMode,
} from '../shared/companionStagePreferences.ts';
import { ExpressiveCompanionStage } from './stage/ExpressiveCompanionStage.tsx';
import { ParallaxTiltCard } from './ParallaxTiltCard.tsx';
import {
  cancelCompanionSpeech,
  describeMediaPermissionError,
} from '../utils/companionSpeech.ts';
import {
  useLiveVoiceSession,
  upsertLiveVoiceTurn,
  EQ_BAR_COUNT,
  LiveVoiceSessionController,
} from '../hooks/useLiveVoiceSession.ts';
import { LiveLocationMapCard } from './LiveLocationMapCard.tsx';
import { ResolvedPlaceSelection } from '../hooks/usePlacesAutocomplete.ts';
import { useFirebase } from '../contexts/FirebaseContext.tsx';
import { authProvider } from '../packages/auth/localSovereignAuthProvider.ts';
import {
  detectWakeWordPhrase,
  getMicPermissionFallbackText,
  resolveWakeWordState,
  WAKE_WORD_STATE_META,
} from '../packages/voice/wakeWordState.ts';

export interface DashboardProps {
  activeSection?: NavSectionKey;
  onSelectSection?: (section: NavSectionKey | string) => void;
  settingsInitialTab?: SettingsTabKey;
  onOpenMemoryModal: () => void;
  onOpenWorkspaceModal: () => void;
  onOpenHologramModal: () => void;
  onOpenCapabilityModal?: () => void;
  onOpenMediaModal?: () => void;
  onOpenNotesModal?: () => void;
  onOpenAgentModal?: () => void;
  onOpenLocalModal?: () => void;
  selectedProvider: ProviderId;
  onSelectProvider?: (id: ProviderId) => void;
  geminiConfigured: boolean;
  localStatus?: string;
  storagePersistence?: string;
  user?: UserProfile | null;
  onOpenCompanionSettings?: () => void;
  onOpenChat?: () => void;
  onQuickAsk?: (prompt: string) => void;
  pendingPrompt?: string;
  onPendingPromptConsumed?: () => void;
  onLocalEndpointUpdated?: () => void;
  locationLabel?: string | null;
  onLocationLabelChange?: (label: string | null) => void;
  weatherData?: EnvironmentWeatherResponse | null;
  onWeatherDataChange?: (
    weather: EnvironmentWeatherResponse | null,
    query?: { lat?: number; lon?: number; city?: string }
  ) => void;
  locationEditorTrigger?: number;
  onTogglePersona?: () => void;
  onOpenUpgradeModal?: () => void;
  appearancePreferences?: AppearancePreferences;
  onUpdateAppearancePreferences?: (next: AppearancePreferences) => void;
  defaultExpandBriefing?: boolean;
}

interface GeoPositionState {
  status: 'idle' | 'requesting' | 'active' | 'denied' | 'unavailable';
  latitude?: number;
  longitude?: number;
  accuracyMeters?: number;
  errorMessage?: string;
}

export const Dashboard: React.FC<DashboardProps> = ({
  activeSection = 'home',
  onSelectSection,
  settingsInitialTab = 'overview',
  onOpenMemoryModal,
  onOpenWorkspaceModal,
  onOpenCapabilityModal,
  onOpenMediaModal,
  onOpenNotesModal,
  onOpenAgentModal,
  onOpenLocalModal,
  selectedProvider,
  onSelectProvider,
  geminiConfigured,
  localStatus = 'LOCAL_RUNTIME_UNAVAILABLE',
  storagePersistence = 'SQLITE_DURABLE',
  user,
  onOpenCompanionSettings,
  onOpenChat,
  pendingPrompt,
  onPendingPromptConsumed,
  onLocalEndpointUpdated,
  locationLabel = null,
  onLocationLabelChange,
  weatherData = null,
  onWeatherDataChange,
  locationEditorTrigger = 0,
  onTogglePersona,
  onOpenUpgradeModal,
  appearancePreferences = DEFAULT_APPEARANCE_PREFERENCES,
  onUpdateAppearancePreferences,
  defaultExpandBriefing = false,
}) => {
  const {
    firebaseUser,
    syncConversationTurn,
    syncMediaAssetMetadata,
    loadCloudSessionTurns,
  } = useFirebase();

  // Synced companion persona ('female' = RIVA | 'male' = RIVO)
  const [persona, setPersona] = useState<VionPersona>(
    user?.companionPreferences?.persona || vionEngine.getPersona()
  );
  const [stageMode, setStageMode] = useState<CompanionStageMode>(() =>
    loadCompanionStageMode(user?.id)
  );
  useEffect(() => {
    setStageMode(loadCompanionStageMode(user?.id));
    return subscribeCompanionStageMode((next) => setStageMode(next));
  }, [user?.id]);
  const [quickPrompt, setQuickPrompt] = useState<string>('');
  const [liveChatInput, setLiveChatInput] = useState<string>('');

  // Inline Active Session, Live Chat Stream & History state
  const [activeSessionId, setActiveSessionId] = useState<string>(
    () =>
      readChatUrlSessionParam(user?.id) ||
      readStoredActiveSessionId(user?.id) ||
      createFreshSessionId()
  );
  useEffect(() => {
    if (!user?.id) return;
    if (isSessionTombstoned(user.id, activeSessionId)) {
      clearChatUrlParams();
      const freshId = createFreshSessionId();
      setActiveSessionId(freshId);
      setInlineTurns([]);
      setRecentTurns([]);
      writeStoredActiveSessionId(user.id, freshId);
      return;
    }
    writeStoredActiveSessionId(user.id, activeSessionId);
  }, [user?.id, activeSessionId]);
  const [inlineTurns, setInlineTurns] = useState<ConversationTurn[]>([]);
  const [isStreamingInline, setIsStreamingInline] = useState<boolean>(false);
  const [inlineStreamDelta, setInlineStreamDelta] = useState<string>('');
  const [inlineError, setInlineError] = useState<{
    code?: string;
    message: string;
    providerId?: string;
  } | null>(null);
  const [lastInlinePrompt, setLastInlinePrompt] = useState<string>('');
  const [inlineExecutionMeta, setInlineExecutionMeta] = useState<{
    providerId?: string;
    executionMode?: ExecutionMode;
    model?: string;
  } | null>(null);
  const [historyRefreshTick, setHistoryRefreshTick] = useState<number>(0);
  const inlineChatEndRef = useRef<HTMLDivElement | null>(null);
  const consumedPendingPromptRef = useRef<string | null>(null);

  // Camera state with mount-safe MediaStream ref binding & snapshot vision prompt
  const [isCameraActive, setIsCameraActive] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [videoStream, setVideoStream] = useState<MediaStream | null>(null);
  const [cameraQuestion, setCameraQuestion] = useState<string>('');
  const [isCapturingSnapshot, setIsCapturingSnapshot] = useState<boolean>(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const activeStreamRef = useRef<MediaStream | null>(null);

  // Real hardware profile from GET /api/hardware/profile
  const [hardwareProfile, setHardwareProfile] = useState<HardwareProfileResponse | null>(null);
  const [hardwareError, setHardwareError] = useState<boolean>(false);

  // Opt-in location & Open-Meteo ambient weather state (zero fake hardcoded city/weather)
  const [geoState, setGeoState] = useState<GeoPositionState>({ status: 'idle' });
  const [isLocationEditorOpen, setIsLocationEditorOpen] = useState<boolean>(false);
  const [manualCityInput, setManualCityInput] = useState<string>(locationLabel || '');
  const [isLoadingWeather, setIsLoadingWeather] = useState<boolean>(false);
  const [weatherError, setWeatherError] = useState<string | null>(null);

  // Real SQLite recent conversation turns for Transcription & Live Chat preview
  const [recentTurns, setRecentTurns] = useState<ConversationTurn[]>([]);
  const compactChatScrollRef = useRef<HTMLDivElement | null>(null);
  const isStreamingRef = useRef<boolean>(false);
  const liveVoiceRef = useRef<LiveVoiceSessionController | null>(null);
  const handleSendInlinePromptRef = useRef<
    | ((
        promptText: string,
        options?: {
          speakReply?: boolean;
          rearmHandsFreeAfterSpeech?: boolean;
          imageAttachment?: ImageAttachmentPayload;
          providerOverride?: ProviderId;
        }
      ) => Promise<void>)
    | null
  >(null);

  // Verified SQLite backup download state & toast
  const [isBackingUp, setIsBackingUp] = useState<boolean>(false);
  const [backupToast, setBackupToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Shared inline Live Voice session (persists cleanly across switching between Home and Chat mid-call)
  const liveVoice = useLiveVoiceSession({
    persona,
    companionNameOverride: user?.companionPreferences?.companionName,
    sessionId: activeSessionId,
    locationLabel,
    geminiConfigured,
    selectedProvider,
    isStreamingReply: isStreamingInline,
    onTurnSaved: (saved) => {
      let nextCount = 1;
      setInlineTurns((prev) => {
        const updated = upsertLiveVoiceTurn(prev, saved);
        nextCount = updated.length;
        setRecentTurns(updated.slice(-2));
        return updated;
      });
      if (firebaseUser?.emailVerified && saved.text.trim() && !isSessionTombstoned(user?.id, activeSessionId)) {
        const activeName = resolveCompanionDisplayName(
          persona,
          user?.companionPreferences?.companionName
        );
        void syncConversationTurn(
          activeSessionId,
          {
            id: saved.turnId,
            role: saved.role,
            content: saved.text,
            providerId: 'gemini',
            model: saved.model,
          },
          {
            persona,
            companionName: activeName,
            turnCount: nextCount,
          }
        );
      }
      setHistoryRefreshTick((t) => t + 1);
    },
    onSubmitFallbackTranscript: (transcript) => {
      if (handleSendInlinePromptRef.current) {
        return handleSendInlinePromptRef.current(transcript, {
          speakReply: true,
          rearmHandsFreeAfterSpeech: true,
        });
      }
    },
    onCancelActiveTextStream: () => {
      intelligenceClient.cancelActiveStream();
      isStreamingRef.current = false;
      setIsStreamingInline(false);
      setInlineStreamDelta('');
    },
  });
  liveVoiceRef.current = liveVoice;

  useEffect(() => {
    isStreamingRef.current = isStreamingInline;
  }, [isStreamingInline]);

  // Sync persona with user profile & vionEngine
  useEffect(() => {
    const profilePersona = user?.companionPreferences?.persona;
    if (profilePersona) {
      setPersona(profilePersona);
    }
    const unsub = vionEngine.subscribe((_state, _meta, nextPersona) => {
      setPersona(nextPersona);
    });
    return unsub;
  }, [user?.companionPreferences?.persona]);

  // Open location editor when triggered from TopNavigation Location pill
  useEffect(() => {
    if (locationEditorTrigger > 0) {
      setManualCityInput(locationLabel || '');
      setIsLocationEditorOpen(true);
    }
  }, [locationEditorTrigger, locationLabel]);

  // Mount-safe MediaStream binding for Camera Feed (+ optional <=1 FPS frame feed to active Live call)
  const syncCameraVideoElement = liveVoice.syncCameraVideoElement;
  useEffect(() => {
    activeStreamRef.current = videoStream;
    const videoEl = videoRef.current;
    if (isCameraActive && videoStream && videoEl) {
      videoEl.srcObject = videoStream;
      videoEl.play().catch(() => {});
      syncCameraVideoElement(videoEl, true);
    } else if (videoEl && !isCameraActive) {
      videoEl.srcObject = null;
      syncCameraVideoElement(null, false);
    }
  }, [isCameraActive, videoStream, liveVoice.transportState, syncCameraVideoElement]);

  useEffect(() => {
    return () => {
      if (activeStreamRef.current) {
        activeStreamRef.current.getTracks().forEach((track) => track.stop());
        activeStreamRef.current = null;
      }
    };
  }, []);

  // Poll real host hardware profile from GET /api/hardware/profile
  useEffect(() => {
    if (!user?.id || !authProvider.getCurrentSession()) return;
    let cancelled = false;

    const loadHardware = async () => {
      if (!authProvider.getCurrentSession()) return;
      const profile = await intelligenceClient.getHardwareProfile();
      if (cancelled) return;
      if (profile) {
        setHardwareProfile(profile);
        setHardwareError(false);
      } else {
        setHardwareError(true);
      }
    };

    loadHardware();
    const pollInterval = setInterval(loadHardware, 5000);
    return () => {
      cancelled = true;
      clearInterval(pollInterval);
    };
  }, [user?.id]);

  // Load active SQLite session turns for inline Dashboard chat & Transcription preview
  const buildScopedIdentity = useCallback(
    (sessionIdOverride?: string): ScopedMemoryIdentity => ({
      tenantId: 'default_tenant',
      userId: user?.id || 'operator',
      workspaceId: 'ravion_main',
      sessionId: sessionIdOverride || activeSessionId,
    }),
    [user?.id, activeSessionId]
  );

  useEffect(() => {
    let cancelled = false;
    const loadActiveSession = async () => {
      if (!user?.id) return;
      const targetSessionId = activeSessionId;
      if (isSessionTombstoned(user.id, targetSessionId)) {
        clearChatUrlParams();
        setInlineTurns([]);
        setRecentTurns([]);
        const freshId = createFreshSessionId();
        setActiveSessionId(freshId);
        writeStoredActiveSessionId(user.id, freshId);
        return;
      }
      try {
        const turns = await intelligenceClient.getSessionHistory(buildScopedIdentity(targetSessionId));
        if (cancelled || isSessionTombstoned(user.id, targetSessionId)) return;
        setInlineTurns(turns);
        if (turns.length > 0) {
          setRecentTurns(turns.slice(-2));
        } else {
          // Hydrate from Cloud Firestore first when local SQLite has no turns (skip deleted threads!)
          if (firebaseUser?.emailVerified && !isSessionTombstoned(user.id, targetSessionId)) {
            const cloudTurns = await loadCloudSessionTurns(targetSessionId, 60);
            if (!cancelled && !isSessionTombstoned(user.id, targetSessionId) && cloudTurns.length > 0) {
              const hydrated: ConversationTurn[] = cloudTurns.map((t, idx) => ({
                id: t.id || `cloud_${idx}`,
                role: t.role,
                content: t.content,
                timestamp: Date.now() - (cloudTurns.length - idx) * 1000,
                providerId: t.providerId,
                model: t.model,
              }));
              setInlineTurns(hydrated);
              setRecentTurns(hydrated.slice(-2));
              return;
            }
          }
          const sessions = await intelligenceClient.listSessions({
            tenantId: 'default_tenant',
            userId: user.id,
            workspaceId: 'ravion_main',
          });
          const tombstones = readDeletedSessionTombstones(user.id);
          const safeSessions = filterOutDeletedSessions(sessions, tombstones);
          if (cancelled || safeSessions.length === 0) return;
          const latestTurns = await intelligenceClient.getSessionHistory({
            tenantId: 'default_tenant',
            userId: user.id,
            workspaceId: 'ravion_main',
            sessionId: safeSessions[0].sessionId,
          });
          if (!cancelled && !isSessionTombstoned(user.id, safeSessions[0].sessionId)) {
            setRecentTurns(latestTurns.slice(-2));
          }
        }
      } catch {
        // Ignore transient history error
      }
    };
    loadActiveSession();
    return () => {
      cancelled = true;
    };
  }, [user?.id, activeSessionId, buildScopedIdentity, firebaseUser?.emailVerified, loadCloudSessionTurns]);

  // Auto-scroll inline chat box & compact LIVE CHAT panel on new turns, streaming tokens, or live voice transcripts
  useEffect(() => {
    inlineChatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    if (compactChatScrollRef.current) {
      compactChatScrollRef.current.scrollTop = compactChatScrollRef.current.scrollHeight;
    }
  }, [
    inlineTurns.length,
    inlineStreamDelta,
    inlineError,
    liveVoice.liveUserTranscript,
    liveVoice.liveAssistantTranscript,
  ]);

  // Toggle Live Camera (attaches stream in mount-safe useEffect, cleanly stops tracks when off)
  const handleToggleCamera = async () => {
    setCameraError(null);
    if (isCameraActive) {
      if (videoStream) {
        videoStream.getTracks().forEach((track) => track.stop());
      }
      if (activeStreamRef.current && activeStreamRef.current !== videoStream) {
        activeStreamRef.current.getTracks().forEach((track) => track.stop());
      }
      activeStreamRef.current = null;
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
      setVideoStream(null);
      setIsCameraActive(false);
      return;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError('Camera API is unavailable in this browser or context.');
      setIsCameraActive(false);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      setVideoStream(stream);
      setIsCameraActive(true);
    } catch (err) {
      setCameraError(describeMediaPermissionError(err, 'camera'));
      setIsCameraActive(false);
    }
  };

  // Capture JPEG snapshot from active <video> via <canvas> and send to Gemini Vision
  const handleCaptureAndAsk = async () => {
    setCameraError(null);
    const videoEl = videoRef.current;
    if (!isCameraActive || !videoEl || videoEl.videoWidth === 0 || videoEl.videoHeight === 0) {
      setCameraError('Camera stream is still initializing — wait a moment and try again.');
      return;
    }
    if (isStreamingRef.current) return;

    setIsCapturingSnapshot(true);
    try {
      const maxDim = 1024;
      const scale = Math.min(1, maxDim / Math.max(videoEl.videoWidth, videoEl.videoHeight));
      const targetWidth = Math.max(1, Math.round(videoEl.videoWidth * scale));
      const targetHeight = Math.max(1, Math.round(videoEl.videoHeight * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        setCameraError('Unable to initialize snapshot canvas.');
        return;
      }
      ctx.drawImage(videoEl, 0, 0, targetWidth, targetHeight);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
      const base64Payload = dataUrl.replace(/^data:image\/jpeg;base64,/, '');

      const question =
        cameraQuestion.trim() ||
        'What do you see in this camera frame? Describe the key details clearly.';
      setCameraQuestion('');

      await handleSendInlinePrompt(question, {
        imageAttachment: {
          mimeType: 'image/jpeg',
          dataBase64: base64Payload,
        },
        providerOverride: geminiConfigured ? 'gemini' : selectedProvider,
      });
    } catch (err) {
      setCameraError(
        (err as Error)?.message || 'Failed to capture camera snapshot.'
      );
    } finally {
      setIsCapturingSnapshot(false);
    }
  };

  // Opt-in Browser Geolocation request + Open-Meteo real ambient weather fetch
  const handleRequestDeviceLocation = () => {
    setWeatherError(null);
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGeoState({
        status: 'unavailable',
        errorMessage: 'Browser Geolocation API is unavailable.',
      });
      return;
    }

    setGeoState((prev) => ({ ...prev, status: 'requesting', errorMessage: undefined }));
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lon = pos.coords.longitude;
        const coordLabel = `${lat.toFixed(2)}°, ${lon.toFixed(2)}°`;
        setGeoState({
          status: 'active',
          latitude: lat,
          longitude: lon,
          accuracyMeters: Math.round(pos.coords.accuracy),
        });
        onLocationLabelChange?.(coordLabel);
        setManualCityInput(coordLabel);
        setIsLocationEditorOpen(false);

        setIsLoadingWeather(true);
        const weatherRes = await intelligenceClient.getEnvironmentWeather({ lat, lon });
        setIsLoadingWeather(false);
        if (weatherRes.data) {
          onWeatherDataChange?.(weatherRes.data, { lat, lon });
          setWeatherError(null);
        } else if (weatherRes.error) {
          setWeatherError(weatherRes.error);
        }
      },
      (err) => {
        setGeoState({
          status: err.code === err.PERMISSION_DENIED ? 'denied' : 'unavailable',
          errorMessage: describeMediaPermissionError(
            {
              name: err.code === err.PERMISSION_DENIED ? 'NotAllowedError' : 'PositionError',
              message: err.message,
            },
            'location'
          ),
        });
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
    );
  };

  // Manual City Search + Open-Meteo geocoding & live ambient weather fetch
  const handleSaveManualLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    setWeatherError(null);
    const cleaned = manualCityInput.trim();
    if (!cleaned) {
      onLocationLabelChange?.(null);
      onWeatherDataChange?.(null);
      setIsLocationEditorOpen(false);
      return;
    }

    setIsLoadingWeather(true);
    const weatherRes = await intelligenceClient.getEnvironmentWeather({ city: cleaned });
    setIsLoadingWeather(false);

    if (weatherRes.data) {
      const resolvedLabel = weatherRes.data.locationLabel || cleaned;
      onLocationLabelChange?.(resolvedLabel);
      onWeatherDataChange?.(weatherRes.data, {
        lat: weatherRes.data.latitude,
        lon: weatherRes.data.longitude,
        city: resolvedLabel,
      });
      setManualCityInput(resolvedLabel);
      setIsLocationEditorOpen(false);
    } else {
      setWeatherError(weatherRes.error || 'Could not resolve city weather.');
      onLocationLabelChange?.(cleaned);
    }
  };

  // Resolved Google Places selection -> update coordinates, label, and fetch live ambient weather
  const handleSelectResolvedPlace = async (place: ResolvedPlaceSelection) => {
    setWeatherError(null);
    setGeoState({
      status: 'active',
      latitude: place.lat,
      longitude: place.lng,
    });
    onLocationLabelChange?.(place.label);
    setManualCityInput(place.label);
    setIsLocationEditorOpen(false);

    setIsLoadingWeather(true);
    const weatherRes = await intelligenceClient.getEnvironmentWeather({
      lat: place.lat,
      lon: place.lng,
    });
    setIsLoadingWeather(false);

    if (weatherRes.data) {
      onWeatherDataChange?.(weatherRes.data, {
        lat: place.lat,
        lon: place.lng,
        city: place.label,
      });
    } else if (weatherRes.error) {
      setWeatherError(weatherRes.error);
    }
  };



  // Real SQLite VACUUM INTO backup trigger -> browser download
  const handleTriggerBackup = async () => {
    if (isBackingUp) return;
    setIsBackingUp(true);
    setBackupToast(null);
    try {
      const { blob, filename, sizeBytes } = await intelligenceClient.downloadStorageBackup();
      const downloadUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = downloadUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(downloadUrl);

      const kb = Math.max(1, Math.round(sizeBytes / 1024));
      setBackupToast({
        type: 'success',
        message: `Verified SQLite backup downloaded (${filename}, ${kb} KB).`,
      });
    } catch (err) {
      setBackupToast({
        type: 'error',
        message: (err as Error)?.message || 'Failed to download SQLite backup.',
      });
    } finally {
      setIsBackingUp(false);
      setTimeout(() => setBackupToast(null), 4500);
    }
  };

  const handleSendInlinePrompt = useCallback(
    async (
      promptText: string,
      options?: {
        speakReply?: boolean;
        rearmHandsFreeAfterSpeech?: boolean;
        imageAttachment?: ImageAttachmentPayload;
        providerOverride?: ProviderId;
      }
    ) => {
      const trimmed = promptText.trim();
      if (!trimmed || isStreamingRef.current) return;

      const providerToUse = options?.providerOverride || selectedProvider;

      setInlineError(null);
      setLastInlinePrompt(trimmed);
      setIsStreamingInline(true);
      isStreamingRef.current = true;
      setInlineStreamDelta('');

      const optimisticUserTurn: ConversationTurn = {
        id: `local_u_${Date.now()}`,
        role: 'user',
        content: options?.imageAttachment ? `[Camera Snapshot] ${trimmed}` : trimmed,
        timestamp: Date.now(),
      };
      setInlineTurns((prev) => [...prev, optimisticUserTurn]);

      // Direct Chat-Intent Router: invoke governed media capability contracts
      // for image generate/edit/animate, video, and music prompts in Home RIVO/RIVA chat.
      // Camera snapshot attachments bypass this block so vision analysis continues normally.
      const directMediaRoute = !options?.imageAttachment
        ? routeDirectChatMediaIntent({ prompt: trimmed })
        : null;
      if (directMediaRoute?.shouldInvokeMedia && directMediaRoute.action) {
        const scopedIdentity = buildScopedIdentity();
        const findRecentInlineImage = (): { assetId: string; mimeType: string } | undefined => {
          for (let i = inlineTurns.length - 1; i >= 0; i--) {
            const meta = inlineTurns[i]?.metadata as
              | { kind?: string; asset?: { assetId?: string; mimeType?: string } }
              | undefined;
            if (meta?.kind === 'image' && meta.asset?.assetId) {
              return {
                assetId: meta.asset.assetId,
                mimeType: meta.asset.mimeType || 'image/png',
              };
            }
          }
          return undefined;
        };

        const commitInlineMediaTurn = (
          replyTurn: ConversationTurn,
          executionMode: ExecutionMode
        ) => {
          setIsStreamingInline(false);
          isStreamingRef.current = false;
          setInlineStreamDelta('');
          setInlineExecutionMeta({
            providerId: (replyTurn.providerId || providerToUse) as ProviderId,
            executionMode,
            model: replyTurn.model,
          });
          setInlineTurns((prev) => [...prev, replyTurn]);
          setRecentTurns([optimisticUserTurn, replyTurn]);
          if (firebaseUser?.emailVerified && !isSessionTombstoned(user?.id, activeSessionId)) {
            const activeName = resolveCompanionDisplayName(
              persona,
              user?.companionPreferences?.companionName
            );
            void syncConversationTurn(
              activeSessionId,
              { id: optimisticUserTurn.id, role: 'user', content: optimisticUserTurn.content },
              { persona, companionName: activeName, turnCount: Math.max(1, inlineTurns.length + 1) }
            );
            void syncConversationTurn(
              activeSessionId,
              {
                id: replyTurn.id,
                role: 'assistant',
                content: replyTurn.content,
                providerId: replyTurn.providerId,
                model: replyTurn.model,
              },
              { persona, companionName: activeName, turnCount: inlineTurns.length + 2 }
            );
          }
          setHistoryRefreshTick((t) => t + 1);
          if (options?.speakReply) {
            liveVoiceRef.current?.speakFallbackReply(
              replyTurn.content,
              options.rearmHandsFreeAfterSpeech !== false
            );
          }
        };

        const buildAssetReplyTurn = (
          asset: MediaAsset,
          capabilityId: string,
          kind: 'image' | 'video' | 'music',
          replyText: string
        ): ConversationTurn => {
          void syncMediaAssetMetadata(asset);
          const badgeLabel = formatRavionModelBadge(
            asset.modelOrService,
            asset.providerId,
            asset.metadata
          );
          return {
            id: `local_media_${Date.now()}`,
            role: 'assistant',
            content: sanitizeUserFacingModelText(replyText),
            timestamp: Date.now(),
            providerId: asset.providerId,
            model: asset.modelOrService,
            metadata: {
              kind,
              capabilityId,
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
              badgeLabel,
              vaultSaved: true,
            },
          };
        };

        try {
          if (directMediaRoute.action === 'media.image.generate') {
            const genRes = await capabilityClient.invokeCapability<MediaAsset>(
              'media.image.generate',
              { prompt: directMediaRoute.prompt, aspectRatio: directMediaRoute.aspectRatio },
              scopedIdentity,
              true
            );
            if (!genRes.success || !genRes.result) {
              throw new Error(genRes.error || 'Image generation failed.');
            }
            const asset = genRes.result;
            commitInlineMediaTurn(
              buildAssetReplyTurn(
                asset,
                'media.image.generate',
                'image',
                `Created an image for "${directMediaRoute.prompt}".`
              ),
              asset.isSimulated ? 'SIMULATED_MOCK' : 'REMOTE_CLOUD'
            );
            return;
          }

          if (directMediaRoute.action === 'media.image.edit') {
            const sourceImg = findRecentInlineImage();
            if (!sourceImg) {
              commitInlineMediaTurn(
                {
                  id: `local_media_guide_${Date.now()}`,
                  role: 'assistant',
                  content:
                    'Attach a photo using the `+` button in Chat (or generate an image first), then tell me how you want to edit it.',
                  timestamp: Date.now(),
                },
                'REMOTE_CLOUD'
              );
              return;
            }
            const editRes = await capabilityClient.invokeCapability<MediaAsset>(
              'media.image.edit',
              {
                sourceAssetId: sourceImg.assetId,
                sourceImageMimeType: sourceImg.mimeType,
                instructions: directMediaRoute.prompt,
                aspectRatio: directMediaRoute.aspectRatio,
                preserveOriginal: true,
              },
              scopedIdentity,
              true
            );
            if (!editRes.success || !editRes.result) {
              throw new Error(editRes.error || 'Image edit failed.');
            }
            const asset = editRes.result;
            commitInlineMediaTurn(
              buildAssetReplyTurn(
                asset,
                'media.image.edit',
                'image',
                `Updated the image with your edits ("${directMediaRoute.prompt}").`
              ),
              asset.isSimulated ? 'SIMULATED_MOCK' : 'REMOTE_CLOUD'
            );
            return;
          }

          let payload: Record<string, unknown>;
          if (directMediaRoute.action === 'media.image.animate') {
            const sourceImg = findRecentInlineImage();
            if (!sourceImg) {
              commitInlineMediaTurn(
                {
                  id: `local_media_guide_${Date.now()}`,
                  role: 'assistant',
                  content:
                    'Attach a photo using the `+` button in Chat (or generate an image first), and I will animate it into a clip for you.',
                  timestamp: Date.now(),
                },
                'REMOTE_CLOUD'
              );
              return;
            }
            payload = {
              sourceAssetId: sourceImg.assetId,
              sourceImageMimeType: sourceImg.mimeType,
              animationInstruction: directMediaRoute.prompt,
              aspectRatio: directMediaRoute.aspectRatio,
            };
          } else if (directMediaRoute.action === 'media.video.generate') {
            payload = {
              prompt: directMediaRoute.prompt,
              aspectRatio: directMediaRoute.aspectRatio,
              durationSeconds: 6,
            };
          } else {
            payload = {
              description: directMediaRoute.prompt,
              durationSeconds: 30,
            };
          }

          const startRes = await capabilityClient.invokeCapability<AsyncJob<MediaAsset>>(
            directMediaRoute.action,
            payload,
            scopedIdentity,
            true
          );
          if (!startRes.success || !startRes.result) {
            throw new Error(startRes.error || 'Could not start media generation.');
          }

          let latestJob = startRes.result;
          const deadline = Date.now() + 20_000;
          while (
            (latestJob.status === 'QUEUED' || latestJob.status === 'PROCESSING') &&
            Date.now() < deadline
          ) {
            await new Promise((r) => setTimeout(r, 400));
            const polled = (await capabilityClient.getJob(latestJob.jobId)) as AsyncJob<MediaAsset> | null;
            if (!polled) break;
            latestJob = polled;
          }

          if (latestJob.status === 'TIER_UPGRADE_REQUIRED') {
            const upgradeMsg = sanitizeUserFacingModelText(
              latestJob.error?.message ||
                'Daily free allowance reached for this studio tool. Upgrade to RAVION Pro or retry after 00:00 UTC.'
            );
            commitInlineMediaTurn(
              {
                id: `local_quota_${Date.now()}`,
                role: 'assistant',
                content: upgradeMsg,
                timestamp: Date.now(),
                metadata: {
                  kind: 'tier_upgrade',
                  capabilityId: directMediaRoute.action,
                  badgeLabel: 'QUOTA REACHED',
                  tierUpgrade: {
                    capabilityId: directMediaRoute.action,
                    message: upgradeMsg,
                    jobId: latestJob.jobId,
                  },
                },
              },
              'REMOTE_CLOUD'
            );
            return;
          }

          if (latestJob.status === 'COMPLETED' && latestJob.resultAsset) {
            const asset = latestJob.resultAsset;
            const kind = asset.type === 'MUSIC' || asset.type === 'AUDIO' ? 'music' : 'video';
            commitInlineMediaTurn(
              buildAssetReplyTurn(
                asset,
                directMediaRoute.action,
                kind,
                kind === 'music'
                  ? `Composed your music track for "${directMediaRoute.prompt}".`
                  : `Generated your ${
                      directMediaRoute.action === 'media.image.animate' ? 'animated clip' : 'video'
                    } for "${directMediaRoute.prompt}".`
              ),
              asset.isSimulated ? 'SIMULATED_MOCK' : 'REMOTE_CLOUD'
            );
            return;
          }

          if (latestJob.status === 'FAILED') {
            throw new Error(latestJob.error?.message || 'Media generation failed.');
          }

          commitInlineMediaTurn(
            {
              id: `local_media_pending_${Date.now()}`,
              role: 'assistant',
              content:
                'Started your studio media job. Open Chat or Media Vault to check the finished asset.',
              timestamp: Date.now(),
              metadata: {
                kind: directMediaRoute.action === 'media.music.generate' ? 'music' : 'video',
                capabilityId: directMediaRoute.action,
                jobId: latestJob.jobId,
                badgeLabel: 'PROCESSING',
              },
            },
            'REMOTE_CLOUD'
          );
        } catch (err) {
          setIsStreamingInline(false);
          isStreamingRef.current = false;
          setInlineStreamDelta('');
          const safeMsg = sanitizeUserFacingModelText(
            (err as Error)?.message || 'Unable to generate media right now.'
          );
          setInlineError({
            code: 'MEDIA_GENERATION_FAILED',
            message: safeMsg,
            providerId: providerToUse,
          });
        }
        return;
      }

      await intelligenceClient.sendStreamRequest(
        trimmed,
        buildScopedIdentity(),
        providerToUse,
        {
          onDelta: (deltaText, chunk) => {
            setInlineStreamDelta((prev) => prev + deltaText);
            if (chunk?.providerId || chunk?.executionMode || chunk?.model) {
              setInlineExecutionMeta((prev) => ({
                ...prev,
                providerId: chunk.providerId || prev?.providerId,
                executionMode: chunk.executionMode || prev?.executionMode,
                model: chunk.model || prev?.model,
              }));
            }
          },
          onDone: (fullText, sessionTurns, finalResponse) => {
            setIsStreamingInline(false);
            isStreamingRef.current = false;
            setInlineStreamDelta('');
            if (finalResponse) {
              setInlineExecutionMeta({
                providerId: finalResponse.providerId,
                executionMode: finalResponse.executionMode,
                model: finalResponse.model,
              });
            }
            const resolvedReply = (fullText || finalResponse?.text || '').trim();
            let syncedTurnsCount = 2;
            if (sessionTurns && sessionTurns.length > 0) {
              setInlineTurns(sessionTurns);
              setRecentTurns(sessionTurns.slice(-2));
              syncedTurnsCount = sessionTurns.length;
            } else if (resolvedReply) {
              const replyTurn: ConversationTurn = {
                id: `local_a_${Date.now()}`,
                role: 'assistant',
                content: resolvedReply,
                timestamp: Date.now(),
                providerId: finalResponse?.providerId || providerToUse,
                model: finalResponse?.model,
              };
              setInlineTurns((prev) => {
                syncedTurnsCount = prev.length + 1;
                return [...prev, replyTurn];
              });
              setRecentTurns([optimisticUserTurn, replyTurn]);
            }
            if (firebaseUser?.emailVerified) {
              const activeName = resolveCompanionDisplayName(
                persona,
                user?.companionPreferences?.companionName
              );
              const cloudUserTurn =
                sessionTurns && sessionTurns.length >= 2
                  ? sessionTurns[sessionTurns.length - 2]
                  : optimisticUserTurn;
              const cloudAssistantTurn =
                sessionTurns && sessionTurns.length >= 1
                  ? sessionTurns[sessionTurns.length - 1]
                  : null;
              if (!isSessionTombstoned(user?.id, activeSessionId)) {
              void syncConversationTurn(
                activeSessionId,
                {
                  id: cloudUserTurn.id,
                  role: 'user',
                  content: cloudUserTurn.content,
                },
                {
                  persona,
                  companionName: activeName,
                  turnCount: Math.max(1, syncedTurnsCount - 1),
                }
              );
              if (resolvedReply) {
                void syncConversationTurn(
                  activeSessionId,
                  {
                    id: cloudAssistantTurn?.role === 'assistant' ? cloudAssistantTurn.id : `turn_a_${Date.now()}`,
                    role: 'assistant',
                    content: resolvedReply,
                    providerId: finalResponse?.providerId || providerToUse,
                    model: finalResponse?.model,
                  },
                  {
                    persona,
                    companionName: activeName,
                    turnCount: syncedTurnsCount,
                  }
                );
              }
              }
            }
            setHistoryRefreshTick((t) => t + 1);

            if (options?.speakReply && resolvedReply) {
              liveVoiceRef.current?.speakFallbackReply(
                resolvedReply,
                options.rearmHandsFreeAfterSpeech !== false
              );
            }
          },
          onError: (err) => {
            setIsStreamingInline(false);
            isStreamingRef.current = false;
            setInlineStreamDelta('');
            const errorMessage =
              err.message ||
              'Unable to generate an AI reply. Check your provider settings and retry.';
            setInlineError({
              code: err.code,
              message: errorMessage,
              providerId: err.providerId || providerToUse,
            });
            if (options?.speakReply || options?.rearmHandsFreeAfterSpeech || liveVoiceRef.current?.isActive) {
              liveVoiceRef.current?.handleFallbackError(
                errorMessage,
                Boolean(options?.rearmHandsFreeAfterSpeech)
              );
            }
          },
        },
        undefined,
        45000,
        options?.imageAttachment
      );
    },
    [
      buildScopedIdentity,
      selectedProvider,
      firebaseUser?.emailVerified,
      persona,
      user?.companionPreferences?.companionName,
      activeSessionId,
      syncConversationTurn,
      syncMediaAssetMetadata,
      inlineTurns,
    ]
  );

  handleSendInlinePromptRef.current = handleSendInlinePrompt;

  // Consume pendingPrompt (e.g. from Onboarding completion) right inside Dashboard inline stream
  useEffect(() => {
    if (pendingPrompt && pendingPrompt !== consumedPendingPromptRef.current && user?.id) {
      consumedPendingPromptRef.current = pendingPrompt;
      onPendingPromptConsumed?.();
      handleSendInlinePrompt(pendingPrompt);
    }
  }, [pendingPrompt, user?.id, onPendingPromptConsumed, handleSendInlinePrompt]);

  const handleStopInlineStream = () => {
    intelligenceClient.cancelActiveStream();
    cancelCompanionSpeech();
    liveVoice.interruptPlayback();
    setIsStreamingInline(false);
    isStreamingRef.current = false;
    setInlineStreamDelta('');
  };

  const handleSelectHistorySession = (sessionId: string) => {
    setInlineError(null);
    setInlineStreamDelta('');
    setActiveSessionId(sessionId);
  };

  const handleCreateNewSession = () => {
    const nextId = `session_${Date.now()}`;
    setInlineError(null);
    setInlineStreamDelta('');
    setInlineTurns([]);
    setActiveSessionId(nextId);
  };

  const handleQuickPromptSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = quickPrompt.trim();
    if (!trimmed) {
      return;
    }
    setQuickPrompt('');
    handleSendInlinePrompt(trimmed);
  };

  const handleCompactLiveChatSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = liveChatInput.trim();
    if (!trimmed) {
      return;
    }
    setLiveChatInput('');
    handleSendInlinePrompt(trimmed);
  };

  const handleToggleHeroPersona = () => {
    const nextPersona: VionPersona = persona === 'male' ? 'female' : 'male';
    const nextName = resolveCompanionDisplayName(nextPersona);

    liveVoice.switchPersona(nextPersona, nextName);

    if (onTogglePersona) {
      onTogglePersona();
      return;
    }
    const next = vionEngine.togglePersona();
    setPersona(next);
  };

  // Resolved RIVO (male) / RIVA (female) labels
  const companionName = resolveCompanionDisplayName(
    persona,
    user?.companionPreferences?.companionName
  );
  const displayUserName = user?.displayName?.split(' ')[0] || user?.username || 'You';
  const wakeWord = getCompanionWakeWord(persona, user?.companionPreferences?.companionName);
  const statusBadge = getCompanionStatusLabel(
    persona,
    user?.companionPreferences?.companionName,
    liveVoice.isSpeaking
      ? 'SPEAKING'
      : isStreamingInline
      ? 'THINKING'
      : liveVoice.isListening
      ? 'LISTENING'
      : 'ONLINE'
  );
  const heroAvatarSrc = `/assets/vion/${persona}-hero.png`;
  const isMale = persona === 'male';
  const heroStageState = resolveCompanionStageState({
    vionState: vionEngine.getState(),
    isListening: liveVoice.isListening || (quickPrompt.trim().length > 0 && !isStreamingInline),
    isSpeaking: liveVoice.isSpeaking,
    isThinking: isStreamingInline,
    isPaused: liveVoice.isActive && liveVoice.isMicMuted && !liveVoice.isSpeaking,
  });
  const heroAudioLevel = liveVoice.isSpeaking
    ? 0.86
    : liveVoice.isListening
    ? 0.54
    : isStreamingInline
    ? 0.42
    : quickPrompt.trim().length > 0
    ? 0.24
    : 0;
  const heroLiveTranscript = liveVoice.isSpeaking
    ? liveVoice.liveAssistantTranscript || inlineStreamDelta
    : isStreamingInline
    ? inlineStreamDelta
    : liveVoice.liveUserTranscript || quickPrompt;

  const cpuValue = hardwareProfile ? hardwareProfile.cpu.usagePercentage : null;
  const ramValue = hardwareProfile ? hardwareProfile.memory.usagePercentage : null;

  const latestTurnPreview = recentTurns.length > 0 ? recentTurns[recentTurns.length - 1] : null;
  const compactRecentTurns = inlineTurns.slice(-8);
  const compactLiveEntries: Array<{
    id: string;
    role: 'user' | 'assistant';
    content: string;
    isLive?: boolean;
    isError?: boolean;
  }> = compactRecentTurns.map((turn) => ({
    id: turn.id,
    role: turn.role === 'user' ? 'user' : 'assistant',
    content: turn.content,
  }));
  if (liveVoice.liveUserTranscript.trim()) {
    compactLiveEntries.push({
      id: 'live-interim-user',
      role: 'user',
      content: liveVoice.liveUserTranscript.trim(),
      isLive: true,
    });
  }
  if (liveVoice.liveAssistantTranscript.trim() && !isStreamingInline) {
    compactLiveEntries.push({
      id: 'live-interim-assistant',
      role: 'assistant',
      content: liveVoice.liveAssistantTranscript.trim(),
      isLive: true,
    });
  } else if (isStreamingInline) {
    compactLiveEntries.push({
      id: 'live-streaming-assistant',
      role: 'assistant',
      content: inlineStreamDelta || 'Analyzing your request...',
      isLive: true,
    });
  } else if (inlineError) {
    compactLiveEntries.push({
      id: 'live-error-assistant',
      role: 'assistant',
      content: inlineError.message,
      isError: true,
    });
  }

  let lastCompactUserIdx = -1;
  let lastCompactAssistantIdx = -1;
  compactLiveEntries.forEach((entry, idx) => {
    if (entry.role === 'user') lastCompactUserIdx = idx;
    if (entry.role === 'assistant') lastCompactAssistantIdx = idx;
  });

  const smartLiveVoiceState =
    liveVoice.status === 'IDLE'
      ? liveVoice.isOutputMuted
        ? 'MUTED'
        : 'STANDBY'
      : liveVoice.status;

  const [wakeWordCaptured, setWakeWordCaptured] = useState<boolean>(false);
  const lastCapturedTranscriptRef = useRef<string>('');
  const wakeCaptureTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const transcript = liveVoice.liveUserTranscript.trim();
    if (!transcript) {
      lastCapturedTranscriptRef.current = '';
      return;
    }
    if (
      liveVoice.isActive &&
      !liveVoice.isMicMuted &&
      transcript !== lastCapturedTranscriptRef.current &&
      detectWakeWordPhrase(transcript, wakeWord)
    ) {
      lastCapturedTranscriptRef.current = transcript;
      setWakeWordCaptured(true);
      if (wakeCaptureTimerRef.current !== null) {
        window.clearTimeout(wakeCaptureTimerRef.current);
      }
      wakeCaptureTimerRef.current = window.setTimeout(() => {
        setWakeWordCaptured(false);
        wakeCaptureTimerRef.current = null;
      }, 2200);
    }
  }, [liveVoice.liveUserTranscript, liveVoice.isActive, liveVoice.isMicMuted, wakeWord]);

  useEffect(() => {
    return () => {
      if (wakeCaptureTimerRef.current !== null) {
        window.clearTimeout(wakeCaptureTimerRef.current);
      }
    };
  }, []);

  const isMobileViewport =
    typeof navigator !== 'undefined' &&
    /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent || '');

  const wakeWordState = resolveWakeWordState({
    isActive: liveVoice.isActive,
    isMicMuted: liveVoice.isMicMuted,
    isOutputMuted: liveVoice.isOutputMuted,
    isListening: liveVoice.isListening,
    isFallbackVoice: liveVoice.status === 'FALLBACK VOICE',
    isSpeaking: liveVoice.isSpeaking,
    isStreaming: isStreamingInline,
    isConnecting: liveVoice.status === 'CONNECTING',
    hasError: Boolean(liveVoice.error),
    capturedActive: wakeWordCaptured,
  });
  const wakeWordMeta = WAKE_WORD_STATE_META[wakeWordState];
  const wakeWordPermissionFallback = getMicPermissionFallbackText(
    liveVoice.error ? sanitizeUserFacingModelText(liveVoice.error) : null,
    isMobileViewport
  );

  const quickToolTiles = [
    {
      label: 'AI Chat',
      icon: MessageSquare,
      onClick: () => (onSelectSection ? onSelectSection('chat') : onOpenChat?.()),
      title: 'All-in-One Chat, Media Creation & Search',
    },
    {
      label: 'Media Vault',
      icon: FolderOpen,
      onClick: () => onOpenMediaModal?.(),
      title: 'Saved Media & File Vault',
    },
    {
      label: 'Automations',
      icon: Terminal,
      onClick: () => (onSelectSection ? onSelectSection('automation') : onOpenAgentModal?.()),
      title: 'Saved Prompt Automations & Workflows',
    },
    {
      label: 'Appearance',
      icon: Palette,
      onClick: () => (onSelectSection ? onSelectSection('appearance') : onOpenLocalModal?.()),
      title: 'Theme Accents, Density & Companion Style',
    },
    {
      label: 'Settings',
      icon: Settings,
      onClick: () => (onSelectSection ? onSelectSection('settings') : onOpenLocalModal?.()),
      title: 'Account, Providers & Runtime Settings',
    },
    {
      label: 'Workspaces',
      icon: Globe,
      onClick: () => onOpenWorkspaceModal(),
      title: 'Workspaces & Connected Devices',
    },
  ];

  const inlineSectionTitle: Record<string, string> = {
    chat: 'Chat & Creative Workspace',
    automation: 'Automations',
    settings: 'Settings, Appearance & About',
  };

  // Inline Workspace Switching inside the main Dashboard canvas (no stacked pop-up modals)
  if (activeSection !== 'home') {
    return (
      <main className="flex-1 w-full pt-3 pb-2 px-0.5 sm:px-1 overflow-y-auto overflow-x-hidden flex flex-col gap-3 min-h-0">
        {/* Compact Inline Breadcrumb Bar */}
        <div className="revion-glass-card px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => onSelectSection?.('home')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/40 text-xs font-mono text-cyan-200 hover:text-white transition-colors cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Dashboard</span>
            </button>
            <span className="text-slate-600 text-xs">/</span>
            <span className="text-xs sm:text-sm font-display font-bold text-white truncate">
              {inlineSectionTitle[activeSection] || activeSection}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onOpenNotesModal && (
              <button
                type="button"
                onClick={onOpenNotesModal}
                className="text-[11px] font-mono px-2.5 py-1 rounded-full bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/40 text-cyan-200 cursor-pointer"
              >
                Notes
              </button>
            )}
            {onOpenMediaModal && (
              <button
                type="button"
                onClick={onOpenMediaModal}
                className="text-[11px] font-mono px-2.5 py-1 rounded-full bg-violet-500/15 hover:bg-violet-500/25 border border-violet-400/40 text-violet-200 cursor-pointer"
              >
                Media Vault
              </button>
            )}
          </div>
        </div>

        {/* Inline Active Panel */}
        <div className="flex-1 min-h-0 flex flex-col">
          {activeSection === 'chat' && (
            <ChatWorkspace
              isOpen={true}
              embedded={true}
              externalSessionId={activeSessionId}
              onSessionChange={(sid) => {
                if (isSessionTombstoned(user?.id, sid)) {
                  clearChatUrlParams();
                  const freshId = createFreshSessionId();
                  setActiveSessionId(freshId);
                  setInlineTurns([]);
                  setRecentTurns([]);
                  writeStoredActiveSessionId(user?.id, freshId);
                  return;
                }
                setActiveSessionId(sid);
                writeStoredActiveSessionId(user?.id, sid);
                setHistoryRefreshTick((t) => t + 1);
              }}
              sharedTurns={inlineTurns}
              onSharedTurnsChange={(updater) => {
                setInlineTurns((prev) => {
                  const next = typeof updater === 'function' ? updater(prev) : updater;
                  setRecentTurns(next.slice(-2));
                  return next;
                });
              }}
              externalStreamingDelta={inlineStreamDelta}
              isExternalStreaming={isStreamingInline}
              liveVoice={liveVoice}
              onTogglePersona={handleToggleHeroPersona}
              onHistoryMutated={() => setHistoryRefreshTick((t) => t + 1)}
              onClose={() => onSelectSection?.('home')}
              selectedProvider={selectedProvider}
              onSelectProvider={(id) => onSelectProvider?.(id)}
              geminiConfigured={geminiConfigured}
              localStatus={localStatus}
              storagePersistence={storagePersistence}
              user={user}
              onOpenLocalModal={() => onSelectSection?.('settings')}
              onOpenMediaModal={onOpenMediaModal}
              onOpenNotesModal={onOpenNotesModal}
              onOpenAutomations={() => onSelectSection?.('automation')}
              onOpenUpgradeModal={onOpenUpgradeModal}
              onOpenCompanionSettings={onOpenCompanionSettings}
              onSwitchToDashboard={() => onSelectSection?.('home')}
            />
          )}

          {activeSection === 'automation' && (
            <AutomationWorkflowPanel
              selectedProvider={selectedProvider}
              onSendToChat={(prompt) => {
                onSelectSection?.('chat');
                void handleSendInlinePrompt(prompt);
              }}
              onClose={() => onSelectSection?.('home')}
            />
          )}

          {activeSection === 'settings' && (
            <SettingsControlPanel
              user={user}
              selectedProvider={selectedProvider}
              onSelectProvider={onSelectProvider}
              geminiConfigured={geminiConfigured}
              localStatus={localStatus}
              storagePersistence={storagePersistence}
              onOpenMemoryModal={onOpenMemoryModal}
              onEndpointUpdated={onLocalEndpointUpdated}
              onClose={() => onSelectSection?.('home')}
              initialTab={settingsInitialTab}
              appearancePreferences={appearancePreferences}
              onUpdateAppearancePreferences={(next) => onUpdateAppearancePreferences?.(next)}
              companionName={companionName}
              persona={persona}
              onTogglePersona={handleToggleHeroPersona}
              onOpenCompanionModal={() => onOpenCompanionSettings?.()}
              onChatHistoryCleared={() => {
                if (activeSessionId) {
                  recordDeletedSessionTombstone(user?.id, activeSessionId);
                }
                clearChatUrlParams();
                intelligenceClient.cancelActiveStream();
                setIsStreamingInline(false);
                isStreamingRef.current = false;
                setInlineStreamDelta('');
                setInlineTurns([]);
                setRecentTurns([]);
                const freshId = createFreshSessionId();
                setActiveSessionId(freshId);
                writeStoredActiveSessionId(user?.id, freshId);
                setHistoryRefreshTick((t) => t + 1);
              }}
            />
          )}
        </div>
      </main>
    );
  }

  return (
    <main className="flex-1 w-full pt-3 pb-1 px-0.5 sm:px-1 overflow-y-auto overflow-x-hidden flex flex-col gap-3.5 select-none">
      {/* Backup Download Toast */}
      {backupToast && (
        <div
          className={`fixed top-20 right-6 z-50 bg-[#080F20]/95 backdrop-blur-xl border px-4 py-2.5 rounded-xl shadow-[0_0_24px_rgba(0,229,255,0.28)] flex items-center gap-2 text-xs font-mono ${
            backupToast.type === 'success'
              ? 'border-cyan-400/70 text-cyan-200'
              : 'border-rose-500/70 text-rose-200'
          }`}
          role="status"
        >
          {backupToast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
          )}
          <span>{backupToast.message}</span>
        </div>
      )}

      {/* ===================================================================== */}
      {/* UPPER STAGE: RIVO/RIVA Companion Stage (Left) + 2x2 Grid (Right)      */}
      {/* ===================================================================== */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 items-stretch">
        {/* CENTER-LEFT: RIVO / RIVA Hero Companion Stage & Quick Ask Bar */}
        <section
          style={{ '--revion-stagger-index': 0 } as React.CSSProperties}
          className="xl:col-span-6 revion-glass-card revion-stagger-item !rounded-[22px] overflow-hidden flex flex-col justify-between min-h-[360px] sm:min-h-[388px] xl:min-h-[380px]"
          aria-label={`${companionName} companion viewport`}
        >
          {/* Compositor-only orbital hairline beam matching active mood palette */}
          <span aria-hidden="true" className="revion-hero-beam">
            <span className="revion-hero-beam-spinner" />
          </span>
          <span aria-hidden="true" className="revion-editorial-hairline" />

          {/* Ambient GPU-Accelerated Radial Backdrop behind RIVO / RIVA Hero Avatar */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 overflow-hidden"
          >
            <div
              className={`revion-ambient-backdrop revion-mood-orb-a absolute -top-10 left-1/2 -translate-x-1/2 w-[18rem] h-[18rem] sm:w-[22rem] sm:h-[22rem] rounded-full blur-[72px]`}
            />
            <div
              className={`revion-ambient-backdrop-alt revion-mood-orb-b absolute -bottom-12 right-1/4 w-[14rem] h-[14rem] sm:w-[17rem] sm:h-[17rem] rounded-full blur-[68px]`}
            />
          </div>

          {/* Dramatic Obsidian Geometric Facet Backdrop + Concentric Cyan & Purple Arc Rings */}
          <svg
            viewBox="0 0 600 440"
            preserveAspectRatio="xMidYMid slice"
            className="absolute inset-0 w-full h-full pointer-events-none"
            aria-hidden="true"
          >
            <defs>
              <radialGradient id="companionStageGlow" cx="50%" cy="46%" r="52%">
                <stop offset="0%" stopColor={isMale ? 'rgba(0, 229, 255, 0.24)' : 'rgba(139, 92, 246, 0.28)'} />
                <stop offset="48%" stopColor={isMale ? 'rgba(59, 130, 246, 0.1)' : 'rgba(0, 229, 255, 0.1)'} />
                <stop offset="100%" stopColor="rgba(3, 5, 10, 0)" />
              </radialGradient>
              <linearGradient id="neonCyanArc" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#00E5FF" />
                <stop offset="60%" stopColor="#38BDF8" />
                <stop offset="100%" stopColor="#8B5CF6" />
              </linearGradient>
              <linearGradient id="neonVioletArc" x1="100%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#A855F7" />
                <stop offset="55%" stopColor="#6366F1" />
                <stop offset="100%" stopColor="#00E5FF" />
              </linearGradient>
              <filter id="ringBlurGlow" x="-30%" y="-30%" width="160%" height="160%">
                <feGaussianBlur stdDeviation="3.5" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {/* Angular Cyber Backdrop Facets */}
            <polygon points="0,0 185,0 0,210" fill="rgba(139, 92, 246, 0.08)" />
            <polygon points="600,0 440,0 600,190" fill="rgba(0, 229, 255, 0.06)" />
            <line x1="0" y1="150" x2="175" y2="0" stroke="rgba(139, 92, 246, 0.35)" strokeWidth="1.2" />
            <line x1="42" y1="215" x2="225" y2="0" stroke="rgba(56, 189, 248, 0.16)" strokeWidth="1" />
            <line x1="440" y1="0" x2="600" y2="145" stroke="rgba(0, 229, 255, 0.18)" strokeWidth="1" />

            {/* Atmospheric Aura behind Companion */}
            <ellipse cx="300" cy="205" rx="235" ry="185" fill="url(#companionStageGlow)" />

            {/* Outer Subtle Tech Ring */}
            <circle
              cx="300"
              cy="205"
              r="186"
              fill="none"
              stroke="rgba(56, 189, 248, 0.12)"
              strokeWidth="1"
              strokeDasharray="8 10"
            />

            {/* Luminous Concentric Cyan & Purple Neon Arcs (slow rotating rings) */}
            <g className="origin-[300px_205px] animate-revion-spin-slow">
              <circle
                cx="300"
                cy="205"
                r="156"
                fill="none"
                stroke="url(#neonCyanArc)"
                strokeWidth="3.2"
                strokeDasharray="175 95 120 140"
                strokeLinecap="round"
                filter="url(#ringBlurGlow)"
                opacity="0.92"
              />
            </g>

            <g className="origin-[300px_205px] animate-revion-spin-reverse">
              <circle
                cx="300"
                cy="205"
                r="134"
                fill="none"
                stroke="url(#neonVioletArc)"
                strokeWidth="2.4"
                strokeDasharray="130 110 90 120"
                strokeLinecap="round"
                filter="url(#ringBlurGlow)"
                opacity="0.82"
              />
            </g>

            {/* Inner Soft Ambient Ring */}
            <circle
              cx="300"
              cy="205"
              r="112"
              fill="none"
              stroke={isMale ? 'rgba(0, 229, 255, 0.25)' : 'rgba(168, 85, 247, 0.3)'}
              strokeWidth="1.2"
            />
          </svg>

          {/* Top Floating HUD Badges: Active Companion Status + Instant RIVO / RIVA Switcher */}
          <div className="relative z-20 flex items-center justify-between gap-2 px-4 pt-3.5">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#060B18]/80 backdrop-blur-md border border-cyan-400/35 text-[11px] font-mono text-cyan-200 shadow-[0_0_16px_rgba(0,229,255,0.16)]">
              <span
                className={`w-2 h-2 rounded-full ${
                  liveVoice.isListening
                    ? 'bg-cyan-400 animate-ping'
                    : liveVoice.isSpeaking
                    ? 'bg-emerald-400 animate-pulse shadow-[0_0_8px_#34d399]'
                    : 'bg-emerald-400 shadow-[0_0_8px_#34d399]'
                }`}
              />
              <span className="font-semibold tracking-wider text-white">{statusBadge}</span>
            </div>

            <button
              type="button"
              onClick={handleToggleHeroPersona}
              className="revion-spring-btn inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#060B18]/80 hover:bg-cyan-950/50 backdrop-blur-md border border-violet-400/35 hover:border-cyan-400/60 text-[11px] font-mono text-slate-200 hover:text-white cursor-pointer"
              title="Switch between RIVO (Male) and RIVA (Female) companion"
            >
              <Sparkles className={`w-3 h-3 ${isMale ? 'text-cyan-400' : 'text-violet-400'}`} />
              <span>{isMale ? 'RIVO · Male' : 'RIVA · Female'}</span>
              <span className="text-slate-500">⇄</span>
            </button>
          </div>

          {/* Center Companion Stage (Expressive 3D Rig OR Classic Portrait Fallback) */}
          {stageMode === 'expressive-3d' ? (
            <div className="relative z-10 flex-1 flex items-end justify-center overflow-hidden -mt-2 -mb-2">
              <ExpressiveCompanionStage
                persona={persona}
                companionName={companionName}
                stageState={heroStageState}
                mode={stageMode}
                audioLevel={heroAudioLevel}
                transcript={heroLiveTranscript}
                userId={user?.id}
                size="dashboard"
                className="w-full"
              />
            </div>
          ) : (
            <div className="relative z-10 flex-1 flex items-end justify-center overflow-hidden -mt-4 -mb-6 pointer-events-none">
              <img
                src={heroAvatarSrc}
                alt={`${companionName} (${isMale ? 'Male' : 'Female'} RAVION Companion)`}
                className="h-[310px] sm:h-[348px] xl:h-[354px] w-auto object-contain object-bottom animate-vionFloat select-none"
                style={{
                  maskImage:
                    'radial-gradient(ellipse 76% 84% at 50% 45%, #000 58%, rgba(0,0,0,0.65) 78%, transparent 100%)',
                  WebkitMaskImage:
                    'radial-gradient(ellipse 76% 84% at 50% 45%, #000 58%, rgba(0,0,0,0.65) 78%, transparent 100%)',
                  filter: isMale
                    ? 'drop-shadow(0 0 28px rgba(0, 229, 255, 0.25))'
                    : 'drop-shadow(0 0 28px rgba(139, 92, 246, 0.3))',
                }}
              />
            </div>
          )}

          {/* Base Quick Command Prompt Bar ("Ask RIVO..." / "Ask RIVA...") — Streams Directly Inline */}
          <form
            onSubmit={handleQuickPromptSubmit}
            className="relative z-20 mx-3.5 mb-3.5 flex items-center gap-2 px-3 py-2 rounded-full bg-[#070D1D]/88 backdrop-blur-xl border border-cyan-400/40 shadow-[0_8px_28px_rgba(0,0,0,0.65),0_0_20px_rgba(0,229,255,0.16)] focus-within:border-cyan-300 transition-colors"
          >
            <input
              type="text"
              value={quickPrompt}
              onChange={(e) => setQuickPrompt(e.target.value)}
              placeholder={`Ask ${companionName}...`}
              aria-label={`Ask ${companionName}`}
              disabled={isStreamingInline}
              className="flex-1 bg-transparent text-xs sm:text-sm text-white placeholder-slate-400 px-2 focus:outline-none min-w-0"
            />

            <button
              type="button"
              onClick={liveVoice.toggleVoiceSession}
              className={`revion-spring-btn w-8 h-8 rounded-full border flex items-center justify-center cursor-pointer shrink-0 ${
                liveVoice.isActive
                  ? liveVoice.isMicMuted
                    ? 'bg-amber-500/25 border-amber-400 text-amber-200'
                    : 'bg-cyan-500/25 border-cyan-400 text-cyan-200 shadow-[0_0_14px_rgba(0,229,255,0.45)] animate-pulse'
                  : 'bg-violet-500/20 hover:bg-violet-500/35 border-violet-400/45 text-violet-200 hover:text-white'
              }`}
              title={
                liveVoice.isActive
                  ? `Live Voice (${liveVoice.status}) — tap to interrupt or stop`
                  : `Start inline Live Voice with ${companionName}`
              }
              aria-label={`Toggle inline live voice with ${companionName}`}
            >
              {liveVoice.isMicMuted ? (
                <MicOff className="w-3.5 h-3.5" />
              ) : (
                <Mic className="w-3.5 h-3.5" />
              )}
            </button>

            {isStreamingInline ? (
              <button
                type="button"
                onClick={handleStopInlineStream}
                className="revion-spring-btn w-8 h-8 rounded-full bg-rose-500/25 hover:bg-rose-500/40 border border-rose-400/60 flex items-center justify-center text-rose-200 cursor-pointer shrink-0"
                title="Stop streaming reply"
                aria-label="Stop streaming reply"
              >
                <StopCircle className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                type="submit"
                className="revion-spring-btn revion-cta-sheen w-8 h-8 rounded-full bg-gradient-to-r from-cyan-500 to-violet-600 hover:from-cyan-400 hover:to-violet-500 flex items-center justify-center text-white shadow-[0_0_14px_rgba(0,229,255,0.45)] cursor-pointer shrink-0"
                title={`Send to ${companionName}`}
                aria-label={`Send prompt to ${companionName}`}
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            )}
          </form>
        </section>

        {/* CENTER-RIGHT: 2x2 Operational Grid (LIVE LOCATION, CAMERA FEED, WORLD TIME, SYSTEM MONITOR) */}
        <div className="xl:col-span-6 grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-stretch min-w-0">
          {/* CARD 1: LIVE LOCATION (Interactive Google Maps Platform + Places API New + Firebase Cloud Pins) */}
          <LiveLocationMapCard
            locationLabel={locationLabel}
            weatherData={weatherData}
            isLoadingWeather={isLoadingWeather}
            weatherError={weatherError}
            geoStatus={geoState.status}
            geoLatitude={geoState.latitude}
            geoLongitude={geoState.longitude}
            geoErrorMessage={geoState.errorMessage}
            isLocationEditorOpen={isLocationEditorOpen}
            setIsLocationEditorOpen={setIsLocationEditorOpen}
            manualCityInput={manualCityInput}
            setManualCityInput={setManualCityInput}
            onSaveManualLocation={handleSaveManualLocation}
            onRequestDeviceLocation={handleRequestDeviceLocation}
            onSelectResolvedPlace={handleSelectResolvedPlace}
            onResetLocation={() => {
              onLocationLabelChange?.(null);
              onWeatherDataChange?.(null);
              setManualCityInput('');
              setWeatherError(null);
              setGeoState({ status: 'idle' });
              setIsLocationEditorOpen(false);
            }}
          />

          {/* CARD 2: CAMERA FEED (Privacy-First Standby + Mount-Safe Stream Binding) */}
          <div
            style={{ '--revion-stagger-index': 1 } as React.CSSProperties}
            className="revion-glass-card revion-stagger-item p-3.5 flex flex-col justify-between min-h-[196px]"
          >
            <span aria-hidden="true" className="revion-editorial-hairline" />
            <div className="flex items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-violet-400 shadow-[0_0_8px_#a78bfa]" />
                <h3 className="text-xs font-display font-bold tracking-[0.14em] text-slate-100 uppercase">
                  CAMERA FEED
                </h3>
              </div>

              <div className="flex items-center gap-1.5 text-[11px] font-medium">
                <span
                  className={`w-2 h-2 rounded-full ${
                    isCameraActive
                      ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]'
                      : 'bg-violet-400 shadow-[0_0_8px_#a78bfa]'
                  }`}
                />
                <span className={isCameraActive ? 'text-emerald-300' : 'text-violet-300'}>
                  {isCameraActive ? 'Online' : 'Offline'}
                </span>
              </div>
            </div>

            <div className="relative flex-1 rounded-[14px] overflow-hidden border border-white/10 bg-[#050914] min-h-[136px] flex flex-col items-center justify-center p-2.5 text-center">
              {isCameraActive && videoStream ? (
                <>
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className="absolute inset-0 w-full h-full object-cover"
                  />
                  {/* Top-Right Disable Camera button */}
                  <button
                    type="button"
                    onClick={handleToggleCamera}
                    className="relative z-10 mb-auto ml-auto px-2.5 py-1 rounded-full bg-black/75 hover:bg-rose-950/85 border border-rose-400/50 text-[10px] font-medium text-rose-200 flex items-center gap-1 cursor-pointer backdrop-blur-md"
                  >
                    <VideoOff className="w-3 h-3" />
                    <span>Off</span>
                  </button>

                  {/* Bottom Snapshot Vision Capture Overlay */}
                  <div className="relative z-10 mt-auto w-full flex flex-col gap-1.5 bg-black/70 backdrop-blur-md rounded-xl p-1.5 border border-cyan-400/35">
                    <input
                      type="text"
                      value={cameraQuestion}
                      onChange={(e) => setCameraQuestion(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleCaptureAndAsk();
                        }
                      }}
                      placeholder={`Ask ${companionName} about this frame...`}
                      className="w-full px-2 py-1 rounded-lg bg-black/60 border border-white/15 text-[10px] text-white placeholder-slate-400 focus:outline-none focus:border-cyan-400"
                    />
                    <button
                      type="button"
                      onClick={handleCaptureAndAsk}
                      disabled={isCapturingSnapshot || isStreamingInline}
                      className="w-full px-2.5 py-1 rounded-lg bg-gradient-to-r from-cyan-500/85 to-violet-600/85 hover:from-cyan-400 hover:to-violet-500 text-[10px] font-semibold text-white flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition-all shadow-[0_0_12px_rgba(0,229,255,0.3)]"
                    >
                      {isCapturingSnapshot || isStreamingInline ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Camera className="w-3 h-3" />
                      )}
                      <span>Capture &amp; Ask {companionName}</span>
                    </button>
                    {cameraError && (
                      <p className="text-[9px] text-amber-300 font-mono text-left leading-snug">
                        {cameraError}
                      </p>
                    )}
                  </div>
                </>
              ) : (
                <div className="flex flex-col items-center justify-center gap-2">
                  <div className="w-10 h-10 rounded-xl bg-white/[0.04] border border-white/10 flex items-center justify-center text-slate-400">
                    {cameraError ? (
                      <VideoOff className="w-5 h-5 text-amber-400" />
                    ) : (
                      <Video className="w-5 h-5 text-slate-400" />
                    )}
                  </div>
                  <p className="text-[10px] text-slate-300 leading-snug max-w-[215px]">
                    {cameraError || 'Camera paused for privacy. Enable for live vision.'}
                  </p>
                  <button
                    type="button"
                    onClick={handleToggleCamera}
                    className="px-3.5 py-1 rounded-full bg-[#071426] hover:bg-cyan-500/20 border border-cyan-400/60 text-[11px] font-medium text-cyan-100 hover:text-white flex items-center gap-1.5 transition-all cursor-pointer shadow-[0_0_12px_rgba(0,229,255,0.2)]"
                  >
                    <span>Enable Camera</span>
                    <ArrowRight className="w-3.5 h-3.5 text-cyan-300" />
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* CARD 3: WORLD TIME (Isolated React.memo Analog + Digital Clock + Live Ambient Weather) */}
          <WorldTimeCard locationLabel={locationLabel} weatherData={weatherData} />

          {/* CARD 4: SYSTEM MONITOR (Clean CPU & Memory Status + Subtle 3D Parallax) */}
          <ParallaxTiltCard maxTiltDeg={3} className="h-full">
          <div
            style={{ '--revion-stagger-index': 2 } as React.CSSProperties}
            className="revion-glass-card revion-stagger-item h-full p-4 flex flex-col justify-between min-h-[168px]"
          >
            <span aria-hidden="true" className="revion-editorial-hairline" />
            <div className="flex items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-cyan-400 drop-shadow-[0_0_8px_rgba(0,229,255,0.75)]" />
                <h3 className="text-xs font-display font-bold tracking-[0.14em] text-slate-100 uppercase">
                  SYSTEM MONITOR
                </h3>
              </div>
              <span className="text-[10px] font-mono text-emerald-300/90 uppercase">
                {hardwareProfile ? `${hardwareProfile.host.platform} • Online` : hardwareError ? 'Offline' : 'Checking'}
              </span>
            </div>

            <div className="flex flex-col gap-3.5 my-auto">
              {/* Row 1: CPU */}
              <div className="space-y-1.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-300 font-medium">CPU</span>
                  <span className="font-mono font-bold text-white tabular-nums">
                    {cpuValue !== null ? `${cpuValue}%` : hardwareError ? 'Unavailable' : '…'}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-800/90 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-sky-400 shadow-[0_0_10px_rgba(0,229,255,0.65)] transition-all duration-500"
                    style={{ width: `${cpuValue !== null ? Math.max(4, Math.min(100, cpuValue)) : 0}%` }}
                  />
                </div>
              </div>

              {/* Row 2: Memory */}
              <div
                className="space-y-1.5 text-xs"
                title={
                  hardwareProfile
                    ? `${hardwareProfile.memory.usedGb} GB / ${hardwareProfile.memory.totalGb} GB`
                    : 'Host Memory Usage'
                }
              >
                <div className="flex items-center justify-between">
                  <span className="text-slate-300 font-medium">Memory</span>
                  <span className="font-mono font-bold text-white tabular-nums">
                    {ramValue !== null ? `${ramValue}%` : hardwareError ? 'Unavailable' : '…'}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-800/90 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-violet-500 to-cyan-400 shadow-[0_0_10px_rgba(139,92,246,0.65)] transition-all duration-500"
                    style={{ width: `${ramValue !== null ? Math.max(4, Math.min(100, ramValue)) : 0}%` }}
                  />
                </div>
              </div>
            </div>
          </div>
          </ParallaxTiltCard>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* BOTTOM DOCK ROW 1: Real-Time Transcription (8 cols) + Live Chat (4)   */}
      {/* ===================================================================== */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 items-stretch">
        {/* REAL-TIME TRANSCRIPTION BAR (Audio-Reactive Cyan-to-Purple Dot-Matrix Equalizer driven by AnalyserNode) */}
        <section
          style={{ '--revion-stagger-index': 3 } as React.CSSProperties}
          className="xl:col-span-8 revion-glass-card revion-stagger-item px-4 py-3 flex flex-col justify-between min-h-[126px] xl:h-[132px] overflow-hidden min-w-0"
        >
          <div className="flex items-center justify-between gap-2 mb-1">
            <div className="flex items-center gap-2 min-w-0">
              <AudioWaveform className="w-4 h-4 text-cyan-400 shrink-0 drop-shadow-[0_0_8px_rgba(0,229,255,0.75)]" />
              <h3 className="text-xs font-display font-bold tracking-[0.14em] text-slate-100 uppercase shrink-0">
                REAL-TIME TRANSCRIPTION
              </h3>
              {(liveVoice.liveUserTranscript ||
                liveVoice.liveAssistantTranscript ||
                latestTurnPreview) &&
                !liveVoice.error && (
                  <p
                    data-testid="dashboard-live-transcript"
                    className="hidden sm:block text-[11px] font-mono text-cyan-200/85 truncate ml-2"
                  >
                    {liveVoice.liveUserTranscript
                      ? `${displayUserName}: "${liveVoice.liveUserTranscript}"`
                      : liveVoice.liveAssistantTranscript
                      ? `${companionName}: ${liveVoice.liveAssistantTranscript}`
                      : `${latestTurnPreview?.role === 'assistant' ? companionName : displayUserName}: ${latestTurnPreview?.content}`}
                  </p>
                )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <span
                className={`w-2.5 h-2.5 rounded-full ${
                  smartLiveVoiceState === 'CONNECTING'
                    ? 'bg-sky-400 animate-pulse shadow-[0_0_12px_#38bdf8]'
                    : smartLiveVoiceState === 'LISTENING'
                    ? 'bg-cyan-400 animate-ping shadow-[0_0_12px_#00e5ff]'
                    : smartLiveVoiceState === 'FALLBACK VOICE'
                    ? 'bg-amber-400 animate-pulse shadow-[0_0_12px_#f59e0b]'
                    : smartLiveVoiceState === 'THINKING'
                    ? 'bg-violet-400 animate-pulse shadow-[0_0_12px_#a78bfa]'
                    : smartLiveVoiceState === 'SPEAKING'
                    ? 'bg-emerald-400 animate-pulse shadow-[0_0_12px_#34d399]'
                    : smartLiveVoiceState === 'MUTED'
                    ? 'bg-amber-400 shadow-[0_0_10px_#f59e0b]'
                    : 'bg-emerald-400 shadow-[0_0_10px_#34d399]'
                }`}
                title={`Voice state: ${smartLiveVoiceState}`}
              />
            </div>
          </div>

          {liveVoice.error && (
            <p
              data-testid="dashboard-voice-error"
              className="text-[10px] font-mono text-amber-200 bg-amber-500/15 border border-amber-400/35 rounded-lg px-2 py-0.5 truncate mb-1"
            >
              {liveVoice.error}
            </p>
          )}

          {/* Symmetrical Cyan-to-Purple Dot-Matrix Waveform (Click toggles inline Live Voice) */}
          <div
            onClick={liveVoice.toggleVoiceSession}
            className="flex-1 flex items-center justify-between gap-[3px] sm:gap-1 px-2 py-0.5 cursor-pointer group min-h-0"
            title={
              liveVoice.isActive
                ? `Live voice active (${smartLiveVoiceState}) — click to interrupt or stop`
                : `Start inline Live Voice with ${companionName}`
            }
          >
            {liveVoice.eqLevels.map((level, idx) => {
              const center = (EQ_BAR_COUNT - 1) / 2;
              const distFromCenter = Math.abs(idx - center) / center;
              const dotCount = Math.max(1, Math.round(level * 6));
              const isCyanZone = distFromCenter < 0.45;
              const barColor = isCyanZone
                ? '#00E5FF'
                : distFromCenter < 0.72
                ? '#60A5FA'
                : '#8B5CF6';

              return (
                <div
                  key={idx}
                  className="revion-wave-bar flex flex-col items-center justify-center gap-[2px] h-[54px] flex-1"
                  style={{
                    transform: `scaleY(${Math.max(0.45, Math.min(1.12, 0.55 + level * 0.55))})`,
                  }}
                >
                  {Array.from({ length: dotCount }).map((_, dotIdx) => (
                    <span
                      key={dotIdx}
                      className="w-[3px] sm:w-[4px] h-[4px] sm:h-[5px] rounded-full transition-opacity duration-150"
                      style={{
                        backgroundColor: barColor,
                        opacity: Math.max(0.35, 1 - distFromCenter * 0.45),
                        boxShadow: isCyanZone
                          ? '0 0 8px rgba(0, 229, 255, 0.75)'
                          : '0 0 6px rgba(139, 92, 246, 0.55)',
                      }}
                    />
                  ))}
                </div>
              );
            })}
          </div>
        </section>

        {/* COMPACT LIVE CHAT PANEL (Exact Size & Proportions Beside Real-Time Transcription, Above Smart Listening) */}
        <section
          data-testid="dashboard-live-chat-card"
          aria-label={`Live Chat with ${companionName}`}
          style={{ '--revion-stagger-index': 4 } as React.CSSProperties}
          className="xl:col-span-4 revion-glass-card revion-stagger-item px-4 py-2.5 flex flex-col justify-between min-h-[126px] xl:h-[132px] overflow-hidden min-w-0"
        >
          {/* Header: LIVE CHAT + Active/Voice Status + RIVO/RIVA Persona Badge + Inline Stop/Open Full Chat */}
          <div className="flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <MessageSquare className="w-4 h-4 text-cyan-400 shrink-0 drop-shadow-[0_0_8px_rgba(0,229,255,0.75)]" />
              <h3 className="text-xs font-display font-bold tracking-[0.14em] text-slate-100 uppercase truncate">
                LIVE CHAT
              </h3>
            </div>

            <div className="flex items-center gap-1.5 shrink-0 text-[10px] font-mono">
              <span
                className={`inline-flex items-center gap-1 ${
                  liveVoice.isActive
                    ? smartLiveVoiceState === 'SPEAKING'
                      ? 'text-emerald-300'
                      : smartLiveVoiceState === 'FALLBACK VOICE' || smartLiveVoiceState === 'MUTED'
                      ? 'text-amber-300'
                      : 'text-cyan-300'
                    : 'text-emerald-300'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    liveVoice.isActive
                      ? 'bg-current animate-pulse'
                      : isStreamingInline
                      ? 'bg-cyan-400 animate-pulse'
                      : 'bg-emerald-400 shadow-[0_0_6px_#34d399]'
                  }`}
                />
                <span>
                  {liveVoice.isActive
                    ? smartLiveVoiceState
                    : isStreamingInline
                    ? 'Streaming'
                    : 'Active'}
                </span>
              </span>

              <button
                type="button"
                onClick={handleToggleHeroPersona}
                data-testid="live-chat-persona-badge"
                className="inline-flex items-center gap-1 text-slate-200 hover:text-white transition-colors cursor-pointer"
                title={`Active persona: ${companionName} — click to switch`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    isMale
                      ? 'bg-cyan-400 shadow-[0_0_6px_#00e5ff]'
                      : 'bg-violet-400 shadow-[0_0_6px_#a78bfa]'
                  }`}
                />
                <span className={isMale ? 'text-cyan-200 font-semibold' : 'text-violet-300 font-semibold'}>
                  {companionName}
                </span>
              </button>

              {liveVoice.isActive && (
                <button
                  type="button"
                  onClick={liveVoice.stopSession}
                  className="p-1 rounded-md bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/50 text-rose-200 transition-colors cursor-pointer"
                  title="Stop Live Voice"
                  aria-label="Stop Live Voice"
                >
                  <StopCircle className="w-3 h-3" />
                </button>
              )}

              <button
                type="button"
                onClick={() => (onSelectSection ? onSelectSection('chat') : onOpenChat?.())}
                className="p-1 rounded-md bg-white/[0.04] hover:bg-cyan-500/20 border border-white/10 hover:border-cyan-400/45 text-slate-300 hover:text-white transition-colors cursor-pointer"
                title="Open Full Chat Workspace"
                aria-label="Open full chat workspace"
              >
                <Maximize2 className="w-3 h-3" />
              </button>
            </div>
          </div>

          {/* Unified Auto-Scrolled Live Conversation Stream (Synced with Chat page & SQLite FTS5 History) */}
          <div
            ref={compactChatScrollRef}
            className="flex-1 flex flex-col gap-1 my-1 min-w-0 min-h-0 overflow-y-auto no-scrollbar select-text"
          >
            {compactLiveEntries.length === 0 ? (
              <>
                <div
                  data-testid="live-chat-user-line"
                  className="px-2 py-0.5 rounded-lg bg-cyan-500/10 border border-cyan-400/20 text-[11px] leading-snug text-slate-100 truncate shrink-0"
                >
                  <span className="font-semibold text-cyan-300 mr-1">{displayUserName}:</span>
                  <span className="text-slate-200">
                    Ask {companionName} anything or tap the mic...
                  </span>
                </div>
                <div
                  data-testid="live-chat-assistant-line"
                  className="px-2 py-0.5 rounded-lg bg-violet-500/12 border border-violet-400/22 text-[11px] leading-snug text-slate-200 truncate shrink-0"
                >
                  <span
                    className={`font-semibold mr-1 ${
                      isMale ? 'text-cyan-200' : 'text-violet-300'
                    }`}
                  >
                    {companionName}:
                  </span>
                  <span>Ready to help with tasks, memory, or live voice.</span>
                </div>
              </>
            ) : (
              compactLiveEntries.map((entry, idx) => {
                const isUser = entry.role === 'user';
                const testId =
                  isUser && idx === lastCompactUserIdx
                    ? 'live-chat-user-line'
                    : !isUser && idx === lastCompactAssistantIdx
                    ? 'live-chat-assistant-line'
                    : undefined;
                return (
                  <div
                    key={entry.id}
                    data-testid={testId}
                    title={entry.content}
                    className={`px-2 py-0.5 rounded-lg border text-[11px] leading-snug truncate shrink-0 ${
                      isUser
                        ? entry.isLive
                          ? 'bg-cyan-500/20 border-cyan-400/50 text-white'
                          : 'bg-cyan-500/10 border-cyan-400/20 text-slate-100'
                        : entry.isError
                        ? 'bg-rose-500/15 border-rose-400/35 text-rose-200'
                        : entry.isLive
                        ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-100'
                        : 'bg-violet-500/12 border-violet-400/22 text-slate-200'
                    }`}
                  >
                    <span
                      className={`font-semibold mr-1 ${
                        isUser
                          ? 'text-cyan-300'
                          : entry.isError
                          ? 'text-rose-300'
                          : isMale
                          ? 'text-cyan-200'
                          : 'text-violet-300'
                      }`}
                    >
                      {isUser ? displayUserName : companionName}:
                    </span>
                    <span>{entry.content}</span>
                  </div>
                );
              })
            )}
          </div>

          {/* Compact Quick-Send + Inline Mic Row (Never Expands Card Height) */}
          <form
            onSubmit={handleCompactLiveChatSubmit}
            className="flex items-center gap-1.5 shrink-0"
          >
            <input
              type="text"
              value={liveChatInput}
              onChange={(e) => setLiveChatInput(e.target.value)}
              placeholder={
                liveVoice.isActive
                  ? `Live (${smartLiveVoiceState}) — speak or type...`
                  : `Message ${companionName}...`
              }
              aria-label={`Quick message ${companionName}`}
              disabled={isStreamingInline}
              className="flex-1 min-w-0 h-7 px-2.5 rounded-full bg-[#050A16]/90 border border-cyan-400/30 focus:border-cyan-300 text-[11px] text-white placeholder-slate-400 focus:outline-none"
            />
            <button
              type="button"
              data-testid="live-chat-mic-button"
              onClick={liveVoice.toggleVoiceSession}
              className={`w-7 h-7 rounded-full border flex items-center justify-center transition-all cursor-pointer shrink-0 ${
                liveVoice.isActive
                  ? liveVoice.isMicMuted
                    ? 'bg-amber-500/25 border-amber-400 text-amber-200'
                    : liveVoice.status === 'SPEAKING'
                    ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200 animate-pulse'
                    : 'bg-cyan-500/25 border-cyan-400 text-cyan-200 shadow-[0_0_10px_rgba(0,229,255,0.45)] animate-pulse'
                  : 'bg-white/[0.05] hover:bg-cyan-500/20 border-cyan-400/35 text-cyan-200 hover:text-white'
              }`}
              title={
                liveVoice.isActive
                  ? `Live Voice (${smartLiveVoiceState}) — tap to interrupt or stop`
                  : `Start inline Live Voice with ${companionName}`
              }
              aria-label={`Toggle Live Voice from Live Chat with ${companionName}`}
            >
              {liveVoice.isMicMuted ? (
                <MicOff className="w-3 h-3" />
              ) : (
                <Mic className="w-3 h-3" />
              )}
            </button>
            {isStreamingInline ? (
              <button
                type="button"
                onClick={handleStopInlineStream}
                className="w-7 h-7 rounded-full bg-rose-500/25 hover:bg-rose-500/40 border border-rose-400/60 flex items-center justify-center text-rose-200 transition-colors cursor-pointer shrink-0"
                title="Stop streaming reply"
                aria-label="Stop streaming reply"
              >
                <StopCircle className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                type="submit"
                className="w-7 h-7 rounded-full bg-gradient-to-r from-cyan-500 to-violet-600 hover:from-cyan-400 hover:to-violet-500 flex items-center justify-center text-white shadow-[0_0_10px_rgba(0,229,255,0.35)] transition-all cursor-pointer shrink-0"
                title={`Send quick message to ${companionName}`}
                aria-label={`Send quick message to ${companionName}`}
              >
                <Send className="w-3 h-3" />
              </button>
            )}
          </form>
        </section>
      </div>

      {/* ===================================================================== */}
      {/* BOTTOM DOCK ROW 2: Quick Tools Deck (8 cols) + Smart Listening (4)    */}
      {/* ===================================================================== */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5">
        {/* QUICK TOOLS DECK (6 Neon-Cyan Tiles + Backup DB + See All ->) */}
        <section
          style={{ '--revion-stagger-index': 5 } as React.CSSProperties}
          className="xl:col-span-8 revion-glass-card revion-stagger-item px-4 py-3.5 flex flex-col justify-between min-h-[144px]"
        >
          <span aria-hidden="true" className="revion-editorial-hairline" />
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <Zap className="w-4 h-4 text-violet-400 drop-shadow-[0_0_8px_rgba(167,139,250,0.85)]" />
              <h3 className="text-xs font-display font-bold tracking-[0.14em] text-slate-100 uppercase">
                QUICK TOOLS
              </h3>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleTriggerBackup}
                disabled={isBackingUp}
                className="revion-spring-btn inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-400/35 text-[11px] font-mono text-emerald-300 cursor-pointer disabled:opacity-50"
                title="Export a local backup"
              >
                {isBackingUp ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <CloudDownload className="w-3 h-3" />
                )}
                <span>{isBackingUp ? 'Backing up...' : 'Export Backup'}</span>
              </button>

              <button
                type="button"
                onClick={onOpenWorkspaceModal}
                className="revion-spring-btn inline-flex items-center gap-1 text-xs font-medium text-slate-200 hover:text-cyan-300 cursor-pointer"
              >
                <span>See All</span>
                <ArrowRight className="w-3.5 h-3.5 text-cyan-400" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
            {quickToolTiles.map((tool) => {
              const Icon = tool.icon;
              return (
                <button
                  key={tool.label}
                  type="button"
                  onClick={tool.onClick}
                  title={tool.title}
                  className="revion-tool-tile revion-spring-tile rounded-[16px] py-3 px-2 flex flex-col items-center justify-center gap-2 cursor-pointer group"
                >
                  <Icon className="w-6 h-6 text-cyan-400 group-hover:text-cyan-200 drop-shadow-[0_0_10px_rgba(0,229,255,0.65)] transition-colors" />
                  <span className="text-[11px] font-medium text-slate-200 group-hover:text-white truncate max-w-full">
                    {tool.label}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* RAVION SMART LISTENING CARD (Inline Gemini Live + Fallback Voice Controls, Zero Route Switch) */}
        <section
          style={{ '--revion-stagger-index': 6 } as React.CSSProperties}
          className="xl:col-span-4 revion-glass-card revion-stagger-item px-4 py-3.5 flex flex-col justify-between min-h-[144px]"
        >
          <span aria-hidden="true" className="revion-editorial-hairline" />
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-xs font-display font-extrabold text-transparent bg-clip-text bg-gradient-to-r from-cyan-400 to-violet-400">
                R
              </span>
              <h3 className="text-xs font-display font-bold tracking-[0.12em] text-slate-100 uppercase truncate">
                RAVION SMART LISTENING
              </h3>
            </div>

            <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
              <span
                data-testid="wake-word-state-badge"
                title={wakeWordMeta.description}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-mono font-semibold uppercase border ${wakeWordMeta.badgeClass}`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${wakeWordMeta.dotClass}`} />
                <span>{wakeWordMeta.label}</span>
              </span>

              <span
                data-testid="smart-listening-state-pill"
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold uppercase border shrink-0 ${
                  smartLiveVoiceState === 'CONNECTING'
                    ? 'bg-sky-500/20 border-sky-400/60 text-sky-200'
                    : smartLiveVoiceState === 'LISTENING'
                    ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-200'
                    : smartLiveVoiceState === 'FALLBACK VOICE'
                    ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
                    : smartLiveVoiceState === 'THINKING'
                    ? 'bg-violet-500/20 border-violet-400/60 text-violet-200'
                    : smartLiveVoiceState === 'SPEAKING'
                    ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200'
                    : smartLiveVoiceState === 'MUTED'
                    ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                    : 'bg-slate-800/80 border-white/15 text-slate-300'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    smartLiveVoiceState === 'CONNECTING'
                      ? 'bg-sky-300 animate-pulse'
                      : smartLiveVoiceState === 'LISTENING'
                      ? 'bg-cyan-300 animate-ping'
                      : smartLiveVoiceState === 'FALLBACK VOICE'
                      ? 'bg-amber-300 animate-pulse'
                      : smartLiveVoiceState === 'THINKING'
                      ? 'bg-violet-300 animate-pulse'
                      : smartLiveVoiceState === 'SPEAKING'
                      ? 'bg-emerald-300 animate-pulse'
                      : smartLiveVoiceState === 'MUTED'
                      ? 'bg-amber-300'
                      : 'bg-slate-400'
                  }`}
                />
                <span>{smartLiveVoiceState}</span>
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 my-auto">
            {/* Glowing Circular Microphone Button (synchronously unlocks audio on tap, stays inline) */}
            <div className="relative flex items-center justify-center shrink-0">
              {wakeWordMeta.showPulseRing ? (
                <>
                  <span
                    data-testid="wake-word-pulse-ring"
                    aria-hidden="true"
                    className={`pointer-events-none absolute -inset-1.5 rounded-full border-2 revion-listening-ring ${
                      wakeWordState === 'CAPTURED'
                        ? 'border-sky-400/70'
                        : 'border-emerald-400/55'
                    }`}
                  />
                  <span
                    aria-hidden="true"
                    className={`pointer-events-none absolute -inset-2.5 rounded-full border revion-listening-ring-delayed ${
                      wakeWordState === 'CAPTURED'
                        ? 'border-sky-300/45'
                        : 'border-cyan-400/40'
                    }`}
                  />
                </>
              ) : wakeWordState === 'STANDBY' ? (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -inset-1 rounded-full border border-violet-400/30 revion-standby-ring"
                />
              ) : (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -inset-1 rounded-full border border-amber-400/35"
                />
              )}
              <button
                type="button"
                data-testid="smart-listening-mic-button"
                aria-pressed={liveVoice.isActive}
                onClick={liveVoice.toggleVoiceSession}
                disabled={isStreamingInline && liveVoice.isActive && !liveVoice.isGeminiLiveActive}
                aria-label={
                  smartLiveVoiceState === 'SPEAKING'
                    ? `Interrupt ${companionName} and speak`
                    : smartLiveVoiceState === 'LISTENING'
                    ? `Stop or barge-in with ${companionName}`
                    : `Start real-time Live Voice with ${companionName}`
                }
                className={`revion-spring-btn relative w-14 h-14 rounded-full flex items-center justify-center shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 focus-visible:ring-offset-2 focus-visible:ring-offset-[#030712] disabled:opacity-60 ${
                  wakeWordState === 'CAPTURED'
                    ? 'bg-sky-500/25 border-2 border-sky-400 shadow-[0_0_28px_rgba(56,189,248,0.65)]'
                    : smartLiveVoiceState === 'CONNECTING'
                    ? 'bg-sky-500/25 border-2 border-sky-400 shadow-[0_0_24px_rgba(56,189,248,0.5)] animate-pulse'
                    : smartLiveVoiceState === 'LISTENING'
                    ? 'bg-cyan-500/25 border-2 border-cyan-400 shadow-[0_0_26px_rgba(0,229,255,0.55)] animate-pulse'
                    : smartLiveVoiceState === 'FALLBACK VOICE'
                    ? 'bg-amber-500/25 border-2 border-amber-400 shadow-[0_0_24px_rgba(245,158,11,0.45)] animate-pulse'
                    : smartLiveVoiceState === 'SPEAKING'
                    ? 'bg-emerald-500/25 border-2 border-emerald-400 shadow-[0_0_26px_rgba(16,185,129,0.55)]'
                    : smartLiveVoiceState === 'THINKING'
                    ? 'bg-violet-500/25 border-2 border-violet-400 shadow-[0_0_26px_rgba(139,92,246,0.55)]'
                    : 'bg-gradient-to-br from-violet-600/30 to-cyan-500/20 border-2 border-violet-400/80 shadow-[0_0_24px_rgba(139,92,246,0.5)] hover:border-cyan-300'
                }`}
              >
                {liveVoice.isMicMuted ? (
                  <MicOff className="w-6 h-6 text-amber-300" aria-hidden="true" />
                ) : smartLiveVoiceState === 'SPEAKING' ? (
                  <Volume2 className="w-6 h-6 text-emerald-300" aria-hidden="true" />
                ) : (
                  <Mic className="w-6 h-6 text-cyan-200 drop-shadow-[0_0_8px_rgba(0,229,255,0.85)]" aria-hidden="true" />
                )}
              </button>
            </div>

            {/* Center Wake-Word Readout & Inline Live Controls */}
            <div className="flex-1 min-w-0">
              <div
                className="text-sm sm:text-[15px] font-display font-bold text-white revion-wrap-anywhere leading-snug"
                title={`Companion wake-word "${wakeWord}" or platform alias "Hey RAVION"`}
              >
                &ldquo;{wakeWord}&rdquo;{' '}
                <span className="text-[10px] font-mono font-normal text-cyan-300/80 whitespace-nowrap">
                  · {liveVoice.isGeminiLiveActive ? 'RAVION Voice Live' : 'Hey RAVION'}
                </span>
              </div>
              {wakeWordPermissionFallback ? (
                <p
                  data-testid="wake-word-permission-fallback"
                  role="status"
                  aria-live="polite"
                  className="text-[10px] mt-0.5 leading-snug text-amber-200 bg-amber-500/10 border border-amber-400/25 rounded-md px-2 py-1 revion-wrap-anywhere"
                >
                  {wakeWordPermissionFallback}
                </p>
              ) : (
                <p
                  aria-live="polite"
                  className={`text-[10px] mt-0.5 leading-snug revion-wrap-anywhere ${
                    liveVoice.error ? 'text-amber-300 font-mono' : 'text-slate-400'
                  }`}
                  title={liveVoice.error ? sanitizeUserFacingModelText(liveVoice.error) : undefined}
                >
                  {liveVoice.error
                    ? sanitizeUserFacingModelText(liveVoice.error)
                    : wakeWordState === 'CAPTURED'
                    ? `Wake phrase captured — listening for your request`
                    : smartLiveVoiceState === 'CONNECTING'
                    ? `Connecting bidirectional RAVION Voice...`
                    : liveVoice.liveUserTranscript &&
                      (smartLiveVoiceState === 'LISTENING' || smartLiveVoiceState === 'FALLBACK VOICE')
                    ? `Heard: "${liveVoice.liveUserTranscript}"`
                    : smartLiveVoiceState === 'LISTENING'
                    ? `Full-duplex RAVION Voice active — speak anytime`
                    : smartLiveVoiceState === 'FALLBACK VOICE'
                    ? 'Fallback voice active — speak naturally'
                    : smartLiveVoiceState === 'THINKING'
                    ? `${companionName} is thinking...`
                    : smartLiveVoiceState === 'SPEAKING'
                    ? `${companionName} is speaking — talk anytime to barge in`
                    : liveVoice.isMicMuted
                    ? 'Microphone muted — tap Unmute to speak'
                    : liveVoice.isOutputMuted
                    ? 'Audio output muted — tap mic or unmute to speak'
                    : 'Tap mic for inline RAVION Live voice'}
                </p>
              )}

              <div className="mt-2 flex items-center justify-between gap-1.5 flex-wrap">
                {liveVoice.isActive ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={liveVoice.stopSession}
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-rose-500/25 hover:bg-rose-500/40 border border-rose-400/60 text-[10px] font-mono font-semibold text-rose-100 cursor-pointer"
                    >
                      <StopCircle className="w-3 h-3" />
                      <span>Stop</span>
                    </button>
                    <button
                      type="button"
                      onClick={liveVoice.toggleMicMute}
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[10px] font-mono cursor-pointer ${
                        liveVoice.isMicMuted
                          ? 'bg-amber-500/25 border-amber-400/60 text-amber-100'
                          : 'bg-white/5 border-white/15 text-slate-200 hover:text-white'
                      }`}
                    >
                      {liveVoice.isMicMuted ? (
                        <MicOff className="w-3 h-3" />
                      ) : (
                        <Mic className="w-3 h-3" />
                      )}
                      <span>{liveVoice.isMicMuted ? 'Unmute' : 'Mute'}</span>
                    </button>
                  </div>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[10px] font-medium text-cyan-200">
                    <ShieldCheck className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                    <span>Privacy First</span>
                  </span>
                )}

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={liveVoice.toggleOutputMute}
                    className={`p-1 rounded-full border transition-colors cursor-pointer ${
                      liveVoice.isOutputMuted
                        ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                        : 'bg-[#090E20] hover:bg-cyan-500/20 border-white/15 text-slate-300 hover:text-cyan-200'
                    }`}
                    title={liveVoice.isOutputMuted ? 'Unmute companion audio' : 'Mute companion audio'}
                    aria-label={liveVoice.isOutputMuted ? 'Unmute companion audio' : 'Mute companion audio'}
                  >
                    {liveVoice.isOutputMuted || liveVoice.outputVolume === 0 ? (
                      <VolumeX className="w-3 h-3" />
                    ) : (
                      <Volume2 className="w-3 h-3" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleToggleHeroPersona}
                    className="px-2.5 py-1 rounded-full bg-[#090E20] hover:bg-violet-500/25 border border-violet-400/50 text-[10px] font-mono font-medium text-slate-100 hover:text-white inline-flex items-center gap-1 transition-all cursor-pointer shrink-0"
                    title="Switch between RIVO and RIVA live"
                  >
                    <Sparkles className={`w-3 h-3 ${isMale ? 'text-cyan-300' : 'text-violet-300'}`} />
                    <span>{companionName}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Right Mini Live Cyan Waveform */}
            <div className="hidden sm:flex items-center gap-[2px] h-10 shrink-0" aria-hidden="true">
              {liveVoice.eqLevels.slice(12, 22).map((lvl, idx) => (
                <span
                  key={idx}
                  className="revion-wave-bar w-[2.5px] h-[34px] rounded-full bg-cyan-400"
                  style={{
                    transform: `scaleY(${Math.max(0.18, Math.min(1, lvl))})`,
                    opacity: Math.max(0.45, Math.min(1, 0.45 + lvl * 0.55)),
                    boxShadow: '0 0 6px rgba(0, 229, 255, 0.7)',
                  }}
                />
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* Compact Collapsible Proactive Daily Briefing Hub */}
      <DailyBriefingCard
        companionName={companionName}
        isAuthenticated={Boolean(user?.id && authProvider.getCurrentSession())}
        isEmailVerified={firebaseUser ? Boolean(firebaseUser.emailVerified) : true}
        defaultExpanded={defaultExpandBriefing}
        onSummarizeInChat={(summaryPrompt) => {
          onSelectSection?.('chat');
          void handleSendInlinePrompt(summaryPrompt);
        }}
        onOpenNotes={onOpenNotesModal}
        onOpenAutomations={() => onSelectSection?.('automation')}
        onOpenMemory={onOpenMemoryModal}
      />
    </main>
  );
};
