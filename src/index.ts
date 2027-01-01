// @ottili/sdk-runtime — shared transport, validation, tracing, retry and idempotency.
//
// Workstream A, blueprint chapter 18. This package deliberately contains no product endpoints
// and no domain types. A provider SDK such as `@ottili/sdk-files` composes it; Platform does not
// grow a second client here.

export { SdkClient } from './transport.js';
export type {
  CallOptions,
  CallResult,
  FetchLike,
  HttpResponseLike,
  OperationDescriptor,
  SdkClientOptions,
} from './transport.js';

export { DEFAULT_RETRY_POLICY, decideRetry } from './retry.js';
export type { RetryDecision, RetryInput, RetryPolicy, RetrySafety } from './retry.js';

export { newIdempotencyKey, resolveIdempotencyKey } from './idempotency.js';
export type { IdempotencyDecision, IdempotencyMode } from './idempotency.js';

export {
  childSpan,
  newRequestId,
  newSpanId,
  newTraceContext,
  newTraceId,
  parseTraceparent,
  toTraceparent,
} from './tracing.js';
export type { TraceContext } from './tracing.js';

export { checkRequestBody, readErrorBody, readSuccessBody } from './validation.js';
export type { BoundaryContext, EgressCheck, IngressResult } from './validation.js';

export const SDK_RUNTIME_PACKAGE_ID = '@ottili/sdk-runtime' as const;
export const SDK_RUNTIME_PACKAGE_VERSION = '3.0.0-alpha.1' as const;
