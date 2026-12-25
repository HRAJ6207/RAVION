/**
 * REVION Capability Abstraction Layer — Normalized Contracts & Types
 * 
 * STRICT INVARIANTS:
 * 1. Zero vendor-specific SDK types are permitted in this contract.
 * 2. All 8 multimodal capabilities implement provider-independent interfaces.
 * 3. The Intelligence Layer may REQUEST a capability; Capability Governance decides if it executes.
 * 4. All long-running operations use an asynchronous job model.
 * 5. Media assets have strict ownership, workspace scoping, and permissions.
 */

// ---------------------------------------------------------------------------
// 1. Permission Scopes & Governance
// ---------------------------------------------------------------------------

export type CapabilityPermissionScope =
  | 'media.generate.image'
  | 'media.edit.image'
  | 'media.generate.video'
  | 'media.animate.image'
  | 'media.generate.music'
  | 'voice.conversation'
  | 'audio.transcribe'
  | 'network.search'
  | 'workspace.read'
  | 'workspace.write';

export type CapabilityApprovalPolicy =
  | 'AUTOMATIC'
  | 'USER_APPROVAL_REQUIRED'
  | 'BLOCKED';

export type CapabilityStatus =
  | 'READY'
  | 'CONFIGURED'
  | 'EMULATED'
  | 'BUSY'
  | 'DEGRADED'
  | 'UNAVAILABLE'
  | 'DISABLED';

export interface CapabilityLimits {
  maxPromptLength?: number;
  maxFileSizeMb?: number;
  maxDurationSeconds?: number;
  maxConcurrentJobs?: number;
  estimatedCostUnit?: string;
  requiresUserConfirmation?: boolean;
}

export interface CapabilityAuditRecord {
  auditId: string;
  timestamp: number;
  capabilityId: string;
  callerIdentity: {
    tenantId: string;
    userId: string;
    workspaceId: string;
    sessionId?: string;
  };
  action: string;
  status: 'ALLOWED' | 'REJECTED' | 'FAILED' | 'COMPLETED';
  durationMs: number;
  providerId: string;
  modelUsed?: string;
  assetIdGenerated?: string;
  isSimulated: boolean;
}

// ---------------------------------------------------------------------------
// 2. Media Asset Abstraction
// ---------------------------------------------------------------------------

export type MediaType =
  | 'IMAGE'
  | 'VIDEO'
  | 'AUDIO'
  | 'MUSIC'
  | 'TRANSCRIPT';

export type MediaAssetStatus =
  | 'DRAFT'
  | 'PROCESSING'
  | 'READY'
  | 'FAILED'
  | 'ARCHIVED';

export type MediaAssetPermission =
  | 'READ_ONLY'
  | 'READ_WRITE'
  | 'WORKSPACE_SHARED';

export interface MediaAsset {
  assetId: string;
  ownerId: string;
  workspaceId: string;
  tenantId: string;
  type: MediaType;
  title: string;
  createdAt: number;
  updatedAt: number;
  providerId: string;
  provider?: string;
  modelOrService: string;
  model?: string;
  status: MediaAssetStatus;
  storageLocation: string; // URL, data URL, or storage path
  mimeType: string;
  fileSizeBytes?: number;
  dimensions?: {
    width: number;
    height: number;
    aspectRatio?: string;
  };
  durationSeconds?: number;
  permissions: MediaAssetPermission;
  metadata: Record<string, unknown>;
  isSimulated: boolean;
}

// ---------------------------------------------------------------------------
// 3. Asynchronous Job System
// ---------------------------------------------------------------------------

export interface ClientVideoRenderRecipe {
  engine: 'cinematic_motion' | 'motion_synth';
  fallbackLabel: 'Free Studio · Cinematic Motion' | 'Free Studio · Motion Synth';
  modelOrService: 'free-studio-cinematic-motion' | 'free-studio-motion-synth';
  title: string;
  assetPrefix: string;
  aspectRatio: '16:9' | '9:16' | '1:1';
  width: number;
  height: number;
  fps: number;
  durationMs: number;
  keyframes: Array<{
    dataUrl: string;
    mimeType: string;
  }>;
  motion: {
    zoom: { from: number; to: number };
    pan: { startX: number; endX: number; startY: number; endY: number };
    crossfade: boolean;
    crossfadeMs: number;
    motionStyle: string;
    lightingPulse: boolean;
  };
  captionOverlay?: string;
  metadata: Record<string, unknown>;
}

export type AsyncJobStatus =
  | 'QUEUED'
  | 'PROCESSING'
  | 'CLIENT_RENDER_REQUIRED'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED'
  | 'TIER_UPGRADE_REQUIRED';

export interface AsyncJob<TResult = unknown> {
  jobId: string;
  capabilityId: string;
  status: AsyncJobStatus;
  progressPercent: number; // 0 to 100
  currentStage: string;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
  tenantId: string;
  userId: string;
  workspaceId: string;
  providerId: string;
  modelOrService: string;
  inputPayload: Record<string, unknown>;
  resultAsset?: MediaAsset;
  resultData?: TResult;
  requiresClientRender?: boolean;
  clientRenderRecipe?: ClientVideoRenderRecipe;
  error?: {
    code: string;
    message: string;
    retryable: boolean;
  };
  isSimulated: boolean;
}

// ---------------------------------------------------------------------------
// 4. Capability Descriptor Contract
// ---------------------------------------------------------------------------

export interface ICapabilityDescriptor {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly permissionScope: CapabilityPermissionScope;
  readonly approvalPolicy: CapabilityApprovalPolicy;
  readonly supportedInputs: string[];
  readonly supportedOutputs: string[];
  readonly limits: CapabilityLimits;
  readonly timeoutMs: number;
  getStatus(): CapabilityStatus;
  isAvailable(): boolean;
}

// ---------------------------------------------------------------------------
// 5. Normalized Multimodal Capability Contracts (The 8 Capabilities)
// ---------------------------------------------------------------------------

// 1. IMAGE GENERATION
export interface ImageGenerationRequest {
  prompt: string;
  aspectRatio?: '1:1' | '16:9' | '9:16' | '4:3' | '3:4';
  resolution?: '1K' | '2K' | '4K';
  styleHint?: string;
  tenantId: string;
  userId: string;
  workspaceId: string;
  preferRealProvider?: boolean;
}

export interface IImageGenerationCapability extends ICapabilityDescriptor {
  generateImage(request: ImageGenerationRequest): Promise<MediaAsset>;
}

// 2. IMAGE EDITING
export interface ImageEditingRequest {
  sourceAssetId?: string;
  sourceImageBase64?: string;
  sourceImageMimeType?: string;
  referenceImageBase64?: string;
  referenceImageMimeType?: string;
  aspectRatio?: '1:1' | '16:9' | '9:16' | '4:3' | '3:4';
  instructions: string;
  preserveOriginal?: boolean; // Invariant: do not overwrite original unless explicitly requested
  tenantId: string;
  userId: string;
  workspaceId: string;
  preferRealProvider?: boolean;
}

export interface IImageEditingCapability extends ICapabilityDescriptor {
  editImage(request: ImageEditingRequest): Promise<MediaAsset>;
}

// 3. VIDEO GENERATION
export interface VideoGenerationRequest {
  prompt: string;
  aspectRatio?: '16:9' | '9:16' | '1:1';
  resolution?: '720p' | '1080p';
  durationSeconds?: number;
  titleOverlay?: string;
  tenantId: string;
  userId: string;
  workspaceId: string;
  preferRealProvider?: boolean;
  isProOrMaster?: boolean;
}

export interface IVideoGenerationCapability extends ICapabilityDescriptor {
  createVideoJob(request: VideoGenerationRequest): Promise<AsyncJob<MediaAsset>>;
  checkJobStatus(jobId: string): Promise<AsyncJob<MediaAsset>>;
  cancelJob(jobId: string): Promise<boolean>;
}

// 4. IMAGE ANIMATION (IMAGE-TO-VIDEO)
export interface ImageAnimationRequest {
  sourceAssetId?: string;
  sourceImageBase64?: string;
  sourceImageMimeType?: string;
  animationInstruction: string;
  aspectRatio?: '16:9' | '9:16' | '1:1';
  durationSeconds?: number;
  tenantId: string;
  userId: string;
  workspaceId: string;
  preferRealProvider?: boolean;
  isProOrMaster?: boolean;
}

export interface IImageAnimationCapability extends ICapabilityDescriptor {
  createAnimationJob(request: ImageAnimationRequest): Promise<AsyncJob<MediaAsset>>;
  checkJobStatus(jobId: string): Promise<AsyncJob<MediaAsset>>;
  cancelJob(jobId: string): Promise<boolean>;
}

// 5. MUSIC GENERATION
export interface MusicGenerationRequest {
  description: string;
  genreOrMood?: string;
  tags?: string[];
  durationSeconds?: number; // e.g. 15s to 30s for clips, longer for full tracks
  tenantId: string;
  userId: string;
  workspaceId: string;
  preferRealProvider?: boolean;
  isProOrMaster?: boolean;
}

export interface IMusicGenerationCapability extends ICapabilityDescriptor {
  createMusicJob(request: MusicGenerationRequest): Promise<AsyncJob<MediaAsset>>;
  checkJobStatus(jobId: string): Promise<AsyncJob<MediaAsset>>;
  cancelJob(jobId: string): Promise<boolean>;
}

// 6. VOICE CONVERSATIONS
export interface VoiceTurnRequest {
  audioBase64?: string;
  audioMimeType?: string;
  textInput?: string;
  voiceName?: 'Puck' | 'Charon' | 'Kore' | 'Fenrir' | 'Zephyr';
  tenantId: string;
  userId: string;
  workspaceId: string;
  sessionId: string;
  preferRealProvider?: boolean;
}

export interface VoiceTurnResponse {
  transcribedText?: string;
  responseText: string;
  audioResponseBase64?: string;
  audioMimeType: string;
  vionStateReaction: 'LISTENING' | 'THINKING' | 'SPEAKING' | 'SUCCESS' | 'WARNING' | 'ERROR';
  durationMs: number;
  providerId: string;
  modelUsed: string;
  isSimulated: boolean;
}

export interface IVoiceConversationCapability extends ICapabilityDescriptor {
  processVoiceTurn(request: VoiceTurnRequest): Promise<VoiceTurnResponse>;
}

// 7. AUDIO TRANSCRIPTION
export interface AudioTranscriptionRequest {
  audioBase64: string;
  audioMimeType: string;
  languageHint?: string;
  tenantId: string;
  userId: string;
  workspaceId: string;
  preferRealProvider?: boolean;
}

export interface NormalizedTranscript {
  transcriptId: string;
  text: string;
  detectedLanguage?: string;
  confidenceScore?: number; // Included only if provider actually supplies it
  durationSeconds?: number;
  segments?: Array<{
    startMs: number;
    endMs: number;
    text: string;
  }>;
  providerId: string;
  modelUsed: string;
  isSimulated: boolean;
}

export interface IAudioTranscriptionCapability extends ICapabilityDescriptor {
  transcribeAudio(request: AudioTranscriptionRequest): Promise<NormalizedTranscript>;
}

// 8. WEB SEARCH / REAL-TIME INFORMATION
export interface WebSearchRequest {
  query: string;
  maxResults?: number;
  timeframe?: string;
  tenantId: string;
  userId: string;
  workspaceId: string;
  preferRealProvider?: boolean;
}

export interface WebSearchResultItem {
  title: string;
  url: string;
  snippet: string;
  publishedDate?: string;
  sourceDomain: string;
}

export interface NormalizedWebSearchResults {
  searchId: string;
  query: string;
  summary?: string;
  totalFound: number;
  results: WebSearchResultItem[];
  groundingSources?: Array<{
    webSearchQuery: string;
    sourceTitle: string;
    sourceUri: string;
  }>;
  providerId: string;
  modelUsed?: string;
  groundingMode?: 'grounded' | 'ungrounded_free_tier';
  badgeLabel?: string;
  isSimulated: boolean;
  sanitizationStatus: 'SANITIZED_EXTERNAL_UNTRUSTED';
}

export interface IWebSearchCapability extends ICapabilityDescriptor {
  searchWeb(request: WebSearchRequest): Promise<NormalizedWebSearchResults>;
}
