/**
 * RAVION Flagship Left Vertical Navigation Rail
 *
 * Matches the flagship obsidian glass vertical sidebar:
 * - Glowing RAVION brand emblem + "INTELLIGENCE. EVOLVED." tagline at top
 * - 8 primary workspace navigation items with glowing cyan-to-purple active pill
 * - Bottom cosmic aurora mountain card ("Dream Bigger... With RAVION" + "Explore More ->")
 * - Also supports responsive slide-over drawer mode on tablet/mobile viewports
 */
import React from 'react';
import {
  Home,
  MessageSquare,
  Cpu,
  Settings,
  ArrowRight,
  X,
} from 'lucide-react';
import { RavionLogo } from './RavionLogo.tsx';

export type NavSectionKey = 'home' | 'chat' | 'automation' | 'settings';

const VALID_NAV_SECTIONS: ReadonlySet<NavSectionKey> = new Set<NavSectionKey>([
  'home',
  'chat',
  'automation',
  'settings',
]);

/**
 * Normalizes saved UI state or deep links into a valid NavSectionKey.
 * Legacy 'history' / 'files' routes redirect cleanly to 'chat',
 * 'appearance' / 'about' redirect to 'settings', and legacy 'voice'
 * redirects to 'chat' if already on Chat or 'home' otherwise.
 */
export function normalizeNavSection(
  rawSection: string | null | undefined,
  currentSection: NavSectionKey = 'home'
): NavSectionKey {
  const cleaned = (rawSection || '').trim().toLowerCase().replace(/^[/#]+/, '');
  if (!cleaned || cleaned === 'voice' || cleaned === 'voice-control' || cleaned === 'voice-portal') {
    return currentSection === 'chat' ? 'chat' : 'home';
  }
  if (
    cleaned === 'history' ||
    cleaned === 'files' ||
    cleaned === 'tools' ||
    cleaned === 'capabilities' ||
    cleaned === 'studio'
  ) {
    return 'chat';
  }
  if (cleaned === 'appearance' || cleaned === 'about') {
    return 'settings';
  }
  if (cleaned === 'automations' || cleaned === 'agents') {
    return 'automation';
  }
  if (VALID_NAV_SECTIONS.has(cleaned as NavSectionKey)) {
    return cleaned as NavSectionKey;
  }
  return currentSection === 'chat' ? 'chat' : 'home';
}

export interface LeftNavigationRailProps {
  activeSection: NavSectionKey;
  onSelectHome: () => void;
  onOpenChat: () => void;
  onOpenAutomation: () => void;
  onOpenSettings: () => void;
  onExploreMore: () => void;
  isMobileOpen?: boolean;
  onCloseMobile?: () => void;
}

interface NavItemConfig {
  key: NavSectionKey;
  label: string;
  icon: React.FC<{ className?: string }>;
  onClick: () => void;
}

export const LeftNavigationRail: React.FC<LeftNavigationRailProps> = ({
  activeSection,
  onSelectHome,
  onOpenChat,
  onOpenAutomation,
  onOpenSettings,
  onExploreMore,
  isMobileOpen = false,
  onCloseMobile,
}) => {
  const navItems: NavItemConfig[] = [
    { key: 'home', label: 'Home', icon: Home, onClick: onSelectHome },
    { key: 'chat', label: 'Chat', icon: MessageSquare, onClick: onOpenChat },
    { key: 'automation', label: 'Automations', icon: Cpu, onClick: onOpenAutomation },
    { key: 'settings', label: 'Settings', icon: Settings, onClick: onOpenSettings },
  ];

  const handleNavClick = (fn: () => void) => {
    fn();
    onCloseMobile?.();
  };

  const railContent = (
    <div className="revion-glass-card h-full overflow-hidden flex flex-col select-none">
      <div className="flex-1 flex flex-col justify-between p-4 overflow-y-auto">
      {/* Top: Brand Emblem + Primary Navigation */}
      <div className="flex flex-col">
        <div className="flex items-center justify-between lg:justify-center pt-1 pb-5">
          <button
            type="button"
            onClick={() => handleNavClick(onSelectHome)}
            className="cursor-pointer focus:outline-none"
            aria-label="RAVION Home"
          >
            <RavionLogo
              size="md"
              layout="stacked"
              showWordmark={true}
              showSubtitle={true}
            />
          </button>

          {onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              className="lg:hidden p-1.5 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
              aria-label="Close navigation menu"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Navigation Links */}
        <nav className="flex flex-col gap-1.5" aria-label="Primary RAVION navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.key;

            return (
              <button
                key={item.key}
                type="button"
                onClick={() => handleNavClick(item.onClick)}
                className={`group w-full flex items-center gap-3 px-3.5 py-2.5 rounded-full text-[13px] font-medium transition-all cursor-pointer text-left ${
                  isActive
                    ? 'revion-nav-pill-active text-white font-semibold'
                    : 'text-slate-300 hover:text-white hover:bg-white/[0.05] border border-transparent hover:border-cyan-500/20'
                }`}
                aria-current={isActive ? 'page' : undefined}
              >
                <Icon
                  className={`w-[18px] h-[18px] shrink-0 transition-colors ${
                    isActive
                      ? 'text-white drop-shadow-[0_0_8px_rgba(255,255,255,0.65)]'
                      : 'text-cyan-400/90 group-hover:text-cyan-300'
                  }`}
                />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom: Cosmic Mountain Aurora Promo Card ("Dream Bigger... With RAVION") */}
      <div className="mt-5 pt-2">
        <div className="relative rounded-[18px] overflow-hidden border border-cyan-400/35 bg-[#060C1B] shadow-[0_8px_24px_rgba(0,0,0,0.6),0_0_20px_rgba(0,229,255,0.12)] min-h-[176px] flex flex-col justify-between p-3.5 text-center">
          {/* Cosmic Sky & Mountain Vector Backdrop */}
          <svg
            viewBox="0 0 220 200"
            preserveAspectRatio="xMidYMid slice"
            className="absolute inset-0 w-full h-full pointer-events-none"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="revionAuroraSky" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#050814" />
                <stop offset="45%" stopColor="#0D1B3E" />
                <stop offset="100%" stopColor="#1E1348" />
              </linearGradient>
              <radialGradient id="revionPeakGlow" cx="50%" cy="48%" r="48%">
                <stop offset="0%" stopColor="rgba(0, 229, 255, 0.55)" />
                <stop offset="55%" stopColor="rgba(59, 130, 246, 0.22)" />
                <stop offset="100%" stopColor="rgba(3, 5, 10, 0)" />
              </radialGradient>
              <linearGradient id="revionMountainBack" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#1D4ED8" stopOpacity="0.65" />
                <stop offset="100%" stopColor="#050B18" />
              </linearGradient>
              <linearGradient id="revionMountainFront" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#0E2242" />
                <stop offset="100%" stopColor="#02050B" />
              </linearGradient>
            </defs>

            <rect width="220" height="200" fill="url(#revionAuroraSky)" />
            <circle cx="110" cy="96" r="82" fill="url(#revionPeakGlow)" />

            {/* Subtle Starfield */}
            <circle cx="28" cy="28" r="1" fill="#A5F3FC" opacity="0.8" />
            <circle cx="182" cy="34" r="1.1" fill="#C4B5FD" opacity="0.85" />
            <circle cx="52" cy="54" r="0.8" fill="#FFFFFF" opacity="0.7" />
            <circle cx="164" cy="64" r="0.9" fill="#67E8F9" opacity="0.75" />
            <circle cx="96" cy="24" r="0.8" fill="#E0F2FE" opacity="0.65" />

            {/* Glowing Geometric R Watermark Rising Above Peaks */}
            <g opacity="0.52" transform="translate(82 62) scale(0.46)">
              <path
                d="M22 18 H70 C92 18 103 30 103 48 C103 65 92 77 73 79 L62 63 H70 C80 63 86 57 86 48 C86 39 80 34 69 34 H36 L22 18 Z"
                fill="#00E5FF"
              />
              <path d="M19 46 H42 L94 108 L55 86 L19 46 Z" fill="#8B5CF6" />
            </g>

            {/* Distant Cyan-Lit Mountain Silhouette */}
            <path
              d="M0 148 L36 112 L68 134 L110 96 L148 128 L184 108 L220 142 L220 200 L0 200 Z"
              fill="url(#revionMountainBack)"
            />
            {/* Foreground Obsidian Peaks */}
            <path
              d="M0 164 L44 128 L86 154 L124 122 L166 152 L220 132 L220 200 L0 200 Z"
              fill="url(#revionMountainFront)"
            />
            <path
              d="M0 164 L44 128 L86 154 L124 122 L166 152 L220 132"
              fill="none"
              stroke="rgba(56, 189, 248, 0.35)"
              strokeWidth="1"
            />
          </svg>

          <div className="relative z-10 pt-0.5">
            <p className="text-[12px] font-display font-semibold text-white leading-snug drop-shadow-[0_2px_6px_rgba(0,0,0,0.85)]">
              Dream Bigger...
              <br />
              With <span className="text-cyan-300">RAVION</span>
            </p>
          </div>

          <div className="relative z-10 mt-auto pt-14">
            <button
              type="button"
              onClick={() => handleNavClick(onExploreMore)}
              className="w-full py-1.5 px-3 rounded-full bg-[#060D1E]/90 hover:bg-cyan-500/20 border border-cyan-400/60 hover:border-cyan-300 text-xs font-medium text-cyan-100 hover:text-white flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-[0_0_14px_rgba(0,229,255,0.22)]"
            >
              <span>Explore More</span>
              <ArrowRight className="w-3.5 h-3.5 text-cyan-300" />
            </button>
          </div>
        </div>
      </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Permanent Left Rail */}
      <aside className="hidden lg:block w-[216px] xl:w-[228px] shrink-0 h-full">
        {railContent}
      </aside>

      {/* Mobile / Tablet Slide-Over Drawer */}
      {isMobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-sm animate-fadeIn"
            onClick={onCloseMobile}
          />
          <div className="relative z-10 w-[264px] max-w-[82vw] h-full p-3">
            {railContent}
          </div>
        </div>
      )}
    </>
  );
};
