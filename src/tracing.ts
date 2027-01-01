// @ottili/sdk-runtime — request, trace and correlation identity.
//
// Blueprint chapter 39: every request, event, job, Flow node, Rooke tool call and deployment
// propagates trace/correlation/causation IDs. The SDK is the first hop, so it is where those
// IDs come into existence when a caller does not already have them.

const HEX = '0123456789abcdef';

function randomBytes(length: number): Uint8Array {
  const webcrypto = (globalThis as { crypto?: Crypto }).crypto;
  if (!webcrypto?.getRandomValues) {
    // Fail closed. A predictable trace id is a correlation forgery, and quietly substituting
    // Math.random would hide the fact that this runtime cannot provide one.
    throw new Error('@ottili/sdk-runtime requires a Web Crypto getRandomValues implementation');
  }
  return webcrypto.getRandomValues(new Uint8Array(length));
}

function hex(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) out += `${HEX[byte >> 4] as string}${HEX[byte & 0x0f] as string}`;
  return out;
}

/** W3C trace-context trace id: 16 random bytes, never all zero. */
export function newTraceId(): string {
  for (;;) {
    const id = hex(randomBytes(16));
    if (!/^0{32}$/.test(id)) return id;
  }
}

/** W3C trace-context span id: 8 random bytes, never all zero. */
export function newSpanId(): string {
  for (;;) {
    const id = hex(randomBytes(8));
    if (!/^0{16}$/.test(id)) return id;
  }
}

/** Request id. Distinct from the trace id so a retry keeps the trace and changes the request. */
export function newRequestId(): string {
  return `req_${hex(randomBytes(12))}`;
}

export interface TraceContext {
  readonly trace_id: string;
  readonly span_id: string;
  readonly sampled: boolean;
}

/** Serialize as a W3C `traceparent` header value. */
export function toTraceparent(context: TraceContext): string {
  return `00-${context.trace_id}-${context.span_id}-${context.sampled ? '01' : '00'}`;
}

/**
 * Parse an inbound `traceparent`.
 *
 * Returns null for anything malformed. A caller must then start a fresh trace rather than
 * repair the header: a partially trusted trace id links unrelated work together.
 */
export function parseTraceparent(value: string): TraceContext | null {
  const match = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/.exec(value);
  if (!match) return null;
  if (/^0+$/.test(match[1] as string) || /^0+$/.test(match[2] as string)) return null;
  return {
    trace_id: match[1] as string,
    span_id: match[2] as string,
    sampled: (Number.parseInt(match[3] as string, 16) & 0x01) === 1,
  };
}

export function newTraceContext(sampled = true): TraceContext {
  return { trace_id: newTraceId(), span_id: newSpanId(), sampled };
}

/** A child span in the same trace, for the next hop. */
export function childSpan(parent: TraceContext): TraceContext {
  return { trace_id: parent.trace_id, span_id: newSpanId(), sampled: parent.sampled };
}
