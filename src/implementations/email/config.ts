import type { EmailAddress } from "@antelopejs/interface-email";

const API_KEY = /^[\x21-\x7e]+$/;

const DEFAULT_BASE_URL = "https://api.resend.com";
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

/** The longest delay a Node.js timer holds. A longer one fires after 1 ms. */
const MAX_TIMER_MS = 2 ** 31 - 1;

const HTTP = /^https?:$/;

export interface ResendConfig {
  /** Resend API key (`re_…`). A key restricted to sending is enough. */
  apiKey: string;
  /** Sender of a message that has no `from`. Its domain must be verified in Resend. */
  defaultSender?: EmailAddress;
  /** Regular expressions a recipient must match, for development. Omitted or empty, every recipient is allowed. */
  emailWhitelist?: string[];
  /** Milliseconds one API request may take, its retries and waits included. Defaults to 30000. A positive integer, at most 2147483647. */
  requestTimeoutMs?: number;
  /** Where the Resend API lives. Defaults to `https://api.resend.com`; the tests point it at a local stand-in. */
  baseUrl?: string;
}

interface Settings {
  apiKey: string;
  defaultSender: EmailAddress | undefined;
  whitelist: RegExp[];
  requestTimeoutMs: number;
  baseUrl: string;
}

let settings: Settings | undefined;

export function configure(config: ResendConfig): void {
  if (!config.apiKey) {
    throw new Error("[resend] Missing required config: apiKey");
  }
  const apiKey = config.apiKey.trim();
  if (!API_KEY.test(apiKey)) {
    throw new Error(
      "[resend] Invalid config: apiKey must hold printable ASCII characters only, without a space or a line break",
    );
  }
  const requestTimeoutMs =
    config.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  if (
    !Number.isInteger(requestTimeoutMs) ||
    requestTimeoutMs < 1 ||
    requestTimeoutMs > MAX_TIMER_MS
  ) {
    throw new Error(
      `[resend] Invalid config: requestTimeoutMs must be a positive integer, at most ${MAX_TIMER_MS}`,
    );
  }
  const baseUrl = config.baseUrl ?? DEFAULT_BASE_URL;
  if (!URL.canParse(baseUrl) || !HTTP.test(new URL(baseUrl).protocol)) {
    throw new Error(
      "[resend] Invalid config: baseUrl must be an http or https URL",
    );
  }
  settings = {
    apiKey,
    defaultSender: config.defaultSender,
    whitelist: (config.emailWhitelist ?? []).map((entry) => new RegExp(entry)),
    requestTimeoutMs,
    baseUrl: baseUrl.replace(/\/+$/, ""),
  };
}

export function getSettings(): Settings {
  if (!settings) {
    throw new Error("[resend] The module is not constructed");
  }
  return settings;
}
