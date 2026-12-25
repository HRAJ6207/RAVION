/**
 * RAVION Guided 3-Step Onboarding & Companion Settings Modal
 *
 * New User Guided Flow (!isSettingsMode):
 *   Step 1: Choose RIVO (Male) or RIVA (Female) + Callsign
 *   Step 2: Select AI Engine (RAVION Local URL or RAVION Cloud Mode)
 *   Step 3: One-click first message to RIVO / RIVA
 *
 * Settings Mode (isSettingsMode = true):
 *   Full companion appearance, callsign, persona, cognitive archetype, and accessibility editor.
 */
import React, { useState, useEffect } from 'react';
import {
  CompanionPreferences,
  VION_ARCHETYPES,
  VionArchetype,
} from '../../packages/auth/types.ts';
import { VionPersona } from '../../packages/vion/types.ts';
import { VionAvatar } from '../../packages/vion/VionAvatar.tsx';
import {
  resolveCompanionDisplayName,
  getDefaultCompanionNameForPersona,
} from '../../packages/vion/stateEngine.ts';
import { intelligenceClient } from '../../services/intelligenceClient.ts';
import {
  Sparkles,
  Check,
  ArrowRight,
  Cpu,
  Cloud,
  MessageSquare,
  Send,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { useAccessibleDialog } from '../../hooks/useAccessibleDialog.ts';

export interface OnboardingCompletionOptions {
  selectedProviderId?: string;
  firstMessage?: string;
}

interface OnboardingModalProps {
  isOpen: boolean;
  userDisplayName: string;
  initialPreferences?: CompanionPreferences;
  onComplete: (prefs: CompanionPreferences, options?: OnboardingCompletionOptions) => void;
  onCancel?: () => void;
  title?: string;
  isSettingsMode?: boolean;
}

export const OnboardingModal: React.FC<OnboardingModalProps> = ({
  isOpen,
  userDisplayName,
  initialPreferences,
  onComplete,
  onCancel,
  title = 'Welcome to RAVION',
  isSettingsMode = false,
}) => {
  const initialPersona: VionPersona = initialPreferences?.persona || 'male';
  const [persona, setPersona] = useState<VionPersona>(initialPersona);
  const [companionName, setCompanionName] = useState(
    resolveCompanionDisplayName(initialPersona, initialPreferences?.companionName)
  );
  const [archetype, setArchetype] = useState<VionArchetype>(
    initialPreferences?.archetype || 'creative_synthesizer'
  );
  const [reducedMotion, setReducedMotion] = useState<boolean>(
    initialPreferences?.reducedMotion || false
  );
  const [soundEffects, setSoundEffects] = useState<boolean>(
    initialPreferences?.soundEffects ?? true
  );

  // Step 2: AI Engine Selection (Onboarding mode)
  const [engineChoice, setEngineChoice] = useState<'ollama' | 'gemini'>('ollama');
  const [ollamaUrl, setOllamaUrl] = useState<string>('http://127.0.0.1:11434');
  const [ollamaModel, setOllamaModel] = useState<string>('');
  const [geminiConfigured, setGeminiConfigured] = useState<boolean>(false);
  const [isTestingOllama, setIsTestingOllama] = useState<boolean>(false);
  const [ollamaTestFeedback, setOllamaTestFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [isSavingEngine, setIsSavingEngine] = useState<boolean>(false);

  // Step 3: One-click first message
  const [customFirstMessage, setCustomFirstMessage] = useState<string>('');

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const dialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen,
    onClose: onCancel,
  });

  useEffect(() => {
    if (!isOpen) return;
    const nextPersona: VionPersona = initialPreferences?.persona || 'male';
    setPersona(nextPersona);
    setCompanionName(resolveCompanionDisplayName(nextPersona, initialPreferences?.companionName));
    setArchetype(initialPreferences?.archetype || 'creative_synthesizer');
    setReducedMotion(initialPreferences?.reducedMotion || false);
    setSoundEffects(initialPreferences?.soundEffects ?? true);
    setStep(1);
    setOllamaTestFeedback(null);
    setCustomFirstMessage('');

    if (!isSettingsMode) {
      let active = true;
      intelligenceClient
        .getProviders()
        .catch(() => [])
        .then((providers) => {
          if (!active) return;
          const gemini = providers.find((p) => p.id === 'gemini');
          setGeminiConfigured(Boolean(gemini?.status === 'CONFIGURED'));
        });
      return () => {
        active = false;
      };
    }
  }, [isOpen, initialPreferences, isSettingsMode]);

  if (!isOpen) return null;

  const activeCompanionName =
    companionName.trim() || getDefaultCompanionNameForPersona(persona);
  const namePresets = ['RIVO', 'RIVA', 'AURA', 'ORION', 'NOVA', 'SOLIS'];

  const starterPrompts = [
    {
      label: 'Meet Your Companion',
      prompt: `Hi ${activeCompanionName}, introduce yourself and show me what tools and memory capabilities are active in my RAVION workspace.`,
    },
    {
      label: 'Plan a Sovereign Workflow',
      prompt: `Help me design a fast daily workflow using local-first AI, SQLite FTS5 memory, and human-approved autonomous agents.`,
    },
    {
      label: 'Draft an Action Plan',
      prompt: `Create a crisp 3-step technical checklist to organize my current project priorities.`,
    },
  ];

  const handleSelectPersona = (nextPersona: VionPersona) => {
    setPersona(nextPersona);
    const upper = companionName.trim().toUpperCase();
    if (!upper || upper === 'VION' || upper === 'RIVO' || upper === 'RIVA') {
      setCompanionName(getDefaultCompanionNameForPersona(nextPersona));
    }
  };

  const handleTestOllama = async () => {
    setIsTestingOllama(true);
    setOllamaTestFeedback(null);
    try {
      const res = await intelligenceClient.testLocalConnection(
        ollamaUrl.trim(),
        undefined,
        ollamaModel.trim() || undefined,
        undefined,
        true
      );
      if (res?.health?.isHostReachable) {
        const count = res.health.installedModels?.length ?? 0;
        setOllamaTestFeedback({
          ok: true,
          message: `Connected to RAVION Local Engine (${count} model${count === 1 ? '' : 's'} detected).`,
        });
      } else {
        setOllamaTestFeedback({
          ok: false,
          message:
            'RAVION Local Engine is currently unreachable. You can still save this URL and connect later.',
        });
      }
    } catch {
      setOllamaTestFeedback({
        ok: false,
        message: 'Could not reach RAVION Local Engine at that URL right now. Your URL can still be saved.',
      });
    } finally {
      setIsTestingOllama(false);
    }
  };

  const persistEngineIfNeeded = async (): Promise<void> => {
    if (isSettingsMode) return;
    if (engineChoice === 'ollama' && ollamaUrl.trim()) {
      setIsSavingEngine(true);
      try {
        await intelligenceClient.configureLocalRuntime(
          ollamaUrl.trim(),
          ollamaModel.trim()
        );
      } catch {
        // Non-blocking: user may adjust Ollama endpoint later from Local Model settings
      } finally {
        setIsSavingEngine(false);
      }
    }
  };

  const handleContinueFromStep2 = async () => {
    await persistEngineIfNeeded();
    setStep(3);
  };

  const buildPreferences = (): CompanionPreferences => ({
    companionName: activeCompanionName,
    persona,
    archetype,
    reducedMotion,
    soundEffects,
  });

  const handleSaveSettings = () => {
    onComplete(buildPreferences());
  };

  const handleFinishOnboarding = async (firstMessage?: string) => {
    await persistEngineIfNeeded();
    onComplete(buildPreferences(), {
      selectedProviderId: engineChoice,
      firstMessage: firstMessage?.trim() || undefined,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-md overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-modal-title"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="revion-glass-card relative w-full max-w-[95vw] sm:max-w-2xl p-5 sm:p-8 flex flex-col max-h-[92vh] overflow-y-auto overflow-x-hidden outline-none my-auto"
      >
        {/* Top Accent Gradient */}
        <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-cyan-400 via-violet-500 to-blue-500 rounded-t-[20px]" />

        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5 pb-4 border-b border-white/10">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 rounded-xl bg-gradient-to-br from-cyan-500/20 to-violet-500/25 border border-cyan-400/30 text-cyan-300 shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="onboarding-modal-title"
                className="text-lg sm:text-xl font-bold text-white tracking-tight truncate"
              >
                {title}
              </h2>
              <p className="text-xs text-slate-400 truncate">
                {isSettingsMode
                  ? `Personalize your companion interface, ${userDisplayName}.`
                  : `Quick 3-step setup for ${userDisplayName}`}
              </p>
            </div>
          </div>

          {/* Guided Step Indicator */}
          {!isSettingsMode && (
            <div className="flex items-center gap-1.5 text-[11px] font-mono shrink-0">
              {[
                { num: 1, label: 'Companion' },
                { num: 2, label: 'Engine' },
                { num: 3, label: 'First Ask' },
              ].map((s) => (
                <span
                  key={s.num}
                  className={`px-2.5 py-1 rounded-lg border transition-colors ${
                    step === s.num
                      ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200 font-semibold'
                      : step > s.num
                      ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                      : 'bg-white/[0.03] border-white/10 text-slate-500'
                  }`}
                >
                  {s.num}. {s.label}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* STEP 1 (or Settings Mode): Choose RIVO / RIVA + Callsign */}
        {(step === 1 || isSettingsMode) && (
          <div className="space-y-5">
            {/* Persona Visual Form Selector with Live Preview */}
            <div>
              <label className="block text-xs font-mono text-slate-300 mb-2.5 font-semibold">
                {isSettingsMode
                  ? '1. COMPANION PERSONA (RIVO MALE · RIVA FEMALE)'
                  : 'STEP 1 · CHOOSE YOUR COMPANION (RIVO OR RIVA)'}
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {/* Male Persona: RIVO */}
                <button
                  type="button"
                  onClick={() => handleSelectPersona('male')}
                  className={`p-4 rounded-xl border text-center transition-all flex flex-col items-center focus:outline-none focus:ring-2 focus:ring-cyan-400 ${
                    persona === 'male'
                      ? 'bg-cyan-950/45 border-cyan-400 shadow-lg shadow-cyan-500/15'
                      : 'bg-black/40 border-white/10 hover:border-white/25'
                  }`}
                >
                  <div className="w-24 h-24 sm:w-28 sm:h-28 mb-2.5 flex items-center justify-center overflow-hidden rounded-xl bg-black/50 border border-cyan-500/25">
                    <VionAvatar
                      size="sm"
                      overridePersona="male"
                      companionName="RIVO"
                      interactive={false}
                      reducedMotion={reducedMotion}
                    />
                  </div>
                  <div className="flex items-center gap-1.5 font-bold text-sm text-white">
                    <span>RIVO · Male</span>
                    {persona === 'male' && <Check className="w-4 h-4 text-cyan-400" />}
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1">
                    Blue-eyed cyber-hoodie companion · &ldquo;Hey RIVO&rdquo;
                  </p>
                </button>

                {/* Female Persona: RIVA */}
                <button
                  type="button"
                  onClick={() => handleSelectPersona('female')}
                  className={`p-4 rounded-xl border text-center transition-all flex flex-col items-center focus:outline-none focus:ring-2 focus:ring-violet-400 ${
                    persona === 'female'
                      ? 'bg-violet-950/45 border-violet-400 shadow-lg shadow-violet-500/15'
                      : 'bg-black/40 border-white/10 hover:border-white/25'
                  }`}
                >
                  <div className="w-24 h-24 sm:w-28 sm:h-28 mb-2.5 flex items-center justify-center overflow-hidden rounded-xl bg-black/50 border border-violet-500/25">
                    <VionAvatar
                      size="sm"
                      overridePersona="female"
                      companionName="RIVA"
                      interactive={false}
                      reducedMotion={reducedMotion}
                    />
                  </div>
                  <div className="flex items-center gap-1.5 font-bold text-sm text-white">
                    <span>RIVA · Female</span>
                    {persona === 'female' && <Check className="w-4 h-4 text-violet-400" />}
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1">
                    Violet-eyed cyber-hoodie companion · &ldquo;Hey RIVA&rdquo;
                  </p>
                </button>
              </div>
            </div>

            {/* Callsign Input */}
            <div>
              <label
                htmlFor="companion-name-input"
                className="block text-xs font-mono text-slate-300 mb-2 font-semibold"
              >
                {isSettingsMode
                  ? '2. COMPANION CALLSIGN / DISPLAY NAME'
                  : 'CUSTOMIZE CALLSIGN (OPTIONAL)'}
              </label>
              <input
                id="companion-name-input"
                type="text"
                value={companionName}
                onChange={(e) => setCompanionName(e.target.value)}
                placeholder={getDefaultCompanionNameForPersona(persona)}
                maxLength={18}
                className="w-full px-4 py-2.5 bg-black/60 border border-white/10 rounded-xl text-sm text-cyan-200 font-mono tracking-wider focus:outline-none focus:border-cyan-400 focus:ring-1 focus:ring-cyan-400"
              />
              <div className="flex flex-wrap gap-1.5 mt-2.5">
                <span className="text-[11px] font-mono text-slate-500 self-center mr-1">
                  Presets:
                </span>
                {namePresets.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setCompanionName(preset)}
                    className={`px-2.5 py-1 text-xs font-mono rounded-lg transition-all cursor-pointer ${
                      companionName === preset
                        ? 'bg-cyan-500/30 text-cyan-300 border border-cyan-400/50'
                        : 'bg-white/5 text-slate-400 hover:text-slate-200 border border-white/5'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* STEP 2 (Onboarding Mode Only): Select AI Engine — Local Ollama URL OR Cloud Mode */}
        {!isSettingsMode && step === 2 && (
          <div className="space-y-4">
            <div>
              <p className="text-xs font-mono text-slate-300 font-semibold">
                STEP 2 · SELECT YOUR AI ENGINE
              </p>
              <p className="text-xs text-slate-400 mt-1">
                RAVION enforces zero silent cloud fallback. Pick RAVION Local for full privacy or
                RAVION Cloud for instant cloud reasoning.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {/* RAVION Local Option */}
              <button
                type="button"
                onClick={() => setEngineChoice('ollama')}
                className={`p-4 rounded-xl border text-left transition-all flex flex-col justify-between focus:outline-none focus:ring-2 focus:ring-cyan-400 ${
                  engineChoice === 'ollama'
                    ? 'bg-cyan-950/40 border-cyan-400 shadow-md shadow-cyan-500/15'
                    : 'bg-black/40 border-white/10 hover:border-white/25'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <div className="w-9 h-9 rounded-lg bg-cyan-500/15 border border-cyan-400/30 flex items-center justify-center">
                      <Cpu className="w-4 h-4 text-cyan-300" />
                    </div>
                    {engineChoice === 'ollama' && (
                      <Check className="w-4 h-4 text-cyan-400" />
                    )}
                  </div>
                  <p className="font-semibold text-sm text-white">RAVION Local Engine</p>
                  <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                    Private inference on your own computer, LAN server, or private node. Free
                    forever.
                  </p>
                </div>
                <span className="mt-3 text-[11px] font-mono text-cyan-300">
                  Zero Silent Cloud Fallback
                </span>
              </button>

              {/* RAVION Cloud Option */}
              <button
                type="button"
                onClick={() => setEngineChoice('gemini')}
                className={`p-4 rounded-xl border text-left transition-all flex flex-col justify-between focus:outline-none focus:ring-2 focus:ring-violet-400 ${
                  engineChoice === 'gemini'
                    ? 'bg-violet-950/40 border-violet-400 shadow-md shadow-violet-500/15'
                    : 'bg-black/40 border-white/10 hover:border-white/25'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <div className="w-9 h-9 rounded-lg bg-violet-500/15 border border-violet-400/30 flex items-center justify-center">
                      <Cloud className="w-4 h-4 text-violet-300" />
                    </div>
                    {engineChoice === 'gemini' && (
                      <Check className="w-4 h-4 text-violet-400" />
                    )}
                  </div>
                  <p className="font-semibold text-sm text-white">RAVION Cloud Mode</p>
                  <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                    Fast cloud reasoning &amp; multimodal workflows via your server-configured
                    RAVION Cloud engine.
                  </p>
                </div>
                <span
                  className={`mt-3 text-[11px] font-mono ${
                    geminiConfigured ? 'text-emerald-300' : 'text-amber-300'
                  }`}
                >
                  {geminiConfigured
                    ? 'RAVION Cloud Active'
                    : 'Requires Server Cloud Credentials'}
                </span>
              </button>
            </div>

            {/* Local URL & Model Config Panel */}
            {engineChoice === 'ollama' ? (
              <div className="rounded-xl bg-black/45 border border-white/10 p-4 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="onboarding-ollama-url"
                      className="block text-[11px] font-mono text-slate-300 mb-1.5"
                    >
                      LOCAL ENGINE HOST URL
                    </label>
                    <input
                      id="onboarding-ollama-url"
                      type="url"
                      value={ollamaUrl}
                      onChange={(e) => setOllamaUrl(e.target.value)}
                      placeholder="http://127.0.0.1:11434"
                      className="w-full px-3 py-2 bg-black/60 border border-white/15 rounded-lg text-xs text-white font-mono focus:outline-none focus:border-cyan-400"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="onboarding-ollama-model"
                      className="block text-[11px] font-mono text-slate-300 mb-1.5"
                    >
                      DEFAULT LOCAL MODEL
                    </label>
                    <input
                      id="onboarding-ollama-model"
                      type="text"
                      value={ollamaModel}
                      onChange={(e) => setOllamaModel(e.target.value)}
                      placeholder="local-model-tag"
                      className="w-full px-3 py-2 bg-black/60 border border-white/15 rounded-lg text-xs text-white font-mono focus:outline-none focus:border-cyan-400"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleTestOllama}
                    disabled={isTestingOllama || !ollamaUrl.trim()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-cyan-200 disabled:opacity-50 transition-colors"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isTestingOllama ? 'animate-spin' : ''}`} />
                    <span>{isTestingOllama ? 'Testing...' : 'Test Local Connection'}</span>
                  </button>

                  <span className="text-[11px] text-slate-400">
                    Supports localhost, LAN IP, or private HTTPS endpoint
                  </span>
                </div>

                {ollamaTestFeedback && (
                  <div
                    className={`flex items-start gap-2 rounded-lg px-3 py-2 text-xs border ${
                      ollamaTestFeedback.ok
                        ? 'bg-emerald-950/40 border-emerald-500/30 text-emerald-200'
                        : 'bg-amber-950/40 border-amber-500/30 text-amber-200'
                    }`}
                  >
                    {ollamaTestFeedback.ok ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
                    ) : (
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
                    )}
                    <span>{ollamaTestFeedback.message}</span>
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-xl bg-black/45 border border-violet-500/20 p-4 text-xs text-slate-300 leading-relaxed">
                {geminiConfigured ? (
                  <p>
                    RAVION Cloud Mode is ready on this server. Your prompts will route explicitly through
                    the server-side RAVION Cloud engine, and you can switch back to RAVION Local anytime
                    from the header engine selector.
                  </p>
                ) : (
                  <p>
                    RAVION Cloud Mode selected. Note that this server currently has no cloud credentials
                    configured in server environment—configure cloud credentials on your
                    server to activate live cloud inference, or switch to RAVION Local anytime.
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {/* STEP 3 (Onboarding Mode Only): One-Click First Message to RIVO/RIVA */}
        {!isSettingsMode && step === 3 && (
          <div className="space-y-4">
            <div className="flex items-center gap-3.5 p-3.5 rounded-xl bg-black/45 border border-white/10">
              <div className="w-14 h-14 rounded-xl bg-black/60 border border-cyan-500/25 overflow-hidden shrink-0 flex items-center justify-center">
                <VionAvatar
                  size="sm"
                  overridePersona={persona}
                  companionName={activeCompanionName}
                  interactive={false}
                  reducedMotion={reducedMotion}
                />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-mono uppercase tracking-wider text-cyan-300">
                  Step 3 · One-Click First Message
                </p>
                <p className="text-sm font-semibold text-white mt-0.5">
                  Say hello to {activeCompanionName}
                </p>
                <p className="text-xs text-slate-400">
                  Click any starter prompt below to enter RAVION and run your first conversation.
                </p>
              </div>
            </div>

            <div className="space-y-2.5">
              {starterPrompts.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  disabled={isSavingEngine}
                  onClick={() => handleFinishOnboarding(item.prompt)}
                  className="w-full text-left p-3.5 rounded-xl bg-white/[0.03] hover:bg-cyan-500/10 border border-white/10 hover:border-cyan-400/45 transition-all group flex items-center justify-between gap-3 focus:outline-none focus:ring-2 focus:ring-cyan-400"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-cyan-300">{item.label}</p>
                    <p className="text-xs text-slate-200 mt-0.5 line-clamp-2">{item.prompt}</p>
                  </div>
                  <div className="w-8 h-8 rounded-lg bg-cyan-500/15 border border-cyan-400/30 flex items-center justify-center shrink-0 text-cyan-300 group-hover:bg-cyan-400 group-hover:text-slate-950 transition-colors">
                    <Send className="w-3.5 h-3.5" />
                  </div>
                </button>
              ))}
            </div>

            <div className="pt-2">
              <label
                htmlFor="onboarding-custom-prompt"
                className="block text-[11px] font-mono text-slate-400 mb-1.5"
              >
                OR TYPE YOUR OWN FIRST MESSAGE TO {activeCompanionName.toUpperCase()}
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  id="onboarding-custom-prompt"
                  type="text"
                  value={customFirstMessage}
                  onChange={(e) => setCustomFirstMessage(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && customFirstMessage.trim()) {
                      e.preventDefault();
                      handleFinishOnboarding(customFirstMessage);
                    }
                  }}
                  placeholder={`Ask ${activeCompanionName} anything...`}
                  className="flex-1 px-3.5 py-2.5 bg-black/60 border border-white/15 rounded-xl text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
                />
                <button
                  type="button"
                  disabled={!customFirstMessage.trim() || isSavingEngine}
                  onClick={() => handleFinishOnboarding(customFirstMessage)}
                  className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-cyan-400 to-violet-400 hover:from-cyan-300 hover:to-violet-300 disabled:opacity-40 text-slate-950 text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 transition-all"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>Send &amp; Launch</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Settings Mode Only: Cognitive Archetype & Accessibility */}
        {isSettingsMode && (
          <>
            <div className="space-y-4 mt-5">
              <label className="block text-xs font-mono text-slate-300 font-semibold">
                3. COGNITIVE ARCHETYPE &amp; OPERATIONAL FOCUS
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(Object.keys(VION_ARCHETYPES) as VionArchetype[]).map((archKey) => {
                  const item = VION_ARCHETYPES[archKey];
                  const isSelected = archetype === archKey;
                  return (
                    <div
                      key={archKey}
                      onClick={() => setArchetype(archKey)}
                      className={`p-3.5 rounded-xl border cursor-pointer transition-all text-left flex flex-col justify-between ${
                        isSelected
                          ? 'bg-blue-950/50 border-cyan-400 shadow-md shadow-cyan-500/10'
                          : 'bg-black/40 border-white/10 hover:border-white/20'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <span className="font-bold text-sm text-white">{item.name}</span>
                          {isSelected && <Check className="w-4 h-4 text-cyan-400" />}
                        </div>
                        <div className="text-[11px] font-mono text-cyan-400/90 mb-1">
                          {item.tagline}
                        </div>
                        <p className="text-[11px] text-slate-400 leading-snug">
                          {item.description}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-1 mt-2.5">
                        {item.traits.map((t) => (
                          <span
                            key={t}
                            className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-white/5 text-slate-300 border border-white/5"
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="space-y-4 mt-5 p-4 rounded-xl bg-black/40 border border-white/10">
              <label className="block text-xs font-mono text-slate-300 font-semibold">
                4. INTERACTION &amp; ACCESSIBILITY PREFERENCES
              </label>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <span className="text-sm font-medium text-slate-200 block">
                    Reduced Motion Mode
                  </span>
                  <span className="text-xs text-slate-400">
                    Subtle static framing without fast telemetry spins or float breathing.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={reducedMotion}
                  onChange={(e) => setReducedMotion(e.target.checked)}
                  className="w-5 h-5 rounded border-white/20 text-cyan-500 focus:ring-cyan-400 bg-black/60 shrink-0"
                />
              </div>

              <div className="flex items-center justify-between gap-4 pt-3 border-t border-white/5">
                <div>
                  <span className="text-sm font-medium text-slate-200 block">
                    Audio Equalizer Waveforms
                  </span>
                  <span className="text-xs text-slate-400">
                    Render live responsive audio waveform resonance when speaking or listening.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={soundEffects}
                  onChange={(e) => setSoundEffects(e.target.checked)}
                  className="w-5 h-5 rounded border-white/20 text-cyan-500 focus:ring-cyan-400 bg-black/60 shrink-0"
                />
              </div>
            </div>
          </>
        )}

        {/* Navigation & Action Footer */}
        <div className="mt-7 pt-4 border-t border-white/10 flex flex-wrap items-center justify-between gap-3">
          {isSettingsMode ? (
            <>
              <button
                type="button"
                onClick={onCancel}
                className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 text-xs font-medium transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveSettings}
                className="px-5 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white text-xs font-semibold flex items-center gap-2 shadow-lg shadow-cyan-500/20"
              >
                <Check className="w-4 h-4" />
                <span>Save Companion Settings</span>
              </button>
            </>
          ) : (
            <>
              {step > 1 ? (
                <button
                  type="button"
                  onClick={() => setStep((s) => (s - 1) as 1 | 2 | 3)}
                  className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 text-xs font-medium transition-colors"
                >
                  Back
                </button>
              ) : (
                <div />
              )}

              {step === 1 && (
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-cyan-400 via-sky-400 to-violet-400 hover:from-cyan-300 hover:to-violet-300 text-slate-950 text-xs font-semibold flex items-center gap-2 shadow-lg shadow-cyan-500/20"
                >
                  <span>Next: Choose AI Engine</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              )}

              {step === 2 && (
                <button
                  type="button"
                  disabled={isSavingEngine}
                  onClick={handleContinueFromStep2}
                  className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-cyan-400 via-sky-400 to-violet-400 hover:from-cyan-300 hover:to-violet-300 disabled:opacity-50 text-slate-950 text-xs font-semibold flex items-center gap-2 shadow-lg shadow-cyan-500/20"
                >
                  <span>{isSavingEngine ? 'Saving Engine...' : 'Next: First Message'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              )}

              {step === 3 && (
                <button
                  type="button"
                  disabled={isSavingEngine}
                  onClick={() => handleFinishOnboarding()}
                  className="px-5 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 text-slate-200 text-xs font-medium transition-colors"
                >
                  Skip to Dashboard
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
