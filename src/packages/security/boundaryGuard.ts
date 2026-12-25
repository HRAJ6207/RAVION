/**
 * REVION Phase 21 — Boundary Guard & Secret Scanner
 *
 * Enforces runtime content guardrails:
 * - Prevents sensitive credentials (API keys, private keys, session tokens, passwords)
 *   from being injected into model prompts or transmitted to inference runtimes.
 * - Protects sensitive local paths (.env, id_rsa, /etc/shadow, SQLite database files).
 * - Redacts internal server secrets from outgoing model responses.
 */

export interface SecretDetectionResult {
  hasSecret: boolean;
  detectedTypes: string[];
  redactedText: string;
  violations: Array<{
    type: string;
    description: string;
  }>;
}

export interface PathValidationResult {
  isSensitive: boolean;
  reason?: string;
  normalizedPath?: string;
}

interface SecretPattern {
  type: string;
  description: string;
  regex: RegExp;
  redactionLabel: string;
}

const SECRET_PATTERNS: SecretPattern[] = [
  {
    type: 'PRIVATE_KEY',
    description: 'RSA/EC/OpenSSH private key block',
    regex: /-----BEGIN\s+([A-Z\s]+)?PRIVATE\s+KEY-----[\s\S]*?-----END\s+([A-Z\s]+)?PRIVATE\s+KEY-----/gi,
    redactionLabel: '[REDACTED_PRIVATE_KEY]',
  },
  {
    type: 'SSH_PRIVATE_KEY_HEADER',
    description: 'OpenSSH private key header',
    regex: /-----BEGIN\s+OPENSSH\s+PRIVATE\s+KEY-----[\s\S]*?-----END\s+OPENSSH\s+PRIVATE\s+KEY-----/gi,
    redactionLabel: '[REDACTED_OPENSSH_KEY]',
  },
  {
    type: 'AWS_ACCESS_KEY',
    description: 'AWS access key ID format',
    regex: /\b(AKIA[0-9A-Z]{16})\b/g,
    redactionLabel: '[REDACTED_AWS_KEY]',
  },
  {
    type: 'GEMINI_API_KEY',
    description: 'Google AI Studio / Gemini API key format',
    regex: /\b(AIzaSy[a-zA-Z0-9_-]{30,40})\b/g,
    redactionLabel: '[REDACTED_GEMINI_KEY]',
  },
  {
    type: 'OPENAI_API_KEY',
    description: 'OpenAI API key format',
    regex: /\b(sk-proj-[a-zA-Z0-9_-]{20,}|sk-[a-zA-Z0-9]{20,}T3BlbkFJ[a-zA-Z0-9]{20,}|sk-[a-zA-Z0-9_-]{32,})\b/g,
    redactionLabel: '[REDACTED_OPENAI_KEY]',
  },
  {
    type: 'GITHUB_PAT',
    description: 'GitHub personal access token',
    regex: /\b(ghp_[a-zA-Z0-9]{36}|github_pat_[a-zA-Z0-9_]{82})\b/g,
    redactionLabel: '[REDACTED_GITHUB_PAT]',
  },
  {
    type: 'BEARER_AUTH_TOKEN',
    description: 'Authorization Bearer session token',
    regex: /\bBearer\s+([a-zA-Z0-9_\-\.]{24,})\b/gi,
    redactionLabel: 'Bearer [REDACTED_BEARER_TOKEN]',
  },
  {
    type: 'PLAINTEXT_CREDENTIAL_FIELD',
    description: 'Explicit password or credential assignment',
    regex: /\b(?:password|passwd|secret_key|api_secret)\s*[:=]\s*["']?([^"'\s\r\n]{8,})["']?/gi,
    redactionLabel: 'password=[REDACTED_CREDENTIAL]',
  },
];

const SENSITIVE_PATH_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern: /(^|[/\\])\.env(\.[a-zA-Z0-9_-]+)?$/i,
    reason: 'Access to environment file containing secrets is strictly prohibited.',
  },
  {
    pattern: /(^|[/\\])(id_rsa|id_ecdsa|id_ed25519|id_dsa)(\.pub)?$/i,
    reason: 'Access to SSH key files is strictly prohibited.',
  },
  {
    pattern: /\.(pem|key|pfx|p12)$/i,
    reason: 'Access to cryptographic certificate and private key files is strictly prohibited.',
  },
  {
    pattern: /(^|[/\\])(etc[/\\](shadow|passwd|sudoers))/i,
    reason: 'Access to system authentication files is prohibited.',
  },
  {
    pattern: /(^|[/\\])((ravion|revion)-local\.sqlite|data[/\\](ravion|revion).*\.sqlite)$/i,
    reason: 'Direct access to raw SQLite database file is prohibited; use repository APIs.',
  },
];

const BINARY_SKIP_KEYS = new Set([
  'audioBase64',
  'sourceImageBase64',
  'referenceImageBase64',
  'dataUrl',
  'base64Data',
]);

export class BoundaryGuard {
  /**
   * Scans text for exposed credentials or secrets and produces a redacted version.
   */
  scanForSecrets(text: string): SecretDetectionResult {
    if (!text || typeof text !== 'string') {
      return { hasSecret: false, detectedTypes: [], redactedText: text || '', violations: [] };
    }

    let redacted = text;
    const detectedTypes: string[] = [];
    const violations: Array<{ type: string; description: string }> = [];

    for (const pattern of SECRET_PATTERNS) {
      // Test without mutating lastIndex
      const regex = new RegExp(pattern.regex.source, pattern.regex.flags);
      if (regex.test(text)) {
        detectedTypes.push(pattern.type);
        violations.push({ type: pattern.type, description: pattern.description });
        redacted = redacted.replace(regex, pattern.redactionLabel);
      }
    }

    return {
      hasSecret: detectedTypes.length > 0,
      detectedTypes,
      redactedText: redacted,
      violations,
    };
  }

  /**
   * Recursively redacts secrets from arbitrary JSON-like payloads (agent parameters,
   * capability inputs, etc.) while preserving binary base64 media fields.
   */
  sanitizePayload<T>(value: T, depth = 0): T {
    if (depth > 8 || value === null || value === undefined) {
      return value;
    }
    if (typeof value === 'string') {
      return this.scanForSecrets(value).redactedText as unknown as T;
    }
    if (Array.isArray(value)) {
      return value.map((item) => this.sanitizePayload(item, depth + 1)) as unknown as T;
    }
    if (typeof value === 'object') {
      const sanitized: Record<string, unknown> = {};
      for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
        if (BINARY_SKIP_KEYS.has(key)) {
          sanitized[key] = entry;
        } else {
          sanitized[key] = this.sanitizePayload(entry, depth + 1);
        }
      }
      return sanitized as T;
    }
    return value;
  }

  /**
   * Validates an incoming user prompt before sending it to an inference pipeline.
   * If raw high-risk credentials or private keys are found, prompts are rejected to protect user secrets.
   */
  validatePrompt(prompt: string): {
    valid: boolean;
    error?: string;
    redactedPrompt: string;
    detectedSecrets?: string[];
  } {
    const scan = this.scanForSecrets(prompt);
    if (scan.hasSecret) {
      // High-risk secrets (private keys, live API keys, bearer tokens) must never reach model prompts
      const highRisk = scan.detectedTypes.filter((t) =>
        ['PRIVATE_KEY', 'SSH_PRIVATE_KEY_HEADER', 'AWS_ACCESS_KEY', 'GEMINI_API_KEY', 'OPENAI_API_KEY', 'GITHUB_PAT', 'BEARER_AUTH_TOKEN'].includes(t)
      );

      if (highRisk.length > 0) {
        return {
          valid: false,
          error: `Security Violation: Prompt contains sensitive credentials (${highRisk.join(', ')}). RAVION prevents leaking secret keys or tokens into model prompts.`,
          redactedPrompt: scan.redactedText,
          detectedSecrets: highRisk,
        };
      }
    }

    return {
      valid: true,
      redactedPrompt: scan.redactedText,
    };
  }

  /**
   * Validates whether a file path or directory query attempts to access sensitive system files.
   */
  isSensitivePath(targetPath: string): PathValidationResult {
    if (!targetPath || typeof targetPath !== 'string') {
      return { isSensitive: false };
    }

    const cleanPath = targetPath.trim().replace(/\\/g, '/');

    // Check for directory traversal attempts
    if (/(^|\/)\.\.(\/|$)/.test(cleanPath)) {
      return {
        isSensitive: true,
        reason: 'Path traversal using parent directory references (..) is strictly prohibited.',
        normalizedPath: cleanPath,
      };
    }

    for (const entry of SENSITIVE_PATH_PATTERNS) {
      if (entry.pattern.test(cleanPath)) {
        return {
          isSensitive: true,
          reason: entry.reason,
          normalizedPath: cleanPath,
        };
      }
    }

    return {
      isSensitive: false,
      normalizedPath: cleanPath,
    };
  }

  /**
   * Sanitizes model response chunks or final text to ensure server secrets are never exposed in generated output.
   */
  sanitizeOutput(output: string): string {
    const scan = this.scanForSecrets(output);
    return scan.redactedText;
  }
}

export const boundaryGuard = new BoundaryGuard();
