import { Logging } from "@antelopejs/interface-core/logging";
import type {
  EmailParams,
  EmailPriority,
  JsonObject,
  JsonValue,
  ScheduleOptions,
  TrackingOptions,
} from "@antelopejs/interface-email";

import { Refusal } from "./refusal";

const ISO_INSTANT =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;

const DAY_LENGTH = "2027-04-05".length;

const HEADER_SAFE = /^[\x21-\x7e](?:[\x20-\x7e]*[\x21-\x7e])?$/;

const LABEL_VALUE = "true";

const PRIORITY_HEADERS: Record<EmailPriority, Record<string, string>> = {
  high: { "X-Priority": "1", Importance: "high" },
  normal: {},
  low: { "X-Priority": "5", Importance: "low" },
};

export interface ResendTag {
  name: string;
  value: string;
}

/** `Date` moves a day past the end of its month into the next one, so the day must come back unchanged. */
function isCalendarDay(day: string): boolean {
  const date = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(day);
}

function isIsoInstant(text: string): boolean {
  return ISO_INSTANT.test(text) && isCalendarDay(text.slice(0, DAY_LENGTH));
}

export function readSchedule(
  schedule: ScheduleOptions | undefined,
): string | undefined {
  const sendAt = schedule?.sendAt;
  if (sendAt === undefined) {
    return undefined;
  }
  const date =
    sendAt instanceof Date || isIsoInstant(sendAt)
      ? new Date(sendAt)
      : undefined;
  if (!date || Number.isNaN(date.getTime())) {
    throw new Refusal(
      "INVALID_SCHEDULE",
      'schedule.sendAt must be a valid Date or an ISO 8601 date-time with a UTC offset, such as "2027-04-05T08:45:00+02:00"',
      "schedule.sendAt",
    );
  }
  return date.toISOString();
}

export function readTags(
  params: Pick<EmailParams, "metadata" | "tags">,
): ResendTag[] | undefined {
  const labels = new Set(params.tags);
  const metadata = Object.entries(params.metadata ?? {});
  const clash = metadata.find(([name]) => labels.has(name));
  if (clash) {
    throw Refusal.unsupported(
      "metadata",
      `"${clash[0]}" is both a tag and a metadata key. Resend stores both as tags, by unique name`,
    );
  }
  const tags = [
    ...[...labels].map((name) => ({ name, value: LABEL_VALUE })),
    ...metadata.map(([name, value]) => ({ name, value })),
  ];
  return tags.length > 0 ? tags : undefined;
}

export function readHeaders(
  params: Pick<
    EmailParams,
    "inReplyTo" | "messageId" | "priority" | "references"
  >,
): Record<string, string> | undefined {
  if (params.messageId !== undefined) {
    throw Refusal.unsupported(
      "messageId",
      "Resend sets the Message-ID header itself",
    );
  }
  const headers = { ...PRIORITY_HEADERS[params.priority ?? "normal"] };
  if (params.inReplyTo) {
    headers["In-Reply-To"] = params.inReplyTo;
  }
  if (params.references?.length) {
    headers.References = [params.references].flat().join(" ");
  }
  return Object.keys(headers).length > 0 ? headers : undefined;
}

function isHeaderValue(value: JsonValue): value is string {
  return typeof value === "string" && HEADER_SAFE.test(value);
}

let hasWarnedAboutTracking = false;

export function checkTracking(tracking: TrackingOptions | undefined): void {
  if (!tracking) {
    return;
  }
  const { opens, clicks, disabled, trackingDomain } = tracking;
  if (disabled || opens === false || clicks === false || trackingDomain) {
    throw Refusal.unsupported(
      "tracking",
      "Resend sets tracking and its domain per sending domain, so one message cannot turn it off or change it",
    );
  }
  if ((opens || clicks) && !hasWarnedAboutTracking) {
    hasWarnedAboutTracking = true;
    Logging.Warn(
      "[resend] A message asked for open or click tracking. Resend applies the setting of the sending domain, whatever the message asks",
    );
  }
}

export function readIdempotencyKey(
  options: JsonObject | undefined,
): string | undefined {
  const { idempotencyKey, ...others } = options ?? {};
  const unknown = Object.keys(others).find((key) => others[key] !== undefined);
  if (unknown) {
    throw Refusal.unsupported(
      `providerOptions.${unknown}`,
      `Unknown provider option "${unknown}". This module reads idempotencyKey only`,
    );
  }
  if (idempotencyKey === undefined) {
    return undefined;
  }
  if (!isHeaderValue(idempotencyKey)) {
    throw new Refusal(
      "INVALID_IDEMPOTENCY_KEY",
      "providerOptions.idempotencyKey must be a string of printable ASCII characters with no space at either end",
      "providerOptions.idempotencyKey",
    );
  }
  return idempotencyKey;
}
