/**
 * RAVION Workspace & Product Ecosystem Selector Modal
 *
 * Demonstrates the "ONE BRAIN. MANY PRODUCTS." philosophy:
 * - Wires real quick-launch actions for active workspace surfaces (Home, Chat, Automations, Notes, Media Vault, HUD Prototype).
 * - Explicitly tags unbuilt future horizons (Developer, Business, Cloud, Vision, Robotics, API & SDK) as PLANNED / CONCEPT SPEC.
 */
import React from 'react';
import {
  Layers,
  Home,
  Code2,
  Briefcase,
  Smartphone,
  Cloud,
  Eye,
  Bot,
  Terminal,
  X,
  ExternalLink,
  MessageSquare,
  Zap,
  StickyNote,
  Film,
  Sparkles,
} from 'lucide-react';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog.ts';

interface WorkspaceSelectorModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeProduct: string;
  onSelectProduct: (product: string) => void;
  onLaunchHome?: () => void;
  onLaunchChat?: () => void;
  onLaunchAutomations?: () => void;
  onLaunchNotes?: () => void;
  onLaunchMedia?: () => void;
  onOpenHologram?: () => void;
}

export const WorkspaceSelectorModal: React.FC<WorkspaceSelectorModalProps> = ({
  isOpen,
  onClose,
  activeProduct,
  onSelectProduct,
  onLaunchHome,
  onLaunchChat,
  onLaunchAutomations,
  onLaunchNotes,
  onLaunchMedia,
  onOpenHologram,
}) => {
  const dialogRef = useAccessibleDialog<HTMLDivElement>({ isOpen, onClose });

  if (!isOpen) return null;

  const products = [
    {
      id: 'home',
      name: 'RAVION Home',
      tagline: 'Ambient Personal Intelligence Companion',
      description: 'Smart ambient presence, daily scheduling, personal health, and empathetic conversational companion powered by RIVO & RIVA.',
      icon: <Home className="w-5 h-5 text-cyan-400" />,
      status: 'ACTIVE WORKSPACE',
      isLive: true,
      actionLabel: 'Open Home Dashboard',
      onLaunch: () => {
        onSelectProduct('home');
        onLaunchHome?.();
        onClose();
      },
    },
    {
      id: 'mobile',
      name: 'RAVION Mobile',
      tagline: 'Ubiquitous Pocket Intelligence Companion',
      description: 'Responsive mobile workspace with live voice, contextual memory caching, location-aware reasoning, and tactile companion HUD preview.',
      icon: <Smartphone className="w-5 h-5 text-purple-400" />,
      status: 'PROTOTYPE HUD INCLUDED',
      isLive: true,
      actionLabel: 'Preview Companion HUD',
      onLaunch: () => {
        onSelectProduct('mobile');
        if (onOpenHologram) {
          onClose();
          onOpenHologram();
        } else {
          onClose();
        }
      },
    },
    {
      id: 'developer',
      name: 'RAVION Developer',
      tagline: 'Autonomous Engineering & Code Intelligence',
      description: 'Deep codebase comprehension, automated refactoring pipelines, terminal agent execution, and real-time pull request review.',
      icon: <Code2 className="w-5 h-5 text-blue-400" />,
      status: 'PLANNED',
      isLive: false,
    },
    {
      id: 'business',
      name: 'RAVION Business',
      tagline: 'Enterprise Process & Governed Workflows',
      description: 'Multi-tenant RBAC, enterprise document search, compliance audit vaults, and departmental capability automation.',
      icon: <Briefcase className="w-5 h-5 text-violet-400" />,
      status: 'PLANNED',
      isLive: false,
    },
    {
      id: 'cloud',
      name: 'RAVION Cloud',
      tagline: 'Distributed Frontier Model Orchestrator',
      description: 'Scalable multi-provider routing, load-balanced GPU inference clusters, and distributed vector index synchronization.',
      icon: <Cloud className="w-5 h-5 text-sky-400" />,
      status: 'PLANNED',
      isLive: false,
    },
    {
      id: 'vision',
      name: 'RAVION Vision',
      tagline: 'Spatial & Multimodal Visual Perception',
      description: 'Real-time camera frame parsing, 3D geometric scene synthesis, document visual OCR, and spatial telemetry tracking.',
      icon: <Eye className="w-5 h-5 text-emerald-400" />,
      status: 'CONCEPT SPEC',
      isLive: false,
    },
    {
      id: 'robotics',
      name: 'RAVION Robotics',
      tagline: 'Sensorimotor Control & Physical Embodiment',
      description: 'Physical actuator command interfaces, spatial path planning, ROS2 bridge contracts, and safety hardware interlocks.',
      icon: <Bot className="w-5 h-5 text-amber-400" />,
      status: 'CONCEPT SPEC',
      isLive: false,
    },
    {
      id: 'api',
      name: 'RAVION API & SDK',
      tagline: 'Developer Gateway & Capability SDK',
      description: 'Typed SDKs for TypeScript, Python, and Rust. Webhook event bus, custom capability packaging, and fine-tuning pipelines.',
      icon: <Terminal className="w-5 h-5 text-rose-400" />,
      status: 'CONCEPT SPEC',
      isLive: false,
    },
  ];

  const quickActions = [
    {
      id: 'qa_home',
      label: 'Home',
      icon: <Home className="w-3.5 h-3.5 text-cyan-300" />,
      onClick: () => {
        onSelectProduct('home');
        onLaunchHome?.();
        onClose();
      },
      enabled: Boolean(onLaunchHome),
    },
    {
      id: 'qa_chat',
      label: 'Live Chat',
      icon: <MessageSquare className="w-3.5 h-3.5 text-blue-300" />,
      onClick: () => {
        onLaunchChat?.();
        onClose();
      },
      enabled: Boolean(onLaunchChat),
    },
    {
      id: 'qa_automations',
      label: 'Automations',
      icon: <Zap className="w-3.5 h-3.5 text-amber-300" />,
      onClick: () => {
        onLaunchAutomations?.();
        onClose();
      },
      enabled: Boolean(onLaunchAutomations),
    },
    {
      id: 'qa_notes',
      label: 'Notes',
      icon: <StickyNote className="w-3.5 h-3.5 text-emerald-300" />,
      onClick: () => {
        onClose();
        onLaunchNotes?.();
      },
      enabled: Boolean(onLaunchNotes),
    },
    {
      id: 'qa_media',
      label: 'Media Vault',
      icon: <Film className="w-3.5 h-3.5 text-violet-300" />,
      onClick: () => {
        onClose();
        onLaunchMedia?.();
      },
      enabled: Boolean(onLaunchMedia),
    },
    {
      id: 'qa_hologram',
      label: 'HUD Preview',
      icon: <Sparkles className="w-3.5 h-3.5 text-purple-300" />,
      onClick: () => {
        onClose();
        onOpenHologram?.();
      },
      enabled: Boolean(onOpenHologram),
    },
  ].filter((a) => a.enabled);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-black/80 backdrop-blur-xl animate-fade-in select-none"
      role="dialog"
      aria-modal="true"
      aria-label="RAVION Product Ecosystem"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="w-full max-w-4xl max-h-[85vh] rounded-2xl glass-panel-highlight border border-white/10 flex flex-col overflow-hidden shadow-2xl outline-none"
      >
        {/* Header */}
        <div className="p-5 border-b border-white/10 flex items-center justify-between bg-black/40">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-cyan-950/60 border border-cyan-500/30">
              <Layers className="w-5 h-5 text-cyan-400" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg font-bold text-white tracking-wide">
                  RAVION Product Ecosystem
                </h2>
                <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-cyan-950/50 text-cyan-300 border border-cyan-500/30">
                  ONE BRAIN · MANY PRODUCTS
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Quick-launch active workspace surfaces below. Future horizons are explicitly marked as planned or concept specifications.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Product Ecosystem"
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-white/10 transition-all cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Active Workspace Quick-Launch Strip */}
        {quickActions.length > 0 && (
          <div className="px-5 py-3 border-b border-white/5 bg-black/30 flex flex-wrap items-center gap-2">
            <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400 mr-1">
              Quick Launch:
            </span>
            {quickActions.map((action) => (
              <button
                key={action.id}
                type="button"
                onClick={action.onClick}
                className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-cyan-500/15 border border-white/10 hover:border-cyan-400/40 text-xs font-medium text-slate-100 flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                {action.icon}
                <span>{action.label}</span>
              </button>
            ))}
          </div>
        )}

        {/* Product Cards Grid */}
        <div className="flex-1 p-5 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-4 bg-black/20">
          {products.map((p) => {
            const isActive = activeProduct === p.id;

            return (
              <div
                key={p.id}
                aria-disabled={!p.isLive}
                className={`p-4 rounded-xl glass-panel border transition-all flex flex-col justify-between ${
                  p.isLive
                    ? 'hover:border-cyan-500/40 hover:bg-white/5'
                    : 'opacity-70 border-dashed'
                } ${isActive ? 'border-cyan-500/60 bg-cyan-950/20' : 'border-white/10'}`}
              >
                <div>
                  <div className="flex items-start justify-between gap-3 mb-2">
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 rounded-lg bg-black/50 border border-white/5">{p.icon}</div>
                      <div>
                        <h3 className="text-sm font-bold text-white flex items-center gap-2">
                          <span>{p.name}</span>
                          {isActive && p.isLive && (
                            <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300">
                              ACTIVE
                            </span>
                          )}
                        </h3>
                        <p className="text-[11px] text-cyan-400/80 font-mono mt-0.5">{p.tagline}</p>
                      </div>
                    </div>

                    <span
                      className={`text-[10px] font-mono px-2 py-0.5 rounded border shrink-0 ${
                        p.isLive
                          ? 'bg-emerald-500/10 text-emerald-300 border-emerald-400/35'
                          : 'bg-black/50 text-slate-400 border-white/10'
                      }`}
                    >
                      {p.status}
                    </span>
                  </div>

                  <p className="text-xs text-slate-400 mt-2 leading-relaxed">{p.description}</p>
                </div>

                <div className="mt-4 pt-2.5 border-t border-white/5 flex items-center justify-between text-[11px] font-mono text-slate-500">
                  <span>{p.isLive ? 'MEMORY: LOCAL WORKSPACE' : 'ROADMAP HORIZON'}</span>
                  {p.isLive ? (
                    <button
                      type="button"
                      onClick={p.onLaunch}
                      className="text-cyan-300 hover:text-cyan-200 flex items-center gap-1 font-semibold cursor-pointer"
                    >
                      <span>{p.actionLabel || 'Launch Workspace'}</span>
                      <ExternalLink className="w-3 h-3" />
                    </button>
                  ) : (
                    <span className="text-slate-500">{p.status}</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
