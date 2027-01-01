// @ottili/sdk-runtime — validation at both boundaries.
//
// Blueprint chapter 18 requires this on the way in. It runs on the way out as well, because a
// client that sends an invalid request body turns a contract bug into a server 4xx that the
// server then has to explain — and because an SDK that only validates responses is telling
// half the truth about "types are runtime authority".

import { jsonPointerFor, validate } from '@ottili/contracts-core/validate';
import type { JsonSchema, SchemaViolation } from '@ottili/contracts-core/validate';
import { parseEnvelope } from '@ottili/contracts-core/envelope';
import type { EnvelopeMeta } from '@ottili/contracts-core/envelope';
import { contractViolation, problem, validateProblem } from '@ottili/contracts-core/problem';
import type { Problem } from '@ottili/contracts-core/problem';

export interface BoundaryContext {
  readonly request_id: string;
  readonly trace_id: string;
}

export type EgressCheck =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly problem: Problem;
      readonly violations: readonly SchemaViolation[];
    };

/** Validate an outbound request body before it leaves the process. */
export function checkRequestBody(
  schema: JsonSchema | null,
  body: unknown,
  context: BoundaryContext,
): EgressCheck {
  if (!schema) return { ok: true };
  const violations = validate(schema, body);
  if (violations.length === 0) return { ok: true };
  return {
    ok: false,
    violations,
    problem: problem({
      code: 'validation_failed',
      title: 'Request body does not satisfy its declared contract',
      status: 422,
      request_id: context.request_id,
      trace_id: context.trace_id,
      detail: 'the SDK refused to send a body its own contract rejects',
      // `jsonPointerFor`, and not the validator's own `$.field` grammar. This is the same
      // document the gateway produces for the same mistake, and a caller has to be able to read
      // one spelling: measured on a real socket, a body whose `correlation_id` was one character
      // short was named `/correlation_id` by the gateway and `$.correlation_id` by this check,
      // depending on which layer looked first — so the SDK caught it here and the two never met,
      // and the SDK caught it on a different call and the product saw both.
      field_errors: violations.map((v) => ({
        path: jsonPointerFor(v.path),
        code: v.keyword,
        message_key: `contract.request.${v.keyword}`,
      })),
    }),
  };
}

export type IngressResult<T> =
  | { readonly ok: true; readonly data: T; readonly meta: EnvelopeMeta }
  | { readonly ok: false; readonly problem: Problem };

/**
 * Turn a 2xx body into typed data, or into a Problem.
 *
 * There is no third outcome. `parseEnvelope` already refuses an unknown envelope version and an
 * invalid payload; this wrapper exists so that every SDK call site takes the same path and no
 * caller can reach the raw body.
 */
export function readSuccessBody<T>(
  dataSchema: JsonSchema,
  body: unknown,
  context: BoundaryContext,
): IngressResult<T> {
  const parsed = parseEnvelope<T>(dataSchema, body, context);
  return parsed.ok
    ? { ok: true, data: parsed.data, meta: parsed.meta }
    : { ok: false, problem: parsed.problem };
}

/** What a body that is not a Problem but claims to be one got wrong, for the refusal detail. */
function problemShapeViolations(body: unknown): readonly SchemaViolation[] {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return [{ path: '$', keyword: 'type', message: 'expected an Ottili problem document' }];
  }
  return validateProblem(body);
}

/**
 * Turn a non-2xx body into a Problem, and never leave the caller holding something else.
 *
 * A body that already validates is returned as it is — the server said the thing itself.
 * A body that does not is a judgement about *whose* fault it is, and the status decides:
 *
 *   5xx. The server, or something between it and here, is down or broken. It may never have
 *   reached the operation at all, so a `contract_violation` is a lie that sends the caller to file
 *   a bug against an endpoint that is merely unavailable. An unwired port, a crashed handler and a
 *   proxy in front of both answer with a bare 5xx, and every one of them is `dependency_unavailable`
 *   with a retry hint. The body is *not* quoted: an HTML error page or a stack trace is not
 *   evidence a caller can act on, and it is unbounded text crossing into logs. The shape violations
 *   travel as field errors, so a caller still sees what was wrong with the document.
 *
 *   429. The same judgement as a 5xx, with the code that says the caller was rate limited.
 *
 *   4xx. The server answered *about this request* with something outside the contract. That is
 *   precisely a contract violation, and saying so is the only thing the caller can do with it.
 */
export function readErrorBody(body: unknown, status: number, context: BoundaryContext): Problem {
  const violations = problemShapeViolations(body);
  if (violations.length === 0) return body as Problem;
  if (status >= 500 || status === 429) {
    return problem({
      // Every bare 5xx is the same judgement: the server, or something between it and here, did
      // not answer. A proxy's 504 is not evidence of a Platform timeout, and calling it one sends
      // the caller to look for a slow operation that may never have run. A real timeout is a
      // *problem document* with `code: timeout`, and the branch above returns those unchanged.
      code: status === 429 ? 'rate_limited' : 'dependency_unavailable',
      title: 'The Platform did not answer, or could not',
      status,
      request_id: context.request_id,
      trace_id: context.trace_id,
      detail: `HTTP ${status} with a body that is not an Ottili problem document`,
      retry_after_seconds: 5,
      field_errors: violations.map((v) => ({
        path: jsonPointerFor(v.path),
        code: v.keyword,
        message_key: `contract.problem.${v.keyword}`,
      })),
    });
  }
  return contractViolation(violations, {
    request_id: context.request_id,
    trace_id: context.trace_id,
    detail: `HTTP ${status} body is not an Ottili problem document`,
  });
}
