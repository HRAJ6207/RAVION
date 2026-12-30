/**
 * RAVION — Central AI Platform Shell
 *
 * Coordinates:
 * - Cinematic Boot Sequence with Skip / Replay capability
 * - Sovereign Local Authentication & Protected Routes (Zero cloud API key required)
 * - RIVO (Male) & RIVA (Female) Companion Onboarding & Personalization
 * - Flagship Obsidian Cyan-Violet Neon Desktop Dashboard with Left Vertical Rail
 * - Real Model Inference & Provider Dispatch (Ollama Local, Gemini Cloud [Optional], Mock Emulator)
 * - 8 Multimodal Capabilities, Media Vault, Agent Studio, Voice Portal, Memory Fabric & Workspaces
 */
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { BootSequence } from './components/BootSequence.tsx';
import {
  LeftNavigationRail,
  NavSectionKey,
  normalizeNavSection,
} from './components/LeftNavigationRail.tsx';
import { TopNavigation } from './components/TopNavigation.tsx';
import { Dashboard } from './components/Dashboard.tsx';
import { SettingsTabKey } from './components/SettingsControlPanel.tsx';
import { MemoryVisualizerModal } from './components/MemoryVisualizerModal.tsx';
import { WorkspaceSelectorModal } from './components/WorkspaceSelectorModal.tsx';
import { HologramPreviewModal } from './components/HologramPreviewModal.tsx';
import { MediaWorkspaceModal } from './components/MediaWorkspaceModal.tsx';
import { NotesWorkspaceModal } from './components/NotesWorkspaceModal.tsx';
import { AuthScreen, EmailVerificationScreen } from './components/auth/AuthScreen.tsx';
import { OnboardingModal, OnboardingCompletionOptions } from './components/auth/OnboardingModal.tsx';
import { LandingPage } from './components/LandingPage.tsx';
import { LegalModals, LegalModalType } from './components/LegalModals.tsx';
import { ProUpgradeModal } from './components/ProUpgradeModal.tsx';
import { NotificationsModal } from './components/NotificationsModal.tsx';
import { OfflineIndicator } from './components/PWAInstallButton.tsx';
import {
  AppearancePreferences,
  DEFAULT_APPEARANCE_PREFERENCES,
  applyAppearanceToDocument,
  loadAppearancePreferences,
  saveAppearancePreferences,
} from './shared/appearancePreferences.ts';
import { authProvider } from './packages/auth/localSovereignAuthProvider.ts';
import {
  PublicView,
  resolvePublicViewFromPath,
  getPathForPublicView,
} from './packages/auth/publicRouteResolver.ts';
import { resolvePwaShortcutTarget } from './packages/pwa/offlinePolicy.ts';
import { CompanionPreferences, UserProfile, UserSession } from './packages/auth/types.ts';
import {
  vionEngine,
  resolveCompanionDisplayName,
  getDefaultCompanionNameForPersona,
} from './packages/vion/stateEngine.ts';
import { ProviderId } from './packages/providers/types.ts';
import {
  intelligenceClient,
  EnvironmentWeatherResponse,
} from './services/intelligenceClient.ts';
import { useFirebase } from './contexts/FirebaseContext.tsx';

const LOCATION_STORAGE_KEY = 'revion_opt_in_location';
const WEATHER_QUERY_STORAGE_KEY = 'revion_opt_in_weather_query';
const ACTIVE_SECTION_STORAGE_KEY = 'ravion_active_section';
const LEGACY_ACTIVE_SECTION_STORAGE_KEY = 'revion_active_section';

function resolveInitialNavSection(): NavSectionKey {
  if (typeof window === 'undefined') return 'home';
  try {
    const params = new URLSearchParams(window.location.search);
    const paramSection = params.get('section') || params.get('tab');
    if (paramSection) {
      return normalizeNavSection(paramSection, 'home');
    }
    const hashSection = window.location.hash.replace(/^#/, '');
    if (hashSection) {
      return normalizeNavSection(hashSection, 'home');
    }
    const pathSegment = window.location.pathname.replace(/^\/+|\/+$/g, '').toLowerCase();
    if (pathSegment && pathSegment !== 'login' && pathSegment !== 'signup') {
      return normalizeNavSection(pathSegment, 'home');
    }
    const saved =
      localStorage.getItem(ACTIVE_SECTION_STORAGE_KEY) ||
      localStorage.getItem(LEGACY_ACTIVE_SECTION_STORAGE_KEY);
    if (saved) {
      const normalized = normalizeNavSection(saved, 'home');
      if (saved.trim().toLowerCase() === 'voice') {
        localStorage.setItem(ACTIVE_SECTION_STORAGE_KEY, normalized);
      }
      return normalized;
    }
  } catch {
    // Ignore storage/URL access errors
  }
  return 'home';
}

function resolveInitialSettingsTab(): SettingsTabKey {
  if (typeof window === 'undefined') return 'overview';
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = (
      params.get('section') ||
      params.get('tab') ||
      window.location.hash.replace(/^#/, '') ||
      window.location.pathname.replace(/^\/+|\/+$/g, '') ||
      ''
    )
      .trim()
      .toLowerCase();
    if (raw === 'appearance') return 'appearance';
    if (raw === 'about') return 'about';
  } catch {
    // Ignore URL errors
  }
  return 'overview';
}

export default function App() {
  const [isBooting, setIsBooting] = useState<boolean>(true);
  const [activeSection, setActiveSection] = useState<NavSectionKey>(() => resolveInitialNavSection());
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTabKey>(() =>
    resolveInitialSettingsTab()
  );
  const [pendingChatPrompt, setPendingChatPrompt] = useState<string | undefined>(undefined);
  const [activeProduct, setActiveProduct] = useState<string>('home');
  const [isMemoryModalOpen, setIsMemoryModalOpen] = useState<boolean>(false);
  const [isWorkspaceModalOpen, setIsWorkspaceModalOpen] = useState<boolean>(false);
  const [isHologramModalOpen, setIsHologramModalOpen] = useState<boolean>(false);
  const [isMediaModalOpen, setIsMediaModalOpen] = useState<boolean>(false);
  const [isNotesModalOpen, setIsNotesModalOpen] = useState<boolean>(false);
  const [defaultExpandBriefing, setDefaultExpandBriefing] = useState<boolean>(false);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState<boolean>(false);
  const shortcutHandledRef = useRef<boolean>(false);

  // Opt-in location & live Open-Meteo ambient weather synced between TopNavigation, WorldTime & Live Location card
  const [locationLabel, setLocationLabel] = useState<string | null>(() => {
    try {
      return localStorage.getItem(LOCATION_STORAGE_KEY) || null;
    } catch {
      return null;
    }
  });
  const locationLabelRef = useRef<string | null>(locationLabel);
  locationLabelRef.current = locationLabel;
  const [weatherData, setWeatherData] = useState<EnvironmentWeatherResponse | null>(null);
  const [locationEditorTrigger, setLocationEditorTrigger] = useState<number>(0);

  // Sovereign Authentication, Public Landing & Companion Personalization State
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [isSessionChecked, setIsSessionChecked] = useState<boolean>(false);
  const [publicView, setPublicView] = useState<PublicView>(() =>
    typeof window !== 'undefined'
      ? resolvePublicViewFromPath(window.location.pathname)
      : 'landing'
  );
  const wasAuthenticatedRef = useRef<boolean>(false);
  const [activeLegalModal, setActiveLegalModal] = useState<LegalModalType>(null);
  const [isProModalOpen, setIsProModalOpen] = useState<boolean>(false);
  const [isNotificationsModalOpen, setIsNotificationsModalOpen] = useState<boolean>(false);
  const [isProActive, setIsProActive] = useState<boolean>(false);
  const [isOnboardingModalOpen, setIsOnboardingModalOpen] = useState<boolean>(false);
  const [isOnboardingSettingsMode, setIsOnboardingSettingsMode] = useState<boolean>(false);
  const [appearancePreferences, setAppearancePreferences] = useState<AppearancePreferences>(
    DEFAULT_APPEARANCE_PREFERENCES
  );

  const navigatePublicView = useCallback(
    (nextView: PublicView, options?: { replace?: boolean }) => {
      setPublicView(nextView);
      if (typeof window !== 'undefined' && window.history) {
        const targetPath = getPathForPublicView(nextView);
        try {
          if (window.location.pathname !== targetPath) {
            if (options?.replace) {
              window.history.replaceState(null, '', targetPath);
            } else {
              window.history.pushState(null, '', targetPath);
            }
          }
        } catch {
          // Ignore History API restrictions in sandboxed preview iframes
        }
      }
    },
    []
  );

  // Local-First Provider State
  const [selectedProvider, setSelectedProvider] = useState<ProviderId>('mock_simulated');
  const [localStatus, setLocalStatus] = useState<string>('LOCAL_RUNTIME_UNAVAILABLE');
  const [geminiConfigured, setGeminiConfigured] = useState<boolean>(false);
  const [storagePersistence, setStoragePersistence] = useState<string>('SQLITE_DURABLE');

  // Google Maps Platform Demo Key Quota Banner State (top-level so child unmounts never erase it)
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState<boolean>(false);
  const {
    authReady: firebaseAuthReady,
    firebaseUser,
    pendingVerificationUser,
    cloudProfile,
    signOutFirebase,
    syncPreferences,
    quotaErrorUrl,
  } = useFirebase();

  useEffect(() => {
    const handleQuotaExceeded = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuotaExceeded);
    return () => {
      window.removeEventListener('gmp-quota-exceeded', handleQuotaExceeded);
    };
  }, []);

  // Route PWA quick-action manifest shortcuts (?shortcut=chat|briefing|notes|media) once signed in
  useEffect(() => {
    if (!currentUser || shortcutHandledRef.current || typeof window === 'undefined') return;
    const target = resolvePwaShortcutTarget(window.location.search);
    if (!target) return;
    shortcutHandledRef.current = true;

    if (target === 'chat') {
      setActiveSection('chat');
    } else if (target === 'briefing') {
      setActiveSection('home');
      setDefaultExpandBriefing(true);
    } else if (target === 'notes') {
      setActiveSection('home');
      setIsNotesModalOpen(true);
    } else if (target === 'media') {
      setActiveSection('home');
      setIsMediaModalOpen(true);
    }

    try {
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.delete('shortcut');
      window.history.replaceState(null, '', `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`);
    } catch {
      // Ignore History API restrictions in sandboxed preview iframes
    }
  }, [currentUser]);

  // Load and apply per-user theme accent & UI density preferences
  useEffect(() => {
    const loaded = loadAppearancePreferences(currentUser?.id);
    setAppearancePreferences(loaded);
    applyAppearanceToDocument(loaded);
  }, [currentUser?.id]);

  const handleUpdateAppearancePreferences = useCallback(
    (next: AppearancePreferences) => {
      const saved = saveAppearancePreferences(currentUser?.id, next);
      setAppearancePreferences(saved);
      void syncPreferences({
        themeAccent: saved.accent,
        uiDensity: saved.density,
      });
    },
    [currentUser?.id, syncPreferences]
  );

  useEffect(() => {
    const handlePopState = () => {
      if (!authProvider.getCurrentUser()) {
        setPublicView(resolvePublicViewFromPath(window.location.pathname));
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  useEffect(() => {
    let mounted = true;

    // Always verify session against the backend before showing the authenticated dashboard shell
    // so stale client state after unpublish/republish never forces a signed-in dashboard view.
    authProvider
      .verifyBackendSession()
      .then((verifiedSession) => {
        if (!mounted) return;
        if (verifiedSession) {
          wasAuthenticatedRef.current = true;
          setCurrentUser(verifiedSession.user);
          if (verifiedSession.user.companionPreferences) {
            vionEngine.setPersona(verifiedSession.user.companionPreferences.persona);
            vionEngine.setCompanionName(verifiedSession.user.companionPreferences.companionName);
          }
          if (!verifiedSession.user.hasCompletedOnboarding) {
            setIsOnboardingSettingsMode(false);
            setIsOnboardingModalOpen(true);
          }
        } else {
          wasAuthenticatedRef.current = false;
          setCurrentUser(null);
          setIsOnboardingModalOpen(false);
          setIsProActive(false);
        }
      })
      .finally(() => {
        if (mounted) {
          setIsSessionChecked(true);
        }
      });

    const unsubscribeAuth = authProvider.onAuthStateChanged((session: UserSession | null) => {
      if (!mounted) return;
      if (session) {
        wasAuthenticatedRef.current = true;
        setCurrentUser(session.user);
        if (session.user.companionPreferences) {
          vionEngine.setPersona(session.user.companionPreferences.persona);
          vionEngine.setCompanionName(session.user.companionPreferences.companionName);
        }
      } else {
        const hadActiveSession = wasAuthenticatedRef.current;
        wasAuthenticatedRef.current = false;
        setCurrentUser(null);
        setIsOnboardingModalOpen(false);
        setIsProActive(false);
        setWeatherData(null);
        // When an active session expires (401) or signs out, reset cleanly to the public landing page
        if (hadActiveSession) {
          setActiveSection('home');
          navigatePublicView('landing', { replace: true });
        }
      }
    });

    intelligenceClient.checkHealth().then((health) => {
      if (!mounted) return;
      const status = health.localRuntime?.status || 'LOCAL_RUNTIME_UNAVAILABLE';
      setLocalStatus(status);
      if (health.auth?.persistence) {
        setStoragePersistence(health.auth.persistence);
      }
      const isGeminiReady =
        health.providers?.gemini?.status === 'CONFIGURED' ||
        health.providers?.gemini?.status === 'CONNECTED' ||
        health.providers?.gemini?.verificationState === 'VERIFIED' ||
        health.providers?.gemini?.verificationState === 'KEY_PRESENT_UNVERIFIED';
      setGeminiConfigured(Boolean(isGeminiReady));

      if (health.localRuntime?.isAvailable) {
        setSelectedProvider('ollama');
      } else if (isGeminiReady) {
        setSelectedProvider('gemini');
      } else {
        setSelectedProvider('mock_simulated');
      }
    });

    return () => {
      mounted = false;
      unsubscribeAuth();
    };
  }, [navigatePublicView]);

  // Hydrate persisted Firestore user profile, settings, location & active persona across Cloud Run instances
  useEffect(() => {
    if (!cloudProfile || !currentUser || cloudProfile.uid !== currentUser.id) return;

    const mergedPersona = cloudProfile.persona === 'female' ? 'female' : 'male';
    const mergedCompanionName =
      cloudProfile.companionName || getDefaultCompanionNameForPersona(mergedPersona);

    vionEngine.setPersona(mergedPersona);
    vionEngine.setCompanionName(mergedCompanionName);

    setCurrentUser((prev) => {
      if (!prev || prev.id !== cloudProfile.uid) return prev;
      const nextPrefs: CompanionPreferences = {
        ...prev.companionPreferences,
        persona: mergedPersona,
        companionName: mergedCompanionName,
        archetype: cloudProfile.archetype || prev.companionPreferences.archetype,
        communicationStyle:
          cloudProfile.communicationStyle || prev.companionPreferences.communicationStyle,
        reducedMotion:
          typeof cloudProfile.reducedMotion === 'boolean'
            ? cloudProfile.reducedMotion
            : prev.companionPreferences.reducedMotion,
        soundEffects:
          typeof cloudProfile.soundEffects === 'boolean'
            ? cloudProfile.soundEffects
            : prev.companionPreferences.soundEffects,
        audioFeedback:
          typeof cloudProfile.audioFeedback === 'boolean'
            ? cloudProfile.audioFeedback
            : prev.companionPreferences.audioFeedback,
      };
      const hasOnboarded =
        typeof cloudProfile.hasCompletedOnboarding === 'boolean'
          ? cloudProfile.hasCompletedOnboarding
          : prev.hasCompletedOnboarding;
      return {
        ...prev,
        username: cloudProfile.username || prev.username,
        displayName: cloudProfile.displayName || prev.displayName,
        companionPreferences: nextPrefs,
        hasCompletedOnboarding: hasOnboarded,
        onboardingCompleted: hasOnboarded,
      };
    });

    if (cloudProfile.hasCompletedOnboarding) {
      setIsOnboardingModalOpen(false);
    }

    if (cloudProfile.themeAccent || cloudProfile.uiDensity) {
      const currentLoaded = loadAppearancePreferences(currentUser.id);
      const mergedAppearance: AppearancePreferences = {
        accent: cloudProfile.themeAccent || currentLoaded.accent,
        density: cloudProfile.uiDensity || currentLoaded.density,
      };
      const savedAppearance = saveAppearancePreferences(currentUser.id, mergedAppearance);
      setAppearancePreferences(savedAppearance);
    }

    if (cloudProfile.preferredProvider) {
      setSelectedProvider(cloudProfile.preferredProvider);
    }

    if (cloudProfile.locationLabel && !locationLabelRef.current) {
      setLocationLabel(cloudProfile.locationLabel);
      try {
        localStorage.setItem(LOCATION_STORAGE_KEY, cloudProfile.locationLabel);
      } catch {
        // Ignore storage errors
      }
    }
  }, [cloudProfile, currentUser?.id]);

  // Re-verify active session when returning to the tab so a server republish/restart resets cleanly
  useEffect(() => {
    if (!currentUser) return;
    const revalidateOnReturn = () => {
      if (document.visibilityState === 'visible') {
        void authProvider.verifyBackendSession();
      }
    };
    const handleWindowFocus = () => {
      void authProvider.verifyBackendSession();
    };
    document.addEventListener('visibilitychange', revalidateOnReturn);
    window.addEventListener('focus', handleWindowFocus);
    return () => {
      document.removeEventListener('visibilitychange', revalidateOnReturn);
      window.removeEventListener('focus', handleWindowFocus);
    };
  }, [currentUser]);

  useEffect(() => {
    if (!currentUser) {
      setIsProActive(false);
      return;
    }
    let active = true;
    intelligenceClient.getBillingStatus().then((status) => {
      if (active && status) {
        setIsProActive(status.planTier === 'PRO');
      }
    });
    return () => {
      active = false;
    };
  }, [currentUser?.id]);

  // Refresh live Open-Meteo ambient weather automatically only if the user previously opted in
  useEffect(() => {
    if (!currentUser) {
      setWeatherData(null);
      return;
    }
    let active = true;
    const refreshOptInWeather = async () => {
      try {
        const rawQuery = localStorage.getItem(WEATHER_QUERY_STORAGE_KEY);
        if (rawQuery) {
          const parsed = JSON.parse(rawQuery) as { lat?: number; lon?: number; city?: string };
          if (
            (typeof parsed.lat === 'number' && typeof parsed.lon === 'number') ||
            (typeof parsed.city === 'string' && parsed.city.trim())
          ) {
            const res = await intelligenceClient.getEnvironmentWeather(parsed);
            if (active && res.data) {
              setWeatherData(res.data);
            }
            return;
          }
        }
        const savedLabel = localStorage.getItem(LOCATION_STORAGE_KEY);
        if (savedLabel && savedLabel.trim()) {
          const res = await intelligenceClient.getEnvironmentWeather({ city: savedLabel.trim() });
          if (active && res.data) {
            setWeatherData(res.data);
          }
        }
      } catch {
        // Ignore storage or transient weather errors
      }
    };

    refreshOptInWeather();
    const interval = setInterval(refreshOptInWeather, 15 * 60 * 1000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [currentUser?.id]);

  const handleLocationLabelChange = (nextLabel: string | null) => {
    setLocationLabel(nextLabel);
    if (firebaseUser?.emailVerified && nextLabel) {
      void syncPreferences({ locationLabel: nextLabel });
    }
    try {
      if (nextLabel) {
        localStorage.setItem(LOCATION_STORAGE_KEY, nextLabel);
      } else {
        localStorage.removeItem(LOCATION_STORAGE_KEY);
        localStorage.removeItem(WEATHER_QUERY_STORAGE_KEY);
        setWeatherData(null);
      }
    } catch {
      // Ignore storage errors
    }
  };

  const handleWeatherDataChange = (
    nextWeather: EnvironmentWeatherResponse | null,
    query?: { lat?: number; lon?: number; city?: string }
  ) => {
    setWeatherData(nextWeather);
    try {
      if (nextWeather && query) {
        localStorage.setItem(WEATHER_QUERY_STORAGE_KEY, JSON.stringify(query));
      } else if (!nextWeather) {
        localStorage.removeItem(WEATHER_QUERY_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  };

  const handleBootComplete = () => setIsBooting(false);
  const handleReplayBoot = () => setIsBooting(true);

  const handleAuthenticated = (session: UserSession) => {
    wasAuthenticatedRef.current = true;
    setIsSessionChecked(true);
    setCurrentUser(session.user);
    if (typeof window !== 'undefined' && window.history) {
      const currentPath = window.location.pathname.toLowerCase().replace(/\/+$/, '') || '/';
      if (currentPath === '/login' || currentPath === '/signup') {
        try {
          window.history.replaceState(null, '', '/');
        } catch {
          // Ignore History API restrictions in sandboxed preview iframes
        }
      }
    }
    if (session.user.companionPreferences) {
      vionEngine.setPersona(session.user.companionPreferences.persona);
      vionEngine.setCompanionName(session.user.companionPreferences.companionName);
    }
    if (!session.user.hasCompletedOnboarding) {
      setIsOnboardingSettingsMode(false);
      setIsOnboardingModalOpen(true);
    }
  };

  const handleCompanionOnboardingComplete = async (
    prefs: CompanionPreferences,
    options?: OnboardingCompletionOptions
  ) => {
    if (!currentUser) return;
    try {
      const updatedUser = await authProvider.updateCompanionPreferences(currentUser.id, prefs);
      setCurrentUser(updatedUser);
      vionEngine.setPersona(prefs.persona);
      vionEngine.setCompanionName(prefs.companionName);
      setIsOnboardingModalOpen(false);

      if (options?.selectedProviderId === 'ollama' || options?.selectedProviderId === 'gemini') {
        setSelectedProvider(options.selectedProviderId);
        if (options.selectedProviderId === 'ollama') {
          intelligenceClient.checkHealth().then((h) => {
            setLocalStatus(h.localRuntime?.status || 'LOCAL_RUNTIME_UNAVAILABLE');
          });
        }
      }

      if (firebaseUser?.emailVerified) {
        void syncPreferences({
          persona: prefs.persona,
          companionName: prefs.companionName,
          archetype: prefs.archetype,
          communicationStyle: prefs.communicationStyle,
          reducedMotion: prefs.reducedMotion,
          soundEffects: prefs.soundEffects,
          audioFeedback: prefs.audioFeedback,
          hasCompletedOnboarding: true,
          preferredProvider:
            options?.selectedProviderId === 'ollama' || options?.selectedProviderId === 'gemini'
              ? options.selectedProviderId
              : undefined,
        });
      }

      if (options?.firstMessage) {
        handleQuickAsk(options.firstMessage);
      }
    } catch (err) {
      console.error('Failed to update companion preferences:', err);
    }
  };

  // Instant RIVO (Male) <-> RIVA (Female) persona toggle persisted to SQLite profile
  const handleQuickTogglePersona = async () => {
    const nextPersona = vionEngine.togglePersona();
    if (!currentUser) return;
    const currentPrefs = currentUser.companionPreferences;
    const currentNameUpper = (currentPrefs?.companionName || '').trim().toUpperCase();
    const shouldSyncDefaultName =
      !currentNameUpper ||
      currentNameUpper === 'VION' ||
      currentNameUpper === 'RIVO' ||
      currentNameUpper === 'RIVA';
    const nextName = shouldSyncDefaultName
      ? getDefaultCompanionNameForPersona(nextPersona)
      : currentPrefs.companionName;

    vionEngine.setCompanionName(nextName);
    if (firebaseUser?.emailVerified) {
      void syncPreferences({
        persona: nextPersona,
        companionName: nextName,
      });
    }
    try {
      const updatedUser = await authProvider.updateCompanionPreferences(currentUser.id, {
        ...currentPrefs,
        persona: nextPersona,
        companionName: nextName,
      });
      setCurrentUser(updatedUser);
    } catch {
      // Keep reactive client persona updated even if backend save fails momentarily
    }
  };

  const handleQuickAsk = (prompt: string) => {
    setActiveSection('home');
    setPendingChatPrompt(prompt);
  };

  const handleSignOut = async () => {
    wasAuthenticatedRef.current = false;
    setCurrentUser(null);
    setActiveSection('home');
    setIsOnboardingModalOpen(false);
    setIsProActive(false);
    setWeatherData(null);
    navigatePublicView('landing', { replace: true });
    await Promise.allSettled([signOutFirebase(), authProvider.logout()]);
  };

  const navigateToInlineSection = (section: NavSectionKey | string) => {
    const raw = (section || '').trim().toLowerCase();
    setIsOnboardingModalOpen(false);
    setIsProModalOpen(false);
    setIsNotificationsModalOpen(false);
    if (raw === 'appearance') {
      setSettingsInitialTab('appearance');
    } else if (raw === 'about') {
      setSettingsInitialTab('about');
    } else if (raw === 'local_runtime') {
      setSettingsInitialTab('local_runtime');
    } else if (raw === 'settings') {
      setSettingsInitialTab('overview');
    }
    setActiveSection((prev) => {
      const next = normalizeNavSection(section, prev);
      try {
        localStorage.setItem(ACTIVE_SECTION_STORAGE_KEY, next);
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  // Redirect any legacy /voice, #voice, or ?section=voice deep link cleanly once authenticated
  useEffect(() => {
    if (!currentUser || typeof window === 'undefined') return;
    const rawPath = window.location.pathname.replace(/^\/+|\/+$/g, '').toLowerCase();
    const rawHash = window.location.hash.replace(/^#/, '').toLowerCase();
    const params = new URLSearchParams(window.location.search);
    const paramSection = (params.get('section') || params.get('tab') || '').toLowerCase();
    const isLegacyVoiceLink =
      rawPath === 'voice' ||
      rawPath === 'voice-control' ||
      rawPath === 'voice-portal' ||
      rawHash === 'voice' ||
      paramSection === 'voice';
    if (isLegacyVoiceLink) {
      setActiveSection((prev) => (prev === 'chat' ? 'chat' : 'home'));
      try {
        window.history.replaceState(null, '', '/');
      } catch {
        // Ignore History API restrictions
      }
    }
  }, [currentUser]);

  const activeNavSection: NavSectionKey = activeSection;

  const activePersona = currentUser?.companionPreferences?.persona || vionEngine.getPersona();
  const activeCompanionName = resolveCompanionDisplayName(
    activePersona,
    currentUser?.companionPreferences?.companionName
  );

  return (
    <div
      className={`min-h-screen revion-obsidian-bg text-slate-100 flex flex-col font-sans overflow-x-hidden ${
        currentUser ? 'lg:h-screen lg:overflow-hidden' : ''
      }`}
    >
      {/* Google Maps Platform Quota Notice (Non-intrusive Sticky Top Bar) */}
      {mapsQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      {/* Firebase Firestore Daily Quota Notice */}
      {quotaErrorUrl && (
        <div className="bg-amber-950/90 border-b border-amber-400/40 text-amber-100 px-4 py-2 text-xs text-center sticky top-0 z-50">
          <span>
            Firestore daily quota exceeded (resets midnight Pacific). View details or upgrade in{' '}
            <a
              href={quotaErrorUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-200 hover:text-white"
            >
              Firebase Console
            </a>
            .
          </span>
        </div>
      )}

      {/* 1. Cinematic Startup Experience */}
      {isBooting && (
        <BootSequence
          onComplete={handleBootComplete}
          onSkip={handleBootComplete}
        />
      )}

      {/* 2. Public Landing Page, Mandatory Email Verification Gate, Auth Screen, or Authenticated Dashboard Shell */}
      {!isBooting && (
        !currentUser ? (
          !isSessionChecked || !firebaseAuthReady ? (
            <div className="min-h-screen flex items-center justify-center text-xs font-mono text-cyan-300">
              Initializing RAVION...
            </div>
          ) : pendingVerificationUser ? (
            <EmailVerificationScreen
              email={pendingVerificationUser.email || 'your email address'}
              onVerified={handleAuthenticated}
              onSignOut={handleSignOut}
              onBackToLanding={() => {
                void handleSignOut();
              }}
            />
          ) : publicView === 'landing' ? (
            <LandingPage
              onLaunchFree={() => navigatePublicView('signup')}
              onSignIn={() => navigatePublicView('login')}
              onOpenProModal={() => setIsProModalOpen(true)}
              onOpenLegal={(doc) => setActiveLegalModal(doc)}
              forceReducedMotion={Boolean(appearancePreferences.forceReducedMotion)}
              webglFallbackEnabled={Boolean(appearancePreferences.webglFallbackEnabled)}
            />
          ) : (
            <AuthScreen
              onAuthenticated={handleAuthenticated}
              initialMode={publicView === 'signup' ? 'signup' : 'login'}
              onBackToLanding={() => navigatePublicView('landing')}
            />
          )
        ) : (
          <>
          {/* 3. Flagship Full-Viewport Shell: Vertical Glass Left Rail + Top Greeting Header + Inline Workspace Canvas */}
          <div className="flex-1 w-full max-w-[1720px] mx-auto p-2.5 sm:p-3.5 flex gap-3.5 min-h-0 overflow-hidden">
            <LeftNavigationRail
              activeSection={activeNavSection}
              onSelectHome={() => navigateToInlineSection('home')}
              onOpenChat={() => navigateToInlineSection('chat')}
              onOpenAutomation={() => navigateToInlineSection('automation')}
              onOpenSettings={() => navigateToInlineSection('settings')}
              onExploreMore={() => setIsProModalOpen(true)}
              isMobileOpen={isMobileSidebarOpen}
              onCloseMobile={() => setIsMobileSidebarOpen(false)}
            />

            <div className="flex-1 flex flex-col min-w-0 min-h-0">
              <TopNavigation
                onOpenMemoryModal={() => setIsMemoryModalOpen(true)}
                onOpenWorkspaceModal={() => setIsWorkspaceModalOpen(true)}
                onOpenHologramModal={() => setIsHologramModalOpen(true)}
                onOpenCapabilityModal={() => navigateToInlineSection('chat')}
                onOpenMediaModal={() => setIsMediaModalOpen(true)}
                onOpenNotesModal={() => setIsNotesModalOpen(true)}
                onOpenAgentModal={() => navigateToInlineSection('automation')}
                onOpenLocalModal={() => navigateToInlineSection('settings')}
                onOpenChat={() => navigateToInlineSection('chat')}
                onReplayBoot={handleReplayBoot}
                selectedProvider={selectedProvider}
                onSelectProvider={setSelectedProvider}
                geminiConfigured={geminiConfigured}
                localStatus={localStatus}
                user={currentUser}
                onOpenCompanionSettings={() => {
                  setIsOnboardingSettingsMode(true);
                  setIsOnboardingModalOpen(true);
                }}
                onSignOut={handleSignOut}
                onOpenMobileMenu={() => setIsMobileSidebarOpen(true)}
                locationLabel={locationLabel}
                weatherData={weatherData}
                onRequestLocationClick={() => {
                  setActiveSection('home');
                  setLocationEditorTrigger((n) => n + 1);
                }}
                onTogglePersona={handleQuickTogglePersona}
                isProActive={isProActive}
                onOpenUpgradeModal={() => setIsProModalOpen(true)}
                onOpenNotifications={() => setIsNotificationsModalOpen(true)}
              />

              <Dashboard
                activeSection={activeSection}
                onSelectSection={navigateToInlineSection}
                settingsInitialTab={settingsInitialTab}
                defaultExpandBriefing={defaultExpandBriefing}
                onOpenMemoryModal={() => setIsMemoryModalOpen(true)}
                onOpenWorkspaceModal={() => setIsWorkspaceModalOpen(true)}
                onOpenHologramModal={() => setIsHologramModalOpen(true)}
                onOpenCapabilityModal={() => navigateToInlineSection('chat')}
                onOpenMediaModal={() => setIsMediaModalOpen(true)}
                onOpenNotesModal={() => setIsNotesModalOpen(true)}
                onOpenAgentModal={() => navigateToInlineSection('automation')}
                onOpenLocalModal={() => navigateToInlineSection('settings')}
                onOpenChat={() => navigateToInlineSection('chat')}
                onQuickAsk={handleQuickAsk}
                pendingPrompt={pendingChatPrompt}
                onPendingPromptConsumed={() => setPendingChatPrompt(undefined)}
                onLocalEndpointUpdated={() => {
                  intelligenceClient.checkHealth().then((h) => {
                    setLocalStatus(h.localRuntime?.status || 'LOCAL_RUNTIME_UNAVAILABLE');
                    if (h.localRuntime?.isAvailable) {
                      setSelectedProvider('ollama');
                    }
                  });
                }}
                selectedProvider={selectedProvider}
                onSelectProvider={setSelectedProvider}
                geminiConfigured={geminiConfigured}
                localStatus={localStatus}
                storagePersistence={storagePersistence}
                user={currentUser}
                onOpenCompanionSettings={() => {
                  setIsOnboardingSettingsMode(true);
                  setIsOnboardingModalOpen(true);
                }}
                locationLabel={locationLabel}
                onLocationLabelChange={handleLocationLabelChange}
                weatherData={weatherData}
                onWeatherDataChange={handleWeatherDataChange}
                locationEditorTrigger={locationEditorTrigger}
                onTogglePersona={handleQuickTogglePersona}
                onOpenUpgradeModal={() => setIsProModalOpen(true)}
                appearancePreferences={appearancePreferences}
                onUpdateAppearancePreferences={handleUpdateAppearancePreferences}
              />
            </div>
          </div>

          {/* 4. RIVO / RIVA Companion Onboarding & Appearance Modal */}
          <OnboardingModal
            isOpen={isOnboardingModalOpen}
            userDisplayName={currentUser?.displayName || 'Operator'}
            initialPreferences={currentUser?.companionPreferences}
            onComplete={handleCompanionOnboardingComplete}
            onCancel={
              isOnboardingSettingsMode
                ? () => setIsOnboardingModalOpen(false)
                : undefined
            }
            title={
              isOnboardingSettingsMode
                ? 'Companion Appearance & Persona (RIVO / RIVA)'
                : 'Welcome to RAVION — Choose RIVA or RIVO'
            }
            isSettingsMode={isOnboardingSettingsMode}
          />

          {/* 5. Secondary Utility Dialogs */}
          <MemoryVisualizerModal
            isOpen={isMemoryModalOpen}
            onClose={() => setIsMemoryModalOpen(false)}
          />

          <WorkspaceSelectorModal
            isOpen={isWorkspaceModalOpen}
            onClose={() => setIsWorkspaceModalOpen(false)}
            activeProduct={activeProduct}
            onSelectProduct={setActiveProduct}
            onLaunchHome={() => navigateToInlineSection('home')}
            onLaunchChat={() => navigateToInlineSection('chat')}
            onLaunchAutomations={() => navigateToInlineSection('automation')}
            onLaunchNotes={() => setIsNotesModalOpen(true)}
            onLaunchMedia={() => setIsMediaModalOpen(true)}
            onOpenHologram={() => setIsHologramModalOpen(true)}
          />

          <HologramPreviewModal
            isOpen={isHologramModalOpen}
            onClose={() => setIsHologramModalOpen(false)}
            companionName={currentUser?.companionPreferences?.companionName || 'RIVA'}
            persona={currentUser?.companionPreferences?.persona === 'male' ? 'male' : 'female'}
            forceReducedMotion={Boolean(appearancePreferences.forceReducedMotion)}
            webglFallbackEnabled={Boolean(appearancePreferences.webglFallbackEnabled)}
            onTogglePersona={() => void handleQuickTogglePersona()}
            onOpenChat={() => navigateToInlineSection('chat')}
          />

          <MediaWorkspaceModal
            isOpen={isMediaModalOpen}
            onClose={() => setIsMediaModalOpen(false)}
          />

          <NotesWorkspaceModal
            isOpen={isNotesModalOpen}
            onClose={() => setIsNotesModalOpen(false)}
            onSendToChat={(prompt) => {
              setPendingChatPrompt(prompt);
              navigateToInlineSection('chat');
            }}
          />
          </>
        )
      )}
      <ProUpgradeModal
        isOpen={isProModalOpen}
        onClose={() => setIsProModalOpen(false)}
        user={currentUser}
        onProStatusChange={(active) => setIsProActive(active)}
        onRequireSignIn={() => navigatePublicView('login')}
        source={currentUser ? 'dashboard_upgrade' : 'landing_pricing'}
      />

      <NotificationsModal
        isOpen={isNotificationsModalOpen}
        onClose={() => setIsNotificationsModalOpen(false)}
        userId={currentUser?.id}
        selectedProvider={selectedProvider}
        geminiConfigured={geminiConfigured}
        localStatus={localStatus}
        onOpenSettings={() => navigateToInlineSection('settings')}
        onOpenStudio={() => navigateToInlineSection('chat')}
        onOpenUpgrade={() => setIsProModalOpen(true)}
      />

      <LegalModals
        activeModal={activeLegalModal}
        onClose={() => setActiveLegalModal(null)}
      />

      <OfflineIndicator />
    </div>
  );
}
