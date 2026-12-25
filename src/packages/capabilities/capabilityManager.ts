/**
 * REVION Capability Manager & Dispatcher
 * 
 * Central coordinator:
 * - Registers all 8 multimodal capabilities
 * - Dispatches between Google Multimodal Adapter and Mock Emulator based on provider availability
 * - Enforces Capability Governance authorization & safety envelopes
 * - Emits VION state updates and platform telemetry events
 * - Records audit events
 */
import { platformEventBus } from '../core-runtime/eventBus.ts';
import { boundaryGuard } from '../security/boundaryGuard.ts';
import { capabilityGovernance } from './governance.ts';
import {
  mockImageGenerationAdapter,
  mockImageEditingAdapter,
  mockVideoGenerationAdapter,
  mockImageAnimationAdapter,
  mockMusicGenerationAdapter,
  mockVoiceConversationAdapter,
  mockAudioTranscriptionAdapter,
  mockWebSearchAdapter,
} from './adapters/mockMultimodalAdapter.ts';
import { googleMultimodalAdapter } from './adapters/googleMultimodalAdapter.ts';
import {
  AudioTranscriptionRequest,
  CapabilityStatus,
  ICapabilityDescriptor,
  ImageAnimationRequest,
  ImageEditingRequest,
  ImageGenerationRequest,
  MediaAsset,
  MusicGenerationRequest,
  NormalizedTranscript,
  NormalizedWebSearchResults,
  VideoGenerationRequest,
  VoiceTurnRequest,
  VoiceTurnResponse,
  WebSearchRequest,
  AsyncJob,
} from './types.ts';

import {
  CapabilityReadinessStatus,
  PersistenceDurability,
} from '../core-runtime/capabilityReadiness.ts';
import { getCloudflareWorkersAiCredentials } from '../../server/config.ts';
import { mediaAssetStore } from './mediaStore.ts';

export interface CapabilityRegistryInfo {
  id: string;
  name: string;
  description: string;
  status: CapabilityStatus;
  readinessStatus: CapabilityReadinessStatus;
  realAdapterStatus: CapabilityReadinessStatus;
  cloudConfigStatus: CapabilityReadinessStatus;
  persistence: PersistenceDurability;
  permissionScope: string;
  approvalPolicy: string;
  activeProvider: string;
  isSimulated: boolean;
  limits: Record<string, unknown>;
}

const CLOUDFLARE_IMAGE_CAPABILITIES = new Set<string>([
  'media.image.generate',
  'media.image.edit',
]);

export class CapabilityManager {
  private descriptors: Map<string, ICapabilityDescriptor> = new Map();

  constructor() {
    this.registerDefaults();
  }

  private registerDefaults(): void {
    const list: ICapabilityDescriptor[] = [
      mockImageGenerationAdapter,
      mockImageEditingAdapter,
      mockVideoGenerationAdapter,
      mockImageAnimationAdapter,
      mockMusicGenerationAdapter,
      mockVoiceConversationAdapter,
      mockAudioTranscriptionAdapter,
      mockWebSearchAdapter,
    ];
    list.forEach((c) => this.descriptors.set(c.id, c));
  }

  getCapabilityDescriptor(id: string): ICapabilityDescriptor | undefined {
    return this.descriptors.get(id);
  }

  listCapabilities(): CapabilityRegistryInfo[] {
    const isGoogleReady = googleMultimodalAdapter.isAvailable();
    const isCloudflareReady = Boolean(getCloudflareWorkersAiCredentials());
    const hasDurableMediaStore = mediaAssetStore.hasDurableRepository();

    return Array.from(this.descriptors.values()).map((cap) => {
      const supportsCloudflareFallback = CLOUDFLARE_IMAGE_CAPABILITIES.has(cap.id);
      const hasLiveProvider = isGoogleReady || (supportsCloudflareFallback && isCloudflareReady);
      const persistence: PersistenceDurability = hasDurableMediaStore
        ? 'SQLITE_DURABLE'
        : 'IN_MEMORY_ONLY';
      const activeProvider =
        isGoogleReady && supportsCloudflareFallback && isCloudflareReady
          ? 'Google Multimodal Adapter + Cloudflare Workers AI Fallback'
          : isGoogleReady
          ? 'Google Multimodal Adapter (Frontier)'
          : supportsCloudflareFallback && isCloudflareReady
          ? 'Cloudflare Workers AI (FLUX Fallback)'
          : 'MockMultimodalAdapter (SIMULATED / DEV)';

      return {
        id: cap.id,
        name: cap.name,
        description: cap.description,
        status: hasLiveProvider ? 'CONFIGURED' : 'EMULATED',
        readinessStatus: hasLiveProvider
          ? 'IMPLEMENTED BUT NOT VERIFIED AGAINST A REAL SERVICE'
          : 'SIMULATED',
        realAdapterStatus: 'IMPLEMENTED BUT NOT VERIFIED AGAINST A REAL SERVICE',
        cloudConfigStatus: hasLiveProvider
          ? 'IMPLEMENTED BUT NOT VERIFIED AGAINST A REAL SERVICE'
          : 'NOT CONFIGURED',
        persistence,
        permissionScope: cap.permissionScope,
        approvalPolicy: cap.approvalPolicy,
        activeProvider,
        isSimulated: !hasLiveProvider,
        limits: cap.limits as Record<string, unknown>,
      };
    });
  }

  // Helper to choose adapter based on availability and request preferences
  private pickAdapter(preferredReal?: boolean) {
    if (preferredReal === false) return { useGoogle: false };
    const googleReady = googleMultimodalAdapter.isAvailable();
    return { useGoogle: googleReady };
  }

  // 1. IMAGE GENERATION
  async generateImage(
    request: ImageGenerationRequest,
    userConfirmed = false
  ): Promise<MediaAsset> {
    const safeRequest: ImageGenerationRequest = {
      ...request,
      prompt: boundaryGuard.scanForSecrets(request.prompt).redactedText,
      styleHint: request.styleHint
        ? boundaryGuard.scanForSecrets(request.styleHint).redactedText
        : undefined,
    };
    const descriptor = this.descriptors.get('media.image.generate')!;
    const decision = capabilityGovernance.evaluateRequest(
      descriptor,
      safeRequest,
      { prompt: safeRequest.prompt },
      userConfirmed
    );

    if (!decision.allowed) {
      platformEventBus.publish('vion.state.change', { state: 'WARNING', reason: decision.reason });
      throw new Error(decision.reason);
    }

    capabilityGovernance.recordInvocationStart('media.image.generate');
    platformEventBus.publish('vion.state.change', { state: 'THINKING', reason: 'Analyzing visual composition' });

    const startTime = Date.now();
    try {
      setTimeout(() => {
        platformEventBus.publish('vion.state.change', { state: 'PROCESSING', reason: 'Rendering image pixels' });
      }, 250);

      const { useGoogle } = this.pickAdapter(safeRequest.preferRealProvider);
      const asset = useGoogle
        ? await googleMultimodalAdapter.generateImage(safeRequest)
        : await mockImageGenerationAdapter.generateImage(safeRequest);

      platformEventBus.publish('vion.state.change', { state: 'SUCCESS', reason: 'Image generated successfully' });
      capabilityGovernance.recordAudit({
        auditId: `aud_${Date.now()}`,
        timestamp: Date.now(),
        capabilityId: 'media.image.generate',
        callerIdentity: safeRequest,
        action: `Generate image: "${safeRequest.prompt.substring(0, 30)}"`,
        status: 'COMPLETED',
        durationMs: Date.now() - startTime,
        providerId: asset.providerId,
        modelUsed: asset.modelOrService,
        assetIdGenerated: asset.assetId,
        isSimulated: asset.isSimulated,
      });

      return asset;
    } catch (err) {
      platformEventBus.publish('vion.state.change', { state: 'ERROR', reason: (err as Error).message });
      throw err;
    } finally {
      capabilityGovernance.recordInvocationEnd('media.image.generate');
    }
  }

  // 2. IMAGE EDITING
  async editImage(
    request: ImageEditingRequest,
    userConfirmed = false
  ): Promise<MediaAsset> {
    const safeRequest: ImageEditingRequest = {
      ...request,
      instructions: boundaryGuard.scanForSecrets(request.instructions).redactedText,
    };
    const descriptor = this.descriptors.get('media.image.edit')!;
    const decision = capabilityGovernance.evaluateRequest(
      descriptor,
      safeRequest,
      { instructions: safeRequest.instructions },
      userConfirmed
    );

    if (!decision.allowed) {
      platformEventBus.publish('vion.state.change', { state: 'WARNING', reason: decision.reason });
      throw new Error(decision.reason);
    }

    capabilityGovernance.recordInvocationStart('media.image.edit');
    platformEventBus.publish('vion.state.change', { state: 'THINKING', reason: 'Parsing edit instructions' });

    const startTime = Date.now();
    try {
      setTimeout(() => {
        platformEventBus.publish('vion.state.change', { state: 'PROCESSING', reason: 'Synthesizing derivative asset' });
      }, 250);

      const { useGoogle } = this.pickAdapter(safeRequest.preferRealProvider);
      const asset = useGoogle
        ? await googleMultimodalAdapter.editImage(safeRequest)
        : await mockImageEditingAdapter.editImage(safeRequest);

      platformEventBus.publish('vion.state.change', { state: 'SUCCESS', reason: 'Derivative image created' });
      capabilityGovernance.recordAudit({
        auditId: `aud_${Date.now()}`,
        timestamp: Date.now(),
        capabilityId: 'media.image.edit',
        callerIdentity: safeRequest,
        action: `Edit image: "${safeRequest.instructions.substring(0, 30)}"`,
        status: 'COMPLETED',
        durationMs: Date.now() - startTime,
        providerId: asset.providerId,
        modelUsed: asset.modelOrService,
        assetIdGenerated: asset.assetId,
        isSimulated: asset.isSimulated,
      });

      return asset;
    } catch (err) {
      platformEventBus.publish('vion.state.change', { state: 'ERROR', reason: (err as Error).message });
      throw err;
    } finally {
      capabilityGovernance.recordInvocationEnd('media.image.edit');
    }
  }

  // 3. VIDEO GENERATION
  async createVideoJob(
    request: VideoGenerationRequest,
    userConfirmed = false
  ): Promise<AsyncJob<MediaAsset>> {
    const safeRequest: VideoGenerationRequest = {
      ...request,
      prompt: boundaryGuard.scanForSecrets(request.prompt).redactedText,
    };
    const descriptor = this.descriptors.get('media.video.generate')!;
    const decision = capabilityGovernance.evaluateRequest(
      descriptor,
      safeRequest,
      { prompt: safeRequest.prompt },
      userConfirmed
    );

    if (!decision.allowed) {
      platformEventBus.publish('vion.state.change', { state: 'WARNING', reason: decision.reason });
      throw new Error(decision.reason);
    }

    platformEventBus.publish('vion.state.change', { state: 'THINKING', reason: 'Scheduling video generation pipeline' });
    const { useGoogle } = this.pickAdapter(safeRequest.preferRealProvider);

    const job = useGoogle
      ? await googleMultimodalAdapter.createVideoJob(safeRequest)
      : await mockVideoGenerationAdapter.createVideoJob(safeRequest);

    platformEventBus.publish('vion.state.change', { state: 'PROCESSING', reason: 'Omni Flash video rendering in progress' });
    return job;
  }

  // 4. IMAGE ANIMATION
  async createAnimationJob(
    request: ImageAnimationRequest,
    userConfirmed = false
  ): Promise<AsyncJob<MediaAsset>> {
    const safeRequest: ImageAnimationRequest = {
      ...request,
      animationInstruction: boundaryGuard.scanForSecrets(request.animationInstruction).redactedText,
    };
    const descriptor = this.descriptors.get('media.image.animate')!;
    const decision = capabilityGovernance.evaluateRequest(
      descriptor,
      safeRequest,
      { instruction: safeRequest.animationInstruction },
      userConfirmed
    );

    if (!decision.allowed) {
      platformEventBus.publish('vion.state.change', { state: 'WARNING', reason: decision.reason });
      throw new Error(decision.reason);
    }

    platformEventBus.publish('vion.state.change', { state: 'THINKING', reason: 'Planning temporal animation vectors' });
    const { useGoogle } = this.pickAdapter(safeRequest.preferRealProvider);

    const job = useGoogle
      ? await googleMultimodalAdapter.createAnimationJob(safeRequest)
      : await mockImageAnimationAdapter.createAnimationJob(safeRequest);

    platformEventBus.publish('vion.state.change', { state: 'PROCESSING', reason: 'Animating image keyframes' });
    return job;
  }

  // 5. MUSIC GENERATION
  async createMusicJob(
    request: MusicGenerationRequest,
    userConfirmed = false
  ): Promise<AsyncJob<MediaAsset>> {
    const safeRequest: MusicGenerationRequest = {
      ...request,
      description: boundaryGuard.scanForSecrets(request.description).redactedText,
      genreOrMood: request.genreOrMood
        ? boundaryGuard.scanForSecrets(request.genreOrMood).redactedText
        : undefined,
      tags: Array.isArray(request.tags)
        ? request.tags.map((t) => boundaryGuard.scanForSecrets(String(t)).redactedText)
        : undefined,
    };
    const descriptor = this.descriptors.get('media.music.generate')!;
    const decision = capabilityGovernance.evaluateRequest(
      descriptor,
      safeRequest,
      { prompt: safeRequest.description },
      userConfirmed
    );

    if (!decision.allowed) {
      platformEventBus.publish('vion.state.change', { state: 'WARNING', reason: decision.reason });
      throw new Error(decision.reason);
    }

    platformEventBus.publish('vion.state.change', { state: 'THINKING', reason: 'Composing harmonic structure' });
    const { useGoogle } = this.pickAdapter(safeRequest.preferRealProvider);

    const job = useGoogle
      ? await googleMultimodalAdapter.createMusicJob(safeRequest)
      : await mockMusicGenerationAdapter.createMusicJob(safeRequest);

    platformEventBus.publish('vion.state.change', { state: 'PROCESSING', reason: 'Synthesizing audio wave stems' });
    return job;
  }

  // 6. VOICE CONVERSATIONS
  async processVoiceTurn(request: VoiceTurnRequest): Promise<VoiceTurnResponse> {
    const safeRequest: VoiceTurnRequest = {
      ...request,
      textInput: request.textInput
        ? boundaryGuard.scanForSecrets(request.textInput).redactedText
        : undefined,
    };
    platformEventBus.publish('vion.state.change', { state: 'LISTENING', reason: 'Receiving voice stream' });

    setTimeout(() => {
      platformEventBus.publish('vion.state.change', { state: 'THINKING', reason: 'Processing audio semantics' });
    }, 200);

    const { useGoogle } = this.pickAdapter(safeRequest.preferRealProvider);
    const response = useGoogle
      ? await googleMultimodalAdapter.processVoiceTurn(safeRequest)
      : await mockVoiceConversationAdapter.processVoiceTurn(safeRequest);

    platformEventBus.publish('vion.state.change', { state: 'SPEAKING', reason: 'Delivering voice synthesis' });

    setTimeout(() => {
      platformEventBus.publish('vion.state.change', { state: 'IDLE', reason: 'Awaiting voice input' });
    }, 3000);

    return response;
  }

  // 7. AUDIO TRANSCRIPTION
  async transcribeAudio(request: AudioTranscriptionRequest): Promise<NormalizedTranscript> {
    platformEventBus.publish('vion.state.change', { state: 'LISTENING', reason: 'Receiving audio stream' });

    setTimeout(() => {
      platformEventBus.publish('vion.state.change', { state: 'PROCESSING', reason: 'Transcribing speech to text' });
    }, 200);

    const { useGoogle } = this.pickAdapter(request.preferRealProvider);
    const transcript = useGoogle
      ? await googleMultimodalAdapter.transcribeAudio(request)
      : await mockAudioTranscriptionAdapter.transcribeAudio(request);

    platformEventBus.publish('vion.state.change', { state: 'SUCCESS', reason: 'Audio transcribed' });
    return transcript;
  }

  // 8. WEB SEARCH / REAL-TIME INFORMATION
  async searchWeb(request: WebSearchRequest): Promise<NormalizedWebSearchResults> {
    const safeRequest: WebSearchRequest = {
      ...request,
      query: boundaryGuard.scanForSecrets(request.query).redactedText,
    };
    platformEventBus.publish('vion.state.change', { state: 'THINKING', reason: 'Formulating web search queries' });

    setTimeout(() => {
      platformEventBus.publish('vion.state.change', { state: 'PROCESSING', reason: 'Retrieving external web context' });
    }, 200);

    const { useGoogle } = this.pickAdapter(safeRequest.preferRealProvider);
    const results = useGoogle
      ? await googleMultimodalAdapter.searchWeb(safeRequest)
      : await mockWebSearchAdapter.searchWeb(safeRequest);

    platformEventBus.publish('vion.state.change', { state: 'SPEAKING', reason: 'Synthesizing verified web facts' });
    return results;
  }
}

export const capabilityManager = new CapabilityManager();
