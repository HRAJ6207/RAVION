/**
 * RAVION Public Route Resolver
 *
 * Ensures every unauthenticated visitor lands on the public RAVION landing page
 * by default on `/` and any non-auth route, across every hostname (`ravion.ai.studio`,
 * `*.ai.studio`, `*.run.app`, `localhost`, custom domains) and publish state
 * (zero accounts / first-run setup OR existing accounts).
 *
 * The Sign-In / Sign-Up / Master setup view is only entered when the user explicitly
 * requests it (clicking "Sign In" or "Launch RAVION Free") or navigates directly to
 * `/login` or `/signup`.
 */

export type PublicView = 'landing' | 'login' | 'signup';

export function normalizePublicPath(pathname: string | undefined | null): string {
  const raw = (pathname || '/').split(/[?#]/)[0].trim().toLowerCase();
  const collapsed = raw.replace(/\/+$/, '');
  return collapsed || '/';
}

/**
 * Resolves the initial unauthenticated view purely from the URL pathname.
 * Only explicit `/login` and `/signup` routes enter the auth view automatically;
 * `/` and all other non-auth routes always resolve to `'landing'`.
 */
export function resolvePublicViewFromPath(pathname: string | undefined | null): PublicView {
  const normalized = normalizePublicPath(pathname);
  if (normalized === '/login') {
    return 'login';
  }
  if (normalized === '/signup') {
    return 'signup';
  }
  return 'landing';
}

export function getPathForPublicView(view: PublicView): string {
  if (view === 'login') return '/login';
  if (view === 'signup') return '/signup';
  return '/';
}

export interface UnauthenticatedViewContext {
  pathname: string;
  explicitView?: PublicView | null;
  setupRequired?: boolean;
  hostname?: string;
}

/**
 * Deterministic view resolver when `!currentUser`.
 * Neither `setupRequired` (0 accounts after republish) nor `hostname`
 * (`ravion.ai.studio`, `*.run.app`, etc.) can bypass the public landing page.
 */
export function resolveUnauthenticatedView(context: UnauthenticatedViewContext): PublicView {
  if (context.explicitView === 'login' || context.explicitView === 'signup') {
    return context.explicitView;
  }
  if (context.explicitView === 'landing') {
    return 'landing';
  }
  return resolvePublicViewFromPath(context.pathname);
}
