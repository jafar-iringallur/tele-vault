import type { ContentfulStatusCode } from 'hono/utils/http-status';

/** Error format: {error: {code, message}}. Never put encrypted fields in messages. */
export class ApiError extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: string,
    message: string,
    /** Seconds to wait, for flood_wait errors. */
    readonly retryAfter?: number,
  ) {
    super(message);
  }
}
