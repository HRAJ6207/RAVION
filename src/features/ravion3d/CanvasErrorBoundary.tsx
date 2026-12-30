import React, { Component, ErrorInfo, ReactNode } from 'react';

interface CanvasErrorBoundaryProps {
  children: ReactNode;
  fallback?: ReactNode;
  onError?: (error: Error, info: ErrorInfo) => void;
}

interface CanvasErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class CanvasErrorBoundary extends Component<
  CanvasErrorBoundaryProps,
  CanvasErrorBoundaryState
> {
  state: CanvasErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): CanvasErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'WebGL stage initialization failed.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    this.props.onError?.(error, info);
  }

  render(): ReactNode {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }
      return (
        <div
          role="status"
          aria-live="polite"
          className="w-full h-full flex flex-col items-center justify-center p-6 text-center rounded-2xl border border-white/10 bg-[#050914]/90 text-slate-200"
        >
          <p className="text-xs font-mono tracking-[0.2em] uppercase text-cyan-300">
            RAVION 3D Stage Fallback
          </p>
          <p className="mt-2 text-xs text-slate-400 max-w-sm">
            {this.state.message} Switching to static companion presentation.
          </p>
        </div>
      );
    }
    return this.props.children;
  }
}
