/**
 * RAVION Media Vault & Asset Workspace Modal
 * 
 * Inspects all media assets generated or registered across the platform:
 * - Images, Videos, Audio, Music, Transcripts
 * - Ownership & workspace isolation metadata
 * - Media preview, dimensions, aspect ratio, provider attribution
 */
import React, { useState, useEffect, useCallback } from 'react';
import {
  X,
  HardDrive,
  Video,
  Music,
  FileText,
  Download,
  Copy,
  Check,
  Trash2,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import { MediaAsset, MediaType } from '../packages/capabilities/types.ts';
import { capabilityClient } from '../services/capabilityClient.ts';
import { ScopedMemoryIdentity } from '../packages/memory/conversationStore.ts';
import { authProvider } from '../packages/auth/localSovereignAuthProvider.ts';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog.ts';
import { useFirebase } from '../contexts/FirebaseContext.tsx';
import { CloudMediaAssetMetadata } from '../services/firebaseSyncService.ts';
import { formatRavionModelBadge, formatRavionProviderLabel } from '../shared/ravionBrandSanitizer.ts';

interface MediaWorkspaceModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const SAFE_MEDIA_DATA_PREFIXES = [
  'data:image/',
  'data:video/',
  'data:audio/',
  'data:text/plain',
];

function isSafeMediaSourceUrl(url?: string): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/')) return true;
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) return true;
  if (trimmed.startsWith('blob:')) return true;
  const lower = trimmed.toLowerCase();
  return SAFE_MEDIA_DATA_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

function buildDownloadFilename(asset: MediaAsset): string {
  const safeBase =
    (asset.title || asset.assetId)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || asset.assetId;
  const mime = (asset.mimeType || '').toLowerCase();
  let ext = 'bin';
  if (mime.includes('png')) ext = 'png';
  else if (mime.includes('jpeg') || mime.includes('jpg')) ext = 'jpg';
  else if (mime.includes('webp')) ext = 'webp';
  else if (mime.includes('mp4')) ext = 'mp4';
  else if (mime.includes('webm')) ext = asset.type === 'VIDEO' ? 'webm' : 'webm';
  else if (mime.includes('wav')) ext = 'wav';
  else if (mime.includes('mpeg') || mime.includes('mp3')) ext = 'mp3';
  else if (mime.includes('text') || asset.type === 'TRANSCRIPT') ext = 'txt';
  else if (asset.type === 'IMAGE') ext = 'png';
  else if (asset.type === 'VIDEO') ext = 'mp4';
  else if (asset.type === 'MUSIC' || asset.type === 'AUDIO') ext = 'wav';
  return `${safeBase}.${ext}`;
}

function cloudMetadataToMediaAsset(
  record: CloudMediaAssetMetadata,
  workspaceId: string
): MediaAsset {
  const createdMs =
    typeof record.createdAtMs === 'number' && record.createdAtMs > 0
      ? record.createdAtMs
      : Date.now();
  return {
    assetId: record.assetId,
    ownerId: record.uid,
    workspaceId,
    tenantId: 'default_tenant',
    type: record.type,
    title: record.title,
    createdAt: createdMs,
    updatedAt: createdMs,
    providerId: record.providerId,
    modelOrService: record.modelOrService,
    status: record.status,
    storageLocation: record.externalUrl || '',
    mimeType: record.mimeType || 'application/octet-stream',
    dimensions:
      record.width && record.height
        ? {
            width: record.width,
            height: record.height,
            aspectRatio: record.aspectRatio || `${record.width}:${record.height}`,
          }
        : undefined,
    durationSeconds: record.durationSeconds,
    permissions: 'READ_WRITE',
    metadata: {
      syncedFromFirestore: true,
      hasLocalInlinePayload: Boolean(record.hasLocalInlinePayload),
      promptSummary: record.promptSummary,
      fallbackLabel: record.fallbackLabel,
    },
    isSimulated: false,
  };
}

export const MediaWorkspaceModal: React.FC<MediaWorkspaceModalProps> = ({ isOpen, onClose }) => {
  const {
    firebaseUser,
    refreshCloudMediaAssets,
    syncMediaAssetMetadata,
    removeCloudMediaAssetMetadata,
  } = useFirebase();
  const [assets, setAssets] = useState<MediaAsset[]>([]);
  const [selectedType, setSelectedType] = useState<MediaType | 'ALL'>('ALL');
  const dialogRef = useAccessibleDialog<HTMLDivElement>({ isOpen, onClose });
  const [selectedAsset, setSelectedAsset] = useState<MediaAsset | null>(null);
  const [copiedId, setCopiedId] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const isCloudVerified = Boolean(firebaseUser?.emailVerified);

  const loadAssets = useCallback(async () => {
    const identity: ScopedMemoryIdentity = {
      tenantId: 'default_tenant',
      userId: authProvider.getCurrentUser()?.id || 'unauthenticated',
      workspaceId: 'ravion_main',
      sessionId: 'session_media_vault',
    };
    const [localItems, cloudRecords] = await Promise.all([
      capabilityClient.getMediaAssets(
        identity,
        selectedType === 'ALL' ? undefined : selectedType
      ),
      isCloudVerified ? refreshCloudMediaAssets() : Promise.resolve([]),
    ]);

    const localById = new Map<string, MediaAsset>();
    for (const item of localItems) {
      localById.set(item.assetId, item);
    }

    const cloudIds = new Set(cloudRecords.map((c) => c.assetId));
    // Backfill any local SQLite assets whose metadata hasn't been synced to Firestore yet
    if (isCloudVerified) {
      for (const localAsset of localItems) {
        if (!cloudIds.has(localAsset.assetId)) {
          void syncMediaAssetMetadata(localAsset);
        }
      }
    }

    const merged: MediaAsset[] = [...localItems];
    for (const cloudRec of cloudRecords) {
      if (localById.has(cloudRec.assetId)) continue;
      if (selectedType !== 'ALL' && cloudRec.type !== selectedType) continue;
      merged.push(cloudMetadataToMediaAsset(cloudRec, identity.workspaceId));
    }
    merged.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

    setAssets(merged);
    setSelectedAsset((prev) => {
      if (prev && merged.some((item) => item.assetId === prev.assetId)) {
        return merged.find((item) => item.assetId === prev.assetId) || merged[0] || null;
      }
      return merged[0] || null;
    });
  }, [selectedType, isCloudVerified, refreshCloudMediaAssets, syncMediaAssetMetadata]);

  useEffect(() => {
    if (isOpen) {
      setActionFeedback(null);
      setConfirmDeleteId(null);
      void loadAssets();
    }
  }, [isOpen, loadAssets]);

  if (!isOpen) return null;

  const handleCopyAssetId = (id: string) => {
    navigator.clipboard.writeText(id);
    setCopiedId(true);
    setTimeout(() => setCopiedId(false), 2000);
  };

  const handleDownloadAsset = (asset: MediaAsset) => {
    setActionFeedback(null);
    if (!isSafeMediaSourceUrl(asset.storageLocation)) {
      setActionFeedback({
        type: 'error',
        message: 'This asset only has cloud-synced metadata (inline local file cleared after restart).',
      });
      return;
    }

    const link = document.createElement('a');
    link.href = asset.storageLocation;
    link.download = buildDownloadFilename(asset);
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setActionFeedback({
      type: 'success',
      message: `Started download for "${asset.title}".`,
    });
  };

  const handleDeleteAsset = async (asset: MediaAsset) => {
    setActionFeedback(null);
    setIsDeleting(true);
    try {
      const isCloudOnlyRecord = Boolean(asset.metadata?.syncedFromFirestore && !asset.storageLocation);
      const res = isCloudOnlyRecord
        ? { success: true }
        : await capabilityClient.deleteMediaAsset(asset.assetId);

      if (isCloudVerified) {
        await removeCloudMediaAssetMetadata(asset.assetId);
      }

      if (res.success || isCloudOnlyRecord) {
        setAssets((prev) => {
          const remaining = prev.filter((item) => item.assetId !== asset.assetId);
          setSelectedAsset((current) =>
            current?.assetId === asset.assetId ? remaining[0] || null : current
          );
          return remaining;
        });
        setConfirmDeleteId(null);
        setActionFeedback({
          type: 'success',
          message: `Deleted "${asset.title}" from Media Vault.`,
        });
      } else {
        setConfirmDeleteId(null);
        setActionFeedback({
          type: 'error',
          message: res.error || 'Could not delete this media asset.',
        });
      }
    } finally {
      setIsDeleting(false);
    }
  };

  const selectedSafeUrl =
    selectedAsset && isSafeMediaSourceUrl(selectedAsset.storageLocation)
      ? selectedAsset.storageLocation
      : '';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fadeIn"
      role="dialog"
      aria-modal="true"
      aria-label="RAVION Media Asset Vault"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="relative revion-modal-enter w-full max-w-5xl h-[85vh] bg-[#030712] border border-cyan-500/30 rounded-2xl shadow-2xl flex flex-col overflow-hidden text-slate-100 outline-none"
      >
        {/* Header */}
        <div className="flex items-start sm:items-center justify-between gap-3 px-4 sm:px-6 py-4 border-b border-white/10 bg-[#070d1c]">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400 shrink-0">
              <HardDrive className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold tracking-tight flex flex-wrap items-center gap-2 text-balance">
                <span>RAVION Media Asset Vault</span>
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-500/40 text-cyan-300 font-mono whitespace-nowrap">
                  {isCloudVerified ? 'SQLite + Firestore Metadata' : 'Unified Storage'}
                </span>
              </h2>
              <p className="text-xs text-slate-400 leading-relaxed mt-0.5">
                Centralized vault of generated and derivative media assets with workspace ownership boundaries.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Media Asset Vault"
            className="p-2 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Filter Bar */}
        <div
          role="group"
          aria-label="Filter media assets by type"
          className="flex flex-wrap items-center px-4 sm:px-6 py-3 border-b border-white/10 bg-[#050a16] gap-2 text-xs"
        >
          {(['ALL', 'IMAGE', 'VIDEO', 'MUSIC', 'TRANSCRIPT'] as const).map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={selectedType === t}
              onClick={() => setSelectedType(t)}
              className={`revion-spring-btn px-3 py-1.5 rounded-lg border font-medium whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                selectedType === t
                  ? 'bg-cyan-500/20 border-cyan-500 text-cyan-200'
                  : 'bg-white/5 border-white/10 text-slate-400 hover:text-slate-200'
              }`}
            >
              {t === 'ALL' ? 'All Assets' : t}
            </button>
          ))}
          <span className="ml-auto text-slate-400 text-xs font-mono tabular-nums whitespace-nowrap">
            {assets.length} Assets in Workspace
          </span>
        </div>

        {/* Main Content Area */}
        <div className="flex-1 grid grid-cols-1 md:grid-cols-12 overflow-hidden bg-[#04060A]">
          {/* Asset Grid (Left) */}
          <div className="md:col-span-7 overflow-y-auto p-4 border-r border-white/5 space-y-3">
            {assets.length === 0 ? (
              <div className="text-center py-16 text-slate-500 text-sm">
                No media assets found matching the selected filter.
              </div>
            ) : (
              assets.map((asset, idx) => {
                const isSelected = selectedAsset?.assetId === asset.assetId;
                return (
                  <button
                    key={asset.assetId}
                    type="button"
                    aria-pressed={isSelected}
                    style={{ '--revion-stagger-index': Math.min(idx, 8) } as React.CSSProperties}
                    onClick={() => {
                      setSelectedAsset(asset);
                      setConfirmDeleteId(null);
                      setActionFeedback(null);
                    }}
                    className={`revion-stagger-item revion-spring-btn w-full text-left p-3 rounded-xl border cursor-pointer flex items-center gap-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                      isSelected
                        ? 'bg-cyan-500/10 border-cyan-500/50 shadow-md text-white'
                        : 'bg-[#070d1c]/70 border-white/10 hover:border-white/20 text-slate-300'
                    }`}
                  >
                    <div className="w-16 h-16 rounded-lg bg-black border border-white/10 overflow-hidden shrink-0 flex items-center justify-center">
                      {asset.type === 'IMAGE' && isSafeMediaSourceUrl(asset.storageLocation) ? (
                        <img
                          src={asset.storageLocation}
                          alt={asset.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : asset.type === 'VIDEO' ? (
                        <Video className="w-6 h-6 text-blue-400" aria-hidden="true" />
                      ) : asset.type === 'MUSIC' ? (
                        <Music className="w-6 h-6 text-purple-400" aria-hidden="true" />
                      ) : (
                        <FileText className="w-6 h-6 text-amber-400" aria-hidden="true" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/5 text-cyan-300 shrink-0">
                          {asset.type}
                        </span>
                        <span className="text-xs text-slate-400 truncate">
                          {formatRavionProviderLabel(asset.providerId)}
                        </span>
                      </div>
                      <h4 className="font-semibold text-sm revion-wrap-anywhere text-slate-100 mt-0.5 leading-snug">
                        {asset.title}
                      </h4>
                      <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1 font-mono tabular-nums">
                        <span>{new Date(asset.createdAt).toLocaleDateString()}</span>
                        <span aria-hidden="true">·</span>
                        <span>{asset.status}</span>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Inspector Panel (Right) */}
          <div className="md:col-span-5 p-5 overflow-y-auto bg-[#070D18] flex flex-col gap-4">
            {selectedAsset ? (
              <>
                <div className="w-full aspect-video rounded-xl bg-black border border-white/10 overflow-hidden flex items-center justify-center relative group">
                  {selectedAsset.type === 'IMAGE' && selectedSafeUrl ? (
                    <img
                      src={selectedSafeUrl}
                      alt={selectedAsset.title}
                      className="w-full h-full object-contain"
                    />
                  ) : selectedAsset.type === 'VIDEO' ? (
                    selectedSafeUrl ? (
                      <video
                        key={selectedAsset.assetId}
                        controls
                        playsInline
                        preload="metadata"
                        src={selectedSafeUrl}
                        className="w-full h-full object-contain bg-black"
                      />
                    ) : (
                      <div className="flex flex-col items-center gap-2 text-blue-400 p-4 text-center">
                        <Video className="w-10 h-10 opacity-75" />
                        <span className="text-xs font-mono text-slate-300">
                          Video stream URL unavailable
                        </span>
                      </div>
                    )
                  ) : selectedAsset.type === 'MUSIC' || selectedAsset.type === 'AUDIO' ? (
                    <div className="flex flex-col items-center gap-2 text-purple-400 w-full px-4">
                      <Music className="w-10 h-10" />
                      {selectedSafeUrl ? (
                        <audio controls className="w-full h-9 mt-1" src={selectedSafeUrl} />
                      ) : (
                        <span className="text-xs font-mono text-slate-400">Audio source unavailable</span>
                      )}
                    </div>
                  ) : (
                    <FileText className="w-10 h-10 text-amber-400" />
                  )}
                </div>

                <div className="min-w-0">
                  <h3 className="font-bold text-base text-white revion-wrap-anywhere leading-snug">
                    {selectedAsset.title}
                  </h3>
                  <div className="flex flex-wrap items-center gap-2 mt-1.5 min-w-0">
                    <code className="text-xs font-mono text-slate-300 bg-white/5 px-2 py-0.5 rounded break-all max-w-full">
                      {selectedAsset.assetId}
                    </code>
                    <button
                      type="button"
                      onClick={() => handleCopyAssetId(selectedAsset.assetId)}
                      className="p-1 rounded text-slate-400 hover:text-white cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                      title="Copy Asset ID"
                      aria-label="Copy Asset ID"
                    >
                      {copiedId ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                {/* Primary Asset Actions: Download & Delete */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleDownloadAsset(selectedAsset)}
                    disabled={!selectedSafeUrl}
                    className="flex-1 min-w-[120px] px-3 py-2 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 disabled:opacity-45 border border-cyan-400/45 text-cyan-100 text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download</span>
                  </button>

                  {confirmDeleteId === selectedAsset.assetId ? (
                    <div className="flex items-center gap-1.5 flex-1 min-w-[150px]">
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={() => void handleDeleteAsset(selectedAsset)}
                        className="flex-1 px-3 py-2 rounded-xl bg-rose-500/25 hover:bg-rose-500/35 disabled:opacity-50 border border-rose-400/60 text-rose-100 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        {isDeleting ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                        <span>{isDeleting ? 'Deleting...' : 'Confirm'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-2.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-slate-300 text-xs cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={isDeleting}
                      onClick={() => {
                        setActionFeedback(null);
                        setConfirmDeleteId(selectedAsset.assetId);
                      }}
                      className="px-3.5 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-45 border border-rose-400/35 text-rose-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  )}
                </div>

                {actionFeedback && (
                  <div
                    role="status"
                    className={`p-2.5 rounded-xl border text-xs flex items-start gap-2 ${
                      actionFeedback.type === 'success'
                        ? 'bg-emerald-500/10 border-emerald-400/35 text-emerald-200'
                        : 'bg-rose-500/10 border-rose-400/35 text-rose-200'
                    }`}
                  >
                    {actionFeedback.type === 'success' ? (
                      <Check className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-400" />
                    ) : (
                      <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-rose-400" />
                    )}
                    <span className="break-words">{actionFeedback.message}</span>
                  </div>
                )}

                {/* Metadata Specifications */}
                <div className="p-4 rounded-xl border border-white/10 bg-[#050a16] space-y-2 text-xs font-mono tabular-nums">
                  <div className="flex flex-wrap justify-between gap-x-3 gap-y-0.5">
                    <span className="text-slate-400">Type:</span>
                    <span className="text-white font-bold text-right revion-wrap-anywhere">{selectedAsset.type}</span>
                  </div>
                  <div className="flex flex-wrap justify-between gap-x-3 gap-y-0.5">
                    <span className="text-slate-400">Engine:</span>
                    <span className="text-cyan-300 text-right revion-wrap-anywhere">
                      {formatRavionModelBadge(
                        selectedAsset.modelOrService,
                        selectedAsset.providerId,
                        selectedAsset.metadata
                      )}
                    </span>
                  </div>
                  <div className="flex flex-wrap justify-between gap-x-3 gap-y-0.5">
                    <span className="text-slate-400">Permissions:</span>
                    <span className="text-slate-200 text-right revion-wrap-anywhere">{selectedAsset.permissions}</span>
                  </div>
                  <div className="flex flex-wrap justify-between gap-x-3 gap-y-0.5">
                    <span className="text-slate-400">Workspace:</span>
                    <span className="text-slate-200 text-right revion-wrap-anywhere">{selectedAsset.workspaceId}</span>
                  </div>
                  {selectedAsset.dimensions && (
                    <div className="flex flex-wrap justify-between gap-x-3 gap-y-0.5">
                      <span className="text-slate-400">Dimensions:</span>
                      <span className="text-slate-200 text-right">
                        {selectedAsset.dimensions.width}x{selectedAsset.dimensions.height} ({selectedAsset.dimensions.aspectRatio})
                      </span>
                    </div>
                  )}
                  {selectedAsset.durationSeconds && (
                    <div className="flex flex-wrap justify-between gap-x-3 gap-y-0.5">
                      <span className="text-slate-400">Duration:</span>
                      <span className="text-slate-200 text-right">{selectedAsset.durationSeconds}s</span>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="text-center py-20 text-slate-500 text-sm">
                Select an asset from the vault to inspect details.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
