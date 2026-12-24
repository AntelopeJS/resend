import { setTimeout as sleep } from "node:timers/promises";
import type { EmailError } from "@antelopejs/interface-email";

import { getSettings } from "./config";

const USER_AGENT = "antelopejs-resend";
const MAX_FAILURES = 3;
const FIRST_BACKOFF_MS = 1000;
const SECOND_MS = 1000;

const TOO_MANY_REQUESTS = 429;
const SERVER_ERROR = 500;

const QUOTA_ERRORS = new Set([
  "daily_quota_exceeded",
  "monthly_quota_exceeded",
]);
const IN_PROGRESS_ERROR = "concurrent_idempotent_requests";

const UNSENT_CODES = new Set([
  "EAI_AGAIN",
  "ECONNREFUSED",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "UND_ERR_CONNECT_TIMEOUT",
]);

export interface ApiRequest {
  path: "/emails" | "/emails/batch";
  body: object;
  idempotencyKey: string;
  headers?: Record<string, string>;
}

export type Outcome<T> =
  | { kind: "accepted"; data: T }
  | { kind: "refused"; error: EmailError }
  | { kind: "unknown"; error: EmailError };

type Attempt<T> =
  | Outcome<T>
  | { kind: "throttled"; error: EmailError; waitMs: number }
  | { kind: "unsent"; error: EmailError };

interface ErrorBody {
  name?: string;
  message?: string;
}

function isErrorBody(body: unknown): body is ErrorBody {
  return (
    typeof body === "object" &&
    body !== null &&
    (!("name" in body) || typeof body.name === "string") &&
    (!("message" in body) || typeof body.message === "string")
  );
}

function parseJson(text: string) {
  try {
    const body: unknown = JSON.parse(text);
    return body;
  } catch {
    return undefined;
  }
}

function retryAfterMs(response: Response): number {
  const seconds = Number(response.headers.get("retry-after")) || 1;
  return Math.max(1, seconds) * SECOND_MS;
}

function readFailure(
  response: Response,
  { name, message }: ErrorBody,
): Attempt<never> {
  const error: EmailError = {
    code: name ?? `HTTP_${response.status}`,
    message: message ?? `Resend answered HTTP ${response.status}`,
    retryable: false,
  };
  if (response.status >= SERVER_ERROR || name === IN_PROGRESS_ERROR) {
    return { kind: "unknown", error };
  }
  if (response.status === TOO_MANY_REQUESTS && !QUOTA_ERRORS.has(name ?? "")) {
    return {
      kind: "throttled",
      error: { ...error, retryable: true },
      waitMs: retryAfterMs(response),
    };
  }
  return { kind: "refused", error };
}

function readTransportFailure(cause: unknown): Attempt<never> {
  const system = cause instanceof Error ? cause.cause : undefined;
  const code =
    system instanceof Error && "code" in system
      ? String(system.code)
      : undefined;
  const reason = cause instanceof Error ? cause.message : String(cause);
  const failure: EmailError = {
    code: "CONNECTION_FAILED",
    message: `No answer from Resend: ${code ?? reason}`,
    retryable: true,
  };
  return code && UNSENT_CODES.has(code)
    ? { kind: "unsent", error: failure }
    : { kind: "unknown", error: failure };
}

async function attempt<T>(
  url: string,
  init: RequestInit,
  accepts: (body: unknown) => body is T,
): Promise<Attempt<T>> {
  try {
    const response = await fetch(url, init);
    const body = parseJson(await response.text());
    if (!response.ok) {
      return readFailure(response, isErrorBody(body) ? body : {});
    }
    if (accepts(body)) {
      return { kind: "accepted", data: body };
    }
    return {
      kind: "unknown",
      error: {
        code: "INVALID_RESPONSE",
        message: `Resend answered HTTP ${response.status} without the email IDs`,
      },
    };
  } catch (error) {
    return readTransportFailure(error);
  }
}

export async function post<T>(
  request: ApiRequest,
  accepts: (body: unknown) => body is T,
): Promise<Outcome<T>> {
  const { apiKey, baseUrl, requestTimeoutMs } = getSettings();
  const deadline = Date.now() + requestTimeoutMs;
  const headers = new Headers({
    ...request.headers,
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
    "Idempotency-Key": request.idempotencyKey,
    "User-Agent": USER_AGENT,
  });
  const body = JSON.stringify(request.body);

  let failures = 0;
  let mayHaveSent = false;
  for (;;) {
    const result = await attempt(
      `${baseUrl}${request.path}`,
      {
        method: "POST",
        headers,
        body,
        signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
      },
      accepts,
    );
    if (result.kind === "accepted") {
      return result;
    }
    mayHaveSent ||= result.kind === "unknown";
    if (result.kind !== "throttled") {
      failures += 1;
    }
    const waitMs =
      result.kind === "throttled"
        ? result.waitMs
        : FIRST_BACKOFF_MS * 2 ** (failures - 1);
    if (
      result.kind === "refused" ||
      failures === MAX_FAILURES ||
      Date.now() + waitMs >= deadline
    ) {
      return { kind: mayHaveSent ? "unknown" : "refused", error: result.error };
    }
    await sleep(waitMs);
  }
}
