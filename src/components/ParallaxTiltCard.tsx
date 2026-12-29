import React, { useCallback, useEffect, useRef } from 'react';

export interface ParallaxTiltCardProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Maximum tilt rotation angle in degrees (clamped for crisp legibility). */
  maxTiltDeg?: number;
  children: React.ReactNode;
}

/**
 * ParallaxTiltCard — Subtle GPU-composited 3D depth-parallax wrapper.
 *
 * Strictly safe across mobile & accessibility environments:
 * - Only activates pointer tilt on `(hover: hover) and (pointer: fine)` viewports.
 * - Uses `transform: perspective(1000px) rotateX(...) rotateY(...) translateZ(0)`
 *   only (zero layout thrash, zero horizontal overflow).
 * - Immediately neutralizes tilt under `@media (prefers-reduced-motion: reduce)`.
 */
export const ParallaxTiltCard: React.FC<ParallaxTiltCardProps> = ({
  maxTiltDeg = 3.5,
  className = '',
  children,
  onPointerMove,
  onPointerLeave,
  ...rest
}) => {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const canTiltRef = useRef<boolean>(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => {
      canTiltRef.current = finePointer.matches && !reduced.matches;
      if (!canTiltRef.current && cardRef.current) {
        cardRef.current.style.setProperty('--revion-tilt-x', '0deg');
        cardRef.current.style.setProperty('--revion-tilt-y', '0deg');
      }
    };
    sync();
    finePointer.addEventListener?.('change', sync);
    reduced.addEventListener?.('change', sync);
    return () => {
      finePointer.removeEventListener?.('change', sync);
      reduced.removeEventListener?.('change', sync);
    };
  }, []);

  const handlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (canTiltRef.current && cardRef.current) {
        const rect = cardRef.current.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          const px = (event.clientX - rect.left) / rect.width - 0.5;
          const py = (event.clientY - rect.top) / rect.height - 0.5;
          const rotY = Math.max(-maxTiltDeg, Math.min(maxTiltDeg, px * maxTiltDeg * 2));
          const rotX = Math.max(-maxTiltDeg, Math.min(maxTiltDeg, -py * maxTiltDeg * 2));
          cardRef.current.style.setProperty('--revion-tilt-x', `${rotX.toFixed(2)}deg`);
          cardRef.current.style.setProperty('--revion-tilt-y', `${rotY.toFixed(2)}deg`);
        }
      }
      onPointerMove?.(event);
    },
    [maxTiltDeg, onPointerMove]
  );

  const handlePointerLeave = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (cardRef.current) {
        cardRef.current.style.setProperty('--revion-tilt-x', '0deg');
        cardRef.current.style.setProperty('--revion-tilt-y', '0deg');
      }
      onPointerLeave?.(event);
    },
    [onPointerLeave]
  );

  return (
    <div
      ref={cardRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      className={`revion-tilt-card min-w-0 ${className}`.trim()}
      {...rest}
    >
      {children}
    </div>
  );
};
