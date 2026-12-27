import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { FirebaseProvider } from './contexts/FirebaseContext.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import {
  applyEditorialMoodToDocument,
  loadEditorialMood,
} from './shared/editorialMoodPalettes.ts';
import './index.css';

// Initialize saved editorial mood palette before first paint (#030712 obsidian-default fallback)
applyEditorialMoodToDocument(loadEditorialMood());

// Tier 1 Google Maps Platform Demo Key Quota Defense (global entrypoint before React render)
if (typeof window !== 'undefined') {
  (window as any).gm_authFailure = () => {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  };
  const origError = console.error;
  console.error = (...args: unknown[]) => {
    const msg = args.map((a) => String(a)).join(' ');
    const lowerMsg = msg.toLowerCase();
    if (
      lowerMsg.includes('@firebase/firestore') &&
      (lowerMsg.includes('could not reach cloud firestore') ||
        lowerMsg.includes('operate in offline mode') ||
        lowerMsg.includes("backend didn't respond") ||
        lowerMsg.includes('client is offline'))
    ) {
      console.warn(...args);
      window.dispatchEvent(new CustomEvent('ravion-firestore-offline'));
      return;
    }
    origError.apply(console, args);
    if (msg.includes('OverQuotaMapError') || msg.includes('QuotaExceededError')) {
      window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    }
  };
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <FirebaseProvider>
      <App />
    </FirebaseProvider>
  </ErrorBoundary>
);

if (
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  (window.isSecureContext || window.location.hostname === 'localhost')
) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      // Service worker registration may be restricted in sandboxed preview iframes
    });
  });
}
