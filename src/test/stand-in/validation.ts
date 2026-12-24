import type { JsonObject } from "@antelopejs/interface-email";

import { type ErrorAnswer, errorAnswer } from "./answers";
import { isObject, isTemplateValue, isText, toList } from "./json";

const MAX_TO = 50;
const MAX_TAGS = 75;
const MAX_CONTENT_ID = 128;
const MAX_SCHEDULE_MS = 30 * 24 * 60 * 60 * 1000;
const TAG_PART = /^[A-Za-z0-9_-]{1,256}$/;
const ADDRESS = /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/;
const NAMED_ADDRESS = /^(?:"(?:[^"\\]|\\.)*"|[^"<>@,]+) <([^<>]+)>$/;
const BLOCKED_DOMAIN = /@(?:example|test)\.com$/;
const BLOCKED_FILE = /\.(?:exe|bat|js|vbs)$/i;

interface HostedTemplate {
  from?: string;
  subject?: string;
  variableFallbacks: Record<string, number | string | undefined>;
}

const TEMPLATES = new Map<string, HostedTemplate>([
  [
    "order-confirmation",
    {
      from: "Shop <shop@resend.dev>",
      subject: "Your order",
      variableFallbacks: { PRODUCT: "item", PRICE: undefined },
    },
  ],
  ["bare", { variableFallbacks: {} }],
]);

function templateOf(email: JsonObject): HostedTemplate | undefined {
  return isObject(email.template) && isText(email.template.id)
    ? TEMPLATES.get(email.template.id)
    : undefined;
}

const invalid = (message: string): ErrorAnswer =>
  errorAnswer(422, "validation_error", message);

function addressOf(value: string): string {
  return NAMED_ADDRESS.exec(value)?.[1] ?? value;
}

function checkAddresses(email: JsonObject): ErrorAnswer | undefined {
  for (const field of ["from", "to", "cc", "bcc", "reply_to"]) {
    for (const address of toList(email[field])) {
      if (!isText(address) || !ADDRESS.test(addressOf(address))) {
        return invalid(
          `Invalid \`${field}\` field. The email address needs to follow the \`email@example.com\` or \`Name <email@example.com>\` format.`,
        );
      }
      if (field !== "from" && BLOCKED_DOMAIN.test(addressOf(address))) {
        return invalid(
          `Invalid \`${field}\` field. Please use our testing email address instead of domains like \`example.com\`.`,
        );
      }
    }
  }
  return toList(email.to).length > MAX_TO
    ? invalid(`The \`to\` field must contain at most ${MAX_TO} addresses.`)
    : undefined;
}

function checkTags(email: JsonObject): ErrorAnswer | undefined {
  const tags = toList(email.tags);
  if (tags.length > MAX_TAGS) {
    return invalid(`An email can have at most ${MAX_TAGS} tags.`);
  }
  const isValid = tags.every(
    (tag) =>
      isObject(tag) &&
      [tag.name, tag.value].every(
        (part) => isText(part) && TAG_PART.test(part),
      ),
  );
  return isValid
    ? undefined
    : invalid(
        "Tags should only contain ASCII letters, numbers, underscores, or dashes.",
      );
}

function checkAttachments(email: JsonObject): ErrorAnswer | undefined {
  for (const attachment of toList(email.attachments)) {
    if (!isObject(attachment) || !(attachment.content || attachment.path)) {
      return errorAnswer(
        422,
        "invalid_attachment",
        "Attachment must have either a `content` or `path`.",
      );
    }
    if (isText(attachment.filename) && BLOCKED_FILE.test(attachment.filename)) {
      return invalid("The attachment file type is not supported.");
    }
    if (
      isText(attachment.content_id) &&
      attachment.content_id.length >= MAX_CONTENT_ID
    ) {
      return invalid("The content ID must be less than 128 characters.");
    }
  }
  return undefined;
}

function checkSchedule(
  email: JsonObject,
  now: number,
): ErrorAnswer | undefined {
  if (email.scheduled_at === undefined) {
    return undefined;
  }
  const at = isText(email.scheduled_at)
    ? Date.parse(email.scheduled_at)
    : Number.NaN;
  if (Number.isNaN(at)) {
    return invalid("The `scheduled_at` field must be a valid date.");
  }
  return at - now > MAX_SCHEDULE_MS
    ? invalid("Emails can be scheduled up to 30 days in advance.")
    : undefined;
}

function checkTemplate(email: JsonObject): ErrorAnswer | undefined {
  if (!isObject(email.template)) {
    return undefined;
  }
  if (email.html !== undefined || email.text !== undefined) {
    return invalid("`template` cannot be used with `html` or `text`.");
  }
  const template = templateOf(email);
  if (!template) {
    return invalid("Template not found or not published.");
  }
  const { variables } = email.template;
  const given = isObject(variables) ? variables : {};
  if (!Object.values(given).every(isTemplateValue)) {
    return invalid("A template variable must be a string or a number.");
  }
  const missing = Object.entries(template.variableFallbacks).find(
    ([name, fallback]) => fallback === undefined && !Object.hasOwn(given, name),
  );
  return missing && invalid(`Missing template variable \`${missing[0]}\`.`);
}

function checkRequired(email: JsonObject): ErrorAnswer | undefined {
  const template = templateOf(email);
  const known: JsonObject = {
    from: template?.from,
    subject: template?.subject,
    ...email,
  };
  const missing = ["from", "to", "subject"].find((field) => !known[field]);
  if (missing) {
    return errorAnswer(
      422,
      "missing_required_field",
      `Missing \`${missing}\` field.`,
    );
  }
  return template || email.html !== undefined || email.text !== undefined
    ? undefined
    : errorAnswer(
        422,
        "missing_required_field",
        "Missing `html` or `text` field.",
      );
}

export function checkEmail(
  email: JsonObject,
  now: number,
): ErrorAnswer | undefined {
  return (
    checkTemplate(email) ??
    checkRequired(email) ??
    checkAddresses(email) ??
    checkTags(email) ??
    checkAttachments(email) ??
    checkSchedule(email, now)
  );
}
