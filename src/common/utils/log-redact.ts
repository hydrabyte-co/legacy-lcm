'use strict';

// CR-0002: never write bearer tokens or other credentials to logs.
const SENSITIVE_KEY =
  /^(accesstoken|refreshtoken|authorization|proxy-authorization|password|passwd|secret|token|apikey|api_key|cookie|x-cron-key)$/i;
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g;
const AUTH_SCHEME = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const MAX_DEPTH = 8;

export function redactString(value: string): string {
  return value.replace(AUTH_SCHEME, '$1 [REDACTED]').replace(JWT, '[REDACTED]');
}

/**
 * Returns a copy of `value` that is safe to log: values under sensitive keys
 * (accessToken, authorization, password, ...) are replaced by '[REDACTED]' and
 * JWT/Bearer-looking strings are masked. Dates, Buffers and BSON values are kept.
 */
export function redactForLog(
  value: any,
  depth = 0,
  seen: WeakSet<object> = new WeakSet(),
): any {
  if (typeof value === 'string') {
    return redactString(value);
  }
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (
    value instanceof Date ||
    Buffer.isBuffer(value) ||
    typeof value._bsontype === 'string'
  ) {
    return value;
  }
  if (seen.has(value)) {
    return '[Circular]';
  }
  if (depth >= MAX_DEPTH) {
    return '[Truncated]';
  }
  seen.add(value);
  if (Array.isArray(value)) {
    return value.map((v) => redactForLog(v, depth + 1, seen));
  }
  const out: { [key: string]: any } = {};
  for (const key of Object.keys(value)) {
    const v = value[key];
    if (SENSITIVE_KEY.test(key) && v !== undefined && v !== null && v !== '') {
      out[key] = '[REDACTED]';
    } else {
      out[key] = redactForLog(v, depth + 1, seen);
    }
  }
  return out;
}
