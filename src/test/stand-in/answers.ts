import type { JsonValue } from "@antelopejs/interface-email";

export interface Answer {
  status: number;
  body: JsonValue;
  headers?: Record<string, string>;
}

export interface ErrorAnswer extends Answer {
  body: { statusCode: number; name: string; message: string };
}

export function errorAnswer(
  status: number,
  name: string,
  message: string,
): ErrorAnswer {
  return { status, body: { statusCode: status, name, message } };
}

export const ANSWERS = {
  missingUserAgent: { status: 403, body: "error code: 1010" },
  missingApiKey: errorAnswer(401, "missing_api_key", "Missing API Key"),
  invalidApiKey: errorAnswer(401, "validation_error", "API key is invalid"),
  notFound: errorAnswer(
    404,
    "not_found",
    "The requested endpoint does not exist.",
  ),
  notAllowed: errorAnswer(
    405,
    "method_not_allowed",
    "Method is not allowed for the requested path.",
  ),
  invalidKeyLength: errorAnswer(
    400,
    "invalid_idempotency_key",
    "Idempotency keys, if present, must have between 1 and 256 characters.",
  ),
  keyInProgress: errorAnswer(
    409,
    "concurrent_idempotent_requests",
    "There is another request in progress with the same idempotency key.",
  ),
  keyReused: errorAnswer(
    409,
    "invalid_idempotent_request",
    "This idempotency key has been used with this HTTP method and endpoint within the last 24 hours, but the request body was modified and doesn't match the original request.",
  ),
  rateLimited: errorAnswer(
    429,
    "rate_limit_exceeded",
    "Too many requests. Please limit the number of requests per second. Or contact support to increase rate limit.",
  ),
  dailyQuota: errorAnswer(
    429,
    "daily_quota_exceeded",
    "You have exceeded your daily email sending quota.",
  ),
  serverError: errorAnswer(
    500,
    "application_error",
    "An unexpected error occurred.",
  ),
  unavailable: errorAnswer(
    503,
    "service_unavailable",
    "API is temporarily unavailable",
  ),
} satisfies Record<string, Answer>;
