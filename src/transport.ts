// @ottili/sdk-runtime — the endpoint-free transport.
//
// Blueprint chapter 18: "A small Platform-owned `@ottili/sdk-runtime` supplies shared transport,
// validation, tracing and retry primitives without product endpoints." Every operation this
// client can perform is described by its caller; the runtime knows how to *call*, never what.
// That is what keeps it from becoming the next mega-client — CURRENT_STATE_EVIDENCE recorded two
// competing v1 transports whose upload and SSE paths bypassed their own pipeline.

import type { JsonSchema } from '@ottili/contracts-core/validate';
import type { Problem } from '@ottili/contracts-core/problem';
import { problem } from '@ottili/contracts-core/problem';
import type { EnvelopeMeta } from '@ottili/contracts-core/envelope';
import { checkRequestBody, readErrorBody, readSuccessBody } from './validation.js';
import { newRequestId, newTraceContext, childSpan, toTraceparent } from './tracing.js';
import type { TraceContext } from './tracing.js';
import { resolveIdempotencyKey } from './idempotency.js';
import type { IdempotencyMode } from './idempotency.js';
import { DEFAULT_RETRY_POLICY, decideRetry } from './retry.js';
import type { RetryPolicy, RetrySafety } from './retry.js';

export interface OperationDescriptor {
  readonly operation_id: string;
  readonly method: 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Path relative to the client's base URL, with `{placeholders}` already substituted. */
  readonly path: string;
  readonly contract_id: string;
  readonly response_schema: JsonSchema;
  readonly request_schema?: JsonSchema | null;
  readonly idempotency: IdempotencyMode;
  readonly revision_precondition: 'required' | 'supported' | 'none';
  readonly retry_safety: RetrySafety;
}

export interface CallOptions {
  readonly body?: unknown;
  readonly query?: Readonly<Record<string, string>>;
  readonly idempotency_key?: string | null;
  readonly if_match?: string | null;
  readonly company_id?: string | null;
  readonly trace?: TraceContext;
  readonly signal?: AbortSignal;
}

export type CallResult<T> =
  | { readonly ok: true; readonly data: T; readonly meta: EnvelopeMeta; readonly attempts: number }
  | { readonly ok: false; readonly problem: Problem; readonly attempts: number };

export interface HttpResponseLike {
  readonly status: number;
  json(): Promise<unknown>;
}

export type FetchLike = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<HttpResponseLike>;

export interface SdkClientOptions {
  readonly base_url: string;
  readonly fetch: FetchLike;
  readonly contract_version: string;
  readonly retry_policy?: RetryPolicy;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly random?: () => number;
  readonly headers?: Readonly<Record<string, string>>;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

export class SdkClient {
  private readonly options: SdkClientOptions;

  public constructor(options: SdkClientOptions) {
    if (!/^https?:\/\//.test(options.base_url)) {
      throw new Error('base_url must be an absolute http(s) URL');
    }
    this.options = options;
  }

  public async call<T>(
    operation: OperationDescriptor,
    call: CallOptions = {},
  ): Promise<CallResult<T>> {
    const trace = call.trace ?? newTraceContext();
    const policy = this.options.retry_policy ?? DEFAULT_RETRY_POLICY;
    const sleep = this.options.sleep ?? defaultSleep;
    const random = this.options.random ?? Math.random;

    const idempotency = resolveIdempotencyKey(operation.idempotency, call.idempotency_key);
    if (!idempotency.ok) {
      return {
        ok: false,
        attempts: 0,
        problem: problem({
          code: 'idempotency_key_required',
          title: 'A valid idempotency key is required for this operation',
          status: 400,
          request_id: newRequestId(),
          trace_id: trace.trace_id,
        }),
      };
    }
    if (operation.revision_precondition === 'required' && !call.if_match) {
      return {
        ok: false,
        attempts: 0,
        problem: problem({
          code: 'revision_mismatch',
          title: 'This operation requires an If-Match revision precondition',
          status: 428,
          request_id: newRequestId(),
          trace_id: trace.trace_id,
        }),
      };
    }

    // The idempotency key is resolved once and reused for every transport retry. A fresh key
    // per attempt would make the retry a second intended mutation.
    const key = idempotency.key;
    let attempt = 0;
    let last: Problem | null = null;

    for (;;) {
      attempt += 1;
      const requestId = newRequestId();
      const span = childSpan(trace);
      const context = { request_id: requestId, trace_id: trace.trace_id };

      // A GET or HEAD has no body: its request arrives in the query, and the schema the generator
      // attaches to it describes that query. Checking the absent body against it refused every such
      // call before it left the process, so only an operation that carries a body is checked here.
      const carriesBody = operation.method !== 'GET' && operation.method !== 'HEAD';
      const egress = carriesBody
        ? checkRequestBody(operation.request_schema ?? null, call.body, context)
        : { ok: true as const };
      if (!egress.ok) return { ok: false, problem: egress.problem, attempts: attempt };

      const headers: Record<string, string> = {
        accept: 'application/json',
        'x-ottili-request-id': requestId,
        traceparent: toTraceparent(span),
        'x-ottili-contract-id': operation.contract_id,
        'x-ottili-contract-version': this.options.contract_version,
        ...(this.options.headers ?? {}),
      };
      if (call.body !== undefined) headers['content-type'] = 'application/json';
      if (key) headers['idempotency-key'] = key;
      if (call.if_match) headers['if-match'] = call.if_match;
      // The gateway's inbound claim header is `x-ottili-company` (`COMPANY_HEADER` in
      // services/gateway/src/index.mjs). `x-ottili-company-id` is a *different* header the
      // gateway itself emits on its own outbound calls to the legacy upstream
      // (services/gateway/src/upstream.mjs) -- copying that name here meant a caller's
      // `company_id` was silently ignored, with the gateway falling back to the session's own
      // default company instead of refusing the mismatch.
      if (call.company_id) headers['x-ottili-company'] = call.company_id;

      let response: HttpResponseLike | null = null;
      let transportError = false;
      try {
        response = await this.options.fetch(this.url(operation, call), {
          method: operation.method,
          headers,
          ...(call.body === undefined ? {} : { body: JSON.stringify(call.body) }),
          ...(call.signal ? { signal: call.signal } : {}),
        });
      } catch {
        transportError = true;
      }

      if (response && response.status >= 200 && response.status < 300) {
        let payload: unknown;
        try {
          payload = await response.json();
        } catch {
          payload = undefined;
        }
        const ingress = readSuccessBody<T>(operation.response_schema, payload, context);
        // A malformed 2xx is terminal, never retried: the server answered, and it answered
        // wrongly. Retrying would only produce the same invalid body under a new request id.
        return ingress.ok
          ? { ok: true, data: ingress.data, meta: ingress.meta, attempts: attempt }
          : { ok: false, problem: ingress.problem, attempts: attempt };
      }

      if (response) {
        let payload: unknown;
        try {
          payload = await response.json();
        } catch {
          payload = undefined;
        }
        last = readErrorBody(payload, response.status, context);
      } else {
        last = problem({
          code: 'dependency_unavailable',
          title: 'The request could not be delivered',
          status: 503,
          request_id: requestId,
          trace_id: trace.trace_id,
        });
      }

      const decision = decideRetry({
        attempt,
        policy,
        safety: operation.retry_safety,
        has_idempotency_key: key !== null,
        problem: last,
        transport_error: transportError,
        random,
      });
      if (!decision.retry) return { ok: false, problem: last, attempts: attempt };
      await sleep(decision.delay_ms);
    }
  }

  private url(operation: OperationDescriptor, call: CallOptions): string {
    const base = this.options.base_url.replace(/\/+$/, '');
    const path = operation.path.startsWith('/') ? operation.path : `/${operation.path}`;
    const query = call.query
      ? Object.entries(call.query)
          .filter(([, v]) => v !== '')
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
          .join('&')
      : '';
    return `${base}${path}${query ? `?${query}` : ''}`;
  }
}
