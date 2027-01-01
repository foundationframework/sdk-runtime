// @ottili/sdk-runtime — idempotency keys.
//
// Blueprint chapter 17 and chapter 36: a destructive retry requires idempotency evidence. The
// key is generated once per logical attempt and reused across transport retries — a new key on
// every retry is exactly the bug that turns one intended charge into three.

import { isIdempotencyKey } from '@ottili/contracts-core/request-context';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

export function newIdempotencyKey(): string {
  const webcrypto = (globalThis as { crypto?: Crypto }).crypto;
  if (!webcrypto?.getRandomValues) {
    throw new Error('@ottili/sdk-runtime requires a Web Crypto getRandomValues implementation');
  }
  const bytes = webcrypto.getRandomValues(new Uint8Array(24));
  let key = 'idk_';
  for (const byte of bytes) key += ALPHABET[byte % ALPHABET.length] as string;
  return key;
}

export type IdempotencyMode = 'required' | 'supported' | 'none';

export type IdempotencyDecision =
  | { readonly ok: true; readonly key: string | null }
  | { readonly ok: false; readonly code: 'idempotency_key_required' };

/**
 * Decide the key for one call.
 *
 * `required` without a caller key is generated here rather than rejected: the SDK can supply a
 * correct key, and refusing would only push every caller into writing the same generator. What
 * is never allowed is *sending the request without one* — that decision belongs to the server,
 * and `checkMutationPreconditions` in contracts-core is the server-side half of this pair.
 */
export function resolveIdempotencyKey(
  mode: IdempotencyMode,
  provided: string | null | undefined,
): IdempotencyDecision {
  if (provided != null) {
    return isIdempotencyKey(provided)
      ? { ok: true, key: provided }
      : { ok: false, code: 'idempotency_key_required' };
  }
  if (mode === 'required') return { ok: true, key: newIdempotencyKey() };
  return { ok: true, key: null };
}
