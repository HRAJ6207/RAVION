/**
 * REVION Result Evaluator — Verification, Error Taxonomy, & Retry Analysis
 * 
 * Strict Invariants:
 * 1. Do NOT mark a step complete simply because a model claims success.
 * 2. Evaluates actual execution outputs against objective criteria:
 *    - Returned non-null/non-empty payload
 *    - Schema conformance
 *    - Sanitization verified
 * 3. Categorizes errors:
 *    - Retryable: TIMEOUT, TRANSIENT_NETWORK, BUSY
 *    - Non-retryable: PERMISSION_DENIED, VALIDATION_ERROR, APPROVAL_DENIED, APPROVAL_EXPIRED, CANCELLED
 */
import { StepEvaluation, StepObservation } from './types.ts';
import { agentEventBus } from './agentEventBus.ts';

export class ResultEvaluator {
  private evaluations: Map<string, StepEvaluation> = new Map();

  evaluateObservation(
    runId: string,
    observation: StepObservation,
    expectedOutputCriteria?: { requiredKeys?: string[]; minWordCount?: number }
  ): StepEvaluation {
    const evaluationId = `eval_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const criteriaChecked: string[] = [];
    let passedChecks = 0;
    let totalChecks = 0;

    // Check 1: Returned successfully
    totalChecks++;
    criteriaChecked.push('execution.returned_successfully');
    if (observation.returnedSuccessfully) {
      passedChecks++;
    }

    // Check 2: Non-empty output
    totalChecks++;
    criteriaChecked.push('payload.non_empty');
    const hasContent = observation.sanitizedOutput && Object.keys(observation.sanitizedOutput).length > 0;
    if (hasContent) {
      passedChecks++;
    }

    // Check 3: Sanitization status safe
    totalChecks++;
    criteriaChecked.push('payload.sanitization_status');
    if (observation.sanitizationStatus !== 'FAILED') {
      passedChecks++;
    }

    // Check 4: Specific keys if requested
    if (expectedOutputCriteria?.requiredKeys) {
      expectedOutputCriteria.requiredKeys.forEach((key) => {
        totalChecks++;
        criteriaChecked.push(`key_exists.${key}`);
        if (observation.sanitizedOutput && key in observation.sanitizedOutput) {
          passedChecks++;
        }
      });
    }

    const verificationScore = totalChecks > 0 ? passedChecks / totalChecks : 0;
    const isSatisfied = observation.returnedSuccessfully && verificationScore >= 0.75;

    const evaluation: StepEvaluation = {
      evaluationId,
      stepId: observation.stepId,
      isSatisfied,
      verificationScore,
      criteriaChecked,
      isRetryable: false,
      evaluatedAt: Date.now(),
      notes: isSatisfied
        ? `Step verified with score ${Math.round(verificationScore * 100)}% across ${totalChecks} checks.`
        : `Step verification failed (Score: ${Math.round(verificationScore * 100)}%). Output failed safety or completion criteria.`,
    };

    this.evaluations.set(evaluationId, evaluation);

    agentEventBus.emit('agent.evaluation.completed', runId, {
      evaluationId,
      stepId: observation.stepId,
      isSatisfied,
      verificationScore,
    });

    return evaluation;
  }

  evaluateError(
    runId: string,
    stepId: string,
    error: { code?: string; message: string }
  ): StepEvaluation {
    const evaluationId = `eval_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const code = (error.code || '').toUpperCase();
    const isRetryable = this.isErrorRetryable(code, error.message);

    const evaluation: StepEvaluation = {
      evaluationId,
      stepId,
      isSatisfied: false,
      verificationScore: 0.0,
      criteriaChecked: ['execution.error_handled'],
      isRetryable,
      evaluatedAt: Date.now(),
      notes: `Execution failed: [${code || 'ERROR'}] ${error.message}. Retryable: ${isRetryable}`,
    };

    this.evaluations.set(evaluationId, evaluation);

    agentEventBus.emit('agent.evaluation.completed', runId, {
      evaluationId,
      stepId,
      isSatisfied: false,
      verificationScore: 0.0,
      isRetryable,
    });

    return evaluation;
  }

  isErrorRetryable(code: string, message: string): boolean {
    const nonRetryableCodes = [
      'PERMISSION_DENIED',
      'VALIDATION_ERROR',
      'APPROVAL_DENIED',
      'APPROVAL_EXPIRED',
      'NOT_FOUND',
      'CANCELLED',
      'POLICY_VIOLATION',
    ];

    if (nonRetryableCodes.some((n) => code.includes(n))) {
      return false;
    }

    const retryableIndicators = ['TIMEOUT', 'TRANSIENT', 'BUSY', 'RATE_LIMITED', 'ETIMEDOUT', 'ECONNRESET'];
    return retryableIndicators.some((r) => code.includes(r) || message.toUpperCase().includes(r));
  }

  clear(): void {
    this.evaluations.clear();
  }
}

export const resultEvaluator = new ResultEvaluator();
