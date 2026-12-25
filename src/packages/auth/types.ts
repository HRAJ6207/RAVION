/**
 * REVION Authentication & User Companion Contracts
 * 
 * Defines strict interfaces for sovereign local-first identity and companion preferences.
 * Adheres to truthfulness: plain-text credentials are never stored, and development-only
 * sovereign vaults are explicitly labeled with honest security disclosures.
 */
import { VionPersona } from '../vion/types.ts';

export type VionArchetype =
  | 'analytical_sentinel'
  | 'creative_synthesizer'
  | 'tactful_copilot'
  | 'autonomous_guardian';

export interface VionArchetypeMeta {
  id: VionArchetype;
  name: string;
  tagline: string;
  description: string;
  traits: string[];
  recommendedPersona: VionPersona;
}

export const VION_ARCHETYPES: Record<VionArchetype, VionArchetypeMeta> = {
  analytical_sentinel: {
    id: 'analytical_sentinel',
    name: 'Analytical Sentinel',
    tagline: 'Precision Logic & Sovereign Verification',
    description: 'Specializes in verifiable calculations, deterministic code execution, local engine diagnostics, and formal logic synthesis.',
    traits: ['Strict Accuracy', 'Formal Logic', 'System Monitoring', 'Security Guardrails'],
    recommendedPersona: 'male',
  },
  creative_synthesizer: {
    id: 'creative_synthesizer',
    name: 'Creative Synthesizer',
    tagline: 'Expansive Multimodal Ideation',
    description: 'Harmonizes multimodal generation, conceptual brainstorming, narrative drafting, and visual-spatial reasoning.',
    traits: ['Generative Resonance', 'Multimodal Fluency', 'Iterative Brainstorming', 'Lateral Thinking'],
    recommendedPersona: 'female',
  },
  tactful_copilot: {
    id: 'tactful_copilot',
    name: 'Tactful Co-pilot',
    tagline: 'Context-Aware Agile Guidance',
    description: 'Concise, high-velocity developer assistance focused on active workflows, refactoring, and context compression.',
    traits: ['Concise Briefs', 'Workflow Acceleration', 'Context Awareness', 'Low Latency'],
    recommendedPersona: 'female',
  },
  autonomous_guardian: {
    id: 'autonomous_guardian',
    name: 'Autonomous Guardian',
    tagline: 'Privacy-First Sandboxed Execution',
    description: 'Governs local tool sandboxes, enforces tenant isolation, monitors memory graphs, and prevents telemetry leakage.',
    traits: ['Zero Data Leakage', 'Sandbox Defense', 'Memory Auditability', 'Host Safeguards'],
    recommendedPersona: 'male',
  },
};

export interface CompanionPreferences {
  companionName: string;
  persona: VionPersona;
  archetype: VionArchetype;
  reducedMotion: boolean;
  soundEffects: boolean;
  communicationStyle?: 'concise' | 'balanced' | 'comprehensive';
  audioFeedback?: boolean;
}

export interface UserProfile {
  id: string;
  username: string;
  email: string;
  displayName: string;
  createdAt: number;
  lastLoginAt: number;
  role: 'admin' | 'operator' | 'researcher';
  ravionRole?: 'master' | 'developer' | 'user';
  emailVerified?: boolean;
  companionPreferences: CompanionPreferences;
  onboardingCompleted: boolean;
  hasCompletedOnboarding: boolean;
}

export interface UserSession {
  user: UserProfile;
  token: string;
  expiresAt: number;
  mode: 'local_sovereign_vault' | 'enterprise_backend' | 'firebase_auth';
}

export interface AuthResult {
  success: boolean;
  session?: UserSession;
  user?: UserProfile;
  error?: string;
  requiresEmailVerification?: boolean;
}

export interface SecurityDisclosureInfo {
  mode: 'local_sovereign_vault' | 'enterprise_backend' | 'firebase_auth';
  isProductionBackend: boolean;
  hashAlgorithm: string;
  saltIterations: number;
  description: string;
  storageType: string;
  method: string;
  iterations: number;
  saltLengthBytes: number;
  requiresCloudApiKey: boolean;
  notice: string;
}

export interface IAuthProvider {
  login(usernameOrEmail: string, password: string): Promise<AuthResult>;
  register(
    username: string,
    email: string,
    password: string,
    displayName?: string
  ): Promise<AuthResult>;
  logout(): Promise<void>;
  getCurrentSession(): UserSession | null;
  getCurrentUser(): UserProfile | null;
  updateCompanionPreferences(
    prefsOrUserId: string | Partial<CompanionPreferences>,
    prefs?: Partial<CompanionPreferences>
  ): Promise<UserProfile>;
  completeOnboarding(prefs: CompanionPreferences): Promise<UserProfile>;
  subscribe(listener: (session: UserSession | null) => void): () => void;
  onAuthStateChanged(listener: (session: UserSession | null) => void): () => void;
  getSecurityDisclosure(): SecurityDisclosureInfo;
}
