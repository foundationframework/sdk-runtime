// @ottili/sdk-runtime — the retry policy.
//
// Blueprint chapter 36: "distinguish retryable dependency failure from authorization denial"
// and "destructive retries require idempotency evidence". Both rules live here, and neither is
// a heuristic over status codes — the decision is taken from the Problem taxonomy and from the
// operation's declared retry safety.

import type { Problem } from '@ottili/contracts-core/problem';

export type RetrySafety = 'safe' | 'idempotency_key_required' | 'unsafe';

export interface RetryPolicy {
  readonly max_attempts: number;
  readonly base_delay_ms: number;
  readonly max_delay_ms: number;
  readonly jitter: number;
}

export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  max_attempts: 3,
  base_delay_ms: 200,
  max_delay_ms: 5_000,
  jitter: 0.2,
};

export interface RetryDecision {
  readonly retry: boolean;
  readonly delay_ms: number;
  readonly reason: string;
}

export interface RetryInput {
  readonly attempt: number;
  readonly policy: RetryPolicy;
  readonly safety: RetrySafety;
  readonly has_idempotency_key: boolean;
  readonly problem: Problem | null;
  readonly transport_error: boolean;
  /** Injected so tests are deterministic; production passes Math.random. */
  readonly random: () => number;
}

export function decideRetry(input: RetryInput): RetryDecision {
  if (input.attempt >= input.policy.max_attempts) {
    return { retry: false, delay_ms: 0, reason: 'attempts_exhausted' };
  }
  if (input.safety === 'unsafe') {
    return { retry: false, delay_ms: 0, reason: 'operation_declares_unsafe_retry' };
  }
  if (input.safety === 'idempotency_key_required' && !input.has_idempotency_key) {
    return { retry: false, delay_ms: 0, reason: 'no_idempotency_evidence' };
  }
  if (!input.transport_error) {
    if (!input.problem) return { retry: false, delay_ms: 0, reason: 'success' };
    if (!input.problem.retryable) {
      return { retry: false, delay_ms: 0, reason: `not_retryable:${input.problem.code}` };
    }
  }

  const server = input.problem?.retry_after_seconds;
  if (typeof server === 'number') {
    return {
      retry: true,
      delay_ms: Math.min(server * 1000, input.policy.max_delay_ms),
      reason: 'retry_after',
    };
  }
  const exponential = input.policy.base_delay_ms * 2 ** (input.attempt - 1);
  const capped = Math.min(exponential, input.policy.max_delay_ms);
  const spread = capped * input.policy.jitter;
  const delay = capped - spread + input.random() * 2 * spread;
  return {
    retry: true,
    delay_ms: Math.round(Math.max(0, Math.min(delay, input.policy.max_delay_ms))),
    reason: input.transport_error ? 'transport_error' : `retryable:${input.problem?.code}`,
  };
}
