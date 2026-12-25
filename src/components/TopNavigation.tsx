/**
 * RAVION Flagship Top Status & Greeting Header
 *
 * Matches the flagship visual design:
 * - Dynamic time-of-day greeting ("Good Morning / Afternoon / Evening, [User]!") with sun/moon icon
 * - Rounded obsidian glass opt-in Location & Weather pill ("Location Standby" until user opts in)
 * - Isolated memoized System Status + ticking date/time pill (zero parent re-renders)
 * - Notification bell badge, user profile dropdown (RIVO/RIVA persona toggle, provider routing, sign out),
 *   PWA Install trigger, fullscreen toggle, and mobile sidebar trigger.
 */
import React, { useState, useEffect, useRef } from 'react';
import { VionPersona } from '../packages/vion/types.ts';
import { vionEngine, resolveCompanionDisplayName } from '../packages/vion/stateEngine.ts';
import { ProviderId } from '../packages/providers/types.ts';
import { getLocalTimeGreeting } from '../packages/core-runtime/timeGreeting.ts';
import {
  Sun,
  Moon,
  Sunrise,
  MapPin,
  CloudOff,
  Cloud,
  CloudSun,
  CloudRain,
  CloudSnow,
  CloudLightning,
  Bell,
  User,
  LogOut,
  Sliders,
  RotateCcw,
  Cpu,
  Bot,
  Sparkles,
  Database,
  HardDrive,
  MessageSquare,
  Menu,
  Maximize2,
  Minimize2,
  Radio,
  Crown,
  StickyNote,
} from 'lucide-react';
import { UserProfile } from '../packages/auth/types.ts';
import { EnvironmentWeatherResponse } from '../services/intelligenceClient.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';
import { LiveHeaderStatusPill } from './DashboardClockCards.tsx';
import { useFirebase } from '../contexts/FirebaseContext.tsx';

export interface TopNavigationProps {
  activeView?: string;
  onSelectView?: (view: string) => void;
  onOpenMemoryModal: () => void;
  onOpenWorkspaceModal: () => void;
  onOpenHologramModal: () => void;
  onOpenCapabilityModal: () => void;
  onOpenMediaModal: () => void;
  onOpenNotesModal?: () => void;
  onOpenAgentModal?: () => void;
  onOpenLocalModal?: () => void;
  onOpenChat?: () => void;
  onReplayBoot: () => void;
  selectedProvider: ProviderId;
  onSelectProvider: (id: ProviderId) => void;
  geminiConfigured: boolean;
  localStatus?: string;
  user?: UserProfile | null;
  onOpenCompanionSettings?: () => void;
  onSignOut?: () => void;
  onOpenMobileMenu?: () => void;
  locationLabel?: string | null;
  weatherData?: EnvironmentWeatherResponse | null;
  onRequestLocationClick?: () => void;
  onTogglePersona?: () => void;
  isProActive?: boolean;
  onOpenUpgradeModal?: () => void;
  onOpenNotifications?: () => void;
}

export const TopNavigation: React.FC<TopNavigationProps> = ({
  onOpenMemoryModal,
  onOpenWorkspaceModal,
  onOpenCapabilityModal,
  onOpenMediaModal,
  onOpenNotesModal,
  onOpenAgentModal,
  onOpenLocalModal,
  onOpenChat,
  onReplayBoot,
  selectedProvider,
  onSelectProvider,
  geminiConfigured,
  localStatus = 'LOCAL_RUNTIME_UNAVAILABLE',
  user,
  onOpenCompanionSettings,
  onSignOut,
  onOpenMobileMenu,
  locationLabel,
  weatherData = null,
  onRequestLocationClick,
  onTogglePersona,
  isProActive = false,
  onOpenUpgradeModal,
  onOpenNotifications,
}) => {
  const [persona, setPersona] = useState<VionPersona>(
    user?.companionPreferences?.persona || vionEngine.getPersona()
  );
  const [isUserMenuOpen, setIsUserMenuOpen] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const menuContainerRef = useRef<HTMLDivElement | null>(null);
  const {
    firebaseUser,
    savedPlaces,
    syncedNotes,
    isSigningIn: isFirebaseSigningIn,
    authError: firebaseAuthError,
    signInWithGoogle,
    signOutFirebase,
  } = useFirebase();

  useEffect(() => {
    if (user?.companionPreferences?.persona) {
      setPersona(user.companionPreferences.persona);
    }
    const unsub = vionEngine.subscribe((_state, _meta, nextPersona) => {
      setPersona(nextPersona);
    });
    return unsub;
  }, [user?.companionPreferences?.persona]);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    const handleFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('fullscreenchange', handleFs);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('fullscreenchange', handleFs);
    };
  }, []);

  // Close profile dropdown on outside click or Escape
  useEffect(() => {
    if (!isUserMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setIsUserMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsUserMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isUserMenuOpen]);

  const handlePersonaToggle = () => {
    if (onTogglePersona) {
      onTogglePersona();
      return;
    }
    const next = vionEngine.togglePersona();
    setPersona(next);
  };

  const handleToggleFullscreen = () => {
    try {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    } catch {
      // Fullscreen unsupported in current iframe context
    }
  };

  const greetingText = getLocalTimeGreeting();
  const hourNow = new Date().getHours();
  const displayUserName = user?.displayName?.split(' ')[0] || user?.username || 'Operator';
  const companionName = resolveCompanionDisplayName(
    persona,
    user?.companionPreferences?.companionName
  );

  const GreetingIcon = hourNow >= 5 && hourNow < 12 ? Sunrise : hourNow >= 12 && hourNow < 19 ? Sun : Moon;

  return (
    <header className="w-full px-1 sm:px-2 pb-3 pt-0.5 flex items-center justify-between gap-3 border-b border-cyan-500/20 shrink-0 select-none">
      {/* Left: Mobile Menu Button + Dynamic Time-of-Day Greeting */}
      <div className="flex items-center gap-3 min-w-0">
        {onOpenMobileMenu && (
          <button
            type="button"
            onClick={onOpenMobileMenu}
            className="lg:hidden p-2 rounded-xl revion-header-pill text-cyan-300 hover:text-white cursor-pointer shrink-0"
            aria-label="Open navigation menu"
          >
            <Menu className="w-5 h-5" />
          </button>
        )}

        <div className="w-10 h-10 rounded-full bg-amber-500/15 border border-amber-400/35 flex items-center justify-center shrink-0 shadow-[0_0_20px_rgba(251,191,36,0.22)]">
          <GreetingIcon className="w-5 h-5 text-amber-300 drop-shadow-[0_0_8px_rgba(251,191,36,0.75)]" />
        </div>

        <div className="min-w-0">
          <h1 className="text-sm sm:text-base xl:text-[17px] font-display font-bold text-white tracking-tight truncate">
            {greetingText}, {displayUserName}!
          </h1>
          <p className="text-[11px] sm:text-xs text-slate-400 truncate">
            What would you like {companionName} to do today?
          </p>
        </div>
      </div>

      {/* Center: Opt-In Location/Weather Pill + Isolated Online Status & Live Clock Pill */}
      <div className="hidden md:flex items-center gap-2.5 min-w-0">
        <button
          type="button"
          onClick={onRequestLocationClick}
          className="revion-header-pill flex items-center gap-3 px-3.5 py-1.5 rounded-full text-xs hover:border-cyan-400/50 transition-colors cursor-pointer max-w-[310px]"
          title="Configure opt-in browser location"
        >
          <div className="flex items-center gap-2 min-w-0">
            <MapPin className="w-4 h-4 text-cyan-400 shrink-0 drop-shadow-[0_0_6px_rgba(0,229,255,0.6)]" />
            <div className="text-left leading-tight min-w-0">
              <div className="text-[9px] uppercase tracking-wider text-slate-400">
                Your Location
              </div>
              <div className="text-[11px] font-semibold text-slate-100 truncate">
                {locationLabel || 'Location Standby'}
              </div>
            </div>
          </div>

          <span className="h-5 w-[1px] bg-white/10 shrink-0" />

          <div className="hidden xl:flex items-center gap-1.5 text-left leading-tight shrink-0">
            {weatherData ? (
              <>
                {weatherData.weatherCode === 0 ? (
                  <Sun className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                ) : weatherData.weatherCode <= 2 ? (
                  <CloudSun className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                ) : weatherData.weatherCode >= 95 ? (
                  <CloudLightning className="w-3.5 h-3.5 text-violet-300 shrink-0" />
                ) : (weatherData.weatherCode >= 71 && weatherData.weatherCode <= 77) ||
                  weatherData.weatherCode === 85 ||
                  weatherData.weatherCode === 86 ? (
                  <CloudSnow className="w-3.5 h-3.5 text-cyan-200 shrink-0" />
                ) : weatherData.weatherCode >= 51 ? (
                  <CloudRain className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                ) : (
                  <Cloud className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                )}
                <div>
                  <div className="text-[11px] font-semibold text-white tabular-nums">
                    {Math.round(weatherData.temperatureC)}°C
                  </div>
                  <div className="text-[9px] text-cyan-200/80 max-w-[90px] truncate">
                    {weatherData.condition}
                  </div>
                </div>
              </>
            ) : (
              <>
                <CloudOff className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <div>
                  <div className="text-[11px] font-semibold text-slate-200">N/A</div>
                  <div className="text-[9px] text-slate-400">Opt-in</div>
                </div>
              </>
            )}
          </div>
        </button>

        <LiveHeaderStatusPill isOnline={isOnline} />
      </div>

      {/* Right: Upgrade Badge, PWA Install, Notification Bell, User Profile Menu & Fullscreen Toggle */}
      <div className="flex items-center gap-2 shrink-0">
        {onOpenUpgradeModal && (
          <button
            type="button"
            onClick={onOpenUpgradeModal}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-mono font-semibold tracking-wider uppercase whitespace-nowrap shrink-0 transition-all cursor-pointer focus:outline-none focus:ring-2 focus:ring-cyan-400 ${
              isProActive
                ? 'bg-emerald-500/15 border border-emerald-400/50 text-emerald-200 hover:bg-emerald-500/25'
                : 'bg-gradient-to-r from-cyan-500/20 via-sky-500/20 to-violet-500/25 border border-cyan-400/55 text-cyan-100 hover:text-white hover:border-cyan-300 shadow-[0_0_16px_rgba(0,229,255,0.2)]'
            }`}
            title={isProActive ? 'RAVION Pro Active' : 'Upgrade to RAVION Pro'}
          >
            <Crown className={`w-3.5 h-3.5 ${isProActive ? 'text-emerald-300' : 'text-cyan-300'}`} />
            <span>{isProActive ? 'PRO' : 'UPGRADE'}</span>
          </button>
        )}

        <PWAInstallButton />

        {onOpenNotesModal && (
          <button
            type="button"
            onClick={onOpenNotesModal}
            data-testid="topbar-notes-button"
            className="inline-flex items-center gap-1.5 px-2.5 h-9 rounded-full revion-header-pill text-xs text-slate-200 hover:text-cyan-300 hover:border-cyan-400/50 transition-colors cursor-pointer shrink-0"
            title="Open Workspace Notes"
            aria-label="Open Workspace Notes"
          >
            <StickyNote className="w-3.5 h-3.5 text-cyan-400" />
            <span className="hidden sm:inline font-medium">Notes</span>
            {syncedNotes.length > 0 && (
              <span className="text-[10px] font-mono text-cyan-300 tabular-nums">
                {syncedNotes.length}
              </span>
            )}
          </button>
        )}

        <button
          type="button"
          onClick={onOpenMediaModal}
          data-testid="topbar-media-vault-button"
          className="hidden sm:inline-flex items-center gap-1.5 px-2.5 h-9 rounded-full revion-header-pill text-xs text-slate-200 hover:text-cyan-300 hover:border-cyan-400/50 transition-colors cursor-pointer shrink-0"
          title="Open Media Vault"
          aria-label="Open Media Vault"
        >
          <HardDrive className="w-3.5 h-3.5 text-cyan-400" />
          <span className="hidden xl:inline font-medium">Vault</span>
        </button>

        <button
          type="button"
          onClick={onOpenNotifications || onOpenLocalModal}
          className="relative w-9 h-9 rounded-full revion-header-pill flex items-center justify-center text-slate-200 hover:text-cyan-300 hover:border-cyan-400/50 transition-colors cursor-pointer"
          title="System Alerts & Notifications"
          aria-label="System Status and Alerts"
        >
          <Bell className="w-4 h-4" />
          <span
            className={`absolute top-1.5 right-1.5 w-2 h-2 rounded-full ${
              (selectedProvider === 'ollama' &&
                (localStatus === 'LOCAL_MODEL_READY' || localStatus === 'LOCAL_MODEL_AVAILABLE')) ||
              (selectedProvider === 'gemini' && geminiConfigured)
                ? 'bg-emerald-400 shadow-[0_0_6px_#34d399]'
                : 'bg-amber-400 shadow-[0_0_6px_#f59e0b]'
            }`}
          />
        </button>

        {/* User Profile Dropdown */}
        <div className="relative" ref={menuContainerRef}>
          <button
            type="button"
            onClick={() => setIsUserMenuOpen((prev) => !prev)}
            className="w-9 h-9 rounded-full revion-header-pill border-cyan-400/45 flex items-center justify-center text-cyan-200 hover:text-white hover:border-cyan-300 transition-all cursor-pointer shadow-[0_0_12px_rgba(0,229,255,0.2)]"
            title={user ? `${user.displayName} (@${user.username})` : 'Profile & Companion Controls'}
            aria-label="User Profile and Controls"
            aria-expanded={isUserMenuOpen}
          >
            <User className="w-4 h-4 text-cyan-300" />
          </button>

          {isUserMenuOpen && (
            <div className="absolute right-0 mt-2.5 w-72 rounded-2xl bg-[#080D1C]/95 border border-cyan-400/35 shadow-[0_20px_50px_rgba(0,0,0,0.8),0_0_24px_rgba(0,229,255,0.12)] p-3.5 z-50 flex flex-col gap-2.5 backdrop-blur-2xl animate-fadeIn">
              {user ? (
                <div className="px-2 pb-2.5 border-b border-white/10">
                  <div className="font-bold text-xs text-white truncate">{user.displayName}</div>
                  <div className="text-[10px] font-mono text-cyan-400 truncate">@{user.username}</div>
                  <div className="text-[10px] font-mono text-violet-300 mt-1 flex items-center gap-1.5">
                    <span>Active Companion:</span>
                    <span className="font-bold text-white">{companionName}</span>
                    <span className="text-slate-400">({persona === 'male' ? 'Male' : 'Female'})</span>
                  </div>
                </div>
              ) : (
                <div className="px-2 pb-2 border-b border-white/10">
                  <div className="font-bold text-xs text-white">Local Operator</div>
                  <div className="text-[10px] font-mono text-cyan-400">{companionName} Active</div>
                </div>
              )}

              {/* Quick Companion Persona Switcher (RIVO / RIVA) */}
              <div className="px-2 py-1 flex items-center justify-between">
                <span className="text-[11px] text-slate-300">Companion Persona</span>
                <button
                  type="button"
                  onClick={handlePersonaToggle}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/5 hover:bg-cyan-500/15 border border-cyan-400/35 text-[11px] font-mono text-cyan-200 hover:text-white cursor-pointer transition-colors"
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      persona === 'male'
                        ? 'bg-cyan-400 shadow-[0_0_8px_#00e5ff]'
                        : 'bg-violet-400 shadow-[0_0_8px_#8b5cf6]'
                    }`}
                  />
                  <span>{persona === 'male' ? 'RIVO (Male)' : 'RIVA (Female)'}</span>
                </button>
              </div>

              {/* Inference Engine Selector */}
              <div className="px-2 pt-2 border-t border-white/10">
                <span className="text-[10px] font-mono text-slate-400 uppercase tracking-wider block mb-1.5">
                  Inference Engine
                </span>
                <div className="flex flex-col gap-1">
                  <button
                    type="button"
                    onClick={() => onSelectProvider('ollama')}
                    className={`flex items-center justify-between px-2.5 py-1.5 rounded-xl text-xs cursor-pointer transition-colors ${
                      selectedProvider === 'ollama'
                        ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/40 font-semibold'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-white/5'
                    }`}
                  >
                    <span className="flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                      RAVION Local
                    </span>
                    <span className="text-[9px] font-mono opacity-85">
                      {localStatus === 'LOCAL_MODEL_READY' || localStatus === 'READY' ? 'READY' : 'OFFLINE'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onSelectProvider('gemini')}
                    className={`flex items-center justify-between px-2.5 py-1.5 rounded-xl text-xs cursor-pointer transition-colors ${
                      selectedProvider === 'gemini'
                        ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/40 font-semibold'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-white/5'
                    }`}
                  >
                    <span className="flex items-center gap-1.5">
                      <span className={`w-1.5 h-1.5 rounded-full ${geminiConfigured ? 'bg-cyan-400' : 'bg-amber-400'}`} />
                      RAVION Cloud
                    </span>
                    <span className="text-[9px] font-mono opacity-85">
                      {geminiConfigured ? 'READY' : 'UNSET'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onSelectProvider('mock_simulated')}
                    className={`flex items-center justify-between px-2.5 py-1.5 rounded-xl text-xs cursor-pointer transition-colors ${
                      selectedProvider === 'mock_simulated'
                        ? 'bg-violet-500/20 text-violet-200 border border-violet-400/40 font-semibold'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-white/5'
                    }`}
                  >
                    <span className="flex items-center gap-1.5">
                      <Cpu className="w-3 h-3 text-violet-400" />
                      RAVION Demo
                    </span>
                    <span className="text-[9px] font-mono text-violet-300">OFFLINE</span>
                  </button>
                </div>
              </div>

              {/* Integrated Workspaces Quick Links */}
              <div className="px-2 pt-2 border-t border-white/10 space-y-0.5">
                <span className="text-[10px] font-mono text-slate-400 uppercase tracking-wider block mb-1">
                  Workspaces
                </span>
                {onOpenChat && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsUserMenuOpen(false);
                      onOpenChat();
                    }}
                    className="w-full px-2 py-1.5 text-xs text-left rounded-lg hover:bg-white/10 text-cyan-200 hover:text-white flex items-center gap-2 cursor-pointer"
                  >
                    <MessageSquare className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Chat &amp; Creative Tools</span>
                  </button>
                )}
                {onOpenAgentModal && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsUserMenuOpen(false);
                      onOpenAgentModal();
                    }}
                    className="w-full px-2 py-1.5 text-xs text-left rounded-lg hover:bg-white/10 text-slate-300 hover:text-white flex items-center gap-2 cursor-pointer"
                  >
                    <Bot className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Automations</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setIsUserMenuOpen(false);
                    onOpenWorkspaceModal();
                  }}
                  className="w-full px-2 py-1.5 text-xs text-left rounded-lg hover:bg-white/10 text-slate-300 hover:text-white flex items-center gap-2 cursor-pointer"
                >
                  <Radio className="w-3.5 h-3.5 text-sky-400" />
                  <span>Workspaces & Devices</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsUserMenuOpen(false);
                    onOpenMemoryModal();
                  }}
                  className="w-full px-2 py-1.5 text-xs text-left rounded-lg hover:bg-white/10 text-slate-300 hover:text-white flex items-center gap-2 cursor-pointer"
                >
                  <Database className="w-3.5 h-3.5 text-violet-400" />
                  <span>Memory Fabric</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsUserMenuOpen(false);
                    onOpenMediaModal();
                  }}
                  className="w-full px-2 py-1.5 text-xs text-left rounded-lg hover:bg-white/10 text-slate-300 hover:text-white flex items-center gap-2 cursor-pointer"
                >
                  <HardDrive className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Media & File Vault</span>
                </button>
                {onOpenNotesModal && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsUserMenuOpen(false);
                      onOpenNotesModal();
                    }}
                    className="w-full px-2 py-1.5 text-xs text-left rounded-lg hover:bg-white/10 text-slate-300 hover:text-white flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <StickyNote className="w-3.5 h-3.5 text-cyan-400" />
                      <span>Workspace Notes</span>
                    </span>
                    <span className="text-[10px] font-mono text-slate-400 tabular-nums">
                      {syncedNotes.length}
                    </span>
                  </button>
                )}
              </div>

              {/* Firebase Cloud Sync (Google Auth + Firestore Pins & Preferences) */}
              <div className="px-2 pt-2 border-t border-white/10 space-y-1.5">
                <span className="text-[10px] font-mono text-violet-300 uppercase tracking-wider flex items-center justify-between">
                  <span>Firebase Cloud Sync</span>
                  {firebaseUser && (
                    <span className="text-[9px] text-emerald-300">
                      {savedPlaces.length} pin{savedPlaces.length === 1 ? '' : 's'}
                    </span>
                  )}
                </span>
                {firebaseUser ? (
                  <div className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-400/25">
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium text-emerald-200 truncate">
                        {firebaseUser.displayName || firebaseUser.email}
                      </div>
                      <div className="text-[9px] font-mono text-slate-400 truncate">
                        Firestore Synced
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void signOutFirebase()}
                      className="text-[10px] font-mono text-slate-300 hover:text-rose-300 cursor-pointer shrink-0"
                    >
                      Disconnect
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={isFirebaseSigningIn}
                    onClick={() =>
                      void signInWithGoogle({
                        persona,
                        companionName,
                        preferredProvider:
                          selectedProvider === 'ollama' || selectedProvider === 'gemini'
                            ? selectedProvider
                            : 'mock_simulated',
                        locationLabel,
                      })
                    }
                    className="w-full px-2.5 py-1.5 text-xs font-medium text-left rounded-lg bg-gradient-to-r from-cyan-500/15 to-violet-500/15 hover:from-cyan-500/25 hover:to-violet-500/25 border border-cyan-400/35 text-cyan-100 flex items-center justify-between gap-2 cursor-pointer disabled:opacity-60"
                  >
                    <span>
                      {isFirebaseSigningIn ? 'Connecting Google...' : 'Connect Google Cloud Sync'}
                    </span>
                    <Cloud className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                  </button>
                )}
                {firebaseAuthError && (
                  <p className="text-[10px] font-mono text-amber-300 leading-snug px-1">
                    {firebaseAuthError}
                  </p>
                )}
              </div>

              {/* Companion Settings, Boot Replay & Sign Out */}
              <div className="pt-2 border-t border-white/10 space-y-0.5">
                {onOpenCompanionSettings && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsUserMenuOpen(false);
                      onOpenCompanionSettings();
                    }}
                    className="w-full px-2 py-1.5 text-xs text-left rounded-lg hover:bg-white/10 text-slate-300 hover:text-white flex items-center gap-2 cursor-pointer"
                  >
                    <Sliders className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Companion & Appearance</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setIsUserMenuOpen(false);
                    onReplayBoot();
                  }}
                  className="w-full px-2 py-1.5 text-xs text-left rounded-lg hover:bg-white/10 text-slate-300 hover:text-white flex items-center gap-2 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Replay Boot Sequence</span>
                </button>

                {onSignOut && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsUserMenuOpen(false);
                      onSignOut();
                    }}
                    className="w-full px-2 py-1.5 text-xs text-left rounded-lg hover:bg-rose-950/50 text-rose-300 hover:text-rose-200 flex items-center gap-2 cursor-pointer mt-1 border-t border-white/5 pt-2"
                  >
                    <LogOut className="w-3.5 h-3.5 text-rose-400" />
                    <span>Sign Out</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Fullscreen Control */}
        <button
          type="button"
          onClick={handleToggleFullscreen}
          className="hidden sm:flex w-9 h-9 rounded-full revion-header-pill items-center justify-center text-slate-300 hover:text-cyan-300 hover:border-cyan-400/50 transition-colors cursor-pointer"
          title={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
          aria-label={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
        >
          {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
        </button>
      </div>
    </header>
  );
};
