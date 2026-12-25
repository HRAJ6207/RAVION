/**
 * RAVION Capability Center Modal — End-to-End Multimodal Execution Studio
 *
 * Interactive studio for all 7 multimodal capabilities backed by RAVION Multimodal Engine:
 * 1. Image Generation (RAVION Vision + graceful fallbacks)
 * 2. Image Editing (Source upload/Media Vault picker + optional reference + Before/After + Refine)
 * 3. Video Generation (RAVION Motion async job + inline <video> player)
 * 4. Image Animation (Source upload/Media Vault picker + motion prompt + inline <video> player)
 * 5. Music Generation (RAVION Audio mood/instrument tags + async job + inline <audio> player)
 * 6. Audio Transcription (.mp3/.wav/.m4a/.webm upload + timestamped segments + Copy / Send to Chat)
 * 7. Web Search Grounding (Grounded summary + clickable source citations)
 */
import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  X,
  Sparkles,
  Image as ImageIcon,
  Video,
  Music,
  FileText,
  Search,
  Clock,
  Shield,
  Layers,
  AlertTriangle,
  Play,
  StopCircle,
  RefreshCw,
  CheckCircle2,
  ExternalLink,
  Cpu,
  Upload,
  FolderOpen,
  Download,
  BookmarkCheck,
  MessageSquare,
  Copy,
  Check,
  Wand2,
  Columns2,
  Trash2,
  Volume2,
  Mic,
  Square,
  Crown,
} from 'lucide-react';
import { capabilityClient } from '../services/capabilityClient.ts';
import { CapabilityRegistryInfo } from '../packages/capabilities/capabilityManager.ts';
import {
  AsyncJob,
  MediaAsset,
  NormalizedTranscript,
  NormalizedWebSearchResults,
} from '../packages/capabilities/types.ts';
import { FreeMediaQuotaKind, FreeMediaQuotaSummary } from '../packages/storage/types.ts';
import {
  formatRavionModelBadge,
  formatRavionProviderLabel,
  sanitizeUserFacingModelText,
} from '../shared/ravionBrandSanitizer.ts';
import { ScopedMemoryIdentity } from '../packages/memory/conversationStore.ts';
import { authProvider } from '../packages/auth/localSovereignAuthProvider.ts';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog.ts';
import {
  analyzeImagePromptSubject,
  prependSubjectIdea,
  SUBJECT_IDEA_PRESETS,
} from '../shared/imagePromptGuard.ts';
import { renderRecipeToWebmInBrowser } from '../utils/clientVideoRenderer.ts';
import { useFirebase } from '../contexts/FirebaseContext.tsx';

interface CapabilityCenterModalProps {
  isOpen: boolean;
  onClose: () => void;
  embedded?: boolean;
  onAssetCreated?: (asset: MediaAsset) => void;
  onSendToChat?: (prompt: string) => void;
  onOpenMediaVault?: () => void;
  onOpenUpgradeModal?: () => void;
  geminiConfigured: boolean;
}

interface UploadedFileData {
  name: string;
  mimeType: string;
  sizeBytes: number;
  base64: string;
  dataUrl: string;
  assetId?: string;
}

const STYLE_PRESETS = [
  'Cinematic Cyberpunk',
  'Photorealistic 8K',
  'Editorial Minimalist',
  'Neo-Noir Glass',
  'Concept Art',
];

const MUSIC_TAG_PRESETS = [
  'Ambient',
  'Synthwave',
  'Orchestral',
  'Lo-Fi',
  'Piano',
  'Electric Guitar',
  'Deep Bass',
  'Cinematic',
  'Upbeat',
  'Ethereal',
];

const LANGUAGE_HINTS = [
  { value: 'en-US', label: 'English (US)' },
  { value: 'en-GB', label: 'English (UK)' },
  { value: 'es-ES', label: 'Spanish' },
  { value: 'fr-FR', label: 'French' },
  { value: 'de-DE', label: 'German' },
  { value: 'hi-IN', label: 'Hindi' },
  { value: 'ja-JP', label: 'Japanese' },
];

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB

function formatTimestamp(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function readFileAsUploadData(file: File): Promise<UploadedFileData> {
  return new Promise((resolve, reject) => {
    if (file.size > MAX_UPLOAD_BYTES) {
      reject(new Error(`File "${file.name}" exceeds the 25 MB limit.`));
      return;
    }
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
          : file.name.toLowerCase().endsWith('.webm')
          ? 'audio/webm'
          : 'application/octet-stream');
      resolve({
        name: file.name,
        mimeType: inferredMime,
        sizeBytes: file.size,
        base64,
        dataUrl,
      });
    };
    reader.onerror = () => reject(new Error(`Could not read file "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

function triggerFileDownload(href: string, filename: string): void {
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

export const CapabilityCenterModal: React.FC<CapabilityCenterModalProps> = ({
  isOpen,
  onClose,
  embedded = false,
  onAssetCreated,
  onSendToChat,
  onOpenMediaVault,
  onOpenUpgradeModal,
  geminiConfigured,
}) => {
  const { syncMediaAssetMetadata } = useFirebase();
  const [activeTab, setActiveTab] = useState<'studio' | 'capabilities' | 'jobs' | 'governance'>('studio');
  const [selectedCapId, setSelectedCapId] = useState<string>('media.image.generate');
  const dialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: isOpen && !embedded,
    onClose,
  });

  const [capabilities, setCapabilities] = useState<CapabilityRegistryInfo[]>([]);
  const [jobs, setJobs] = useState<AsyncJob<MediaAsset>[]>([]);
  const [vaultImages, setVaultImages] = useState<MediaAsset[]>([]);
  const [freeQuota, setFreeQuota] = useState<FreeMediaQuotaSummary | null>(null);
  const [showVaultPicker, setShowVaultPicker] = useState(false);

  const [isLoading, setIsLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);

  // Per-capability form states
  const [imagePrompt, setImagePrompt] = useState('');
  const [imageStyleHint, setImageStyleHint] = useState('');
  const [imageAspectRatio, setImageAspectRatio] = useState<'1:1' | '16:9' | '9:16'>('1:1');
  const [subjectIdeaIndex, setSubjectIdeaIndex] = useState(0);
  const [subjectGuardBlocked, setSubjectGuardBlocked] = useState(false);

  const imagePromptGuard = useMemo(
    () => analyzeImagePromptSubject(imagePrompt, subjectIdeaIndex),
    [imagePrompt, subjectIdeaIndex]
  );

  const [editSourceImage, setEditSourceImage] = useState<UploadedFileData | null>(null);
  const [editReferenceImage, setEditReferenceImage] = useState<UploadedFileData | null>(null);
  const [editInstructions, setEditInstructions] = useState('');
  const [editAspectRatio, setEditAspectRatio] = useState<'1:1' | '16:9' | '9:16'>('1:1');
  const [beforeImageUrl, setBeforeImageUrl] = useState<string | null>(null);
  const [compareView, setCompareView] = useState<'after' | 'before' | 'split'>('after');

  const [videoPrompt, setVideoPrompt] = useState('');
  const [videoAspectRatio, setVideoAspectRatio] = useState<'16:9' | '9:16' | '1:1'>('16:9');

  const [animateSourceImage, setAnimateSourceImage] = useState<UploadedFileData | null>(null);
  const [animatePrompt, setAnimatePrompt] = useState('');
  const [animateAspectRatio, setAnimateAspectRatio] = useState<'16:9' | '9:16' | '1:1'>('16:9');

  const [musicPrompt, setMusicPrompt] = useState('');
  const [musicTags, setMusicTags] = useState<string[]>(['Ambient', 'Synthwave']);
  const [customMusicTag, setCustomMusicTag] = useState('');

  const [audioFile, setAudioFile] = useState<UploadedFileData | null>(null);
  const [languageHint, setLanguageHint] = useState('en-US');
  const [isRecordingAudio, setIsRecordingAudio] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [micRecorderError, setMicRecorderError] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const [searchQuery, setSearchQuery] = useState('');

  // Inline Result Stage state
  const [lastResultAsset, setLastResultAsset] = useState<MediaAsset | null>(null);
  const [lastTranscript, setLastTranscript] = useState<NormalizedTranscript | null>(null);
  const [lastSearchResults, setLastSearchResults] = useState<NormalizedWebSearchResults | null>(null);
  const [activeStudioJobId, setActiveStudioJobId] = useState<string | null>(null);
  const [tierUpgradeNotice, setTierUpgradeNotice] = useState<{
    capabilityId: string;
    message: string;
    jobId?: string;
  } | null>(null);
  const [vaultSavedAssetIds, setVaultSavedAssetIds] = useState<Record<string, boolean>>({});
  const [savingVaultAssetId, setSavingVaultAssetId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [clientRenderProgress, setClientRenderProgress] = useState<Record<string, number>>({});
  const clientRenderingJobIdsRef = useRef<Set<string>>(new Set());

  const editSourceFileRef = useRef<HTMLInputElement | null>(null);
  const editRefFileRef = useRef<HTMLInputElement | null>(null);
  const animateSourceFileRef = useRef<HTMLInputElement | null>(null);
  const audioFileRef = useRef<HTMLInputElement | null>(null);

  // Stop any active microphone recording cleanly on unmount
  useEffect(() => {
    return () => {
      if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // Ignore recorder shutdown error
        }
      }
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  const currentUserId = authProvider.getCurrentUser()?.id || 'unauthenticated';
  const identity: ScopedMemoryIdentity = useMemo(
    () => ({
      tenantId: 'default_tenant',
      userId: currentUserId,
      workspaceId: 'ravion_main',
      sessionId: 'session_studio_01',
    }),
    [currentUserId]
  );

  const refreshVaultImages = useCallback(async () => {
    const assets = await capabilityClient.getMediaAssets(identity, 'IMAGE');
    setVaultImages(assets);
  }, [identity]);

  const refreshJobs = useCallback(async () => {
    const latest = await capabilityClient.getJobs(identity);
    setJobs(latest);
    return latest;
  }, [identity]);

  const refreshFreeQuota = useCallback(async () => {
    const quota = await capabilityClient.getFreeMediaQuota();
    if (quota) {
      setFreeQuota(quota);
    }
  }, []);

  useEffect(() => {
    if (!isOpen || !authProvider.getCurrentSession()) return;
    capabilityClient.getCapabilities().then(setCapabilities);
    void refreshJobs();
    void refreshVaultImages();
    void refreshFreeQuota();
  }, [isOpen, refreshJobs, refreshVaultImages, refreshFreeQuota]);

  const hasInFlightJobs = useMemo(
    () =>
      jobs.some(
        (j) =>
          j.status === 'QUEUED' ||
          j.status === 'PROCESSING' ||
          j.status === 'CLIENT_RENDER_REQUIRED' ||
          Boolean(j.requiresClientRender)
      ),
    [jobs]
  );

  const activeStudioJob = useMemo(
    () => (activeStudioJobId ? jobs.find((j) => j.jobId === activeStudioJobId) || null : null),
    [jobs, activeStudioJobId]
  );

  const failedClientRenderJobIdsRef = useRef<Set<string>>(new Set());

  // Automatic client-side Canvas + MediaRecorder WebM fallback whenever server ffmpeg fails or is unavailable
  useEffect(() => {
    if (!isOpen) return;
    const pendingClientJobs = jobs.filter(
      (j) =>
        (j.status === 'CLIENT_RENDER_REQUIRED' || Boolean(j.requiresClientRender)) &&
        Boolean(j.clientRenderRecipe) &&
        !clientRenderingJobIdsRef.current.has(j.jobId) &&
        !failedClientRenderJobIdsRef.current.has(j.jobId)
    );
    if (pendingClientJobs.length === 0) return;

    for (const job of pendingClientJobs) {
      const recipe = job.clientRenderRecipe;
      if (!recipe) continue;
      clientRenderingJobIdsRef.current.add(job.jobId);
      setClientRenderProgress((prev) => ({ ...prev, [job.jobId]: 5 }));

      void (async () => {
        try {
          const rendered = await renderRecipeToWebmInBrowser(recipe, (pct) => {
            setClientRenderProgress((prev) => ({ ...prev, [job.jobId]: pct }));
          });

          const attached = await capabilityClient.completeClientRenderJob(job.jobId, {
            videoDataUrl: rendered.dataUrl,
            mimeType: rendered.mimeType,
            durationSeconds: rendered.durationSeconds,
            fileSizeBytes: rendered.fileSizeBytes,
          });

          if (!attached.success || !attached.asset) {
            throw new Error(attached.error || 'Could not attach browser-rendered WebM video to job.');
          }

          setVaultSavedAssetIds((prev) => ({ ...prev, [attached.asset!.assetId]: true }));
          if (activeStudioJobId === job.jobId) {
            setLastResultAsset(attached.asset);
            setTierUpgradeNotice(null);
            setErrorMessage(null);
            setStatusMessage(
              `Video ready via ${sanitizeUserFacingModelText(recipe.fallbackLabel)} (Browser WebM studio) and saved to Media Vault.`
            );
            setActiveStudioJobId(null);
          }
          onAssetCreated?.(attached.asset);
          void syncMediaAssetMetadata(attached.asset);
          await refreshJobs();
          void refreshVaultImages();
          void refreshFreeQuota();
        } catch (renderErr) {
          failedClientRenderJobIdsRef.current.add(job.jobId);
          if (activeStudioJobId === job.jobId) {
            setErrorMessage(
              sanitizeUserFacingModelText(
                `Browser WebM render fallback failed: ${(renderErr as Error).message}`
              )
            );
            setStatusMessage(null);
            setActiveStudioJobId(null);
          }
        } finally {
          clientRenderingJobIdsRef.current.delete(job.jobId);
          setClientRenderProgress((prev) => {
            const next = { ...prev };
            delete next[job.jobId];
            return next;
          });
        }
      })();
    }
  }, [isOpen, jobs, activeStudioJobId, onAssetCreated, syncMediaAssetMetadata, refreshJobs, refreshVaultImages, refreshFreeQuota]);

  // Sync completed/failed/tier-upgrade tracked studio job straight into Inline Result Stage
  useEffect(() => {
    if (!activeStudioJob) return;
    if (activeStudioJob.status === 'COMPLETED' && activeStudioJob.resultAsset) {
      const completedAsset = activeStudioJob.resultAsset;
      const engineBadge = formatRavionModelBadge(
        completedAsset.modelOrService,
        completedAsset.providerId,
        completedAsset.metadata
      );
      setLastResultAsset(completedAsset);
      setTierUpgradeNotice(null);
      setStatusMessage(
        `${completedAsset.type === 'MUSIC' ? 'Music track' : 'Video'} ready via ${engineBadge}.`
      );
      setErrorMessage(null);
      setActiveStudioJobId(null);
      onAssetCreated?.(completedAsset);
      void syncMediaAssetMetadata(completedAsset);
      void refreshVaultImages();
      void refreshFreeQuota();
    } else if (activeStudioJob.status === 'TIER_UPGRADE_REQUIRED') {
      setTierUpgradeNotice({
        capabilityId: activeStudioJob.capabilityId,
        jobId: activeStudioJob.jobId,
        message: sanitizeUserFacingModelText(
          activeStudioJob.error?.message ||
            'Daily free allowance reached for this studio capability. Upgrade to RAVION Pro for unlimited generation, or try again after 00:00 UTC.'
        ),
      });
      setStatusMessage(null);
      setErrorMessage(null);
      setActiveStudioJobId(null);
      void refreshFreeQuota();
    } else if (activeStudioJob.status === 'FAILED') {
      setErrorMessage(
        sanitizeUserFacingModelText(
          activeStudioJob.error?.message || 'Background generation job failed. Please retry.'
        )
      );
      setStatusMessage(null);
      setActiveStudioJobId(null);
    } else if (activeStudioJob.status === 'CANCELLED') {
      setStatusMessage('Async generation job was cancelled.');
      setActiveStudioJobId(null);
    }
  }, [activeStudioJob, onAssetCreated, syncMediaAssetMetadata, refreshVaultImages, refreshFreeQuota]);

  // Live polling whenever Async Jobs tab is open OR any job is still QUEUED/PROCESSING/CLIENT_RENDER_REQUIRED
  useEffect(() => {
    if (!isOpen || !authProvider.getCurrentSession()) return;
    if (activeTab !== 'jobs' && !hasInFlightJobs && !activeStudioJobId) return;

    const interval = setInterval(() => {
      if (!authProvider.getCurrentSession()) return;
      void refreshJobs();
    }, 1500);

    return () => clearInterval(interval);
  }, [isOpen, activeTab, hasInFlightJobs, activeStudioJobId, refreshJobs]);

  if (!isOpen) return null;

  const activeJobCount = jobs.filter(
    (j) =>
      j.status === 'QUEUED' ||
      j.status === 'PROCESSING' ||
      j.status === 'CLIENT_RENDER_REQUIRED' ||
      Boolean(j.requiresClientRender)
  ).length;

  const handleCopyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      setErrorMessage('Clipboard access was blocked by the browser.');
    }
  };

  const handleImageFileSelect = async (
    file: File | undefined,
    setter: (data: UploadedFileData | null) => void
  ) => {
    if (!file) return;
    setErrorMessage(null);
    try {
      const uploaded = await readFileAsUploadData(file);
      setter(uploaded);
    } catch (err) {
      setErrorMessage((err as Error).message);
    }
  };

  const handleStartMicRecording = async () => {
    setMicRecorderError(null);
    setErrorMessage(null);
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setMicRecorderError('Browser microphone recording is not supported in this environment.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : MediaRecorder.isTypeSupported('audio/mp4')
        ? 'audio/mp4'
        : '';

      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);
      recordedChunksRef.current = [];

      recorder.ondataavailable = (ev: BlobEvent) => {
        if (ev.data && ev.data.size > 0) {
          recordedChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const rawMime = (recorder.mimeType || 'audio/webm').split(';')[0] || 'audio/webm';
        const blob = new Blob(recordedChunksRef.current, { type: rawMime });
        const ext = rawMime.includes('mp4') ? 'm4a' : rawMime.includes('wav') ? 'wav' : 'webm';
        const fileName = `mic-recording-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.${ext}`;
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = typeof reader.result === 'string' ? reader.result : '';
          const commaIdx = dataUrl.indexOf(',');
          const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
          if (base64) {
            setAudioFile({
              name: fileName,
              mimeType: rawMime,
              sizeBytes: blob.size,
              base64,
              dataUrl,
            });
            setStatusMessage(`Recorded ${fileName} (${formatBytes(blob.size)}). Ready to transcribe.`);
          }
        };
        reader.readAsDataURL(blob);

        if (mediaStreamRef.current) {
          mediaStreamRef.current.getTracks().forEach((t) => t.stop());
          mediaStreamRef.current = null;
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecordingSeconds(0);
      setIsRecordingAudio(true);
      if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = setInterval(() => {
        setRecordingSeconds((prev) => prev + 1);
      }, 1000);
    } catch (err) {
      setMicRecorderError(
        (err as Error)?.message || 'Microphone permission denied or device unavailable.'
      );
      setIsRecordingAudio(false);
    }
  };

  const handleStopMicRecording = () => {
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    setIsRecordingAudio(false);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const handleSelectVaultImage = (asset: MediaAsset, target: 'edit' | 'animate') => {
    const commaIdx = asset.storageLocation.indexOf(',');
    const base64 =
      asset.storageLocation.startsWith('data:') && commaIdx >= 0
        ? asset.storageLocation.slice(commaIdx + 1)
        : '';
    const uploadData: UploadedFileData = {
      name: asset.title || asset.assetId,
      mimeType: asset.mimeType || 'image/png',
      sizeBytes: asset.fileSizeBytes || 0,
      base64,
      dataUrl: asset.storageLocation,
      assetId: asset.assetId,
    };
    if (target === 'edit') {
      setEditSourceImage(uploadData);
    } else {
      setAnimateSourceImage(uploadData);
    }
    setShowVaultPicker(false);
    setErrorMessage(null);
  };

  const handleToggleMusicTag = (tag: string) => {
    setMusicTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const handleAddCustomMusicTag = () => {
    const clean = customMusicTag.trim();
    if (!clean) return;
    if (!musicTags.includes(clean)) {
      setMusicTags((prev) => [...prev, clean]);
    }
    setCustomMusicTag('');
  };

  const handleRefineImageResult = (asset: MediaAsset) => {
    const commaIdx = asset.storageLocation.indexOf(',');
    const base64 =
      asset.storageLocation.startsWith('data:') && commaIdx >= 0
        ? asset.storageLocation.slice(commaIdx + 1)
        : '';
    setSelectedCapId('media.image.edit');
    setEditSourceImage({
      name: asset.title || 'Previous Studio Result',
      mimeType: asset.mimeType || 'image/png',
      sizeBytes: asset.fileSizeBytes || 0,
      base64,
      dataUrl: asset.storageLocation,
      assetId: asset.assetId,
    });
    setBeforeImageUrl(asset.storageLocation);
    setEditInstructions('');
    setStatusMessage('Loaded generated image as new source. Describe your next refinement.');
    setErrorMessage(null);
  };

  const handleSaveToMediaVault = async (asset: MediaAsset) => {
    setSavingVaultAssetId(asset.assetId);
    const res = await capabilityClient.saveMediaAsset(asset, identity);
    setSavingVaultAssetId(null);
    if (res.success && res.asset) {
      setVaultSavedAssetIds((prev) => ({ ...prev, [asset.assetId]: true }));
      setStatusMessage(`Saved "${res.asset.title}" to your Media Vault.`);
      onAssetCreated?.(res.asset);
      void syncMediaAssetMetadata(res.asset);
      void refreshVaultImages();
    } else {
      setErrorMessage(res.error || 'Could not save asset to Media Vault.');
    }
  };

  const handleSaveTranscriptToVault = async (transcript: NormalizedTranscript) => {
    const formatted =
      transcript.segments && transcript.segments.length > 0
        ? transcript.segments
            .map((s) => `[${formatTimestamp(s.startMs)}] ${s.text}`)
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
      title: `Transcript: ${audioFile?.name || transcript.transcriptId}`,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      providerId: transcript.providerId,
      modelOrService: transcript.modelUsed,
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
      isSimulated: transcript.isSimulated,
    };
    await handleSaveToMediaVault(asset);
  };

  const handleOpenAssetInChat = (asset: MediaAsset) => {
    const cleanEngine = formatRavionModelBadge(asset.modelOrService, asset.providerId, asset.metadata);
    const promptText =
      asset.type === 'IMAGE'
        ? `I just generated an image in RAVION Multimodal Studio ("${asset.title}", engine: ${cleanEngine}). Help me critique it or suggest creative refinements.`
        : asset.type === 'VIDEO'
        ? `I just generated a video clip in RAVION Multimodal Studio ("${asset.title}", engine: ${cleanEngine}). Suggest storyboard extensions, narration, or caption ideas.`
        : `I just generated an audio track in RAVION Multimodal Studio ("${asset.title}", engine: ${cleanEngine}). Suggest mixing notes, mood pairing, or lyrics.`;
    if (onSendToChat) {
      onSendToChat(promptText);
    } else {
      void handleCopyText(promptText, 'chat_fallback');
    }
  };

  const handleSendTranscriptToChat = (transcript: NormalizedTranscript) => {
    const summaryPrompt = `Here is an audio transcript from RAVION Studio (${transcript.detectedLanguage || 'en-US'}):\n\n${transcript.text}\n\nPlease summarize the key points and action items.`;
    if (onSendToChat) {
      onSendToChat(summaryPrompt);
    } else {
      void handleCopyText(summaryPrompt, 'transcript_chat');
    }
  };

  const handleSendSearchToChat = (searchRes: NormalizedWebSearchResults) => {
    const citations = searchRes.results
      .slice(0, 5)
      .map((r, i) => `${i + 1}. ${r.title} (${r.url})`)
      .join('\n');
    const prompt = `Based on this live web search for "${searchRes.query}":\n\n${searchRes.summary || searchRes.results[0]?.snippet || ''}\n\nSources:\n${citations}\n\nAnalyze the implications and answer any key follow-up questions.`;
    if (onSendToChat) {
      onSendToChat(prompt);
    } else {
      void handleCopyText(prompt, 'search_chat');
    }
  };

  const handleAddSubjectIdea = () => {
    const nextPrompt = prependSubjectIdea(imagePrompt, imagePromptGuard.suggestedSubject);
    setImagePrompt(nextPrompt);
    setSubjectIdeaIndex((prev) => (prev + 1) % SUBJECT_IDEA_PRESETS.length);
    setSubjectGuardBlocked(false);
    setErrorMessage(null);
  };

  const handleExecuteCapability = async (
    userConfirmed = false,
    allowSubjectlessPrompt = false
  ) => {
    setErrorMessage(null);
    setErrorCode(null);
    setStatusMessage(null);
    setTierUpgradeNotice(null);

    let payload: Record<string, unknown> = {};
    let shouldConfirm = userConfirmed;

    if (selectedCapId === 'media.image.generate') {
      const prompt = imagePrompt.trim();
      if (!prompt) {
        setErrorMessage('Enter an image prompt to generate.');
        return;
      }
      if (!allowSubjectlessPrompt && imagePromptGuard.needsSubject) {
        setSubjectGuardBlocked(true);
        return;
      }
      setSubjectGuardBlocked(false);
      payload = {
        prompt,
        aspectRatio: imageAspectRatio,
        styleHint: imageStyleHint.trim() || undefined,
      };
    } else if (selectedCapId === 'media.image.edit') {
      if (!editSourceImage) {
        setErrorMessage('Upload a source image or select one from Media Vault before editing.');
        return;
      }
      const instructions = editInstructions.trim();
      if (!instructions) {
        setErrorMessage('Describe the edits you want applied to the source image.');
        return;
      }
      setBeforeImageUrl(editSourceImage.dataUrl);
      setCompareView('after');
      payload = {
        sourceAssetId: editSourceImage.assetId,
        sourceImageBase64: editSourceImage.base64 || undefined,
        sourceImageMimeType: editSourceImage.mimeType,
        referenceImageBase64: editReferenceImage?.base64 || undefined,
        referenceImageMimeType: editReferenceImage?.mimeType || undefined,
        aspectRatio: editAspectRatio,
        instructions,
        preserveOriginal: true,
      };
    } else if (selectedCapId === 'media.video.generate') {
      const prompt = videoPrompt.trim();
      if (!prompt) {
        setErrorMessage('Enter a video prompt before queuing generation.');
        return;
      }
      shouldConfirm = true;
      payload = {
        prompt,
        aspectRatio: videoAspectRatio,
        durationSeconds: 6,
      };
    } else if (selectedCapId === 'media.image.animate') {
      if (!animateSourceImage) {
        setErrorMessage('Upload a starting image or pick one from Media Vault to animate.');
        return;
      }
      const motionPrompt = animatePrompt.trim();
      if (!motionPrompt) {
        setErrorMessage('Describe the camera motion or animation behavior.');
        return;
      }
      shouldConfirm = true;
      payload = {
        sourceAssetId: animateSourceImage.assetId,
        sourceImageBase64: animateSourceImage.base64 || undefined,
        sourceImageMimeType: animateSourceImage.mimeType,
        animationInstruction: motionPrompt,
        aspectRatio: animateAspectRatio,
      };
    } else if (selectedCapId === 'media.music.generate') {
      const description = musicPrompt.trim();
      if (!description) {
        setErrorMessage('Describe the music track you want RAVION Audio to compose.');
        return;
      }
      shouldConfirm = true;
      payload = {
        description,
        genreOrMood: musicTags.join(', '),
        tags: musicTags,
        durationSeconds: 30,
      };
    } else if (selectedCapId === 'audio.transcribe') {
      if (!audioFile || !audioFile.base64) {
        setErrorMessage('Upload an audio file (.mp3, .wav, .m4a, or .webm) or record from your microphone to transcribe.');
        return;
      }
      payload = {
        audioBase64: audioFile.base64,
        audioMimeType: audioFile.mimeType,
        languageHint,
      };
    } else if (selectedCapId === 'network.search') {
      const query = searchQuery.trim();
      if (!query) {
        setErrorMessage('Enter a search query to run Web Search Grounding.');
        return;
      }
      payload = { query };
    }

    setIsLoading(true);
    if (selectedCapId !== 'media.image.edit') {
      setBeforeImageUrl(null);
    }

    const res = await capabilityClient.invokeCapability(
      selectedCapId,
      payload,
      identity,
      shouldConfirm
    );

    setIsLoading(false);

    if (!res.success || !res.result) {
      setErrorMessage(sanitizeUserFacingModelText(res.error || 'Capability execution failed.'));
      setErrorCode(res.code || null);
      return;
    }

    if (selectedCapId === 'media.image.generate' || selectedCapId === 'media.image.edit') {
      const asset = res.result as MediaAsset;
      const engineBadge = formatRavionModelBadge(
        asset.modelOrService,
        asset.providerId,
        asset.metadata
      );
      setLastResultAsset(asset);
      setLastTranscript(null);
      setLastSearchResults(null);
      setActiveStudioJobId(null);
      setVaultSavedAssetIds((prev) => ({ ...prev, [asset.assetId]: true }));
      setStatusMessage(
        `${selectedCapId === 'media.image.edit' ? 'Image edited' : 'Image generated'} via ${engineBadge}.`
      );
      onAssetCreated?.(asset);
      void syncMediaAssetMetadata(asset);
      void refreshVaultImages();
    } else if (
      selectedCapId === 'media.video.generate' ||
      selectedCapId === 'media.image.animate' ||
      selectedCapId === 'media.music.generate'
    ) {
      const job = res.result as AsyncJob<MediaAsset>;
      setLastTranscript(null);
      setLastSearchResults(null);
      setLastResultAsset(null);
      if (job.status === 'TIER_UPGRADE_REQUIRED') {
        setTierUpgradeNotice({
          capabilityId: job.capabilityId,
          jobId: job.jobId,
          message: sanitizeUserFacingModelText(
            job.error?.message ||
              'Free-tier quota limit reached for this studio tool. Upgrade to RAVION Pro to unlock unlimited generation.'
          ),
        });
        setActiveStudioJobId(null);
      } else {
        setActiveStudioJobId(job.jobId);
        setStatusMessage(
          `Queued async job ${job.jobId} (${formatRavionModelBadge(job.modelOrService)}). Tracking live progress below and in Async Jobs.`
        );
      }
      await refreshJobs();
      void refreshFreeQuota();
    } else if (selectedCapId === 'audio.transcribe') {
      const transcript = res.result as NormalizedTranscript;
      setLastTranscript(transcript);
      setLastResultAsset(null);
      setLastSearchResults(null);
      setActiveStudioJobId(null);
      setStatusMessage(`Audio transcribed via ${formatRavionModelBadge(transcript.modelUsed, transcript.providerId)}.`);
    } else if (selectedCapId === 'network.search') {
      const searchRes = res.result as NormalizedWebSearchResults;
      setLastSearchResults(searchRes);
      setLastResultAsset(null);
      setLastTranscript(null);
      setActiveStudioJobId(null);
      setStatusMessage(
        searchRes.groundingMode === 'ungrounded_free_tier'
          ? 'Answered via RAVION Search · Standard mode.'
          : `Grounded search completed (${searchRes.results.length} source${searchRes.results.length === 1 ? '' : 's'}).`
      );
    }
  };

  const handleCancelJob = async (jobId: string) => {
    await capabilityClient.cancelJob(jobId);
    await refreshJobs();
  };

  const capabilityItems = [
    {
      id: 'media.image.generate',
      name: '1. Image Generation',
      icon: ImageIcon,
      desc: 'Text to high-fidelity image (RAVION Vision)',
    },
    {
      id: 'media.image.edit',
      name: '2. Image Editing',
      icon: Sparkles,
      desc: 'Non-destructive edit, reference & refine',
    },
    {
      id: 'media.video.generate',
      name: '3. Video Generation',
      icon: Video,
      desc: 'Async text to video (RAVION Motion)',
    },
    {
      id: 'media.image.animate',
      name: '4. Image Animation',
      icon: Play,
      desc: 'Async image-to-video motion synthesis',
    },
    {
      id: 'media.music.generate',
      name: '5. Music Generation',
      icon: Music,
      desc: 'Async harmonic audio track (RAVION Audio)',
    },
    {
      id: 'audio.transcribe',
      name: '6. Audio Transcription',
      icon: FileText,
      desc: 'Audio upload to timestamped transcript',
    },
    {
      id: 'network.search',
      name: '7. Web Search Grounding',
      icon: Search,
      desc: 'Live web summary & verified citations',
    },
  ];

  const renderFreeQuotaBanner = (kind: FreeMediaQuotaKind, engineLabel: string) => {
    const bucket = freeQuota?.[kind];
    const unlimited = freeQuota?.unlimited ?? false;
    const limit = bucket?.limit ?? 2;
    const remaining = bucket?.remaining ?? 2;
    const isExhausted = !unlimited && remaining <= 0;

    return (
      <div
        data-testid={`free-quota-banner-${kind}`}
        className={`px-3 py-2 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2 ${
          unlimited
            ? 'bg-violet-500/10 border-violet-400/35 text-violet-200'
            : isExhausted
            ? 'bg-amber-500/10 border-amber-400/40 text-amber-200'
            : 'bg-cyan-500/10 border-cyan-400/30 text-cyan-200'
        }`}
      >
        <div className="flex flex-wrap items-center gap-2">
          <Sparkles className="w-3.5 h-3.5 shrink-0" />
          <span className="font-semibold">
            {unlimited
              ? 'Unlimited Generations (Pro / Master)'
              : `${remaining}/${limit} Free Generations Remaining Today`}
          </span>
          <span className="text-[11px] font-mono opacity-80">• {engineLabel}</span>
        </div>
        {!unlimited && (
          <div className="flex items-center gap-2 text-[11px] font-mono">
            <span className="opacity-75">Resets 00:00 UTC</span>
            {isExhausted && onOpenUpgradeModal && (
              <button
                type="button"
                onClick={onOpenUpgradeModal}
                className="px-2 py-0.5 rounded bg-amber-400/20 hover:bg-amber-400/30 border border-amber-300/45 text-amber-100 font-semibold cursor-pointer"
              >
                Upgrade
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderSourceImagePicker = (
    target: 'edit' | 'animate',
    currentImage: UploadedFileData | null,
    onClear: () => void,
    inputRef: React.RefObject<HTMLInputElement | null>,
    onFileChange: (file?: File) => void
  ) => (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="block text-xs font-semibold text-slate-300">
          Source Image <span className="text-cyan-400">*</span>
        </label>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-200 flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            Upload Device
          </button>
          <button
            type="button"
            onClick={() => {
              void refreshVaultImages();
              setShowVaultPicker((prev) => !prev);
            }}
            className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-violet-500/15 hover:bg-violet-500/25 border border-violet-500/40 text-violet-200 flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            Pick from Media Vault ({vaultImages.length})
          </button>
        </div>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        onChange={(e) => {
          onFileChange(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      {currentImage ? (
        <div className="p-2.5 rounded-xl bg-black/50 border border-cyan-500/35 flex items-center gap-3">
          <img
            src={currentImage.dataUrl}
            alt={currentImage.name}
            className="w-16 h-16 rounded-lg object-cover border border-white/10 shrink-0 bg-black"
          />
          <div className="flex-1 min-w-0">
            <div className="text-xs font-semibold text-white truncate">{currentImage.name}</div>
            <div className="text-[11px] text-slate-400 font-mono">
              {currentImage.mimeType}
              {currentImage.sizeBytes > 0 ? ` • ${formatBytes(currentImage.sizeBytes)}` : ''}
              {currentImage.assetId ? ` • Vault ID: ${currentImage.assetId}` : ''}
            </div>
          </div>
          <button
            type="button"
            onClick={onClear}
            aria-label="Remove source image"
            className="p-1.5 rounded-lg bg-white/5 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 transition-colors cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="w-full py-5 px-4 rounded-xl border border-dashed border-cyan-500/35 bg-black/30 hover:bg-cyan-500/5 hover:border-cyan-400/60 transition-all flex flex-col items-center justify-center gap-1.5 text-center cursor-pointer"
        >
          <Upload className="w-5 h-5 text-cyan-400" />
          <span className="text-xs font-medium text-slate-200">
            Click to upload PNG, JPG, or WebP from device
          </span>
          <span className="text-[11px] text-slate-400">
            Or select an existing image from your Media Vault above
          </span>
        </button>
      )}

      {showVaultPicker && (
        <div className="p-3 rounded-xl bg-[#060A14] border border-violet-500/40 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-violet-300">
              Media Vault Images
            </span>
            <button
              type="button"
              onClick={() => setShowVaultPicker(false)}
              className="text-[11px] text-slate-400 hover:text-white cursor-pointer"
            >
              Close
            </button>
          </div>
          {vaultImages.length === 0 ? (
            <div className="text-xs text-slate-400 py-3 text-center">
              No images in your Media Vault yet. Generate an image first or upload from your device.
            </div>
          ) : (
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 max-h-44 overflow-y-auto pr-1">
              {vaultImages.map((img) => (
                <button
                  key={img.assetId}
                  type="button"
                  onClick={() => handleSelectVaultImage(img, target)}
                  className="group relative rounded-lg overflow-hidden border border-white/10 hover:border-cyan-400 bg-black aspect-square text-left cursor-pointer"
                  title={img.title}
                >
                  <img
                    src={img.storageLocation}
                    alt={img.title}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                  />
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/60 to-transparent px-1.5 py-1 text-[10px] text-slate-200 truncate">
                    {img.title}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div
      className={
        embedded
          ? 'w-full flex-1 min-h-[70vh] flex flex-col'
          : 'fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/80 backdrop-blur-md animate-fadeIn'
      }
      role={embedded ? 'region' : 'dialog'}
      aria-modal={embedded ? undefined : 'true'}
      aria-label="RAVION Capability Center"
    >
      <div
        ref={dialogRef}
        tabIndex={embedded ? undefined : -1}
        className={
          embedded
            ? 'relative w-full flex-1 min-h-[70vh] bg-[#070B12]/95 border border-cyan-500/30 rounded-2xl shadow-xl flex flex-col overflow-hidden overflow-x-hidden text-slate-100 outline-none'
            : 'relative w-full max-w-[95vw] sm:max-w-5xl h-[90vh] sm:h-[85vh] bg-[#070B12] border border-cyan-500/30 rounded-2xl shadow-2xl flex flex-col overflow-hidden overflow-x-hidden text-slate-100 outline-none'
        }
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 px-3.5 sm:px-6 py-3 sm:py-4 border-b border-white/10 bg-[#0A101D] shrink-0">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg bg-gradient-to-br from-cyan-500/20 to-violet-500/20 border border-cyan-500/40 flex items-center justify-center text-cyan-300 shrink-0">
              <Sparkles className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-sm sm:text-lg font-bold tracking-wide flex flex-wrap items-center gap-1.5 sm:gap-2">
                <span>RAVION Capability Center</span>
                <span className="text-[10px] sm:text-xs px-2 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-500/40 text-cyan-300 font-mono whitespace-nowrap">
                  Multimodal Studio
                </span>
              </h2>
              <p className="text-[11px] sm:text-xs text-slate-400 break-words">
                End-to-end execution of image, editing, video, animation, music, transcription, and live web grounding.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close Capability Center"
            className="p-2 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Switcher */}
        <div className="flex items-center px-3 sm:px-6 border-b border-white/5 bg-[#05080E] gap-1.5 sm:gap-2 text-xs sm:text-sm font-medium overflow-x-auto no-scrollbar shrink-0">
          <button
            onClick={() => setActiveTab('studio')}
            className={`px-3 sm:px-4 py-2.5 sm:py-3 border-b-2 flex items-center gap-1.5 sm:gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              activeTab === 'studio'
                ? 'border-cyan-400 text-cyan-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Sparkles className="w-4 h-4 shrink-0" />
            Multimodal Studio
          </button>
          <button
            onClick={() => setActiveTab('capabilities')}
            className={`px-3 sm:px-4 py-2.5 sm:py-3 border-b-2 flex items-center gap-1.5 sm:gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              activeTab === 'capabilities'
                ? 'border-cyan-400 text-cyan-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Layers className="w-4 h-4 shrink-0" />
            Capability Catalog ({capabilities.length})
          </button>
          <button
            onClick={() => setActiveTab('jobs')}
            className={`px-3 sm:px-4 py-2.5 sm:py-3 border-b-2 flex items-center gap-1.5 sm:gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              activeTab === 'jobs'
                ? 'border-cyan-400 text-cyan-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Clock className="w-4 h-4 shrink-0" />
            Async Jobs ({jobs.length})
            {activeJobCount > 0 && (
              <span className="ml-1 px-1.5 py-0.5 rounded-full bg-cyan-500/20 border border-cyan-400/50 text-[10px] font-mono text-cyan-200 animate-pulse">
                {activeJobCount} running
              </span>
            )}
          </button>
          <button
            onClick={() => setActiveTab('governance')}
            className={`px-3 sm:px-4 py-2.5 sm:py-3 border-b-2 flex items-center gap-1.5 sm:gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              activeTab === 'governance'
                ? 'border-cyan-400 text-cyan-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Shield className="w-4 h-4 shrink-0" />
            Governance & Quotas
          </button>
        </div>

        {/* Body Content */}
        <div className="flex-1 overflow-y-auto overflow-x-hidden p-3.5 sm:p-6 bg-[#04060A]">
          {activeTab === 'studio' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6">
              {/* Left Selector: The 7 Multimodal Capabilities */}
              <div className="lg:col-span-4 space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
                  Select Multimodal Capability
                </h3>
                {capabilityItems.map((item) => {
                  const Icon = item.icon;
                  const isSelected = selectedCapId === item.id;
                  return (
                    <button
                      key={item.id}
                      onClick={() => {
                        setSelectedCapId(item.id);
                        setShowVaultPicker(false);
                        setErrorMessage(null);
                        setStatusMessage(null);
                      }}
                      className={`w-full text-left p-3 rounded-xl border transition-all flex items-start gap-3 cursor-pointer ${
                        isSelected
                          ? 'bg-gradient-to-r from-cyan-500/15 to-violet-500/10 border-cyan-400/60 shadow-[0_0_18px_rgba(0,240,255,0.16)] text-white'
                          : 'bg-[#0A101C]/60 border-white/5 hover:border-white/15 text-slate-300'
                      }`}
                    >
                      <div
                        className={`p-2 rounded-lg shrink-0 ${
                          isSelected
                            ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-400/30'
                            : 'bg-white/5 text-slate-400'
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="font-semibold text-sm">{item.name}</div>
                        <div className="text-xs text-slate-400 truncate">{item.desc}</div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Right Dynamic Execution Panel & Inline Result Stage */}
              <div className="lg:col-span-8 flex flex-col gap-4 min-w-0">
                <div className="p-3.5 sm:p-5 rounded-xl border border-cyan-500/25 bg-[#0A111F]/85 shadow-[0_0_24px_rgba(0,229,255,0.06)] flex flex-col gap-4 min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-bold text-sm sm:text-base text-cyan-300 flex items-center gap-2">
                      <Cpu className="w-4 h-4 shrink-0" />
                      {capabilityItems.find((c) => c.id === selectedCapId)?.name || 'Configuration'}
                    </h3>
                    <span className="text-[11px] sm:text-xs font-mono px-2 py-0.5 rounded bg-white/5 border border-white/10 text-slate-300 break-words max-w-full">
                      {geminiConfigured ? 'RAVION Multimodal Engine [LIVE]' : 'RAVION Studio Demo [EMULATED]'}
                    </span>
                  </div>

                  {/* 1. IMAGE GENERATION */}
                  {selectedCapId === 'media.image.generate' && (
                    <div className="space-y-3.5">
                      <div>
                        <label className="block text-xs font-semibold text-slate-300 mb-1">
                          Image Prompt <span className="text-cyan-400">*</span>
                        </label>
                        <textarea
                          rows={3}
                          value={imagePrompt}
                          onChange={(e) => {
                            setImagePrompt(e.target.value);
                            setSubjectGuardBlocked(false);
                          }}
                          placeholder="e.g., A sleek obsidian cyber-observatory perched on an alpine ridge beneath twin cyan-and-violet auroras"
                          className="w-full px-3 py-2 bg-black/45 border border-white/10 rounded-lg text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                        />
                        {imagePromptGuard.needsSubject && (
                          <div
                            data-testid="image-subject-guard-tip"
                            className={`mt-2 px-3 py-2 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2 transition-colors ${
                              subjectGuardBlocked
                                ? 'bg-amber-500/15 border-amber-400/50 text-amber-100'
                                : 'bg-cyan-500/10 border-cyan-500/30 text-slate-200'
                            }`}
                          >
                            <div className="flex items-start gap-2 min-w-0 flex-1">
                              <Sparkles
                                className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                                  subjectGuardBlocked ? 'text-amber-300' : 'text-cyan-300'
                                }`}
                              />
                              <p className="leading-relaxed">
                                <span className="font-semibold text-white">Subject-first tip:</span>{' '}
                                Name a specific subject (person, place, or object) before your style
                                modifiers for sharper, intentional visuals.
                              </p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                data-testid="add-subject-idea-chip"
                                onClick={handleAddSubjectIdea}
                                className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/50 text-cyan-100 transition-colors cursor-pointer"
                              >
                                + Add subject idea
                              </button>
                              {subjectGuardBlocked && (
                                <button
                                  type="button"
                                  data-testid="generate-anyway-btn"
                                  onClick={() => void handleExecuteCapability(false, true)}
                                  className="px-2 py-1 rounded-md text-[11px] text-amber-200/80 hover:text-amber-100 underline underline-offset-2 cursor-pointer"
                                >
                                  Generate anyway
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                            Aspect Ratio
                          </label>
                          <div className="flex gap-2">
                            {(
                              [
                                { ratio: '1:1', label: 'Square' },
                                { ratio: '16:9', label: 'Landscape' },
                                { ratio: '9:16', label: 'Portrait' },
                              ] as const
                            ).map(({ ratio, label }) => (
                              <button
                                key={ratio}
                                type="button"
                                onClick={() => setImageAspectRatio(ratio)}
                                className={`flex-1 px-2.5 py-1.5 rounded-lg text-xs font-mono border transition-all cursor-pointer flex flex-col items-center leading-tight ${
                                  imageAspectRatio === ratio
                                    ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                                    : 'bg-white/5 border-white/10 text-slate-400 hover:text-white'
                                }`}
                              >
                                <span>{ratio}</span>
                                <span className="text-[10px] opacity-70">{label}</span>
                              </button>
                            ))}
                          </div>
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                            Optional Style Hint
                          </label>
                          <input
                            type="text"
                            value={imageStyleHint}
                            onChange={(e) => setImageStyleHint(e.target.value)}
                            placeholder="e.g., Volumetric lighting, 35mm film grain"
                            className="w-full px-3 py-1.5 bg-black/45 border border-white/10 rounded-lg text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {STYLE_PRESETS.map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setImageStyleHint(preset)}
                            className={`px-2.5 py-1 rounded-md text-[11px] border transition-colors cursor-pointer ${
                              imageStyleHint === preset
                                ? 'bg-violet-500/25 border-violet-400 text-violet-200'
                                : 'bg-white/5 border-white/10 text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {preset}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* 2. IMAGE EDITING */}
                  {selectedCapId === 'media.image.edit' && (
                    <div className="space-y-3.5">
                      {renderSourceImagePicker(
                        'edit',
                        editSourceImage,
                        () => setEditSourceImage(null),
                        editSourceFileRef,
                        (file) => void handleImageFileSelect(file, setEditSourceImage)
                      )}

                      <div>
                        <label className="block text-xs font-semibold text-slate-300 mb-1">
                          Edit Instruction Prompt <span className="text-cyan-400">*</span>
                        </label>
                        <textarea
                          rows={3}
                          value={editInstructions}
                          onChange={(e) => setEditInstructions(e.target.value)}
                          placeholder="e.g., Replace the sky with a glowing twilight nebula, add subtle cyan rim lighting, keep the foreground intact"
                          className="w-full px-3 py-2 bg-black/45 border border-white/10 rounded-lg text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {/* Optional Reference Image */}
                        <div>
                          <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                            Optional Reference Image
                          </label>
                          <input
                            ref={editRefFileRef}
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            className="hidden"
                            onChange={(e) => {
                              void handleImageFileSelect(e.target.files?.[0], setEditReferenceImage);
                              e.target.value = '';
                            }}
                          />
                          {editReferenceImage ? (
                            <div className="p-2 rounded-lg bg-black/45 border border-violet-500/35 flex items-center gap-2.5">
                              <img
                                src={editReferenceImage.dataUrl}
                                alt={editReferenceImage.name}
                                className="w-10 h-10 rounded object-cover shrink-0 border border-white/10"
                              />
                              <span className="text-xs text-slate-200 truncate flex-1">
                                {editReferenceImage.name}
                              </span>
                              <button
                                type="button"
                                onClick={() => setEditReferenceImage(null)}
                                className="p-1 text-slate-400 hover:text-rose-300 cursor-pointer"
                                aria-label="Remove reference image"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => editRefFileRef.current?.click()}
                              className="w-full px-3 py-2 rounded-lg border border-dashed border-white/15 bg-black/30 hover:border-violet-400/50 text-xs text-slate-300 flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <Upload className="w-3.5 h-3.5 text-violet-300" />
                              Attach Reference Image
                            </button>
                          )}
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                            Output Aspect Ratio
                          </label>
                          <div className="flex gap-2">
                            {(['1:1', '16:9', '9:16'] as const).map((ratio) => (
                              <button
                                key={ratio}
                                type="button"
                                onClick={() => setEditAspectRatio(ratio)}
                                className={`flex-1 px-3 py-2 rounded-lg text-xs font-mono border transition-all cursor-pointer ${
                                  editAspectRatio === ratio
                                    ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                                    : 'bg-white/5 border-white/10 text-slate-400 hover:text-white'
                                }`}
                              >
                                {ratio}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* 3. VIDEO GENERATION */}
                  {selectedCapId === 'media.video.generate' && (
                    <div className="space-y-3.5">
                      {renderFreeQuotaBanner('video', 'RAVION Studio · Motion')}
                      <div>
                        <label className="block text-xs font-semibold text-slate-300 mb-1">
                          Video Prompt <span className="text-cyan-400">*</span>
                        </label>
                        <textarea
                          rows={3}
                          value={videoPrompt}
                          onChange={(e) => setVideoPrompt(e.target.value)}
                          placeholder="e.g., Cinematic slow drone glide over rain-slicked neon Tokyo rooftops at midnight with drifting mist"
                          className="w-full px-3 py-2 bg-black/45 border border-white/10 rounded-lg text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                          Aspect Ratio
                        </label>
                        <div className="flex gap-2 max-w-xs">
                          {(['16:9', '9:16', '1:1'] as const).map((ratio) => (
                            <button
                              key={ratio}
                              type="button"
                              onClick={() => setVideoAspectRatio(ratio)}
                              className={`flex-1 px-3 py-1.5 rounded-lg text-xs font-mono border transition-all cursor-pointer ${
                                videoAspectRatio === ratio
                                  ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                                  : 'bg-white/5 border-white/10 text-slate-400 hover:text-white'
                              }`}
                            >
                              {ratio}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="p-3 rounded-lg bg-cyan-500/10 border border-cyan-500/25 text-cyan-200 text-xs flex items-center gap-2">
                        <Clock className="w-4 h-4 shrink-0 text-cyan-300" />
                        <span>
                          Uses <strong>RAVION Cloud Motion</strong> with seamless <strong>RAVION Studio · Motion</strong> (6s WebM) on Free tier (2/day). Live progress updates here and in <strong>Async Jobs</strong>.
                        </span>
                      </div>
                    </div>
                  )}

                  {/* 4. IMAGE ANIMATION */}
                  {selectedCapId === 'media.image.animate' && (
                    <div className="space-y-3.5">
                      {renderFreeQuotaBanner('animation', 'RAVION Studio · Animate')}
                      {renderSourceImagePicker(
                        'animate',
                        animateSourceImage,
                        () => setAnimateSourceImage(null),
                        animateSourceFileRef,
                        (file) => void handleImageFileSelect(file, setAnimateSourceImage)
                      )}

                      <div>
                        <label className="block text-xs font-semibold text-slate-300 mb-1">
                          Motion Description Prompt <span className="text-cyan-400">*</span>
                        </label>
                        <textarea
                          rows={3}
                          value={animatePrompt}
                          onChange={(e) => setAnimatePrompt(e.target.value)}
                          placeholder="e.g., Slow cinematic camera dolly forward while atmospheric dust motes drift gently through the light beams"
                          className="w-full px-3 py-2 bg-black/45 border border-white/10 rounded-lg text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                          Output Aspect Ratio
                        </label>
                        <div className="flex gap-2 max-w-xs">
                          {(['16:9', '9:16', '1:1'] as const).map((ratio) => (
                            <button
                              key={ratio}
                              type="button"
                              onClick={() => setAnimateAspectRatio(ratio)}
                              className={`flex-1 px-3 py-1.5 rounded-lg text-xs font-mono border transition-all cursor-pointer ${
                                animateAspectRatio === ratio
                                  ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                                  : 'bg-white/5 border-white/10 text-slate-400 hover:text-white'
                              }`}
                            >
                              {ratio}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* 5. MUSIC GENERATION */}
                  {selectedCapId === 'media.music.generate' && (
                    <div className="space-y-3.5">
                      {renderFreeQuotaBanner('music', 'RAVION Studio · Audio')}
                      <div>
                        <label className="block text-xs font-semibold text-slate-300 mb-1">
                          Music Composition Prompt <span className="text-cyan-400">*</span>
                        </label>
                        <textarea
                          rows={3}
                          value={musicPrompt}
                          onChange={(e) => setMusicPrompt(e.target.value)}
                          placeholder="e.g., Hypnotic midnight electronic instrumental with warm analog synth pads, subtle sub-bass pulse, and crystalline arpeggios"
                          className="w-full px-3 py-2 bg-black/45 border border-white/10 rounded-lg text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                        />
                      </div>

                      <div className="space-y-2">
                        <label className="block text-xs font-semibold text-slate-300">
                          Mood & Instrument Tags
                        </label>
                        <div className="flex flex-wrap gap-1.5">
                          {MUSIC_TAG_PRESETS.map((tag) => {
                            const active = musicTags.includes(tag);
                            return (
                              <button
                                key={tag}
                                type="button"
                                onClick={() => handleToggleMusicTag(tag)}
                                className={`px-2.5 py-1 rounded-md text-xs border transition-colors cursor-pointer ${
                                  active
                                    ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                                    : 'bg-white/5 border-white/10 text-slate-400 hover:text-white'
                                }`}
                              >
                                {tag}
                              </button>
                            );
                          })}
                          {musicTags
                            .filter((t) => !MUSIC_TAG_PRESETS.includes(t))
                            .map((custom) => (
                              <button
                                key={custom}
                                type="button"
                                onClick={() => handleToggleMusicTag(custom)}
                                className="px-2.5 py-1 rounded-md text-xs border bg-violet-500/20 border-violet-400 text-violet-200 flex items-center gap-1 cursor-pointer"
                              >
                                {custom}
                                <X className="w-3 h-3" />
                              </button>
                            ))}
                        </div>

                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={customMusicTag}
                            onChange={(e) => setCustomMusicTag(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleAddCustomMusicTag();
                              }
                            }}
                            placeholder="Add custom instrument or mood tag (e.g., Cello, 110 BPM)"
                            className="flex-1 px-3 py-1.5 bg-black/45 border border-white/10 rounded-lg text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                          />
                          <button
                            type="button"
                            onClick={handleAddCustomMusicTag}
                            className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-medium text-slate-200 cursor-pointer"
                          >
                            Add Tag
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* 6. AUDIO TRANSCRIPTION */}
                  {selectedCapId === 'audio.transcribe' && (
                    <div className="space-y-3.5">
                      <div>
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                          <label className="block text-xs font-semibold text-slate-300">
                            Audio Upload (.mp3, .wav, .m4a, .webm) or Microphone <span className="text-cyan-400">*</span>
                          </label>
                          <div className="flex items-center gap-2">
                            {isRecordingAudio ? (
                              <button
                                type="button"
                                data-testid="stop-mic-record-btn"
                                onClick={handleStopMicRecording}
                                className="px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/50 text-xs font-mono text-rose-200 flex items-center gap-1.5 cursor-pointer animate-pulse"
                              >
                                <Square className="w-3 h-3 fill-current" />
                                <span>Stop ({formatTimestamp(recordingSeconds * 1000)})</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                data-testid="start-mic-record-btn"
                                onClick={() => void handleStartMicRecording()}
                                className="px-2.5 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/40 text-xs font-medium text-cyan-200 flex items-center gap-1.5 cursor-pointer"
                              >
                                <Mic className="w-3.5 h-3.5" />
                                <span>Record from Mic</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {micRecorderError && (
                          <div className="mb-2 p-2 rounded-lg bg-rose-500/10 border border-rose-400/35 text-[11px] text-rose-200">
                            {micRecorderError}
                          </div>
                        )}

                        <input
                          ref={audioFileRef}
                          type="file"
                          accept=".mp3,.wav,.m4a,.webm,audio/mpeg,audio/wav,audio/mp4,audio/x-m4a,audio/webm"
                          className="hidden"
                          onChange={(e) => {
                            void handleImageFileSelect(e.target.files?.[0], setAudioFile);
                            e.target.value = '';
                          }}
                        />

                        {audioFile ? (
                          <div className="p-3 rounded-xl bg-black/50 border border-cyan-500/35 flex flex-col gap-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2.5 min-w-0">
                                <div className="w-9 h-9 rounded-lg bg-cyan-500/15 border border-cyan-400/30 flex items-center justify-center text-cyan-300 shrink-0">
                                  <Volume2 className="w-4 h-4" />
                                </div>
                                <div className="min-w-0">
                                  <div className="text-xs font-semibold text-white truncate">
                                    {audioFile.name}
                                  </div>
                                  <div className="text-[11px] font-mono text-slate-400">
                                    {audioFile.mimeType} • {formatBytes(audioFile.sizeBytes)}
                                  </div>
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => setAudioFile(null)}
                                className="p-1.5 rounded-lg bg-white/5 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 cursor-pointer"
                                aria-label="Remove audio file"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                            <audio controls src={audioFile.dataUrl} className="w-full h-9" />
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => audioFileRef.current?.click()}
                            className="w-full py-6 px-4 rounded-xl border border-dashed border-cyan-500/35 bg-black/30 hover:bg-cyan-500/5 hover:border-cyan-400/60 transition-all flex flex-col items-center justify-center gap-1.5 text-center cursor-pointer"
                          >
                            <Upload className="w-5 h-5 text-cyan-400" />
                            <span className="text-xs font-medium text-slate-200">
                              Click to upload an audio recording (.mp3, .wav, .m4a, .webm) or use Record from Mic
                            </span>
                            <span className="text-[11px] text-slate-400">
                              Powered by RAVION Audio Engine • Returns structured timestamped segments
                            </span>
                          </button>
                        )}
                      </div>

                      <div className="max-w-xs">
                        <label className="block text-xs font-semibold text-slate-300 mb-1">
                          Language Hint
                        </label>
                        <select
                          value={languageHint}
                          onChange={(e) => setLanguageHint(e.target.value)}
                          className="w-full px-3 py-1.5 bg-black/50 border border-white/15 rounded-lg text-xs text-slate-100 focus:outline-none focus:border-cyan-400"
                        >
                          {LANGUAGE_HINTS.map((lang) => (
                            <option key={lang.value} value={lang.value} className="bg-[#0A111F]">
                              {lang.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  )}

                  {/* 7. WEB SEARCH GROUNDING */}
                  {selectedCapId === 'network.search' && (
                    <div className="space-y-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-300 mb-1">
                          Live Web Search Query <span className="text-cyan-400">*</span>
                        </label>
                        <input
                          type="text"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !isLoading) {
                              e.preventDefault();
                              void handleExecuteCapability(false);
                            }
                          }}
                          placeholder="e.g., Latest breakthroughs in solid-state batteries and global grid storage 2026"
                          className="w-full px-3 py-2.5 bg-black/45 border border-white/10 rounded-lg text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                        />
                      </div>
                      <p className="text-xs text-slate-400">
                        Executes live <span className="font-mono text-cyan-300">RAVION Web Search</span> and returns a concise factual summary with clickable source citations.
                      </p>
                    </div>
                  )}

                  {/* Inline Live Async Job Banner */}
                  {activeStudioJob &&
                    (activeStudioJob.status === 'QUEUED' ||
                      activeStudioJob.status === 'PROCESSING' ||
                      activeStudioJob.status === 'CLIENT_RENDER_REQUIRED' ||
                      Boolean(activeStudioJob.requiresClientRender)) && (
                    <div className="p-3.5 rounded-xl bg-cyan-500/10 border border-cyan-400/40 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-semibold text-cyan-200">
                          <RefreshCw className="w-3.5 h-3.5 animate-spin text-cyan-300" />
                          <span>
                            {activeStudioJob.status === 'CLIENT_RENDER_REQUIRED' ||
                            activeStudioJob.requiresClientRender
                              ? `Rendering WebM in browser (${clientRenderProgress[activeStudioJob.jobId] ?? 0}%)`
                              : activeStudioJob.currentStage}
                          </span>
                        </div>
                        <span className="text-[11px] font-mono text-cyan-300">
                          {activeStudioJob.status === 'CLIENT_RENDER_REQUIRED' ||
                          activeStudioJob.requiresClientRender
                            ? Math.max(82, Math.round(82 + (clientRenderProgress[activeStudioJob.jobId] ?? 0) * 0.17))
                            : activeStudioJob.progressPercent}
                          % • {formatRavionModelBadge(activeStudioJob.modelOrService)}
                        </span>
                      </div>
                      <div className="w-full bg-black/50 rounded-full h-2 overflow-hidden">
                        <div
                          className="bg-gradient-to-r from-cyan-400 to-violet-500 h-2 transition-all duration-300"
                          style={{
                            width: `${
                              activeStudioJob.status === 'CLIENT_RENDER_REQUIRED' ||
                              activeStudioJob.requiresClientRender
                                ? Math.max(
                                    82,
                                    Math.round(82 + (clientRenderProgress[activeStudioJob.jobId] ?? 0) * 0.17)
                                  )
                                : activeStudioJob.progressPercent
                            }%`,
                          }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-slate-300">
                        <span className="font-mono">{activeStudioJob.jobId}</span>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => setActiveTab('jobs')}
                            className="text-cyan-300 hover:underline cursor-pointer"
                          >
                            View in Async Jobs
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCancelJob(activeStudioJob.jobId)}
                            className="text-rose-300 hover:underline cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Immediate Tier Upgrade Required Notice (Video / Animation / Music on Free Tier) */}
                  {tierUpgradeNotice && (
                    <div
                      role="alert"
                      data-testid="tier-upgrade-required-banner"
                      className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-400/45 text-amber-100 text-xs space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 font-mono font-bold uppercase tracking-wider text-amber-300">
                          <Crown className="w-4 h-4 shrink-0" />
                          <span>Tier Upgrade Required</span>
                        </div>
                        {tierUpgradeNotice.jobId && (
                          <button
                            type="button"
                            onClick={() => setActiveTab('jobs')}
                            className="text-[11px] font-mono text-amber-200 hover:text-white underline cursor-pointer"
                          >
                            Inspect in Async Jobs
                          </button>
                        )}
                      </div>
                      <p className="text-amber-100/90 leading-relaxed break-words">
                        {tierUpgradeNotice.message}
                      </p>
                      <button
                        type="button"
                        data-testid="view-tier-limits-btn"
                        onClick={() => {
                          if (onOpenUpgradeModal) {
                            onOpenUpgradeModal();
                          } else {
                            setActiveTab('governance');
                          }
                        }}
                        className="px-3 py-1.5 rounded-lg bg-amber-400/20 hover:bg-amber-400/30 border border-amber-300/50 text-amber-100 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Crown className="w-3.5 h-3.5" />
                        <span>View Tier Limits</span>
                      </button>
                    </div>
                  )}

                  {/* Status / Actionable Error Feedback */}
                  {statusMessage && (
                    <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span className="break-words">{statusMessage}</span>
                    </div>
                  )}

                  {errorMessage && (
                    <div
                      role="alert"
                      className={`p-3 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2 ${
                        errorCode === 'CLOUDFLARE_NEURON_LIMIT' ||
                        errorMessage.includes('00:00 UTC')
                          ? 'bg-amber-500/10 border-amber-400/45 text-amber-100'
                          : 'bg-rose-500/10 border-rose-500/40 text-rose-200'
                      }`}
                    >
                      <div className="flex items-start gap-2 min-w-0 flex-1">
                        <AlertTriangle
                          className={`w-4 h-4 shrink-0 mt-0.5 ${
                            errorCode === 'CLOUDFLARE_NEURON_LIMIT' ||
                            errorMessage.includes('00:00 UTC')
                              ? 'text-amber-300'
                              : 'text-rose-400'
                          }`}
                        />
                        <div className="min-w-0 space-y-1">
                          {(errorCode === 'CLOUDFLARE_NEURON_LIMIT' ||
                            errorMessage.includes('00:00 UTC')) && (
                            <div className="font-mono text-[11px] uppercase tracking-wider text-amber-300">
                              RAVION High-Speed Daily Visual Allowance • Resets at 00:00 UTC
                            </div>
                          )}
                          <span className="break-words block">
                            {sanitizeUserFacingModelText(errorMessage)}
                          </span>
                        </div>
                      </div>
                      {errorMessage.toLowerCase().includes('authorization required') && (
                        <button
                          type="button"
                          onClick={() => void handleExecuteCapability(true)}
                          className="px-3 py-1 rounded bg-amber-500 hover:bg-amber-400 text-black font-semibold text-xs whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Confirm & Run
                        </button>
                      )}
                    </div>
                  )}

                  {/* Execute Button */}
                  <div className="flex justify-end gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => void handleExecuteCapability(false)}
                      disabled={isLoading}
                      className="w-full sm:w-auto justify-center px-5 py-2.5 rounded-lg bg-gradient-to-r from-cyan-400 via-sky-500 to-violet-500 hover:from-cyan-300 hover:to-violet-400 text-slate-950 font-bold text-sm flex items-center gap-2 shadow-lg shadow-cyan-500/20 disabled:opacity-50 cursor-pointer transition-all"
                    >
                      {isLoading ? (
                        <>
                          <RefreshCw className="w-4 h-4 animate-spin" />
                          Executing Pipeline...
                        </>
                      ) : (
                        <>
                          <Play className="w-4 h-4" />
                          Invoke Capability
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* ========================================================= */}
                {/* INLINE RESULT STAGE: Images / Video / Audio / Transcript / Search */}
                {/* ========================================================= */}

                {/* MEDIA ASSET RESULT (IMAGE / VIDEO / MUSIC) */}
                {lastResultAsset && (
                  <div className="p-4 sm:p-5 rounded-xl border border-cyan-500/35 bg-[#080F1E]/95 shadow-[0_0_26px_rgba(0,229,255,0.1)] space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="text-[11px] font-mono uppercase tracking-wider text-cyan-400">
                            {lastResultAsset.type} Output Ready •{' '}
                            {formatRavionModelBadge(
                              lastResultAsset.modelOrService,
                              lastResultAsset.providerId,
                              lastResultAsset.metadata
                            )}
                          </div>
                          {typeof lastResultAsset.metadata?.fallbackLabel === 'string' &&
                            lastResultAsset.metadata.fallbackLabel.startsWith('Free Studio') && (
                              <span
                                data-testid="free-studio-badge"
                                className="px-2 py-0.5 rounded-md bg-cyan-500/15 border border-cyan-400/40 text-cyan-200 text-[10px] font-mono tracking-wide"
                              >
                                {sanitizeUserFacingModelText(lastResultAsset.metadata.fallbackLabel)}
                              </span>
                            )}
                          {(lastResultAsset.modelOrService === '@cf/black-forest-labs/flux-2-klein-4b' ||
                            lastResultAsset.model === '@cf/black-forest-labs/flux-2-klein-4b' ||
                            lastResultAsset.metadata?.fallbackLabel === 'Fallback · FLUX.2 Klein 4B') && (
                            <span
                              data-testid="cloudflare-flux-edit-fallback-badge"
                              className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/35 text-amber-200 text-[10px] font-mono tracking-wide"
                            >
                              RAVION High-Speed · Edit
                            </span>
                          )}
                          {lastResultAsset.type !== 'VIDEO' &&
                            (lastResultAsset.modelOrService === '@cf/black-forest-labs/flux-1-schnell' ||
                              lastResultAsset.model === '@cf/black-forest-labs/flux-1-schnell' ||
                              ((lastResultAsset.providerId === 'cloudflare-workers-ai' ||
                                lastResultAsset.provider === 'cloudflare-workers-ai') &&
                                lastResultAsset.modelOrService !== '@cf/black-forest-labs/flux-2-klein-4b' &&
                                lastResultAsset.model !== '@cf/black-forest-labs/flux-2-klein-4b')) && (
                              <span
                                data-testid="cloudflare-flux-fallback-badge"
                                className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/35 text-amber-200 text-[10px] font-mono tracking-wide"
                              >
                                RAVION High-Speed
                              </span>
                            )}
                        </div>
                        <div className="font-bold text-sm sm:text-base text-white break-words">
                          {lastResultAsset.title}
                        </div>
                      </div>

                      {/* Before / After Toggle for Image Editing */}
                      {lastResultAsset.type === 'IMAGE' && beforeImageUrl && (
                        <div className="inline-flex rounded-lg bg-black/50 border border-white/10 p-0.5 text-xs">
                          <button
                            type="button"
                            onClick={() => setCompareView('before')}
                            className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                              compareView === 'before'
                                ? 'bg-violet-500/30 text-violet-200 font-semibold'
                                : 'text-slate-400 hover:text-white'
                            }`}
                          >
                            Before
                          </button>
                          <button
                            type="button"
                            onClick={() => setCompareView('after')}
                            className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                              compareView === 'after'
                                ? 'bg-cyan-500/30 text-cyan-200 font-semibold'
                                : 'text-slate-400 hover:text-white'
                            }`}
                          >
                            After
                          </button>
                          <button
                            type="button"
                            onClick={() => setCompareView('split')}
                            className={`px-2.5 py-1 rounded-md flex items-center gap-1 transition-colors cursor-pointer ${
                              compareView === 'split'
                                ? 'bg-cyan-500/30 text-cyan-200 font-semibold'
                                : 'text-slate-400 hover:text-white'
                            }`}
                          >
                            <Columns2 className="w-3.5 h-3.5" />
                            Compare
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Visual / Media Player */}
                    {lastResultAsset.type === 'IMAGE' && (
                      <>
                        {beforeImageUrl && compareView === 'split' ? (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div className="rounded-xl overflow-hidden border border-white/10 bg-black">
                              <div className="px-2.5 py-1 bg-white/5 text-[11px] font-mono text-slate-300">
                                Before (Source)
                              </div>
                              <img
                                src={beforeImageUrl}
                                alt="Before edit"
                                className="w-full max-h-80 object-contain bg-black"
                              />
                            </div>
                            <div className="rounded-xl overflow-hidden border border-cyan-500/35 bg-black">
                              <div className="px-2.5 py-1 bg-cyan-500/15 text-[11px] font-mono text-cyan-200">
                                After (Edited)
                              </div>
                              <img
                                src={lastResultAsset.storageLocation}
                                alt={lastResultAsset.title}
                                className="w-full max-h-80 object-contain bg-black"
                              />
                            </div>
                          </div>
                        ) : (
                          <div className="rounded-xl overflow-hidden border border-white/10 bg-black flex items-center justify-center">
                            <img
                              src={
                                beforeImageUrl && compareView === 'before'
                                  ? beforeImageUrl
                                  : lastResultAsset.storageLocation
                              }
                              alt={lastResultAsset.title}
                              className="max-h-[420px] w-full object-contain"
                            />
                          </div>
                        )}
                      </>
                    )}

                    {lastResultAsset.type === 'VIDEO' && (
                      <div className="rounded-xl overflow-hidden border border-white/10 bg-black">
                        {lastResultAsset.storageLocation.startsWith('data:image/') ? (
                          <div className="relative">
                            <img
                              src={lastResultAsset.storageLocation}
                              alt={lastResultAsset.title}
                              className="w-full max-h-80 object-contain"
                            />
                            <div className="px-3 py-2 bg-black/80 text-[11px] text-amber-300 font-mono">
                              Simulated preview (configure server cloud credentials for live HD video synthesis)
                            </div>
                          </div>
                        ) : (
                          <video
                            controls
                            playsInline
                            src={lastResultAsset.storageLocation}
                            className="w-full max-h-[420px] bg-black"
                          />
                        )}
                      </div>
                    )}

                    {(lastResultAsset.type === 'MUSIC' || lastResultAsset.type === 'AUDIO') && (
                      <div className="space-y-3">
                        <div className="p-3.5 rounded-xl bg-black/55 border border-cyan-500/25 flex flex-col gap-2">
                          <div className="flex items-center gap-2 text-xs text-cyan-300 font-mono">
                            <Music className="w-4 h-4" />
                            <span>
                              {lastResultAsset.mimeType} • {lastResultAsset.durationSeconds || 30}s
                            </span>
                          </div>
                          <audio
                            controls
                            src={lastResultAsset.storageLocation}
                            className="w-full"
                          />
                        </div>
                        {typeof lastResultAsset.metadata?.lyrics === 'string' &&
                          lastResultAsset.metadata.lyrics.trim().length > 0 && (
                            <div className="p-3 rounded-xl bg-black/40 border border-white/10">
                              <div className="text-[11px] font-mono uppercase text-violet-300 mb-1">
                                Generated Lyrics / Notes
                              </div>
                              <pre className="text-xs text-slate-300 whitespace-pre-wrap font-sans leading-relaxed">
                                {lastResultAsset.metadata.lyrics}
                              </pre>
                            </div>
                          )}
                      </div>
                    )}

                    {/* One-Click Actions: Download, Save to Media Vault, Refine, Open in Chat */}
                    <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-white/10">
                      <button
                        type="button"
                        onClick={() =>
                          triggerFileDownload(
                            lastResultAsset.storageLocation,
                            `${lastResultAsset.assetId}.${extensionForMime(lastResultAsset.mimeType)}`
                          )
                        }
                        className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5 text-cyan-300" />
                        {lastResultAsset.mimeType === 'audio/wav'
                          ? 'Download WAV'
                          : lastResultAsset.mimeType === 'video/webm'
                          ? 'Download WebM'
                          : 'Download'}
                      </button>

                      <button
                        type="button"
                        disabled={savingVaultAssetId === lastResultAsset.assetId}
                        onClick={() => void handleSaveToMediaVault(lastResultAsset)}
                        className={`px-3 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
                          vaultSavedAssetIds[lastResultAsset.assetId]
                            ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                            : 'bg-violet-500/15 hover:bg-violet-500/25 border-violet-400/40 text-violet-200'
                        }`}
                      >
                        <BookmarkCheck className="w-3.5 h-3.5" />
                        {savingVaultAssetId === lastResultAsset.assetId
                          ? 'Saving...'
                          : vaultSavedAssetIds[lastResultAsset.assetId]
                          ? 'Saved to Media Vault'
                          : 'Save to Media Vault'}
                      </button>

                      {lastResultAsset.type === 'IMAGE' && (
                        <button
                          type="button"
                          onClick={() => handleRefineImageResult(lastResultAsset)}
                          className="px-3 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/40 text-xs font-medium text-cyan-200 flex items-center gap-1.5 cursor-pointer"
                        >
                          <Wand2 className="w-3.5 h-3.5" />
                          Refine this result
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleOpenAssetInChat(lastResultAsset)}
                        className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-cyan-500/20 to-violet-500/20 hover:from-cyan-500/30 hover:to-violet-500/30 border border-cyan-400/35 text-xs font-medium text-cyan-100 flex items-center gap-1.5 cursor-pointer"
                      >
                        <MessageSquare className="w-3.5 h-3.5 text-cyan-300" />
                        Open in Chat
                      </button>

                      {onOpenMediaVault && (
                        <button
                          type="button"
                          onClick={onOpenMediaVault}
                          className="ml-auto text-xs text-slate-400 hover:text-cyan-300 flex items-center gap-1 cursor-pointer"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                          Open Vault
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* AUDIO TRANSCRIPTION RESULT STAGE */}
                {lastTranscript && (
                  <div className="p-4 sm:p-5 rounded-xl border border-cyan-500/35 bg-[#080F1E]/95 space-y-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-[11px] font-mono uppercase tracking-wider text-cyan-400">
                          Timestamped Transcript • {formatRavionModelBadge(lastTranscript.modelUsed, lastTranscript.providerId)}
                        </div>
                        <div className="text-xs text-slate-400">
                          Language: {lastTranscript.detectedLanguage || 'en-US'}
                          {lastTranscript.durationSeconds
                            ? ` • ~${lastTranscript.durationSeconds}s`
                            : ''}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyText(
                              lastTranscript.segments && lastTranscript.segments.length > 0
                                ? lastTranscript.segments
                                    .map((s) => `[${formatTimestamp(s.startMs)}] ${s.text}`)
                                    .join('\n')
                                : lastTranscript.text,
                              'transcript_copy'
                            )
                          }
                          className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer"
                        >
                          {copiedKey === 'transcript_copy' ? (
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="w-3.5 h-3.5 text-cyan-300" />
                          )}
                          {copiedKey === 'transcript_copy' ? 'Copied' : 'Copy Transcript'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSaveTranscriptToVault(lastTranscript)}
                          className="px-3 py-1.5 rounded-lg bg-violet-500/15 hover:bg-violet-500/25 border border-violet-400/40 text-xs font-medium text-violet-200 flex items-center gap-1.5 cursor-pointer"
                        >
                          <BookmarkCheck className="w-3.5 h-3.5" />
                          Save to Media Vault
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSendTranscriptToChat(lastTranscript)}
                          className="px-3 py-1.5 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-xs font-medium text-cyan-100 flex items-center gap-1.5 cursor-pointer"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          Send to Chat
                        </button>
                      </div>
                    </div>

                    {lastTranscript.segments && lastTranscript.segments.length > 0 ? (
                      <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
                        {lastTranscript.segments.map((seg, idx) => (
                          <div
                            key={`${seg.startMs}-${idx}`}
                            className="p-2.5 rounded-lg bg-black/45 border border-white/5 flex items-start gap-3 text-xs"
                          >
                            <span className="font-mono text-cyan-300 bg-cyan-500/10 border border-cyan-500/25 px-1.5 py-0.5 rounded shrink-0">
                              {formatTimestamp(seg.startMs)}
                            </span>
                            <span className="text-slate-200 leading-relaxed break-words">
                              {seg.text}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="p-3 rounded-lg bg-black/45 border border-white/10 text-sm text-slate-200 whitespace-pre-wrap">
                        {lastTranscript.text}
                      </div>
                    )}
                  </div>
                )}

                {/* WEB SEARCH GROUNDING RESULT STAGE */}
                {lastSearchResults && (
                  <div className="p-4 sm:p-5 rounded-xl border border-cyan-500/35 bg-[#080F1E]/95 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="text-[11px] font-mono uppercase tracking-wider text-cyan-400">
                            RAVION Web Search • {formatRavionModelBadge(lastSearchResults.modelUsed, lastSearchResults.providerId)}
                          </div>
                          {(lastSearchResults.groundingMode === 'ungrounded_free_tier' ||
                            lastSearchResults.badgeLabel) && (
                            <span
                              data-testid="ungrounded-free-tier-badge"
                              className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/40 text-amber-200 text-[10px] font-mono tracking-wide"
                            >
                              {sanitizeUserFacingModelText(
                                lastSearchResults.badgeLabel || 'RAVION Search · Standard'
                              )}
                            </span>
                          )}
                        </div>
                        <div className="font-bold text-sm text-white">
                          Results for “{lastSearchResults.query}”
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyText(
                              lastSearchResults.summary || lastSearchResults.results[0]?.snippet || '',
                              'search_copy'
                            )
                          }
                          className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer"
                        >
                          {copiedKey === 'search_copy' ? (
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="w-3.5 h-3.5 text-cyan-300" />
                          )}
                          {copiedKey === 'search_copy' ? 'Copied' : 'Copy'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSendSearchToChat(lastSearchResults)}
                          className="px-3 py-1.5 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-xs font-medium text-cyan-100 flex items-center gap-1.5 cursor-pointer"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          Open in Chat
                        </button>
                      </div>
                    </div>

                    {lastSearchResults.summary && (
                      <div className="p-3.5 rounded-xl bg-black/50 border border-white/10 text-xs sm:text-sm text-slate-200 leading-relaxed whitespace-pre-wrap">
                        {lastSearchResults.summary}
                      </div>
                    )}

                    {lastSearchResults.results.length > 0 ? (
                      <div className="space-y-2">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          Verified Source Citations ({lastSearchResults.results.length})
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {lastSearchResults.results.map((item, idx) => (
                            <a
                              key={`${item.url}-${idx}`}
                              href={item.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="p-3 rounded-xl bg-[#0A1224] hover:bg-[#0E1830] border border-white/10 hover:border-cyan-400/50 transition-all flex flex-col justify-between gap-1.5 group"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <span className="text-xs font-semibold text-cyan-200 group-hover:text-cyan-100 line-clamp-2">
                                  {item.title}
                                </span>
                                <ExternalLink className="w-3.5 h-3.5 text-slate-400 group-hover:text-cyan-300 shrink-0 mt-0.5" />
                              </div>
                              <span className="text-[11px] font-mono text-violet-300 truncate">
                                {item.sourceDomain}
                              </span>
                            </a>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-400/30 text-[11px] text-amber-200">
                        Live web search grounding was temporarily unavailable, so RAVION answered directly with RAVION Cloud.
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'capabilities' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {capabilities.map((cap) => (
                  <div
                    key={cap.id}
                    className="p-4 rounded-xl border border-white/10 bg-[#0A101D] hover:border-cyan-500/30 transition-all flex flex-col justify-between min-w-0"
                  >
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                        <span className="font-bold text-sm text-cyan-300 break-words">{cap.name}</span>
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded font-mono shrink-0 ${
                            cap.readinessStatus === 'IMPLEMENTED AND VERIFIED'
                              ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                              : cap.readinessStatus === 'SIMULATED'
                              ? 'bg-purple-500/15 text-purple-400 border border-purple-500/30'
                              : 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
                          }`}
                        >
                          {cap.readinessStatus || cap.status}
                        </span>
                      </div>
                      <p className="text-xs text-slate-300 mb-3 break-words">{cap.description}</p>
                    </div>
                    <div className="pt-3 border-t border-white/5 text-xs text-slate-400 flex flex-col gap-1 font-mono break-words">
                      <div>Scope: <span className="text-slate-200">{cap.permissionScope}</span></div>
                      <div>Active Engine: <span className="text-cyan-400">{sanitizeUserFacingModelText(cap.activeProvider)}</span></div>
                      <div>Real Service Adapter: <span className="text-amber-300">{sanitizeUserFacingModelText(cap.realAdapterStatus)}</span></div>
                      <div>Cloud Secret Status: <span className="text-amber-300">{cap.cloudConfigStatus}</span></div>
                      <div>Persistence: <span className="text-purple-300">{cap.persistence}</span></div>
                      <div>Approval Policy: <span className="text-slate-200">{cap.approvalPolicy}</span></div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'jobs' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Asynchronous Generation Jobs
                </h3>
                <button
                  type="button"
                  onClick={() => void refreshJobs()}
                  className="text-xs text-cyan-400 hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" /> Refresh
                </button>
              </div>

              {jobs.length === 0 ? (
                <div className="text-center py-12 text-slate-500 text-sm">
                  No active or historical generation jobs found for this workspace.
                </div>
              ) : (
                jobs.map((job) => (
                  <div
                    key={job.jobId}
                    className="p-4 rounded-xl border border-white/10 bg-[#0A101D] flex flex-col gap-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="font-mono text-xs text-slate-400 break-all">{job.jobId}</span>
                        <span className="font-bold text-sm text-slate-100 break-all">{job.capabilityId}</span>
                      </div>
                      <span
                        className={`text-xs px-2 py-0.5 rounded font-mono shrink-0 ${
                          job.status === 'COMPLETED'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : job.status === 'PROCESSING' ||
                              job.status === 'QUEUED' ||
                              job.status === 'CLIENT_RENDER_REQUIRED' ||
                              job.requiresClientRender
                            ? 'bg-blue-500/20 text-blue-300 animate-pulse'
                            : job.status === 'TIER_UPGRADE_REQUIRED'
                            ? 'bg-amber-500/20 text-amber-200 border border-amber-400/40'
                            : job.status === 'CANCELLED'
                            ? 'bg-slate-500/20 text-slate-400'
                            : 'bg-red-500/20 text-red-300'
                        }`}
                      >
                        {job.status === 'TIER_UPGRADE_REQUIRED'
                          ? 'Tier Upgrade Required'
                          : job.status === 'CLIENT_RENDER_REQUIRED' || job.requiresClientRender
                          ? `Browser WebM Render (${clientRenderProgress[job.jobId] ?? 0}%)`
                          : job.status}
                      </span>
                    </div>

                    <div className="text-xs text-slate-300 break-words">{job.currentStage}</div>

                    {/* Progress Bar */}
                    <div className="w-full bg-white/5 rounded-full h-2 overflow-hidden">
                      <div
                        className={`h-2 transition-all duration-300 ${
                          job.status === 'FAILED'
                            ? 'bg-rose-500'
                            : job.status === 'TIER_UPGRADE_REQUIRED'
                            ? 'bg-amber-400'
                            : 'bg-gradient-to-r from-cyan-500 to-violet-500'
                        }`}
                        style={{
                          width: `${
                            job.status === 'TIER_UPGRADE_REQUIRED'
                              ? 100
                              : job.status === 'CLIENT_RENDER_REQUIRED' || job.requiresClientRender
                              ? Math.max(82, Math.round(82 + (clientRenderProgress[job.jobId] ?? 0) * 0.17))
                              : job.progressPercent
                          }%`,
                        }}
                      />
                    </div>

                    {job.error?.message &&
                      job.status !== 'CLIENT_RENDER_REQUIRED' &&
                      !job.requiresClientRender && (
                      <div
                        className={`p-2.5 rounded-lg border text-xs flex flex-wrap items-start justify-between gap-2 ${
                          job.status === 'TIER_UPGRADE_REQUIRED'
                            ? 'bg-amber-500/10 border-amber-400/40 text-amber-100'
                            : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                        }`}
                      >
                        <div className="flex items-start gap-2 min-w-0 flex-1">
                          {job.status === 'TIER_UPGRADE_REQUIRED' ? (
                            <Crown className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-300" />
                          ) : (
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-rose-400" />
                          )}
                          <span className="break-words">
                            {sanitizeUserFacingModelText(job.error.message)}
                          </span>
                        </div>
                        {job.status === 'TIER_UPGRADE_REQUIRED' && (
                          <button
                            type="button"
                            onClick={() => {
                              if (onOpenUpgradeModal) {
                                onOpenUpgradeModal();
                              } else {
                                setActiveTab('governance');
                              }
                            }}
                            className="px-2.5 py-1 rounded bg-amber-400/20 hover:bg-amber-400/30 border border-amber-300/45 text-amber-100 font-semibold text-[11px] shrink-0 cursor-pointer"
                          >
                            View Tier Limits
                          </button>
                        )}
                      </div>
                    )}

                    {/* Inline Playback / Actions for Completed Jobs */}
                    {job.status === 'COMPLETED' && job.resultAsset && (
                      <div className="pt-2 border-t border-white/5 space-y-2">
                        {typeof job.resultAsset.metadata?.fallbackLabel === 'string' &&
                          job.resultAsset.metadata.fallbackLabel.startsWith('Free Studio') && (
                            <div className="flex items-center gap-2">
                              <span
                                data-testid="async-job-free-studio-badge"
                                className="px-2 py-0.5 rounded-md bg-cyan-500/15 border border-cyan-400/40 text-cyan-200 text-[10px] font-mono tracking-wide"
                              >
                                {sanitizeUserFacingModelText(job.resultAsset.metadata.fallbackLabel)}
                              </span>
                              <span className="text-[11px] font-mono text-slate-400">
                                {formatRavionModelBadge(
                                  job.resultAsset.modelOrService,
                                  job.resultAsset.providerId,
                                  job.resultAsset.metadata
                                )}
                              </span>
                            </div>
                          )}
                        {job.resultAsset.type === 'MUSIC' || job.resultAsset.type === 'AUDIO' ? (
                          <audio controls src={job.resultAsset.storageLocation} className="w-full h-9" />
                        ) : job.resultAsset.type === 'VIDEO' &&
                          !job.resultAsset.storageLocation.startsWith('data:image/') ? (
                          <video
                            controls
                            playsInline
                            src={job.resultAsset.storageLocation}
                            className="w-full max-h-60 rounded-lg bg-black"
                          />
                        ) : null}

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setLastResultAsset(job.resultAsset!);
                              setActiveTab('studio');
                            }}
                            className="px-2.5 py-1 rounded-md bg-cyan-500/15 border border-cyan-400/35 text-xs text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
                          >
                            Open in Studio Stage
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              triggerFileDownload(
                                job.resultAsset!.storageLocation,
                                `${job.resultAsset!.assetId}.${extensionForMime(job.resultAsset!.mimeType)}`
                              )
                            }
                            className="px-2.5 py-1 rounded-md bg-white/10 border border-white/15 text-xs text-slate-200 hover:bg-white/15 flex items-center gap-1 cursor-pointer"
                          >
                            <Download className="w-3 h-3" />
                            {job.resultAsset.mimeType === 'audio/wav'
                              ? 'Download WAV'
                              : job.resultAsset.mimeType === 'video/webm'
                              ? 'Download WebM'
                              : 'Download'}
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 pt-1">
                      <span className="break-all">Engine: {formatRavionModelBadge(job.modelOrService)}</span>
                      {(job.status === 'PROCESSING' || job.status === 'QUEUED') && (
                        <button
                          type="button"
                          onClick={() => void handleCancelJob(job.jobId)}
                          className="text-red-400 hover:text-red-300 flex items-center gap-1 text-xs shrink-0 cursor-pointer"
                        >
                          <StopCircle className="w-3.5 h-3.5" /> Cancel Job
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {activeTab === 'governance' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl border border-white/10 bg-[#0A101D]">
                <h4 className="font-bold text-sm text-cyan-300 mb-2">RAVION Safety Envelope Policy</h4>
                <p className="text-xs text-slate-300 leading-relaxed mb-4">
                  All media generation and external web lookups are strictly governed by resource limits,
                  concurrency caps, Firebase ID token verification, and user-scoped Media Vault permissions.
                  Background video (RAVION Motion) and music (RAVION Audio) jobs execute asynchronously with live status polling.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs font-mono">
                  <div className="p-3 rounded-lg bg-black/40 border border-white/5">
                    <div className="text-slate-400">Max Concurrency</div>
                    <div className="text-white font-bold text-sm mt-1">3 Tasks</div>
                  </div>
                  <div className="p-3 rounded-lg bg-black/40 border border-white/5">
                    <div className="text-slate-400">Max Video Duration</div>
                    <div className="text-white font-bold text-sm mt-1">10 Seconds</div>
                  </div>
                  <div className="p-3 rounded-lg bg-black/40 border border-white/5">
                    <div className="text-slate-400">Search Sanitization</div>
                    <div className="text-emerald-400 font-bold text-sm mt-1">Enforced</div>
                  </div>
                  <div className="p-3 rounded-lg bg-black/40 border border-white/5">
                    <div className="text-slate-400">Private Thought Invariant</div>
                    <div className="text-cyan-400 font-bold text-sm mt-1">Zero Exposure</div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
