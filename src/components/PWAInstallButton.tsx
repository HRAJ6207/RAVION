/**
 * RAVION PWA Install Button & Offline Status Indicator
 *
 * Renders an unobtrusive install button in the top navigation when installable
 * (or on iOS Safari with an accessible Add-to-Home-Screen guide dialog),
 * plus an honest offline banner when the browser loses network connectivity.
 */
import React, { useState } from 'react';
import { Download, Share, WifiOff, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog.ts';

export const PWAInstallButton: React.FC = () => {
  const { canInstall, isIOS, isInstalled, promptInstall } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const dialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: showIOSGuide,
    onClose: () => setShowIOSGuide(false),
  });

  if (isInstalled) return null;
  if (!canInstall && !isIOS) return null;

  return (
    <>
      <button
        type="button"
        onClick={canInstall ? () => void promptInstall() : () => setShowIOSGuide(true)}
        className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-cyan-950/70 hover:bg-cyan-900/70 border border-cyan-500/40 text-cyan-200 hover:text-white text-[11px] font-mono font-semibold transition-colors cursor-pointer"
        title="Install RAVION as a desktop/mobile app"
        aria-label="Install RAVION app"
      >
        {canInstall ? <Download className="w-3.5 h-3.5" /> : <Share className="w-3.5 h-3.5" />}
        <span className="hidden sm:inline">Install App</span>
      </button>

      {showIOSGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-label="Install RAVION on iOS"
        >
          <div
            ref={dialogRef}
            tabIndex={-1}
            className="w-full max-w-sm rounded-2xl bg-[#070B14] border border-cyan-500/40 p-5 text-slate-100 shadow-2xl outline-none"
          >
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-bold text-white">Install RAVION</h3>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                aria-label="Close install instructions"
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed mb-4">
              Tap the <strong className="text-cyan-300">Share</strong> button in Safari and select{' '}
              <strong className="text-cyan-300">Add to Home Screen</strong> to launch RAVION in
              standalone mode.
            </p>
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="w-full py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-xs font-semibold text-white transition-colors"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const { isOnline } = usePWAInstall();
  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="offline-banner"
      className="fixed bottom-3 left-3 right-3 sm:left-4 sm:right-auto sm:max-w-md z-50 flex items-center gap-2.5 px-3 py-2 rounded-xl bg-[#1a1305]/95 border border-amber-400/45 text-amber-100 text-[11px] sm:text-xs shadow-2xl backdrop-blur-md pointer-events-none"
    >
      <WifiOff className="w-3.5 h-3.5 text-amber-400 shrink-0" />
      <span className="leading-snug">
        <strong className="font-semibold text-amber-200">Offline mode</strong> — reading cached
        Notes &amp; Daily Briefing. Media, checkout, and workflows paused.
      </span>
    </div>
  );
};
