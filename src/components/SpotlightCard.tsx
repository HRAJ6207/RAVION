import React, { useCallback, useEffect, useRef } from 'react';

export interface SpotlightCardProps extends React.HTMLAttributes<HTMLElement> {
  /** Render wrapper as a semantic element without altering layout hierarchy. */
  as?: 'div' | 'article' | 'section';
  /** Enable the subtle compositor-only orbital hairline beam around the card perimeter. */
  beam?: boolean;
  /** Enable the top specular editorial hairline accent on hover/focus-within. */
  hairline?: boolean;
  children: React.ReactNode;
}

/**
 * SpotlightCard — Dark-mode pointer-reactive ambient glow card.
 *
 * Implements the Modern Web Guidance `interactive-content-reveal` pattern using
 * registered `@property` radial mask stops and CSS custom properties tinted by
 * the active RAVION mood palette (`obsidian-default` #030712, `crimson-velvet`,
 * `amber-gold`, `violet-swirl`).
 *
 * Accessibility guarantee: all underlying content remains 100% visible, legible,
 * and keyboard-reachable regardless of pointer movement or reduced-motion state.
 * Decorative glow layers are `aria-hidden` and `pointer-events-none`.
 */
export const SpotlightCard: React.FC<SpotlightCardProps> = ({
  as = 'div',
  beam = false,
  hairline = true,
  className = '',
  children,
  onPointerEnter,
  onPointerMove,
  onPointerLeave,
  ...rest
}) => {
  const containerRef = useRef<HTMLElement | null>(null);
  const rectRef = useRef<DOMRect | null>(null);

  const measureRect = useCallback(() => {
    const el = containerRef.current;
    if (el) {
      rectRef.current = el.getBoundingClientRect();
    }
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    measureRect();
    const observer = new ResizeObserver(() => {
      rectRef.current = el.getBoundingClientRect();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [measureRect]);

  const handlePointerEnter = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      measureRect();
      onPointerEnter?.(event);
    },
    [measureRect, onPointerEnter]
  );

  const handlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      const el = containerRef.current;
      if (el) {
        const rect = rectRef.current || el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          const x = Math.max(0, Math.min(100, ((event.clientX - rect.left) / rect.width) * 100));
          const y = Math.max(0, Math.min(100, ((event.clientY - rect.top) / rect.height) * 100));
          el.style.setProperty('--revion-mouse-x', `${x.toFixed(2)}%`);
          el.style.setProperty('--revion-mouse-y', `${y.toFixed(2)}%`);
        }
      }
      onPointerMove?.(event);
    },
    [onPointerMove]
  );

  const handlePointerLeave = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      rectRef.current = null;
      onPointerLeave?.(event);
    },
    [onPointerLeave]
  );

  const Tag = as;

  return (
    <Tag
      ref={containerRef as React.RefObject<never>}
      className={`revion-spotlight-card ${className}`.trim()}
      onPointerEnter={handlePointerEnter}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      {...rest}
    >
      {beam && (
        <span aria-hidden="true" className="revion-hero-beam">
          <span className="revion-hero-beam-spinner" />
        </span>
      )}
      <span aria-hidden="true" className="revion-spotlight-layer" />
      {hairline && <span aria-hidden="true" className="revion-editorial-hairline" />}
      {children}
    </Tag>
  );
};
